#!/usr/bin/env node
// Fam Todo: one shared family list. Zero framework; web-push and SimpleWebAuthn.
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const webpush = require('web-push');

const PORT = Number(process.env.PORT || 8080);
const HOST = process.env.HOST || '0.0.0.0';
const DATA = process.env.DATA_DIR || path.join(__dirname, 'data');
const PUBLIC_URL = (process.env.PUBLIC_URL || `http://localhost:${PORT}`).replace(/\/$/, '');
const VAPID_SUBJECT = process.env.VAPID_SUBJECT || 'mailto:admin@example.com';
const STATIC = path.join(__dirname, 'public');

fs.mkdirSync(DATA, { recursive: true });
const file = (n) => path.join(DATA, n);

function readJSON(name, fallback) {
  try { return JSON.parse(fs.readFileSync(file(name), 'utf8')); } catch { return fallback; }
}
function writeJSON(name, obj) {
  const tmp = file(name + '.tmp');
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2));
  fs.renameSync(tmp, file(name));
}

const auth = require('./auth')({ dataDir: DATA, publicUrl: PUBLIC_URL });
auth.migrate();

// ---------- CLI ----------
const [cmd, ...rawArgs] = process.argv.slice(2);
if (cmd) {
  const flags = rawArgs.filter((a) => a.startsWith('--'));
  const arg = rawArgs.filter((a) => !a.startsWith('--')).join(' ').trim();
  const user = () => { const u = auth.findUser(arg); if (!u) { console.error(`No user "${arg}".`); process.exit(1); } return u; };
  const need = (usage) => { if (!arg) { console.error(`Usage: node server.js ${usage}`); process.exit(1); } };
  try {
    if (cmd === 'invite') {
      need('invite <name> [--admin]');
      const u = auth.findUser(arg) || auth.createUser(arg, { admin: flags.includes('--admin') });
      console.log(`${u.name}${u.admin ? ' (admin)' : ''}: ${auth.createInvite(u.id)}`);
    } else if (cmd === 'users') {
      for (const u of auth.listUsers()) console.log([u.name, u.admin ? 'admin' : '', `${u.passkeys} passkey(s)`, `${u.sessions} session(s)`, u.invitePending ? 'invite pending' : ''].join('\t'));
    } else if (cmd === 'admin') {
      need('admin <name> [--off]');
      const u = auth.updateUser(user().id, { admin: !flags.includes('--off') });
      console.log(`${u.name}: ${u.admin ? 'admin' : 'not admin'}`);
    } else if (cmd === 'reset') {
      need('reset <name>');
      console.log(`${arg}: passkeys and sessions removed. New link: ${auth.resetUser(user().id)}`);
    } else if (cmd === 'remove') {
      need('remove <name>');
      auth.removeUser(user().id);
      console.log(`Removed ${arg}.`);
    } else if (cmd === 'token') {
      need('token <name>');
      console.log(`${arg}: ${auth.createToken(arg)}\n(Shown once. Send as "Authorization: Bearer <token>".)`);
    } else if (cmd === 'tokens') {
      for (const t of auth.listTokens()) console.log(`${t.name}\t${t.id}\t${new Date(t.createdAt).toISOString().slice(0, 10)}`);
    } else if (cmd === 'revoke-token') {
      need('revoke-token <name|id>');
      console.log(`Revoked ${auth.removeToken(arg)} token(s).`);
    } else {
      console.log(`Commands (no command = start server):
  invite <name> [--admin]   new user + one-time link (or a new link for an existing user)
  users                     list users
  admin <name> [--off]      make admin / remove admin
  reset <name>              remove passkeys + sessions, print a new link
  remove <name>             delete user
  token <name>              API token for an agent
  tokens                    list API tokens
  revoke-token <name|id>`);
    }
  } catch (e) { console.error(e.message); process.exit(1); }
  process.exit(0);
}

// ---------- State ----------
let vapid = readJSON('vapid.json', null);
if (!vapid) { vapid = webpush.generateVAPIDKeys(); writeJSON('vapid.json', vapid); }
webpush.setVapidDetails(VAPID_SUBJECT, vapid.publicKey, vapid.privateKey);

