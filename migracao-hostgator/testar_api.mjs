// Testa a API PHP pelo mesmo cliente que o site usa. Só roda contra localhost,
// porque grava e apaga dados de teste.
//   API=http://localhost:8099/api/ ENGINE_KEY=... TEST_USER=... TEST_PASS=... node migracao-hostgator/testar_api.mjs
import assert from 'node:assert/strict';
import { createHostgatorClient } from '../shared/hostgatorClient.js';

const apiUrl = process.env.API || 'http://localhost:8099/api/';
if (!['localhost', '127.0.0.1'].includes(new URL(apiUrl).hostname)) throw new Error('Só em localhost');
const { ENGINE_KEY, TEST_USER, TEST_PASS } = process.env;
const wait = (ms) => new Promise(r => setTimeout(r, ms));
let ok = 0, failed = 0;
const test = async (name, fn) => {
  try { await fn(); ok++; console.log('ok   ', name); }
  catch (e) { failed++; console.log('FALHA', name, '->', e.message.split('\n').slice(0, 6).join(' | ')); }
};
const raw = (body, headers = {}) => fetch(apiUrl, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) })
  .then(async r => ({ http: r.status, ...(await r.json()) }));

const anon = createHostgatorClient({ apiUrl });
const engine = createHostgatorClient({ apiUrl, engineKey: ENGINE_KEY });
const id = `99-teste${Date.now().toString(36)}`;
const order = { id, customer_name: "José d'Ávila \"Zé\" 🍕", customer_phone: '69999990000', delivery_address: { street: 'Rua \\ teste' }, items: [{ name: 'Pizza', price: 39.9, extras: {} }], subtotal: 39.9, total: 44.9, delivery_fee: 5, status: 'RECEBIDO_COZINHA', notes: 'sem cebola\nlinha 2' };

const login = await raw({ action: 'login', username: TEST_USER, password: TEST_PASS });
const token = login.data?.access_token;
const staffHeaders = { 'X-Session-Token': token };
const q = (table, op, extra = {}, headers = staffHeaders) => raw({ action: 'query', table, op, ...extra }, headers);

// ---------------------------------------------------------------- visitante
await test('visitante lê a configuração da loja com cardápio', async () => {
  const { data, error } = await anon.from('company_settings').select('*').eq('id', 'el_shadday_config').single();
  assert.equal(error, null);
  assert.ok(data.menu_products.length > 10);
  assert.equal(typeof data.delivery_active, 'boolean');
  assert.match(data.updated_at, /^\d{4}-\d\d-\d\dT[\d:.]+\+00:00$/);
});
await test('visitante NÃO lê pedidos, clientes, orçamentos nem usuários', async () => {
  for (const table of ['orders', 'private_settings', 'buffet_quotes', 'app_users']) {
    const { data, error } = await anon.from(table).select('*');
    assert.ok(error && !data, table);
  }
  assert.ok((await anon.from('orders').select('customer_name, customer_phone, total').eq('id', id).maybeSingle()).error);
});
await test('visitante não descobre dados pelo filtro de pedidos', async () => {
  const r = await anon.from('orders').select('id').eq('customer_phone', '69999990000');
  assert.ok(r.error, 'filtro por telefone deveria ser recusado');
});
await test('visitante cria pedido; reenvio igual não duplica; outro com mesmo número é recusado', async () => {
  assert.equal((await anon.from('orders').insert(order)).error, null);
  assert.equal((await anon.from('orders').insert(order)).error, null);
  assert.equal((await anon.from('orders').insert({ ...order, customer_name: 'Outro' })).error.code, '23505');
});
await test('visitante vê só número/hora dos pedidos recentes', async () => {
  const { data } = await anon.from('orders').select('id, created_at, shift_closed_at').gt('created_at', new Date(Date.now() - 432e5).toISOString()).order('created_at', { ascending: false }).limit(1000);
  assert.ok(data.some(r => r.id === id));
  assert.deepEqual(Object.keys(data[0]), ['id', 'created_at', 'shift_closed_at']);
});
await test('visitante não altera, não apaga e não cria pedido já concluído', async () => {
  assert.ok((await anon.from('orders').update({ status: 'CONCLUIDO' }).eq('id', id)).error);
  assert.ok((await anon.from('orders').delete().eq('id', id)).error);
  assert.ok((await anon.from('orders').insert({ ...order, id: id + 'x', status: 'CONCLUIDO' })).error);
  assert.ok((await anon.from('orders').upsert(order)).error);
  assert.ok((await anon.from('company_settings').upsert({ id: 'el_shadday_config', phone: '1' })).error);
  assert.ok((await anon.from('buffet_gallery').delete().neq('id', 'x')).error);
});
await test('visitante cria orçamento do buffet', async () => {
  assert.equal((await anon.from('buffet_quotes').insert({ id: 'q' + id, client_name: 'Teste', client_phone: '1', event_type: 'Casamento', guests_count: 50, event_date: null, selected_items: [], status: 'PENDENTE', created_at: new Date().toISOString() })).error, null);
});
await test('tentativas de injeção de SQL são recusadas', async () => {
  assert.ok((await anon.from('company_settings').select('id, (select password_hash from app_users limit 1)')).error);
  assert.ok((await anon.from('company_settings; drop table orders').select('*')).error);
  const { data } = await anon.from('company_settings').select('id').eq('id', "x' OR '1'='1");
  assert.deepEqual(data, []);
});

