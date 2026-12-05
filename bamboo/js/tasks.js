/* Общие действия с задачами и календарями, а также учебные планы. */
(function(){
const {esc, icon} = B;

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

B.compareTasks = (a, b) => (a.ord ?? 1e9) - (b.ord ?? 1e9) || (a.created || 0) - (b.created || 0);
B.tasksOnDay = date => B.tasks().filter(t => t.due === date).sort(B.compareTasks);
const MS = ['янв.', 'февр.', 'марта', 'апр.', 'мая', 'июня', 'июля', 'авг.', 'сент.', 'окт.', 'нояб.', 'дек.'];
const dLabel = s => { const d = B.parse(s); return `${d.getDate()} ${MS[d.getMonth()]}`; };

// Keep the calendar's existing side menu preference when upgrading.
const LS_FULL = 'bamboo-planner-full';
try { B.plWide = localStorage.getItem(LS_FULL) === '1'; } catch (e) { B.plWide = false; }
B.acts.plFull = () => { B.plWide = !B.plWide; try { localStorage.setItem(LS_FULL, B.plWide ? '1' : '0'); } catch (e) {} B.render(true); };

B.views.study = {
  title: 'Учебные планы',
  render(arg){
    const alberts = arg === 'alberts';
    return `<div class="page planner ${alberts ? 'is-alberts' : 'is-shad'}">
      <header class="pl-h"><h1>${alberts ? 'Трек Альбертса' : 'План ШАДа'}</h1>
        <nav class="row wrap" aria-label="Учебные планы">
          <a class="btn ${alberts ? '' : 'primary'}" href="#/study/shad" ${alberts ? '' : 'aria-current="page"'}>ШАД</a>
          <a class="btn ${alberts ? 'primary' : ''}" href="#/study/alberts" ${alberts ? 'aria-current="page"' : ''}>Альбертс</a>
          ${alberts ? '' : '<button type="button" class="btn" data-act="openWeekPool">Расставить по дням</button>'}
        </nav>
      </header>
      ${alberts ? B.alberts.view() : B.shadPlanView()}
    </div>`;
  }
};

B.acts.openWeekPool = () => {
  const day = B.today(), start = B.weekStart(day);
  const items = B.shadWeek(start), left = B.shadHoursLeft(B.shadWeekAll(start));
  B.calendarView?.selectDate(day);
  B.sheet(`<h2>ШАД на неделю</h2>
    <p class="muted">${B.fmt(start)} — ${B.fmt(B.add(start, 6))}${left ? ` · около ${new Intl.NumberFormat('ru-RU', {maximumFractionDigits:1}).format(left)} ч осталось` : ''}</p>
    ${items.length ? `<div class="pick-list">${items.map(({p, kind, old}) => `<button type="button" class="pick" data-act="acShadPick" data-id="${p.n}" data-part="${kind}">
      <span class="grow">${esc(p.t)}</span><small>${kind === 'web' ? 'Вебинар' : 'ДЗ'}${old ? ' · прошлая неделя' : ''}</small>
    </button>`).join('')}</div>` : '<p class="muted">Нет записей без даты на эту неделю.</p>'}
    <a class="btn" href="#/study/shad">Открыть план ШАДа</a>`);
};

B.calendarMoveShad = (n, kind, start, end, {toast = true} = {}) => {
  const p = B.shad.plan.find(x => x.n === n), key = kind === 'web' ? 'w' : 'h';
  if (!p?.[key]) return;
  const date = start.slice(0, 10), from = start.slice(11);
  const slot = {date, from, to:from ? end.slice(11) : '', endDate:from && end.slice(0, 10) !== date ? end.slice(0, 10) : ''};
  B.setShadOver(n, {[key]:slot});
  if (toast) B.toast(`${esc(p.code || 'ШАД')} · ${B.fmtW(date)}${from ? `, ${from}–${slot.to}` : ''}`);
};
/* перенос с записью в историю: дело, переехавшее на более поздний день, считается переносом (без штрафа) */
function moveTask(t, to, slot){
  const patch = {due: to,...slot};
  if (!t.done && (t.due || '') !== to && t.due && (!to || to > t.due)) patch.postpones = (t.postpones || []).concat({from: t.due, to, why: '', at: Date.now()});
  if (t.remind && t.remind.at && t.due && to && t.due !== to){ const d = new Date(t.remind.at); if (!Number.isNaN(d.getTime())){ d.setDate(d.getDate() + B.diff(t.due, to)); patch.remind = {at: localISO(d)}; } }
  if (!to) patch.time = '';
  const sameDate = to ? B.tasksOnDay(to) : B.tasks().filter(x => !x.due);
  patch.ord = sameDate.reduce((max, task) => Math.max(max, task.ord ?? 0), 0) + 10;
  B.updTask(t.id, patch);
}
B.calendarMoveTask = (id,start,end) => {
  const t=B.task(id); if(!t)return;
  const date=start.slice(0,10), time=start.slice(11);
  const slot={time,est:time?B.calData.span(start,end):t.est||0};
  if(t.due===date) B.updTask(id,slot);
  else moveTask(t,date,slot);
};
B.rescheduleTask = (id,date) => {const t=B.task(id);if(t && !t.deleted)moveTask(t,date);};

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
  B.closeSheet();
  B.render(true);
};
B.acts.projDel = async el => {
  const p = B.proj(el.dataset.id), n = B.tasks().filter(t => t.proj === p.id && !t.done).length;
  if (!(await B.confirm(`Убрать «${esc(p.name)}» в архив?${n ? ` Открытые задачи (${n}) переедут во «Входящие».` : ''}`, 'В архив', true))) return;
  B.tasks().filter(t => t.proj === p.id).forEach(t => B.saveTask(Object.assign({}, t, {proj: 'inbox'}), true));
  B.projects().filter(q => q.parent === p.id).forEach(q => B.put('p_' + q.id, Object.assign({}, q, {parent: undefined}), true));
  B.put('p_' + p.id, Object.assign({}, p, {arch: true}));
  B.closeSheet(); B.render(true);
};
})();
