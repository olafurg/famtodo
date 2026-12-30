const $ = (s) => document.querySelector(s);
const show = (id) => { for (const m of ['app', 'login', 'invite']) $('#' + m).hidden = m !== id; };

// Everything (my lists and their items) is kept locally so the app opens instantly and works offline.
// others = open lists I left; people = every user, for adding to lists.
let lists = [], items = [], others = [], people = [];
try { ({ lists = [], items = [], others = [], people = [] } = JSON.parse(localStorage.getItem('state') || '{}')); } catch {}
let cur = null;      // id of the list on screen
try { cur = localStorage.getItem('list'); localStorage.removeItem('items'); } catch {}
let me = null;      // { id, name, admin } once signed in
let busy = false;    // editing or dragging: hold off re-rendering
let pending = false; // a server update arrived while busy
let pressing = false; // a finger/button is down: re-rendering now would swallow the tap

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

function persist() { try { localStorage.setItem('state', JSON.stringify({ lists, items, others, people })); } catch {} }
function setItems(next) {
  items = next;
  persist();
  if (busy || pressing) pending = true; else render();
}
function setState(data) {
  ({ lists, others = [], people = [] } = data);
  setItems(data.items);
  if ($('#listDlg').open && editing) {
    const fresh = lists.find((l) => l.id === editing.id);
    if (fresh) { editing = fresh; renderAccess(); } else $('#listDlg').close(); // deleted, or I was taken off it
  }
}
const curList = () => lists.find((l) => l.id === cur) || lists[0];

function render() {
  pending = false;
  const list = curList();
  if (list && list.id !== cur) selectList(list.id, { quiet: true });
  renderLists();
  $('#noLists').hidden = !!list;
  $('#add').hidden = $('#lists-body').hidden = !list;
  const mine = items.filter((i) => list && i.listId === list.id && !hiddenIds.has(i.id));
  const sort = list && list.sort;
  // Sorted lists are sorted here too, so items added or edited on this device land in place at once.
  const active = mine.filter((i) => !i.done);
  if (sort) active.sort(byMode(sort));
  const done = mine.filter((i) => i.done);
  $('#active').classList.toggle('sorted', !!sort);
  $('#sortBtn').hidden = !list || $('#app').hidden;
  $('#sortBtn').classList.toggle('on', !!sort);
  $('#sortBtn').title = sort ? `Raðað: ${sortLabel(sort)}` : 'Raða';
  $('#active').replaceChildren(...active.map(row));
  $('#done').replaceChildren(...done.map(row));
  $('#empty').hidden = active.length > 0;
  $('#doneTitle').hidden = done.length === 0;
}

// .bg is what shows behind the row while it is swiped away.
function row(item) {
  const li = document.createElement('li');
  li.dataset.id = item.id;
  li.className = 'item' + (item.done ? ' done' : '');
  li.innerHTML = `<div class="bg" aria-hidden="true">Eyða</div>
    <div class="fg">
      <button class="check" aria-label="${item.done ? 'Taka af' : 'Klára'}"><span>${item.done ? '✓' : ''}</span></button>
      <div class="body"><span class="text"></span></div>
      <button class="del" aria-label="Eyða" title="Eyða">×</button>
      ${item.done ? '' : '<span class="handle" aria-label="Draga" title="Draga til að raða">⋮⋮</span>'}
    </div>`;
  li.querySelector('.text').textContent = item.text;
  if (item.note) li.querySelector('.body').append(noteEl(item));
  return li;
}

// ---------- Notes ----------
// A task may have a short note, shown as one cut-off line under it. Tap: show all of it; tap again: edit.
// Links open directly. A note is added from the line that shows while the task's text is edited.
// Keep LINK, noteParts and noteOver in step with server.js.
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
let openNote = null; // id of the item whose note is shown in full

