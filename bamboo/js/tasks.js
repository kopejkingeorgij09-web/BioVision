/* Зов леса: задачи в виде недельного планера.
   Неделя по дням (суббота и воскресенье делят последнюю колонку), под ней «Когда-нибудь» — задачи без даты,
   а справа от него «ШАД на неделю»: вебы и ДЗ этой недели, которым ещё не выбран день.
   Вид на месяц, свои календари (это проекты), цвета, подзадачи, повтор, напоминания, заметки, вложения,
   перенос на завтра, на следующую неделю или в «Когда-нибудь», дублирование, «Поделиться».
   Задачи перетаскиваются между днями и внутри дня (мышью или долгим нажатием пальцем). */
(function(){
const {esc, icon} = B;
const LS = 'bamboo-planner';
let S = {view: 'week', cal: 'all'};
try { S = Object.assign(S, JSON.parse(localStorage.getItem(LS) || '{}')); } catch (e) {}
if (S.view === 'calendar') S.view = 'week';
const saveS = () => { try { localStorage.setItem(LS, JSON.stringify(S)); } catch (e) {} };
let poolOpen = false;
let listDay = null;
const selectedDay = () => B.calendarView?.selectedDate?.() || listDay || B.today();
function selectPlannerDay(day){
  if(day && B.calendarView?.selectDate?.(day) !== false) listDay=day;
}
let adding = null;          // в какой день открыто поле ввода ('' — «Когда-нибудь»)

/* ---------- цвета ---------- */
B.TCOLORS = [['yellow', '#FFE15A', 'жёлтый'], ['orange', '#FFB45C', 'оранжевый'], ['red', '#E5484D', 'красный'], ['pink', '#FFB3D1', 'розовый'],
  ['violet', '#CDB9FF', 'фиолетовый'], ['blue', '#9CCBFF', 'голубой'], ['teal', '#8EDCCB', 'бирюзовый'], ['green', '#A8DD8F', 'зелёный'], ['gray', '#D6D6D0', 'серый']];
const hexOf = c => { if (!c) return ''; const k = B.TCOLORS.find(x => x[0] === c); return k ? k[1] : /^#[0-9a-f]{6}$/i.test(c) ? c : ''; };
const inkOn = hex => { const n = parseInt(hex.slice(1), 16), r = n >> 16, g = (n >> 8) & 255, b = n & 255; return (r * 299 + g * 587 + b * 114) / 1000 < 150 ? '#fff' : '#1E1E1A'; };
B.taskColorStyle = t => { const h = hexOf(t.color); return h ? `style="--tc:${h};--tci:${inkOn(h)}"` : ''; };

/* ---------- повтор ---------- */
const REPS = [['day', 'Каждый день'], ['wd', 'По будням'], ['week', 'Каждую неделю'], ['2week', 'Раз в две недели'], ['month', 'Каждый месяц'], ['year', 'Каждый год']];
B.repLabel = r => !r ? '' : r.f === 'n' ? `Каждые ${r.n} ${B.plural(r.n, 'день', 'дня', 'дней')}` : (REPS.find(x => x[0] === r.f) || [0, ''])[1];
B.nextRep = (d, r) => {
  if (!r || !d) return '';
  if (r.f === 'day') return B.add(d, 1);
  if (r.f === 'n') return B.add(d, Math.max(1, r.n || 1));
  if (r.f === 'wd'){ let x = B.add(d, 1); while (B.wd(x) > 4) x = B.add(x, 1); return x; }
  if (r.f === 'week') return B.add(d, 7);
  if (r.f === '2week') return B.add(d, 14);
  const p = B.parse(d), day = p.getDate();
  if (r.f === 'month'){ const m = new Date(p.getFullYear(), p.getMonth() + 1, 1, 12); const last = new Date(m.getFullYear(), m.getMonth() + 1, 0).getDate(); m.setDate(Math.min(day, last)); return B.ymd(m); }
  if (r.f === 'year'){ const y = new Date(p.getFullYear() + 1, p.getMonth(), 1, 12); const last = new Date(y.getFullYear(), y.getMonth() + 1, 0).getDate(); y.setDate(Math.min(day, last)); return B.ymd(y); }
  return '';
};
/* сделанная повторяющаяся задача порождает следующую; снятие отметки убирает нетронутую следующую */
const baseSetDone = B.setDone;
B.setDone = (t, v) => {
  const nt = baseSetDone(t, v);
  if (v && t.rep && t.due && !t.repNext){
    const id = createNextRepeat(t);
    if (!id) return nt;
    B.saveTask(Object.assign({}, nt, {repNext: id}));
    return B.task(t.id);
  }
  if (!v && t.repNext){
    const n = B.task(t.repNext);
    if (n && !n.repPristine) return nt;
    if (n && !n.done) B.put('t_' + n.id, null, true);
    const x = Object.assign({}, B.task(t.id)); delete x.repNext; B.saveTask(x);
    return x;
  }
  return nt;
};
const localISO = d => `${B.ymd(d)}T${B.pad(d.getHours())}:${B.pad(d.getMinutes())}`;
B.nextTaskDate = (t, from) => {
  let date = B.nextRep(from, t.rep);
  while (date && t.repSkip?.includes(date)) date = B.nextRep(date, t.rep);
  return date;
};
function createNextRepeat(t, extra={}, due=B.nextTaskDate(t,t.due)){
  if (!due) return null;
  let remind = null;
  if (t.remind?.at){
    const d = new Date(t.remind.at);
    if (!Number.isNaN(d.getTime())){
      d.setDate(d.getDate() + B.diff(t.due, due));
      remind = {at:localISO(d)};
    }
  }
  const next = B.newTask({title:t.title, proj:t.proj, pri:t.pri, due, time:t.time, color:t.color, rep:t.rep, est:t.est, repSkip:(t.repSkip || []).filter(d=>d>due), notes:t.notes,
    subs:(t.subs || []).map(s=>({id:B.uid(), t:s.t, done:false})), remind, ord:t.ord, repPristine:true, repFrom:t.id, ...extra});
  B.saveTask(next,true);
  return next.id;
}
B.removeCalendarTask = t => {
  if (t.rep && t.due && !t.done && !B.task(t.repNext)){
    const previous = t.repFrom && B.task(t.repFrom);
    const origin = previous?.repNext === t.id ? previous.id : t.id;
    const next = createNextRepeat(t, {est:t.est || 0, repPristine:false, repFrom:origin});
    if (next && origin !== t.id) B.saveTask({...previous, repNext:next},true);
  }
  B.delTask(t.id);
  B.list('f_').filter(f=>f.task===t.id).forEach(f=>B.put('f_'+f.id,null));
};

/* ---------- выборки ---------- */
const childIds = id => [id].concat(B.projects().filter(p => p.parent === id).map(p => p.id));
const inCal = t => S.cal === 'all' || childIds(S.cal).includes(t.proj || 'inbox');
const plannerTaskDays = (from, to) => B.calendarView?.plannerEventDays?.(from, to, e => B.calData.isTask(e) && inCal(e)) || new Map();
B.compareTasks = (a, b) => (a.ord ?? 1e9) - (b.ord ?? 1e9) || (a.created || 0) - (b.created || 0);
B.tasksOnDay = date => B.tasks().filter(t => t.due === date).sort(B.compareTasks);
const onDate = date => B.tasksOnDay(date).filter(inCal);
const someday = () => { const cut = Date.now() - 14 * 864e5; return B.tasks().filter(t => !t.due && inCal(t) && (!t.done || (t.doneAt || 0) > cut)).sort(B.compareTasks); };
/* будущие повторы открытых задач в пределах [from, to] */
function ghosts(from, to){
  const out = {};
  B.tasks().forEach(t => {
    if (!t.rep || !t.due || t.done || !inCal(t)) return;
    let d = B.nextTaskDate(t,t.due), k = 0;
    while (d && d <= to && k < 400){ if (d >= from) (out[d] = out[d] || []).push(t); d = B.nextTaskDate(t,d); k++; }
  });
  return out;
}
const isoWeek = s => { const d = B.parse(s); const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())); const n = (t.getUTCDay() + 6) % 7; t.setUTCDate(t.getUTCDate() - n + 3); const f = new Date(Date.UTC(t.getUTCFullYear(), 0, 4)); return 1 + Math.round(((t - f) / 864e5 - 3 + ((f.getUTCDay() + 6) % 7)) / 7); };
const MS = ['янв.', 'февр.', 'марта', 'апр.', 'мая', 'июня', 'июля', 'авг.', 'сент.', 'окт.', 'нояб.', 'дек.'];
const dLabel = s => { const d = B.parse(s); return `${d.getDate()} ${MS[d.getMonth()]}`; };
const WDS = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];

