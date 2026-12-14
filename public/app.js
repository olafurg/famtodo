const $ = (s) => document.querySelector(s);
const show = (id) => { for (const m of ['app', 'login', 'invite']) $('#' + m).hidden = m !== id; };

// Everything (all lists' items) is kept locally so the app opens instantly and works offline.
let lists = [], items = [];
try { ({ lists = [], items = [] } = JSON.parse(localStorage.getItem('state') || '{}')); } catch {}
let cur = null;      // id of the list on screen
try { cur = localStorage.getItem('list'); localStorage.removeItem('items'); } catch {}
let me = null;      // { id, name, admin } once signed in
let busy = false;    // editing or dragging: hold off re-rendering
let pending = false; // a server update arrived while busy

async function api(method, path, body) {
  const res = await fetch(path, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && me) { me = null; showLogin(); } // session ended while the app was open
  if (!res.ok) throw new Error(data.error || res.statusText);
  return data;
}

function persist() { try { localStorage.setItem('state', JSON.stringify({ lists, items })); } catch {} }
function setItems(next) {
  items = next;
  persist();
  if (busy) pending = true; else render();
}
function setState(data) {
  lists = data.lists;
  setItems(data.items);
}
const curList = () => lists.find((l) => l.id === cur) || lists[0];

function render() {
  pending = false;
  const list = curList();
  if (list && list.id !== cur) selectList(list.id, { quiet: true });
  renderTabs();
  const mine = items.filter((i) => list && i.listId === list.id);
  const active = mine.filter((i) => !i.done);
  const done = mine.filter((i) => i.done);
  $('#active').replaceChildren(...active.map(row));
  $('#done').replaceChildren(...done.map(row));
  $('#empty').hidden = active.length > 0;
  $('#doneTitle').hidden = done.length === 0;
}

function row(item) {
  const li = document.createElement('li');
  li.dataset.id = item.id;
  if (item.done) li.className = 'done';
  li.innerHTML = `${item.done ? '' : '<span class="handle" aria-label="Draga">⋮⋮</span>'}
    <button class="check" aria-label="${item.done ? 'Taka af' : 'Klára'}"><span>${item.done ? '✓' : ''}</span></button>
    <span class="text"></span>
    <button class="del" aria-label="Eyða" title="Eyða">×</button>`;
  li.querySelector('.text').textContent = item.text;
  return li;
}

// ---------- Actions ----------
$('#add').addEventListener('submit', async (e) => {
  e.preventDefault();
  const input = $('#text');
  const text = input.value.trim();
  if (!text) return;
  if (!curList()) return;
  input.value = '';
  const list = curList().id;
  const lc = text.toLocaleLowerCase('is');
  const old = items.find((i) => i.listId === list && i.done && i.text.toLocaleLowerCase('is') === lc);
  setItems(old ? [{ ...old, done: false }, ...items.filter((i) => i !== old)] : [{ id: 'tmp', listId: list, text, done: false }, ...items]);
  try { await api('POST', '/api/items', { text, list }); } catch { input.value = text; }
});

document.addEventListener('click', (e) => {
  const li = e.target.closest('#active li, #done li');
  if (!li) return;
  const id = li.dataset.id;
  const item = items.find((i) => i.id === id);
  if (!item) return;

  if (e.target.closest('.check')) {
    const done = !item.done;
    const rest = items.filter((i) => i !== item);
    const updated = { ...item, done };
    setItems(done ? [...rest.filter((i) => !i.done), updated, ...rest.filter((i) => i.done)] : [updated, ...rest]);
    api('PATCH', `/api/items/${id}`, { done });
  } else if (e.target.closest('.del')) {
    setItems(items.filter((i) => i !== item));
    api('DELETE', `/api/items/${id}`);
  } else if (e.target.closest('.text')) {
    startEdit(li, item);
  }
});

