import { firebaseConfig } from './config.js';

const FB = 'https://www.gstatic.com/firebasejs/11.0.2';

/* ---------------- 기본값 ---------------- */
const DAYS = [
  { key: 'mon', short: '월', full: '월요일' },
  { key: 'tue', short: '화', full: '화요일' },
  { key: 'wed', short: '수', full: '수요일' },
  { key: 'thu', short: '목', full: '목요일' },
  { key: 'fri', short: '금', full: '금요일' },
  { key: 'sat', short: '토', full: '토요일' },
  { key: 'sun', short: '일', full: '일요일' },
];
const DAY = Object.fromEntries(DAYS.map((d) => [d.key, d]));
const COLORS = [
  ['빨강', '#ffb4b4'], ['주황', '#ffd3a1'], ['노랑', '#ffee99'], ['초록', '#c2edb0'],
  ['하늘', '#aee3f5'], ['파랑', '#bfc8ff'], ['보라', '#dcc2ff'], ['분홍', '#ffc2e2'], ['회색', '#e3e5e9'],
];
/* 처음 시작할 때 들어가 있는 기본 시간표 */
const GRAY = '#e3e5e9', SKY = '#aee3f5', YELLOW = '#ffee99', GREEN = '#c2edb0';
const TODO_SLOT = '할 일'; // 기본 할 일 블록 이름
const PRESET = [
  // [요일들, 제목, 시작, 끝, 색]
  [['mon', 'tue', 'thu', 'fri'], '학교', '08:30', '14:50', GRAY],
  [['wed'], '학교', '08:30', '14:00', GRAY],
  [['tue', 'thu'], '수학', '16:30', '17:50', SKY],
  [['wed'], '영어', '16:00', '16:50', SKY],
  [['fri'], '기파랑', '15:00', '18:00', SKY],
  [['mon'], '할 일', '16:00', '16:30', YELLOW],
  [['tue', 'thu'], '할 일', '15:30', '16:00', YELLOW],
  [['mon', 'tue', 'wed', 'thu'], '할 일', '20:00', '21:00', YELLOW],
  [['mon', 'tue', 'wed', 'thu'], '독서', '21:00', '21:30', GREEN],
];
const presetEvents = () => PRESET.flatMap(([days, title, start, end, color]) =>
  days.map((day) => ({
    id: `${day}-${title}-${start}`, day, title, start, end, color, repeat: true,
    ...(title === TODO_SLOT ? { task: true } : {}),
  })));

/* 할 일 모음 기본 종류 */
const DEFAULT_CATS = ['국어', '수학', '영어', '독서', '운동', '예체능', '생활'];
const newLibrary = () => ({ categories: [...DEFAULT_CATS], items: [] });

const newState = () => ({
  title: '나의 주간 계획표', startHour: 7, endHour: 23,
  events: presetEvents(), todos: {}, library: newLibrary(),
  reading: [], // 독서 기록 [{id, date, title, author, publisher, from, to, note}]
  taskLog: {}, // "할 일 목록에 넣기" 일정의 날짜별 완료·소요 시간 {날짜: {일정id: {done, minutes}}}
});

let state = newState();
let saveFn = null;       // 저장 방법 (기기 또는 Firebase)
let saveTimer = null;
let dirty = false;       // 아직 저장 안 된 변경이 있는지
let ready = false;       // 저장소가 준비됐는지
const justAdded = new Set();
let lastColor = COLORS[4][1];

/* ---------------- 도우미 ---------------- */
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const newId = () => (crypto.randomUUID ? crypto.randomUUID() : String(Date.now() + Math.random()));
const toMin = (t) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
const toTime = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const show = (t) => (t ? `${Number(t.split(':')[0])}:${t.split(':')[1]}` : '');
const weekendCls = (key) => (key === 'sat' ? 'sat' : key === 'sun' ? 'sun' : '');

/* 날짜 도우미 (날짜는 'YYYY-MM-DD' 글자로 저장) */
const pad = (n) => String(n).padStart(2, '0');
const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const fromIso = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const mondayOf = (d) => addDays(d, -((d.getDay() + 6) % 7));
const dayKeyOf = (d) => DAYS[(d.getDay() + 6) % 7].key;
const md = (d) => `${d.getMonth() + 1}/${d.getDate()}`;
const ISO_RE = /^\d{4}-\d{2}-\d{2}$/;
const todayIso = () => iso(new Date());
const thisMonday = () => iso(mondayOf(new Date()));
/* 처음 보여줄 주: 평일엔 이번 주, 토·일엔 다음 주 (다음 주 계획을 세우는 때) */
function planWeek(now = new Date()) {
  const mon = mondayOf(now);
  return iso((now.getDay() + 6) % 7 >= 5 ? addDays(mon, 7) : mon);
}

/*
 * 그 주에 보이는 일정
 * - 매주 반복(repeat): 시작한 주(from) 이후 매주, 뺀 주(skip)는 제외
 * - 이 주에만: week가 그 주인 것
 */
function eventsOfWeek(week) {
  return state.events.filter((e) => (e.repeat
    ? (!e.from || e.from <= week) && !(e.skip || []).includes(week)
    : e.week === week));
}

function normalize(s) {
  const d = newState();
  if (!s || typeof s !== 'object') return d;
  // 예전 방식(요일별) → 새 방식(매주 반복 일정 + 날짜별 할 일)으로 옮기기
  const events = (Array.isArray(s.events) ? s.events : [])
    .map((e) => (e.repeat === undefined ? { ...e, repeat: !e.week } : e))
    // 이름이 "할 일"인 예전 블록 → 할 일 블록으로
    .map((e) => (e.task === undefined && e.title === TODO_SLOT ? { ...e, task: true } : e));
  const todos = s.todos && typeof s.todos === 'object' ? { ...s.todos } : {};
  const pw = fromIso(planWeek());
  DAYS.forEach((day, i) => {
    if (!Array.isArray(todos[day.key])) return;
    const k = iso(addDays(pw, i));
    todos[k] = [...(todos[k] || []), ...todos[day.key]];
    delete todos[day.key];
  });
  return {
    ...d, ...s,
    events,
    todos,
    library: {
      categories: Array.isArray(s.library?.categories) ? s.library.categories : [...DEFAULT_CATS],
      items: Array.isArray(s.library?.items) ? s.library.items : [],
    },
    reading: Array.isArray(s.reading) ? s.reading : [],
    taskLog: s.taskLog && typeof s.taskLog === 'object' ? s.taskLog : {},
  };
}

/* 화면을 다시 그리고 저장 */
function commit() { render(); scheduleSave(); }
function scheduleSave() {
  dirty = true;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flushSave, 300);
}
function flushSave() {
  clearTimeout(saveTimer);
  if (!dirty) return;
  dirty = false;
  saveFn?.(state);
}
document.addEventListener('visibilitychange', () => { if (document.hidden) flushSave(); });
window.addEventListener('pagehide', flushSave);

/* ---------------- 저장소 ---------------- */
function useLocal() {
  try { state = normalize(JSON.parse(localStorage.getItem('planner'))); } catch { state = newState(); }
  saveFn = (s) => localStorage.setItem('planner', JSON.stringify(s));
  ready = true;
  render();
}

async function initFirebase() {
  const [{ initializeApp }, authMod, fsMod] = await Promise.all([
    import(`${FB}/firebase-app.js`),
    import(`${FB}/firebase-auth.js`),
    import(`${FB}/firebase-firestore.js`),
  ]);
  const app = initializeApp(firebaseConfig);
  const auth = authMod.getAuth(app);
  const db = fsMod.initializeFirestore(app, {
    localCache: fsMod.persistentLocalCache({ tabManager: fsMod.persistentMultipleTabManager() }),
  });
  return { auth, authMod, db, fsMod };
}