function noteEl(item) {
  const el = document.createElement('div');
  el.className = 'note' + (item.id === openNote ? ' open' : '');
  el.append(...noteParts(item.note).map((p) => {
    if (typeof p === 'string') return p;
    const a = document.createElement('a');
    Object.assign(a, { href: p.href, title: p.href, textContent: p.label, target: '_blank', rel: 'noopener noreferrer', draggable: false });
    return a;
  }));
  return el;
}
function closeNote() {
  openNote = null;
  for (const el of document.querySelectorAll('.note.open')) el.classList.remove('open');
}
function tapNote(li, item, el) {
  if (!getSelection().isCollapsed) return; // selecting text, not tapping
  if (item.id !== openNote && el.scrollWidth > el.clientWidth) { openNote = item.id; el.classList.add('open'); } else startNote(li, item);
}

function startNote(li, item) {
  busy = true;
  const old = li.querySelector('.note');
  const input = document.createElement('textarea');
  Object.assign(input, { className: 'noteEdit', rows: 1, value: item.note || '', placeholder: 'Minnispunktur…', enterKeyHint: 'done' });
  input.setAttribute('aria-label', 'Minnispunktur');
  if (old) old.replaceWith(input); else li.querySelector('.body').append(input);
  const fit = () => {
    if (/[\r\n]/.test(input.value)) input.value = input.value.replace(/\s*[\r\n]+\s*/g, ' ');
    // Too long: drop what was just typed or pasted, from its end, like maxlength does.
    let v = input.value, at = input.selectionEnd;
    for (let n; at > 0 && (n = Math.min(at, noteOver(v))) > 0; at -= n) v = v.slice(0, at - n) + v.slice(at);
    if (v !== input.value) { input.value = v; input.setSelectionRange(at, at); }
    input.style.height = 'auto';
    input.style.height = input.scrollHeight + 'px';
  };
  let finished = false;
  const finish = (saveIt) => {
    if (finished) return;
    fit();
    finished = true;
    busy = false;
    const prev = item.note || '';
    const note = saveIt ? input.value.replace(/\s+/g, ' ').trim() : prev;
    const put = (n, extra) => { items = items.map((i) => (i.id === item.id ? { ...i, note: n || undefined, ...extra } : i)); persist(); };
    if (note !== prev) {
      put(note, { editedAt: Date.now() });
      api('PATCH', `/api/items/${item.id}`, { note }).catch(() => {
        put(prev); render();
        alert('Ekki tókst að vista minnispunktinn');
      });
    }
    if (openNote === item.id) openNote = null;
    settle(() => { if (note) input.replaceWith(noteEl({ ...item, note })); else input.remove(); });
  };
  input.addEventListener('input', (e) => { if (!e.isComposing) fit(); });
  input.addEventListener('blur', () => finish(true));
  input.addEventListener('keydown', (e) => {
    if (e.isComposing) return;
    if (e.key === 'Enter') { e.preventDefault(); finish(true); }
    if (e.key === 'Escape') finish(false);
  });
  input.focus();
  input.setSelectionRange(input.value.length, input.value.length);
  fit();
}

// Leaving a field changes a row's height. Wait until the tap that caused it is over, so the rows
// below don't move away from under the finger.
const settling = [];
function settle(fn) {
  settling.push(fn);
  if (!pressing) setTimeout(settleNow, 80);
}
function settleNow() {
  if (pressing) return; // pointerup runs it
  for (const fn of settling.splice(0)) fn();
  if (pending && !busy) render();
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
  setItems(old ? [{ ...old, done: false, addedAt: Date.now() }, ...items.filter((i) => i !== old)] : [{ id: 'tmp', listId: list, text, done: false, createdAt: Date.now() }, ...items]);
  try { await api('POST', '/api/items', { text, list }); } catch { input.value = text; }
});

document.addEventListener('click', (e) => {
  const li = e.target.closest('#active li, #done li');
  if (openNote && !(li && li.dataset.id === openNote && e.target.closest('.note'))) closeNote();
  if (!li) return;
  if (Date.now() < noClickUntil) return e.preventDefault(); // the end of a swipe, which may be on a link
  if (e.target.closest('.note a')) return;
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
    removeItem(id);
  } else if (e.target.closest('.text')) {
    startEdit(li, item);
  } else if (e.target.closest('.note') && id !== 'tmp') {
    tapNote(li, item, e.target.closest('.note'));
  }
});