const db = readJSON('db.json', { items: [], subs: {} });
const save = () => writeJSON('db.json', db);
const newId = () => crypto.randomBytes(6).toString('hex');
const lower = (s) => String(s).toLocaleLowerCase('is');

// Lists. Before lists existed there was one list; its items move into a default list.
if (!db.lists || !db.lists.length) db.lists = [{ id: newId(), name: 'Listi', pos: 0, createdAt: Date.now(), by: '' }];
for (const i of db.items) if (!i.listId || !db.lists.some((l) => l.id === i.listId)) i.listId = db.lists[0].id;

// Push subscriptions used to be keyed by device key; move them to the migrated user.
const legacy = auth.takeLegacy();
for (const [k, subs] of Object.entries(db.subs)) {
  const uid = legacy[auth.hash(k)];
  if (uid) { db.subs[uid] = (db.subs[uid] || []).concat(subs); delete db.subs[k]; }
}
for (const k of Object.keys(db.subs)) if (!auth.exists(k)) delete db.subs[k];
save();

const lists = () => [...db.lists].sort((a, b) => a.pos - b.pos);
// A list by id or (case-insensitive) name; no ref = the first list.
const findList = (ref) => (ref ? db.lists.find((l) => l.id === ref) || db.lists.find((l) => lower(l.name) === lower(ref)) : lists()[0]);
function sorted(listId) {
  const its = listId ? db.items.filter((i) => i.listId === listId) : db.items;
  const active = its.filter((i) => !i.done).sort((a, b) => a.pos - b.pos);
  const done = its.filter((i) => i.done).sort((a, b) => b.doneAt - a.doneAt);
  return [...active, ...done];
}
const topPos = (listId) => Math.min(0, ...db.items.filter((i) => !i.done && i.listId === listId).map((i) => i.pos)) - 1;
const state = () => JSON.stringify({ lists: lists(), items: sorted() });
function cleanListName(name) {
  const n = String(name || '').trim().slice(0, 60);
  if (!n) throw Object.assign(new Error('Nafn vantar'), { status: 400 });
  return n;
}

// ---------- Live sync (SSE) ----------
const clients = new Map(); // res -> identity id
function broadcast() {
  const msg = `data: ${state()}\n\n`;
  for (const [res, id] of clients) {
    if (auth.exists(id)) res.write(msg); else { clients.delete(res); res.end(); } // removed user: cut off
  }
}
setInterval(() => { for (const res of clients.keys()) res.write(': ping\n\n'); }, 25000);

// ---------- Push ----------
// The notification title is the list's name; tapping it opens that list.
async function notify(fromId, list, body) {
  const payload = JSON.stringify({ title: db.lists.length > 1 ? list.name : 'Fam Todo', body, list: list.id });
  let dirty = false;
  await Promise.all(Object.entries(db.subs).map(async ([key, subs]) => {
    if (key === fromId || !auth.exists(key)) return;
    for (const sub of [...subs]) {
      try { await webpush.sendNotification(sub, payload, { TTL: 3600 }); }
      catch (e) {
        if (e.statusCode === 404 || e.statusCode === 410) {
          db.subs[key] = db.subs[key].filter((s) => s.endpoint !== sub.endpoint);
          dirty = true;
        } else console.error('push failed', e.statusCode || e.message);
      }
    }
  }));
  if (dirty) save();
}

// ---------- HTTP helpers ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.ico': 'image/x-icon', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.json': 'application/json' };

function send(res, code, obj, headers = {}) {
  const body = typeof obj === 'string' ? obj : JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': typeof obj === 'string' ? 'text/plain; charset=utf-8' : 'application/json', 'Cache-Control': 'no-store', ...headers });
  res.end(body);
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let s = '';
    req.on('data', (c) => { s += c; if (s.length > 1e5) { reject(new Error('too big')); req.destroy(); } });
    req.on('end', () => { try { resolve(s ? JSON.parse(s) : {}); } catch (e) { reject(e); } });
  });
}
const VENDOR = {
  '/apple-touch-icon.png': path.join(STATIC, 'icon-180.png'), // the path icon fetchers (password managers etc.) try
  '/vendor/webauthn.js': path.join(__dirname, 'node_modules/@simplewebauthn/browser/dist/bundle/index.umd.min.js'),
};
// index.html links its scripts and styles as /app.js?v=<content hash>, so a page can never run
// with a stale copy from any cache (browser, service worker or CDN). Hashes are taken at startup.
const stamp = (p) => crypto.createHash('sha256').update(fs.readFileSync(VENDOR[p] || path.join(STATIC, p))).digest('hex').slice(0, 10);
const INDEX = fs.readFileSync(path.join(STATIC, 'index.html'), 'utf8')
  .replace(/(src|href)="(\/(?:app\.js|style\.css|vendor\/webauthn\.js))"/g, (_, a, p) => `${a}="${p}?v=${stamp(p)}"`);