function startEdit(li, item) {
  const el = li.querySelector('.text');
  if (el.isContentEditable) return;
  busy = true;
  el.contentEditable = 'true';
  el.focus();
  const finish = (saveIt) => {
    el.removeEventListener('blur', onBlur);
    el.removeEventListener('keydown', onKey);
    el.contentEditable = 'false';
    busy = false;
    const text = el.textContent.trim();
    if (saveIt && text && text !== item.text) {
      item.text = text;
      api('PATCH', `/api/items/${item.id}`, { text });
    } else el.textContent = item.text;
    if (pending) render();
  };
  const onBlur = () => finish(true);
  const onKey = (e) => {
    if (e.key === 'Enter') { e.preventDefault(); el.blur(); }
    if (e.key === 'Escape') { el.textContent = item.text; el.blur(); }
  };
  el.addEventListener('blur', onBlur);
  el.addEventListener('keydown', onKey);
}

// ---------- Drag to reorder (pointer events: works with touch and mouse) ----------
$('#active').addEventListener('pointerdown', (e) => {
  const handle = e.target.closest('.handle');
  if (!handle) return;
  e.preventDefault();
  const li = handle.closest('li');
  const list = li.parentElement;
  const grab = e.clientY - li.getBoundingClientRect().top;
  busy = true;
  li.classList.add('dragging');
  handle.setPointerCapture(e.pointerId);

  const move = (ev) => {
    li.style.transform = '';
    const others = [...list.children].filter((c) => c !== li);
    const before = others.find((c) => { const r = c.getBoundingClientRect(); return ev.clientY < r.top + r.height / 2; });
    list.insertBefore(li, before || null);
    li.style.transform = `translateY(${ev.clientY - grab - li.getBoundingClientRect().top}px)`;
  };
  const up = () => {
    handle.removeEventListener('pointermove', move);
    handle.removeEventListener('pointerup', up);
    handle.removeEventListener('pointercancel', up);
    li.style.transform = '';
    li.classList.remove('dragging');
    busy = false;
    const ids = [...list.children].map((c) => c.dataset.id);
    const byId = Object.fromEntries(items.map((i) => [i.id, i]));
    const moved = new Set(ids);
    setItems([...ids.map((id) => byId[id]).filter(Boolean), ...items.filter((i) => !moved.has(i.id))]);
    api('POST', '/api/reorder', { ids });
  };
  handle.addEventListener('pointermove', move);
  handle.addEventListener('pointerup', up);
  handle.addEventListener('pointercancel', up);
});

// ---------- Lists ----------
function selectList(id, { quiet = false, dir = 0 } = {}) {
  cur = id;
  try { localStorage.setItem('list', id); } catch {}
  if (quiet) return;
  render();
  if (dir) { // little slide in the direction of the swipe
    const ul = $('#lists-body');
    ul.classList.remove('from-left', 'from-right');
    void ul.offsetWidth;
    ul.classList.add(dir > 0 ? 'from-right' : 'from-left');
  }
  const tab = $(`#tabs [data-list="${id}"]`);
  if (tab) tab.scrollIntoView({ behavior: 'smooth', inline: 'nearest', block: 'nearest' });
}

function renderTabs() {
  const tabs = lists.map((l) => {
    const open = items.filter((i) => i.listId === l.id && !i.done).length;
    const on = l === curList();
    const b = document.createElement('button');
    b.className = 'tab' + (on ? ' on' : '');
    b.dataset.list = l.id;
    b.setAttribute('aria-pressed', on);
    if (on) b.title = 'Ýttu aftur til að breyta';
    b.append(l.name);
    if (open) { const c = document.createElement('span'); c.className = 'count'; c.textContent = open; b.append(c); }
    if (on) { const m = document.createElement('span'); m.className = 'more'; m.textContent = '⋯'; m.setAttribute('aria-label', 'Breyta lista'); b.append(m); }
    return b;
  });
  const add = document.createElement('button');
  add.className = 'tab add'; add.textContent = '+'; add.title = 'Nýr listi'; add.setAttribute('aria-label', 'Nýr listi');
  $('#tabs').replaceChildren(...tabs, add);
}

$('#tabs').addEventListener('click', (e) => {
  const t = e.target.closest('.tab');
  if (!t || tabDrag.justDropped) return;
  if (t.classList.contains('add')) return openListDialog(null);
  if (t.dataset.list === cur) return openListDialog(curList());
  selectList(t.dataset.list);
});