let unsubscribe = null;
function useFirebase(fb, uid) {
  const { doc, onSnapshot, setDoc } = fb.fsMod;
  const ref = doc(fb.db, 'users', uid, 'planner', 'main');
  saveFn = (s) => setDoc(ref, { json: JSON.stringify(s), updatedAt: Date.now() })
    .catch((e) => { console.error(e); alert('저장 중 문제가 생겼어요: ' + e.message); });
  unsubscribe = onSnapshot(ref, (snap) => {
    if (snap.metadata.hasPendingWrites || dirty) return; // 내가 방금 바꾼 내용은 이미 화면에 있음
    try { state = snap.exists() ? normalize(JSON.parse(snap.data().json)) : newState(); } catch { /* 무시 */ }
    ready = true;
    const typing = document.activeElement?.closest?.('#dayView input, #listView input, #booksView input');
    if (!typing) render();
  }, (e) => console.error(e));
}

/* ---------------- 화면 전환 ---------------- */
/*
 * 주소
 * #/ 또는 #/week/2026-12-21 → 주간 계획표
 * #/day/2026-12-21          → 하루 계획표
 * #/cal 또는 #/cal/2026-12  → 달력
 * #/list                    → 할 일 모음
 */
function route() {
  const h = location.hash;
  if (h.startsWith('#/list')) return { view: 'list' };
  if (h.startsWith('#/books')) return { view: 'books' };
  let m = h.match(/^#\/cal(?:\/(\d{4})-(\d{1,2}))?/);
  if (m) {
    const first = m[1] ? new Date(Number(m[1]), Number(m[2]) - 1, 1) : new Date();
    return { view: 'cal', y: first.getFullYear(), m: first.getMonth() };
  }
  m = h.match(/^#\/day\/([\w-]+)/);
  if (m && ISO_RE.test(m[1])) return { view: 'day', date: m[1] };
  if (m && DAY[m[1]]) return { view: 'day', date: iso(addDays(fromIso(planWeek()), DAYS.indexOf(DAY[m[1]]))) }; // 예전 주소
  m = h.match(/^#\/week\/(\d{4}-\d{2}-\d{2})/);
  return { view: 'week', week: m ? iso(mondayOf(fromIso(m[1]))) : planWeek() };
}
window.addEventListener('hashchange', () => { render(); window.scrollTo(0, 0); });

const VIEWS = ['weekView', 'dayView', 'listView', 'calView', 'booksView'];
function render() {
  if (!ready) return;
  const r = route();
  $('authView').hidden = true;
  VIEWS.forEach((v) => { $(v).hidden = v !== `${r.view}View`; });
  if (r.view === 'week') { renderWeek(r.week); fitRows(); }
  else if (r.view === 'day') renderDay(r.date);
  else if (r.view === 'cal') renderCal(r.y, r.m);
  else if (r.view === 'books') renderBooks();
  else renderList();
  document.title = r.view === 'week' ? state.title
    : r.view === 'day' ? `${DAY[dayKeyOf(fromIso(r.date))].full} 계획표`
    : r.view === 'books' ? '독서 기록'
    : r.view === 'cal' ? `${r.y}년 ${r.m + 1}월 달력` : '할 일 모음';
}

/* ================= 주간 계획표 ================= */
function layout(events) {
  // 시간이 겹치는 일정은 옆으로 나란히 배치
  const items = events
    .map((e) => ({ ...e, _s: toMin(e.start), _e: toMin(e.end) }))
    .sort((a, b) => a._s - b._s || b._e - a._e);
  let cluster = [], colsEnd = [], clusterEnd = -1;
  const flush = () => { cluster.forEach((x) => { x._cols = colsEnd.length; }); cluster = []; colsEnd = []; };
  for (const it of items) {
    if (cluster.length && it._s >= clusterEnd) flush();
    let c = colsEnd.findIndex((end) => end <= it._s);
    if (c === -1) { c = colsEnd.length; colsEnd.push(it._e); } else colsEnd[c] = it._e;
    it._col = c;
    cluster.push(it);
    clusterEnd = Math.max(clusterEnd, it._e);
  }
  flush();
  return items;
}

/*
 * 하루 계획표의 할 일을 주간표에 표시하기
 * - 할 일 시간이 할 일 블록(task) 안에 있으면 → 그 블록 안에 할 일 이름으로 표시
 * - 아니면 → 그 시간에 30분짜리 블록으로 따로 표시
 */
const TODO_MINUTES = 30;
function weekItemsFor(weekEvents, dayKey, date) {
  const evs = weekEvents.filter((e) => e.day === dayKey);
  const slots = evs.filter((e) => e.task);
  const inSlot = new Map();
  const loose = [];
  const todos = (state.todos[date] || []).filter((t) => t.time).sort(byTime);
  for (const t of todos) {
    const m = toMin(t.time);
    const slot = slots.find((e) => toMin(e.start) <= m && m < toMin(e.end));
    if (slot) {
      if (!inSlot.has(slot.id)) inSlot.set(slot.id, []);
      inSlot.get(slot.id).push(t);
    } else {
      loose.push({
        id: `todo-${t.id}`, day: dayKey, title: t.text, todo: t, color: YELLOW,
        start: t.time, end: toTime(Math.min(m + TODO_MINUTES, 24 * 60)),
      });
    }
  }
  return { events: [...evs, ...loose], inSlot };
}

function renderWeek(week) {
  const { startHour: sh, endHour: eh } = state;
  const slots = (eh - sh) * 2;
  const today = todayIso();
  const mon = fromIso(week);
  const sun = addDays(mon, 6);
  const dates = DAYS.map((_, i) => iso(addDays(mon, i)));
  const weekEvents = eventsOfWeek(week);

  $('weekView').dataset.week = week;
  $('weekTitle').textContent = state.title;
  $('startHour').value = sh;
  $('endHour').value = eh;

  // 주 넘기기
  const cur = thisMonday();
  const badge = week === cur ? '<span class="today-badge">이번 주</span>'
    : week === iso(addDays(fromIso(cur), 7)) ? '<span class="today-badge next">다음 주</span>' : '';
  $('weekRange').innerHTML = `${mon.getFullYear()}년 ${mon.getMonth() + 1}월 ${mon.getDate()}일 ~ `
    + `${sun.getMonth() !== mon.getMonth() ? `${sun.getMonth() + 1}월 ` : ''}${sun.getDate()}일 ${badge}`;
  $('prevWeek').href = `#/week/${iso(addDays(mon, -7))}`;
  $('nextWeek').href = `#/week/${iso(addDays(mon, 7))}`;
  $('thisWeek').href = `#/week/${cur}`;
  $('thisWeek').hidden = week === cur;

  $('weekHead').innerHTML = '<div></div>' + DAYS.map((d, i) =>
    `<button class="day-head ${weekendCls(d.key)} ${dates[i] === today ? 'today' : ''}" data-date="${dates[i]}" title="${d.full} 계획표 보기"><span>${d.short}</span><small>${md(fromIso(dates[i]))}</small></button>`
  ).join('');

  let times = '';
  for (let h = sh; h < eh; h++) times += `<div class="hour-label">${h}시</div>`;

  const cols = DAYS.map((d, di) => {
    const date = dates[di];
    let cells = '';
    for (let i = 0; i < slots; i++) {
      cells += `<div class="slot ${i % 2 ? 'hour-end' : ''}" data-day="${d.key}" data-time="${toTime(sh * 60 + i * 30)}"></div>`;
    }
    const { events, inSlot } = weekItemsFor(weekEvents, d.key, date);
    const blocks = layout(events).map((e) => {
      const s = Math.max(e._s, sh * 60), en = Math.min(e._e, eh * 60);
      if (en <= s) return '';
      const todos = e.todo ? [e.todo] : (inSlot.get(e.id) || []);
      const blockDone = e.task && !todos.length && state.taskLog[date]?.[e.id]?.done; // 빈 할 일 블록을 완료함
      const titleHtml = todos.length
        ? todos.map((t) => `<span class="ev-todo ${t.done ? 'done' : ''}">${t.done ? '✓ ' : ''}${esc(t.text)}</span>`).join('')
        : blockDone ? `<span class="ev-todo done">✓ ${esc(e.title)}</span>` : esc(e.title);
      const tip = todos.length ? todos.map((t) => t.text).join(', ') : e.title;
      const cls = [e.todo ? 'todo-block' : '', todos.length > 1 ? 'multi' : '', justAdded.has(e.id) ? 'entering' : ''].join(' ');
      return `<div class="event ${cls} ${e.repeat === false ? 'once' : ''}" data-id="${e.id}" data-date="${date}"
        data-s="${(s - sh * 60) / 30}" data-e="${(en - sh * 60) / 30}"
        style="--col:${e._col};--cols:${e._cols};--c:${esc(e.color)}"
        title="${esc(tip)} ${show(e.start)}~${show(e.end)}">
        <div class="ev-title">${titleHtml}</div>
        <div class="ev-time">${show(e.start)}~${show(e.end)}</div>
      </div>`;
    }).join('');
    return `<div class="day-col ${date === today ? 'today' : ''}">${cells}${blocks}</div>`;
  }).join('');

  $('weekBody').innerHTML = `<div class="times">${times}</div>${cols}`;
  justAdded.clear();
}

/* 하루 전체가 한 화면에 들어오도록 칸 높이 맞추기 */
function fitRows() {
  const body = $('weekBody');
  if (!body.offsetParent) return;
  const top = body.getBoundingClientRect().top + window.scrollY;
  layoutWeek(window.innerHeight - top - 14);
}

/*
 * 칸 높이 정하기
 * - 기본: 모든 30분 칸을 같은 높이로 (화면에 꼭 맞게)
 * - 할 일이 많아서 블록 안에 다 안 들어가면, 그 시간 줄만 늘어남
 *   (모든 요일의 같은 시간 줄이 함께 늘어나서 줄이 어긋나지 않음)
 * - 늘어난 만큼 다른 칸을 조금씩 줄여서 되도록 한 화면에 맞춤
 */
const MIN_ROW = 14;
const SHORT_PX = 36; // 이보다 낮은 블록은 시간을 제목 옆에 표시
function layoutWeek(avail) {
  const body = $('weekBody');
  const n = (state.endHour - state.startHour) * 2;
  const cols = [...body.querySelectorAll('.day-col')].map((c) => [...c.querySelectorAll('.slot')]);
  const labels = [...body.querySelectorAll('.hour-label')];
  const blocks = [...body.querySelectorAll('.event')];

  const apply = (heights) => {
    const cum = [0];
    heights.forEach((h, i) => { cum[i + 1] = cum[i] + h; });
    const pos = (x) => { const i = Math.min(Math.floor(x), n - 1); return cum[i] + (x - i) * heights[i]; };
    cols.forEach((slots) => slots.forEach((el, i) => { el.style.height = `${heights[i]}px`; }));
    labels.forEach((el, i) => { el.style.height = `${heights[2 * i] + heights[2 * i + 1]}px`; });
    for (const el of blocks) {
      const s = pos(Number(el.dataset.s)), e = pos(Number(el.dataset.e));
      el.style.top = `${s + 1}px`;
      el.style.height = `${e - s - 2}px`;
      el.classList.toggle('short', !el.classList.contains('multi') && e - s < SHORT_PX);
    }
    // 짧은 블록에서 이름이 잘리면 시간은 숨기고 이름을 다 보여줌
    for (const el of blocks) {
      el.classList.remove('tight');
      if (!el.classList.contains('short')) continue;
      const tm = el.querySelector('.ev-time');
      if (tm.scrollWidth > tm.clientWidth) el.classList.add('tight'); // 시간이 다 안 들어가면 숨김
    }
    return cum[n];
  };

  let r = Math.max(MIN_ROW, Math.floor(avail / n));
  for (;;) {
    const heights = Array(n).fill(r);
    apply(heights);
    // 내용이 넘치는 블록 → 그 블록의 마지막 줄을 늘림
    for (const el of blocks) {
      const lack = el.scrollHeight - el.clientHeight;
      if (lack <= 1) continue;
      const end = Number(el.dataset.e);
      const last = Math.min(n - 1, Math.ceil(end) - 1);
      const part = Math.min(1, end - last); // 블록이 마지막 줄을 얼마나 차지하는지 (예: 17:50 끝 → 2/3)
      heights[last] = Math.max(heights[last], r + (lack + 2) / part);
    }
    const total = apply(heights);
    if (total <= avail || r <= MIN_ROW) return total;
    r -= 1;
  }
}
window.addEventListener('resize', () => { if (route().view === 'week') fitRows(); });

$('weekBody').addEventListener('click', (e) => {
  const week = $('weekView').dataset.week;
  const ev = e.target.closest('.event');
  if (ev?.classList.contains('todo-block')) { location.hash = `#/day/${ev.dataset.date}`; return; }
  const clicked = ev && state.events.find((x) => x.id === ev.dataset.id);
  if (clicked?.task) return openTodoDialog(clicked.id, ev.dataset.date); // 할 일 블록 → 할 일 넣기
  if (ev) return openEditor({ id: ev.dataset.id, week });
  const slot = e.target.closest('.slot');
  if (slot) openEditor({ day: slot.dataset.day, start: slot.dataset.time, week });
});
$('weekHead').addEventListener('click', (e) => {
  const b = e.target.closest('.day-head');
  if (b) location.hash = `#/day/${b.dataset.date}`;
});
/* 앱 안의 묻기 창: 브라우저 기본 창(prompt/confirm) 대신 사용.
   text가 null이면 확인만 묻고 true/false, 아니면 적은 글자(취소하면 null)를 돌려줌 */
function ask(title, text = null) {
  const dlg = $('askDlg'), input = $('askInput');
  $('askTitle').textContent = title;
  input.hidden = text === null;
  input.value = text ?? '';
  dlg.showModal();
  if (text !== null) input.select();
  return new Promise((resolve) => {
    const done = (ok) => {
      dlg.removeEventListener('close', onClose);
      $('askForm').onsubmit = $('askCancel').onclick = null;
      if (dlg.open) dlg.close();
      resolve(text === null ? ok : ok ? input.value : null);
    };
    const onClose = () => done(false);
    dlg.addEventListener('close', onClose);
    $('askForm').onsubmit = (e) => { e.preventDefault(); done(true); };
    $('askCancel').onclick = () => done(false);
  });
}

$('weekTitle').addEventListener('click', async () => {
  const name = await ask('계획표 이름을 적어 주세요', state.title);
  if (name && name.trim()) { state.title = name.trim().slice(0, 30); commit(); }
});

for (let h = 5; h <= 12; h++) $('startHour').add(new Option(`${h}시부터`, h));
for (let h = 13; h <= 24; h++) $('endHour').add(new Option(`${h}시까지`, h));
$('startHour').addEventListener('change', (e) => { state.startHour = Number(e.target.value); commit(); });
$('endHour').addEventListener('change', (e) => { state.endHour = Number(e.target.value); commit(); });

/* ================= 일정 추가/수정 창 ================= */
let editingId = null;
let selDays = new Set();
let selColor = lastColor;

for (let m = 5 * 60; m <= 24 * 60; m += 10) {
  const t = toTime(m);
  if (m < 24 * 60) $('evStart').add(new Option(show(t), t));
  if (m > 5 * 60) $('evEnd').add(new Option(show(t), t));
}

let edWeek = null; // 지금 보고 있는 주 (월요일 날짜)

function openEditor({ id, day, start, week }) {
  const ev = id ? state.events.find((e) => e.id === id) : null;
  editingId = ev ? ev.id : null;
  edWeek = ev && !ev.repeat ? ev.week : week || planWeek();
  $('editorTitle').textContent = ev ? '일정 고치기' : '일정 추가';
  $('dayHelp').textContent = ev ? '' : '여러 개 고를 수 있어요';
  $('evRepeat').checked = ev ? Boolean(ev.repeat) : false;
  $('evTask').checked = Boolean(ev?.task);
  $('evSkip').hidden = !ev?.repeat;
  $('evDelete').textContent = ev?.repeat ? '매주 삭제' : '삭제';
  updateRepeatHelp();
  $('evTitle').value = ev?.title || '';
  selDays = new Set([ev?.day || day || 'mon']);
  const s = ev?.start || start || toTime(Math.max(5, state.startHour) * 60);
  $('evStart').value = s;
  $('evEnd').value = ev?.end || toTime(Math.min(toMin(s) + 60, 24 * 60));
  selColor = ev?.color || lastColor;
  $('evDelete').hidden = !ev;
  $('evError').textContent = '';
  renderChips();
  renderSwatches();
  $('evPicker').innerHTML = pickerHtml();
  $('editor').showModal();
  if (!ev) $('evTitle').focus();
}

function updateRepeatHelp() {
  const mon = fromIso(edWeek);
  const ev = editingId && state.events.find((e) => e.id === editingId);
  $('repeatHelp').textContent = $('evRepeat').checked
    ? (ev?.repeat ? '매주 나와요' : `${md(mon)} 주부터 매주 나와요`)
    : `${md(mon)}~${md(addDays(mon, 6))} 이 주에만 들어가요`;
}
$('evRepeat').addEventListener('change', updateRepeatHelp);
/* 새 블록에서 "할 일 블록"을 체크하면 색을 노랑으로 (바꿀 수 있음) */
$('evTask').addEventListener('change', () => {
  if (!editingId && $('evTask').checked) { selColor = YELLOW; renderSwatches(); }
});

function renderChips() {
  const chips = DAYS.map((d) =>
    `<button type="button" class="chip ${weekendCls(d.key)}" data-day="${d.key}" aria-pressed="${selDays.has(d.key)}">${d.short}</button>`
  );
  if (!editingId) chips.push('<button type="button" class="chip wide" data-preset="weekdays">월~금</button>');
  $('evDays').innerHTML = chips.join('');
}
$('evDays').addEventListener('click', (e) => {
  const b = e.target.closest('.chip');
  if (!b) return;
  if (b.dataset.preset === 'weekdays') {
    selDays = new Set(['mon', 'tue', 'wed', 'thu', 'fri']);
  } else if (editingId) {
    selDays = new Set([b.dataset.day]);      // 고칠 때는 한 요일만
  } else if (selDays.has(b.dataset.day)) {
    if (selDays.size > 1) selDays.delete(b.dataset.day);
  } else {
    selDays.add(b.dataset.day);
  }
  renderChips();
});

function renderSwatches() {
  $('evColors').innerHTML = COLORS.map(([name, c]) =>
    `<button type="button" class="swatch" data-color="${c}" style="background:${c}" aria-label="${name}" title="${name}" aria-pressed="${c === selColor}"></button>`
  ).join('');
}
$('evColors').addEventListener('click', (e) => {
  const b = e.target.closest('.swatch');
  if (!b) return;
  selColor = b.dataset.color;
  renderSwatches();
});

$('editorForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const title = $('evTitle').value.trim();
  const start = $('evStart').value;
  const end = $('evEnd').value;
  const fail = (msg) => { $('evError').textContent = msg; };
  if (!title) return fail('무엇을 하는지 적어 주세요.');
  if (toMin(end) <= toMin(start)) return fail('끝나는 시간이 시작 시간보다 늦어야 해요.');

  const repeat = $('evRepeat').checked;
  const task = $('evTask').checked;
  if (editingId) {
    const ev = state.events.find((x) => x.id === editingId);
    if (ev) {
      Object.assign(ev, { title, start, end, color: selColor, day: [...selDays][0] });
      if (task) ev.task = true; else delete ev.task;
      if (ev.repeat && !repeat) {        // 매주 → 이 주에만
        Object.assign(ev, { repeat: false, week: edWeek });
        delete ev.from; delete ev.skip;
      } else if (!ev.repeat && repeat) { // 이 주에만 → 이 주부터 매주
        Object.assign(ev, { repeat: true, from: ev.week });
        delete ev.week;
      }
    }
  } else {
    for (const day of DAYS.map((d) => d.key).filter((k) => selDays.has(k))) {
      const id = newId();
      state.events.push({
        id, day, title, start, end, color: selColor,
        ...(task ? { task: true } : {}),
        ...(repeat ? { repeat: true, from: edWeek } : { repeat: false, week: edWeek }),
      });
      justAdded.add(id);
    }
  }
  lastColor = selColor;
  $('editor').close();
  commit();
});

$('evCancel').addEventListener('click', () => $('editor').close());
$('editor').addEventListener('click', (e) => { if (e.target === $('editor')) $('editor').close(); });
$('evDelete').addEventListener('click', () => {
  const id = editingId;
  $('editor').close();
  const els = document.querySelectorAll(`.event[data-id="${id}"]`);
  els.forEach((el) => el.classList.add('leaving'));
  setTimeout(() => {
    state.events = state.events.filter((x) => x.id !== id);
    commit();
  }, els.length ? 180 : 0);
});
/* 매주 반복 일정을 이 주에서만 빼기 (방학, 공휴일 등) */
$('evSkip').addEventListener('click', () => {
  const ev = state.events.find((x) => x.id === editingId);
  $('editor').close();
  if (!ev) return;
  ev.skip = [...new Set([...(ev.skip || []), edWeek])];
  commit();
});

/* ================= 하루 계획표 ================= */
const byTime = (a, b) => {
  if (!a.time && !b.time) return 0;
  if (!a.time) return 1;
  if (!b.time) return -1;
  return a.time < b.time ? -1 : a.time > b.time ? 1 : 0;
};

function renderDay(dateStr) {
  const date = fromIso(dateStr);
  const key = dayKeyOf(date);
  const d = DAY[key];
  const week = iso(mondayOf(date));
  const prev = addDays(date, -1), next = addDays(date, 1);
  $('dayView').dataset.date = dateStr;
  $('dayView').dataset.week = week;
  $('dayTitle').textContent = `${d.full} 계획표`;
  $('dayTitle').className = `day-title ${weekendCls(key)}`;
  $('dayDate').innerHTML = `${date.getFullYear()}년 ${date.getMonth() + 1}월 ${date.getDate()}일 ${d.short}요일`
    + (dateStr === todayIso() ? ' <span class="today-badge">오늘</span>' : '');
  $('prevDay').href = `#/day/${iso(prev)}`;
  $('prevDay').textContent = `◀ ${DAY[dayKeyOf(prev)].short}`;
  $('nextDay').href = `#/day/${iso(next)}`;
  $('nextDay').textContent = `${DAY[dayKeyOf(next)].short} ▶`;
  $('dayBack').href = `#/week/${week}`;

  const evs = eventsOfWeek(week).filter((e) => e.day === key).sort((a, b) => toMin(a.start) - toMin(b.start));
  $('routineList').innerHTML = evs.length
    ? evs.map((e) => `<li class="routine" data-id="${e.id}" title="눌러서 고치기" style="--c:${esc(e.color)}">
        <b>${esc(e.title)}</b><span class="r-time">${show(e.start)}~${show(e.end)}</span>
      </li>`).join('')
    : '<li class="r-empty">아직 일과가 없어요. <b>+ 일과 추가</b>를 눌러요.</li>';

  const todos = dayItems(dateStr).sort(byTime);
  $('todoBody').innerHTML = todos.map((t) => t.ev ? `
    <tr data-ev="${t.ev}" class="from-ev ${t.done ? 'done' : ''}">
      <td class="c-check"><input type="checkbox" class="t-done" ${t.done ? 'checked' : ''} aria-label="완료"></td>
      <td><span class="t-fixed" title="이름은 주간표 블록에서 고쳐요">${esc(t.text)}</span></td>
      <td class="c-time"><span class="t-when">${show(t.time)}~${show(t.end)}</span></td>
      <td class="c-min"><input type="number" class="t-min ${t.minutes != null ? '' : 'empty'}" min="0" max="999" inputmode="numeric" value="${t.minutes ?? ''}" aria-label="소요 시간(분)"> 분</td>
      <td class="c-del"><button type="button" class="t-del" aria-label="이 날 할 일에서 빼기" title="이 날 할 일에서 빼기">✕</button></td>
    </tr>` : `
    <tr data-id="${t.id}" class="${t.done ? 'done' : ''}">
      <td class="c-check"><input type="checkbox" class="t-done" ${t.done ? 'checked' : ''} aria-label="완료"></td>
      <td><input type="text" class="t-text" value="${esc(t.text)}" aria-label="할 일"></td>
      <td class="c-time"><input type="time" class="t-time ${t.time ? '' : 'empty'}" value="${esc(t.time || '')}" aria-label="시간"></td>
      <td class="c-min"><input type="number" class="t-min ${t.minutes != null ? '' : 'empty'}" min="0" max="999" inputmode="numeric" value="${t.minutes ?? ''}" aria-label="소요 시간(분)"> 분</td>
      <td class="c-del"><button type="button" class="t-del" aria-label="삭제">✕</button></td>
    </tr>`).join('');
  $('todoEmpty').hidden = todos.length > 0;
  updateProgress(dateStr);
  renderPicker();
  renderDayReading(dateStr);
}

/*
 * 그날의 해야 할 일 = 직접 적은 할 일 + 비어 있는 할 일 블록
 * - 할 일 블록 안에 할 일을 넣었으면 → 넣은 할 일들만 목록에 (블록은 빠짐)
 * - 아무것도 안 넣었으면 → 블록 이름 그대로 한 줄
 * 블록에서 온 줄의 완료·소요 시간은 taskLog[날짜][일정id]에 따로 저장
 */
const insideBlock = (e, t) => t.time && toMin(t.time) >= toMin(e.start) && toMin(t.time) < toMin(e.end);
function taskEventsOn(dateStr) {
  const date = fromIso(dateStr);
  const key = dayKeyOf(date);
  const todos = state.todos[dateStr] || [];
  const log = state.taskLog[dateStr] || {};
  return eventsOfWeek(iso(mondayOf(date)))
    .filter((e) => e.task && e.day === key && e.title.trim() !== TODO_SLOT // 이름이 "할 일"인 빈 칸은 목록에 안 넣음
      && !log[e.id]?.hidden // ✕로 이 날만 뺀 것
      && !todos.some((t) => insideBlock(e, t)));
}
function dayItems(dateStr) {
  const log = state.taskLog[dateStr] || {};
  const fromEvents = taskEventsOn(dateStr).map((e) => ({
    ev: e.id, text: e.title, time: e.start, end: e.end,
    done: Boolean(log[e.id]?.done), minutes: log[e.id]?.minutes ?? null,
  }));
  return [...(state.todos[dateStr] || []), ...fromEvents];
}

function updateProgress(key) {
  const todos = dayItems(key);
  const done = todos.filter((t) => t.done).length;
  const total = todos.length;
  $('progressText').textContent = total
    ? (done === total ? `🎉 다 했어요! ${done}/${total}` : `${done} / ${total} 완료`)
    : '';
  $('progressBar').style.width = total ? `${(done / total) * 100}%` : '0';
  const mins = todos.reduce((sum, t) => sum + (Number(t.minutes) || 0), 0);
  const h = Math.floor(mins / 60), m = mins % 60;
  $('totalMin').textContent = mins ? `총 소요 시간: ${h ? `${h}시간 ` : ''}${m ? `${m}분` : ''}`.trim() : '';
}

function findTodo(el) {
  const key = $('dayView').dataset.date;
  const tr = el.closest('tr');
  const evId = tr?.dataset.ev;
  if (evId) { // 일정에서 온 할 일 → 날짜별 기록을 바로 고침
    const day = (state.taskLog[key] ||= {});
    return { key, todo: (day[evId] ||= { done: false, minutes: null }) };
  }
  return { key, todo: (state.todos[key] || []).find((t) => t.id === tr?.dataset.id) };
}

$('todoBody').addEventListener('input', (e) => {
  const { key, todo } = findTodo(e.target);
  if (!todo) return;
  if (e.target.classList.contains('t-text')) todo.text = e.target.value;
  if (e.target.classList.contains('t-min')) {
    todo.minutes = e.target.value === '' ? null : Math.max(0, Number(e.target.value));
    e.target.classList.toggle('empty', e.target.value === '');
    updateProgress(key);
  }
  if (e.target.classList.contains('t-time')) {
    todo.time = e.target.value || null;
    e.target.classList.toggle('empty', !e.target.value);
  }
  scheduleSave();
});
$('todoBody').addEventListener('change', (e) => {
  const { key, todo } = findTodo(e.target);
  if (!todo) return;
  if (e.target.classList.contains('t-done')) {
    todo.done = e.target.checked;
    e.target.closest('tr').classList.toggle('done', todo.done);
    updateProgress(key);
    scheduleSave();
  }
  if (e.target.classList.contains('t-time')) commit(); // 시간 순서로 다시 정렬
});
$('todoBody').addEventListener('click', (e) => {
  if (!e.target.closest('.t-del')) return;
  const { key, todo } = findTodo(e.target);
  if (!todo) return;
  if (e.target.closest('tr').dataset.ev) {
    // 블록에서 온 할 일 → 블록은 두고 이 날 목록에서만 빼기
    todo.hidden = true;
  } else {
    state.todos[key] = state.todos[key].filter((t) => t !== todo);
  }
  commit();
});

$('addTodo').addEventListener('submit', (e) => {
  e.preventDefault();
  const key = $('dayView').dataset.date;
  const text = $('todoText').value.trim();
  if (!text || !$('todoTime').value) return;
  (state.todos[key] ||= []).push({ id: newId(), text, time: $('todoTime').value || null, minutes: null, done: false });
  $('todoText').value = '';
  $('todoTime').value = '';
  commit();
  $('todoText').focus();
});

$('routineList').addEventListener('click', (e) => {
  const li = e.target.closest('.routine');
  if (li) openEditor({ id: li.dataset.id, week: $('dayView').dataset.week });
});
$('addRoutine').addEventListener('click', () => openEditor({
  day: dayKeyOf(fromIso($('dayView').dataset.date)), week: $('dayView').dataset.week,
}));

$('resetDay').addEventListener('click', async () => {
  const key = $('dayView').dataset.date;
  const todos = state.todos[key] || [];
  if (!todos.length && !taskEventsOn(key).length) return;
  if (!(await ask('새로 시작할까요? 완료 체크와 소요 시간이 모두 지워져요. (할 일 목록은 그대로예요)'))) return;
  todos.forEach((t) => { t.done = false; t.minutes = null; });
  delete state.taskLog[key];
  commit();
});

/* ================= 할 일 모음 ================= */
const NEW_CAT = '__new__';
const catColor = (cat) => {
  const i = state.library.categories.indexOf(cat);
  return COLORS[(i < 0 ? 0 : i) % (COLORS.length - 1)][1]; // 회색 제외하고 돌아가며
};
const itemsOf = (cat) => state.library.items.filter((it) => it.cat === cat);

function renderList() {
  const lib = state.library;
  const sel = $('itemCat');
  const prev = sel.value;
  sel.innerHTML = lib.categories.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join('')
    + `<option value="${NEW_CAT}">+ 새 종류 만들기</option>`;
  sel.value = lib.categories.includes(prev) ? prev : lib.categories[0] || NEW_CAT;

  $('libGrid').innerHTML = lib.categories.map((cat) => {
    const items = itemsOf(cat);
    return `<section class="card lib-card" data-cat="${esc(cat)}" style="--cat:${catColor(cat)}">
      <h2>
        <span class="lib-cat"><span class="dot"></span>${esc(cat)} <small>${items.length}</small></span>
        ${items.length ? '' : `<button type="button" class="text-btn cat-del" title="이 종류 지우기">종류 삭제</button>`}
      </h2>
      ${items.length ? `<ul class="lib-list">${items.map((it) => `
        <li data-id="${it.id}">
          <div class="lib-text">
            <input type="text" class="li-name" value="${esc(it.name)}" aria-label="이름">
            <input type="text" class="li-memo" value="${esc(it.memo || '')}" placeholder="메모 없음" aria-label="메모">
          </div>
          <button type="button" class="t-del" aria-label="삭제">✕</button>
        </li>`).join('')}</ul>`
        : '<p class="lib-empty">아직 없어요</p>'}
    </section>`;
  }).join('');
}

async function addCategory() {
  const name = (await ask('새 종류 이름을 적어 주세요 (예: 과학, 피아노)', ''))?.trim().slice(0, 12);
  if (!name) return null;
  if (!state.library.categories.includes(name)) state.library.categories.push(name);
  return name;
}

$('itemCat').addEventListener('change', async (e) => {
  if (e.target.value !== NEW_CAT) return;
  const name = await addCategory();
  commit();
  if (name) $('itemCat').value = name;
});

$('addItem').addEventListener('submit', async (e) => {
  e.preventDefault();
  const name = $('itemName').value.trim();
  let cat = $('itemCat').value;
  if (!name) return;
  if (cat === NEW_CAT) { cat = await addCategory(); if (!cat) return; }
  state.library.items.push({ id: newId(), cat, name, memo: $('itemMemo').value.trim() });
  $('itemName').value = '';
  $('itemMemo').value = '';
  commit();
  $('itemCat').value = cat;
  $('itemName').focus();
});

$('libGrid').addEventListener('input', (e) => {
  const id = e.target.closest('li')?.dataset.id;
  const it = state.library.items.find((x) => x.id === id);
  if (!it) return;
  if (e.target.classList.contains('li-name')) it.name = e.target.value;
  if (e.target.classList.contains('li-memo')) it.memo = e.target.value;
  scheduleSave();
});
$('libGrid').addEventListener('click', (e) => {
  if (e.target.closest('.t-del')) {
    const id = e.target.closest('li').dataset.id;
    state.library.items = state.library.items.filter((x) => x.id !== id);
    commit();
  } else if (e.target.closest('.cat-del')) {
    const cat = e.target.closest('.lib-card').dataset.cat;
    state.library.categories = state.library.categories.filter((c) => c !== cat);
    commit();
  }
});

/* 할 일 모음에서 골라 넣기 (하루 계획표, 할 일 넣기 창, 일정 추가 창에서 같이 사용) */
function pickerHtml() {
  const groups = state.library.categories
    .map((cat) => [cat, itemsOf(cat).filter((it) => it.name.trim())])
    .filter(([, items]) => items.length);
  return groups.length
    ? groups.map(([cat, items]) => `<div class="pick-group" style="--cat:${catColor(cat)}">
        <span class="pick-cat">${esc(cat)}</span>
        ${items.map((it) => `<button type="button" class="pick" data-name="${esc(it.name)}" title="${esc(it.memo || '')}">${esc(it.name)}</button>`).join('')}
      </div>`).join('')
    : '<p class="lib-empty">아직 모아 둔 할 일이 없어요. <a href="#/list">📚 할 일 모음</a>에서 먼저 추가해요.</p>';
}
function onPick(container, fn) {
  container.addEventListener('click', (e) => {
    const b = e.target.closest('.pick');
    if (!b) return;
    container.querySelectorAll('.pick.chosen').forEach((x) => x.classList.remove('chosen'));
    b.classList.add('chosen');
    fn(b.dataset.name);
  });
}
function renderPicker() { $('pickerBody').innerHTML = pickerHtml(); }
onPick($('pickerBody'), (name) => {
  $('todoText').value = name;
  $('todoTime').focus();
  if (!$('todoTime').value) try { $('todoTime').showPicker?.(); } catch { /* 지원 안 되면 그냥 넘어감 */ }
});
onPick($('evPicker'), (name) => { $('evTitle').value = name; });

/* ================= 주간표 "할 일" 블록 → 할 일 넣기 창 ================= */
let todoSlotId = null;
let todoDate = null; // 할 일을 넣을 날짜

function openTodoDialog(slotId, date) {
  todoSlotId = slotId;
  todoDate = date;
  renderTodoDialog();
  $('tdText').value = '';
  $('tdError').textContent = '';
  $('todoDlg').showModal();
}

function renderTodoDialog() {
  const slot = state.events.find((e) => e.id === todoSlotId);
  if (!slot) { $('todoDlg').close(); return; }
  const day = DAY[slot.day];
  const date = fromIso(todoDate);
  $('tdInfo').textContent = `${date.getMonth() + 1}월 ${date.getDate()}일 ${day.full} · ${show(slot.start)}~${show(slot.end)}`;

  // 이 시간 안에 들어 있는 할 일
  const s = toMin(slot.start), en = toMin(slot.end);
  const inside = (state.todos[todoDate] || [])
    .filter((t) => t.time && toMin(t.time) >= s && toMin(t.time) < en)
    .sort(byTime);
  $('tdList').innerHTML = inside.length
    ? inside.map((t) => `<li data-id="${t.id}" class="${t.done ? 'done' : ''}">
        <span class="td-name">${t.done ? '✓ ' : ''}${esc(t.text)}</span>
        <span class="td-time">${show(t.time)}</span>
        <button type="button" class="t-del" aria-label="빼기">✕</button>
      </li>`).join('')
    : '<li class="td-empty">아직 넣은 할 일이 없어요.</li>';

  // 시간 고르기: 이 블록 안에서 10분 단위
  const sel = $('tdTime');
  const keep = sel.value;
  sel.innerHTML = '';
  for (let m = s; m < en; m += 10) sel.add(new Option(show(toTime(m)), toTime(m)));
  sel.value = [...sel.options].some((o) => o.value === keep) ? keep : toTime(s);

  $('tdPicker').innerHTML = pickerHtml();
}

$('tdForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const slot = state.events.find((x) => x.id === todoSlotId);
  const text = $('tdText').value.trim();
  if (!slot) return;
  if (!text) { $('tdError').textContent = '할 일을 적거나 아래에서 골라 주세요.'; return; }
  (state.todos[todoDate] ||= []).push({ id: newId(), text, time: $('tdTime').value, minutes: null, done: false });
  $('tdText').value = '';
  $('tdError').textContent = '';
  commit();
  renderTodoDialog();
  $('tdText').focus();
});
$('tdList').addEventListener('click', (e) => {
  if (!e.target.closest('.t-del')) return;
  const id = e.target.closest('li').dataset.id;
  state.todos[todoDate] = (state.todos[todoDate] || []).filter((t) => t.id !== id);
  commit();
  renderTodoDialog();
});
onPick($('tdPicker'), (name) => { $('tdText').value = name; $('tdError').textContent = ''; });
$('tdEditSlot').addEventListener('click', () => {
  const id = todoSlotId;
  $('todoDlg').close();
  openEditor({ id, week: iso(mondayOf(fromIso(todoDate))) });
});
$('tdDay').addEventListener('click', () => {
  $('todoDlg').close();
  location.hash = `#/day/${todoDate}`;
});
$('tdClose').addEventListener('click', () => $('todoDlg').close());
$('todoDlg').addEventListener('click', (e) => { if (e.target === $('todoDlg')) $('todoDlg').close(); });
window.addEventListener('hashchange', () => {
  document.querySelectorAll('dialog[open]').forEach((d) => d.close());
});

/* ================= 달력 ================= */
/*
 * 한 달 달력
 * - 칸마다: 날짜, 할 일 진행(2/3), 그 주에만 있는 일정, 할 일 이름
 * - 매주 반복 일정(학교·학원)은 매일 같아서 달력에는 안 보여줌
 * - 날짜를 누르면 하루 계획표, 왼쪽 "N주"를 누르면 그 주 주간 계획표
 */
const CAL_MAX = 4; // 한 칸에 보여줄 줄 수
function renderCal(y, m) {
  const first = new Date(y, m, 1);
  const last = new Date(y, m + 1, 0);
  const today = todayIso();
  const prev = new Date(y, m - 1, 1), next = new Date(y, m + 1, 1);
  const now = new Date();
  $('calTitle').textContent = `${y}년 ${m + 1}월`;
  $('prevMonth').href = `#/cal/${prev.getFullYear()}-${pad(prev.getMonth() + 1)}`;
  $('prevMonth').textContent = `◀ ${prev.getMonth() + 1}월`;
  $('nextMonth').href = `#/cal/${next.getFullYear()}-${pad(next.getMonth() + 1)}`;
  $('nextMonth').textContent = `${next.getMonth() + 1}월 ▶`;
  $('thisMonth').hidden = y === now.getFullYear() && m === now.getMonth();

  let rows = '';
  let n = 1;
  for (let w = mondayOf(first); w <= last; w = addDays(w, 7), n++) {
    const week = iso(w);
    const once = eventsOfWeek(week).filter((e) => !e.repeat);
    const cells = DAYS.map((d, i) => {
      const date = addDays(w, i);
      const ds = iso(date);
      const todos = dayItems(ds).filter((t) => t.text.trim()).sort(byTime);
      const done = todos.filter((t) => t.done).length;
      const lines = [
        ...once.filter((e) => e.day === d.key).sort((a, b) => toMin(a.start) - toMin(b.start))
          .map((e) => `<span class="cal-ev" style="--c:${esc(e.color)}">${esc(e.title)}</span>`),
        ...todos.filter((t) => !t.ev).map((t) => `<span class="cal-todo ${t.done ? 'done' : ''}">${t.done ? '✓' : '·'} ${esc(t.text)}</span>`),
      ];
      const more = lines.length > CAL_MAX ? `<span class="cal-more">+${lines.length - CAL_MAX}개 더</span>` : '';
      const count = todos.length
        ? `<span class="cal-count ${done === todos.length ? 'all' : ''}">${done === todos.length ? '🎉' : `${done}/${todos.length}`}</span>` : '';
      return `<a class="cal-cell ${weekendCls(d.key)} ${date.getMonth() !== m ? 'out' : ''} ${ds === today ? 'today' : ''}" href="#/day/${ds}">
        <span class="cal-date"><b>${date.getDate()}</b>${count}</span>
        ${lines.slice(0, CAL_MAX).join('')}${more}
      </a>`;
    }).join('');
    rows += `<div class="cal-row"><a class="cal-week ${week === thisMonday() ? 'now' : ''}" href="#/week/${week}" title="이 주 주간 계획표">${n}주</a>${cells}</div>`;
  }
  $('calBody').innerHTML = rows;
}

/* ================= 독서 기록 ================= */
const WEEK_SHORT = ['일', '월', '화', '수', '목', '금', '토'];
const dateLabel = (ds) => { const d = fromIso(ds); return `${d.getMonth() + 1}월 ${d.getDate()}일 (${WEEK_SHORT[d.getDay()]})`; };
const pagesText = (r) => {
  if (r.from && r.to) return `${r.from}~${r.to}쪽 (${Math.max(0, r.to - r.from + 1)}쪽)`;
  if (r.from || r.to) return `${r.from || r.to}쪽`;
  return '';
};
const byDateDesc = (a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0);

/* 기록 하나를 카드로 */
function readingCard(r, showDate) {
  const meta = [r.author, r.publisher].filter(Boolean).map(esc).join(' · ');
  const pages = pagesText(r);
  return `<li class="read-item" data-id="${r.id}" title="눌러서 고치기">
    ${showDate ? `<span class="read-date">${dateLabel(r.date)}</span>` : ''}
    <div class="read-main">
      <b class="read-title">${esc(r.title)}</b>
      ${meta ? `<span class="read-meta">${meta}</span>` : ''}
      ${pages ? `<span class="read-pages">${pages}</span>` : ''}
    </div>
    ${r.note ? `<p class="read-note">${esc(r.note)}</p>` : ''}
  </li>`;
}

/* 하루 계획표: 그날 독서 기록 */
function renderDayReading(date) {
  const list = state.reading.filter((r) => r.date === date);
  $('dayReading').innerHTML = list.length
    ? list.map((r) => readingCard(r, false)).join('')
    : '<li class="r-empty">아직 없어요. <b>+ 독서 기록</b>을 눌러 읽은 책을 적어요.</li>';
}

/* 독서 기록 페이지: 달별로 묶어서 최근 것부터 */
function renderBooks() {
  const q = $('bookSearch').value.trim().toLowerCase();
  const all = state.reading.slice().sort(byDateDesc);
  const list = q ? all.filter((r) => [r.title, r.author, r.publisher, r.note].some((x) => (x || '').toLowerCase().includes(q))) : all;
  const books = new Set(state.reading.map((r) => r.title.trim()));
  const pages = state.reading.reduce((s, r) => s + (r.from && r.to ? Math.max(0, r.to - r.from + 1) : 0), 0);
  $('bookStats').innerHTML = state.reading.length
    ? `<span>책 <b>${books.size}</b>권</span><span>기록 <b>${state.reading.length}</b>번</span>${pages ? `<span>읽은 쪽 <b>${pages}</b>쪽</span>` : ''}`
    : '';
  if (!list.length) {
    $('bookGroups').innerHTML = `<p class="empty">${q ? '찾는 기록이 없어요.' : '아직 독서 기록이 없어요. 하루 계획표나 위의 <b>+ 독서 기록</b>에서 적어요.'}</p>`;
    return;
  }
  const groups = new Map();
  for (const r of list) {
    const k = r.date.slice(0, 7);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(r);
  }
  $('bookGroups').innerHTML = [...groups].map(([k, rs]) => {
    const [y, m] = k.split('-').map(Number);
    return `<section class="card book-month">
      <h2>${y}년 ${m}월 <small>${rs.length}개</small></h2>
      <ul class="read-list">${rs.map((r) => readingCard(r, true)).join('')}</ul>
    </section>`;
  }).join('');
}
$('bookSearch').addEventListener('input', renderBooks);

/* 독서 기록 창 */
let readingId = null;
function openReading({ id, date }) {
  const r = id ? state.reading.find((x) => x.id === id) : null;
  readingId = r ? r.id : null;
  $('rdHead').textContent = r ? '📖 독서 기록 고치기' : '📖 독서 기록';
  $('rdDate').value = r?.date || date || todayIso();
  $('rdTitle').value = r?.title || '';
  $('rdAuthor').value = r?.author || '';
  $('rdPublisher').value = r?.publisher || '';
  $('rdFrom').value = r?.from ?? '';
  $('rdTo').value = r?.to ?? '';
  $('rdNote').value = r?.note || '';
  $('rdDelete').hidden = !r;
  $('rdError').textContent = '';
  // 전에 읽은 책 이름을 골라 쓸 수 있게
  const titles = [...new Set(state.reading.slice().sort(byDateDesc).map((x) => x.title.trim()))];
  $('rdBooks').innerHTML = titles.map((t) => `<option value="${esc(t)}"></option>`).join('');
  $('readDlg').showModal();
  if (!r) $('rdTitle').focus();
}
/* 전에 읽은 책이면 작가·출판사·이어서 읽을 쪽을 채워 줌 */
$('rdTitle').addEventListener('change', () => {
  if (readingId) return;
  const prev = state.reading.filter((x) => x.title.trim() === $('rdTitle').value.trim()).sort(byDateDesc)[0];
  if (!prev) return;
  if (!$('rdAuthor').value) $('rdAuthor').value = prev.author || '';
  if (!$('rdPublisher').value) $('rdPublisher').value = prev.publisher || '';
  if (!$('rdFrom').value && prev.to) $('rdFrom').value = Number(prev.to) + 1;
});
$('rdForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const title = $('rdTitle').value.trim();
  const num = (v) => (v === '' ? null : Math.max(0, Math.floor(Number(v))));
  const data = {
    date: $('rdDate').value || todayIso(),
    title,
    author: $('rdAuthor').value.trim(),
    publisher: $('rdPublisher').value.trim(),
    from: num($('rdFrom').value),
    to: num($('rdTo').value),
    note: $('rdNote').value.trim(),
  };
  if (!title) { $('rdError').textContent = '책 이름을 적어 주세요.'; return; }
  if (data.from && data.to && data.to < data.from) { $('rdError').textContent = '끝 쪽이 시작 쪽보다 커야 해요.'; return; }
  if (readingId) Object.assign(state.reading.find((x) => x.id === readingId) || {}, data);
  else state.reading.push({ id: newId(), ...data });
  $('readDlg').close();
  commit();
});
$('rdCancel').addEventListener('click', () => $('readDlg').close());
$('readDlg').addEventListener('click', (e) => { if (e.target === $('readDlg')) $('readDlg').close(); });
$('rdDelete').addEventListener('click', async () => {
  const id = readingId;
  $('readDlg').close();
  if (!(await ask('이 독서 기록을 지울까요?'))) return;
  state.reading = state.reading.filter((x) => x.id !== id);
  commit();
});
$('addReading').addEventListener('click', () => openReading({ date: $('dayView').dataset.date }));
$('addReading2').addEventListener('click', () => openReading({ date: todayIso() }));
for (const box of ['dayReading', 'bookGroups']) {
  $(box).addEventListener('click', (e) => {
    const li = e.target.closest('.read-item');
    if (li) openReading({ id: li.dataset.id });
  });
}