function serveStatic(res, p) {
  if (p === '/' || p === '/index.html') {
    res.writeHead(200, { 'Content-Type': MIME['.html'], 'Cache-Control': 'no-cache' });
    return res.end(INDEX);
  }
  const fp = VENDOR[p] || path.join(STATIC, path.normalize(p));
  if (!VENDOR[p] && !fp.startsWith(STATIC + path.sep)) return send(res, 404, 'Not found');
  fs.readFile(fp, (err, data) => {
    if (err) return send(res, 404, 'Not found');
    res.writeHead(200, { 'Content-Type': MIME[path.extname(fp)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(data);
  });
}

// ---------- Routes ----------
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;

  if (p === '/manifest.webmanifest') {
    return send(res, 200, JSON.stringify({
      name: 'Fam Todo', short_name: 'Fam Todo', lang: 'is', start_url: '/', scope: '/', id: '/',
      display: 'standalone', background_color: '#f6f4ef', theme_color: '#2f6f4f',
      icons: [192, 512].map((s) => ({ src: `/icon-${s}.png`, sizes: `${s}x${s}`, type: 'image/png', purpose: 'any maskable' })),
    }), { 'Content-Type': 'application/manifest+json' });
  }
  if (!p.startsWith('/api/')) return serveStatic(res, p);

  // Cookie auth + SameSite=Lax already blocks cross-site writes; also refuse foreign Origins.
  if (req.method !== 'GET' && req.headers.origin && req.headers.origin !== auth.origin) return send(res, 403, { error: 'Rangur uppruni' });

  try {
    // ----- Sign-in (no session needed) -----
    if (p === '/api/auth/invite' && req.method === 'GET') return send(res, 200, auth.inviteInfo(url.searchParams.get('i')));
    if (p === '/api/auth/register/options' && req.method === 'POST') return send(res, 200, await auth.registerOptions((await readBody(req)).invite));
    if (p === '/api/auth/register/verify' && req.method === 'POST') {
      const b = await readBody(req);
      return send(res, 200, { ok: true }, await auth.registerVerify(b.invite, b.response, req));
    }
    if (p === '/api/auth/login/options' && req.method === 'POST') return send(res, 200, await auth.loginOptions());
    if (p === '/api/auth/login/verify' && req.method === 'POST') return send(res, 200, { ok: true }, await auth.loginVerify((await readBody(req)).response, req));

    const me = auth.identify(req);
    if (!me) return send(res, 401, { error: 'Ekki innskráð(ur)' });

    if (p === '/api/auth/logout' && req.method === 'POST') return send(res, 200, { ok: true }, me.session ? auth.endSession(me.session) : {});
    if (p === '/api/me' && req.method === 'GET') return send(res, 200, { id: me.id, name: me.name, admin: me.admin, passkey: me.kind === 'user' ? auth.passkeyInfo(me.id) : null });

    // ----- Admin -----
    if (p.startsWith('/api/admin/')) {
      if (!me.admin) return send(res, 403, { error: 'Aðeins fyrir stjórnendur' });
      if (p === '/api/admin/users' && req.method === 'GET') return send(res, 200, { users: auth.listUsers() });
      if (p === '/api/admin/users' && req.method === 'POST') {
        const b = await readBody(req);
        const u = auth.createUser(b.name, { admin: !!b.admin });
        return send(res, 201, { user: u, url: auth.createInvite(u.id) });
      }
      const um = /^\/api\/admin\/users\/(\w+)(\/invite|\/reset)?$/.exec(p);
      if (um && req.method === 'POST' && um[2] === '/invite') return send(res, 200, { url: auth.createInvite(um[1]) });
      if (um && req.method === 'POST' && um[2] === '/reset') return send(res, 200, { url: auth.resetUser(um[1]) });
      if (um && !um[2] && req.method === 'PATCH') return send(res, 200, auth.updateUser(um[1], await readBody(req), me.id));
      if (um && !um[2] && req.method === 'DELETE') {
        auth.removeUser(um[1], me.id);
        delete db.subs[um[1]]; save(); broadcast();
        return send(res, 200, { ok: true });
      }
      if (p === '/api/admin/tokens' && req.method === 'GET') return send(res, 200, { tokens: auth.listTokens() });
      if (p === '/api/admin/tokens' && req.method === 'POST') return send(res, 201, { token: auth.createToken((await readBody(req)).name) });
      const tm = /^\/api\/admin\/tokens\/(\w+)$/.exec(p);
      if (tm && req.method === 'DELETE') { auth.removeToken(tm[1]); return send(res, 200, { ok: true }); }
      return send(res, 404, { error: 'Fannst ekki' });
    }

    // ----- Lists -----
    if (p === '/api/lists' && req.method === 'GET') {
      return send(res, 200, { lists: lists().map((l) => ({ ...l, open: db.items.filter((i) => i.listId === l.id && !i.done).length })) });
    }
    if (p === '/api/lists' && req.method === 'POST') {
      const name = cleanListName((await readBody(req)).name);
      if (db.lists.some((l) => lower(l.name) === lower(name))) return send(res, 409, { error: 'Listi með þessu nafni er til' });
      const list = { id: newId(), name, pos: Math.max(0, ...db.lists.map((l) => l.pos)) + 1, createdAt: Date.now(), by: me.name };
      db.lists.push(list);
      save(); broadcast();
      return send(res, 201, list);
    }
    // Body: { ids: [...] } = list ids in the desired order.
    if (p === '/api/lists/reorder' && req.method === 'POST') {
      const { ids } = await readBody(req);
      if (!Array.isArray(ids)) return send(res, 400, { error: 'ids vantar' });
      ids.forEach((id, n) => { const l = db.lists.find((x) => x.id === id); if (l) l.pos = n; });
      save(); broadcast();
      return send(res, 200, { ok: true });
    }

    const lm = /^\/api\/lists\/(\w+)$/.exec(p);
    if (lm) {
      const list = db.lists.find((l) => l.id === lm[1]);
      if (!list) return send(res, 404, { error: 'Listinn fannst ekki' });
      if (req.method === 'PATCH') {
        const name = cleanListName((await readBody(req)).name);
        if (db.lists.some((l) => l !== list && lower(l.name) === lower(name))) return send(res, 409, { error: 'Listi með þessu nafni er til' });
        list.name = name;
        save(); broadcast();
        return send(res, 200, list);
      }
      if (req.method === 'DELETE') {
        if (db.lists.length === 1) return send(res, 400, { error: 'Það þarf að vera a.m.k. einn listi' });
        db.lists = db.lists.filter((l) => l !== list);
        db.items = db.items.filter((i) => i.listId !== list.id);
        save(); broadcast();
        return send(res, 200, { ok: true });
      }
    }
    // ----- Items -----
    // ?list=<id or name> picks a list; without it JSON has every list's items, text is grouped by list.
    if (p === '/api/items' && req.method === 'GET') {
      const ref = url.searchParams.get('list');
      const list = ref && findList(ref);
      if (ref && !list) return send(res, 404, { error: 'Listinn fannst ekki' });
      const line = (i) => `${i.done ? '[x]' : '[ ]'} ${i.text}  (${i.id})`;
      if (url.searchParams.get('format') === 'text') {
        const out = list ? sorted(list.id).map(line) : lists().flatMap((l) => [`# ${l.name}`, ...sorted(l.id).map(line), '']);
        return send(res, 200, out.join('\n').trimEnd() + '\n');
      }
      return send(res, 200, list ? { list, items: sorted(list.id) } : { lists: lists(), items: sorted() });
    }

    if (p === '/api/events' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
      res.write(`data: ${state()}\n\n`);
      clients.set(res, me.id);
      req.on('close', () => clients.delete(res));
      return;
    }

    // Body: { text, list? } where list is an id or name (default: first list).
    if (p === '/api/items' && req.method === 'POST') {
      const b = await readBody(req);
      const list = findList(b.list);
      if (!list) return send(res, 404, { error: 'Listinn fannst ekki' });
      const t = String(b.text || '').trim().slice(0, 500);
      if (!t) return send(res, 400, { error: 'Texti vantar' });
      // Re-adding something already checked off on that list just unchecks it (moved to the top) instead of duplicating it.
      const old = db.items.find((i) => i.listId === list.id && i.done && lower(i.text) === lower(t));
      if (old) {
        Object.assign(old, { done: false, doneAt: null, pos: topPos(list.id) });
        save(); broadcast();
        notify(me.id, list, `${me.name} bætti við: ${old.text}`);
        return send(res, 200, old);
      }
      const item = { id: newId(), listId: list.id, text: t, done: false, pos: topPos(list.id), doneAt: null, by: me.name, createdAt: Date.now() };
      db.items.push(item);
      save(); broadcast();
      notify(me.id, list, `${me.name} bætti við: ${t}`);
      return send(res, 201, item);
    }

    const m = /^\/api\/items\/([\w-]+)$/.exec(p);
    if (m) {
      const item = db.items.find((i) => i.id === m[1]);
      if (!item) return send(res, 404, { error: 'Fannst ekki' });
      if (req.method === 'DELETE') {
        db.items = db.items.filter((i) => i !== item);
        save(); broadcast();
        return send(res, 200, { ok: true });
      }
      if (req.method === 'PATCH') {
        const b = await readBody(req);
        if (typeof b.text === 'string' && b.text.trim()) item.text = b.text.trim().slice(0, 500);
        if (b.list !== undefined) {
          const to = findList(b.list);
          if (!to) return send(res, 404, { error: 'Listinn fannst ekki' });
          if (to.id !== item.listId) { item.listId = to.id; if (!item.done) item.pos = topPos(to.id); }
        }
        if (typeof b.done === 'boolean' && b.done !== item.done) {
          item.done = b.done;
          const list = db.lists.find((l) => l.id === item.listId);
          if (b.done) { item.doneAt = Date.now(); notify(me.id, list, `${me.name} kláraði: ${item.text}`); }
          else { item.doneAt = null; item.pos = topPos(item.listId); }
        }
        save(); broadcast();
        return send(res, 200, item);
      }
    }

    // Body: { ids: [...] } = active item ids (of one list) in the desired order.
    if (p === '/api/reorder' && req.method === 'POST') {
      const { ids } = await readBody(req);
      if (!Array.isArray(ids)) return send(res, 400, { error: 'ids vantar' });
      ids.forEach((id, n) => { const it = db.items.find((i) => i.id === id && !i.done); if (it) it.pos = n; });
      save(); broadcast();
      return send(res, 200, { ok: true });
    }

    if (p === '/api/push/key' && req.method === 'GET') return send(res, 200, { publicKey: vapid.publicKey });
    if (p === '/api/push/subscribe' && req.method === 'POST') {
      const sub = await readBody(req);
      if (!sub || !sub.endpoint) return send(res, 400, { error: 'Vantar áskrift' });
      db.subs[me.id] = (db.subs[me.id] || []).filter((s) => s.endpoint !== sub.endpoint).concat(sub);
      save();
      return send(res, 200, { ok: true });
    }
    if (p === '/api/push/unsubscribe' && req.method === 'POST') {
      const { endpoint } = await readBody(req);
      db.subs[me.id] = (db.subs[me.id] || []).filter((s) => s.endpoint !== endpoint);
      save();
      return send(res, 200, { ok: true });
    }

    send(res, 404, { error: 'Fannst ekki' });
  } catch (e) {
    send(res, e.status || 400, { error: String(e.message || e) });
  }
});

server.listen(PORT, HOST, () => console.log(`Fam Todo on http://${HOST}:${PORT}  (public: ${PUBLIC_URL})`));