// Press and hold a chip, then drag sideways to reorder lists.
// Holding first keeps a quick swipe free for scrolling the chip bar, and a tap for switching.
const tabDrag = { timer: null, on: false, justDropped: false };
$('#tabs').addEventListener('pointerdown', (e) => {
  const chip = e.target.closest('.tab:not(.add)');
  if (!chip || e.button > 0) return;
  const bar = $('#tabs');
  const start = { x: e.clientX, y: e.clientY };
  let grab = 0;
  const cleanup = () => {
    clearTimeout(tabDrag.timer);
    bar.removeEventListener('pointermove', move);
    bar.removeEventListener('pointerup', up);
    bar.removeEventListener('pointercancel', up);
  };
  const move = (ev) => {
    if (!tabDrag.on) {
      if (Math.hypot(ev.clientX - start.x, ev.clientY - start.y) > 8) cleanup(); // a scroll, not a hold
      return;
    }
    chip.style.transform = '';
    const others = [...bar.querySelectorAll('.tab:not(.add)')].filter((c) => c !== chip);
    const before = others.find((c) => { const r = c.getBoundingClientRect(); return ev.clientX < r.left + r.width / 2; });
    bar.insertBefore(chip, before || bar.querySelector('.add'));
    chip.style.transform = `translateX(${ev.clientX - grab - chip.getBoundingClientRect().left}px)`;
  };
  const up = () => {
    cleanup();
    if (!tabDrag.on) return;
    tabDrag.on = false; busy = false;
    chip.style.transform = '';
    chip.classList.remove('dragging');
    bar.classList.remove('sorting');
    tabDrag.justDropped = true; setTimeout(() => { tabDrag.justDropped = false; }, 0); // swallow the click
    const ids = [...bar.querySelectorAll('.tab:not(.add)')].map((c) => c.dataset.list);
    if (ids.join() === lists.map((l) => l.id).join()) return render();
    lists = ids.map((id) => lists.find((l) => l.id === id));
    persist(); render();
    api('POST', '/api/lists/reorder', { ids });
  };
  tabDrag.timer = setTimeout(() => {
    tabDrag.on = true; busy = true;
    grab = start.x - chip.getBoundingClientRect().left;
    chip.classList.add('dragging');
    bar.classList.add('sorting');
    try { bar.setPointerCapture(e.pointerId); } catch {}
    if (navigator.vibrate) navigator.vibrate(10);
  }, 350);
  bar.addEventListener('pointermove', move);
  bar.addEventListener('pointerup', up);
  bar.addEventListener('pointercancel', up);
});
// While dragging, stop the browser from scrolling the bar or opening a long-press menu.
$('#tabs').addEventListener('touchmove', (e) => { if (tabDrag.on) e.preventDefault(); }, { passive: false });
$('#tabs').addEventListener('contextmenu', (e) => e.preventDefault());

// Swipe sideways on the list to switch lists.
let swipe = null;
$('#lists-body').addEventListener('touchstart', (e) => {
  if (busy || e.touches.length !== 1 || e.target.closest('.handle, [contenteditable="true"]')) return (swipe = null);
  swipe = { x: e.touches[0].clientX, y: e.touches[0].clientY };
}, { passive: true });
$('#lists-body').addEventListener('touchend', (e) => {
  if (!swipe || busy) return;
  const dx = e.changedTouches[0].clientX - swipe.x, dy = e.changedTouches[0].clientY - swipe.y;
  swipe = null;
  if (Math.abs(dx) < 70 || Math.abs(dy) > Math.abs(dx) / 2) return;
  const n = lists.indexOf(curList()) + (dx < 0 ? 1 : -1);
  if (lists[n]) selectList(lists[n].id, { dir: dx < 0 ? 1 : -1 });
});

