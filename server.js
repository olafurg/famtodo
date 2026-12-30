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
      // token <name> --as <user>: the token sees and changes what that user can.
      const at = rawArgs.indexOf('--as');
      const name = (at < 0 ? rawArgs : rawArgs.slice(0, at)).join(' ').trim();
      const as = at < 0 ? '' : rawArgs.slice(at + 1).join(' ').trim();
      if (!name || (at >= 0 && !as)) { console.error('Usage: node server.js token <name> [--as <user>]'); process.exit(1); }
      const u = as && auth.findUser(as);
      if (as && !u) { console.error(`No user "${as}".`); process.exit(1); }
      console.log(`${name}${u ? ` (as ${u.name})` : ' (no user: open lists only)'}: ${auth.createToken(name, u && u.id)}\n(Shown once. Send as "Authorization: Bearer <token>".)`);
    } else if (cmd === 'token-user') {
      // token-user <token name|id> --as <user>   (or --none)
      const at = rawArgs.indexOf('--as');
      const tok = (at < 0 ? rawArgs.filter((x) => x !== '--none') : rawArgs.slice(0, at)).join(' ').trim();
      const as = at < 0 ? '' : rawArgs.slice(at + 1).join(' ').trim();
      if (!tok || (!as && !flags.includes('--none'))) { console.error('Usage: node server.js token-user <token name|id> --as <user> | --none'); process.exit(1); }
      const u = as && auth.findUser(as);
      if (as && !u) { console.error(`No user "${as}".`); process.exit(1); }
      const n = auth.setTokenUser(tok, u && u.id);
      if (!n) { console.error(`No token "${tok}".`); process.exit(1); }
      console.log(`${tok}: ${u ? `now acts as ${u.name}` : 'no user (open lists only)'}`);
    } else if (cmd === 'tokens') {
      for (const t of auth.listTokens()) console.log(`${t.name}\t${t.id}\t${new Date(t.createdAt).toISOString().slice(0, 10)}\t${t.userName ? 'as ' + t.userName : 'open lists only'}`);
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
  token <name> [--as <user>]  API token for an agent, acting as <user> (without: open lists only)
  token-user <token> --as <user> | --none   change which user a token acts as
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
if (!db.lists) db.lists = [{ id: newId(), name: 'Listi', pos: 0, createdAt: Date.now(), by: '' }];
if (db.lists.length) for (const i of db.items) if (!i.listId || !db.lists.some((l) => l.id === i.listId)) i.listId = db.lists[0].id;
db.items = db.items.filter((i) => db.lists.some((l) => l.id === i.listId));
// Sharing. A list is open (every user is on it; leaving only hides it, in `left`) or closed
// (only `owners` and `members`). Lists from before sharing become open, owned by their
// creator, or by the admins if the creator is unknown.
for (const l of db.lists) {
  if (Array.isArray(l.owners)) continue;
  const creator = l.by && auth.findUser(l.by);
  Object.assign(l, { open: true, owners: creator ? [creator.id] : auth.people().filter((u) => u.admin).map((u) => u.id), members: [], left: [] });
}
db.order = db.order || {}; // user id -> list ids in that user's drawer order

// Push subscriptions used to be keyed by device key; move them to the migrated user.
const legacy = auth.takeLegacy();
for (const [k, subs] of Object.entries(db.subs)) {
  const uid = legacy[auth.hash(k)];
  if (uid) { db.subs[uid] = (db.subs[uid] || []).concat(subs); delete db.subs[k]; }
}
for (const k of Object.keys(db.subs)) if (!auth.exists(k)) delete db.subs[k];
save();

// ----- Access. `uid` is the user an identity acts as (null for a token tied to no user). -----
const canSee = (l, uid) => l.open || (!!uid && (l.owners.includes(uid) || l.members.includes(uid)));
const onList = (l, uid) => canSee(l, uid) && !(l.open && l.left.includes(uid)); // shown in the drawer
const isOwner = (l, uid) => !!uid && l.owners.includes(uid);
function roleErr(msg = 'Aðeins eigendur geta gert þetta') { return Object.assign(new Error(msg), { status: 403 }); }

// The lists in uid's drawer, in uid's order (lists not yet placed go last, oldest first).
function myLists(uid) {
  const order = db.order[uid] || [];
  const at = (l) => { const n = order.indexOf(l.id); return n < 0 ? order.length : n; };
  return db.lists.filter((l) => onList(l, uid)).sort((a, b) => at(a) - at(b) || (a.pos ?? 0) - (b.pos ?? 0) || a.createdAt - b.createdAt);
}
// A list uid can reach, by id or (case-insensitive) name; drawer lists win a name clash. No ref = uid's first list.
function findList(ref, uid) {
  if (!ref) return myLists(uid)[0];
  const seen = [...myLists(uid), ...db.lists.filter((l) => canSee(l, uid))];
  return seen.find((l) => l.id === ref) || seen.find((l) => lower(l.name) === lower(ref));
}
// What a client gets for a list: no `left`, plus the caller's role.
function listView(l, uid) {
  return { id: l.id, name: l.name, open: l.open, by: l.by, createdAt: l.createdAt, owners: l.owners, members: l.open ? [] : l.members, sort: l.sort || null, role: isOwner(l, uid) ? 'owner' : canSee(l, uid) ? 'member' : null };
}
// A list's sort mode, shared by everyone on it: none (manual order, by drag) or { by, dir }.
// by: alpha (Icelandic a-ö, case ignored), added (when added, or re-added), edited (last text or note edit,
// else when added). The manual order (pos) is kept while sorted, so switching back restores it.
// Keep in step with byMode in public/app.js.
const SORTS = ['alpha', 'added', 'edited'];
const collator = new Intl.Collator('is', { sensitivity: 'base', numeric: true });
const addedAt = (i) => i.addedAt || i.createdAt || 0;
const SORT_KEYS = { alpha: (a, b) => collator.compare(a.text, b.text), added: (a, b) => addedAt(a) - addedAt(b), edited: (a, b) => (a.editedAt || addedAt(a)) - (b.editedAt || addedAt(b)) };
function byMode(sort) {
  if (!sort) return (a, b) => a.pos - b.pos;
  const k = SORT_KEYS[sort.by], d = sort.dir === 'desc' ? -1 : 1;
  return (a, b) => d * k(a, b) || a.pos - b.pos;
}
function cleanSort(s) {
  if (s === null || s === 'manual' || (s && s.by === 'manual')) return undefined;
  if (!s || !SORTS.includes(s.by)) throw Object.assign(new Error(`sort.by: ${SORTS.join(', ')} eða manual`), { status: 400 });
  return { by: s.by, dir: s.dir === 'desc' ? 'desc' : 'asc' };
}
function sorted(listIds) {
  const its = db.items.filter((i) => listIds.includes(i.listId));
  const active = listIds.flatMap((id) => {
    const l = db.lists.find((x) => x.id === id);
    return its.filter((i) => !i.done && i.listId === id).sort(byMode(l && l.sort));
  });
  const done = its.filter((i) => i.done).sort((a, b) => b.doneAt - a.doneAt);
  return [...active, ...done];
}
// An item may have a short note: one line, up to 200 characters. Keep LINK, noteParts and noteOver
// in step with public/app.js.
const LINK = /(?:https?:\/\/|www\.)[^\s<>"]+|[\p{L}\d-]+(?:\.[\p{L}\d-]+)*\.(?:is|com|net|org|io|app|dev|eu|dk|no|se|fi|de|uk)(?![\p{L}\d.@-]*[\p{L}\d@])(?:[\/?#][^\s<>"]*)?/giu;
// Splits a note into plain strings and links ({ href, label }). A link shows as just its site.
function noteParts(note) {
  const out = [];
  let at = 0;
  for (const m of note.matchAll(LINK)) {
    if (/[@\p{L}\d.\/-]$/u.test(note.slice(at, m.index))) continue; // part of an e-mail address or a longer word
    let raw = m[0].replace(/[.,;:!?'"“”»\]]+$/, '');
    while (raw.endsWith(')') && raw.split(')').length > raw.split('(').length) raw = raw.slice(0, -1).replace(/[.,;:!?]+$/, '');
    const href = /^https?:/i.test(raw) ? raw : 'https://' + raw;
    const label = raw.replace(/^https?:\/\//i, '').replace(/^www\./i, '').split(/[\/?#]/)[0];
    if (!label || !URL.canParse(href)) continue;
    out.push(note.slice(at, m.index), { href, label });
    at = m.index + raw.length;
  }
  return [...out, note.slice(at)].filter(Boolean);
}
// Links count as their short label, so a long address doesn't use up the limit (or get cut in half).
// Returns how many characters over the limit a note is (0 or less = fits).
const noteOver = (note) => note.length > 2000 ? note.length - 2000 : noteParts(note).reduce((n, p) => n + (p.label || p).length, 0) - 200;
function cleanNote(v) {
  if (v !== null && typeof v !== 'string') throw Object.assign(new Error('note: texti eða null'), { status: 400 });
  const note = (v || '').replace(/\s+/g, ' ').trim();
  if (noteOver(note) > 0) throw Object.assign(new Error('Minnispunktur má mest vera 200 stafir'), { status: 400 });
  return note || undefined; // undefined = no note, left out of the JSON
}
const topPos = (listId) => Math.min(0, ...db.items.filter((i) => !i.done && i.listId === listId).map((i) => i.pos)) - 1;
function state(uid) {
  const mine = myLists(uid);
  return JSON.stringify({
    lists: mine.map((l) => listView(l, uid)),
    items: sorted(mine.map((l) => l.id)),
    others: db.lists.filter((l) => l.open && !onList(l, uid)).map((l) => ({ id: l.id, name: l.name })), // open lists uid left
    people: auth.people().map(({ id, name }) => ({ id, name })),
  });
}
function cleanListName(name, uid, except) {
  const n = String(name || '').trim().slice(0, 60);
  if (!n) throw Object.assign(new Error('Nafn vantar'), { status: 400 });
  if (db.lists.some((l) => l !== except && canSee(l, uid) && lower(l.name) === lower(n))) throw Object.assign(new Error('Listi með þessu nafni er til'), { status: 409 });
  return n;
}
function deleteList(l) {
  db.lists = db.lists.filter((x) => x !== l);
  db.items = db.items.filter((i) => i.listId !== l.id);
}

// Removed users drop off every list. A list left with no owner gets one: its longest-standing
// member (closed) or the oldest user who still has it (open). A closed list with nobody left is deleted.
function prune() {
  const people = auth.people();
  const ok = new Set(people.map((u) => u.id));
  let dirty = false;
  for (const l of [...db.lists]) {
    for (const k of ['owners', 'members', 'left']) {
      const kept = l[k].filter((id) => ok.has(id));
      if (kept.length !== l[k].length) { l[k] = kept; dirty = true; }
    }
    if (l.owners.length) continue;
    const heir = l.open ? (people.find((u) => !l.left.includes(u.id)) || people[0] || {}).id : l.members[0];
    if (heir) { l.owners = [heir]; l.members = l.members.filter((id) => id !== heir); l.left = l.left.filter((id) => id !== heir); dirty = true; }
    else if (!l.open) { deleteList(l); dirty = true; }
  }
  for (const k of Object.keys(db.order)) if (!ok.has(k)) { delete db.order[k]; dirty = true; }
  return dirty;
}
if (prune()) save();

// ---------- Live sync (SSE) ----------
const clients = new Map(); // res -> identity
function broadcast() {
  const msgs = new Map(); // uid -> message: everyone gets their own lists
  for (const [res, me] of clients) {
    if (!auth.exists(me.id)) { clients.delete(res); res.end(); continue; } // removed user: cut off
    const uid = me.uid;
    if (!msgs.has(uid)) msgs.set(uid, `data: ${state(uid)}\n\n`);
    res.write(msgs.get(uid));
  }
}
setInterval(() => {
  for (const res of clients.keys()) res.write(': ping\n\n');
  if (prune()) { save(); broadcast(); } // catches users removed from the command line
}, 25000);

// ---------- Push ----------
// The notification title is the list's name; tapping it opens that list.
// Only people who have the list in their drawer are told.
async function notify(fromId, list, body) {
  const payload = JSON.stringify({ title: list.name, body, list: list.id });
  let dirty = false;
  await Promise.all(Object.entries(db.subs).map(async ([key, subs]) => {
    if (key === fromId || !auth.exists(key) || !onList(list, key)) return;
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
        delete db.subs[um[1]]; prune(); save(); broadcast();
        return send(res, 200, { ok: true });
      }
      if (p === '/api/admin/tokens' && req.method === 'GET') return send(res, 200, { tokens: auth.listTokens() });
      if (p === '/api/admin/tokens' && req.method === 'POST') return send(res, 201, { token: auth.createToken((await readBody(req)).name, me.uid) });
      const tm = /^\/api\/admin\/tokens\/(\w+)$/.exec(p);
      if (tm && req.method === 'DELETE') { auth.removeToken(tm[1]); return send(res, 200, { ok: true }); }
      return send(res, 404, { error: 'Fannst ekki' });
    }

    // ----- Lists -----
    const uid = me.uid;
    if (p === '/api/people' && req.method === 'GET') return send(res, 200, { people: auth.people().map(({ id, name }) => ({ id, name })) });
    if (p === '/api/lists' && req.method === 'GET') {
      return send(res, 200, { lists: myLists(uid).map((l) => ({ ...listView(l, uid), openItems: db.items.filter((i) => i.listId === l.id && !i.done).length })) });
    }
    // Body: { name, open } — a new list is closed unless open is true. The creator owns it.
    if (p === '/api/lists' && req.method === 'POST') {
      if (!uid) throw roleErr('Þessi lykill er ekki tengdur notanda');
      const b = await readBody(req);
      const name = cleanListName(b.name, uid);
      const list = { id: newId(), name, open: b.open === true, owners: [uid], members: [], left: [], createdAt: Date.now(), by: me.name };
      db.lists.push(list);
      db.order[uid] = [...myLists(uid).map((l) => l.id).filter((id) => id !== list.id), list.id];
      save(); broadcast();
      return send(res, 201, listView(list, uid));
    }
    // Body: { ids: [...] } = list ids in the desired order, for the caller only.
    if (p === '/api/lists/reorder' && req.method === 'POST') {
      if (!uid) throw roleErr('Þessi lykill er ekki tengdur notanda');
      const { ids } = await readBody(req);
      if (!Array.isArray(ids)) return send(res, 400, { error: 'ids vantar' });
      const mine = new Set(myLists(uid).map((l) => l.id));
      db.order[uid] = ids.filter((id) => mine.has(id));
      save(); broadcast();
      return send(res, 200, { ok: true });
    }

    const lm = /^\/api\/lists\/(\w+)(\/leave|\/join|\/people\/\w+)?$/.exec(p);
    if (lm) {
      const list = db.lists.find((l) => l.id === lm[1] && canSee(l, uid));
      if (!list) return send(res, 404, { error: 'Listinn fannst ekki' });
      const done = () => { save(); broadcast(); return send(res, 200, listView(list, uid)); };
      // Body: { name?, open?, sort? }. Anyone on the list can rename or sort; only owners open or close it.
      if (!lm[2] && req.method === 'PATCH') {
        const b = await readBody(req);
        if (b.name !== undefined) list.name = cleanListName(b.name, uid, list);
        if (b.sort !== undefined) { const s = cleanSort(b.sort); if (s) list.sort = s; else delete list.sort; }
        if (typeof b.open === 'boolean' && b.open !== list.open) {
          if (!isOwner(list, uid)) throw roleErr();
          // Closing keeps everyone who had it in their drawer; opening gives it to everyone.
          if (!b.open) list.members = auth.people().map((u) => u.id).filter((id) => !list.left.includes(id) && !list.owners.includes(id));
          else list.members = [];
          list.left = [];
          list.open = b.open;
        }
        return done();
      }
      if (!lm[2] && req.method === 'DELETE') {
        if (!isOwner(list, uid)) throw roleErr();
        deleteList(list);
        save(); broadcast();
        return send(res, 200, { ok: true });
      }
      // Leave: the last owner can't (make someone else owner, or delete the list).
      if (lm[2] === '/leave' && req.method === 'POST') {
        if (!uid) throw roleErr('Þessi lykill er ekki tengdur notanda');
        if (isOwner(list, uid) && list.owners.length === 1) return send(res, 400, { error: 'Þú ert eini eigandinn. Gerðu einhvern annan að eiganda fyrst, eða eyddu listanum.' });
        list.owners = list.owners.filter((id) => id !== uid);
        list.members = list.members.filter((id) => id !== uid);
        if (list.open && !list.left.includes(uid)) list.left.push(uid);
        return done();
      }
      // Join an open list you left.
      if (lm[2] === '/join' && req.method === 'POST') {
        if (!uid || !list.open) return send(res, 400, { error: 'Aðeins hægt að ganga í opna lista' });
        list.left = list.left.filter((id) => id !== uid);
        return done();
      }
      // PUT /people/:user { role: 'owner' | 'member' } adds someone or changes their role;
      // DELETE /people/:user takes them off a closed list. Owners only.
      if (lm[2] && lm[2].startsWith('/people/')) {
        if (!isOwner(list, uid)) throw roleErr();
        const who = lm[2].slice(8);
        if (!auth.exists(who) || who.startsWith('t:')) return send(res, 404, { error: 'Notandi fannst ekki' });
        const lastOwner = list.owners.length === 1 && list.owners[0] === who;
        if (req.method === 'PUT') {
          const { role } = await readBody(req);
          if (role !== 'owner' && role !== 'member') return send(res, 400, { error: 'role þarf að vera owner eða member' });
          if (role === 'member' && lastOwner) return send(res, 400, { error: 'Það þarf að vera a.m.k. einn eigandi' });
          list.owners = list.owners.filter((id) => id !== who);
          list.members = list.members.filter((id) => id !== who);
          if (role === 'owner') list.owners.push(who);
          else if (!list.open) list.members.push(who);
          list.left = list.left.filter((id) => id !== who);
          return done();
        }
        if (req.method === 'DELETE') {
          if (list.open) return send(res, 400, { error: 'Allir eru á opnum lista. Lokaðu honum fyrst.' });
          if (lastOwner) return send(res, 400, { error: 'Það þarf að vera a.m.k. einn eigandi' });
          list.owners = list.owners.filter((id) => id !== who);
          list.members = list.members.filter((id) => id !== who);
          return done();
        }
      }
    }
    // ----- Items -----
    // ?list=<id or name> picks a list; without it JSON has every list's items, text is grouped by list.
    if (p === '/api/items' && req.method === 'GET') {
      const ref = url.searchParams.get('list');
      const list = ref && findList(ref, uid);
      if (ref && !list) return send(res, 404, { error: 'Listinn fannst ekki' });
      const line = (i) => `${i.done ? '[x]' : '[ ]'} ${i.text}  (${i.id})${i.note ? `\n    ${i.note}` : ''}`;
      const mine = myLists(uid);
      if (url.searchParams.get('format') === 'text') {
        const out = list ? sorted([list.id]).map(line) : mine.flatMap((l) => [`# ${l.name}`, ...sorted([l.id]).map(line), '']);
        return send(res, 200, out.join('\n').trimEnd() + '\n');
      }
      return send(res, 200, list ? { list: listView(list, uid), items: sorted([list.id]) } : { lists: mine.map((l) => listView(l, uid)), items: sorted(mine.map((l) => l.id)) });
    }

    if (p === '/api/events' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
      res.write(`data: ${state(uid)}\n\n`);
      clients.set(res, me);
      req.on('close', () => clients.delete(res));
      return;
    }

    // Body: { text, list?, note? } where list is an id or name (default: first list).
    if (p === '/api/items' && req.method === 'POST') {
      const b = await readBody(req);
      const list = findList(b.list, uid);
      if (!list) return send(res, 404, { error: 'Listinn fannst ekki' });
      const t = String(b.text || '').trim().slice(0, 500);
      if (!t) return send(res, 400, { error: 'Texti vantar' });
      const note = b.note === undefined ? undefined : cleanNote(b.note);
      // Re-adding something already checked off on that list just unchecks it (moved to the top) instead of duplicating it.
      const old = db.items.find((i) => i.listId === list.id && i.done && lower(i.text) === lower(t));
      if (old) {
        Object.assign(old, { done: false, doneAt: null, pos: topPos(list.id), addedAt: Date.now() });
        if (b.note !== undefined) old.note = note; // otherwise it keeps the note it had
        save(); broadcast();
        notify(me.id, list, `${me.name} bætti við: ${old.text}`);
        return send(res, 200, old);
      }
      const item = { id: newId(), listId: list.id, text: t, note, done: false, pos: topPos(list.id), doneAt: null, by: me.name, createdAt: Date.now() };
      db.items.push(item);
      save(); broadcast();
      notify(me.id, list, `${me.name} bætti við: ${t}`);
      return send(res, 201, item);
    }

    const m = /^\/api\/items\/([\w-]+)$/.exec(p);
    if (m) {
      const item = db.items.find((i) => i.id === m[1]);
      const from = item && db.lists.find((l) => l.id === item.listId);
      if (!item || !canSee(from, uid)) return send(res, 404, { error: 'Fannst ekki' });
      if (req.method === 'DELETE') {
        db.items = db.items.filter((i) => i !== item);
        save(); broadcast();
        return send(res, 200, { ok: true });
      }
      if (req.method === 'PATCH') {
        const b = await readBody(req);
        const note = b.note === undefined ? item.note : cleanNote(b.note);
        if (note !== item.note) { item.note = note; item.editedAt = Date.now(); }
        if (typeof b.text === 'string' && b.text.trim() && b.text.trim().slice(0, 500) !== item.text) {
          item.text = b.text.trim().slice(0, 500);
          item.editedAt = Date.now();
        }
        if (b.list !== undefined) {
          const to = findList(b.list, uid);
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
      const ok = new Set(db.lists.filter((l) => canSee(l, uid)).map((l) => l.id));
      ids.forEach((id, n) => { const it = db.items.find((i) => i.id === id && !i.done && ok.has(i.listId)); if (it) it.pos = n; });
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
