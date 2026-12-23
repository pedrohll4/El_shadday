#!/usr/bin/env node
// ==============================================================================
// EL SHADDAY — EXPORTA O SUPABASE PARA MYSQL (HOSTGATOR)
// ==============================================================================
// Só LÊ do Supabase. Não altera nada lá (o site continua funcionando normal).
//
// Gera em migracao-hostgator/saida/:
//   03_dados_mysql.sql      -> INSERTs de todas as tabelas (importar no phpMyAdmin)
//   storage/gallery/...     -> todas as fotos/vídeos do Storage (subir via FTP)
//   relatorio.txt           -> quantas linhas/arquivos vieram de cada tabela
//
// COMO RODAR (PowerShell, na pasta do projeto):
//   $env:SUPABASE_SERVICE_ROLE_KEY = "cole-a-service_role-aqui"
//   node migracao-hostgator/02_exportar_supabase.mjs
//
// A chave service_role fica em: Supabase -> Project Settings -> API -> service_role.
// Ela NÃO é salva em arquivo nenhum. Sem ela, o script usa a chave pública do .env
// e só consegue ler o que o site público lê (config, galeria, filiais e pedidos
// das últimas 12h) — útil só para teste.
//
// Opcional: trocar os links das fotos para o novo endereço na HostGator:
//   node migracao-hostgator/02_exportar_supabase.mjs --nova-url-fotos=https://seusite.com.br/uploads/gallery
// ==============================================================================

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { trocarFotosOlaclick } from './trocar_fotos_olaclick.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const OUT = path.join(HERE, 'saida');
const BUCKET = 'gallery';
const PAGE = 1000;

// Colunas que existem no 01_schema_mysql.sql. Coluna que vier do Supabase e não
// estiver aqui é avisada no relatório (e não entra no INSERT, para não quebrar).
const TABLES = {
  company_settings: {
    order: 'id',
    columns: ['id', 'name', 'short_name', 'tagline', 'subtitle', 'experience_years', 'phone', 'phone_display',
      'address', 'city', 'instagram', 'instagram_url', 'logo_url', 'banner_url', 'pix_key', 'pix_name',
      'banner_incluso', 'delivery_active', 'buffet_active', 'menu_products', 'promo_settings', 'pizza_flavors',
      'buffet_gallery', 'card_machine_notice', 'card_machine_notice_active', 'card_machine_settings',
      'acai_settings', 'buffet_categories', 'delivery_districts', 'delivery_categories', 'updated_at'],
  },
  branches: {
    order: 'id',
    columns: ['id', 'name', 'display_name', 'subtitle', 'status', 'badge', 'address', 'phone', 'phone_formatted',
      'pix_key', 'pix_type', 'pix_name', 'delivery_time', 'opening_hours', 'description', 'banner_image',
      'created_at', 'updated_at'],
  },
  app_users: {
    order: 'id',
    columns: ['id', 'username', 'name', 'role', 'branch_id', 'branch_name', 'password', 'active', 'auth_user_id',
      'created_at', 'updated_at'],
  },
  buffet_gallery: {
    order: 'id',
    columns: ['id', 'url', 'title', 'subtitle', 'category', 'tag', 'type', 'thumbnail', 'position', 'created_at'],
  },
  buffet_quotes: {
    order: 'id',
    columns: ['id', 'client_name', 'client_phone', 'event_type', 'guests_count', 'event_date', 'event_time',
      'selected_items', 'meat_selection', 'estimated_price', 'status', 'created_at'],
  },
  orders: {
    order: 'id',
    columns: ['id', 'customer_name', 'customer_phone', 'delivery_address', 'items', 'subtotal', 'delivery_fee',
      'total', 'payment_method', 'payment_status', 'change_for', 'status', 'notes', 'branch_id', 'branch_name',
      'shift_closed_at', 'created_at', 'updated_at'],
  },
  private_settings: {
    order: 'id',
    columns: ['id', 'data', 'updated_at'],
  },
};

const JSON_COLUMNS = new Set(['delivery_address', 'items', 'selected_items', 'meat_selection', 'menu_products',
  'promo_settings', 'pizza_flavors', 'buffet_gallery', 'card_machine_settings', 'acai_settings',
  'buffet_categories', 'delivery_districts', 'delivery_categories', 'data']);
const DATETIME_COLUMNS = new Set(['created_at', 'updated_at', 'shift_closed_at']);
const NOT_NULL_JSON = { items: '[]', selected_items: '{}', data: '{}' };