// ---------------------------------------------------------------- equipe
await test('senha errada é recusada e a certa entra', async () => {
  assert.equal((await raw({ action: 'login', username: TEST_USER, password: 'errada!!' })).http, 400);
  assert.ok(token, JSON.stringify(login.error));
});
await test('sessão inválida devolve 401', async () => {
  assert.equal((await q('orders', 'select', {}, { 'X-Session-Token': 'abc' })).http, 401);
});
await test('equipe lê o pedido com acentos, emoji, aspas e números certos', async () => {
  const { data } = await q('orders', 'select', { filters: [['id', 'eq', id]] });
  for (const k of ['customer_name', 'notes', 'total', 'items', 'delivery_address']) assert.deepEqual(data[0][k], order[k], k);
});
await test('equipe lê os pedidos antigos e filtra com "or"', async () => {
  assert.equal((await q('orders', 'select', { limit: 100, order: [['created_at', false]] })).data.length, 100);
  const since = new Date(Date.now() - 180000).toISOString();
  assert.ok((await q('orders', 'select', { filters: [['or', [['created_at', 'gte', since], ['updated_at', 'gte', since]]]] })).data.some(r => r.id === id));
});
await test('ninguém da equipe lê a sessão do WhatsApp; clientes sim', async () => {
  const { data } = await q('private_settings', 'select');
  assert.deepEqual(data.map(r => r.id), ['customers_directory']);
});
await test('alterar configuração não apaga os outros campos', async () => {
  const get = async () => (await q('company_settings', 'select', { filters: [['id', 'eq', 'el_shadday_config']] })).data[0];
  const before = await get();
  assert.equal((await q('company_settings', 'upsert', { values: [{ id: 'el_shadday_config', promo_settings: before.promo_settings, delivery_active: before.delivery_active }] })).error, undefined);
  const after = await get();
  delete before.updated_at; delete after.updated_at;
  assert.deepEqual(after, before);
});
await test('exclusão e atualização sem filtro são recusadas', async () => {
  assert.ok((await q('orders', 'delete')).error);
  assert.ok((await q('orders', 'update', { values: [{ status: 'X' }] })).error);
});
await test('usuários: criar, login, trocar senha derruba sessão, excluir', async () => {
  const rpc = (name, args, h = staffHeaders) => raw({ action: 'rpc', name, args }, h);
  assert.ok((await rpc('list_app_users', {}, {})).error);
  const u = 'cozinha' + Date.now().toString(36), p1 = crypto.randomUUID(), p2 = crypto.randomUUID();
  const created = await rpc('admin_create_user', { p_username: u, p_password: p1, p_name: 'Cozinha', p_role: 'KITCHEN' });
  assert.equal(created.data?.role, 'KITCHEN', JSON.stringify(created));
  assert.ok(!JSON.stringify(created).includes('password'));
  const s = (await raw({ action: 'login', username: u, password: p1 })).data.access_token;
  const kitchen = { 'X-Session-Token': s };
  assert.ok((await rpc('admin_create_user', { p_username: 'hacker', p_password: p1 }, kitchen)).error);
  assert.ok((await rpc('admin_update_user', { p_id: created.data.id, p_updates: { role: 'SUPER_ADMIN' } }, kitchen)).error);
  assert.equal((await rpc('list_app_users', {}, kitchen)).data.length, 1);
  assert.ok((await q('branches', 'insert', { values: [{ id: 'x', name: 'x', display_name: 'x' }] }, kitchen)).error);
  await rpc('admin_update_user', { p_id: created.data.id, p_updates: { password: p2 } });
  assert.equal((await rpc('my_profile', {}, kitchen)).http, 401);
  assert.equal((await rpc('admin_delete_user', { p_id: created.data.id })).data, true);
});
await test('número do pedido sobe de um em um', async () => {
  const a = (await anon.rpc('next_order_number')).data, b = (await anon.rpc('next_order_number')).data;
  assert.ok(b > a);
});
await test('foto: equipe envia; visitante, PHP e arquivo falso são recusados', async () => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  const send = async (path, body, headers) => {
    const f = new FormData(); f.append('path', path); f.append('file', new Blob([body]), 'x');
    return (await fetch(apiUrl, { method: 'POST', body: f, headers })).status;
  };
  assert.equal(await send('images/teste.png', png, staffHeaders), 200);
  assert.equal(await send('images/teste.png', png, {}), 403);
  assert.equal(await send('images/x.php', png, staffHeaders), 400);
  assert.equal(await send('../../x.png', png, staffHeaders), 400);
  assert.equal(await send('images/falso.png', '<?php echo 1;', staffHeaders), 400);
  assert.equal((await fetch(new URL('/uploads/gallery/images/teste.png', apiUrl))).status, 200);
});

