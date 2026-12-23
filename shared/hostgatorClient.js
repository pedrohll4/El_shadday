/**
 * Cliente da API PHP da HostGator com a MESMA interface do supabase-js que o
 * projeto usa (from/select/eq..., rpc, auth, storage, channel). Assim as telas e
 * o motor do WhatsApp não precisam mudar. A API fica em hostgator/api/index.php.
 *
 * "Ao vivo": em vez de WebSocket, pergunta à API de poucos em poucos segundos o
 * que mudou (a hospedagem compartilhada não aceita conexões permanentes).
 */

const SESSION_KEY = 'el_shadday_api_session';
const isBrowser = typeof window !== 'undefined';
const FILTERS = ['eq', 'neq', 'gt', 'gte', 'lt', 'lte'];

// Navegadores atrasam timers de abas em segundo plano (até 1 min); dentro de um
// Worker não atrasam, então o painel aberto atrás de outra aba continua avisando.
function createTimer(callback) {
  if (isBrowser && typeof Worker !== 'undefined' && typeof Blob !== 'undefined') {
    try {
      const src = 'let t;onmessage=e=>{clearTimeout(t);if(e.data>=0)t=setTimeout(()=>postMessage(0),e.data)}';
      const url = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
      const worker = new Worker(url);
      worker.onmessage = callback;
      return { set: (ms) => worker.postMessage(ms), clear: () => worker.postMessage(-1) };
    } catch (e) {}
  }
  let t = null;
  return {
    set: (ms) => { clearTimeout(t); t = setTimeout(callback, ms); },
    clear: () => clearTimeout(t)
  };
}