function startEdit(li, item) {
  const el = li.querySelector('.text');
  if (el.isContentEditable) return;
  busy = true;
  el.contentEditable = 'true';
  el.focus();
  let add = null; // "+ Minnispunktur", while editing a task without a note
  if (!item.note && item.id !== 'tmp') {
    add = document.createElement('button');
    add.className = 'addNote';
    add.textContent = '+ Minnispunktur';
    el.after(add);
    add.addEventListener('mousedown', (e) => e.preventDefault()); // keep focus in the text until the click
    add.addEventListener('click', () => finish(true, true));
    add.addEventListener('blur', (e) => { if (e.relatedTarget !== el) finish(true); });
  }
  let finished = false;
  const finish = (saveIt, toNote) => {
    if (finished) return;
    finished = true;
    el.removeEventListener('blur', onBlur);
    el.removeEventListener('keydown', onKey);
    el.contentEditable = 'false';
    busy = false;
    const text = el.textContent.trim();
    if (saveIt && text && text !== item.text) {
      item.text = text;
      item.editedAt = Date.now();
      api('PATCH', `/api/items/${item.id}`, { text });
    } else el.textContent = item.text;
    if (toNote) { add.remove(); startNote(li, item); } else settle(() => { if (add) add.remove(); });
  };
  const onBlur = (e) => { if (!add || e.relatedTarget !== add) finish(true); };
  const onKey = (e) => {
    if (e.key === 'Enter') { e.preventDefault(); el.blur(); }
    if (e.key === 'Escape') { el.textContent = item.text; el.blur(); }
  };
  el.addEventListener('blur', onBlur);
  el.addEventListener('keydown', onKey);
}

// ---------- Undo ----------
// One undoable action at a time, shown in the toast for 5 s. A new one, switching lists or closing
// the app commits the pending one. commit() makes it final, revert() takes it back.
let undo = null; // { commit, revert, timer }
function offerUndo(text, commit, revert) {
  commitUndo();
  undo = { commit, revert, timer: setTimeout(commitUndo, 5000) };
  $('#toastText').textContent = text;
  $('#toast').hidden = false;
}
function commitUndo() {
  if (!undo) return;
  const { commit, timer } = undo;
  clearTimeout(timer);
  undo = null;
  $('#toast').hidden = true;
  commit();
}
$('#undoBtn').addEventListener('click', () => {
  if (!undo) return;
  const { revert, timer } = undo;
  clearTimeout(timer);
  undo = null;
  $('#toast').hidden = true;
  revert();
});
document.addEventListener('visibilitychange', () => { if (document.hidden) commitUndo(); }); // app closed: make it final

// A deleted item disappears at once but is only deleted on the server after 5 s, so "Afturkalla" can bring it back.
const hiddenIds = new Set();
function removeItem(id) {
  const item = items.find((i) => i.id === id);
  if (!item || id === 'tmp') return;
  commitUndo();
  hiddenIds.add(id);
  render();
  offerUndo(`„${item.text}“ eytt`, () => {
    hiddenIds.delete(item.id);
    setItems(items.filter((i) => i.id !== item.id));
    fetch(`/api/items/${item.id}`, { method: 'DELETE', keepalive: true }).catch(() => {});
  }, () => { hiddenIds.delete(item.id); render(); });
}