let editing = null; // the list being edited in the dialog, or null for a new one
function openListDialog(list) {
  editing = list;
  $('#listDlgTitle').textContent = list ? 'Breyta lista' : 'Nýr listi';
  $('#listName').value = list ? list.name : '';
  $('#listSave').textContent = list ? 'Vista' : 'Búa til';
  $('#listDelete').hidden = !list || lists.length < 2;
  $('#listErr').hidden = true;
  $('#listDlg').showModal();
  $('#listName').focus();
}
$('#listDlg').addEventListener('click', (e) => { if (e.target === $('#listDlg') || e.target.closest('[data-close]')) $('#listDlg').close(); });
$('#listForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const name = $('#listName').value.trim();
  if (!name) return;
  try {
    if (editing) {
      await api('PATCH', `/api/lists/${editing.id}`, { name });
      lists = lists.map((l) => (l.id === editing.id ? { ...l, name } : l));
      render();
    } else {
      const l = await api('POST', '/api/lists', { name });
      if (!lists.some((x) => x.id === l.id)) lists = [...lists, l];
      selectList(l.id);
    }
    $('#listDlg').close();
  } catch (err) { $('#listErr').textContent = err.message; $('#listErr').hidden = false; }
});
$('#listDelete').addEventListener('click', async () => {
  const n = items.filter((i) => i.listId === editing.id).length;
  if (!confirm(`Eyða listanum „${editing.name}“${n ? ` og ${n} atriðum á honum` : ''}?`)) return;
  try {
    await api('DELETE', `/api/lists/${editing.id}`);
    const i = lists.findIndex((l) => l.id === editing.id);
    lists = lists.filter((l) => l.id !== editing.id);
    items = items.filter((x) => x.listId !== editing.id);
    persist();
    $('#listDlg').close();
    selectList((lists[i] || lists[i - 1] || lists[0]).id);
  } catch (err) { $('#listErr').textContent = err.message; $('#listErr').hidden = false; }
});

// ---------- Live sync ----------
let es = null;
function connect() {
  es = new EventSource('/api/events');
  es.onopen = () => { $('#status').hidden = true; };
  es.onmessage = (e) => setState(JSON.parse(e.data));
  es.onerror = async () => {
    $('#status').hidden = false;
    if (es.readyState === EventSource.CLOSED) {
      es.close();
      // Closed for good: maybe signed out or removed. Check before retrying.
      try { await api('GET', '/api/me'); setTimeout(connect, 3000); } catch {}
    }
  };
}

// ---------- Push notifications ----------
const pushSupported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