/* ================= 시작 ================= */
const AUTH_ERRORS = {
  'auth/invalid-credential': '이메일 또는 비밀번호가 맞지 않아요.',
  'auth/invalid-email': '이메일 형식이 올바르지 않아요.',
  'auth/email-already-in-use': '이미 가입된 이메일이에요. 로그인해 주세요.',
  'auth/weak-password': '비밀번호는 6자 이상이어야 해요.',
  'auth/network-request-failed': '인터넷 연결을 확인해 주세요.',
  'auth/too-many-requests': '시도가 너무 많아요. 잠시 후 다시 해 주세요.',
  'auth/operation-not-allowed': 'Firebase에서 이메일/비밀번호 로그인을 켜 주세요.',
  'auth/api-key-not-valid.-please-pass-a-valid-api-key.': 'config.js의 Firebase 설정값이 올바르지 않아요.',
};

async function start() {
  const configured = Boolean(firebaseConfig?.apiKey && firebaseConfig?.projectId);
  if (!configured) {
    $('modeBanner').hidden = false;
    $('modeBanner').textContent = '📱 이 기기에만 저장되는 모드예요. Firebase를 연결하면 다른 기기와 함께 볼 수 있어요.';
    useLocal();
    return;
  }

  let fb;
  try { fb = await initFirebase(); } catch (e) {
    console.error(e);
    $('modeBanner').hidden = false;
    $('modeBanner').textContent = '⚠️ 동기화 서버에 연결하지 못했어요. 인터넷 연결을 확인하고 다시 열어 주세요.';
    return;
  }
  const { auth, authMod } = fb;

  const submitAuth = async (mode) => {
    $('authError').textContent = '';
    const email = $('authEmail').value.trim();
    const pw = $('authPassword').value;
    if (!email || pw.length < 6) { $('authError').textContent = '이메일과 6자 이상 비밀번호를 입력해 주세요.'; return; }
    try {
      if (mode === 'signup') await authMod.createUserWithEmailAndPassword(auth, email, pw);
      else await authMod.signInWithEmailAndPassword(auth, email, pw);
    } catch (e) {
      $('authError').textContent = AUTH_ERRORS[e.code] || `문제가 생겼어요 (${e.code || e.message})`;
    }
  };
  $('authForm').addEventListener('submit', (e) => { e.preventDefault(); submitAuth('login'); });
  $('signupBtn').addEventListener('click', () => submitAuth('signup'));
  $('logoutBtn').addEventListener('click', () => { flushSave(); authMod.signOut(auth); });

  authMod.onAuthStateChanged(auth, (user) => {
    unsubscribe?.();
    unsubscribe = null;
    if (user) {
      $('userEmail').textContent = user.email || '';
      $('logoutBtn').hidden = false;
      useFirebase(fb, user.uid);
    } else {
      ready = false;
      saveFn = null;
      state = newState();
      $('userEmail').textContent = '';
      $('logoutBtn').hidden = true;
      $('weekView').hidden = true;
      $('dayView').hidden = true;
      $('listView').hidden = true;
      $('calView').hidden = true;
      $('booksView').hidden = true;
      $('authView').hidden = false;
    }
  });
}

start();

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').catch((e) => console.warn('SW 등록 실패', e));
  });
}