/* ---------- строки ---------- */
function row(t, o = {}){
  const subs = t.subs || [], sd = subs.filter(s => s.done).length;
  const files = B.list('f_').filter(f => f.task === t.id).length;
  const ic = [];
  if (t.rep) ic.push(icon('repeat'));
  if (t.remind && t.remind.at && !t.done) ic.push(icon('bell'));
  if ((t.notes || '').trim()) ic.push(icon('note'));
  if (files) ic.push(icon('clip'));
  if (subs.length) ic.push(`<span>${sd}/${subs.length}</span>`);
  const c = hexOf(t.color);
  const proj = S.cal === 'all' && t.proj && t.proj !== 'inbox' && o.dot !== false ? B.proj(t.proj) : null;
  return `<div class="pl-t ${t.done ? 'done' : ''} ${c ? 'tcol' : ''} ${o.ghost ? 'ghost' : ''} ${t.pri === 1 ? 'p1' : ''}" ${o.ghost ? `data-repeat-id="${esc(t.id)}"` : `data-tid="${esc(t.id)}" data-plan-key="task:${esc(t.id)}" tabindex="-1"`} ${B.taskColorStyle(t)}>
    <button class="pl-open" data-act="openTask" data-id="${t.id}" title="${esc(t.title)}">
      ${proj ? `<i class="pdot c-${proj.color || 'ink'}" title="${esc(proj.name)}"></i>` : ''}${t.time ? `<span class="pl-time">${t.time}</span>` : ''}<span class="pl-tt">${esc(t.title) || '<span class="muted">без названия</span>'}</span>
    </button>
    ${ic.length ? `<span class="pl-ic">${ic.join('')}</span>` : ''}
    ${o.ghost ? '' : `<button class="pl-chk" data-act="toggleTask" data-id="${t.id}" aria-label="${t.done ? 'Вернуть' : 'Готово'}" title="${t.done ? 'Вернуть' : 'Готово'}">${icon('check')}</button>`}
  </div>`;
}
/* веб или ДЗ ШАДа в планере: открывается, отмечается галочкой и перетаскивается на другой день, как задача */
/* шкала стадии: 4 деления цвета курса (смотрю, веб посмотрен, ДЗ решено, закрыт) */
const shadMeter = s => `<span class="pl-st" title="${B.SHAD_STAGES[s]}" aria-label="${B.SHAD_STAGES[s]}">${[1, 2, 3, 4].map(i => `<i class="${s >= i ? 'on' : ''}"></i>`).join('')}</span>`;
const shadRow = it => { const s = B.shadStage(it.p.n), ok = s >= it.need;
  return `<div class="pl-shad c-${it.p.c} ${ok ? 'ok' : ''} ${it.old ? 'old' : ''}" data-shn="${it.p.n}" data-kind="${it.kind}" data-plan-key="shad:${it.kind}:${it.p.n}" tabindex="-1">
    <button class="pl-open" data-act="acShadPick" data-id="${it.p.n}" data-part="${it.kind}" title="${esc(it.p.t)}">${it.old ? '<span class="pl-old">хвост</span>' : ''}${it.from ? `<span class="pl-time">${it.from}</span>` : ''}<b>${it.kind === 'web' ? '' : 'ДЗ · '}${esc(it.p.code || '')}</b> ${esc(it.p.t)}</button>${B.shadPending(it.p.n) ? '<small>Отправляется…</small>' : shadMeter(s)}
    <button class="pl-chk" data-act="shadChk" data-n="${it.p.n}" data-need="${it.need}" aria-label="${ok ? 'Вернуть' : 'Готово'}" title="${it.kind === 'web' ? 'Веб посмотрен' : 'ДЗ решено'}">${icon('check')}</button>
  </div>`; };
B.acts.shadChk = async el => {
  const n = +el.dataset.n, need = +el.dataset.need, s = B.shadStage(n), before = B.calc().total;
  await B.setShadStage(n, s >= need ? need - 1 : need);
  const gain = B.calc().total - before;
  if (gain > 0) B.toast(`<b class="pos">ШАД</b> · <b class="pos">+${gain} XP</b>`, 1600);
};

/* занятия и сроки ДЗ с «Фагов»: только для просмотра, открываются на Фагах. ДЗ к вебам ШАДа здесь не дублируются (они в карточках ШАДа),
   кроме работы над ошибками */
const phList = date => S.cal === 'all' ? B.phxOn(date).filter(x => x.k === 'ev' || !x.shad || x.fix) : [];
B.phRow = it => `<div data-phagi-id="${esc(it.id)}" class="pl-ph ${it.k} ${it.role || ''} ${it.done ? 'ok' : ''} ${it.cancel ? 'cancel' : ''}">
    <a draggable="false" class="pl-open" href="${B.PHAGI}" target="_blank" rel="noopener" title="${esc(it.t)} · открыть на Фагах">${it.from ? `<span class="pl-time">${it.from}</span>` : ''}${it.k === 'dl' ? `<span class="pl-phk">${it.fix ? 'РнО' : 'ДЗ'}</span>` : ''}<span class="pl-tt">${esc(it.t)}</span></a>
    ${it.k === 'dl' ? `<span class="pl-phs" title="${it.done ? (it.checked ? 'Сдано и проверено' : 'Сдано') : 'Не сдано'}">${it.done ? (it.checked ? '✓✓' : '✓') : ''}</span>` : `<span class="pl-phs" title="${it.role === 'teach' ? 'Урок с ученицей' : 'Занятие'} на Фагах">${it.role === 'teach' ? '👩‍🏫' : '📘'}</span>`}
  </div>`;
function dayList(date, list, min, gh, events=[]){
  const shad = S.cal === 'all' || S.cal === 'shad' ? (date ? B.shadOn(date) : B.shadSomeday()) : [], ph = date ? phList(date) : [];
  const rows = [
    ...events.map(e=>({time:e.start.startsWith(date+'T')?e.start.slice(11):'',html:B.calendarView.plannerRow(e,date)})),
    ...ph.filter(x => x.k === 'ev').map(x => ({time: x.from, html: B.phRow(x)})),
    ...list.map(t => ({time: t.time, html: row(t)})),
    ...(gh || []).map(t => ({time: t.time, html: row(t, {ghost: true})})),
    ...shad.map(x => ({time: x.from, html: shadRow(x)})),
    ...ph.filter(x => x.k === 'dl').map(x => ({time: x.from, html: B.phRow(x)}))
  ];
  if (date) rows.sort((a, b) => (a.time || '').localeCompare(b.time || ''));
  const empties = Math.max(1, min - rows.length);
  return `<div class="pl-list" data-d="${date}">
    ${rows.map(x => x.html).join('')}
    ${adding === date ? `<div class="pl-add"><input class="pl-in" data-d="${date}" placeholder="Новая задача" autocomplete="off" enterkeyhint="done"></div>` : ''}
    ${Array.from({length: adding === date ? Math.max(0, empties - 1) : empties}, (_, i) => `<button class="pl-empty" data-act="plAdd" data-d="${date}" ${i ? 'tabindex="-1"' : ''} aria-label="Добавить задачу${date ? ' на ' + B.fmt(date) : ''}"></button>`).join('')}
  </div>`;
}
/* нагрузка дня: невыполненные дела, повторы и вебы ШАДа. Видна только в загруженные дни (сегодня и дальше):
   линия под датой становится янтарной (от 6) или красной (от 9), рядом число. В обычные дни ничего не добавляется. */
const BUSY = 6, OVER = 9;
function loadOf(date, gh, events=[]){
  if (date < B.today()) return {n: 0, cls: ''};
  const shad = S.cal === 'all' || S.cal === 'shad' ? B.shadOn(date).filter(it => B.shadStage(it.p.n) < it.need).length : 0;
  const ph = phList(date).filter(x => !x.done && !x.cancel).length;   // уроки и несданные ДЗ с «Фагов» тоже нагружают день
  const n = onDate(date).filter(x => !x.done).length + ((gh && gh[date]) || []).length + shad + ph + events.filter(e=>!e.done).length;
  return {n, cls: n >= OVER ? 'over' : n >= BUSY ? 'busy' : ''};
}
function dayCol(date, min, gh, activeDay, events=[]){
  if (innerWidth < 760) min = 2;
  const t = B.today(), cls = date === t ? 'now' : date < t ? 'was' : '', ld = loadOf(date, gh, events);
  return `<section class="pl-day ${cls} ${ld.cls}" data-day="${date}">
    <header class="pl-dh" ${ld.cls ? `title="${ld.n} ${B.plural(ld.n, 'дело', 'дела', 'дел')} на день${ld.cls === 'over' ? ', перегруз' : ''}"` : ''}>
      <button type="button" class="pl-day-select" data-act="plSelectDay" data-d="${date}" aria-label="Выбрать ${B.fmtW(date)}" aria-pressed="${activeDay===date}">
        <b>${dLabel(date)}</b><span>${ld.cls ? `<i class="pl-load">${ld.n}</i>` : ''}${date === t ? 'Сегодня' : WDS[B.wd(date)]}</span>
      </button></header>
    ${dayList(date, onDate(date), min, gh[date], events)}
  </section>`;
}

function weekView(activeDay){
  const ws = B.weekStart(activeDay), days = Array.from({length: 7}, (_, i) => B.add(ws, i));
  const gh = ghosts(days[0], days[6]);
  const events=plannerTaskDays(days[0],days[6]);
  const withShad = (S.cal === 'all' || S.cal === 'shad') && B.shad.plan.length, cols = withShad ? 2 : 3;
  const sd = someday(), count = sd.length + (withShad ? B.shadSomeday().length : 0), rows = innerWidth < 760 ? count + 2 : Math.max(4, Math.ceil((count + 1) / cols) + 1);
  const mobilePool = withShad && innerWidth < 760;
  return `${mobilePool ? shadBox(ws,true) : ''}<div class="pl-week">
      ${days.slice(0, 5).map(d => dayCol(d, 9, gh, activeDay,events.get(d))).join('')}
      <div class="pl-wkend">${dayCol(days[5], 4, gh, activeDay,events.get(days[5]))}${dayCol(days[6], 4, gh, activeDay,events.get(days[6]))}</div>
    </div>
    <div class="pl-bottom ${withShad ? 'two' : ''}">
      <section class="pl-some">
        <h2>Когда-нибудь</h2>
        <div class="pl-somebox" style="--rows:${rows};--cols:${cols}">${dayList('', sd, innerWidth < 760 ? rows : rows * cols, null)}</div>
      </section>
      ${withShad && !mobilePool ? shadBox(days[0]) : ''}
    </div>`;
}
/* «ШАД на неделю»: карточки без дня; перетащи на день, чтобы поставить, или обратно сюда, чтобы снять день */
function shadBox(ws, mobile = false){
  const list = B.shadWeek(ws), all = B.shadWeekAll(ws);
  const left = B.shadHoursLeft(all), open = list.filter(it => B.shadStage(it.p.n) < it.need).length;
  const h = x => (Math.round(x * 2) / 2).toString().replace('.', ',');
  const sub = !all.length ? 'на этой неделе вебов нет' : left ? `осталось ≈${h(left)} ч${open ? ` · без дня ${open}` : ' · всё расставлено'}` : 'неделя закрыта';
  return `<section class="pl-shbox">
    ${mobile ? `<button class="pool-toggle" data-act="poolToggle" aria-expanded="${poolOpen}">ШАД на неделю <span>${all.filter(x=>x.kind==='web').length} веб. · ${all.filter(x=>x.kind==='hw').length} ДЗ</span> ${icon('right')}</button>` : `<h2>ШАД на неделю <span>${sub}</span></h2>`}
    <div class="pl-list" data-d="" data-shbox="${ws}" ${mobile && !poolOpen ? 'hidden' : ''}>
      ${list.map(shadRow).join('')}
      ${list.length ? '' : `<div class="pl-shempty">${all.length ? 'Всё стоит по дням. Перетащи карточку сюда, чтобы снять день.' : 'Свободная неделя.'}</div>`}
    </div>
  </section>`;
}