// ---------------------------------------------------------------- motor do WhatsApp
await test('motor: chave errada é recusada', async () => {
  assert.equal((await q('orders', 'select', {}, { 'X-Engine-Key': 'errada' })).http, 403);
});
await test('motor: ao ligar não recebe pedido antigo; recebe novo pedido e troca de status uma vez só', async () => {
  const got = [];
  const ch = engine.channel('whatsapp_orders_changes').on('postgres_changes', { event: '*', schema: 'public', table: 'orders' }, p => got.push([p.eventType, p.new.id, p.new.status, p.old.status])).subscribe();
  await wait(1500);
  assert.deepEqual(got, [], 'recebeu novidade antiga');
  const novo = id + 'n';
  await anon.from('orders').insert({ ...order, id: novo });
  await wait(2600);
  await q('orders', 'update', { filters: [['id', 'eq', novo]], values: [{ status: 'EM_PREPARO' }] });
  await wait(2600);
  await q('orders', 'delete', { filters: [['id', 'eq', novo]] });
  await wait(2600);
  engine.removeChannel(ch);
  assert.deepEqual(got.map(g => g[0]), ['INSERT', 'UPDATE', 'DELETE']);
  assert.deepEqual(got[1], ['UPDATE', novo, 'EM_PREPARO', 'RECEBIDO_COZINHA']);
});
await test('motor: conversa com o painel pela ponte, sem eco; visitante fica de fora', async () => {
  const got = [];
  const ch = engine.channel('el_shadday_whatsapp_bridge').on('broadcast', { event: 'CONNECT' }, m => got.push(m.payload)).subscribe();
  await wait(2500);
  await raw({ action: 'broadcast', topic: 'el_shadday_whatsapp_bridge', event: 'CONNECT', payload: { branchId: 'ariquemes' }, client: 'painel' }, staffHeaders);
  await ch.send({ type: 'broadcast', event: 'CONNECT', payload: { eco: true } });
  await wait(2600);
  engine.removeChannel(ch);
  assert.deepEqual(got, [{ branchId: 'ariquemes' }]);
  assert.ok((await raw({ action: 'broadcast', topic: 'el_shadday_whatsapp_bridge', event: 'SEND_TEST', payload: {} })).error);
  const { data } = await raw({ action: 'poll', after: 0, tables: ['orders'], topics: ['el_shadday_whatsapp_bridge'] });
  assert.deepEqual(data.events, []);
});
await test('motor: grava status sem mexer no resto e guarda a sessão em local privado', async () => {
  const read = async () => (await engine.from('company_settings').select('card_machine_settings').eq('id', 'el_shadday_config').single()).data.card_machine_settings;
  const before = await read();
  await engine.from('company_settings').update({ card_machine_settings: { baileys_cloud_status: 'CONNECTED', baileys_cloud_phone: '55', invasor: 1 } }).eq('id', 'el_shadday_config');
  const after = await read();
  assert.equal(after.baileys_cloud_status, 'CONNECTED');
  assert.ok(!('invasor' in after));
  assert.equal(Object.keys({ ...before, baileys_cloud_status: 0, baileys_cloud_phone: 0 }).length, Object.keys(after).length);
  const auth = { baileys_cloud_auth: { 'creds.json': '{"a":"\\u0000é"}' } };
  await engine.from('company_settings').upsert({ id: 'el_shadday_whatsapp_session', card_machine_settings: auth });
  const back = await engine.from('company_settings').select('card_machine_settings').eq('id', 'el_shadday_whatsapp_session').maybeSingle();
  assert.deepEqual(back.data.card_machine_settings, auth);
  assert.equal((await anon.from('company_settings').select('card_machine_settings').eq('id', 'el_shadday_whatsapp_session').maybeSingle()).data, null);
  assert.ok((await engine.from('orders').delete().eq('id', id)).error);
});

// limpeza e trava de senha (por último, porque bloqueia o login por 10 min)
await q('orders', 'delete', { filters: [['id', 'eq', id]] });
await q('buffet_quotes', 'delete', { filters: [['id', 'eq', 'q' + id]] });
await test('10 senhas erradas bloqueiam novas tentativas', async () => {
  let last;
  for (let i = 0; i < 11; i++) last = await raw({ action: 'login', username: 'ninguem', password: 'x' });
  assert.equal(last.http, 429);
});
console.log(`\n${ok} passaram, ${failed} falharam`);
process.exit(failed ? 1 : 0);