// ---------- Sorting ----------
// A list's sort mode is shared by everyone on it: null (own order, by drag) or { by, dir }.
// Keep byMode in step with server.js. While sorted, the own order is kept, so switching back restores it.
const collator = new Intl.Collator('is', { sensitivity: 'base', numeric: true });
const addedAt = (i) => i.addedAt || i.createdAt || 0;
const SORT_KEYS = { alpha: (a, b) => collator.compare(a.text, b.text), added: (a, b) => addedAt(a) - addedAt(b), edited: (a, b) => (a.editedAt || addedAt(a)) - (b.editedAt || addedAt(b)) };
function byMode(sort) {
  const k = SORT_KEYS[sort.by], d = sort.dir === 'desc' ? -1 : 1;
  return (a, b) => d * k(a, b) || (a.pos ?? 0) - (b.pos ?? 0);
}
const SORT_NAMES = { alpha: 'Stafrófsröð', added: 'Bætt við', edited: 'Síðast breytt' };
const DIR_NAMES = { alpha: { asc: 'A–Ö', desc: 'Ö–A' }, added: { asc: 'Elst fyrst', desc: 'Nýjast fyrst' }, edited: { asc: 'Elst fyrst', desc: 'Nýjast fyrst' } };
const sortLabel = (s) => s ? (s.by === 'alpha' ? DIR_NAMES.alpha[s.dir] : `${SORT_NAMES[s.by]}, ${DIR_NAMES[s.by][s.dir].toLowerCase()}`) : 'Eigin röð';
const sameSort = (a, b) => (a ? a.by + a.dir : '') === (b ? b.by + b.dir : '');

function renderSortDialog() {
  const s = curList() && curList().sort;
  for (const b of document.querySelectorAll('#sortDlg [data-by]')) {
    const mine = b.dataset.by === 'manual' ? !s : !!s && s.by === b.dataset.by && s.dir === b.dataset.dir;
    b.classList.toggle('on', mine);
    b.setAttribute('aria-pressed', mine);
  }
}
function setSort(listId, sort) {
  lists = lists.map((l) => (l.id === listId ? { ...l, sort } : l));
  persist(); render();
  return api('PATCH', `/api/lists/${listId}`, { sort });
}
$('#sortBtn').addEventListener('click', () => { renderSortDialog(); $('#sortDlg').showModal(); });
$('#sortDlg').addEventListener('click', (e) => {
  if (e.target === $('#sortDlg') || e.target.closest('[data-close]')) return $('#sortDlg').close();
  const b = e.target.closest('[data-by]');
  const list = curList();
  if (!b || !list) return;
  const next = b.dataset.by === 'manual' ? null : { by: b.dataset.by, dir: b.dataset.dir };
  const prev = list.sort || null;
  $('#sortDlg').close();
  if (sameSort(prev, next)) return;
  const id = list.id;
  setSort(id, next).catch((err) => { alert(err.message); setSort(id, prev); });
  offerUndo(`Raðað: ${sortLabel(next)}`, () => {}, () => setSort(id, prev).catch(() => {}));
});

// ---------- Swipe left to delete (touch) ----------
let sw = null, noClickUntil = 0;
addEventListener('pointerdown', () => { pressing = true; }, true);
for (const t of ['pointerup', 'pointercancel']) {
  // Render a moment later, so the click that follows the tap lands on the row it started on.
  addEventListener(t, () => { pressing = false; setTimeout(settleNow, 60); }, true);
}
document.addEventListener('pointerdown', (e) => {
  if (e.pointerType !== 'touch' || busy || sw) return;
  const li = e.target.closest('#active li, #done li');
  if (!li || e.target.closest('.handle, [contenteditable="true"]')) return;
  sw = { li, fg: li.querySelector('.fg'), id: e.pointerId, x: e.clientX, y: e.clientY, on: false };
});
addEventListener('pointermove', (e) => {
  if (!sw || e.pointerId !== sw.id) return;
  const dx = e.clientX - sw.x, dy = e.clientY - sw.y;
  if (!sw.on) {
    if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) { sw = null; return; } // scrolling
    if (dx > -10 || Math.abs(dx) < Math.abs(dy)) return;
    sw.on = true; busy = true;
    sw.li.classList.add('swiping');
    sw.fg.style.transition = 'none';
  }
  const x = Math.min(0, dx);
  sw.fg.style.transform = `translateX(${x}px)`;
  sw.li.classList.toggle('armed', -x > sw.li.offsetWidth * 0.35);
});
function swipeEnd(e) {
  if (!sw || e.pointerId !== sw.id) return;
  const s = sw;
  sw = null;
  if (!s.on) return;
  noClickUntil = Date.now() + 400;
  s.fg.style.transition = '';
  if (e.type === 'pointerup' && s.li.classList.contains('armed')) {
    s.fg.style.transform = 'translateX(-110%)';
    setTimeout(() => { busy = false; removeItem(s.li.dataset.id); }, 160);
  } else {
    s.fg.style.transform = '';
    s.li.classList.remove('armed');
    setTimeout(() => { s.li.classList.remove('swiping'); busy = false; if (pending) render(); }, 160);
  }
}
addEventListener('pointerup', swipeEnd);
addEventListener('pointercancel', swipeEnd);