/* на компьютере клетки месяца растут по высоте и показывают все дела, на телефоне до 4 и «ещё N» */
const monthCap = () => matchMedia('(min-width:960px)').matches ? Infinity : 4;
matchMedia('(min-width:960px)').addEventListener('change', e => { if (S.view === 'month' && location.hash.startsWith('#/tasks')) B.render(); });
function monthView(activeDay){
  const a = B.parse(activeDay), first = B.ymd(new Date(a.getFullYear(), a.getMonth(), 1, 12));
  const last = B.ymd(new Date(a.getFullYear(), a.getMonth() + 1, 0, 12));
  const from = B.weekStart(first), to = B.add(B.weekStart(last), 6), t = B.today(), cw = B.weekStart(t);
  const gh = ghosts(from, to), withShad = (S.cal === 'all' || S.cal === 'shad') && B.shad.plan.length;
  const eventDays=plannerTaskDays(from,to);
  let cells = '';
  for (let d = from; d <= to; d = B.add(d, 1)){
    // в прошедших днях сделанные задачи сворачиваются в «✓ N», чтобы зачёркнутое не занимало клетку
    const all0 = onDate(d), past = d < t, list = past ? all0.filter(x => !x.done) : all0, doneN = all0.length - list.length;
    const g = gh[d] || [], shad = S.cal === 'all' || S.cal === 'shad' ? B.shadOn(d) : [], ph = phList(d);
    const events=eventDays.get(d)||[];
    const rows=[...list.map(x=>row(x,{dot:false})),...g.map(x=>row(x,{ghost:true,dot:false})),
      ...events.map(e=>B.calendarView.plannerRow(e,d)),...shad.map(shadRow),...ph.map(B.phRow)];
    const all=rows.length, show=monthCap();
    const out = d.slice(0, 7) !== first.slice(0, 7), ws = B.weekStart(d);
    cells += `<div class="pl-mc ${d === t ? 'now' : ''} ${out ? 'out' : ''} ${past ? 'was' : ''} ${ws === cw ? 'cw' : ''} ${B.wd(d) > 4 ? 'we' : ''}">
      ${(() => { const ld = loadOf(d, gh, events); return `<button class="pl-md ${ld.cls}" data-act="plGoWeek" data-d="${d}" ${d===activeDay?'aria-current="date"':''} title="Открыть неделю${ld.cls ? ` · ${ld.n} ${B.plural(ld.n, 'дело', 'дела', 'дел')}` : ''}">${B.parse(d).getDate()}</button>`; })()}
      <div class="pl-list" data-d="${d}">${rows.slice(0,show).join('')}
        ${all > show ? `<button class="pl-more" data-act="plGoWeek" data-d="${d}">ещё ${all - show}</button>` : ''}
        ${doneN ? `<button class="pl-more pl-donen" data-act="plGoWeek" data-d="${d}" title="Сделано за день">✓ ${doneN}</button>` : ''}
        ${adding === d ? `<div class="pl-add"><input class="pl-in" data-d="${d}" placeholder="Новая задача" autocomplete="off" enterkeyhint="done"></div>`
          : `<button class="pl-empty sm" data-act="plAdd" data-d="${d}" aria-label="Добавить задачу на ${B.fmt(d)}" title="Добавить задачу"><span>${icon('plus')}</span></button>`}</div>
    </div>`;
    if (B.wd(d) === 6) cells += monthWeekCell(ws, withShad, ws === cw);
  }
  return `<div class="pl-month ${withShad ? 'with-shad' : ''}"><div class="pl-mh">${WDS.map(w => `<span>${w}</span>`).join('')}<span class="pl-mhw">Неделя</span></div><div class="pl-mg">${cells}</div></div>`;
}
/* восьмая колонка месяца: номер недели и её карточки ШАДа без дня; их можно тащить на дни месяца */
function monthWeekCell(ws, withShad, cur){
  const head = `<button class="pl-mwn" data-act="plGoWeek" data-d="${ws}" title="Открыть неделю">№${isoWeek(B.add(ws, 3))}</button>`;
  if (!withShad) return `<div class="pl-mw ${cur ? 'cw' : ''}">${head}</div>`;
  const list = B.shadWeek(ws), left = B.shadHoursLeft(B.shadWeekAll(ws)), show = monthCap();
  const h = (Math.round(left * 2) / 2).toString().replace('.', ',');
  return `<div class="pl-mw ${cur ? 'cw' : ''}">
    <div class="pl-mwh">${head}${left ? `<span>≈${h} ч</span>` : ''}</div>
    <div class="pl-list" data-d="" data-shbox="${ws}">${list.slice(0, show).map(shadRow).join('')}
      ${list.length > show ? `<button class="pl-more" data-act="plGoWeek" data-d="${ws}">ещё ${list.length - show} без дня</button>` : ''}</div>
  </div>`;
}

const viewToggle = () => `<div class="toggle pl-views">${[['week', 'week', 'Неделя'], ['month', 'grid', 'Месяц'], ['shad', 'chart', 'ШАД'], ['alberts', 'book', 'Альбертс']].map(([v, ic, l]) => `<button class="${S.view === v ? 'on' : ''}" data-act="plView" data-v="${v}" aria-label="${l}" aria-pressed="${S.view===v}" title="${v === 'shad' ? 'Темы и расписание ШАДа' : l}">${icon(ic)}<span>${l}</span></button>`).join('')}</div>`;
function calName(){ if (S.cal === 'all') return 'Все календари'; const p = B.proj(S.cal); return p ? p.name : 'Все календари'; }

function plannerContent(arg){
    if (arg === 'alberts' || arg === 'shad' || arg === 'plan' || arg === 'week' || arg === 'month'){ S.view = arg === 'plan' ? 'shad' : arg; saveS(); }
    else if (arg && B.proj(arg)){ S.cal = arg; saveS(); }
    if (S.cal !== 'all' && !B.proj(S.cal)){ S.cal = 'all'; saveS(); }
    if (S.view === 'alberts') return `<div class="page planner is-alberts"><header class="pl-h"><h1>Трек Альбертса</h1></header>${B.alberts.view()}</div>`;
    const month = S.view === 'month', t = B.today();
    if (S.view === 'shad') return `<div class="page planner is-shad">
      <header class="pl-h"><h1>План ШАДа</h1></header>
      ${B.shadPlanView ? B.shadPlanView() : ''}
    </div>`;
    const day = selectedDay(), reference = month ? day : B.add(B.weekStart(day), 3);
    const ref = B.parse(reference);
    const p = S.cal !== 'all' ? B.proj(S.cal) : null;
    const isNow = month ? day.slice(0, 7) === t.slice(0, 7) : B.weekStart(day) === B.weekStart(t);
    return `<div class="page planner ${month ? 'is-month' : 'is-week'}" style="--plfs:${FS[fsI]}">
      <header class="pl-h">
        <h1>${B.MONF[ref.getMonth()]} ${ref.getFullYear()}${month ? '' : ` <span class="pl-wn">№${isoWeek(reference)}</span>`}</h1>
        <div class="pl-tools">
          <button class="pl-cal" data-act="plCals">${p ? `<i class="pdot c-${p.color || 'ink'}"></i>` : icon('cal')}<span>${esc(calName())}</span>${icon('down')}</button>
          <div class="pl-fs" role="group" aria-label="Размер текста"><button data-act="plFs" data-k="-1" title="Текст мельче" ${fsI === 0 ? 'disabled' : ''}>A</button><button data-act="plFs" data-k="1" title="Текст крупнее" ${fsI === FS.length - 1 ? 'disabled' : ''}>A</button></div>
          ${isNow ? '' : `<button class="btn sm ghost" data-act="plToday">Сегодня</button>`}
          <button class="icon-btn dark" data-act="plShift" data-k="-1" aria-label="Назад">${icon('left')}</button>
          <button class="icon-btn dark" data-act="plShift" data-k="1" aria-label="Вперёд">${icon('right')}</button>
        </div>
      </header>
      ${month ? monthView(day) : weekView(day)}
    </div>`;
}

function plannerNav(){
  const menuLabel = B.plWide ? 'Показать боковое меню' : 'Скрыть боковое меню';
  const dockLabel = S.dock === 'left' ? 'Переместить панель наверх' : 'Переместить панель влево';
  return `<nav class="planner-nav" aria-label="Разделы планера">
    <button class="icon-btn dock-handle" type="button" title="${dockLabel}. Можно перетащить" aria-label="${dockLabel}"><span aria-hidden="true">⠿</span></button>
    ${viewToggle()}
    <div class="dock-tools"><button class="icon-btn pl-full" data-act="plFull" title="${menuLabel}" aria-label="${menuLabel}" aria-pressed="${!!B.plWide}">${icon(B.plWide?'shrink':'expand')}</button>
    <a class="icon-btn" href="#/search" title="Поиск" aria-label="Поиск">${icon('search')}</a></div></nav>`;
}

