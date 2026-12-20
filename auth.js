// Users, invites, passkeys (WebAuthn), sessions and API tokens. Stored in data/auth.json.
// Both the server and the CLI write auth.json, so every change is load -> mutate -> save in one tick,
// and reads re-load the file when its mtime changes.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const {
  generateRegistrationOptions, verifyRegistrationResponse,
  generateAuthenticationOptions, verifyAuthenticationResponse,
} = require('@simplewebauthn/server');

const DAY = 864e5;
const INVITE_TTL = 7 * DAY;
const SESSION_TTL = 3650 * DAY;
const CHALLENGE_TTL = 5 * 60e3;

module.exports = function createAuth({ dataDir, publicUrl }) {
  const FILE = path.join(dataDir, 'auth.json');
  const origin = new URL(publicUrl).origin;
  const rpID = new URL(publicUrl).hostname;
  const secure = origin.startsWith('https:');

  const random = (n) => crypto.randomBytes(n).toString('base64url');
  const hash = (s) => crypto.createHash('sha256').update(String(s)).digest('base64url');
  const newId = () => crypto.randomBytes(8).toString('hex');

  // ---------- Store ----------
  let cache = { mtime: -1, data: null };
  function load() {
    let m = 0;
    try { m = fs.statSync(FILE).mtimeMs; } catch {}
    if (m !== cache.mtime || !cache.data) {
      let data;
      try { data = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { data = {}; }
      cache = { mtime: m, data: { users: {}, invites: {}, sessions: {}, tokens: {}, legacy: {}, ...data } };
    }
    return cache.data;
  }
  function save(a) {
    const tmp = FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(a, null, 2));
    fs.renameSync(tmp, FILE);
    cache = { mtime: fs.statSync(FILE).mtimeMs, data: a };
  }
  function change(fn) { const a = load(); const r = fn(a); save(a); return r; }

  // ---------- Migration from the old devices.json (one key per device) ----------
  // Each old key becomes a one-time invite (90 days) for a user with that name, so existing
  // links and installed apps lead straight to "create a passkey".
  function migrate() {
    const old = path.join(dataDir, 'devices.json');
    if (fs.existsSync(FILE) || !fs.existsSync(old)) return;
    const devs = JSON.parse(fs.readFileSync(old, 'utf8'));
    const a = load();
    for (const [key, d] of Object.entries(devs)) {
      let u = findUser(a, d.name);
      if (!u) { u = { id: newId(), name: d.name, admin: false, createdAt: d.createdAt || Date.now(), credentials: [] }; a.users[u.id] = u; }
      a.invites[hash(key)] = { userId: u.id, createdAt: Date.now(), expiresAt: Date.now() + 90 * DAY };
      a.legacy[hash(key)] = u.id; // lets the server move push subscriptions over
    }
    save(a);
    fs.renameSync(old, old + '.migrated');
    console.log(`Migrated ${Object.keys(devs).length} device key(s) to users. Make yourself admin: node server.js admin "<name>"`);
  }

  // ---------- Users ----------
  const findUser = (a, nameOrId) => a.users[nameOrId] ||
    Object.values(a.users).find((u) => u.name.toLocaleLowerCase('is') === String(nameOrId).toLocaleLowerCase('is'));
  const cleanName = (n) => String(n || '').trim().slice(0, 40);

  function publicUser(a, u) {
    const now = Date.now();
    return {
      id: u.id, name: u.name, admin: !!u.admin, createdAt: u.createdAt,
      passkeys: u.credentials.length,
      sessions: Object.values(a.sessions).filter((s) => s.userId === u.id).length,
      invitePending: Object.values(a.invites).some((i) => i.userId === u.id && i.expiresAt > now),
    };
  }
  const listUsers = () => { const a = load(); return Object.values(a.users).sort((x, y) => x.createdAt - y.createdAt).map((u) => publicUser(a, u)); };

  function createUser(name, { admin = false } = {}) {
    name = cleanName(name);
    if (!name) throw httpError(400, 'Nafn vantar');
    return change((a) => {
      if (findUser(a, name)) throw httpError(409, 'Notandi með þessu nafni er til');
      const first = !Object.values(a.users).some((u) => u.admin);
      const u = { id: newId(), name, admin: admin || first, createdAt: Date.now(), credentials: [] };
      a.users[u.id] = u;
      return publicUser(a, u);
    });
  }

  // A new one-time link for a user (new user, new device, or after a reset). Older links for them stop working.
  function createInvite(userId) {
    const token = random(24);
    change((a) => {
      if (!a.users[userId]) throw httpError(404, 'Notandi fannst ekki');
      for (const [h, i] of Object.entries(a.invites)) if (i.userId === userId) delete a.invites[h];
      a.invites[hash(token)] = { userId, createdAt: Date.now(), expiresAt: Date.now() + INVITE_TTL };
    });
    return `${publicUrl}/?i=${token}`;
  }

  function updateUser(id, { admin, name }, actingId) {
    return change((a) => {
      const u = a.users[id];
      if (!u) throw httpError(404, 'Notandi fannst ekki');
      if (typeof name === 'string' && cleanName(name)) {
        const other = findUser(a, cleanName(name));
        if (other && other.id !== id) throw httpError(409, 'Notandi með þessu nafni er til');
        u.name = cleanName(name);
      }
      if (typeof admin === 'boolean') {
        if (!admin && id === actingId) throw httpError(400, 'Þú getur ekki tekið stjórnandaréttindi af sjálfum þér');
        if (!admin && u.admin && Object.values(a.users).filter((x) => x.admin).length === 1) throw httpError(400, 'Það þarf að vera a.m.k. einn stjórnandi');
        u.admin = admin;
      }
      return publicUser(a, u);
    });
  }

  function removeUser(id, actingId) {
    if (id === actingId) throw httpError(400, 'Þú getur ekki eytt sjálfum þér');
    change((a) => {
      if (!a.users[id]) throw httpError(404, 'Notandi fannst ekki');
      delete a.users[id];
      for (const k of ['invites', 'sessions']) for (const [h, x] of Object.entries(a[k])) if (x.userId === id) delete a[k][h];
    });
  }

  // Lost phone etc: drop all passkeys and sessions, hand out a fresh link.
  function resetUser(id) {
    change((a) => {
      const u = a.users[id];
      if (!u) throw httpError(404, 'Notandi fannst ekki');
      u.credentials = [];
      for (const [h, s] of Object.entries(a.sessions)) if (s.userId === id) delete a.sessions[h];
    });
    return createInvite(id);
  }

  // ---------- API tokens (for agents; passkeys need a human) ----------
  // A token acts as a user (`userId`): it sees and changes exactly the lists that user can.
  // Tokens without a user (made before list sharing) only reach open lists.
  function createToken(name, userId) {
    name = cleanName(name);
    if (!name) throw httpError(400, 'Nafn vantar');
    const token = 'ft_' + random(32);
    change((a) => {
      if (userId && !a.users[userId]) throw httpError(404, 'Notandi fannst ekki');
      a.tokens[hash(token)] = { id: newId(), name, createdAt: Date.now(), userId: userId || null };
    });
    return token;
  }
  const listTokens = () => {
    const a = load();
    return Object.values(a.tokens).sort((x, y) => x.createdAt - y.createdAt)
      .map((t) => ({ ...t, userName: (a.users[t.userId] || {}).name || null }));
  };
  // Just ids and names, oldest first: enough for picking list members.
  const people = () => Object.values(load().users).sort((x, y) => x.createdAt - y.createdAt).map((u) => ({ id: u.id, name: u.name, admin: !!u.admin, createdAt: u.createdAt }));
  // Point an existing token at a user (or at none, with userId null).
  function setTokenUser(idOrName, userId) {
    return change((a) => {
      if (userId && !a.users[userId]) throw httpError(404, 'Notandi fannst ekki');
      let n = 0;
      for (const t of Object.values(a.tokens)) if (t.id === idOrName || t.name === idOrName) { t.userId = userId || null; n++; }
      return n;
    });
  }
  function removeToken(idOrName) {
    return change((a) => {
      let n = 0;
      for (const [h, t] of Object.entries(a.tokens)) if (t.id === idOrName || t.name === idOrName) { delete a.tokens[h]; n++; }
      return n;
    });
  }

  // ---------- Request identity ----------
  // Returns { id, name, admin, kind: 'user' | 'token', uid } or null. uid is the user whose lists
  // this identity sees: the user itself, or the user a token acts as (null if none).
  function identify(req) {
    const a = load();
    const h = req.headers.authorization;
    if (h && h.startsWith('Bearer ')) {
      const t = a.tokens[hash(h.slice(7).trim())];
      return t ? { id: 't:' + t.id, name: t.name, admin: false, kind: 'token', uid: a.users[t.userId] ? t.userId : null } : null;
    }
    const m = /(?:^|;\s*)s=([^;]+)/.exec(req.headers.cookie || '');
    if (!m) return null;
    const sh = hash(decodeURIComponent(m[1]));
    const s = a.sessions[sh];
    const u = s && a.users[s.userId];
    if (!u || s.expiresAt < Date.now()) return null;
    if (Date.now() - s.lastSeen > DAY) change((b) => { if (b.sessions[sh]) b.sessions[sh].lastSeen = Date.now(); });
    return { id: u.id, name: u.name, admin: !!u.admin, kind: 'user', uid: u.id, session: sh };
  }
  const exists = (id) => { const a = load(); return id.startsWith('t:') ? Object.values(a.tokens).some((t) => 't:' + t.id === id) : !!a.users[id]; };

  function startSession(userId, req) {
    const token = random(32);
    change((a) => {
      a.sessions[hash(token)] = { userId, createdAt: Date.now(), lastSeen: Date.now(), expiresAt: Date.now() + SESSION_TTL, ua: String(req.headers['user-agent'] || '').slice(0, 200) };
    });
    return { 'Set-Cookie': `s=${token}; Path=/; Max-Age=${SESSION_TTL / 1000}; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}` };
  }
  function endSession(sessionHash) {
    change((a) => { delete a.sessions[sessionHash]; });
    return { 'Set-Cookie': `s=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}` };
  }

  // ---------- WebAuthn ----------
  const pending = new Map(); // challenge -> { kind, userId?, inviteHash?, expires }
  function remember(challenge, info) {
    const now = Date.now();
    for (const [c, p] of pending) if (p.expires < now) pending.delete(c);
    if (pending.size > 1000) throw httpError(429, 'Of margar tilraunir, reyndu aftur');
    pending.set(challenge, { ...info, expires: now + CHALLENGE_TTL });
  }
  function takeChallenge(response, kind) {
    let c;
    try { c = JSON.parse(Buffer.from(response.response.clientDataJSON, 'base64url')).challenge; } catch {}
    const p = c && pending.get(c);
    pending.delete(c);
    if (!p || p.kind !== kind || p.expires < Date.now()) throw httpError(400, 'Útrunnin tilraun, reyndu aftur');
    return { challenge: c, ...p };
  }
  function validInvite(a, token) {
    const i = token && a.invites[hash(token)];
    return i && i.expiresAt > Date.now() && a.users[i.userId] ? i : null;
  }
  function inviteInfo(token) {
    const a = load();
    const i = validInvite(a, token);
    if (!i) throw httpError(404, 'Hlekkurinn er útrunninn eða þegar notaður');
    return { name: a.users[i.userId].name };
  }

  // How the passkey is labelled in password managers (1Password, iCloud Keychain...): the user's name.
  const passkeyNames = (u) => ({ userName: u.name, userDisplayName: u.name });
  // For PublicKeyCredential.signalCurrentUserDetails(): lets the browser update a saved passkey's name.
  function passkeyInfo(userId) {
    const u = load().users[userId];
    if (!u) return null;
    const n = passkeyNames(u);
    return { rpId: rpID, userId: Buffer.from(u.id, 'hex').toString('base64url'), name: n.userName, displayName: n.userDisplayName };
  }

  async function registerOptions(token) {
    const a = load();
    const i = validInvite(a, token);
    if (!i) throw httpError(404, 'Hlekkurinn er útrunninn eða þegar notaður');
    const u = a.users[i.userId];
    const opts = await generateRegistrationOptions({
      rpName: 'Fam Todo', rpID, ...passkeyNames(u),
      userID: new Uint8Array(Buffer.from(u.id, 'hex')),
      attestationType: 'none',
      excludeCredentials: u.credentials.map((c) => ({ id: c.id, transports: c.transports })),
      authenticatorSelection: { residentKey: 'required', userVerification: 'preferred' },
    });
    remember(opts.challenge, { kind: 'reg', userId: u.id, inviteHash: hash(token) });
    return opts;
  }

  async function registerVerify(token, response, req) {
    const p = takeChallenge(response, 'reg');
    if (p.inviteHash !== hash(token) || !validInvite(load(), token)) throw httpError(400, 'Hlekkurinn er útrunninn eða þegar notaður');
    const v = await verifyRegistrationResponse({ response, expectedChallenge: p.challenge, expectedOrigin: origin, expectedRPID: rpID, requireUserVerification: false });
    if (!v.verified) throw httpError(400, 'Staðfesting mistókst');
    const { credential, credentialBackedUp } = v.registrationInfo;
    change((a) => {
      const u = a.users[p.userId];
      if (!u) throw httpError(404, 'Notandi fannst ekki');
      u.credentials.push({
        id: credential.id, publicKey: Buffer.from(credential.publicKey).toString('base64url'),
        counter: credential.counter, transports: credential.transports || [], backedUp: credentialBackedUp,
        createdAt: Date.now(), lastUsed: Date.now(),
      });
      delete a.invites[p.inviteHash];
    });
    return startSession(p.userId, req);
  }

  async function loginOptions() {
    const opts = await generateAuthenticationOptions({ rpID, userVerification: 'preferred' });
    remember(opts.challenge, { kind: 'auth' });
    return opts;
  }

  async function loginVerify(response, req) {
    const p = takeChallenge(response, 'auth');
    const a = load();
    const u = Object.values(a.users).find((x) => x.credentials.some((c) => c.id === response.id));
    if (!u) throw httpError(400, 'Þessi aðgangslykill er ekki skráður. Biddu stjórnanda um nýjan hlekk.');
    const c = u.credentials.find((x) => x.id === response.id);
    const v = await verifyAuthenticationResponse({
      response, expectedChallenge: p.challenge, expectedOrigin: origin, expectedRPID: rpID, requireUserVerification: false,
      credential: { id: c.id, publicKey: new Uint8Array(Buffer.from(c.publicKey, 'base64url')), counter: c.counter, transports: c.transports },
    });
    if (!v.verified) throw httpError(400, 'Staðfesting mistókst');
    change((b) => {
      const cc = b.users[u.id] && b.users[u.id].credentials.find((x) => x.id === c.id);
      if (cc) { cc.counter = v.authenticationInfo.newCounter; cc.lastUsed = Date.now(); }
    });
    return startSession(u.id, req);
  }

  // Old device key -> user id (for moving push subscriptions after migration).
  function takeLegacy() { const a = load(); const l = a.legacy; if (!Object.keys(l).length) return {}; change((b) => { b.legacy = {}; }); return Object.fromEntries(Object.entries(l)); }

  return {
    origin, hash, migrate, load, findUser: (n) => findUser(load(), n),
    listUsers, createUser, createInvite, updateUser, removeUser, resetUser,
    createToken, listTokens, removeToken, setTokenUser, people,
    identify, exists, endSession,
    inviteInfo, passkeyInfo, registerOptions, registerVerify, loginOptions, loginVerify, takeLegacy,
  };
};

function httpError(status, message) { const e = new Error(message); e.status = status; return e; }
module.exports.httpError = httpError;
