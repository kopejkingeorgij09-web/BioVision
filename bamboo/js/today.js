/* Зов леса: главное дело дня, расписание, быстрые заметки и итоги. */
(function(){
const {esc, icon} = B;
B.views = B.views || {};

let qCrown = false, qPri = 4, quickDraft;
function quickTask(date){
  return `<div class="add-line quick today-quick" data-d="${date}">
      <button type="button" class="icon-btn qcrown${qCrown ? ' on' : ''}" data-act="qCrown" aria-label="Сразу сделать главным" aria-pressed="${qCrown}">${icon('crown')}</button>
      <button type="button" class="icon-btn qflag p${qPri}" data-act="qPri" aria-label="Важность: ${B.PRI[qPri]}">${icon('flag')}</button>
      <input class="day-new" placeholder="Новое дело" aria-label="Новое дело" data-in="todayQuickDraft" data-enter="dayNew" data-d="${date}" value="${esc(quickDraft || '')}" autocomplete="off">
      <button type="button" class="btn sm" data-act="dayNew" data-d="${date}" aria-label="Добавить дело">${icon('plus')}</button>
    </div>`;
}

function deadlineCard(c){
  const list = B.tasks().filter(t => t.dl && !t.done && t.due).sort((a, b) => a.due.localeCompare(b.due)).slice(0, 4);
  if (!list.length) return '';
  return `<section class="card dl-card"><h2>${icon('flame')}Дедлайны</h2>
    ${list.map(t => { const k = B.diff(c.today, t.due), subs = t.subs || [], dn = subs.filter(x => x.done).length;
      return `<button class="dl-row ${k < 0 ? 'late' : k <= 3 ? 'near' : ''}" data-act="openTask" data-id="${t.id}">
        <span class="dl-n"><b>${k < 0 ? -k : k}</b><small>${k < 0 ? 'дн. назад' : k === 0 ? 'сегодня' : B.plural(k, 'день', 'дня', 'дней')}</small></span>
        <span class="grow"><span class="task-title">${esc(t.title)}</span><span class="task-meta">${B.fmtW(t.due)}${subs.length ? ` · шагов ${dn}/${subs.length}` : ''}</span>${subs.length ? B.bar(dn / subs.length, 'thin') : ''}</span>
      </button>`; }).join('')}
  </section>`;
}

function bigCard(){
  const big = B.tasks().filter(t => t.big && !t.done);
  if (!big.length) return '';
  return `<section class="card big-card">
    <h2>${icon('steps')}Шаг большого дела</h2>
    ${big.slice(0, 3).map(t => {
      const st = B.nextStep(t), subs = t.subs || [], d = subs.filter(s => s.done).length;
      return `<div class="big-row">
        <button class="big-title" data-act="openTask" data-id="${t.id}">${esc(t.title)}<span class="muted mono">${d}/${subs.length}</span></button>
        ${B.bar(subs.length ? d / subs.length : 0)}
        ${st ? `<div class="step"><button class="chk sm" data-act="stepDone" data-id="${t.id}" data-sid="${st.id}">${icon('check')}</button><span class="grow">${esc(st.t)}</span></div>`
          : `<button class="btn sm" data-act="openTask" data-id="${t.id}">${icon('plus')} Разбить на шаги</button>`}
      </div>`;
    }).join('')}
  </section>`;
}
B.acts.stepDone = el => {
  const t = B.task(el.dataset.id);
  const subs = (t.subs || []).map(s => s.id === el.dataset.sid ? Object.assign({}, s, {done: true, doneAt: Date.now()}) : s);
  B.saveTask(Object.assign({}, t, {subs}));
  B.xpToast(B.XP.sub, 'шаг сделан');
};

function weekInvitation(date, now){
  const cur = B.get('wk_' + B.weekStart(date));
  if (now.getDay() !== 0 || now.getHours() < 18 || (cur?.change || '').trim()) return '';
  return `<a class="card week-cta" href="#/today/stats" data-act="todayStatsOpen">${icon('chart')}<span class="grow"><b>Подведи итоги недели</b><small>5 минут: что мешало и что меняешь</small></span>${icon('right')}</a>`;
}
function weekCard(c){
  const prev = B.get('wk_' + B.add(B.weekStart(c.today), -7));
  const cta = weekInvitation(c.today,new Date());
  return `${(prev?.change || '').trim() ? `<section class="card week-note"><div class="eyebrow">На этой неделе меняю</div><p>${esc(prev.change)}</p></section>` : ''}
    <div data-week-invitation${cta ? '' : ' hidden'}>${cta}</div>`;
}

function agendaKey(e){
  return e.kind + ':' + e.id;
}
const occurrenceKey = e => agendaKey(e) + ':' + e.on;
const cardIdFor = e => e.kind === 'event' ? B.boardData?.eventId?.(e,e.on) : agendaKey(e);
const cardKey = card => card.source === 'event' ? 'event:' + card.ref : card.id;
function isCrowned(day, id, key){
  if (key.startsWith('task:')) return (day.top || []).includes(key.slice(5));
  if (key.startsWith('event:') && day.focusOccurrence){
    const occurrence = B.boardData?.resolveCardId?.(day.focusOccurrence) || day.focusOccurrence;
    return occurrence === id;
  }
  return day.focus === key;
}
function crownButton(date,key,label,id = key){
  const task = key.startsWith('task:');
  const on = isCrowned(B.day(date),id,key);
  const title = (on ? 'Снять корону' : 'Сделать главным') + ' · ' + label;
  return `<button type="button" class="icon-btn sm crown ${on ? 'on' : ''}" data-act="${task ? 'crown' : 'crownItem'}" data-d="${date}" data-id="${esc(task ? key.slice(5) : key)}" data-card="${esc(id)}" aria-pressed="${on}" aria-label="${esc(title)}" title="${esc(title)}">${icon('crown')}</button>`;
}
function pickMain(day, card){
  day.top = card?.source === 'task' ? [card.ref] : [];
  day.focus = card && card.source !== 'task' ? cardKey(card) : '';
  day.focusOccurrence = card?.source === 'event' ? card.id : '';
  if (card){
    day.focusHidden = (day.focusHidden || []).filter(id => id !== card.id);
    day.focusExtras = (day.focusExtras || []).filter(id => id !== card.id);
    day.planAt = day.planAt || Date.now();
  }
}
function crownCandidates(date){
  return (B.boardData?.all?.(date) || []).filter(card => card.lane !== 'done');
}
B.acts.crownItem = el => B.editDay(el.dataset.d,day=>{
  const {id:key,card:id} = el.dataset;
  const remove = isCrowned(day,id,key);
  day.top = [];
  day.focus = remove ? '' : key;
  day.focusOccurrence = !remove && key.startsWith('event:') && id ? id : '';
  day.focusHidden = remove && id ? [...new Set([...(day.focusHidden || []),id])] : (day.focusHidden || []).filter(x=>x!==id);
  if (!remove) day.focusExtras = (day.focusExtras || []).filter(x=>x!==id);
});
function agendaAttrs(e){
  return `data-act="acOpen" data-k="${e.kind}" data-id="${esc(e.id)}" data-on="${e.on}" data-start="${e.start}" data-end="${e.end}"`;
}
function mainChoices(date){
  const cards = new Set(crownCandidates(date).map(card=>card.id));
  const entries = B.calendarView?.itemsBetween(date,date,{includeHidden:true}) || [];
  return entries.filter(item=>!item.ghost && !item.done && cards.has(cardIdFor(item)));
}
B.mainTaskForDay = date => {
  const day = B.day(date);
  if (!day.top?.length && !day.focus) return null;
  const entries = (B.calendarView?.itemsBetween(date,date,{includeHidden:true}) || []).filter(item=>!item.ghost);
  const selectedTask = (day.top || []).map(id=>entries.find(item=>item.kind==='task' && item.id===id)).find(Boolean);
  const selected = selectedTask || entries.find(item=>item.kind!=='task' && isCrowned(day,cardIdFor(item),agendaKey(item)));
  return selected ? {item:selected,id:cardIdFor(selected),key:agendaKey(selected),done:!!selected.done} : null;
};
function mainTaskRow(date){
  const main = B.mainTaskForDay(date);
  if (!main) return `<div class="today-main"><button class="today-main-pick" type="button" data-act="todayMainPick" data-d="${date}" aria-haspopup="dialog">Выбрать главное дело</button></div>`;
  const {item,done} = main, title = esc(item.title || 'Без названия');
  const action = item.kind==='task' ? 'toggleTask' : item.calendarTask ? 'acToggleTask' : '';
  const check = action ? `<button class="today-main-check" type="button" data-act="${action}" data-id="${esc(item.id)}" data-on="${esc(item.on)}"
    aria-label="${done?'Снять отметку':'Выполнить'} · ${title}" aria-pressed="${done}">${done?icon('check'):''}</button>`
    : `<span class="today-main-check" aria-hidden="true">${done?icon('check'):''}</span>`;
  const link = `<button class="today-main-title" type="button" ${agendaAttrs(item)}>${title}</button>`;
  return `<div class="today-main" role="group" aria-label="Главное дело${!action && done ? ' выполнено' : ''}" data-done="${done}">${check}${link}</div>`;
}
B.acts.todayMainPick = el => {
  const date = el.dataset.d;
  if (date!==B.today()) return;
  const choices = mainChoices(date);
  B.sheet(`<h2>Выбрать главное дело</h2><div class="pick-list">${choices.map(item=>`<button class="btn" type="button"
    data-act="todayMainSelect" data-d="${date}" data-key="${esc(occurrenceKey(item))}">${esc(item.title || 'Без названия')}
    ${item.start.includes('T')?`<small>${esc(item.start.slice(11,16))}</small>`:''}</button>`).join('')
    || '<p class="muted">На сегодня нет дел. Добавь дело в расписании.</p>'}</div>`);
};
B.acts.todayMainSelect = el => {
  const {d:date,key} = el.dataset;
  if (date!==B.today()) return;
  const item = mainChoices(date).find(candidate=>occurrenceKey(candidate)===key);
  if (!item) return;
  const id = cardIdFor(item);
  B.editDay(date,day=>pickMain(day,{id,source:item.kind,ref:item.id}));
  B.closeSheet();
};
function dayEntries(date){
  return B.calendarView?.itemsBetween(date,date) || [];
}
function agendaRow(date,e,next,selectable){
  const timed = e.start.includes('T'), featured = next === e;
  const task = e.kind === 'task' ? B.task(e.id) : null;
  const link = e.link;
  const title = e.title || 'Без названия', tag = link ? 'a' : 'button';
  const start = timed ? (e.start < date ? '00:00' : e.start.slice(11,16)) : '';
  const finish = timed ? (e.end.slice(0,10) > date ? '24:00' : e.end.slice(11,16)) : '';
  const body = `<${tag} class="agenda-line" ${link ? `href="${esc(link)}"` : `type="button" ${agendaAttrs(e)}`}>
      ${timed ? `<time><span class="agenda-start">${start}</span><span class="agenda-interval">${start}–${finish}</span></time>` : '<span class="agenda-interval">—</span>'}
      <b class="agenda-record">${esc(title)}</b></${tag}>`;
  const id = cardIdFor(e), key = agendaKey(e);
  const complete = (task && !e.ghost) || e.calendarTask ? B.calendarView.calendarCheck(e,true) : '';
  const crown = !e.ghost && !e.done && selectable.has(id) ? crownButton(date,key,title,id)
    : isCrowned(B.day(date),id,key) ? `<span class="agenda-saved-crown" title="Главное дело" aria-label="Главное дело">${icon('crown')}</span>` : '';
  const actions = complete + crown;
  return `<div class="agenda-entry${timed ? '' : ' agenda-untimed'}${featured ? ' agenda-upcoming' : ''}${e.done ? ' agenda-done' : ''}" data-agenda-key="${esc(occurrenceKey(e))}">
    ${body}${actions ? `<div class="agenda-actions">${actions}</div>` : ''}</div>`;
}
let agendaWide = false;
function agendaWidthControl(){
  const label = agendaWide ? 'Вернуть заметки дня' : 'Развернуть расписание';
  return `<button type="button" class="icon-btn agenda-wide-toggle" data-act="todayAgendaWide" aria-label="${label}" title="${label}" aria-pressed="${agendaWide}">${icon(agendaWide ? 'shrink' : 'expand')}</button>`;
}
B.acts.todayAgendaWide = el => {
  agendaWide = !agendaWide;
  el.closest('.today-layout')?.classList.toggle('is-wide',agendaWide);
  const label = agendaWide ? 'Вернуть заметки дня' : 'Развернуть расписание';
  el.setAttribute('aria-label',label);
  el.setAttribute('aria-pressed',String(agendaWide));
  el.title = label;
  el.innerHTML = icon(agendaWide ? 'shrink' : 'expand');
};
function dayAgenda(date, entries, cards){
  const now = new Date(), at = B.ymd(now) + 'T' + B.hm(now.getTime());
  const timed = entries.filter(e=>e.start.includes('T'));
  const allDay = entries.filter(e=>!e.start.includes('T') && e.kind==='event' && !e.calendarTask);
  const withoutTime = entries.filter(e=>!e.start.includes('T') && !allDay.includes(e));
  const next = timed.find(e=>!e.done && e.start>=at);
  const selectable = new Set(cards.map(card=>card.id));
  const row = e => agendaRow(date,e,next,selectable);
  const fold = (id,label,rows,render) => rows.length ? `<details class="agenda-fold" data-fold="${id}"><summary>${label} (${rows.length})</summary>${rows.map(render).join('')}</details>` : '';
  return `<section class="card day-agenda">
    <div class="row between"><h2>Расписание</h2><div class="row agenda-tools"><button type="button" class="agenda-link" data-act="todayCalendar" data-d="${date}">В календарь ${icon('right')}</button>${agendaWidthControl()}</div></div>
    ${quickTask(date)}
    ${allDay.length ? `<div class="agenda-all-day"><h3>Весь день</h3>${allDay.map(row).join('')}</div>` : ''}
    ${timed.map(row).join('') || '<p class="empty sm">Сегодня нет записей со временем.</p>'}
    ${fold('today-without-time','Без времени',withoutTime,row)}</section>`;
}

function dayNotePreview(date) {
  return `<section class="card today-note-preview" aria-labelledby="today-note-preview-title">
    <div class="row between"><h2 id="today-note-preview-title">Заметки дня</h2>
      <button type="button" class="btn ghost sm today-note-preview-open" data-act="dayNotes" data-d="${date}" aria-haspopup="dialog">Открыть</button>
    </div>
    <div class="today-note-preview-content" data-day-note-preview="${date}" role="region" aria-label="Текст заметки дня" tabindex="0"></div>
  </section>`;
}
function refreshDayNotePreview() {
  const box = B.$?.('[data-day-note-preview]');
  if (!box || !B.noteEditor) return;
  const note = B.dailyNote(box.dataset.dayNotePreview);
  if (note.text.trim()) B.noteEditor.render(box,note);
  else box.innerHTML = '<p class="empty">На сегодня пока нет заметки.</p>';
}

const dayEndDefault='22:30';
function planMinutes(value){
  const number=Number(value);
  return Number.isInteger(number)&&number>0&&number<=1440?number:0;
}
function taskMinutes(e, task){
  return planMinutes(task?.est??e.planMinutes??e.est);
}
function dayPlanning(date, estimates=new Map()){
  const C=B.calData, model=window.ZovDayPlan, calendar=B.calendarView;
  if(!C||!model||!calendar) return null;
  const origin=date+'T00:00', now=new Date(), at=B.ymd(now)+'T'+B.hm(now.getTime());
  const cfg=B.cfg().planningEnd;
  const endAt=typeof cfg==='string'&&C.valid(date+'T'+cfg)?cfg:dayEndDefault;
  const start=Math.max(0,C.span(origin,at)+(now.getSeconds()||now.getMilliseconds()?1:0));
  const end=C.minuteOf(date+'T'+endAt);
  const entries=calendar.itemsBetween(date,date,{includeHidden:true}).filter(e=>!e.ghost);
  const busy=entries.filter(e=>e.start.length>10).map(e=>({start:C.span(origin,e.start),end:C.span(origin,e.end)}));
  const d=B.day(date);
  const work=entries.filter(e=>!e.done&&e.start===date&&e.end===B.add(date,1)&&
    (e.kind==='task'||e.calendarTask)).map(item=>{
    const key=occurrenceKey(item), task=item.kind==='task'?B.task(item.id):null;
    const id=cardIdFor(item);
    const priority=isCrowned(d,id,agendaKey(item))?0:(d.focusExtras||[]).includes(id)?1:(task?.pri||4)+1;
    const base=taskMinutes(item,task);
    return {item,key,priority,base,minutes:estimates.get(key)||base};
  }).sort((a,b)=>a.priority-b.priority);
  return {date,endAt,work,...model.build(start,end,busy,work)};
}
function dayPlanningCard(plan){
  if(!plan) return '';
  const {free,required,unknown,overlap,endAt,work}=plan;
  return `<section class="card day-planning" aria-label="Остаток дня">
    <div class="day-planning-head">
      <div class="day-planning-free">${icon('clock')}<strong>Свободно ${B.mins(free)}</strong>
        <label class="day-planning-end">до <input type="time" aria-label="Планировать до" value="${endAt}" data-in="todayPlanningEnd"></label></div>
      ${free&&work.length ? `<button type="button" class="btn sm" data-act="todayPlanSlots">Подобрать время</button>`
        : required>free || overlap || unknown ? `<button type="button" class="icon-btn day-planning-details" data-act="todayPlanSlots" aria-label="Подробности остатка дня" title="Подробности остатка дня">${icon('flag')}</button>` : ''}
    </div>
  </section>`;
}
B.inputs.todayPlanningEnd=(el,event)=>{
  if(event.type!=='change') return;
  if(!B.calData.valid(B.today()+'T'+el.value)){
    el.value=el.defaultValue;
    return;
  }
  B.setCfg({planningEnd:el.value});
  el.blur();
};

let slotsPreview=null;
function renderSlots(plan, selected, changed=false){
  const C=B.calData;
  const slotTime=n=>C.at(plan.date,n).slice(11,16);
  const section=B.$('#today-slot-results');
  section.replaceChildren();
  section.insertAdjacentHTML('beforeend',`
    ${changed?'<p class="day-planning-warning" role="status">Расписание изменилось. Проверь новые варианты.</p>':''}
    <p>Дела без времени: ${B.mins(plan.required)}${plan.unknown ? ` · ${plan.unknown} без оценки` : ''}</p>
    ${plan.required>plan.free ? `<p class="day-planning-warning">${icon('flag')} Не хватает ${B.mins(plan.required-plan.free)} для дел с оценкой</p>` : ''}
    ${plan.overlap ? `<p class="day-planning-warning">${icon('cal')} Есть пересечения в расписании</p>` : ''}
    ${plan.slots.length?`<div class="day-slot-list">${plan.slots.map((slot,i)=>`
      <label class="day-slot">
        <input type="checkbox" data-in="todaySlotCheck" value="${i}" ${!selected||selected.has(slot.key)?'checked':''}>
        <span><b>${esc(slot.item.title||'Без названия')}</b><small>${B.mins(slot.minutes)}</small></span>
        <time>${slotTime(slot.start)}–${slotTime(slot.end)}</time>
      </label>`).join('')}</div>`:'<p class="muted">Подходящих интервалов пока нет.</p>'}
    ${plan.unplaced.length?`<p class="muted">Не помещаются целиком: ${plan.unplaced.map(slot=>esc(slot.item.title||'Без названия')).join(', ')}</p>`:''}
  `);
  slotsPreview.plan=plan;
  B.$('#today-slot-apply').disabled=!section.querySelector('input:checked');
}
function selectedSlots(){
  return [...B.$('#today-slot-results').querySelectorAll('input:checked')].map(input=>slotsPreview.plan.slots[Number(input.value)]);
}
function slotSheet(plan){
  const editing=plan.work.filter(e=>!e.base);
  B.sheet(`<h2>Предложенное время</h2>
    <div class="day-slot-preview">
      <p class="muted">Свободные интервалы до ${plan.endAt}. Выбери, что поставить в календарь.</p>
      <div id="today-slot-results"></div>
      ${editing.length?`<details class="day-slot-estimates"${plan.slots.length?'':' open'}>
        <summary>Добавить оценку времени</summary>
        ${editing.map(e=>`<label><span>${esc(e.item.title||'Без названия')}</span>
          <span><input inputmode="numeric" type="number" min="1" max="1440" step="1"
            data-in="todaySlotEstimate" data-key="${esc(e.key)}" aria-label="Минуты · ${esc(e.item.title||'Без названия')}"> мин</span>
        </label>`).join('')}
      </details>`:''}
      <div class="row end"><button class="btn ghost" data-act="closeSheet">Отмена</button>
        <button class="btn primary" id="today-slot-apply" data-act="todayApplySlots">Поставить в календарь</button></div>
    </div>`,()=>{slotsPreview=null;});
}
B.acts.todayPlanSlots=()=>{
  const plan=dayPlanning(B.today());
  if(!plan) return;
  slotsPreview={plan,estimates:new Map()};
  slotSheet(plan);
  renderSlots(plan);
};
B.inputs.todaySlotEstimate=(el,event)=>{
  if(event.type!=='input'||!slotsPreview) return;
  const old=slotsPreview.plan.slots, selected=new Set(selectedSlots().map(e=>e.key));
  slotsPreview.estimates.set(el.dataset.key,planMinutes(el.value));
  const plan=dayPlanning(slotsPreview.plan.date,slotsPreview.estimates);
  plan.slots.forEach(e=>{if(!old.some(x=>x.key===e.key)) selected.add(e.key);});
  renderSlots(plan,selected);
};
B.inputs.todaySlotCheck=(el)=>{
  if(slotsPreview) B.$('#today-slot-apply').disabled=!selectedSlots().length;
};
B.acts.todayApplySlots=()=>{
  if(!slotsPreview) return;
  const selected=selectedSlots();
  if(!selected.length) return;
  const {calendarView:calendar,calData:C}=B, date=slotsPreview.plan.date;
  if(date!==B.today()){
    B.closeSheet();
    B.toast('Начался новый день. Открой план ещё раз.');
    return;
  }
  const fresh=dayPlanning(date,slotsPreview.estimates), byKey=new Map(fresh.work.map(e=>[e.key,e]));
  const slots=selected.map(e=>({
    ...e,current:byKey.get(e.key), startAt:C.at(date,e.start), endAt:C.at(date,e.end)
  }));
  if(slots.some(e=>e.current?.minutes!==e.minutes||e.current?.item.title!==e.item.title||
    !window.ZovDayPlan.fits(fresh.windows,e.start,e.end)||!calendar.canApplyPlanSlot(e.current.item,e.startAt,e.endAt))){
    renderSlots(fresh,null,true);
    return;
  }
  B.historyToast('В календаре '+selected.length+' '+B.plural(selected.length,'дело','дела','дел'),()=>{
    slots.forEach(e=>calendar.applyPlanSlot(e.current.item,e.startAt,e.endAt));
  });
  B.closeSheet();
};
B.acts.todayCalendar = el => {
  location.hash = '#/calendar';
  B.acts.acDay(el);
};
function weekStrip(today){
  const start = B.weekStart(today);
  return `<nav class="day-week" aria-label="Дни недели">${B.WD.map((wd,i) => {
    const day = B.add(start,i);
    return `<button data-act="todayCalendar" data-d="${day}" aria-label="${B.fmtW(day)}" ${day===today?'aria-current="date"':''}>
      <small>${wd}</small><b>${B.parse(day).getDate()}</b></button>`;
  }).join('')}</nav>`;
}

let noteEdit;
function selectNoteDay(session, date){
  session.date = date;
  session.dateField.value = date;
  session.base = B.dailyNote(session.date);
  session.id = session.head = null;
  session.editor.set(session.base);
}
function updateNoteStatus(){
  const session = noteEdit;
  if (!session) return;
  if (!session.root.isConnected){
    session.destroy();
    noteEdit = null;
    return;
  }
  const {reload, status} = session;
  const latest = B.dailyNote(session.date);
  if (!session.id && !session.editor.isComposing?.()){
    const {base} = session;
    if (base.text !== latest.text || base.html !== latest.html || base.heads.join() !== latest.heads.join()){
      session.editor.set(latest);
    }
    session.base = latest;
  }
  reload.hidden = !session.head || (latest.heads.length === 1 && latest.heads[0] === session.head);
  const message = !reload.hidden ? 'Есть изменения с другого устройства.'
    : latest.versions > 1 ? 'Сохранены версии с разных устройств. Их можно объединить.'
    : B.lsFull ? 'Память устройства заполнена'
    : B.sync.text;
  if (status.textContent !== message) status.textContent = message;
}
B.acts.dayNotes = el => {
  const date = el.dataset.d;
  if (!B.calData.validDate(date)) return;
  const previewTrigger = el.classList?.contains('today-note-preview-open');
  noteEdit?.destroy();
  B.sheet(`<section class="day-notes-editor">
    <h2>Заметки дня</h2>
    <div class="day-notes-dates">
      <label class="field day-notes-date">Дата<input id="day-notes-date" type="date" data-in="dayNotesDate" min="1900-01-01" max="2199-12-31" required></label>
    </div>
    <div class="day-notes-content"></div>
    <footer><div><small id="day-notes-status" role="status">${esc(B.sync.text)}</small>
      <button id="day-notes-reload" type="button" class="btn sm" data-act="dayNotesReload" hidden>Открыть изменения</button></div>
      <button type="button" class="btn primary" data-act="closeSheet">Готово</button></footer>
  </section>`, () => {
    session.editor.flush?.();
    B.persistLocal();
    session.destroy();
    if (noteEdit === session) noteEdit = null;
    requestAnimationFrame(() => {
      if (B.$('#scrim').classList.contains('on')) return;
      const source = '#main [data-act="dayNotes"]';
      const preview = previewTrigger && B.$('.today-note-preview-open');
      (preview?.offsetWidth ? preview : (B.$(`${source}[data-d="${date}"]`) || B.$(source)))?.focus({preventScroll:true});
    });
  });
  const sheet = B.$('#sheet');
  const root = B.$('.day-notes-editor', sheet);
  const session = {root, dateField:B.$('#day-notes-date', root),
    status:B.$('#day-notes-status', root), reload:B.$('#day-notes-reload', root)};
  session.editor = B.noteEditor.mount(B.$('.day-notes-content', root), value => {
    session.head = B.writeDailyNote(session.date, session, value) || session.head;
    refreshDayNotePreview();
    updateNoteStatus();
  });
  session.destroy = () => {
    session.editor.destroy();
    sheet.removeEventListener('keydown', noteTab);
  };
  noteEdit = session;
  selectNoteDay(session, date);
  sheet.addEventListener('keydown', noteTab);
  const heading = B.$('h2', root);
  heading.tabIndex = -1;
  heading.focus({preventScroll:true});
  if (matchMedia('(pointer:fine)').matches){
    requestAnimationFrame(() => { if (noteEdit === session && document.activeElement === heading) session.editor.focus(); });
  }
  updateNoteStatus();
};
function noteTab(event){
  if (event.key !== 'Tab' || !noteEdit || !event.currentTarget.querySelector('.day-notes-editor')) return;
  const controls = [...event.currentTarget.querySelectorAll('button,input,select,[contenteditable=true],a[href]')]
    .filter(el => el.tabIndex >= 0 && !el.disabled && !el.closest('[hidden]'));
  const first = controls[0], last = controls[controls.length-1];
  if (event.shiftKey && (event.target === first || !controls.includes(event.target)) || !event.shiftKey && event.target === last){
    event.preventDefault(); (event.shiftKey ? last : first).focus();
  }
}
B.inputs.dayNotesDate = (el, event) => {
  const session = noteEdit;
  if (event.type !== 'change' || !session) return;
  if (!B.calData.validDate(el.value)){
    session.dateField.value = session.date;
    return;
  }
  if (el.value === session.date) return;
  const date = el.value;
  session.editor.flush?.();
  selectNoteDay(session, date);
  updateNoteStatus();
};
B.acts.dayNotesReload = () => {
  const session = noteEdit;
  if (!session) return;
  session.editor.flush?.();
  selectNoteDay(session, session.date);
  updateNoteStatus();
  session.editor.focus();
};
B.on('change', updateNoteStatus);
B.on('sync', updateNoteStatus);
function mainTaskStreakText(date){
  const count=B.mainTaskStreak?.(date).count ?? 0;
  return count+' '+B.plural(count,'день','дня','дней')+' подряд';
}
let statsReturn;
const schedules = () => B.$('#today-schedule');
function focusStats() {
  B.$('#today-stats-heading')?.focus({preventScroll:true});
  window.scrollTo(0,0);
}
function showStats(show) {
  const stats = B.$('#today-stats'), schedule = schedules();
  if (!schedule || !stats || !B.todayStats) return false;
  if (stats.hidden === show) {
    if (show) {
      const active = document.activeElement?.closest?.('[data-act="todayStatsOpen"]');
      const fromWeek = active?.classList.contains('week-cta') === true;
      statsReturn = {
        fromWeek, scroll:window.scrollY, draft:B.$('.day-new',schedule)?.value,
        folds:new Set([...schedule.querySelectorAll('details[open][data-fold]')].map(el=>el.dataset.fold))
      };
      stats.innerHTML = B.todayStats();
    } else {
      const restored = statsReturn;
      statsReturn = null;
      const draft = B.$('.day-new',schedule);
      if (draft && restored?.draft != null) draft.value = restored.draft;
      if (restored) schedule.querySelectorAll('details[data-fold]').forEach(el=>{el.open=restored.folds.has(el.dataset.fold);});
      stats.replaceChildren();
      schedule.hidden = false;
      window.scrollTo(0,restored?.scroll || 0);
      (B.$(restored?.fromWeek ? '.week-cta' : '.today-stat') || B.$('.today-stat'))?.focus({preventScroll:true});
    }
    stats.hidden = !show;
    schedule.hidden = show;
    B.$('.today-stat')?.setAttribute('aria-expanded',String(show));
    if (show) focusStats();
  }
  return true;
}
B.acts.todayStatsOpen = (el,event) => {
  event?.preventDefault();
  if (el?.classList.contains('week-cta')) B.todayStatsWeek?.();
  if (location.hash === '#/today/stats') focusStats();
  else location.hash = '#/today/stats';
};
B.acts.todayStatsClose = () => {
  if (statsReturn) history.back();
  else location.replace('#/today');
};
addEventListener('hashchange',()=>{
  if (!['#/today','#/today/stats'].includes(location.hash)) {
    statsReturn = null;
    agendaWide = false;
  }
});
B.views.today = {
  title: 'Сегодня',
  render(arg){
    const showStats = arg === 'stats' && !!B.todayStats;
    const c = B.calc();
    const entries = dayEntries(c.today), cards = crownCandidates(c.today);
    const plan=dayPlanning(c.today);
    const r=c.days[c.today] || {};
    return `<div class="page today">
      <header class="page-h today-h">
        <h1 data-today-date>${B.todayDateLabel(c.today)}</h1>
        <div class="today-header-actions">
          <button type="button" class="btn today-notes" data-act="dayNotes" data-d="${c.today}" aria-haspopup="dialog"${B.dailyNote(c.today).text.trim() ? ' data-filled aria-label="Заметки, есть запись за сегодня"' : ''}>${icon('pen')}Заметки</button>
          <a class="today-stat" href="#/today/stats" data-act="todayStatsOpen" aria-controls="today-stats" aria-expanded="${showStats}" title="Уровень, опыт за сегодня и серия главного дела">
            <span><b data-today-level>${c.level}</b> ур.</span><span><b data-today-xp>${r.xp > 0 ? '+' : ''}${r.xp || 0}</b> XP</span>
            <span data-main-task-streak>${mainTaskStreakText(c.today)}</span>
          </a>
        </div>
      </header>
      <section id="today-stats" class="today-stats" aria-labelledby="today-stats-heading"${showStats?'':' hidden'}>${showStats?B.todayStats():''}</section>
      <div id="today-schedule"${showStats?' hidden':''}>
        ${mainTaskRow(c.today)}
        ${weekStrip(c.today)}
        ${dayPlanningCard(plan)}
        <div class="today-layout${agendaWide ? ' is-wide' : ''}">
          ${dayAgenda(c.today,entries,cards)}
          <div class="col today-aside">
            ${dayNotePreview(c.today)}
            ${deadlineCard(c)}
            ${bigCard()}
          </div>
        </div>
        ${weekCard(c)}
      </div>
    </div>`;
  },
  navigate(arg){ return showStats(arg === 'stats'); },
  mount(arg){
    refreshWeekInvitation();
    refreshDayNotePreview();
    if (arg === 'stats' && !statsReturn) requestAnimationFrame(() => {
      if (location.hash === '#/today/stats') focusStats();
    });
  },
};

let weekInvitationTimer;
function refreshWeekInvitation(){
  clearTimeout(weekInvitationTimer);
  const slot = B.$?.('[data-week-invitation]');
  if (!slot) return;
  const now = new Date(), cta = weekInvitation(B.today(),now);
  if (slot.hidden === Boolean(cta)){
    slot.innerHTML = cta;
    slot.hidden = !cta;
  }
  const afterSix = now.getDay() === 0 && now.getHours() >= 18;
  const daysUntilSunday = (7 - now.getDay()) % 7;
  const boundary = new Date(now.getFullYear(),now.getMonth(),now.getDate() + (afterSix ? 1 : daysUntilSunday),afterSix ? 0 : 18);
  weekInvitationTimer = setTimeout(refreshWeekInvitation,Math.max(1,boundary.getTime()-now.getTime()));
}
document.addEventListener('visibilitychange',() => { if (!document.hidden) refreshWeekInvitation(); });
addEventListener('focus',refreshWeekInvitation);
addEventListener('zov-clock-resume',refreshWeekInvitation);

function refreshTodayHeading(date=B.today()){
  const heading=B.$?.('[data-today-date]');
  if(!heading)return false;
  const stats=B.calc(), xp=stats.days[date]?.xp || 0;
  heading.textContent=B.todayDateLabel(date);
  B.$('[data-today-level]').textContent=String(stats.level);
  B.$('[data-today-xp]').textContent=(xp>0?'+':'')+xp;
  B.$('[data-main-task-streak]').textContent=mainTaskStreakText(date);
  return true;
}
let waitingForNewDay=false;
function finishDayRefresh(){
  if(!waitingForNewDay || B.sheetOpen?.() || !B.$?.('#dlgScrim')?.hidden)return;
  if(document.activeElement?.matches?.('input,textarea,select,[contenteditable=true]'))return;
  waitingForNewDay=false;
  if(B.$?.('[data-today-date]'))B.render();
}
B.on('day-change',date=>{
  waitingForNewDay=refreshTodayHeading(date);
  finishDayRefresh();
});
document.addEventListener('focusout',()=>{if(waitingForNewDay)setTimeout(finishDayRefresh,0);});
function refreshTodayPlanning(){
  if(!document.hidden && B.$?.('#today-schedule:not([hidden])') && !B.sheetOpen() && document.activeElement===document.body)B.render();
}
setInterval(refreshTodayPlanning,60000);
document.addEventListener('visibilitychange',refreshTodayPlanning);
addEventListener('focus',refreshTodayPlanning);
addEventListener('zov-clock-resume',refreshTodayPlanning);

/* план дня */
const pdate = el => el.dataset.d || B.today();
/* корона: сделать дело главным на день или снять */
B.acts.crown = async el => {
  const t = pdate(el), id = el.dataset.id, d = B.day(t);
  if ((d.top || []).includes(id)){
    B.editDay(t, day => {
      day.top = (day.top || []).filter(key=>key!==id);
      day.focusHidden = [...new Set([...(day.focusHidden || []),'task:'+id])];
    });
    return;
  }
  const tk = B.task(id); if (!tk) return;
  // просроченное дело главным на более поздний день — это перенос, нужна причина
  if (!tk.done && tk.due && tk.due < B.today() && t > tk.due){
    const why = await B.askReason(tk, t); if (!why) return;
    B.updTask(tk.id, {due: t, postpones: (tk.postpones || []).concat({from: tk.due, to: t, why, at: Date.now()})}, true);
  }
  B.editDay(t, day => pickMain(day,{id:'task:'+id,ref:id,source:'task'}));
  const k = B.task(id); if (k && (!k.due || k.due > t)) B.updTask(id, {due: t});
  B.toast('Главное дело выбрано');
};
function quickControls(box){
  const crown = box.querySelector('.qcrown'), flag = box.querySelector('.qflag');
  crown.classList.toggle('on',qCrown);
  crown.setAttribute('aria-pressed',String(qCrown));
  flag.className = 'icon-btn qflag p' + qPri;
  flag.setAttribute('aria-label','Важность: '+B.PRI[qPri]);
}
B.acts.qCrown = el => { qCrown = !qCrown; quickControls(el.closest('.today-quick')); };
B.acts.qPri = el => { qPri = qPri===1 ? 4 : qPri-1; quickControls(el.closest('.today-quick')); };
B.inputs.todayQuickDraft = el => { quickDraft=el.value; };
B.acts.dayNew = el => {
  const box = el.closest('.today-quick'), input = box?.querySelector('.day-new'), date=B.today();
  if (!input?.value.trim()) return;
  const task = B.addQuick(input.value.trim(),{due:date,pri:qPri});
  if (!task) return;
  if (task.pri===4 && qPri!==4) B.updTask(task.id,{pri:qPri},true);
  if (qCrown) B.acts.crown({dataset:{id:task.id,d:date}});
  qCrown = false;
  qPri = 4;
  quickDraft = null;
  input.value = '';
  quickControls(box);
  // Refresh the selected timetable, including Enter while the input has focus.
  B.render(true);
  B.$(`.today-quick[data-d="${date}"] .day-new`)?.focus({preventScroll:true});
};
B.acts.whenEdit = async el => {
  const t = pdate(el), id = el.dataset.id, cur = (B.day(t).when || {})[id] || '';
  const v = await B.dialog(`<h3>Когда и где</h3><p class="dlg-text">Конкретное время и место превращают «надо бы» в решение.</p>
    <input id="whenIn" value="${esc(cur)}" placeholder="Например: в 16:00 в библиотеке" autofocus data-enter="whenOk">
    <div class="chips">${['утром, сразу после завтрака', 'в 16:00 в библиотеке', 'после пар, дома за столом', 'вечером, до 21:00'].map(x => `<button class="chip" data-act="whenChip">${x}</button>`).join('')}</div>
    <div class="row end"><button class="btn ghost" data-act="dlgNo">Отмена</button><button class="btn primary" data-act="whenOk">Сохранить</button></div>`);
  if (v === false || v == null) return;
  B.editDay(t, d => { d.when = Object.assign({}, d.when, {[id]: v}); });
};
B.acts.whenChip = el => { const i = B.$('#whenIn'); i.value = el.textContent; i.focus(); };
B.acts.whenOk = () => B.closeDialog(B.$('#whenIn').value.trim());

})();