function mountDock(){
  const frame=B.$('.planner-frame'), handle=frame.querySelector('.dock-handle');
  let drag=null, suppressClick=false;
  function dock(position){
    S.dock=position;saveS();B.render(true);B.$('.dock-handle')?.focus({preventScroll:true});
  }
  function target(e){
    const r=frame.getBoundingClientRect();
    const x=e.clientX-r.left, y=e.clientY-Math.max(0,r.top);
    if(x<=88 && (y>65 || x<y))return 'left';
    if(y<=80)return 'top';
    return '';
  }
  handle.addEventListener('pointerdown',e=>{
    if(!e.isPrimary||e.button!==0)return;
    suppressClick=false;
    drag={id:e.pointerId,x:e.clientX,y:e.clientY,moved:false};
    if(e.isTrusted)handle.setPointerCapture(e.pointerId);
  });
  handle.addEventListener('pointermove',e=>{
    if(!drag||drag.id!==e.pointerId)return;
    if(Math.hypot(e.clientX-drag.x,e.clientY-drag.y)>5)drag.moved=true;
    if(drag.moved)frame.dataset.drop=target(e);
  });
  handle.addEventListener('pointerup',e=>{
    if(!drag||drag.id!==e.pointerId)return;
    const moved=drag.moved;
    drag=null;delete frame.dataset.drop;
    if(moved){
      suppressClick=true;
      const dest=target(e);
      if(dest && dest!==frame.dataset.dock)dock(dest);
    }
  });
  handle.addEventListener('lostpointercapture',()=>{drag=null;delete frame.dataset.drop;});
  handle.addEventListener('pointercancel',()=>{drag=null;delete frame.dataset.drop;});
  handle.addEventListener('click',e=>{
    if(e.detail && suppressClick){suppressClick=false;return;}
    dock(S.dock==='left'?'top':'left');
  });
}

B.views.tasks = {
  title:'Задачи',
  render(arg){
    const content=plannerContent(arg);
    return `<div class="planner-frame" data-dock="${S.dock==='left'?'left':'top'}">${plannerNav()}${content}</div>`;
  },
  mount(){
    mountDock();

    const inp = B.$('.pl-in');
    if (inp){
      inp.focus({preventScroll: true});
      inp.addEventListener('keydown', e => {
        if (e.defaultPrevented || e.isComposing || e.keyCode === 229 || e.metaKey || e.ctrlKey || e.altKey) return;
        if (e.key === 'Enter'){ e.preventDefault(); addFrom(inp, true); }
        else if (e.key === 'Escape'){ e.preventDefault(); e.stopPropagation(); adding = null; B.render(true); }
      });
      inp.addEventListener('blur', () => setTimeout(() => { if (!inp.isConnected) return; addFrom(inp, false); }, 120));
    }
    B.$$('.planner .pl-list > :is(.pl-t,.pl-shad,[data-phagi-id])').forEach(el => el.addEventListener('pointerdown', dragStart));
    restoreSelection();
  }
};
function addFrom(inp, again){
  const v = inp.value.trim(), d = inp.dataset.d;
  if (v){
    const def = {due: d};
    if (S.cal !== 'all') def.proj = S.cal;
    const r = B.parseQuick(v, def);
    if (r.title){
      const ord = (d ? onDate(d) : someday()).reduce((m, x) => Math.max(m, x.ord ?? 0), 0) + 10;
      B.saveTask(B.newTask({title: r.title, proj: r.proj || def.proj || 'inbox', pri: r.pri, due: r.due || d, time: r.time, ord}), true);
    }
  }
  adding = again && v ? d : null;
  B.render(true);
  if (adding != null){ const i = B.$('.pl-in'); if (i) i.focus({preventScroll: true}); }
}
B.acts.plAdd = el => { adding = el.dataset.d; selectPlannerDay(adding); B.render(true); };
/* полноэкранный планер на компьютере: левое меню прячется, неделя и месяц занимают всю ширину */
const LS_FULL = 'bamboo-planner-full';
try { B.plWide = localStorage.getItem(LS_FULL) === '1'; } catch (e) { B.plWide = false; }
B.acts.plFull = () => { B.plWide = !B.plWide; try { localStorage.setItem(LS_FULL, B.plWide ? '1' : '0'); } catch (e) {} B.render(true); };
/* размер текста только в планере (неделя и месяц), страница не масштабируется */
const FS = [0.85, 0.92, 1, 1.1, 1.22, 1.36, 1.5], LS_FS = 'bamboo-planner-fs';
let fsI = 2; try { const v = +localStorage.getItem(LS_FS); if (FS.includes(v)) fsI = FS.indexOf(v); } catch (e) {}
B.acts.plFs = el => { fsI = B.clamp(fsI + +el.dataset.k, 0, FS.length - 1); try { localStorage.setItem(LS_FS, FS[fsI]); } catch (e) {} B.render(true); B.toast(`Текст ${Math.round(FS[fsI] * 100)}%`, 900); };
function navigateView(view){
  S.view = view; saveS();
  const hash = '#/tasks/' + view;
  if (location.hash === hash) B.render(true); else location.hash = hash;
}
B.acts.plAddDay = el => { adding = el.dataset.d; selectPlannerDay(adding); navigateView('week'); };
B.acts.plGoWeek = el => { selectPlannerDay(el.dataset.d); navigateView('week'); };
B.acts.plSelectDay = el => {
  const day = el.dataset.d;
  selectPlannerDay(day); B.render(true);
  B.$(`.pl-day-select[data-d="${day}"]`)?.focus({preventScroll:true});
};
B.acts.plView = el => navigateView(el.dataset.v);
B.acts.poolToggle = () => { poolOpen = !poolOpen; B.render(true); };
B.acts.openWeekPool = () => { poolOpen = true; selectPlannerDay(B.today()); S.cal = 'all'; navigateView('week'); };
B.acts.plToday = () => { selectPlannerDay(B.today()); B.render(true); };
B.acts.plShift = el => {
  const k = +el.dataset.k, day = selectedDay();
  if (S.view === 'month') selectPlannerDay(B.addMonth(day,k));
  else selectPlannerDay(B.add(day,7*k));
  B.render(true);
};

/* ---------- календари (это проекты) ---------- */
B.acts.plCals = () => {
  const roots = B.projects().filter(p => !p.parent);
  const item = (id, name, color, depth) => `<div class="pl-ci ${S.cal === id ? 'on' : ''} d${depth}">
    <button data-act="plCal" data-c="${id}">${id === 'all' ? icon('cal') : `<i class="pdot c-${color || 'ink'}"></i>`}<span>${esc(name)}</span>${S.cal === id ? icon('check') : ''}</button>
    ${id !== 'all' ? `<button class="icon-btn sm" data-act="projEdit" data-id="${id}" title="Настроить">${icon('gear')}</button>` : ''}</div>`;
  B.sheet(`<h2>Календари</h2>
    <div class="pl-cals">${item('all', 'Все календари', '', 0)}${roots.map(r => item(r.id, r.name, r.color, 0) + B.projects().filter(c => c.parent === r.id).map(c => item(c.id, c.name, c.color, 1)).join('')).join('')}</div>
    <button class="btn" data-act="projNew">${icon('plus')} Добавить календарь</button>
    <p class="hint">Календарь — отдельный список дел: Вуз, ШАД, Личное. В «Все календари» видно всё сразу, у задачи цветная точка её календаря. Новая задача попадает в календарь, который сейчас открыт.</p>`);
};
B.acts.plCal = el => { S.cal = el.dataset.c; saveS(); B.closeSheet(); B.render(true); };

/* ---------- перетаскивание ----------
   Задача поднимается карточкой и едет за курсором, а на её месте появляется пустое место нужной высоты:
   соседние задачи плавно расступаются там, куда она ляжет. Подсвечивается день, на карточке написано, куда она попадёт.
   Мышь: потянуть дальше 5 px. Палец: подержать 0,3 с. Esc отменяет, у края экрана страница сама прокручивается. */