// ---------- Drag to reorder by the ⋮⋮ handle (pointer events: touch and mouse) ----------
function sortable(ul, onDrop) {
  ul.addEventListener('pointerdown', (e) => {
    const handle = e.target.closest('.handle');
    if (!handle) return;
    e.preventDefault();
    const li = handle.closest('li');
    const grab = e.clientY - li.getBoundingClientRect().top;
    busy = true;
    li.classList.add('dragging');
    // Listen on window: moving the row in the DOM drops pointer capture, so events stop reaching the handle.
    const move = (ev) => {
      if (ev.pointerId !== e.pointerId) return;
      li.style.transform = '';
      const others = [...ul.children].filter((c) => c !== li);
      const before = others.find((c) => { const r = c.getBoundingClientRect(); return ev.clientY < r.top + r.height / 2; });
      if (li.nextElementSibling !== before) ul.insertBefore(li, before || null);
      li.style.transform = `translateY(${ev.clientY - grab - li.getBoundingClientRect().top}px)`;
    };
    const up = (ev) => {
      if (ev.pointerId !== e.pointerId) return;
      removeEventListener('pointermove', move);
      removeEventListener('pointerup', up);
      removeEventListener('pointercancel', up);
      li.style.transform = '';
      li.classList.remove('dragging');
      busy = false;
      onDrop([...ul.children].map((c) => c.dataset.id));
    };
    addEventListener('pointermove', move);
    addEventListener('pointerup', up);
    addEventListener('pointercancel', up);
  });
}

sortable($('#active'), (ids) => {
  const byId = Object.fromEntries(items.map((i) => [i.id, i]));
  const moved = new Set(ids);
  setItems([...ids.map((id) => byId[id]).filter(Boolean), ...items.filter((i) => !moved.has(i.id))]);
  api('POST', '/api/reorder', { ids });
});

// ---------- Lists ----------
// The list on screen is the page title. All lists live in a drawer (☰ or tap the title).
function selectList(id, { quiet = false } = {}) {
  if (undo && id !== cur) commitUndo();
  cur = id;
  try { localStorage.setItem('list', id); } catch {}
  if (!quiet) render();
}

function renderLists() {
  const list = curList();
  $('#title').textContent = list ? list.name : 'Fam Todo';
  document.title = list ? `${list.name} · Fam Todo` : 'Fam Todo';
  $('#listRows').replaceChildren(...lists.map((l) => {
    const open = items.filter((i) => i.listId === l.id && !i.done).length;
    const li = document.createElement('li');
    li.dataset.id = l.id;
    if (l === list) li.className = 'on';
    li.innerHTML = `<button class="pick"><span class="name"></span>${l.open ? '' : '<span class="lock" title="Lokaður">🔒</span>'}<span class="count"></span></button>
      <button class="edit" aria-label="Breyta lista" title="Breyta">⋯</button>
      <span class="handle" aria-label="Draga" title="Draga til að raða">⋮⋮</span>`;
    li.querySelector('.name').textContent = l.name;
    li.querySelector('.count').textContent = open || '';
    return li;
  }));
  $('#otherTitle').hidden = !others.length;
  $('#otherRows').replaceChildren(...others.map((l) => {
    const li = el('li', {}, el('span', { className: 'name', textContent: l.name }), btn('Ganga í', () => joinList(l.id), 'join'));
    li.dataset.id = l.id;
    return li;
  }));
}
async function joinList(id) {
  try { const l = await api('POST', `/api/lists/${id}/join`); others = others.filter((o) => o.id !== id); if (!lists.some((x) => x.id === id)) lists = [...lists, l]; persist(); selectList(id); $('#drawer').close(); }
  catch (e) { alert(e.message); }
}