export function createHostgatorClient({ apiUrl, uploadsUrl = '/uploads', engineKey = '' }) {
  const clientId = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
  const authListeners = new Set();

  // ------------------------------------------------------------------ sessão
  const readSession = () => {
    if (!isBrowser) return null;
    try { return JSON.parse(localStorage.getItem(SESSION_KEY) || 'null'); } catch (e) { return null; }
  };
  const emitAuth = (event, session) => authListeners.forEach(cb => { try { cb(event, session); } catch (e) {} });
  const setSession = (session, event) => {
    try {
      if (session) localStorage.setItem(SESSION_KEY, JSON.stringify(session));
      else localStorage.removeItem(SESSION_KEY);
    } catch (e) {}
    emitAuth(event, session);
  };
  if (isBrowser) {
    window.addEventListener('storage', (e) => {
      if (e.key !== SESSION_KEY) return;
      const s = readSession();
      emitAuth(s ? 'SIGNED_IN' : 'SIGNED_OUT', s);
    });
  }

  // --------------------------------------------------------------- transporte
  async function call(body, { keepalive = false, form = null } = {}) {
    const token = readSession()?.access_token || '';
    const headers = {};
    if (engineKey) headers['X-Engine-Key'] = engineKey;
    else if (token && body?.action !== 'login') headers['X-Session-Token'] = token;
    if (!form) headers['Content-Type'] = 'application/json';
    const payload = form || JSON.stringify(body);
    let res;
    try {
      res = await fetch(apiUrl, {
        method: 'POST',
        headers,
        body: payload,
        cache: 'no-store',
        // Deixa a gravação terminar mesmo se a página fechar (limite do navegador: 64 KB)
        keepalive: keepalive && !form && payload.length < 20000,
        signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(form ? 180000 : 25000) : undefined
      });
    } catch (e) {
      return { data: null, error: { message: `Failed to fetch: ${e?.message || e}`, code: '' }, status: 0 };
    }
    let json = null;
    try { json = await res.json(); } catch (e) {}
    if (res.ok && json && 'data' in json) return { data: json.data, error: null, status: res.status };
    // Sem JSON da API (página de erro da hospedagem) conta como falha de rede: tenta de novo
    const error = json?.error || { message: `Failed to fetch: HTTP ${res.status}`, code: '' };
    if (error.code === 'SESSION' && token) {
      if (readSession()?.access_token === token) setSession(null, 'SIGNED_OUT');
      // Login antigo guardado no aparelho não pode impedir um cliente de pedir: repete como visitante
      if (!form && !readSession()) return call(body, { keepalive });
    }
    // Falha do servidor vem sem código: quem grava pedido entende como "tente de novo"
    if (res.status >= 500) error.code = '';
    return { data: null, error, status: res.status };
  }

  // --------------------------------------------------------------- consultas
  class Query {
    constructor(table) {
      this.req = { action: 'query', table, op: 'select', columns: '*', filters: [], order: [] };
      this.mode = 'many';
    }
    select(columns = '*') { this.req.columns = columns; return this; }
    insert(values) { return this.write('insert', values); }
    upsert(values) { return this.write('upsert', values); }
    update(values) { return this.write('update', values); }
    delete() { this.req.op = 'delete'; return this; }
    write(op, values) {
      this.req.op = op;
      this.req.values = Array.isArray(values) ? values : [values];
      return this;
    }
    in(col, values) { this.req.filters.push([col, 'in', values]); return this; }
    // "a.gte.1,b.gte.2" (só comparações simples, como o projeto usa)
    or(text) {
      const parts = String(text).split(',').map(p => {
        const [col, op, ...rest] = p.split('.');
        return [col, op, rest.join('.')];
      });
      this.req.filters.push(['or', parts]);
      return this;
    }
    order(col, { ascending = true } = {}) { this.req.order.push([col, ascending]); return this; }
    limit(n) { this.req.limit = n; return this; }
    single() { this.mode = 'single'; return this; }
    maybeSingle() { this.mode = 'maybe'; return this; }
    async run() {
      const res = await call(this.req, { keepalive: this.req.op === 'insert' });
      if (res.error || this.mode === 'many') return res;
      const rows = res.data || [];
      if (rows.length === 1) return { ...res, data: rows[0] };
      if (rows.length === 0 && this.mode === 'maybe') return { ...res, data: null };
      return { data: null, error: { message: 'JSON object requested, multiple (or no) rows returned', code: 'PGRST116' }, status: 406 };
    }
    then(ok, fail) { return this.run().then(ok, fail); }
    catch(fail) { return this.run().catch(fail); }
    finally(fn) { return this.run().finally(fn); }
  }
  FILTERS.forEach(op => {
    Query.prototype[op] = function (col, value) { this.req.filters.push([col, op, value]); return this; };
  });

  // ----------------------------------------------------------------- ao vivo
  const channels = new Set();
  let cursor = null;
  let seen = [];
  let polling = false;
  let failures = 0;
  const timer = createTimer(() => poll());

  function interests() {
    const tables = new Set();
    const topics = new Set();
    channels.forEach(ch => {
      if (!ch.joined) return;
      ch.handlers.forEach(h => {
        if (h.type === 'postgres_changes') tables.add(h.filter.table);
        else topics.add(ch.name);
      });
    });
    return { tables: [...tables], topics: [...topics] };
  }

  function nextDelay() {
    if (failures > 0) return Math.min(3000 * 2 ** (failures - 1), 30000);
    if (engineKey) return 2000;
    if (readSession()) return 3000;
    return 45000; // cliente comum: só precisa saber de mudança no cardápio
  }

  function schedule(ms = nextDelay()) {
    if ([...channels].some(ch => ch.joined)) timer.set(ms);
    else timer.clear();
  }

  function deliver(ev) {
    [...channels].forEach(ch => {
      if (!ch.joined) return;
      ch.handlers.forEach(h => {
        try {
          if (ev.kind === 'broadcast') {
            if (h.type === 'broadcast' && ch.name === ev.topic && h.filter.event === ev.event) {
              h.callback({ type: 'broadcast', event: ev.event, payload: ev.payload });
            }
            return;
          }
          if (h.type !== 'postgres_changes' || h.filter.table !== ev.table) return;
          if (h.filter.event !== '*' && h.filter.event !== ev.event) return;
          const only = /^id=eq\.(.+)$/.exec(h.filter.filter || '');
          if (only && only[1] !== (ev.new?.id ?? ev.old?.id)) return;
          h.callback({ eventType: ev.event, schema: 'public', table: ev.table, new: ev.new || {}, old: ev.old || {} });
        } catch (e) {
          console.warn('[API] erro ao tratar novidade:', e);
        }
      });
    });
  }

  async function poll() {
    if (polling) return;
    // Cliente com a aba escondida não precisa consultar
    if (isBrowser && !readSession() && document.visibilityState === 'hidden') { schedule(); return; }
    polling = true;
    try {
      const body = { action: 'poll', client: clientId, ...interests() };
      if (cursor !== null) Object.assign(body, { after: cursor, seen });
      const { data, error } = await call(body);
      if (error) {
        failures++;
        if (failures === 3) [...channels].forEach(ch => ch.setStatus('CHANNEL_ERROR'));
      } else {
        failures = 0;
        cursor = data.cursor;
        const fresh = data.events.filter(ev => !seen.includes(ev.id));
        seen = [...new Set([...seen, ...data.recent])].filter(id => id > cursor - 25);
        [...channels].forEach(ch => ch.setStatus('SUBSCRIBED'));
        fresh.forEach(deliver);
      }
    } finally {
      polling = false;
      schedule();
    }
  }
  if (isBrowser) {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') schedule(0);
    });
  }

  class Channel {
    constructor(name) {
      this.name = name;
      this.topic = `realtime:${name}`;
      this.handlers = [];
      this.joined = false;
      this.status = null;
    }
    on(type, filter, callback) { this.handlers.push({ type, filter, callback }); return this; }
    subscribe(callback) {
      this.callback = callback;
      this.joined = true;
      channels.add(this);
      // Só vale a partir de agora: o que veio antes a tela já buscou
      schedule(0);
      return this;
    }
    setStatus(status) {
      if (!this.joined || this.status === status) return;
      this.status = status;
      try { this.callback?.(status); } catch (e) {}
    }
    async send({ event, payload }) {
      const { error } = await call({ action: 'broadcast', client: clientId, topic: this.name, event, payload });
      return error ? 'error' : 'ok';
    }
  }

  // ---------------------------------------------------------------- interface
  return {
    from: (table) => new Query(table),
    rpc: (name, args = {}) => call({ action: 'rpc', name, args }),
    channel: (name) => new Channel(name),
    getChannels: () => [...channels],
    removeChannel: async (ch) => {
      if (!ch) return 'ok';
      ch.joined = false;
      channels.delete(ch);
      schedule();
      return 'ok';
    },
    auth: {
      getSession: async () => ({ data: { session: readSession() }, error: null }),
      signInWithPassword: async ({ email, password }) => {
        const res = await call({ action: 'login', username: String(email || '').split('@')[0], password });
        if (res.error) return { data: { session: null, user: null }, error: res.error };
        setSession(res.data, 'SIGNED_IN');
        return { data: { session: res.data, user: res.data.user }, error: null };
      },
      signOut: async () => {
        if (!readSession()) return { error: null };
        const leaving = call({ action: 'logout' }, { keepalive: true });
        setSession(null, 'SIGNED_OUT');
        await leaving;
        return { error: null };
      },
      onAuthStateChange: (callback) => {
        authListeners.add(callback);
        setTimeout(() => { if (authListeners.has(callback)) callback('INITIAL_SESSION', readSession()); }, 0);
        return { data: { subscription: { unsubscribe: () => authListeners.delete(callback) } } };
      }
    },
    storage: {
      createBucket: async () => ({ data: null, error: null }),
      from: (bucket) => ({
        upload: async (path, file) => {
          const form = new FormData();
          form.append('path', path);
          form.append('file', file, path.split('/').pop());
          return call(null, { form });
        },
        getPublicUrl: (path) => {
          const base = isBrowser ? new URL(uploadsUrl, window.location.origin).href : uploadsUrl;
          return { data: { publicUrl: `${base}/${bucket}/${path}` } };
        }
      })
    }
  };
}