let drag = null, justDragged = 0;
const reduceMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
function dragStart(e){
  if (!e.isPrimary || e.button !== 0 || e.target.closest('.pl-chk,.ac-check')) return;
  const el = e.currentTarget, touch = e.pointerType !== 'mouse';
  const from = el.closest('.pl-list').dataset.d;
  const st = {el, from, event:el.dataset.k==='event', repeat:el.dataset.repeatId, phagi:el.dataset.phagiId, id: el.dataset.tid, shn: +el.dataset.shn || 0, kind: el.dataset.kind, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, on: false, touch, timer: null};
  if (touch){ st.timer = setTimeout(() => begin(st, st.x, st.y), 300); el.classList.add('pl-press'); }
  const move = ev => {
    if (ev.pointerId!==e.pointerId) return;
    st.x = ev.clientX; st.y = ev.clientY;
    if (!st.on){
      if (Math.hypot(ev.clientX - st.x0, ev.clientY - st.y0) > (touch ? 10 : 5)){ if (touch){ cleanup(); return; } begin(st, ev.clientX, ev.clientY); }
      else return;
    }
    ev.preventDefault(); over(st, ev.clientX, ev.clientY);
  };
  const up = ev => {
    if (ev.pointerId!==e.pointerId) return;
    if (st.on){
      ev.preventDefault();
      const commit=ev.type==='pointerup';
      if (commit) over(st,ev.clientX,ev.clientY);
      finish(st,commit);
    }
    cleanup();
  };
  const key = ev => { if (ev.key === 'Escape' && st.on){ ev.preventDefault(); ev.stopPropagation(); finish(st, false); cleanup(); } };
  const noScroll = ev => { if (st.on) ev.preventDefault(); };
  function cleanup(){
    clearTimeout(st.timer); cancelAnimationFrame(st.raf || 0);
    removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', up);
    removeEventListener('touchmove', noScroll); removeEventListener('keydown', key, true);
    el.classList.remove('pl-press'); document.body.classList.remove('pl-dragging');
    drag = null;
  }
  addEventListener('pointermove', move, {passive: false}); addEventListener('pointerup', up); addEventListener('pointercancel', up);
  addEventListener('touchmove', noScroll, {passive: false}); addEventListener('keydown', key, true);
}
function begin(st, x, y){
  if (st.on) return;
  st.on = true; drag = st;
  const r = st.el.getBoundingClientRect();
  st.dx = x - r.left; st.dy = y - r.top; st.h = r.height;
  st.home = {list: st.el.parentNode, next: st.el.nextSibling};
  st.ghost = st.el.cloneNode(true); st.ghost.classList.add('pl-ghost'); st.ghost.classList.remove('pl-press'); st.ghost.style.width = r.width + 'px';
  st.tag = document.createElement('span'); st.tag.className = 'pl-gtag'; st.ghost.appendChild(st.tag);
  document.body.appendChild(st.ghost);
  st.ph = document.createElement('div'); st.ph.className = 'pl-ph'; st.ph.style.height = r.height + 'px';
  st.el.before(st.ph); st.el.classList.add('dragging');
  document.body.classList.add('pl-dragging');
  if (navigator.vibrate && st.touch) navigator.vibrate(12);
  over(st, x, y);
  const tick = () => { autoScroll(st); st.raf = requestAnimationFrame(tick); };
  st.raf = requestAnimationFrame(tick);
}
/* у верхнего и нижнего края окна страница прокручивается, тем быстрее, чем ближе курсор к краю */
function autoScroll(st){
  const edge = 70, y = st.y;
  let v = 0;
  if (y < edge) v = -Math.ceil((edge - y) / 4);
  else if (y > innerHeight - edge) v = Math.ceil((y - (innerHeight - edge)) / 4);
  if (v){ scrollBy(0, v); over(st, st.x, st.y); }
}
/* FLIP: запомнить, где стояли строки, переставить место вставки и плавно довести строки до новых мест */
function shiftRows(lists, change){
  const rows = [...new Set(lists)].filter(Boolean).flatMap(l => [...l.children].filter(c => c.matches('.pl-t,.pl-shad,.pl-ph')));
  const was = new Map(rows.map(r => [r, r.getBoundingClientRect().top]));
  change();
  if (reduceMotion()) return;
  rows.forEach(r => {
    if (!r.isConnected) return;
    const d = was.get(r) - r.getBoundingClientRect().top;
    if (Math.abs(d) < 1) return;
    r.style.transition = 'none'; r.style.transform = `translateY(${d}px)`;
    requestAnimationFrame(() => { r.style.transition = 'transform .16s ease'; r.style.transform = ''; });
  });
}
function over(st, x, y){
  st.ghost.style.transform = `translate(${x - st.dx}px, ${y - st.dy}px) rotate(${st.touch ? 0 : 1.2}deg)`;
  st.ghost.style.visibility = 'hidden';
  const hit = document.elementFromPoint(x, y);
  st.ghost.style.visibility = '';
  // попадание в шапку дня или пустое место клетки тоже считается этим днём
  let list = hit && hit.closest('.pl-list');
  if (!list && hit){ const box = hit.closest('.pl-day,.pl-mc,.pl-mw,.pl-some'); if (box) list = box.querySelector('.pl-list'); }
  const ok = list && (st.shn || !list.dataset.shbox) && (!(st.event || st.phagi || st.repeat) || list.dataset.d);
  B.$$('.pl-over').forEach(b => { if (!ok || !b.contains(list)) b.classList.remove('pl-over'); });
  if (!ok){ st.target = null; st.tag.textContent = ''; st.ghost.classList.add('nope'); return; }
  st.ghost.classList.remove('nope');
  const box = list.closest('.pl-day,.pl-mc,.pl-mw,.pl-some') || list;
  box.classList.add('pl-over');
  // место вставки: перед первой задачей, середина которой ниже курсора; вебы ШАДа встают после задач
  const rows = [...list.querySelectorAll(':scope > .pl-t[data-tid]')].filter(r => r !== st.el);
  let before = null;
  const grid = !list.closest('.pl-day,.pl-mc');   // в «Когда-нибудь» задачи стоят в несколько колонок
  if (!st.shn) for (const r of rows){ const b = r.getBoundingClientRect(); if (y < b.top + b.height / 2 && (!grid || Math.abs(x - (b.left + b.width / 2)) < b.width / 2 + 20)){ before = r; break; } }
  const date = list.dataset.d || '';
  st.target = {date, before: before ? before.dataset.tid : null, box: list.dataset.shbox};
  st.tag.textContent = st.target.box ? 'в блок недели' : date ? '→ ' + B.fmtW(date) : '→ Когда-нибудь';
  // переставляем место вставки, только если оно правда сдвинулось
  const anchor = before || (rows.length ? rows[rows.length - 1].nextSibling : list.firstChild);
  if (st.ph.parentNode === list && (st.ph.nextSibling === anchor || st.ph === anchor)) return;
  const from = st.ph.parentNode;
  shiftRows([from, list], () => { list.insertBefore(st.ph, anchor); });
}
/* отпустили: карточка плавно садится на место вставки, затем данные сохраняются и планер перерисовывается */
function finish(st, commit){
  justDragged = Date.now();
  const target = commit ? st.target : null;
  B.$$('.pl-over').forEach(b => b.classList.remove('pl-over'));
  const g = st.ghost, ph = st.ph;
  const done = () => {
    g.remove();
    ph.remove(); st.el.classList.remove('dragging');
    if (!target) return;
    drop(st, target);
  };
  if (reduceMotion() || !ph.isConnected) return done();
  const dest = target ? ph : st.el;
  if (!target) ph.remove(), st.el.classList.remove('dragging');
  const r = dest.getBoundingClientRect();
  g.classList.add('landing');
  g.style.transform = `translate(${r.left}px, ${r.top}px)`;
  setTimeout(done, 150);
}
function drop(st, target){
  if (st.event){
    B.calendarView.movePlannerEvent(st.el.dataset,st.from,target.date);
    return;
  }
  if (st.phagi){
    const x=B.phx.dl[st.phagi];
    if (x && B.phagiPlanDate(x)===st.from && target.date!==st.from)
      B.put('phplan_'+x.id,target.date===x.due ? null : {due:target.date,original:x.due});
    return;
  }
  if (st.repeat){
    const t=B.task(st.repeat);
    if (!t || t.deleted || t.done || !t.rep || st.from<=t.due || t.repSkip?.includes(st.from) || target.date===st.from) return;
    B.historyStep(()=>{
      createNextRepeat(t,{rep:null,repFrom:null,repPristine:false,repSkip:[]},target.date);
      B.saveTask({...t,repSkip:[...(t.repSkip || []),st.from]});
    });
    return;
  }
  if (st.shn){
    if (target.date) moveShad(st.shn, st.kind, target.date);
    else B.shadPark(st.shn, st.kind, target.box);
    B.render(true);
    return;
  }
  const t = B.task(st.id); if (!t) return B.render(true);
  const to = target.date || '', was = t.due || '';
  const ids = (to ? onDate(to) : someday()).map(x => x.id).filter(i => i !== t.id);
  const at = target.before ? ids.indexOf(target.before) : -1;
  ids.splice(at < 0 ? ids.length : at, 0, t.id);
  moveTask(t, to, ids);
  if (was !== to) B.toast(to ? `Перенесено на ${B.fmtW(to)}` : 'Перенесено в «Когда-нибудь»', 1400);
}
/* перенос веба (вместе с ним сдвигается срок ДЗ) или только срока ДЗ */
function moveShad(n, kind, to, slot, shiftHomework=true, toast=true){
  const p = B.shad.plan.find(x => x.n === n); if (!p) return;
  const key = kind === 'web' ? 'w' : 'h', old = p[key];
  if (!old || (!slot && (key==='w'?p.wp:p.hp) && old.date===to)) return;
  const k = B.diff(old.date, to);
  const endDate = old.endDate ? B.add(old.endDate,k) : '';
  const patch = {[key]:{date:to,...(endDate?{endDate}:{}),...slot}};
  // При переносе веба на другой день сохраняем расстояние до уже назначенного ДЗ.
  if (shiftHomework && k && key==='w' && p.wp && p.hp){
    patch.h={date:B.add(p.h.date,k)};
    if (p.h.endDate) patch.h.endDate=B.add(p.h.endDate,k);
  }
  B.setShadOver(n,patch);
  if (!toast) return;
  if (slot?.from) B.toast(`${esc(p.code || 'ШАД')} · ${B.fmtW(to)}, ${slot.from}–${slot.to}`);
  else B.toast(`${esc(p.code || 'ШАД')} · ${B.fmtW(to)}`);
}
B.calendarMoveShad = (n,kind,start,end,{toast=true}={}) => {
  const date=start.slice(0,10), from=start.slice(11);
  moveShad(n,kind,date,{from,to:from?end.slice(11):'',endDate:from&&end.slice(0,10)!==date?end.slice(0,10):''},false,toast);
};
/* перенос с записью в историю: дело, переехавшее на более поздний день, считается переносом (без штрафа) */
function moveTask(t, to, order, slot){
  const patch = {due: to,...slot};
  if (!t.done && (t.due || '') !== to && t.due && (!to || to > t.due)) patch.postpones = (t.postpones || []).concat({from: t.due, to, why: '', at: Date.now()});
  if (t.remind && t.remind.at && t.due && to && t.due !== to){ const d = new Date(t.remind.at); if (!Number.isNaN(d.getTime())){ d.setDate(d.getDate() + B.diff(t.due, to)); patch.remind = {at: localISO(d)}; } }
  if (!to) patch.time = '';
  B.updTask(t.id, patch, true);
  if (order) order.forEach((id, i) => { const x = B.task(id); if (x && x.ord !== i * 10) B.saveTask(Object.assign({}, x, {ord: i * 10}), true); });
  else B.updTask(t.id, {ord: (to ? onDate(to) : someday()).reduce((m, x) => Math.max(m, x.ord ?? 0), 0) + 10}, true);
  B.changed();
}
B.calendarMoveTask = (id,start,end) => {
  const t=B.task(id); if(!t)return;
  const date=start.slice(0,10), time=start.slice(11);
  const slot={time,est:time?B.calData.span(start,end):t.est||0};
  if(t.due===date) B.updTask(id,slot);
  else moveTask(t,date,null,slot);
};
B.rescheduleTask = (id,date) => {const t=B.task(id);if(t && !t.deleted)moveTask(t,date);};
document.addEventListener('click', e => { if (Date.now() - justDragged < 350 && e.target.closest('.planner')){ e.stopPropagation(); e.preventDefault(); } }, true);