// ------------------------------------------------------------------------------
function loadDotEnv() {
  const file = path.join(ROOT, '.env');
  if (!fs.existsSync(file)) return {};
  const env = {};
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m) env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
  }
  return env;
}

const dotenv = loadDotEnv();
const SUPABASE_URL = (process.env.SUPABASE_URL || dotenv.SUPABASE_URL || dotenv.VITE_SUPABASE_URL || '').replace(/\/+$/, '');
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const KEY = SERVICE_KEY || process.env.SUPABASE_ANON_KEY || dotenv.VITE_SUPABASE_ANON_KEY || '';
const NEW_PHOTO_URL = (process.argv.find(a => a.startsWith('--nova-url-fotos=')) || '').split('=').slice(1).join('=').replace(/\/+$/, '');
const SKIP_STORAGE = process.argv.includes('--sem-fotos');

if (!SUPABASE_URL || !KEY) {
  console.error('Faltou SUPABASE_URL / chave. Confira o .env ou defina SUPABASE_SERVICE_ROLE_KEY.');
  process.exit(1);
}

const headers = { apikey: KEY, Authorization: `Bearer ${KEY}` };
const report = [];
const log = (msg) => { console.log(msg); report.push(msg); };

// ------------------------------------------------------------------------------
async function fetchAll(table, order) {
  const rows = [];
  for (let offset = 0; ; offset += PAGE) {
    const url = `${SUPABASE_URL}/rest/v1/${table}?select=*&order=${order}.asc&limit=${PAGE}&offset=${offset}`;
    const res = await fetch(url, { headers });
    if (!res.ok) throw new Error(`${table}: HTTP ${res.status} ${await res.text()}`);
    const page = await res.json();
    rows.push(...page);
    if (page.length < PAGE) return rows;
  }
}

function toMysqlDatetime(v) {
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString().replace('T', ' ').replace('Z', ''); // UTC, com milissegundos
}

function sqlString(s) {
  return "'" + String(s)
    .replace(/\\/g, '\\\\')
    .replace(/\0/g, '\\0')
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '\\r')
    .replace(/\x1a/g, '\\Z')
    .replace(/'/g, "\\'") + "'";
}

function rewritePhotoUrls(text) {
  if (typeof text === 'string') text = trocarFotosOlaclick(text);
  if (!NEW_PHOTO_URL || typeof text !== 'string') return text;
  const oldBase = `${SUPABASE_URL}/storage/v1/object/public/${BUCKET}`;
  return text.split(oldBase).join(NEW_PHOTO_URL);
}

function sqlValue(col, v) {
  if (v === null || v === undefined) {
    return col in NOT_NULL_JSON ? sqlString(NOT_NULL_JSON[col]) : 'NULL';
  }
  if (JSON_COLUMNS.has(col)) return sqlString(rewritePhotoUrls(JSON.stringify(v)));
  if (DATETIME_COLUMNS.has(col)) {
    const dt = toMysqlDatetime(v);
    return dt ? sqlString(dt) : 'NULL';
  }
  if (typeof v === 'boolean') return v ? '1' : '0';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : 'NULL';
  if (typeof v === 'object') return sqlString(rewritePhotoUrls(JSON.stringify(v)));
  return sqlString(rewritePhotoUrls(v));
}

function buildInserts(table, columns, rows) {
  if (!rows.length) return `-- ${table}: nenhuma linha\n`;
  const colList = columns.map(c => `\`${c}\``).join(', ');
  const chunks = [];
  for (let i = 0; i < rows.length; i += 100) {
    const values = rows.slice(i, i + 100)
      .map(r => '(' + columns.map(c => sqlValue(c, r[c])).join(', ') + ')')
      .join(',\n');
    const updates = columns.filter(c => c !== 'id').map(c => `\`${c}\` = VALUES(\`${c}\`)`).join(', ');
    chunks.push(`INSERT INTO \`${table}\` (${colList}) VALUES\n${values}\nON DUPLICATE KEY UPDATE ${updates};\n`);
  }
  return `-- ${table}: ${rows.length} linha(s)\n` + chunks.join('\n');
}

// ------------------------------------------------------------------------------
async function listBucket(prefix = '') {
  const files = [];
  for (let offset = 0; ; offset += PAGE) {
    const res = await fetch(`${SUPABASE_URL}/storage/v1/object/list/${BUCKET}`, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ prefix, limit: PAGE, offset, sortBy: { column: 'name', order: 'asc' } }),
    });
    if (!res.ok) throw new Error(`Storage list "${prefix}": HTTP ${res.status} ${await res.text()}`);
    const page = await res.json();
    for (const item of page) {
      const full = prefix ? `${prefix}/${item.name}` : item.name;
      if (item.id === null || !item.metadata) files.push(...await listBucket(full)); // é pasta
      else files.push({ path: full, size: item.metadata.size || 0 });
    }
    if (page.length < PAGE) return files;
  }
}