async function currentSub() {
  if (!pushSupported) return null;
  const reg = await navigator.serviceWorker.ready;
  return reg.pushManager.getSubscription();
}
async function updateBell() {
  $('#bell').textContent = (await currentSub()) ? '🔔' : '🔕';
}
$('#bell').addEventListener('click', async () => {
  if (!pushSupported) { $('#hint').hidden = false; return; }
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.getSubscription();
  if (sub) {
    await api('POST', '/api/push/unsubscribe', { endpoint: sub.endpoint });
    await sub.unsubscribe();
  } else {
    if ((await Notification.requestPermission()) !== 'granted') return alert('Tilkynningar eru ekki leyfðar á þessu tæki.');
    const { publicKey } = await api('GET', '/api/push/key');
    const s = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(publicKey) });
    await api('POST', '/api/push/subscribe', s.toJSON());
  }
  updateBell();
});
function b64ToBytes(s) {
  const b = atob((s + '='.repeat((4 - (s.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
}

// ---------- Passkeys: sign in / accept invite ----------
const WA = window.SimpleWebAuthnBrowser;
const err = (el, e) => {
  el.hidden = !e;
  if (!e) return;
  el.textContent = e.name === 'NotAllowedError' ? 'Hætt við eða ekki leyft. Reyndu aftur.' : (e.message || String(e));
};

// Options are fetched ahead of the tap: Safari wants the passkey prompt to follow the tap right away.
let loginOpts = null;
const prepLogin = () => api('POST', '/api/auth/login/options').then((o) => { loginOpts = o; }).catch(() => {});
function showLogin() {
  if (es) es.close();
  show('login');
  $('#bell').hidden = true;
  $('#menuBtn').hidden = true;
  if (!WA.browserSupportsWebAuthn()) return err($('#loginErr'), new Error('Þessi vafri styður ekki aðgangslykla.'));
  prepLogin();
}
$('#loginBtn').addEventListener('click', async () => {
  err($('#loginErr'), null);
  try {
    if (!loginOpts) await prepLogin();
    const response = await WA.startAuthentication({ optionsJSON: loginOpts });
    await api('POST', '/api/auth/login/verify', { response });
    location.replace('/');
  } catch (e) { err($('#loginErr'), e); loginOpts = null; prepLogin(); }
});

let inviteToken = null, regOpts = null;
const prepRegister = () => api('POST', '/api/auth/register/options', { invite: inviteToken }).then((o) => { regOpts = o; }).catch((e) => err($('#inviteErr'), e));
async function showInvite(token) {
  const { name } = await api('GET', `/api/auth/invite?i=${encodeURIComponent(token)}`); // throws if used/expired
  inviteToken = token;
  $('#inviteName').textContent = name;
  show('invite');
  if (!WA.browserSupportsWebAuthn()) return err($('#inviteErr'), new Error('Þessi vafri styður ekki aðgangslykla.'));
  prepRegister();
}
$('#registerBtn').addEventListener('click', async () => {
  err($('#inviteErr'), null);
  try {
    if (!regOpts) await prepRegister();
    const response = await WA.startRegistration({ optionsJSON: regOpts });
    await api('POST', '/api/auth/register/verify', { invite: inviteToken, response });
    try { localStorage.removeItem('k'); } catch {}
    location.replace('/');
  } catch (e) { err($('#inviteErr'), e); regOpts = null; prepRegister(); }
});

// ---------- Account menu + admin ----------
$('#menuBtn').addEventListener('click', () => {
  $('#meName').textContent = me.name;
  $('#adminPanel').hidden = !me.admin;
  $('#secret').hidden = true;
  if (me.admin) loadAdmin();
  $('#menu').showModal();
});
$('#menu').addEventListener('click', (e) => { if (e.target === $('#menu') || e.target.closest('[data-close]')) $('#menu').close(); });
$('#logoutBtn').addEventListener('click', async () => {
  await api('POST', '/api/auth/logout').catch(() => {});
  try { localStorage.removeItem('state'); localStorage.removeItem('me'); } catch {}
  location.replace('/');
});

function showSecret(label, value, shareable) {
  $('#secretLabel').textContent = label;
  $('#secretValue').value = value;
  $('#shareBtn').hidden = !(shareable && navigator.share);
  $('#secret').hidden = false;
  $('#secret').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}
$('#copyBtn').addEventListener('click', async () => {
  const v = $('#secretValue').value;
  try { await navigator.clipboard.writeText(v); } catch { $('#secretValue').select(); document.execCommand('copy'); }
  $('#copyBtn').textContent = 'Afritað ✓';
  setTimeout(() => { $('#copyBtn').textContent = 'Afrita'; }, 1500);
});
$('#shareBtn').addEventListener('click', () => navigator.share({ title: 'Fam Todo', text: 'Boð á Fam Todo listann', url: $('#secretValue').value }).catch(() => {}));

const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
const btn = (text, onClick, cls = '') => el('button', { textContent: text, className: cls, onclick: onClick });
const date = (t) => new Date(t).toLocaleDateString('is');

async function adminDo(fn) { try { await fn(); } catch (e) { alert(e.message); } loadAdmin(); }

async function loadAdmin() {
  const [{ users }, { tokens }] = await Promise.all([api('GET', '/api/admin/users'), api('GET', '/api/admin/tokens')]);
  $('#users').replaceChildren(...users.map((u) => {
    const status = u.passkeys ? `${u.passkeys} ${u.passkeys === 1 ? 'aðgangslykill' : 'aðgangslyklar'}` : (u.invitePending ? 'Bíður eftir að boð sé opnað' : 'Enginn aðgangslykill');
    const self = u.id === me.id;
    return el('li', {},
      el('div', {}, el('b', { textContent: u.name }), u.admin ? ' · stjórnandi' : '', self ? ' (þú)' : ''),
      el('div', { className: 'meta', textContent: status }),
      el('div', { className: 'actions' },
        btn('Hlekkur fyrir nýtt tæki', () => adminDo(async () => {
          const { url } = await api('POST', `/api/admin/users/${u.id}/invite`);
          showSecret(`Einnota hlekkur fyrir ${u.name} (gildir í 7 daga):`, url, true);
        })),
        self ? '' : btn(u.admin ? 'Taka stjórnanda af' : 'Gera að stjórnanda', () => adminDo(() => api('PATCH', `/api/admin/users/${u.id}`, { admin: !u.admin }))),
        self ? '' : btn('Endurstilla', () => {
          if (!confirm(`Eyða öllum aðgangslyklum ${u.name} og skrá út alls staðar? Þú færð nýjan hlekk.`)) return;
          adminDo(async () => { const { url } = await api('POST', `/api/admin/users/${u.id}/reset`); showSecret(`Nýr hlekkur fyrir ${u.name}:`, url, true); });
        }),
        self ? '' : btn('Eyða', () => { if (confirm(`Eyða notandanum ${u.name}?`)) adminDo(() => api('DELETE', `/api/admin/users/${u.id}`)); }, 'danger'),
      ));
  }));
  $('#tokens').replaceChildren(...tokens.map((t) => el('li', {},
    el('div', {}, el('b', { textContent: t.name })),
    el('div', { className: 'meta', textContent: `Búinn til ${date(t.createdAt)}` }),
    el('div', { className: 'actions' }, btn('Eyða', () => { if (confirm(`Eyða lyklinum ${t.name}?`)) adminDo(() => api('DELETE', `/api/admin/tokens/${t.id}`)); }, 'danger')),
  )));
}
$('#inviteForm').addEventListener('submit', (e) => {
  e.preventDefault();
  adminDo(async () => {
    const { user, url } = await api('POST', '/api/admin/users', { name: $('#inviteNameInput').value, admin: $('#inviteAdmin').checked });
    $('#inviteNameInput').value = ''; $('#inviteAdmin').checked = false;
    showSecret(`Einnota hlekkur fyrir ${user.name} (gildir í 7 daga):`, url, true);
  });
});
$('#tokenForm').addEventListener('submit', (e) => {
  e.preventDefault();
  adminDo(async () => {
    const { token } = await api('POST', '/api/admin/tokens', { name: $('#tokenName').value });
    $('#tokenName').value = '';
    showSecret('Lykillinn birtist bara einu sinni. Geymdu hann núna:', token, false);
  });
});

// ---------- Boot ----------
function startApp() {
  const want = new URLSearchParams(location.search).get('list'); // from a notification
  if (want) { selectList(want, { quiet: true }); history.replaceState(null, '', '/'); }
  if ('serviceWorker' in navigator) navigator.serviceWorker.addEventListener('message', (e) => { if (e.data && e.data.list) selectList(e.data.list); });
  show('app');
  $('#bell').hidden = false;
  $('#menuBtn').hidden = false;
  render();
  connect();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').then(updateBell);
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent);
  if (ios && !navigator.standalone) $('#hint').hidden = false;
}

(async () => {
  const params = new URLSearchParams(location.search);
  // ?i= is an invite. ?k= and a stored 'k' are old device keys, which were migrated into invites.
  let legacy = null;
  try { legacy = localStorage.getItem('k'); } catch {}
  const invite = params.get('i') || params.get('k');
  if (params.has('i') || params.has('k')) history.replaceState(null, '', '/');

  if (invite) { try { return await showInvite(invite); } catch {} }
  try {
    me = await api('GET', '/api/me');
    try { localStorage.setItem('me', JSON.stringify(me)); localStorage.removeItem('k'); } catch {}
    return startApp();
  } catch (e) {
    if (!navigator.onLine || e instanceof TypeError) {
      // Offline: show the cached list if we were signed in before.
      try { me = JSON.parse(localStorage.getItem('me')); } catch {}
      if (me) return startApp();
    }
  }
  if (legacy) { try { return await showInvite(legacy); } catch { try { localStorage.removeItem('k'); } catch {} } }
  showLogin();
})();