/* ---------- карточка задачи ---------- */
let pop = '', wide = false;
B.openTask = (id, keep) => {
  const t = B.task(id); if (!t) return;
  if (!keep){ pop = ''; }
  const files = B.list('f_').filter(f => f.task === t.id).sort((a, b) => (a.at || 0) - (b.at || 0));
  const subs = t.subs || [], showSubs = subs.length || pop === 'subs';
  const aid=esc(t.id), data=`data-id="${aid}"`, pp=t.postpones || [];
  const form=B.entryEditor({
    id:'taskEditor', live:true, classes:'tw'+(t.done?' is-done':''), attrs:`data-tid="${aid}" ${B.taskColorStyle(t)}`,
    heading:t.remind?.at?'Напоминание':'Задача', title:t.title, project:t.proj, notes:t.notes,
    titleAttrs:`class="tw-title" data-in="edTitle" ${data}`, noteAttrs:`data-in="edField" data-k="notes" ${data}`,
    projectAttrs:`data-in="edField" data-k="proj" ${data}`,
    complete:`<button type="button" class="tw-done ${t.done?'on':''}" data-act="edDone" ${data} aria-label="${t.done?'Вернуть в работу':'Отметить готовой'}" title="${t.done?'Вернуть':'Готово'}">${icon('check')}</button>`,
    schedule:`<label class="field">Дата<input name="due" type="date" value="${esc(t.due || '')}" data-in="twDue" ${data}></label>
      <label class="field">Время<input name="time" type="time" value="${esc(t.time || '')}" data-in="twTime" ${data} ${!t.due?'disabled':''}></label>`,
    body:`<div class="tw-chips">
      ${t.rep?`<button type="button" class="tw-chip" data-act="twPop" data-p="rep" ${data}>${icon('repeat')}${esc(B.repLabel(t.rep))}</button>`:''}
      ${t.remind?.at?`<button type="button" class="tw-chip" data-act="twPop" data-p="bell" ${data}>${icon('bell')}${esc(fmtRemind(t.remind.at))}</button>`:''}
      ${t.pri && t.pri<4?`<span class="tw-chip">${icon('flag')}${esc(B.PRI[t.pri])}</span>`:''}
    </div>${showSubs ? `<div class="tw-subs">
      ${subs.map(s => `<div class="sub ${s.done ? 'is-done' : ''}"><button class="chk sm" data-act="subToggle" data-id="${t.id}" data-sid="${s.id}">${icon('check')}</button>
        <input value="${esc(s.t)}" data-in="subText" data-id="${t.id}" data-sid="${s.id}"><button class="icon-btn sm" data-act="subDel" data-id="${t.id}" data-sid="${s.id}" title="Удалить">${icon('x')}</button></div>`).join('')}
      <div class="sub add">${icon('plus')}<input id="subNew" placeholder="Подзадача" data-enter="subAdd" data-id="${t.id}" ${pop === 'subs' ? 'autofocus' : ''}></div>
    </div>` : ''}
    ${files.length ? `<div class="tw-files">${files.map(fileChip).join('')}</div>` : ''}
    ${pop ? `<div class="tw-pop">${popHTML(t)}</div>` : ''}
    <div class="tw-bar">
      <button class="${pop === 'subs' ? 'on' : ''}" data-act="twPop" data-p="subs" data-id="${t.id}" title="Добавить подзадачу">${icon('list')}</button>
      <button class="${pop === 'rep' || t.rep ? 'on' : ''}" data-act="twPop" data-p="rep" data-id="${t.id}" title="Повтор">${icon('repeat')}</button>
      <button class="${pop === 'color' ? 'on' : ''} ${t.color ? 'has' : ''}" data-act="twPop" data-p="color" data-id="${t.id}" title="Цвет">${icon('drop')}</button>
      <button class="${pop === 'bell' || (t.remind && t.remind.at) ? 'on' : ''}" data-act="twPop" data-p="bell" data-id="${t.id}" title="Напоминание">${icon('bell')}</button>
      <button class="${pop === 'more' ? 'on' : ''}" data-act="twPop" data-p="more" data-id="${t.id}" title="Ещё">${icon('dots')}</button>
    </div>
`,
    expanded:wide,
    details:`<div class="tw-ext"><label>Длительность, мин<input type="number" min="0" max="10080" name="estimate" value="${+(t.est || 0)}" data-in="edField" data-k="est" ${data}></label>
      <div class="ed-pri">Важность<div class="pri-seg">${[1, 2, 3, 4].map(p => `<button class="p${p} ${+(t.pri || 4) === p ? 'on' : ''}" data-act="twPri" data-id="${t.id}" data-p="${p}">${icon('flag')}<span>${B.PRI[p]}</span></button>`).join('')}</div></div>
      <label class="switch"><input type="checkbox" ${t.big ? 'checked' : ''} data-in="edBig" data-id="${t.id}"><span></span>Большое дело: разбить на шаги и делать по одному</label>
      <label class="switch"><input type="checkbox" ${t.dl ? 'checked' : ''} data-in="edDl" data-id="${t.id}"><span></span>Дедлайн: обратный отсчёт на главном экране</label>
      ${pp.length ? `<div class="sub-h">Переносы: ${pp.length}</div><ul class="pp-list">${pp.slice(-6).map(p => `<li><span class="mono">${p.from ? B.fmtS(p.from) : '—'} → ${p.to ? B.fmtS(p.to) : 'когда-нибудь'}</span> ${esc(p.why || '')}</li>`).join('')}</ul>` : ''}
</div>`
  });
  form.querySelector('.entry-extra').addEventListener('toggle', ev=>{ if(form.isConnected)wide=ev.currentTarget.open; });
  form.addEventListener('input',ev=>{
    if(ev.target.matches('[data-in=edTitle],[data-in=edField][data-k=notes],[data-in=subText]'))
      form.querySelector('.entry-save-status').textContent='Изменения сохранены';
  });
  form.addEventListener('submit', ev=>{ ev.preventDefault(); B.closeSheet(); B.changed(); });
  const ta = B.$('.tw-title'); if (ta){ ta.style.height = 'auto'; ta.style.height = ta.scrollHeight + 'px'; }
  if (pop === 'subs'){ const i = B.$('#subNew'); if (i) setTimeout(() => i.focus(), 40); }
};
B.newTaskReminder=(start,end)=>{
  const day=B.calData.dateOf(start), time=start.slice(11), at=day+'T'+(time || '09:00');
  const form=B.entryEditor({
    id:'taskEditor', heading:'Напоминание', titleAttrs:'maxlength="240" autofocus',
    placeholder:'О чём напомнить?', project:'inbox',
    schedule:`<label class="field">Дата<input type="date" name="due" value="${esc(day)}" required></label>
      <label class="field">Время<input type="time" name="time" value="${esc(time)}"></label>
      <label class="field">Напомнить<input type="datetime-local" name="remindAt" value="${esc(at)}" required></label>`
  });
  const f=form.elements;
  let suggestedAt=at;
  form.addEventListener('change',ev=>{
    if(ev.target!==f.due && ev.target!==f.time)return;
    const next=f.due.value+'T'+(f.time.value || '09:00');
    if(f.remindAt.value===suggestedAt && B.calData.valid(next))f.remindAt.value=next;
    suggestedAt=next;
  });
  form.addEventListener('submit',ev=>{
    ev.preventDefault();
    const title=f.title.value.trim();
    if(!title){f.title.focus();return;}
    if(!B.calData.validDate(f.due.value) || !B.calData.valid(f.remindAt.value))return;
    const task=B.newTask({title,proj:f.project.value,due:f.due.value,time:f.time.value,
      est:f.time.value && time?B.calData.span(start,end):0,notes:f.notes.value.trim(),remind:{at:f.remindAt.value}});
    B.historyStep(()=>B.saveTask(task));
    B.eventAlerts.enable();
    B.closeSheet(); B.toast('Напоминание сохранено');
  });
};
const fmtRemind = at => { const d = new Date(at), day = B.ymd(d); return `${day === B.today() ? 'сегодня' : day === B.add(B.today(), 1) ? 'завтра' : dLabel(day)} в ${B.pad(d.getHours())}:${B.pad(d.getMinutes())}`; };
function popHTML(t){
  if (pop === 'rep') return `<div class="tw-opts">${[['', 'Не повторять']].concat(REPS).map(([f, l]) => `<button class="${(t.rep ? t.rep.f : '') === f ? 'on' : ''}" data-act="twRep" data-id="${t.id}" data-f="${f}">${l}</button>`).join('')}
    <label class="tw-n">Каждые <input type="number" min="1" max="365" value="${t.rep && t.rep.f === 'n' ? t.rep.n : 3}" id="twN"> дн. <button class="btn sm" data-act="twRepN" data-id="${t.id}">ОК</button></label></div>
    ${!t.due ? '<p class="hint">Повтор начнётся, когда у задачи появится дата.</p>' : '<p class="hint">Когда отметишь задачу, следующая появится сама. Будущие повторы видны бледными.</p>'}`;
  if (pop === 'color') return `<div class="tw-colors"><button class="sw none ${!t.color ? 'on' : ''}" data-act="twColor" data-id="${t.id}" data-c="" title="Без цвета">${icon('x')}</button>${B.TCOLORS.map(([k, h, n]) => `<button class="sw ${t.color === k ? 'on' : ''}" style="background:${h}" data-act="twColor" data-id="${t.id}" data-c="${k}" title="${n}"></button>`).join('')}
    <label class="sw custom ${t.color && t.color[0] === '#' ? 'on' : ''}" title="Свой цвет" style="${t.color && t.color[0] === '#' ? 'background:' + t.color : ''}">${icon('plus')}<input type="color" value="${t.color && t.color[0] === '#' ? t.color : '#7FB3FF'}" data-in="twColorC" data-id="${t.id}"></label></div>`;
  if (pop === 'bell'){
    const def = t.remind && t.remind.at ? t.remind.at : `${t.due || B.today()}T${t.time || '09:00'}`;
    const perm = 'Notification' in window ? Notification.permission : 'none';
    return `<div class="tw-bell"><input type="datetime-local" id="twAt" value="${def}">
      <button class="btn sm primary" data-act="twBell" data-id="${t.id}">Напомнить</button>${t.remind && t.remind.at ? `<button class="btn sm ghost" data-act="twBellOff" data-id="${t.id}">Убрать</button>` : ''}</div>
      <div class="chips sm">${t.time && t.due ? `<button class="chip" data-act="twBellQ" data-id="${t.id}" data-v="0">в ${t.time}</button><button class="chip" data-act="twBellQ" data-id="${t.id}" data-v="15">за 15 минут</button><button class="chip" data-act="twBellQ" data-id="${t.id}" data-v="60">за час</button>` : ''}<button class="chip" data-act="twBellQ" data-id="${t.id}" data-v="h1">через час</button><button class="chip" data-act="twBellQ" data-id="${t.id}" data-v="m9">завтра в 9:00</button></div>
      <p class="hint">${perm === 'denied' ? 'Уведомления запрещены в браузере, напоминание придёт только всплывашкой внутри приложения.' : 'Придёт уведомлением, пока приложение открыто или висит во вкладке, и всплывашкой при следующем открытии, если в тот момент оно было закрыто.'}</p>`;
  }
  if (pop === 'cal') return `<div class="tw-opts">${B.projects().map(p => `<button class="${p.id === (t.proj || 'inbox') ? 'on' : ''}" data-act="twProj" data-id="${t.id}" data-p="${p.id}"><i class="pdot c-${p.color || 'ink'}"></i>${esc(B.projName(p.id))}</button>`).join('')}</div>`;
  if (pop === 'more') return `<div class="tw-menu">
      <button data-act="twMove" data-id="${t.id}" data-to="tomorrow">${icon('arrow')}На завтра</button>
      <button data-act="twMove" data-id="${t.id}" data-to="week">${icon('arrow2')}На следующую неделю</button>
      <button data-act="twMove" data-id="${t.id}" data-to="some">${icon('down')}На когда-нибудь</button>
      <hr>
      <label>${icon('clip')}Прикрепить файл или фото<input type="file" multiple data-in="twFile" data-id="${t.id}"></label>
      <button data-act="twLink" data-id="${t.id}">${icon('link')}Прикрепить ссылку</button>
      <hr>
      <button data-act="twShare" data-id="${t.id}">${icon('share')}Поделиться задачей</button>
      <button data-act="twDup" data-id="${t.id}">${icon('copy')}Дублировать</button>
      <button class="danger" data-act="taskDel" data-id="${t.id}">${icon('trash')}Удалить</button>
    </div>`;
  return '';
}
function fileChip(f){
  const x = `<button class="icon-btn sm" data-act="twFileDel" data-f="${esc(f.id)}" title="Убрать">${icon('x')}</button>`;
  if (f.url && /^https?:\/\//i.test(f.url)) return `<div class="tw-file">${icon('link')}<a href="${esc(f.url)}" target="_blank" rel="noopener">${esc(f.name || f.url)}</a>${x}</div>`;
  const safeData = typeof f.data === 'string' && /^data:/i.test(f.data) && !/^data:text\/html/i.test(f.data);
  if (!safeData) return `<div class="tw-file">${icon('clip')}<span class="muted">${esc(f.name || 'Файл')}</span>${x}</div>`;
  const dataUrl = esc(f.data);
  if ((f.type || '').startsWith('image/')) return `<div class="tw-file img"><a href="${dataUrl}" download="${esc(f.name)}" title="${esc(f.name)}"><img src="${dataUrl}" alt="${esc(f.name)}"></a>${x}</div>`;
  return `<div class="tw-file">${icon('clip')}<a href="${dataUrl}" download="${esc(f.name)}">${esc(f.name)}</a><span class="muted">${Math.round((f.size || 0) / 1024)} КБ</span>${x}</div>`;
}
/* для keys.js: открыть или закрыть панель карточки (cal, color) и id открытой карточки */
B.twToggle = p => { const tw = B.$('.sheet .tw[data-tid]'); if (!tw) return false; pop = pop === p ? '' : p; B.openTask(tw.dataset.tid, true); return true; };
B.twPopNow = () => pop;
B.acts.twPop = el => { pop = pop === el.dataset.p ? '' : el.dataset.p; B.openTask(el.dataset.id, true); };
B.acts.twPri = el => { B.updTask(el.dataset.id, {pri: +el.dataset.p}, true); B.openTask(el.dataset.id, true); };
B.acts.twProj = el => { B.updTask(el.dataset.id, {proj: el.dataset.p}, true); pop = ''; B.openTask(el.dataset.id, true); };
B.inputs.twDue = (el, e) => {
  if (e.type !== 'change') return;
  const t = B.task(el.dataset.id); moveTask(t, el.value || ''); B.openTask(t.id, true);
};
B.inputs.twTime = (el, e) => { if (e.type !== 'change') return; B.updTask(el.dataset.id, {time: el.value}, true); B.openTask(el.dataset.id, true); };
B.acts.twRep = el => {
  const t = B.task(el.dataset.id), f = el.dataset.f;
  B.updTask(t.id, {rep: f ? {f} : null, due: f && !t.due ? B.today() : t.due}, true);
  pop = ''; B.openTask(t.id, true);
};
B.acts.twRepN = el => { const n = Math.max(1, Math.min(365, +B.$('#twN').value || 1)); const t = B.task(el.dataset.id); B.updTask(t.id, {rep: {f: 'n', n}, due: t.due || B.today()}, true); pop = ''; B.openTask(t.id, true); };
B.acts.twColor = el => { B.updTask(el.dataset.id, {color: el.dataset.c || ''}, true); B.openTask(el.dataset.id, true); };
B.inputs.twColorC = (el, e) => { if (e.type !== 'change') return; B.updTask(el.dataset.id, {color: el.value}, true); B.openTask(el.dataset.id, true); };
function setRemind(id, at){
  B.updTask(id, {remind: at ? {at} : null}, true);
  if (at && B.androidReminders) B.androidReminders.enable();
  else if (at && 'Notification' in window && Notification.permission === 'default') Notification.requestPermission().catch(() => {});
  pop = ''; B.openTask(id, true);
  if (at) B.toast(`${icon('bell')} Напомню ${fmtRemind(at)}`);
}
B.acts.twBell = el => { const v = B.$('#twAt').value; if (v) setRemind(el.dataset.id, v); };
B.acts.twBellOff = el => setRemind(el.dataset.id, null);
B.acts.twBellQ = el => {
  const t = B.task(el.dataset.id), v = el.dataset.v; let d;
  if (v === 'h1'){ d = new Date(Date.now() + 3600e3); }
  else if (v === 'm9'){ d = B.parse(B.add(B.today(), 1)); d.setHours(9, 0, 0, 0); }
  else { const [h, m] = t.time.split(':').map(Number); d = B.parse(t.due); d.setHours(h, m - +v, 0, 0); }
  setRemind(t.id, localISO(d));
};
B.acts.twMove = el => {
  const t = B.task(el.dataset.id), to = el.dataset.to, base = t.due && t.due > B.today() ? t.due : B.today();
  const d = to === 'tomorrow' ? B.add(base, 1) : to === 'week' ? B.add(B.weekStart(base), 7) : '';
  moveTask(t, d); B.closeSheet();
  B.toast(d ? `Перенесено на ${B.fmtW(d)}` : 'Перенесено в «Когда-нибудь»');
};
B.acts.twDup = el => {
  const t = B.task(el.dataset.id);
  const n = Object.assign({}, t, {id: B.uid(), done: false, doneAt: null, status: 'todo', created: Date.now(), postpones: [], repNext: undefined, ord: (t.ord ?? 0) + 5,
    subs: (t.subs || []).map(s => ({id: B.uid(), t: s.t, done: false}))});
  delete n.repNext;
  B.saveTask(n); B.closeSheet(); B.toast('Копия создана');
};
B.acts.twShare = async el => {
  const t = B.task(el.dataset.id);
  const text = [t.title, t.due ? `Когда: ${B.fmtW(t.due)}${t.time ? ' ' + t.time : ''}` : '', (t.notes || '').trim(), ...(t.subs || []).map(s => `${s.done ? '☑' : '☐'} ${s.t}`)].filter(Boolean).join('\n');
  try { if (navigator.share){ await navigator.share({title: t.title, text}); return; } } catch (e) { if (e && e.name === 'AbortError') return; }
  try { await navigator.clipboard.writeText(text); B.toast('Текст задачи скопирован'); } catch (e) { B.toast('Не получилось поделиться'); }
};
/* вложения: фото сжимаются до 1280 px, остальные файлы до 700 КБ. Лежат отдельными записями f_<id>. */
const LIMIT = 4.3e6;
async function readFile(file){
  if (file.type.startsWith('image/') && file.type !== 'image/gif'){
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = url; });
      const k = Math.min(1, 1280 / Math.max(img.width, img.height)), c = document.createElement('canvas');
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      const data = c.toDataURL('image/jpeg', 0.75);
      return {type: 'image/jpeg', data, size: Math.round(data.length * 0.75)};
    } finally { URL.revokeObjectURL(url); }
  }
  if (file.size > 700 * 1024) throw new Error('big');
  const data = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(file); });
  return {type: file.type || 'application/octet-stream', data, size: file.size};
}
B.readPlannerFile = readFile;
B.inputs.twFile = async (el, e) => {
  if (e.type !== 'change') return;
  const id = el.dataset.id;
  for (const f of [...el.files]){
    try {
      const r = await readFile(f);
      if (!B.cloud && B.lsSize() + r.data.length > LIMIT){ B.toast('Места в браузере почти не осталось. Без входа в облако вложения хранятся только здесь, прикрепи лучше ссылку.', 6000); break; }
      const fid = B.uid();
      B.put('f_' + fid, {id: fid, task: id, name: f.name, type: r.type, size: r.size, data: r.data, at: Date.now()}, true);
    } catch (err) { B.toast(err.message === 'big' ? `«${esc(f.name)}» больше 700 КБ. Такие файлы лучше прикрепить ссылкой на Диск.` : 'Файл не прочитался'); }
  }
  pop = ''; B.openTask(id, true);
};
B.acts.twLink = async el => {
  const id = el.dataset.id;
  const url = await B.dialog(`<h3>Ссылка</h3><input id="twUrl" type="url" placeholder="https://" autofocus><input id="twUrlN" placeholder="Название, если нужно">
    <div class="row end"><button class="btn ghost" data-act="dlgNo">Отмена</button><button class="btn primary" data-act="twUrlOk">Прикрепить</button></div>`);
  if (!url) { B.openTask(id, true); return; }
  const fid = B.uid(); B.put('f_' + fid, {id: fid, task: id, name: url.n, url: url.u, at: Date.now()}, true);
  pop = ''; B.openTask(id, true);
};
B.acts.twUrlOk = () => { let u = (B.$('#twUrl').value || '').trim(); if (!u) return; if (!/^https?:\/\//i.test(u)) u = 'https://' + u; B.closeDialog({u, n: (B.$('#twUrlN').value || '').trim()}); };
B.acts.twFileDel = el => { const f = B.get('f_' + el.dataset.f); if (!f) return; B.put('f_' + f.id, null, true); B.openTask(f.task, true); };
/* удаление задачи убирает и её вложения */
const baseDel = B.acts.taskDel;
B.acts.taskDel = async el => {
  const id = el.dataset.id; await baseDel(el);
  const t = B.task(id); if (!t || t.deleted) B.list('f_').filter(f => f.task === id).forEach(f => B.put('f_' + f.id, null, true));
  B.changed();
};
/* Клавиатурный выбор следует видимым строкам недели и месяца. Идентификатор включает
   дату повтора, чтобы после перерисовки не выбрать другое вхождение серии. */
let selectedKey = '';
const plannerRows = () => B.$$('.planner [data-plan-key]').filter(row => row.getClientRects().length);
function restoreSelection(){
  if (!selectedKey || document.activeElement !== document.body) return;
  const row = plannerRows().find(row => row.dataset.planKey === selectedKey);
  if (row) row.focus({preventScroll:true});
  else selectedKey = '';
}
document.addEventListener('focusin', e => { selectedKey = e.target.matches('.planner [data-plan-key]') ? e.target.dataset.planKey : ''; });
document.addEventListener('pointerdown', () => { selectedKey = ''; }, true);
document.addEventListener('pointermove', e => {
  if (selectedKey && e.target.closest('[data-plan-key]')?.dataset.planKey !== selectedKey) selectedKey = '';
}, {passive:true});
B.pl = {
  view: () => S.view,
  move: moveTask,
  targetRow: () => B.keyTarget(B.$('.planner'), '[data-plan-key]'),
  clearSel(){
    const row = document.activeElement;
    if (!row?.matches('.planner [data-plan-key]')) return false;
    selectedKey = '';
    row.blur();
    return true;
  },
  step(k){
    const rows = plannerRows();
    if (!rows.length) return;
    const index = rows.indexOf(B.pl.targetRow());
    const today = rows.find(row => row.closest('.pl-list')?.dataset.d === B.today());
    const next = index < 0 ? today || rows[0] : rows[B.clamp(index + k, 0, rows.length - 1)];
    next.focus({preventScroll:true});
    next.scrollIntoView({block:'nearest'});
  },
  /* ⌥↑ ⌥↓: поднять или опустить задачу внутри её дня */
  reorder(t, k){
    const due = t.due || '', tasks = due ? onDate(due) : someday();
    const slot = tasks.filter(other => (other.time || '') === (t.time || ''));
    const index = slot.findIndex(other => other.id === t.id);
    const neighbor = slot[index + k];
    if (index < 0 || !neighbor) return false;
    const ids = tasks.map(other => other.id), i = ids.indexOf(t.id), j = ids.indexOf(neighbor.id);
    [ids[i], ids[j]] = [ids[j], ids[i]];
    B.historyStep(() => moveTask(t, due, ids));
    return true;
  }
};
/* закрытие карточки: пустую задачу без названия не держим */
B.acts.edDone = el => { const t = B.task(el.dataset.id); if (!t) return; const before = B.calc().total; B.setDone(t, !t.done); const gain = B.calc().total - before; if (!t.done && gain > 0) B.toast(`<b class="pos">Готово</b> · <b class="pos">+${gain} XP</b>`); B.openTask(t.id, true); };

/* ---------- напоминания ---------- */
function checkReminders(){
  if (B.androidReminders) return;
  const now = localISO(new Date());
  B.tasks().forEach(t => {
    if (!t.remind || !t.remind.at || t.remind.fired || t.done || t.remind.at > now) return;
    B.updTask(t.id, {remind: Object.assign({}, t.remind, {fired: Date.now()})}, true);
    const late = (Date.now() - new Date(t.remind.at).getTime()) > 10 * 60e3;
    B.toast(`${icon('bell')} <b>${esc(t.title)}</b>${late ? ' · пропущенное напоминание' : ''}`, 8000);
    if (!late && 'Notification' in window && Notification.permission === 'granted'){
      try {
        const opts = {body: t.time ? `${t.time} · ${t.notes ? t.notes.slice(0, 80) : 'пора'}` : (t.notes || '').slice(0, 80) || 'Напоминание', icon: 'icons/icon-192.png', tag: 't' + t.id};
        if (navigator.serviceWorker && navigator.serviceWorker.controller) navigator.serviceWorker.ready.then(r => r.showNotification(t.title, opts)).catch(() => new Notification(t.title, opts));
        else new Notification(t.title, opts);
      } catch (e) {}
    }
  });
}
setTimeout(checkReminders, 3000);
setInterval(checkReminders, 20000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) checkReminders(); });