$('#drawerBtn').addEventListener('click', () => $('#drawer').showModal());
$('#noListsNew').addEventListener('click', () => openListDialog(null));
$('#title').addEventListener('click', () => $('#drawer').showModal());
$('#drawer').addEventListener('click', (e) => {
  if (e.target === $('#drawer') || e.target.closest('[data-close]')) return $('#drawer').close();
  if (e.target.closest('#newList')) return openListDialog(null);
  const li = e.target.closest('#listRows li');
  if (!li) return;
  const list = lists.find((l) => l.id === li.dataset.id);
  if (e.target.closest('.edit')) return openListDialog(list);
  if (e.target.closest('.pick')) { selectList(list.id); $('#drawer').close(); }
});
sortable($('#listRows'), (ids) => {
  if (ids.join() === lists.map((l) => l.id).join()) return render();
  lists = ids.map((id) => lists.find((l) => l.id === id));
  persist(); render();
  api('POST', '/api/lists/reorder', { ids });
});

let editing = null; // the list being edited in the dialog, or null for a new one
const nameOf = (id) => (people.find((p) => p.id === id) || {}).name || '?';
const listErr = (e) => { $('#listErr').textContent = e ? e.message : ''; $('#listErr').hidden = !e; };
function openListDialog(list) {
  editing = list;
  $('#listDlgTitle').textContent = list ? 'Breyta lista' : 'Nýr listi';
  $('#listName').value = list ? list.name : '';
  $('#listSave').textContent = list ? 'Vista' : 'Búa til';
  $('#listForm').kind.value = list && list.open ? 'open' : 'closed'; // new lists start closed
  $('#listKind').disabled = !!list && list.role !== 'owner';
  listErr(null);
  renderAccess();
  $('#listDlg').showModal();
  if (!list) $('#listName').focus();
}
// Who is on the list, and what an owner can do about it.
function renderAccess() {
  const l = editing;
  $('#listAccess').hidden = !l;
  if (!l) return;
  const owner = l.role === 'owner';
  $('#listForm').kind.value = l.open ? 'open' : 'closed';
  $('#listKind').disabled = !owner;
  $('#accessNote').textContent = l.open ? 'Allir notendur eru á þessum lista. Eigendur geta lokað honum, eytt honum og valið aðra eigendur.' : 'Aðeins fólkið hér sér listann.';
  const ppl = [...l.owners.map((id) => ({ id, own: true })), ...l.members.map((id) => ({ id, own: false }))];
  $('#listPeople').replaceChildren(...ppl.map(({ id, own }) => {
    const self = me && id === me.id;
    const acts = owner && !self ? [
      own ? btn('Gera að meðlim', () => setRole(id, 'member')) : btn('Gera að eiganda', () => setRole(id, 'owner')),
      l.open ? '' : btn('Fjarlægja', () => removePerson(id), 'danger'),
    ] : [];
    return el('li', {}, el('span', { className: 'who' }, el('b', { textContent: nameOf(id) }), own ? ' · eigandi' : '', self ? ' (þú)' : ''), el('span', { className: 'actions' }, ...acts));
  }));
  // Open lists: anyone can be made owner. Closed: add people who aren't on it.
  const on = new Set([...l.owners, ...l.members]);
  const pick = people.filter((p) => !on.has(p.id));
  $('#addPerson').hidden = !owner || !pick.length;
  $('#personPick').replaceChildren(...pick.map((p) => el('option', { value: p.id, textContent: p.name })));
  $('#addPersonBtn').textContent = l.open ? 'Gera að eiganda' : 'Bæta við';
  const soleOwner = owner && l.owners.length === 1;
  $('#listLeave').disabled = soleOwner;
  $('#leaveNote').hidden = !soleOwner;
  $('#listDelete').hidden = !owner;
}
async function access(fn) {
  listErr(null);
  try { const l = await fn(); lists = lists.map((x) => (x.id === l.id ? l : x)); persist(); editing = l; renderAccess(); render(); }
  catch (e) { listErr(e); renderAccess(); }
}
const setRole = (id, role) => access(() => api('PUT', `/api/lists/${editing.id}/people/${id}`, { role }));
function removePerson(id) {
  if (confirm(`Taka ${nameOf(id)} af listanum „${editing.name}“?`)) access(() => api('DELETE', `/api/lists/${editing.id}/people/${id}`));
}
$('#addPersonBtn').addEventListener('click', () => { const id = $('#personPick').value; if (id) setRole(id, editing.open ? 'owner' : 'member'); });
$('#listKind').addEventListener('change', () => {
  if (!editing) return;
  const open = $('#listForm').kind.value === 'open';
  const msg = open ? 'Opna listann? Allir notendur fá hann.' : 'Loka listanum? Þau sem eru með hann núna verða meðlimir, aðrir sjá hann ekki.';
  if (!confirm(msg)) return renderAccess();
  access(() => api('PATCH', `/api/lists/${editing.id}`, { open }));
});