async function downloadStorage() {
  const dir = path.join(OUT, 'storage', BUCKET);
  const files = await listBucket();
  let ok = 0, bytes = 0;
  const failed = [];
  for (const f of files) {
    const dest = path.join(dir, ...f.path.split('/'));
    if (fs.existsSync(dest) && fs.statSync(dest).size === f.size && f.size > 0) { ok++; bytes += f.size; continue; }
    const url = `${SUPABASE_URL}/storage/v1/object/public/${BUCKET}/${f.path.split('/').map(encodeURIComponent).join('/')}`;
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const buf = Buffer.from(await res.arrayBuffer());
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, buf);
      ok++; bytes += buf.length;
    } catch (e) {
      failed.push(`${f.path} (${e.message})`);
    }
  }
  log(`storage/${BUCKET}: ${ok}/${files.length} arquivo(s) baixado(s), ${(bytes / 1024 / 1024).toFixed(1)} MB`);
  failed.forEach(f => log(`  FALHOU: ${f}`));
}

// ------------------------------------------------------------------------------
async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  log(`Supabase: ${SUPABASE_URL}`);
  log(`Data da exportação (UTC): ${new Date().toISOString()}`);
  if (!SERVICE_KEY) {
    log('ATENÇÃO: rodando SEM a service_role. Pedidos antigos, orçamentos, usuários e dados');
    log('privados NÃO vêm completos. Use só como teste. (veja o cabeçalho do script)');
  }
  log('');

  const parts = [
    '-- ==============================================================================',
    '-- EL SHADDAY — DADOS EXPORTADOS DO SUPABASE',
    `-- Gerado em ${new Date().toISOString()} (UTC) por 02_exportar_supabase.mjs`,
    '-- Importe DEPOIS do 01_schema_mysql.sql. Pode importar de novo: atualiza o que já existe.',
    '-- CONTÉM DADOS DE CLIENTES E A SESSÃO DO WHATSAPP. Não compartilhe este arquivo.',
    '-- ==============================================================================',
    '',
    'SET NAMES utf8mb4;',
    "SET time_zone = '+00:00';",
    'SET FOREIGN_KEY_CHECKS = 0;',
    '',
  ];

  let maxOrderNumber = 0;
  for (const [table, def] of Object.entries(TABLES)) {
    let rows;
    try {
      rows = await fetchAll(table, def.order);
    } catch (e) {
      log(`${table}: ERRO ao ler -> ${e.message}`);
      parts.push(`-- ${table}: ERRO ao ler do Supabase\n`);
      continue;
    }
    const extra = new Set();
    rows.forEach(r => Object.keys(r).forEach(k => { if (!def.columns.includes(k)) extra.add(k); }));
    log(`${table}: ${rows.length} linha(s)`);
    if (extra.size) log(`  AVISO: colunas no Supabase que não estão no MySQL (ficaram de fora): ${[...extra].join(', ')}`);

    if (table === 'orders') {
      rows.forEach(r => {
        const m = String(r.id || '').match(/^(\d{1,9})(?:-|$)/);
        if (m) maxOrderNumber = Math.max(maxOrderNumber, Number(m[1]));
      });
    }
    parts.push(buildInserts(table, def.columns, rows));
  }

  parts.push(`-- Contador de pedidos (continua de onde o Supabase parou)`);
  parts.push(`UPDATE order_number_seq SET last_value = GREATEST(last_value, ${maxOrderNumber}) WHERE id = 1;`);
  parts.push('', 'SET FOREIGN_KEY_CHECKS = 1;', '');

  fs.writeFileSync(path.join(OUT, '03_dados_mysql.sql'), parts.join('\n'), 'utf8');
  log('');
  log(`Arquivo gerado: ${path.join(OUT, '03_dados_mysql.sql')}`);

  if (!SKIP_STORAGE) {
    log('');
    try { await downloadStorage(); } catch (e) { log(`storage: ERRO -> ${e.message}`); }
  }
  if (NEW_PHOTO_URL) log(`Links das fotos trocados para: ${NEW_PHOTO_URL}`);

  fs.writeFileSync(path.join(OUT, 'relatorio.txt'), report.join('\n') + '\n', 'utf8');
}

main().catch(e => { console.error(e); process.exit(1); });