/* ---------- проекты-календари: форма ---------- */
function projForm(p){
  const roots = B.projects().filter(q => !q.parent && q.id !== (p && p.id) && q.id !== 'inbox');
  return `<h2>${p ? 'Календарь' : 'Новый календарь'}</h2>
    <label class="field">Название<input id="pName" value="${esc(p ? p.name : '')}" placeholder="Например, Органическая химия" autofocus></label>
    ${p && p.id === 'inbox' ? '' : `<label class="field">Внутри<select id="pParent"><option value="">Отдельный календарь</option>${roots.map(r => `<option value="${r.id}" ${p && p.parent === r.id ? 'selected' : ''}>${esc(r.name)} (как предмет)</option>`).join('')}</select></label>`}
    <div class="field">Цвет<div class="colors">${B.COLORS.map(c => `<label class="cpick c-${c}"><input type="radio" name="pColor" value="${c}" ${(p ? p.color : 'green') === c ? 'checked' : ''}><i></i><span>${B.COLOR_NAMES[c]}</span></label>`).join('')}</div></div>
    <div class="row between">${p && p.id !== 'inbox' ? `<button class="btn ghost danger" data-act="projDel" data-id="${p.id}">${icon('trash')} В архив</button>` : '<span></span>'}
    <button class="btn primary" data-act="projSave" data-id="${p ? p.id : ''}">Сохранить</button></div>`;
}
B.COLOR_NAMES = {ink: 'графит', blue: 'синий', teal: 'бирюза', green: 'зелёный', amber: 'янтарь', red: 'красный', violet: 'фиолет', pink: 'розовый',
  sky: 'голубой', indigo: 'индиго', plum: 'сливовый', coral: 'коралловый', orange: 'оранжевый', lemon: 'лимонный', lime: 'салатовый', brown: 'каштановый'};