$('#listDlg').addEventListener('click', (e) => { if (e.target === $('#listDlg') || e.target.closest('[data-close]')) $('#listDlg').close(); });
$('#listDlg').addEventListener('close', () => { editing = null; });
$('#listForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const name = $('#listName').value.trim();
  if (!name) return;
  try {
    if (editing) {
      if (name === editing.name) return $('#listDlg').close();
      const l = await api('PATCH', `/api/lists/${editing.id}`, { name });
      lists = lists.map((x) => (x.id === l.id ? l : x));
      render();
    } else {
      const l = await api('POST', '/api/lists', { name, open: $('#listForm').kind.value === 'open' });
      if (!lists.some((x) => x.id === l.id)) lists = [...lists, l];
      selectList(l.id);
      $('#drawer').close();
    }
    $('#listDlg').close();
  } catch (err) { listErr(err); }
});
// Drop a list from this device's view and show a neighbour.
function forget(id) {
  const i = lists.findIndex((l) => l.id === id);
  lists = lists.filter((l) => l.id !== id);
  items = items.filter((x) => x.listId !== id);
  persist();
  $('#listDlg').close();
  const next = lists[i] || lists[i - 1] || lists[0];
  if (next) selectList(next.id); else render();
}
$('#listLeave').addEventListener('click', async () => {
  const l = editing;
  const msg = l.open ? `Yfirgefa „${l.name}“? Þú getur gengið aftur í hann undir „Aðrir opnir listar“.` : `Yfirgefa „${l.name}“? Eigandi þarf að bæta þér við aftur.`;
  if (!confirm(msg)) return;
  try {
    await api('POST', `/api/lists/${l.id}/leave`);
    if (l.open && !others.some((o) => o.id === l.id)) others = [...others, { id: l.id, name: l.name }];
    forget(l.id);
  } catch (err) { listErr(err); }
});
$('#listDelete').addEventListener('click', async () => {
  const n = items.filter((i) => i.listId === editing.id).length;
  if (!confirm(`Eyða listanum „${editing.name}“${n ? ` og ${n} atriðum á honum` : ''}? Hann hverfur hjá öllum.`)) return;
  try { await api('DELETE', `/api/lists/${editing.id}`); forget(editing.id); }
  catch (err) { listErr(err); }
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
  $('#drawerBtn').hidden = true;
  $('#sortBtn').hidden = true;
  $('#title').textContent = 'Fam Todo';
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
    el('div', { className: 'meta', textContent: `Búinn til ${date(t.createdAt)} · ${t.userName ? `sér það sama og ${t.userName}` : 'sér bara opna lista'}` }),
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
  $('#drawerBtn').hidden = false;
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
    // Keep the saved passkey's label in the password manager up to date (where the browser supports it).
    if (me.passkey && window.PublicKeyCredential && PublicKeyCredential.signalCurrentUserDetails) {
      PublicKeyCredential.signalCurrentUserDetails(me.passkey).catch(() => {});
    }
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