B.COLORS = Object.keys(B.COLOR_NAMES);
B.acts.projNew = () => B.sheet(projForm(null));
B.acts.projEdit = el => B.sheet(projForm(B.proj(el.dataset.id)));
B.acts.projSave = el => {
  const name = B.$('#pName').value.trim(); if (!name) return;
  const parent = B.$('#pParent') ? B.$('#pParent').value : '';
  const color = (B.$('input[name=pColor]:checked') || {}).value || 'green';
  const id = el.dataset.id || B.uid();
  const old = B.proj(id) || {id, order: B.projects().length + 1};
  B.put('p_' + id, Object.assign({}, old, {name, parent: parent || undefined, color}));
  B.closeSheet(); S.cal = id; saveS(); if (!location.hash.startsWith('#/calendar')) location.hash = '#/tasks';
  B.render(true);
};
B.acts.projDel = async el => {
  const p = B.proj(el.dataset.id), n = B.tasks().filter(t => t.proj === p.id && !t.done).length;
  if (!(await B.confirm(`Убрать «${esc(p.name)}» в архив?${n ? ` Открытые задачи (${n}) переедут во «Входящие».` : ''}`, 'В архив', true))) return;
  B.tasks().filter(t => t.proj === p.id).forEach(t => B.saveTask(Object.assign({}, t, {proj: 'inbox'}), true));
  B.projects().filter(q => q.parent === p.id).forEach(q => B.put('p_' + q.id, Object.assign({}, q, {parent: undefined}), true));
  B.put('p_' + p.id, Object.assign({}, p, {arch: true}));
  B.closeSheet(); S.cal = 'all'; saveS(); B.render(true);
};
})();
/* перестроить неделю, если окно пересекло ширину телефона */
(function(){ let narrow = innerWidth < 760; addEventListener('resize', () => { const n = innerWidth < 760; if (n !== narrow){ narrow = n; if (location.hash.startsWith('#/tasks')) B.render(); } }); })();
