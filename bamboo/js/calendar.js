/* «Задачи → Календарь». События живут только здесь, задачи берутся из общего планера. */
(function(){
const {esc, icon, add, diff, fmt, parse, ymd} = B;
const C = B.calData;
const MODES = {day: 'День', week: 'Неделя', month: 'Месяц', year: 'Год'};
const FREQ = {daily: 'Дни', weekly: 'Недели', monthly: 'Месяцы', yearly: 'Годы'};
const today = () => ymd(new Date());
const days = (d,n) => Array.from({length:n}, (_,i) => add(d,i));
const hour = 60;
const dragStep = 5;
// Reserve one readable line for tiny entries, including when assigning overlap lanes.
const minCardMinutes = 15;
const weekBuffer = 14;
let dragging = false, redrawAfterInteraction = false, weekScrollTimer = 0, weekResize;
const snap = n => Math.round(n / dragStep) * dragStep;
const monthStart = d => d.slice(0,7) + '-01';
const monthTitle = d => B.MONF[parse(d).getMonth()] + ' ' + d.slice(0,4);
const labels = ['Пн','Вт','Ср','Чт','Пт','Сб','Вс'];
const prefsKey = 'bamboo-calendar';
const cardFontSizes = [9,10,11,12,13,14];
let prefs = {};
try { prefs = JSON.parse(localStorage.getItem(prefsKey) || '{}') || {}; } catch (_) {}
let mode = Object.hasOwn(MODES,prefs.mode) ? prefs.mode : (innerWidth < 650 ? 'day' : 'week');
let allExpanded = prefs.allExpanded === true;
let fullMonth = prefs.fullMonth === true;
let monthScroll, yearScroll;
let dayFullscreen = false;
const androidDay = () => mode === 'day' && !!window.ZovAndroid;
let cardFont = cardFontSizes.includes(prefs.cardFont) ? prefs.cardFont : 11;
function weekTitle(start){
  const end = add(start,6), sameYear = start.slice(0,4) === end.slice(0,4);
  const label = d => parse(d).getDate() + ' ' + B.MONG[parse(d).getMonth()];
  if (!sameYear) return label(start) + ' ' + start.slice(0,4) + ' – ' + label(end) + ' ' + end.slice(0,4);
  return (start.slice(0,7) === end.slice(0,7) ? parse(start).getDate() : label(start)) + '–' + label(end);
}
const returnDay=new URLSearchParams(location.search).get('day');
let date = C.validDate(returnDay || '') ? returnDay : today(), side = prefs.side ?? innerWidth >= 950;
let weekFrom = null, weekFraction = 0;
let scroll = null, scrollLeft = 0, draggedAt = 0, editContext = null;
const hidden = new Set(Array.isArray(prefs.hidden) ? prefs.hidden : []);
const projects = () => B.projects();
const projectOf = e => {
  const p = B.proj(e.proj || 'inbox');
  return p && !p.arch ? p.id : 'inbox';
};
const savePrefs = () => {
  try { localStorage.setItem(prefsKey, JSON.stringify({mode,side,allExpanded,fullMonth,cardFont,hidden:[...hidden]})); } catch (_) {}
};
let shadTrayOpen=false, shadTab='someday', previousUndatedCount=null;
const visible = key => !hidden.has(key);
const get = id => C.getEvent(id);
function save(e){
  const t=e.plannerId && e.id===C.plannerEventId(e.plannerId) && B.task(e.plannerId);
  if(!t){B.put('e_'+e.id,e);return;}
  B.saveTask({...updatePlannerSchedule(t,e,t.calendarEntry),calendarEntry:e});
}
function removeEvent(e){
  if(e.plannerId && e.id===C.plannerEventId(e.plannerId)){
    const t=B.task(e.plannerId);if(t)B.removeCalendarTask(t);
  }
  else B.put('e_'+e.id,null);
}
const getFile = id => B.get('ef_' + id);
function pruneFiles(ids){
  if(!ids?.length)return;
  const referenced = new Set([...C.allEvents(),...B.tasks().map(t=>t.entryExtras||{})].flatMap(e=>e.attachments||[]));
  ids.filter(id=>!referenced.has(id)).forEach(id=>B.put('ef_'+id,null));
}
const ranges = () => {
  if (mode === 'day') return [date, date];
  if (mode === 'week'){
    const d = weekFrom || B.weekStart(date);
    const first = add(d,-weekBuffer), last = add(d,6+weekBuffer);
    return [C.validDate(first)?first:'1900-01-01', C.validDate(last)?last:'2199-12-31'];
  }
  if (mode === 'year') return [date.slice(0,4)+'-01-01',date.slice(0,4)+'-12-31'];
  const d = B.weekStart(monthStart(date)); return [d,add(d,41)];
};

function taskItem(t,d,ghost=false){
  const start = t.time ? d+'T'+t.time : d;
  return {kind:'task', id:t.id, proj:projectOf(t), title:t.title, start, on:d, done:t.done, ghost,
    keepDay:protectedEntry({...t,kind:'task'}),
    end:t.time ? C.at(d,C.minuteOf(start) + Math.max(1,t.est || 30)) : add(d,1)};
}
const shadPart = part => part==='web' ? 'Вебинар' : 'ДЗ';
const shadDuration = part => Math.max(dragStep, snap((B.shad.hours?.[part] || 1) * hour));
function shadItem(p,part){
  const web=part==='web', slot=web?p.w:p.h, d=slot.date;
  const start=slot.from?d+'T'+slot.from:d;
  const end=slot.from&&slot.to ? (slot.endDate||(slot.to>slot.from?d:add(d,1)))+'T'+slot.to :
    slot.from?C.at(d,C.minuteOf(start)+shadDuration(part)):add(d,1);
  return {kind:'shad', id:p.n, part, start, end, on:d, proj:'@shad', title:p.t,
    course:B.shad.courses[p.c]?.name || p.code || '', done:B.shadStage(p.n)>=(web?2:3)};
}
function shadMeta(item){
  return '<span class="ac-shad-meta">'+esc(shadPart(item.part))+' · '+esc(item.course)+'</span>';
}
function shadCard({p,kind}){
  const item={part:kind,course:B.shad.courses[p.c]?.name || p.code || ''};
  return `<div class="ac-shad-card" data-k="shad" data-id="${p.n}" data-part="${kind}">
        <button class="ac-shad-pick" data-act="acShadPick" data-id="${p.n}" data-part="${kind}">
        ${shadMeta(item)}<strong>${esc(p.t)}</strong></button>
        <span class="ac-grab" aria-hidden="true" title="Перенести на календарь">⠿</span></div>`;
}
function undatedCard(kind,record){
  const category=kind==='task'||C.isTask(record)?'Задача':'Событие';
  return `<div class="ac-shad-card c-${esc(color(projectOf(record)))}" data-k="${kind}" data-id="${esc(record.id)}">
    <button class="ac-shad-pick" data-act="acUndatedPick" data-k="${kind}" data-id="${esc(record.id)}" title="Назначить дату">
      <span class="ac-shad-meta">${category}</span><strong>${esc(record.title)}</strong></button>
    <span class="ac-grab" aria-hidden="true" title="Перенести на календарь">⠿</span></div>`;
}
function shadPanel(){
  const week=B.weekStart(date), showShad=visible('@shad');
  const pool=showShad?B.shadWeek(week).filter(it=>B.shadStage(it.p.n)<it.need):[];
  const parked=showShad?B.shadSomeday():[];
  const tasks=visible('@tasks')?B.tasks().filter(t=>!t.due&&visible(projectOf(t))):[];
  const events=C.undatedEvents().filter(e=>visible(projectOf(e))&&(!C.isTask(e)||visible('@tasks')));
  const entries=[
    ...tasks.map(t=>({kind:'task',record:t,done:t.done})),
    ...events.map(e=>({kind:'event',record:e,done:C.isTask(e)&&C.done({...e,on:C.dateOf(e.undatedSlot?.start || '')})})),
    ...parked.map(it=>({kind:'shad',record:it,done:B.shadStage(it.p.n)>=it.need}))
  ];
  const pending=entries.filter(it=>!it.done), count=pending.length;
  const button=`<button class="btn ghost sm ac-shad-toggle" data-act="acShadToggle" aria-expanded="${shadTrayOpen}"
    title="Когда-нибудь · перетащите сюда запись, чтобы убрать дату">${icon('cal')} Без даты · <span class="ac-undated-count" aria-live="polite">${count}</span></button>`;
  if(!shadTrayOpen)return {button,tray:''};
  const weekly=showShad&&shadTab==='week';
  const card=it=>it.kind==='shad'?shadCard(it.record):undatedCard(it.kind,it.record);
  const list=weekly?pool.map(shadCard):pending.map(card);
  const finished=weekly?[]:entries.filter(it=>it.done);
  return {button,tray:`<section class="ac-shad-tray" aria-label="Дела без даты">
    <div class="ac-shad-tabs"><button data-act="acShadTab" data-tab="someday" aria-pressed="${!weekly}">Когда-нибудь · ${count}</button>
      ${showShad?`<button data-act="acShadTab" data-tab="week" aria-pressed="${weekly}">ШАД на неделю · ${pool.length}</button>`:''}
      ${weekly?`<span>${fmt(week)} – ${fmt(add(week,6))}</span>`:''}</div>
    <div class="ac-shad-list">${list.join('') || `<span class="muted">${weekly?'На эту неделю нет дел ШАД без даты.':'Отложенных дел нет.'}</span>`}</div>
    ${finished.length?`<details data-fold="ac-undated-done" class="ac-undated-done"><summary>Выполненные · ${finished.length}</summary><div class="ac-shad-list">${finished.map(card).join('')}</div></details>`:''}
  </section>`};
}
B.acts.acShadToggle=()=>{shadTrayOpen=!shadTrayOpen;if(shadTrayOpen)shadTab='someday';B.render(true);};
B.acts.acShadTab=el=>{shadTab=el.dataset.tab;B.render(true);};

function eventItem(e){
  const calendarTask=C.isTask(e);
  return {...e,kind:'event',calendarTask,done:calendarTask && C.done(e),proj:projectOf(e),keepDay:protectedEntry(e)};
}
function plannerOrigin(e){
  if(e.plannerOrigin) return e.plannerOrigin;
  if(e.icsUid || /^mirea(?:[-_:]|$)/i.test(e.id) || /^РТУ МИРЭА\s*·/im.test(e.notes || '')) return 'import';
  return 'personal';
}
function plannerEventDays(from,to,accept){
  const events=C.events().filter(e=>plannerOrigin(e)==='personal' && accept({...e,proj:projectOf(e)}));
  const entries=events.flatMap(e=>C.occurrences(e,from,to).map(eventItem));
  entries.sort((a,b)=>a.start.localeCompare(b.start)||a.title.localeCompare(b.title,'ru'));
  return eachDay(entries,from,to);
}
function plannerRow(e,day){
  const time=e.start.startsWith(day+'T')?e.start.slice(11):'';
  return `<div class="pl-t ${e.done?'done':''}" ${itemAttrs(e)} data-plan-key="event:${esc(e.id)}:${esc(e.on)}" tabindex="-1">
    <button class="pl-open" data-act="acOpen" ${itemAttrs(e)} title="${esc(e.title)}">
      <i class="pdot c-${esc(color(e.proj))}"></i>${time?`<span class="pl-time">${time}</span>`:''}<span class="pl-tt">${esc(e.title)}</span>
    </button>${e.calendarTask?calendarCheck(e,true):''}
  </div>`;
}
function itemsBetween(from,to,{includeHidden=false}={}){
  const shown=key=>includeHidden||visible(key);
  const items = C.events().filter(e => shown(projectOf(e)) && (!C.isTask(e) || shown('@tasks'))).flatMap(e =>
    C.occurrences(e,from,to).map(eventItem));
  const inView = e => e.start<add(to,1)&&e.end>(e.end.length===10?from:from+'T00:00');
  B.tasks().forEach(t => {
    if (!C.validDate(t.due) || t.due > to || !shown(projectOf(t)) || !shown('@tasks')) return;
    const item=taskItem(t,t.due);
    if (inView(item)) items.push(item);
    if (!t.rep || t.done) return;
    for (let d=B.nextTaskDate(t,t.due), i=0; d && d<=to && i<5000; d=B.nextTaskDate(t,d), i++){
      if (d>=from) items.push(taskItem(t,d,true));
    }
  });
  if (shown('@shad')) for (const p of B.shad.plan){
    for(const [part,slot,placed] of [['web',p.w,p.wp],['hw',p.h,p.hp]]){
      if(!placed||!C.validDate(slot?.date))continue;
      const item=shadItem(p,part);
      if(inView(item))items.push(item);
    }
  }
  if (shown('@phagi')) for (let d=from; d<=to; d=add(d,1)){
    for (const it of B.phxOn(d).filter(x=>!x.shad||x.fix)){
      items.push({kind:'phagi',id:it.id,title:it.t,start:d,end:add(d,1),on:d,proj:'@phagi',done:it.done});
    }
  }
  return items.sort((a,b)=>a.start.localeCompare(b.start)||String(a.title).localeCompare(String(b.title),'ru'));
}
function eachDay(items,from,to){
  const index = new Map();
  for (const item of items){
    const first = C.dateOf(item.start), end = C.dateOf(item.end);
    for (let d = first > from ? first : from; d <= end && d <= to; d = add(d,1)){
      if (d === end && C.minuteOf(item.end) === 0) break;
      if (!index.has(d)) index.set(d,[]);
      index.get(d).push(item);
    }
  }
  return index;
}
const color = proj => proj === '@shad' ? 'blue' : proj === '@phagi' ? 'violet' : B.proj(proj)?.color || 'ink';
const phagiHref = id => B.phagiTask ? B.phagiTask(id,date) : B.PHAGI;
function calendarCheck(e, compact=false){
  const action=e.kind==='task' ? 'toggleTask' : 'acToggleTask';
  return `<button type="button" class="ac-check habit-mark${compact?'':' ac-chip-check'}" data-act="${action}" data-id="${esc(e.id)}" data-on="${esc(e.on)}"
    aria-label="${esc((e.done ? 'Снять отметку · ' : 'Выполнить · ') + e.title)}" aria-pressed="${!!e.done}">${icon('check')}</button>`;
}
B.acts.acToggleTask=async el=>{
  const {id,on}=el.dataset, event=get(id);
  if(!event || !C.isTask(event) || !C.validDate(on)) return;
  const item=C.occurrences(event,on,on).find(e=>e.on===on);
  if(!item) return;
  const workout=C.workout(item);
  if(workout && B.workoutText(workout)){
    if(!await B.confirm('Снять отметку тренировки и удалить её заметку?', 'Снять отметку',true)) return;
    if(C.workout(item)!==workout) return;
  }
  if (C.toggle(item) === false) B.toast('Тренировку можно отметить в день плана');
};
function itemAttrs(e){
  return `data-k="${e.kind}" data-id="${esc(e.id)}" data-on="${esc(e.on)}" data-start="${e.start}" data-end="${e.end}" data-part="${esc(e.part || '')}"`;
}
function actionButton(e){
  if(!hasItemMenu(e))return '';
  const label=esc('Действия · '+(e.title||'Без названия'));
  return `<button type="button" class="ac-card-menu" data-act="acMenu" ${itemAttrs(e)}
    aria-label="${label}" title="${label}" aria-haspopup="dialog">${icon('dots')}</button>`;
}
function chip(e,style='',segment=null,monthDay=''){
  const attrs = itemAttrs(e);
  const timed = !!segment;
  const title = esc(e.title || 'Без названия');
  const interval = timed ? `${e.start.slice(11)}–${e.end.slice(11)}` : '';
  let when=interval;
  if(monthDay){
    if(e.start.length===10) when='Весь день';
    else if(C.dateOf(e.start)===C.dateOf(e.end)) when=e.start.slice(11)+'–'+e.end.slice(11);
    else if(C.dateOf(e.start)===monthDay) when='С '+e.start.slice(11);
    else if(C.dateOf(e.end)===monthDay) when='До '+e.end.slice(11);
    else when='Весь день';
  }
  const tooltip = when ? title+' · '+when : title;
  const task = e.kind==='task' && !e.ghost;
  const movable=task||e.kind==='event'||e.kind==='shad';
  const contents = `${monthDay?`<small class="ac-month-time">${when}</small>`: ''}<span class="ac-title">${title}${e.repeat ? '<span aria-label="Повторяется"> ↻</span>' : ''}</span>${e.kind==='shad'?shadMeta(e):''}${timed ? `<small>${interval}${e.location ? ' · '+esc(e.location) : ''}</small>` : ''}`;
  return `<div class="ac-item c-${esc(color(e.proj))}${timed?' timed':''}${e.done?' done':''}${e.ghost?' ghost':''}" ${attrs} ${style? `style="${style}"` : ''}>
    ${e.calendarTask || task ? calendarCheck(e) : ''}
    ${e.kind==='phagi' ? `<a class="ac-open" href="${esc(phagiHref(e.id))}" title="${tooltip}">${contents}</a>` :
      `<button class="ac-open" data-act="acOpen" ${attrs} title="${tooltip}">${contents}</button>`}
    ${timed && movable && segment.last ? '<span class="ac-resize end" data-resize="end" aria-hidden="true"></span>' : ''}
    ${timed && movable && segment.first ? '<span class="ac-resize start" data-resize="start" aria-hidden="true"></span>' : ''}
    ${movable && (!timed || segment.first) ? '<span class="ac-grab" title="Перенести запись" aria-hidden="true">⠿</span>' : ''}
    ${actionButton(e)}
  </div>`;
}

function monthGrid(d,counts,mini=false){
  const start = B.weekStart(monthStart(d)), month = d.slice(0,7);
  const monthDays = days(start,42), current = today();
  return `<div class="ac-mini ${mini?'mini':''}"><div class="ac-mini-labels">${labels.map(s=>`<span>${s}</span>`).join('')}</div>
    <div class="ac-mini-days">${monthDays.map(x=>{
      const other=x.slice(0,7)!==month;
      if (!mini && other) return '<span></span>';
      const count = counts?.get(x)?.length || 0;
      const label = fmt(x)+(mini?'':', записей: '+count);
      return `<button class="${x===current?'now ':''}${x===date?'selected ':''}${other?'other ':''}${count?'has':''}"
        data-act="${mini?'acPick':'acDay'}" data-d="${x}" title="${esc(label)}" aria-label="${esc(label)}" ${(mini?x===date:x===current)?'aria-current="date"':''}>${+x.slice(8)}</button>`;
    }).join('')}</div></div>`;
}
function sidebar(counts){
  const filters = [...projects(),{id:'@tasks',name:'Задачи'},{id:'@shad',name:'ШАД'},{id:'@phagi',name:'Фаги'}];
  return `<aside class="ac-side" aria-label="Список календарей">
    <div class="ac-mini-title"><b>${monthTitle(date)}</b>
      <button class="icon-btn" data-act="acMiniMove" data-n="-1" aria-label="Предыдущий месяц">${icon('left')}</button>
      <button class="icon-btn" data-act="acMiniMove" data-n="1" aria-label="Следующий месяц">${icon('right')}</button></div>
    ${monthGrid(date,counts,true)}
    <div class="ac-filter-title"><b>Календари</b><button class="icon-btn" data-act="projNew" aria-label="Добавить календарь">${icon('plus')}</button></div>
    ${filters.map(p=>`<div class="ac-filter"><label class="c-${esc(color(p.id))}"><input type="checkbox" data-in="acFilter" data-id="${esc(p.id)}" ${visible(p.id)?'checked':''}>${esc(p.name)}</label>
      ${p.id.startsWith('@')?'':`<button class="icon-btn" data-act="projEdit" data-id="${esc(p.id)}" aria-label="Настроить ${esc(p.name)}">${icon('gear')}</button>`}</div>`).join('')}
    <div class="ac-file-tools">
      <button class="btn ghost sm" data-act="acImport">Импорт .ics</button>
      <button class="btn ghost sm" data-act="acExport">Экспорт .ics</button></div>
  </aside>`;
}
function allDay(ds,byDay){
  const label = allExpanded ? 'Свернуть строку «Весь день»' : 'Развернуть строку «Весь день»';
  return `<div class="ac-all ${allExpanded?'expanded':'compact'}"><button class="ac-axis-label" data-act="acAllToggle"
    aria-expanded="${allExpanded}" aria-label="${label}" title="${label}">Весь день <span aria-hidden="true">${allExpanded?'▴':'▾'}</span></button>
    ${ds.map(d=>{
      const entries=(byDay.get(d)||[]).filter(e=>e.start.length===10);
      return `<div class="ac-allday ${d===today()?'now':''}" data-all="${d}">${allExpanded
        ? entries.map(e=>chip(e)).join('') + `<button class="ac-all-new" data-act="acNewDay" data-d="${d}" aria-label="Добавить на ${esc(fmt(d))}">${icon('plus')}</button>`
        : `<button class="ac-day-count" data-act="acAllToggle" aria-label="${esc(fmt(d))}, дел на весь день: ${entries.length}. Развернуть">${entries.length}</button>`}</div>`;
    }).join('')}</div>`;
}
function layoutTimed(items,d){
  const segments = items.filter(e=>e.start.length>10).map(e=>({e,
    start:C.dateOf(e.start)===d ? C.minuteOf(e.start) : 0,
    end:C.dateOf(e.end)===d ? C.minuteOf(e.end) : C.DAY,
    first:C.dateOf(e.start)===d,last:C.dateOf(e.end)===d || (e.end===add(d,1)+'T00:00')
  })).sort((a,b)=>a.start-b.start||b.end-a.end);
  const groups=[]; let group=null;
  for (const s of segments){
    if (!group || s.start >= group.until){ group={until:0,lanes:[],segments:[]}; groups.push(group); }
    let col=group.lanes.findIndex(t=>t<=s.start);
    if (col<0) col=group.lanes.length;
    const visibleEnd=Math.max(s.end,s.start+minCardMinutes);
    group.lanes[col]=visibleEnd; group.until=Math.max(group.until,visibleEnd); group.segments.push({...s,col});
  }
  return groups.flatMap(g=>g.segments.map(s=>({...s,cols:g.lanes.length})));
}
function timeGrid(ds,byDay){
  return `<div class="ac-time" style="--ac-days:${ds.length};--ac-min-card:${minCardMinutes/60}">
    <div class="ac-sticky">
      <div class="ac-head"><span></span>${ds.map(d=>`<button data-act="acDay" data-d="${d}" class="${d===today()?'now ':''}${d===date?'selected':''}" ${d===date?'aria-current="date"':''}>
        <span>${labels[B.wd(d)]}</span> <b>${+d.slice(8)}</b></button>`).join('')}</div>
      ${allDay(ds,byDay)}
    </div>
    <div class="ac-hours"><div class="ac-axis">${Array.from({length:24},(_,i)=>`<span style="top:${i*100/24}%">${B.pad(i)}:00</span>`).join('')}</div>
      ${ds.map(d=>`<div class="ac-col ${d===today()?'now':''}" data-col="${d}" aria-label="${esc(fmt(d))}">
        ${layoutTimed(byDay.get(d)||[],d).map(s=>{
          const pos=`--top:${s.start/C.DAY*100}%;--span:${(s.end-s.start)/C.DAY*100}%;--left:${s.col/s.cols*100}%;--width:${100/s.cols}%`;
          return chip(s.e,pos,s);
        }).join('')}

      </div>`).join('')}
    </div></div>`;
}
function monthView(ds,byDay){
  const weekPlans=fullMonth && visible('@shad');
  const headings=weekPlans?[...labels,'На неделю']:labels;
  return `<div class="ac-month${fullMonth?' full':''}${weekPlans?' with-week-plans':''}"><div class="ac-month-labels">${headings.map(l=>`<span>${l}</span>`).join('')}</div><div class="ac-month-days">
    ${ds.map((d,i)=>{ const list=byDay.get(d)||[];
      const ws=ds[i-i%7];
      const pool=weekPlans && i%7===6 ? `<section class="ac-week-plan" data-week="${ws}" aria-label="Планы на неделю с ${fmt(ws)}">
        <span class="ac-week-dates">${weekTitle(ws)}</span>${B.shadWeek(ws).map(shadCard).join('')}
      </section>` : '';
      return `<section class="ac-month-day ${d.slice(0,7)!==date.slice(0,7)?'other':''}" data-all="${d}">
        <button data-act="acDay" data-d="${d}" class="${d===today()?'now ':''}${d===date?'selected':''}" ${d===date?'aria-current="date"':''} aria-label="${esc(fmt(d))}">${+d.slice(8)}</button>
        ${(fullMonth?list:list.slice(0,3)).map(e=>chip(e,'',null,fullMonth?d:'')).join('')}
        ${!fullMonth&&list.length>3?`<button class="ac-more" data-act="acDay" data-d="${d}">Ещё ${list.length-3}</button>`:''}
      </section>${pool}`;
    }).join('')}</div></div>`;
}
function yearView(byDay){
  const year = +date.slice(0,4), currentMonth = today().slice(0,7);
  return `<div class="ac-year" aria-label="Обзор ${year} года">${Array.from({length:12},(_,i)=>{
    const d = year+'-'+B.pad(i+1)+'-01';
    const monthLength = new Date(Date.UTC(year,i+1,0)).getUTCDate();
    const dayLabel = monthLength+' '+B.plural(monthLength,'день','дня','дней');
    const month = B.MONF[i];
    return `<section class="ac-year-month" aria-label="${month}, ${dayLabel}" ${currentMonth===d.slice(0,7)?'data-current-month':''}>
      <button class="ac-year-open" data-act="acMonth" data-d="${d}" aria-label="Открыть месяц ${month}">
        <strong>${month}</strong><span>${dayLabel}</span>
      </button>${monthGrid(d,byDay)}</section>`;
  }).join('')}</div>`;
}
function compactDayToolbar(title){
  return `<div class="ac-day-toolbar" role="group" aria-label="Навигация по дням">
    <button class="icon-btn" data-act="acShift" data-n="-1" aria-label="Предыдущий день">${icon('left')}</button>
    <button class="ac-day-date" data-act="acGoto" aria-haspopup="dialog" aria-label="${esc(title)}, выбрать дату">${esc(title)}</button>
    <button class="icon-btn" data-act="acShift" data-n="1" aria-label="Следующий день">${icon('right')}</button>
    <button class="icon-btn ac-day-exit" data-act="acDayFullscreen" aria-label="Выйти из полноэкранного режима" title="Выйти из полноэкранного режима">${icon('shrink')}</button>
  </div>`;
}
function applyCardFont(root){
  root.style.setProperty('--ac-card-font', cardFont+'px');
  root.toggleAttribute('data-compact-cards',cardFont<11);
}
function render(arg){
  if (arg && Object.hasOwn(MODES, arg) && mode !== arg){
    mode = arg; weekFrom = null; weekFraction = 0; scroll = null; scrollLeft = 0; savePrefs();
  }
  if(!androidDay())dayFullscreen=false;
  const [from,to]=ranges(), byDay=eachDay(itemsBetween(from,to),from,to), ds=days(from,diff(from,to)+1);
  const panel=dayFullscreen?{button:'',tray:''}:shadPanel();
  const menuLabel = B.plWide ? 'Показать боковое меню' : 'Скрыть боковое меню';
  const title = mode==='year' ? date.slice(0,4)+' г.' : mode==='day' ? fmt(date)+' '+date.slice(0,4)+' г.' : mode==='week' ? weekTitle(weekFrom||B.weekStart(date)) : monthTitle(date)+' г.';
  const showSide = side && !dayFullscreen;
  const previous = mode==='year'?'Предыдущий год':'Назад', next = mode==='year'?'Следующий год':'Вперёд';
  return `<div class="page planner ac" data-cal-mode="${mode}" ${dayFullscreen?'data-day-fullscreen':''}>
    <div class="ac-shell ${showSide?'with-side':''}">${showSide?sidebar(byDay):''}
      <div class="ac-main">
        ${dayFullscreen?compactDayToolbar(title):`<div class="ac-toolbar">
          <div class="ac-controls"><button class="icon-btn" data-act="acSidebar" aria-label="Список календарей" aria-pressed="${side}">${icon('list')}</button>
            <button class="icon-btn ac-add" data-act="acAdd" aria-label="Добавить запись в календарь" aria-haspopup="menu" title="Добавить (N)">${icon('plus')}</button>
            <button class="icon-btn" data-act="acGoto" aria-label="Перейти к дате" title="Перейти к дате">${icon('cal')}</button>
            <button class="icon-btn" data-act="acSearch" aria-label="Поиск по календарю" title="Поиск по календарю (/)">${icon('search')}</button></div>
          <div class="ac-modes" role="group" aria-label="Вид календаря">${Object.entries(MODES).map(([k,v])=>`<button data-act="acMode" data-v="${k}" aria-pressed="${mode===k}">${v}</button>`).join('')}</div>
          <div class="ac-nav"><button class="icon-btn" data-act="acShift" data-n="-1" aria-label="${previous}">${icon('left')}</button>
            <button class="btn ghost sm" data-act="acToday">Сегодня</button>
            <button class="icon-btn" data-act="acShift" data-n="1" aria-label="${next}">${icon('right')}</button>
            <button class="icon-btn pl-full" data-act="plFull" title="${menuLabel}" aria-label="${menuLabel}" aria-pressed="${!!B.plWide}">${icon(B.plWide?'shrink':'expand')}</button></div>
        </div>
        <div class="ac-heading"><h1>${esc(title)}</h1>
          ${androidDay()?`<button class="btn sm ac-day-expand" type="button" data-act="acDayFullscreen">${icon('expand')} На весь экран</button>`:''}
          ${mode!=='year'||panel.button?`<div class="ac-heading-tools">
            ${mode==='year'?'':`<label class="ac-card-font">Текст карточек
              <select data-in="acCardFont">${cardFontSizes.map(size=>option(size,size+' px',cardFont)).join('')}</select>
            </label>`}
            ${mode==='month'?`<button type="button" class="btn sm ac-month-toggle" data-act="acFullMonth" aria-pressed="${fullMonth}">Полный месяц</button>`:''}
            ${panel.button}
          </div>`:''}
        </div>
        ${panel.tray}`}
        <div class="ac-scroll">${mode==='day'||mode==='week'?timeGrid(ds,byDay):mode==='month'?monthView(ds,byDay):yearView(byDay)}</div>
      </div>
    </div>
  </div>`;
}
function selectDate(d){
  if(!C.validDate(d))return false;
  if(d!==date){date=d; weekFrom=null; weekFraction=0;}
  return true;
}
function change(d,m=mode,reset=false){
  if(!Object.hasOwn(MODES,m)||!selectDate(d))return;
  if(mode!==m||reset){weekFrom=null; weekFraction=0;}
  if(mode!==m && /^#\/calendar\/(day|week|month|year)$/.test(location.hash)){
    history.replaceState(history.state,'','#/calendar/'+m);
  }
  mode=m;
  if (reset){ scroll=null; scrollLeft=0; }
  savePrefs(); B.render(true);
}
function setDayFullscreen(active){
  if(!androidDay() || !B.$('#main > .ac[data-cal-mode="day"]') || dayFullscreen===active)return false;
  scroll=B.$('.ac-scroll')?.scrollTop ?? scroll;
  dayFullscreen=active;
  B.render(true);
  B.$('[data-act="acDayFullscreen"]')?.focus({preventScroll:true});
  return true;
}
B.acts.acDayFullscreen=()=>setDayFullscreen(!dayFullscreen);
window.addEventListener('hashchange',()=>{
  if(!/^#\/calendar(?:\/day)?$/.test(location.hash))dayFullscreen=false;
});
B.acts.acFullMonth=()=>{
  fullMonth=!fullMonth;
  monthScroll=null;
  savePrefs(); B.render(true);
  B.$('[data-act="acFullMonth"]')?.focus({preventScroll:true});
};
B.acts.acAllToggle=()=>{
  allExpanded=!allExpanded;
  savePrefs();
  B.render(true);
  B.$('.ac-axis-label')?.focus({preventScroll:true});
};
B.acts.acSidebar=()=>{side=!side;savePrefs();B.render(true)};
B.acts.acMode=el=>change(date,el.dataset.v,true);
B.acts.acPick=el=>change(el.dataset.d,mode);
B.acts.acDay=el=>change(el.dataset.d,'day',true);
B.acts.acMonth=el=>change(el.dataset.d,'month',true);
B.acts.acToday=()=>change(today(),mode,true);
B.acts.acMiniMove=el=>change(B.addMonth(date,+el.dataset.n));
B.acts.acShift=el=>{
  const n=+el.dataset.n;
  if(mode==='week'){
    const next=add(date,n*7);
    if(!C.validDate(next))return;
    if(weekFrom)weekFrom=add(weekFrom,n*7);
    date=next; weekFraction=0;
    B.render(true);
  }else change(mode==='day'?add(date,n):B.addMonth(date,n*(mode==='year'?12:1)));
};
B.inputs.acFilter=(el,e)=>{
  if(e.type!=='change')return;
  if(el.checked) hidden.delete(el.dataset.id); else hidden.add(el.dataset.id);
  savePrefs(); B.render(true);
};
B.inputs.acCardFont=(el,e)=>{
  if(e.type!=='change' || !cardFontSizes.includes(Number(el.value)))return;
  cardFont=Number(el.value);
  applyCardFont(el.closest('.ac'));
  savePrefs();
};
B.acts.acGoto=()=>{
  B.sheet(`<h2>Перейти к дате</h2><form id="acJump"><label class="field">Дата<input type="date" name="date" value="${date}" required></label>
    <div class="row end"><button class="btn primary" type="submit">Перейти</button></div></form>`);
  B.$('#acJump').addEventListener('submit',e=>{e.preventDefault(); const d=e.target.elements.date.value; if(C.validDate(d)){B.closeSheet();change(d);} });
};
function newDraft(start, end){
  return {start,end,title:'',proj:projects().find(p=>visible(p.id))?.id||'inbox',alerts:[]};
}
function newTimed(d, minute=9*hour, endMinute=minute+hour){
  return newDraft(C.at(d,minute),C.at(d,endMinute));
}
function clickedHour(col,y){
  const bounds=col.getBoundingClientRect();
  const slot=B.clamp(Math.floor((y-bounds.top)*24/bounds.height),0,23);
  return newTimed(col.dataset.col,slot*hour);
}
function newAll(d,end=add(d,1)){ return newDraft(d,end); }
const allDayOf = e => e.start.length===10;
const option=(v,label,selected)=>`<option value="${esc(v)}" ${String(v)===String(selected)?'selected':''}>${esc(label)}</option>`;
const scopeOptions = () => option('one','Только эта запись','one')+option('future','Это и будущие','one')+option('all','Вся серия','one');
function markDraft(e,task){
  document.querySelectorAll('.ac-draft').forEach(el=>el.remove());
  const d=C.dateOf(e.start), all=allDayOf(e);
  const cell=B.$(all?`[data-all="${d}"]`:`[data-col="${d}"]`);
  if(!cell)return;
  const mark=document.createElement('span');
  mark.className='ac-draft '+(all?'all':'timed');
  mark.textContent=e.title||(task?'Новая задача':'Новое событие');
  if(!all){
    const start=C.minuteOf(e.start), end=C.dateOf(e.end)===d?C.minuteOf(e.end):C.DAY;
    mark.style.top=start/C.DAY*100+'%';
    mark.style.height=Math.max(dragStep,end-start)/C.DAY*100+'%';
  }
  cell.append(mark);
}
const editorFields={title:'title',proj:'project',notes:'notes',location:'place',url:'url',alerts:'androidAlert'};
// Keep the shared form beside the visible part of its calendar card.
let refreshEditorAnchor, releaseEditorAnchor;
function anchorEditor(selector){
  releaseEditorAnchor?.();
  const sheet=B.$('#sheet'), scrim=B.$('#scrim');
  const form=sheet.querySelector('form');
  if(!form || !B.$(selector))return;
  const formSelector=form.id?'#'+CSS.escape(form.id):'.ac-shad-editor';
  const margin=12, gap=12;
  let selected;
  function clear(){
    selected?.classList.remove('ac-anchor');
    delete scrim.dataset.acSide;
  }
  function position(){
    if(scrim.hidden || !sheet.querySelector(formSelector)){
      release();return;
    }
    const card=B.$(selector);
    if(selected!==card)clear();
    selected=card;
    if(!card || innerWidth<700){clear();return;}
    card.classList.add('ac-anchor');
    const rect=card.getBoundingClientRect(), sc=card.closest('.ac-scroll');
    if(!sc){clear();return;}
    const bounds=sc.getBoundingClientRect();
    const top=Math.max(0,rect.top,bounds.top,card.closest('[data-col]')?sc.querySelector('.ac-sticky').getBoundingClientRect().bottom:0);
    const bottom=Math.min(innerHeight,rect.bottom,bounds.bottom);
    if(top>=bottom || rect.right<=Math.max(0,bounds.left) || rect.left>=Math.min(innerWidth,bounds.right)){clear();return;}
    const right=innerWidth-rect.right-gap-margin, left=rect.left-gap-margin;
    const side=right>=450 || right>=left?'right':'left';
    const width=Math.min(450,side==='right'?right:left);
    if(width<325){clear();return;}
    scrim.dataset.acSide=side;
    const x=side==='right'?rect.right+gap:rect.left-gap-width;
    scrim.style.setProperty('--ac-editor-width',width+'px');
    scrim.style.setProperty('--ac-editor-x',x+'px');
    const center=(top+bottom)/2, height=sheet.offsetHeight;
    const y=B.clamp(center-height/2,margin,innerHeight-margin-height);
    scrim.style.setProperty('--ac-editor-y',y+'px');
    scrim.style.setProperty('--ac-tip-x',(side==='right'?x:x+width)+'px');
    scrim.style.setProperty('--ac-tip-y',B.clamp(center,y+18,y+height-18)+'px');
  }
  const resize=new ResizeObserver(position);
  const changes=new MutationObserver(position);
  function release(){
    clear();resize.disconnect();changes.disconnect();
    window.removeEventListener('resize',position);
    document.removeEventListener('scroll',onScroll,true);
    releaseEditorAnchor=refreshEditorAnchor=null;
  }
  function onScroll(ev){ if(!sheet.contains(ev.target))position(); }
  releaseEditorAnchor=release;refreshEditorAnchor=position;
  resize.observe(sheet);
  changes.observe(sheet,{childList:true});
  changes.observe(scrim,{attributes:true,attributeFilter:['hidden']});
  window.addEventListener('resize',position);
  document.addEventListener('scroll',onScroll,true);
  position();
}
function plannerRepeat(t){
  if(!t.rep)return null;
  const f=t.rep.f, map={day:'daily',n:'daily',wd:'weekly',week:'weekly','2week':'weekly',month:'monthly',year:'yearly'};
  return map[f]?{freq:map[f],...(t.repUntil?{until:t.repUntil}:{}),every:f==='n'?t.rep.n||1:f==='2week'?2:1,...(f==='wd'?{days:[0,1,2,3,4]}:{})}:null;
}
function plannerEntry(t){
  if(t.calendarEntry)return {...t.calendarEntry,title:t.title,notes:t.notes||'',proj:t.proj};
  const slot=t.due?taskItem(t,t.due):{start:'',end:'',on:''};
  return {...(t.entryExtras||{}),id:C.plannerEventId(t.id),plannerId:t.id,title:t.title,proj:t.proj,notes:t.notes||'',
    type:'task',start:slot.start,end:slot.end,on:slot.on,repeat:plannerRepeat(t),unscheduled:!t.due};
}
function openPlannerTask(id,on){
  const t=B.task(id);
  if(!t || t.deleted)return false;
  const e=plannerEntry(t);
  let occ;
  if(C.validDate(on) && on!==t.due){
    if(t.calendarEntry)occ=C.occurrences(e,on,on).find(x=>x.on===on);
    else if(t.rep && on>t.due && !t.done)occ={...e,...C.move(e,on+e.start.slice(10)),on};
  }
  editor(occ||{...e,on:e.on||C.dateOf(e.start)},t.calendarEntry||e,false,t);
  return true;
}
function formSnapshot(form){
  return JSON.stringify([...new FormData(form)].filter(([name])=>name!=='files').concat(
    [...form.querySelectorAll('[data-sub]')].map(row=>[row.dataset.sub,row.querySelector('[type=text]').value,row.querySelector('[type=checkbox]').checked])
  ));
}
function returnTarget(el){
  if(!el?.dataset?.act)return '';
  const names=['act','id','on','k','part','d','week'];
  return names.filter(k=>el.dataset[k]!==undefined).map(k=>`[data-${k}="${CSS.escape(el.dataset[k])}"]`).join('');
}
function field(name,value){return `name="${name}" value="${esc(value??'')}"`;}
function taskDetails(details,absoluteReminder){
  const sub=(s={})=>`<div class="ac-sub" data-sub="${esc(s.id||'')}"><input type="checkbox" aria-label="Шаг выполнен" ${s.done?'checked':''}><input type="text" aria-label="Название шага" value="${esc(s.t||'')}" maxlength="1000"><button class="icon-btn sm" type="button" data-remove-sub aria-label="Убрать шаг">${icon('x')}</button></div>`;
  const color=details.color||'';
  return `<div class="ac-task-fields"><div class="ac-edit-row">
    <label class="field">Важность<select name="priority">${[1,2,3,4].map(n=>option(n,B.PRI[n],details.pri||4)).join('')}</select></label>
    <label class="field">Цвет<select name="taskColor">${option('','Цвет календаря',color)}${B.TCOLORS.map(([v,,label])=>option(v,label,color)).join('')}${color && !B.TCOLORS.some(([v])=>v===color)?option(color,color,color):''}</select></label></div>
    <label class="entry-check"><input type="checkbox" name="taskBig" ${details.big?'checked':''}> Большое дело</label>
    <label class="entry-check"><input type="checkbox" name="taskDeadline" ${details.dl?'checked':''}> Дедлайн</label>
    ${absoluteReminder?`<label class="field">Напомнить в<input type="datetime-local" ${field('absoluteReminder',details.remind?.at || '')}></label>`:''}
    <fieldset class="ac-subtasks"><legend>Подзадачи</legend><div data-subs>${(details.subs||[]).map(sub).join('')}</div><button type="button" class="btn ghost sm" data-add-sub>Добавить шаг</button><template>${sub()}</template></fieldset>
    ${(details.postpones||[]).length?`<details><summary>История переносов</summary>${details.postpones.map(p=>`<p>${esc(p.from||'Без даты')} → ${esc(p.to||'Без даты')} ${esc(p.why||'')}</p>`).join('')}</details>`:''}</div>`;
}
function readTaskDetails(form,previous){
  const rows=[...form.querySelectorAll('[data-sub]')], subs=[];
  for(const row of rows){
    const old=(previous.subs||[]).find(s=>s.id===row.dataset.sub), title=row.querySelector('[type=text]').value.trim();
    if(!title)continue;
    const done=row.querySelector('[type=checkbox]').checked;
    subs.push({...old,id:old?.id||row.dataset.sub,t:title,done,...(done!==!!old?.done?{doneAt:done?Date.now():null}:{})});
  }
  const f=form.elements, patch={};
  if(f.taskBig.checked!==!!previous.big)patch.big=f.taskBig.checked;
  if(f.taskDeadline.checked!==!!previous.dl)patch.dl=f.taskDeadline.checked;
  if(Number(f.priority.value)!==(previous.pri||4))patch.pri=Number(f.priority.value);
  if(f.taskColor.value!==(previous.color||''))patch.color=f.taskColor.value;
  if(JSON.stringify(subs)!==JSON.stringify(previous.subs||[]))patch.subs=subs;
  if(f.absoluteReminder && f.absoluteReminder.value!==(previous.remind?.at||''))patch.remind=f.absoluteReminder.value?{at:f.absoluteReminder.value}:null;
  return patch;
}
function plannerAttachments(planner){
  if(!planner)return '';
  return B.list('f_').filter(f=>f.task===planner.id).map(f=>{
    const link=/^https?:\/\//i.test(f.url||'')?f.url:typeof f.data==='string' && /^data:/i.test(f.data) && !/^data:text\/html/i.test(f.data)?f.data:'';
    return `<div class="ac-attachment">${link?`<a ${f.url?'target="_blank" rel="noopener noreferrer"':`download="${esc(f.name)}"`} href="${esc(link)}">${esc(f.name||'Файл')}</a>`:esc(f.name||'Файл')}<label><input type="checkbox" name="detachPlanner" value="${esc(f.id)}"> Убрать</label></div>`;
  }).join('');
}
function editor(e, original=null, selected=false, owner=null){
  const task=C.isTask(e);
  const keepDay=original&&protectedEntry(original);
  const planner=owner || (original?.plannerId?B.task(original.plannerId):null);
  const details=planner || e.taskDetails || {};
  const predicted=!!planner && !planner.calendarEntry && !!planner.rep && e.on!==planner.due && !!e.on;
  const undated=!e.start, focusOrigin=document.activeElement;
  const sourceScreen=location.hash;
  editContext={e,original,task,selected,planner,details,predicted,type:null};
  const ctx=editContext;
  ctx.returnSelector=returnTarget(focusOrigin);
  const r=e.repeat||{}, active=!!r.freq, spanStart=C.dateOf(e.start);
  const monthly = r.freq==='monthly'||r.freq==='yearly', pattern = r.days?.length&&monthly?'weekdays':'dates';
  const allDay=undated?e.undatedSlot?.start?.length!==16:allDayOf(e);
  const form=B.entryEditor({
    id:'acEditor', classes:'ac-editor', title:e.title, notes:e.notes, project:e.proj || projectOf(e),
    heading:task?'Задача':'Событие', placeholder:task?'Новая задача':'Новое событие', titleAttrs:'maxlength="240" autofocus', noteAttrs:'maxlength="10000"',
    types:`<div class="ac-modes ac-types" role="group" aria-label="Тип записи"><button type="button" data-act="acType" data-v="event" aria-pressed="${!task}">Событие</button><button type="button" data-act="acType" data-v="task" aria-pressed="${task}">Задача</button></div>`,
    schedule:`<label class="field">Начало<input type="${allDay?'date':'datetime-local'}" name="startAt" value="${esc(e.start)}" ${undated?'disabled':'required'}></label>
      <label class="field">Конец<input type="${allDay?'date':'datetime-local'}" name="endAt" value="${esc(e.end && allDay?add(e.end,-1):e.end)}" ${undated?'disabled':'required'}></label>
      <label class="entry-check"><input type="checkbox" name="allDay" ${allDay?'checked':''} ${undated?'disabled':''}> Весь день</label>
      <label class="entry-check"><input type="checkbox" name="undated" ${undated?'checked':''}> Без даты</label>`,
    scope:original?.repeat && (!planner || planner.calendarEntry || predicted)?`<label class="field">Изменить<select name="scope">${scopeOptions()}</select></label>`:'',
    extraClass:'ac-extra', details:`
      ${taskDetails(details,!!planner || !!e.reminderDraft)}
      ${B.eventAlerts.field(e)}
      <label class="field">Повтор<select name="frequency">${option('','Никогда',r.freq||'')}${Object.entries(FREQ).map(([k,v])=>option(k,v,r.freq)).join('')}</select></label>
      <div class="ac-repeat" ${active?'':'hidden'}>
        <div class="ac-edit-row">
          <label class="field">Интервал<input type="number" name="every" value="${r.every||1}" min="1" max="365"></label>
          <label class="field">Конец повтора<select name="repeatEnd">${option('','Никогда','')}${option('until','В дату',r.until?'until':'')}${option('count','После N событий',r.count?'count':'')}</select></label>
        </div>
        <div class="ac-month-pattern" ${monthly?'':'hidden'}>
          <label class="field">По какому правилу<select name="monthPattern">${option('dates','По числам месяца',pattern)}${option('weekdays','По дням недели',pattern)}</select></label>
          <label class="field ac-month-dates" ${pattern==='dates'?'':'hidden'}>Числа месяца<input name="monthDays" placeholder="Например, 1, 15, −1" value="${esc((r.monthDays||[]).join(', '))}"><small>−1 означает последний день. Пусто — число начала.</small></label>
          <label class="field ac-month-position" ${pattern==='weekdays'?'':'hidden'}>Порядок<select name="position">
            ${[[0,'Каждый'],[1,'Первый'],[2,'Второй'],[3,'Третий'],[4,'Четвёртый'],[5,'Пятый'],[-1,'Последний'],[-2,'Предпоследний']].map(([v,l])=>option(v,l,r.pos||0)).join('')}</select></label>
        </div>
        <fieldset class="ac-weekdays" ${r.freq==='weekly'||pattern==='weekdays'?'':'hidden'}><legend>Дни недели</legend>
          ${labels.map((l,i)=>`<label><input type="checkbox" name="weekdays" value="${i}" ${(r.days?.length?r.days:[B.wd(spanStart||date)]).includes(i)?'checked':''}>${l}</label>`).join('')}</fieldset>
        <label class="field ac-repeat-date" ${r.until?'':'hidden'}>Последняя дата<input type="date" name="until" value="${r.until||''}"></label>
        <label class="field ac-repeat-count" ${r.count?'':'hidden'}>Число событий<input type="number" name="count" value="${r.count||10}" min="1" max="10000"></label>
      </div>
      <label class="field">Место<input name="place" value="${esc(e.location||'')}" maxlength="240"></label>
      <label class="field">Ссылка<input name="url" type="url" value="${esc(e.url||'')}" placeholder="https://"></label>
      ${/^https?:\/\//i.test(e.url||'')?`<a class="link" href="${esc(e.url)}" target="_blank" rel="noopener noreferrer">Открыть ссылку</a>`:''}
      <label class="field">Вложения<input type="file" name="files" multiple><small>До 700 КБ на файл, фотографии сжимаются.</small></label>
      ${(e.attachments||[]).map(getFile).filter(f=>f?.data?.startsWith('data:')).map(f=>
        `<div class="ac-attachment"><a href="${esc(f.data)}" download="${esc(f.name)}">${esc(f.name)}</a>
          <label><input type="checkbox" name="detach" value="${esc(f.id)}"> Убрать</label></div>`).join('')}
      ${plannerAttachments(planner)}
      ${original && task && !predicted?`<button type="button" class="btn ghost sm" data-entry-complete>${(planner&&!planner.calendarEntry?planner.done:C.done({...e,on:e.on||C.dateOf(e.start)}))?'Вернуть в работу':'Отметить выполненной'}</button>`:''}
      ${keepDay?'<button type="button" class="btn danger ghost sm" data-act="acDelete">Удалить запись…</button>':''}`,
    actions:original?`<div class="row">${keepDay
        ? (allDay?'':'<button type="button" class="btn ghost sm" data-act="acEditorUntime">Убрать время</button>')
        : '<button type="button" class="btn danger ghost sm" data-act="acDelete">Удалить</button>'}<button type="button" class="btn ghost sm" data-act="acDuplicate">Дублировать</button></div>`:''
  },()=>{
    editContext=null;
    document.querySelectorAll('.ac-draft').forEach(el=>el.remove());
  },()=>{
    if(location.hash!==sourceScreen)return;
    const target=focusOrigin?.isConnected && focusOrigin!==document.body?focusOrigin:ctx.returnSelector && B.$(ctx.returnSelector);
    target?.focus?.({preventScroll:true});
  });
  editContext.initialValues=Object.fromEntries(Object.entries(editorFields).map(([key,name])=>[key,form.elements[name].value]));
  form.querySelector('.ac-task-fields').hidden=!task;
  if(e.reminderDraft){ctx.suggestedReminder=e.reminderDraft;form.elements.absoluteReminder.value=e.reminderDraft;form.querySelector('.entry-extra').open=true;}
  ctx.snapshot=formSnapshot(form);
  form.addEventListener('click',ev=>{
    const btn=ev.target.closest('button');
    if(!btn)return;
    if(btn.hasAttribute('data-add-sub')){
      const box=form.querySelector('[data-subs]'), fragment=form.querySelector('.ac-subtasks template').content.cloneNode(true);
      fragment.firstElementChild.dataset.sub=B.uid();box.append(fragment);box.lastElementChild.querySelector('[type=text]').focus();
    }else if(btn.hasAttribute('data-remove-sub'))btn.closest('[data-sub]').remove();
    else if(btn.hasAttribute('data-entry-complete')){
      const checked=planner&&!planner.calendarEntry ? B.task(planner.id)?.done : C.done({...e,on:e.on||C.dateOf(e.start)});
      B.historyStep(()=>{
        if(planner&&!planner.calendarEntry)B.setDone(B.task(planner.id),!checked);
        else C.toggle({...e,on:e.on||C.dateOf(e.start)||C.dateOf(e.undatedSlot?.start||'')});
      });
      btn.textContent=checked?'Отметить выполненной':'Вернуть в работу';
    }
  });
  if(selected){
    markDraft(e,task);
    anchorEditor('.ac .ac-draft');
  }
  form.addEventListener('change',ev=>{
    const f=form.elements;
    if(e.reminderDraft && ev.target===f.startAt && f.absoluteReminder.value===ctx.suggestedReminder){
      ctx.suggestedReminder=C.dateOf(f.startAt.value)+'T'+(f.startAt.value.slice(11)||'09:00');
      if(C.valid(ctx.suggestedReminder))f.absoluteReminder.value=ctx.suggestedReminder;
    }
    if(ev.target===f.frequency||ev.target.closest('.ac-repeat')) editContext.repeatEdited=true;
    if(ev.target===f.undated){
      const parked=f.undated.checked;
      f.startAt.disabled=f.endAt.disabled=f.allDay.disabled=parked;
      f.startAt.required=f.endAt.required=!parked;
      if(!parked && !f.startAt.value){
        const saved=e.undatedSlot, start=saved?date+saved.start.slice(10):date;
        const end=saved?C.move(saved,start).end:add(start,1);
        f.allDay.checked=start.length===10; f.startAt.type=f.endAt.type=f.allDay.checked?'date':'datetime-local';
        f.startAt.value=start;f.endAt.value=f.allDay.checked?add(end,-1):end;
      }
    }
    if(ev.target===f.allDay){
      let start=f.startAt.value || e.start, end=f.endAt.value || e.end;
      if (f.allDay.checked){
        editContext.hours=[start.slice(11),end.slice(11)];
        start=C.dateOf(start);
        end=end.endsWith('T00:00') && C.dateOf(end)>start ? add(C.dateOf(end),-1) : C.dateOf(end);
      }else{
        const [from,to]=editContext.hours || ['09:00','10:00'];
        start=C.dateOf(start)+'T'+from;
        end=C.dateOf(end)+'T'+to;
        if(end<=start || to==='00:00')end=C.shifted(end,1);
      }
      f.startAt.type=f.endAt.type=f.allDay.checked?'date':'datetime-local';
      f.startAt.value=start; f.endAt.value=end;
    }
    form.querySelector('.ac-repeat').hidden=!f.frequency.value;
    const m=f.frequency.value==='monthly'||f.frequency.value==='yearly', w=f.monthPattern.value==='weekdays';
    form.querySelector('.ac-month-pattern').hidden=!m;
    form.querySelector('.ac-month-dates').hidden=w;
    form.querySelector('.ac-month-position').hidden=!w;
    form.querySelector('.ac-weekdays').hidden=f.frequency.value!=='weekly'&&!(m&&w);
    form.querySelector('.ac-repeat-date').hidden=f.repeatEnd.value!=='until';
    form.querySelector('.ac-repeat-count').hidden=f.repeatEnd.value!=='count';
  });
  form.addEventListener('submit',ev=>{ev.preventDefault();submitEditor(form);});
}
function draftFrom(form,ctx){
  const f=form.elements, undated=f.undated?.checked, start=undated?'':f.startAt.value;
  const end=undated?'':f.allDay.checked && C.validDate(f.endAt.value)?add(f.endAt.value,1):f.endAt.value;
  if (!undated && (!C.valid(start)||!C.valid(end)||end<=start)) throw Error('Конец должен быть позже начала.');
  const draft={plannerOrigin:ctx.original?plannerOrigin(ctx.original):'personal',title:f.title.value.trim(),proj:f.project.value||'inbox',start,end,notes:f.notes.value.trim()};
  if (!draft.title) throw Error('Введи название.');
  const freq=f.frequency.value, until=f.repeatEnd.value==='until'?f.until.value:'';
  if (freq && f.repeatEnd.value==='until' && (!C.validDate(until)||until<C.dateOf(start))) throw Error('Выбери дату окончания повтора после начала.');
  if (f.url.value && !/^https?:\/\//i.test(f.url.value)) throw Error('Ссылка должна начинаться с http:// или https://.');
  const m=freq==='monthly'||freq==='yearly', weekdays=m&&f.monthPattern.value==='weekdays';
  const monthDays=m&&!weekdays&&f.monthDays.value.trim()?f.monthDays.value.replace(/−/g,'-').split(',').map(Number):[];
  if(monthDays.some(n=>!Number.isInteger(n)||!n||Math.abs(n)>31)) throw Error('Числа месяца должны быть от 1 до 31, отрицательные считаются с конца.');
  const weekDays=freq==='weekly'||weekdays?Array.from(f.weekdays).filter(x=>x.checked).map(x=>Number(x.value)):[];
  if(weekdays&&!weekDays.length) throw Error('Выбери хотя бы один день недели.');
  const repeat=freq?{freq,every:Number(f.every.value)||1,until,count:f.repeatEnd.value==='count'?Number(f.count.value)||1:0,
    days:weekDays,monthDays,pos:weekdays?Number(f.position.value):0,
    month:freq==='yearly'&&monthDays.length+weekDays.length ? Number(start.slice(5,7)) : 0}:null;
  const activity = ctx.e.activity === 'gym' || C.isGym(ctx.e) || C.isGym(draft) ? 'gym' : '';
  const type = ctx.type || ctx.e.type || (activity ? 'task' : 'event');
  return {...draft,type,activity,...(ctx.e.sportPlan === true ? {sportPlan:true} : {}),habitId:ctx.e.habitId||'',
    repeat:ctx.original&&!ctx.repeatEdited?ctx.e.repeat||null:repeat,location:f.place.value.trim(),url:f.url.value.trim(),
    alerts:B.eventAlerts.read(f.androidAlert,ctx.e)};
}
function writeOccurrence(original, on, draft, scope){
  const fresh=get(original.id);
  if (!fresh) return;
  if(!draft.start || !fresh.start){
    const prior=fresh.undatedSlot || (fresh.start?{start:original.start,end:original.end}:null);
    if(!draft.start && fresh.start && fresh.repeat){
      if(scope!=='one')throw Error('Для переноса без даты выбери одно вхождение серии.');
      const occ=C.occurrences(fresh,on,on).find(x=>x.on===on);
      if(!occ)throw Error('Вхождение уже изменилось.');
      const single=writeOccurrence(fresh,on,{...draft,start:occ.start,end:occ.end},'one');
      save({...single,start:'',end:'',undatedSlot:{start:occ.start,end:occ.end}});
      return;
    }
    const next={...fresh,...draft};
    if(!next.start){
      if(prior)next.undatedSlot=prior;
      else next.unscheduled=true;
    }else{
      delete next.unscheduled;delete next.undatedSlot;
    }
    save(next);
    if(prior && next.start)C.moveCompletions(fresh,next,C.dateOf(prior.start),diff(C.dateOf(prior.start),C.dateOf(next.start)),true);
    return;
  }
  const delta=diff(on,C.dateOf(draft.start));
  if (!fresh.repeat){
    const next={...fresh,...draft};
    delete next.undatedSlot;
    save(next);
    C.moveCompletions(fresh,next,on,delta,true);
    return;
  }
  if(scope==='one'){
    save({...fresh,skip:[...new Set([...(fresh.skip||[]),on])]});
    const next={...draft,id:B.uid(),repeat:null,skip:[],seriesId:fresh.id,seriesOn:on,boardCardId:C.boardCardId(fresh,on)};
    delete next.plannerId;
    save(next);
    C.moveCompletions(fresh,next,on,delta,true);
    return next;
  }
  const first=C.dateOf(fresh.start);
  const repeat=draft.repeat?{...draft.repeat}:null;
  const boardDayShift=(fresh.boardDayShift || 0)+delta;
  const except=(fresh.skip||[]).filter(d=>scope!=='future'||d>=on).map(d=>add(d,delta));
  if(scope==='future'&&on>first){
    if(repeat?.count && repeat.count===fresh.repeat.count) repeat.count=Math.max(1,repeat.count-C.countBefore(fresh,on));
    save(C.previousOccurrences(fresh,on));
    const id=B.uid();
    const board=repeat?{boardSeriesId:fresh.boardSeriesId || fresh.id,boardDayShift}:{boardCardId:C.boardCardId(fresh,on)};
    const next={...draft,id,repeat,skip:except,...board};
    delete next.plannerId;
    save(next);
    C.moveCompletions(fresh,next,on,delta);
    C.allEvents().filter(e=>e.seriesId===fresh.id&&e.seriesOn>=on).forEach(e=>save({...e,seriesId:id,seriesOn:add(e.seriesOn,delta)}));
    return;
  }
  const offset=diff(on,first);
  const next={...fresh,...draft,start:C.shifted(draft.start,offset),end:C.shifted(draft.end,offset),repeat,skip:except};
  if(repeat && delta)next.boardDayShift=boardDayShift;
  if(!repeat)next.boardCardId=C.boardCardId(fresh,first);
  save(next);
  C.moveCompletions(fresh,next,first,delta);
  if (delta) C.allEvents().filter(e=>e.seriesId===fresh.id).forEach(e=>save({...e,seriesOn:add(e.seriesOn,delta)}));
}
// Reuse the latest source record when another device wrote during editing.
function mergeEditorFields(ctx, form, draft){
  const old=ctx.original, latest=ctx.planner && B.task(ctx.planner.id);
  if(ctx.planner && (!latest || latest.deleted))throw Error('Задача удалена на другом устройстве.');
  const fresh=latest?plannerEntry(latest):get(old.id);
  if(ctx.planner && !!latest.calendarEntry!==!!ctx.planner.calendarEntry)throw Error('Тип записи изменился. Открой её заново.');
  if(!fresh)throw Error('Запись удалена на другом устройстве. Закрой карточку, чтобы обновить список.');
  const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
  const conflict=()=>{throw Error('Эти параметры изменены на другом устройстве. Открой запись заново перед сохранением.');};
  // Old non-recurring entries may omit either field. JSONB may reorder rule keys.
  const ruleKeys=new Set([...Object.keys(old.repeat||{}),...Object.keys(fresh.repeat||{})]);
  const ruleChanged=[...ruleKeys].some(key=>!same(old.repeat?.[key],fresh.repeat?.[key]));
  if(fresh.start!==old.start || fresh.end!==old.end || !same(fresh.undatedSlot,old.undatedSlot) || ruleChanged || !same(fresh.skip||[],old.skip||[]))conflict();
  for(const [key,name] of Object.entries(editorFields)){
    if(same(fresh[key],old[key]))continue;
    if(form.elements[name].value===ctx.initialValues[key])draft[key]=fresh[key];
    else if(!same(fresh[key],draft[key]))conflict();
  }
  for(const key of ['type','habitId','activity','plannerOrigin']){
    if(same(fresh[key],old[key]))continue;
    if(key==='type' && ctx.type && ctx.type!==fresh.type)conflict();
    draft[key]=fresh[key];
  }
  return fresh;
}
function updatePlannerSchedule(t,draft,previous){
  const due=C.dateOf(draft.start), time=draft.start.slice(11);
  const next={...t,title:draft.title,notes:draft.notes,proj:draft.proj,due,time};
  if(time && (!previous || previous.start!==draft.start || previous.end!==draft.end))next.est=C.span(draft.start,draft.end);
  if(t.due && t.due!==due && !t.done && (!due || due>t.due))
    next.postpones=[...(t.postpones||[]),{from:t.due,to:due,why:'',at:Date.now()}];
  if(t.due && due && t.due!==due && t.remind?.at)
    next.remind={...t.remind,at:C.shifted(t.remind.at,diff(t.due,due))};
  return next;
}
function plannerFormat(ctx,draft){
  if(draft.type!=='task' || draft.habitId || draft.activity || draft.alerts.length)return false;
  if(draft.repeat && (!ctx.planner || ctx.repeatEdited || ctx.planner.calendarEntry))return false;
  return !draft.start || !allDayOf(draft) || draft.end===add(draft.start,1);
}
function savePlannerDraft(ctx,draft,patch,asPlanner){
  const t=ctx.planner?B.task(ctx.planner.id):B.newTask({});
  const next={...updatePlannerSchedule(t,draft,ctx.original),...(!ctx.original?ctx.e.taskDetails:{}),...patch};
  if(asPlanner){
    if(ctx.repeatEdited)next.rep=null;
    delete next.calendarEntry;
    const extras={location:draft.location,url:draft.url,attachments:draft.attachments};
    if(extras.location||extras.url||extras.attachments.length)next.entryExtras=extras;
    else delete next.entryExtras;
  }else{
    const id=C.plannerEventId(t.id);
    next.calendarEntry={...t.calendarEntry,...draft,id,plannerId:t.id,skip:t.calendarEntry?.skip||[]};
    if(!ctx.repeatEdited && !t.calendarEntry && t.rep){
      next.calendarEntry.skip=[...(t.repSkip||[])];
      // Completed planner repeats own a separately materialized successor.
      if(t.done || t.repNext)next.calendarEntry.repeat=null;
    }
    if(!draft.start){
      next.calendarEntry.unscheduled=true;
      if(ctx.e.start)next.calendarEntry.undatedSlot={start:ctx.e.start,end:ctx.e.end};
    }
  }
  B.saveTask(next);
}
async function submitEditor(form){
  const ctx=editContext, submit=form.querySelector('button[type=submit]');
  if(!ctx || submit.disabled)return;
  submit.disabled=true;
  try{
    const f=form.elements;
    if(ctx.original && !ctx.type && !f.files.files.length && formSnapshot(form)===ctx.snapshot){B.closeSheet();return;}
    const draft=draftFrom(form,ctx);
    const files=[];
    for(const file of f.files.files){
      const fileData=await B.readPlannerFile(file).catch(()=>{throw Error('Не удалось прикрепить «'+file.name+'». Для файлов больше 700 КБ используй ссылку.');});
      if(fileData.data.length>850000)throw Error('Вложение слишком большое. Прикрепи ссылку.');
      files.push({...fileData,id:B.uid(),name:file.name});
    }
    if(editContext!==ctx || !form.isConnected)return;
    const source=ctx.original?mergeEditorFields(ctx,form,draft):ctx.e;
    const latest=ctx.planner?B.task(ctx.planner.id):source.taskDetails||{};
    const patch=readTaskDetails(form,ctx.details);
    for(const name of Object.keys(patch)){
      if(JSON.stringify(latest[name])!==JSON.stringify(ctx.details[name]) && JSON.stringify(latest[name])!==JSON.stringify(patch[name]))
        throw Error('Эти параметры задачи изменены на другом устройстве. Открой запись заново.');
    }
    if(files.length && B.lsSize()+files.reduce((sum,file)=>sum+file.data.length,0)>4.3e6)throw Error('В браузере мало места для вложений. Прикрепи ссылку.');
    const removed=[...form.querySelectorAll('[name=detach]:checked')].map(el=>el.value);
    draft.attachments=(source.attachments||[]).filter(id=>!removed.includes(id)).concat(files.map(file=>file.id));
    const scope=f.scope?.value || 'all';
    if(!draft.start && source.repeat && source.start && scope!=='one' && (!ctx.planner || ctx.planner.calendarEntry))
      throw Error('Для переноса без даты выбери одно вхождение серии.');
    if(ctx.e.reminderDraft && !f.absoluteReminder.value && !draft.alerts.length)throw Error('Укажи время напоминания.');
    const asPlanner=plannerFormat(ctx,draft);
    const newPlanner=!ctx.original && (ctx.e.reminderDraft || ctx.e.duplicatePlanner || (asPlanner && !draft.location && !draft.url && !draft.attachments.length));
    B.historyStep(()=>{
      files.forEach(file=>B.put('ef_'+file.id,file));
      if(ctx.predicted){
        const root=plannerEntry(latest);
        const id=C.plannerEventId(latest.id);
        const series={...root,id,plannerId:latest.id,skip:[...(latest.repSkip||[])]};
        B.saveTask({...latest,calendarEntry:series});
        if(scope==='all'){
          if(Object.keys(patch).length)B.saveTask({...B.task(latest.id),...patch});
        }else{
          draft.taskDetails={pri:latest.pri,color:latest.color,big:latest.big,dl:latest.dl,subs:latest.subs||[],...patch};
        }
        writeOccurrence(series,ctx.e.on,draft,scope);
      }else if((ctx.planner && (!ctx.planner.calendarEntry || (asPlanner && !ctx.original.repeat))) || newPlanner){
        savePlannerDraft(ctx,draft,patch,asPlanner);
      }else{
        if(ctx.planner && Object.keys(patch).length)B.saveTask({...latest,...patch});
        if(!ctx.planner && (Object.keys(patch).length || source.taskDetails))draft.taskDetails={...latest,...patch};
        if(ctx.original)writeOccurrence(ctx.original,ctx.e.on,draft,scope);
        else save({...draft,id:B.uid(),skip:[],...(!draft.start?{unscheduled:true}:{})});
      }
      for(const input of form.querySelectorAll('[name=detachPlanner]:checked')){
        const file=B.get('f_'+input.value);
        if(file && file.task===ctx.planner?.id)B.put('f_'+file.id,null);
      }
      pruneFiles(removed);
    });
    B.persistLocal();
    if((f.androidAlert.value && f.androidAlert.value!==f.androidAlert.dataset.current) || patch.remind?.at)B.eventAlerts.enable();
    B.closeSheet();B.render(true);
    B.toast(draft.type==='task'?'Задача сохранена':'Событие сохранено');
  }catch(error){const message=form.querySelector('.ac-error');message.textContent=error.message;message.hidden=false;}
  finally{submit.disabled=false;}
}
B.acts.acType=el=>{
  if(!editContext) return;
  editContext.type=el.dataset.v===(C.isTask(editContext.e)?'task':'event')?null:el.dataset.v;
  editContext.task=el.dataset.v==='task';
  const form=el.closest('form');
  form.querySelectorAll('[data-act="acType"]').forEach(btn=>btn.setAttribute('aria-pressed',btn===el));
  form.querySelector('.ac-task-fields').hidden=!editContext.task;
  form.querySelector('.entry-head h2').textContent=editContext.task?'Задача':'Событие';
  form.elements.title.placeholder=editContext.task?'Новая задача':'Новое событие';
  if(editContext.selected){
    markDraft({...editContext.e,title:form.elements.title.value},editContext.task);
    refreshEditorAnchor?.();
  }
};
// Only keep the transient menu while its calendar view is mounted.
let dismissCreate;
function createMenu(draft,anchor,point,includeReminder=false){
  dismissCreate?.();
  const menu=document.createElement('div');
  menu.className='ac-create-menu';
  menu.setAttribute('role','menu');
  menu.setAttribute('aria-label','Добавить запись');
  const timed=draft.start.length>10;
  const interval=timed?draft.start.slice(11)+'–'+draft.end.slice(11):'Весь день';
  if(timed && anchor.matches('[data-col]'))markDraft({...draft,title:interval},false);
  menu.innerHTML=`<p>${esc(fmt(C.dateOf(draft.start)))} · ${interval}</p>
    <button type="button" role="menuitem" data-kind="event">${icon('cal')}Событие</button>
    <button type="button" role="menuitem" data-kind="task">${icon('list')}Задача</button>
    ${includeReminder?`<button type="button" role="menuitem" data-kind="reminder">${icon('bell')}Напоминание</button>`:''}`;
  document.body.append(menu);
  const rect=anchor.getBoundingClientRect(), x=point?.x??rect.left, y=point?.y??rect.bottom;
  menu.style.left=B.clamp(x,6,innerWidth-menu.offsetWidth-6)+'px';
  menu.style.top=(y+menu.offsetHeight+6<=innerHeight?y:B.clamp((point?.y??rect.top)-menu.offsetHeight,6,innerHeight-menu.offsetHeight-6))+'px';
  const items=[...menu.querySelectorAll('button')];
  const listeners=new AbortController(), opts={capture:true,signal:listeners.signal};
  const dismiss=(restore=false)=>{
    listeners.abort();menu.remove();dismissCreate=null;
    anchor.querySelector('.ac-draft')?.remove();
    if(restore && anchor.isConnected){
      const target=anchor.matches('button,[tabindex]')?anchor:anchor.closest('.ac')?.querySelector('.ac-add');
      target?.focus({preventScroll:true});
    }
  };
  dismissCreate=dismiss;
  document.addEventListener('pointerdown',ev=>{if(!menu.contains(ev.target))dismiss();},opts);
  window.addEventListener('resize',()=>dismiss(),opts);
  window.addEventListener('blur',()=>dismiss(),{signal:listeners.signal});
  window.addEventListener('hashchange',()=>dismiss(),opts);
  document.addEventListener('scroll',()=>{
    const current=anchor.getBoundingClientRect();
    if(!anchor.isConnected || Math.abs(current.top-rect.top)>1 || Math.abs(current.left-rect.left)>1)dismiss();
  },opts);
  menu.addEventListener('keydown',ev=>{
    ev.stopPropagation();
    if(ev.key==='Tab'){dismiss(true);return;}
    if(ev.key==='Escape'){ev.preventDefault();dismiss(true);return;}
    if(['ArrowUp','ArrowDown','Home','End'].includes(ev.key)){
      ev.preventDefault();
      const index=items.indexOf(document.activeElement);
      const step=ev.key==='ArrowUp'?-1:1;
      items[ev.key==='Home'?0:ev.key==='End'?items.length-1:(index+step+items.length)%items.length]?.focus();
    }
  });
  menu.addEventListener('click',ev=>{
    const choice=ev.target.closest('button');
    if(!choice)return;
    dismiss();
    if(choice.dataset.kind==='reminder')B.newTaskReminder(draft.start,draft.end);
    else editor({...draft,type:choice.dataset.kind},null,true);
  });
  items[0].focus({preventScroll:true});
}
B.acts.acAdd=el=>createMenu(newTimed(date),el?.getBoundingClientRect?el:B.$('.ac-add'),null,true);
B.acts.acNewDay=el=>createMenu(newAll(el.dataset.d),el,null,true);
function fromNode(el){
  const {k,id,on,start,end,part}=el.dataset;
  return {kind:k,id,on,start,end,part};
}
B.acts.acOpen=el=>{
  const x=fromNode(el);
  const dayCell=el.closest?.('[data-col],[data-all]');
  const daySelector=dayCell?.dataset.col ? `[data-col="${dayCell.dataset.col}"] ` :
    dayCell?.dataset.all ? `[data-all="${dayCell.dataset.all}"] ` : '';
  const anchor=`.ac ${daySelector}.ac-item[data-k="${CSS.escape(x.kind)}"][data-id="${CSS.escape(x.id)}"][data-on="${CSS.escape(x.on)}"][data-part="${CSS.escape(x.part || '')}"]`;
  if(x.kind==='task') openPlannerTask(x.id,x.on);
  else if(x.kind==='shad') shadEditor(x.id,x.part);
  else {
    const e=get(x.id);
    if(e)editor({...e,start:x.start,end:x.end,on:x.on},e);
  }
  if(B.$(anchor)){if(editContext)editContext.returnSelector=anchor+' .ac-open';anchorEditor(anchor);}
};
B.acts.acShadPick=el=>{
  const week=el.closest?.('.ac-week-plan')?.dataset.week;
  shadEditor(el.dataset.id,el.dataset.part,week);
  if(week)anchorEditor(`.ac-week-plan[data-week="${week}"] .ac-shad-card[data-id="${el.dataset.id}"][data-part="${el.dataset.part}"]`);
};
function shadEditor(id,part,week){
  const p=B.shad.plan.find(p=>p.n===Number(id)), web=part==='web';
  if(!p || !(web?p.w:p.h))return;
  const initialSlot=JSON.stringify(p[web?'w':'h']);
  const item=shadItem(p,part), placed=web?p.wp:p.hp;
  const timed=placed && item.start.length>10;
  const duration=timed?C.span(item.start,item.end):shadDuration(part);
  const day=placed?item.on:(week && B.weekStart(date)!==week?week:date), note=B.shad.marks[p.n]?.note;
  const material=web?(p.lessonId?'https://lms.profimatika.ru/school/lesson/'+encodeURIComponent(p.lessonId):B.shad.lms):
    B.phagiLink({shadHw:p.n,backDay:day});
  const form=B.entryEditor({
    id:'acShadEditor',classes:'ac-editor ac-shad-editor',heading:shadPart(part)+' ШАД',title:p.t,titleAttrs:'readonly',
    fixedProject:'ШАД · '+(item.course||p.code||''), notes:note||'',noteAttrs:'readonly',
    schedule:`      <label class="field">Дата<input type="date" name="day" min="1900-01-01" max="2199-12-31" value="${day}" required></label>
      <label class="field">Начало<input type="time" name="time" value="${timed?item.start.slice(11):''}"><small>Пусто — весь день</small></label>
      <label class="field">Длительность, мин<input type="number" name="duration" min="1" step="1" required value="${duration}" ${timed?'':'disabled'}></label>`,
    details:`    <div class="ac-shad-links">
      ${item.done?`<span class="muted">${web?'Вебинар просмотрен':'ДЗ сдано'}</span>`:`<button type="button" class="btn ghost sm" data-complete>${web?'Отметить просмотр':'Отметить сдачу'}</button>`}
      ${material?`<a class="btn ghost sm" href="${esc(material)}" target="_blank" rel="noopener">${web?'Открыть урок':'Открыть ДЗ'} ↗</a>`:''}
      <button type="button" class="btn ghost sm" data-act="shadOpen" data-n="${p.n}">Карточка темы ↗</button>
    </div>`,
    actions:`<div class="row">
      ${!(web?p.w:p.h).someday?'<button class="btn ghost sm" type="button" data-dest="someday">Когда-нибудь</button>':''}
      <button class="btn ghost sm" type="button" data-dest="week">На следующую неделю</button></div>`
  });
  const f=form.elements;
  function updateDuration(){
    f.duration.disabled=!f.time.value;
    if(C.validDate(f.day.value))f.duration.max=C.span(f.day.value+'T'+(f.time.value||'00:00'),'2199-12-31T23:59');
  }
  f.time.oninput=f.day.oninput=updateDuration;
  updateDuration();
  form.onsubmit=ev=>{
    ev.preventDefault();
    const d=f.day.value, time=f.time.value, mins=Number(f.duration.value);
    if(!C.validDate(d)|| (time && (!Number.isInteger(mins)||mins<=0)))return;
    const start=time?d+'T'+time:d;
    const end=time?C.at(d,C.minuteOf(start)+mins):add(d,1);
    if(time && !C.validDate(C.dateOf(end)))return B.toast('Выбери более раннее окончание');
    if(JSON.stringify(B.shad.plan.find(row=>row.n===p.n)?.[web?'w':'h'])!==initialSlot)return B.toast('Расписание уже изменилось. Открой запись заново.');
    B.calendarMoveShad(p.n,part,start,end);B.closeSheet();B.render(true);
  };
  form.querySelectorAll('[data-dest]').forEach(btn=>btn.onclick=()=>{
    const week=btn.dataset.dest==='week'?add(B.weekStart(C.validDate(f.day.value)?f.day.value:day),7):'';
    if(week&&!C.validDate(week))return B.toast('Следующая неделя за пределами календаря');
    B.shadPark(p.n,part,week);B.closeSheet();
    B.toast(week?'ШАД · на неделю с '+fmt(week):'ШАД · в «Когда-нибудь»');
  });
  const complete=form.querySelector('[data-complete]');
  if(complete)complete.onclick=()=>{
    const stage=web?2:3;
    if(B.shadStage(p.n)<stage)B.setShadStage(p.n,stage);
    B.closeSheet();
  };
}
B.acts.acDuplicate=()=>{
  const ctx=editContext; if(!ctx) return;
  const e=ctx.e;
  const {subs,pri,color,big,dl}=ctx.details;
  const taskDetails={subs:(subs||[]).map(s=>({id:B.uid(),t:s.t,done:false})),pri,color,big,dl};
  editor({...newDraft(e.start,e.end),title:e.title,proj:e.proj,type:e.type,activity:e.activity,habitId:e.habitId,notes:e.notes,
    location:e.location,url:e.url,alerts:e.alerts,attachments:e.attachments,repeat:e.repeat,taskDetails,duplicatePlanner:!!ctx.planner});
};
function deleteEvent(master,on,scope){
  const first=C.dateOf(master.start);
  if(master.repeat && scope==='one') save({...master,skip:[...new Set([...(master.skip||[]),on])]});
  else {
    const future=master.repeat&&scope==='future'&&on>first;
    const related=C.allEvents().filter(x=>x.seriesId===master.id&&(!future||x.seriesOn>=on));
    if(future) save(C.previousOccurrences(master,on));
    else removeEvent(master);
    related.forEach(removeEvent);
    pruneFiles((master.attachments||[]).concat(related.flatMap(x=>x.attachments||[])));
  }
}
B.acts.acDelete=async()=>{
  const {e,original}=editContext||{};
  if(!original) return;
  const scope=B.$('#acEditor').elements.scope?.value||'all';
  if(!await B.confirm('Удалить «'+esc(e.title)+'»?', 'Удалить',true)) return;
  const planner=editContext?.planner;
  if(planner && !planner.calendarEntry){
    B.historyStep(()=>{
      const fresh=B.task(planner.id);
      if(editContext.predicted && scope==='one')B.saveTask({...fresh,repSkip:[...new Set([...(fresh.repSkip||[]),e.on])]});
      else if(editContext.predicted && scope==='future')B.saveTask({...fresh,repUntil:add(e.on,-1)});
      else B.removeCalendarTask(fresh);
    });
    B.closeSheet();B.toast('Задача удалена');return;
  }
  const master=get(original.id);
  if(!master) return B.closeSheet();
  B.historyStep(()=>deleteEvent(master,e.on,scope));
  B.closeSheet();B.toast(C.isTask(master)?'Задача удалена':'Событие удалено');
};

function expandDayHeader(){
  if ((mode==='day'||mode==='week') && !allExpanded){
    allExpanded=true;
    savePrefs();
  }
}
function protectedEntry(e){
  return e.proj==='shad'||!!e.habitId||
    ((e.kind==='task'||C.isTask(e))&&(e.activity==='gym'||C.isGym(e)));
}
function itemAction(e){
  if(!hasItemMenu(e))return '';
  if(e.kind==='shad'||e.keepDay) return e.start.length>10?'untimed':'';
  return 'delete';
}
function hasItemMenu(e){ return !e.ghost&&['task','event','shad'].includes(e.kind); }
function unscheduledTask(t){
  return {record:t,view:{kind:'task',id:t.id,title:t.title,start:'',end:'',on:'',done:t.done}};
}
function resolveItem({kind,id,on,start,end,part,ghost}){
  if(ghost)return null;
  if(kind==='task' && !on && !start && !end){
    const t=B.task(id);
    return t && !t.deleted && !t.due ? unscheduledTask(t) : null;
  }
  if(!C.validDate(on))return null;
  let view, record;
  if(kind==='task'){
    record=B.task(id);
    if(record&&!record.deleted&&record.due===on) view=taskItem(record,on);
  }else if(kind==='shad'&&(part==='web'||part==='hw')){
    record=B.shad.plan.find(p=>p.n===Number(id));
    const placed=part==='web'?record?.wp:record?.hp;
    if(placed) view=shadItem(record,part);
  }else if(kind==='event'){
    record=get(id);
    const found=record&&C.occurrences(record,on,on).find(e=>e.on===on);
    if(found) view=eventItem(found);
  }
  return view?.on===on&&view.start===start&&view.end===end ? {view,record} : null;
}
function moveItem(current,start,end){
  const {view,record}=current;
  if(view.kind==='shad') B.calendarMoveShad(Number(view.id),view.part,start,end,{toast:false});
  else if(view.kind==='task') B.calendarMoveTask(view.id,start,end);
  else {
    const estimate=view.calendarTask&&view.start.length===16&&start.length===10
      ? {planMinutes:C.span(view.start,view.end)} : {};
    writeOccurrence(record,view.on,{...record,...estimate,start,end},'one');
  }
}
function parkItem(item){
  const current=resolveItem(item);
  if(!current || !current.view.on){ B.toast('Запись уже изменилась');return; }
  const {view,record}=current;
  B.historyToast('Перенесено в «Когда-нибудь»',()=>{
    if(view.kind==='task') B.rescheduleTask(view.id,'');
    else if(view.kind==='shad') B.shadPark(Number(view.id),view.part);
    else {
      // A parked exception keeps its attachments, completion and original interval for rescheduling.
      const slot={start:view.start,end:view.end};
      const single=record.repeat?writeOccurrence(record,view.on,{...record,...slot},'one'):record;
      save({...single,undatedSlot:slot,start:'',end:''});
    }
    const badge=B.$?.('.ac-undated-count');
    previousUndatedCount=badge?Number(badge.textContent):null;shadTab='someday';
  });
}
B.acts.acPark=el=>{const item=fromNode(el);B.closeSheet();parkItem(item);};
B.acts.acUndatedPick=el=>{
  const {k,id}=el.dataset;
  if(k==='task')return B.openTask(id);
  const record=get(id);
  if(!C.isUndated(record))return B.toast('Запись уже изменилась');
  editor({...record,on:C.dateOf(record.undatedSlot?.start||'')},record);
};
function movePlannerEvent(attrs,from,to){
  if (!C.validDate(from) || !C.validDate(to) || from===to) return;
  const current=resolveItem({...attrs,kind:attrs.k});
  if (!current) return;
  const delta=diff(from,to);
  B.historyStep(()=>moveItem(current,C.shifted(current.view.start,delta),C.shifted(current.view.end,delta)));
}
function planSlotEntry(item,start,end){
  const current=resolveItem(item), on=current?.view.on;
  if(!on||current.view.done||current.view.start!==on||current.view.end!==add(on,1))return null;
  if(current.view.kind==='event'&&!current.view.calendarTask)return null;
  if(!C.valid(start)||!C.valid(end)||start.length!==16||end.length!==16||
    C.dateOf(start)!==on||end<=start||end>add(on,1)+'T00:00') return null;
  return current;
}
function applyPlanSlot(item,start,end){
  const current=planSlotEntry(item,start,end);
  if(!current)return false;
  moveItem(current,start,end);
  return true;
}
function runItemAction(current){
  const {view,record}=current, action=itemAction(view);
  if(action==='untimed'){
    expandDayHeader();
    B.historyToast('Перенесено в «Весь день»',()=>moveItem(current,view.on,add(view.on,1)));
  }else if(action==='delete'&&view.kind==='task'){
    B.historyToast('Дело удалено',()=>B.removeCalendarTask(record));
  }else if(action==='delete'){
    B.historyToast(view.calendarTask?'Задача удалена':'Событие удалено',()=>deleteEvent(record,view.on,'one'));
  }
  return !!action;
}
function boardCard(view){
  const day=B.today();
  if(!view || view.ghost)return null;
  if(view.kind==='event'){
    if(!B.boardData.liveEvent(view) || view.start>=add(day,1) || view.end<=(view.end.length===10?day:day+'T00:00'))return null;
    return B.boardData.get(B.boardData.eventId(view,view.on));
  }
  if(view.on!==day)return null;
  return B.boardData.get(view.kind==='shad'?'shad:'+view.part+':'+view.id:'task:'+view.id);
}
function copyToBoard(item, destination){
  const linked=boardCard(resolveItem(item)?.view);
  if(!linked){B.toast('Дело уже изменилось');return;}
  B.board.move(linked.id,destination);
}
B.acts.acMenu=el=>{
  const current=resolveItem(fromNode(el));
  if(current)itemMenu(current);
};
function itemMenu(current){
  const action=itemAction(current.view);
  const {view,record}=current, attrs=itemAttrs(view), remove=action==='delete';
  const scope=view.on && (record.repeat||record.rep) ? '<p class="hint">Действие применяется к записи на '+fmt(view.on)+'.</p>' : '';
  B.sheet(`<h2>${esc(view.title||'Без названия')}</h2>${scope}<div class="ac-card-actions">
    <button type="button" class="btn ghost" data-act="acOpen" ${attrs} autofocus>${icon('cal')}Открыть</button>
    ${view.on?`<button type="button" class="btn ghost" data-act="acPark" ${attrs}>${icon('cal')}Перенести в «Когда-нибудь»</button>`:''}
    ${boardCard(view)?`<button type="button" class="btn" data-act="acBoardCopy" ${attrs}>${icon('board')}Колонка на доске</button>`:''}
    ${action?`<button type="button" class="btn ${remove?'danger':'ghost'}" data-act="acMenuApply" ${attrs}>
      ${icon(remove?'trash':'clock')}${remove?'Удалить':'Убрать время'}</button>`:''}
  </div>`);
}
B.acts.acBoardCopy=el=>{
  const item=fromNode(el);
  B.board.choose('На доску', destination=>copyToBoard(item,destination));
};
B.acts.acMenuApply=el=>{
  const current=resolveItem(fromNode(el));
  B.closeSheet();
  if(!current||!runItemAction(current)) B.toast('Запись уже изменилась');
};
B.acts.acEditorUntime=()=>{
  const {original,e,planner}=editContext||{};
  if(!original)return;
  const on=e.on, legacy=planner && !planner.calendarEntry;
  const latest=legacy?B.task(planner.id):get(original.id);
  const saved=legacy?(latest && latest.due===on?taskItem(latest,on):null):
    latest && C.occurrences(latest,on,on).find(item=>item.on===on);
  const current=saved && resolveItem({...saved,kind:legacy?'task':'event'});
  B.closeSheet();
  if(!current||itemAction(current.view)!=='untimed') B.toast('Запись уже изменилась');
  else runItemAction(current);
};
/* The planner and the calendar resolve the same source record/occurrence at keypress.
   In particular, planner calendar rows aren't ordinary t_ tasks. */
function deleteKeyItem(row){
  if (!row || dragging || row.classList.contains('ghost')) return;
  if (row.dataset.tid){
    const record = B.task(row.dataset.tid);
    if (!record || record.deleted) return;
    if (record.due) runItemAction({record,view:taskItem(record,record.due)});
    else B.historyToast('Задача удалена', () => B.removeCalendarTask(record));
    return;
  }
  if (row.dataset.shn){
    const record = B.shad.plan.find(p => p.n === Number(row.dataset.shn));
    const part = row.dataset.kind;
    if (record && (part === 'web' ? record.wp : record.hp)) runItemAction({record,view:shadItem(record,part)});
    return;
  }
  const node = row.matches('.ac-item') ? row : row.querySelector('[data-act="acOpen"]');
  const current = node && resolveItem(fromNode(node));
  if (current) runItemAction(current);
}

function searchResults(query){
  const q=query.trim().toLocaleLowerCase('ru');
  if(!q) return '<p class="muted">Введи название, место или текст заметки.</p>';
  const match=e=>[e.title,e.location,e.notes].some(v=>String(v||'').toLocaleLowerCase('ru').includes(q));
  const events=C.events().concat(C.undatedEvents()).filter(match).map(e=>({...e,kind:'event',on:C.dateOf(e.start)}));
  const tasks=B.tasks().filter(match).map(t=>({id:t.id,kind:'task',title:t.title,start:t.due||''}));
  const shad=B.shad.plan.flatMap(p=>['web','hw'].flatMap(part=>{
    const web=part==='web', slot=web?p.w:p.h;
    if(!slot)return [];
    const placed=web?p.wp:p.hp;
    const context=placed?fmt(slot.date):slot.someday?'Когда-нибудь':'Неделя с '+fmt(web?p.wk:p.hk);
    const title=shadPart(part)+' · '+p.t, course=B.shad.courses[p.c]?.name || '';
    if(!match({title,notes:'ШАД '+course+' '+p.code}))return [];
    return [{kind:'shad',id:p.n,part,title,start:placed?slot.date:'',context:'ШАД · '+context}];
  }));
  const list=events.concat(tasks,shad).sort((a,b)=>a.start.localeCompare(b.start));
  return list.length ? `<div class="ac-results">${list.slice(0,80).map(x=>`<button data-act="acSearchGo" data-k="${x.kind}" data-part="${x.part||''}" data-id="${esc(x.id)}">
    <b>${esc(x.title)}</b><small>${x.context?esc(x.context):(x.kind==='task'||C.isTask(x)?'Задача':'Событие')+' · '+(x.start?fmt(C.dateOf(x.start))+' '+x.start.slice(0,4):'Без даты')}</small></button>`).join('')}</div>`:
    '<p class="muted">Ничего не найдено.</p>';
}
B.acts.acSearch=()=>{
  B.sheet('<h2>Поиск по календарю</h2><label class="field">Поиск<input type="search" id="acQuery" autocomplete="off" autofocus></label><div id="acResults" aria-live="polite"></div>');
  const query=B.$('#acQuery'), results=B.$('#acResults');
  results.innerHTML=searchResults('');
  query.addEventListener('input',()=>{results.innerHTML=searchResults(query.value)});
};
B.acts.acSearchGo=el=>{
  const {k,id,part}=el.dataset;
  if(k==='shad')return shadEditor(id,part);
  const e=k==='task'?B.task(id):get(id);
  if(!e) return;
  B.closeSheet();
  if(C.isUndated(e))return B.acts.acUndatedPick(el);
  if(k==='task'){ if(C.validDate(e.due)) change(e.due); B.openTask(id); }
  else {
    const first=C.dateOf(e.start), next=C.occurrences(e,date,add(date,366))[0];
    const x=next||{...e,on:first};
    change(x.on); editor(x,e);
  }
};
B.acts.acImport=()=>{
  B.sheet(`<h2>Импорт .ics</h2><label class="field">Файл календаря<input id="acImportFile" type="file" accept=".ics,text/calendar"></label>
    <label class="field">Календарь<select id="acImportProject">${B.projectOptions()}</select></label>
    <div id="acImportReport" aria-live="polite"></div>
    <div class="row end"><button id="acImportSave" class="btn primary" disabled>Импортировать</button></div>`);
  const input=B.$('#acImportFile'), report=B.$('#acImportReport'), button=B.$('#acImportSave');
  let result=null;
  input.addEventListener('change',async()=>{
    const file=input.files[0]; button.disabled=true; result=null;
    if(!file){report.textContent='';return;}
    try{
      if(file.size>2*1024*1024) throw Error('Файл больше 2 МБ. Импортируй календарь частями.');
      const parsed=C.importICS(await file.text());
      if(input.files[0]!==file) return;
      if(parsed.items.length>1500) throw Error('В файле больше 1500 событий. Импортируй календарь частями.');
      result=parsed;
      report.textContent=`Готово к импорту: ${result.items.length}. Пропущено: ${result.rejected.length}.`+
        (result.rejected.length?' Не удалось прочитать: '+result.rejected.slice(0,5).join(', ')+'.':'');
      button.disabled=!result.items.length;
    }catch(e){ if(input.files[0]===file) report.textContent=e.message; }
  });
  button.addEventListener('click',()=>{
    if(!result?.items.length) return;
    const proj=B.$('#acImportProject').value||'inbox';
    hidden.delete(proj);savePrefs();
    const ids=new Set(C.allEvents().filter(e=>e.proj===proj).map(e=>e.icsUid||e.id+'@zov-lesa'));
    const items=result.items.filter(e=>{
      if(e.icsUid&&ids.has(e.icsUid)) return false;
      if(e.icsUid) ids.add(e.icsUid);
      return true;
    });
    items.forEach(e=>save({...e,id:B.uid(),proj,plannerOrigin:'import'}));
    B.closeSheet();
    if(items.length) change(C.dateOf(items[0].start),'month',true);
    B.toast(`Добавлено: ${items.length}. Уже в календаре: ${result.items.length-items.length}.`);
    if(items.some(e=>e.alerts?.length)) requestNotifications();
  });
};
B.acts.acExport=()=>{
  const items=C.events().filter(e=>visible(projectOf(e)));
  if(!items.length){B.toast('В видимых календарях нет событий для экспорта');return;}
  const blob=new Blob([C.exportICS(items)],{type:'text/calendar;charset=utf-8'});
  const href=URL.createObjectURL(blob), a=document.createElement('a');
  a.href=href; a.download='zov-lesa-'+today()+'.ics'; a.click(); setTimeout(()=>URL.revokeObjectURL(href),1500);
};

function requestNotifications(){
  if(B.androidReminders) return;
  if('Notification' in window && Notification.permission==='default') Notification.requestPermission().catch(()=>{});
}
let notified={};
try { notified=JSON.parse(localStorage.getItem('bamboo-calendar-alerts')||'{}')||{}; }catch(_){}
function fireAlerts(){
  if(B.androidReminders) return;
  const now=Date.now(), t=today(), from=add(t,-1);
  let dirty=false;
  const events=C.events().filter(e=>e.alerts?.length);
  for(const event of events){
    const longest=Math.max(...event.alerts);
    const until=add(t,Math.min(365,Math.ceil(longest/C.DAY)+1));
    for(const e of C.occurrences(event,from,until)){
      const start=new Date(allDayOf(e)?e.start+'T09:00':e.start).getTime();
      for(const m of e.alerts){
        const due=start-m*C.MIN, key=e.id+'|'+e.start+'|'+m;
        if(due>now || due<now-C.DAY*C.MIN || notified[key] || C.sharesPlannerReminder(e,due)) continue;
        notified[key]=now;dirty=true;
        B.toast('Напоминание · '+esc(e.title),6500);
        if('Notification' in window&&Notification.permission==='granted'){
          try { new Notification(e.title,{body:allDayOf(e)?'Весь день':fmt(C.dateOf(e.start))+' '+e.start.slice(11),tag:key}); }catch(_){}
        }
      }
    }
  }
  if(dirty){
    for(const [key,when] of Object.entries(notified)) if(when<now-8*C.DAY*C.MIN) delete notified[key];
    try { localStorage.setItem('bamboo-calendar-alerts',JSON.stringify(notified)); }catch(_){}
  }
}
setInterval(fireAlerts,30000);
addEventListener('focus',fireAlerts);

const minuteAt=(col,y,end=false)=>B.clamp(snap((y-col.getBoundingClientRect().top)/col.offsetHeight*C.DAY),0,C.DAY-(end?0:dragStep));
function contextAction(ev,keyboard=false){
  const el=ev.target;
  if(!(el instanceof Element) || el.closest('input,textarea,select,[contenteditable=true]'))return;
  const row=el.closest('.ac-item,.planner-frame .pl-t,.planner-frame .pl-shad');
  if(row){
    if(row.classList.contains('ghost'))return;
    const source=row.querySelector('[data-act="acMenu"],[data-act="acOpen"]');
    let current=source && resolveItem(fromNode(source));
    if(!current && row.dataset.tid){
      const t=B.task(row.dataset.tid);
      if(t && !t.deleted)current=t.due?{view:taskItem(t,t.due),record:t}:unscheduledTask(t);
    }else if(!current && row.dataset.shn){
      const p=B.shad.plan.find(p=>p.n===Number(row.dataset.shn)), part=row.dataset.kind;
      if(p && (part==='web'?p.wp:p.hp))current={view:shadItem(p,part),record:p};
    }
    if(!current)return;
    ev.preventDefault();dismissCreate?.();itemMenu(current);
    return;
  }
  if(!el.closest('.ac'))return;
  const col=el.closest('[data-col]'), cell=el.closest('[data-all]'), day=el.closest('.ac-mini-days [data-d],.ac-head [data-d]');
  const anchor=col||cell||day;
  if(!anchor)return;
  ev.preventDefault();
  const draft=col?(keyboard?newTimed(col.dataset.col):clickedHour(col,ev.clientY)):newAll((cell||day).dataset.all||day.dataset.d);
  createMenu(draft,keyboard&&el.matches('button')?el:anchor,keyboard?null:{x:ev.clientX,y:ev.clientY});
}
let cancelSecondaryDrag, lastSecondaryEnd=0;
document.addEventListener('contextmenu',ev=>{
  if(ev.button===2 && (cancelSecondaryDrag || Date.now()-lastSecondaryEnd<350) && ev.target.closest?.('.ac')){
    ev.preventDefault();
    return;
  }
  contextAction(ev,ev.button!==2 && !ev.clientX && !ev.clientY);
});
document.addEventListener('keydown',ev=>{
  if(!ev.defaultPrevented && (ev.key==='ContextMenu' || ev.key==='F10'&&ev.shiftKey))contextAction(ev,true);
});
function secondaryDrag(e,root){
  const card=e.target.closest('.ac-item'), button=root.querySelector('.ac-shad-toggle');
  if(!card || !button || card.classList.contains('ghost'))return;
  const item=fromNode(card), current=resolveItem(item);
  if(!current)return;
  e.preventDefault();
  cancelSecondaryDrag?.();
  const listeners=new AbortController(), opts={signal:listeners.signal};
  let active=false;
  const preview=document.createElement('span');
  preview.className='ac-park-preview';
  preview.textContent=current.view.title;
  preview.setAttribute('aria-hidden','true');
  function overButton(ev){
    return button.contains(document.elementFromPoint(ev.clientX,ev.clientY));
  }
  function move(ev){
    if(ev.pointerId!==e.pointerId)return;
    if(!active && Math.hypot(ev.clientX-e.clientX,ev.clientY-e.clientY)<5)return;
    if(!active){active=true;root.append(preview);button.classList.add('ac-park-ready');}
    preview.style.transform='translate('+ev.clientX+'px,'+ev.clientY+'px)';
    button.classList.toggle('ac-park-over',overButton(ev));
  }
  function cleanup(){
    listeners.abort();cancelSecondaryDrag=null;dragging=false;lastSecondaryEnd=Date.now();
    preview.remove();button.classList.remove('ac-park-ready','ac-park-over');
    if(card.hasPointerCapture(e.pointerId))card.releasePointerCapture(e.pointerId);
    if(redrawAfterInteraction){redrawAfterInteraction=false;requestAnimationFrame(()=>B.render());}
  }
  function finish(ev){
    if(ev.pointerId!==e.pointerId || ev.button!==2)return;
    move(ev);
    const parked=active && overButton(ev);
    cleanup();
    if(parked)parkItem(item);
    else if(!active && card.isConnected){
      const latest=resolveItem(item);
      if(latest)itemMenu(latest);
    }
  }
  dragging=true;cancelSecondaryDrag=cleanup;
  card.setPointerCapture(e.pointerId);
  window.addEventListener('pointermove',move,opts);
  window.addEventListener('pointerup',finish,opts);
  card.addEventListener('lostpointercapture',cleanup,opts);
  window.addEventListener('blur',cleanup,opts);
  window.addEventListener('keydown',ev=>{if(ev.key==='Escape')cleanup();},opts);
}
function rangePointer(e,root){
  if(e.button===2 && e.pointerType!=='touch')return secondaryDrag(e,root);
  const touch=e.pointerType==='touch';
  if(e.button!==0||e.target.closest('.ac-check,a')||
    (touch?!e.target.closest('.ac-resize,.ac-grab,.ac-card-menu'):e.target.closest('.ac-card-menu')))return;
  const col=e.target.closest('[data-col]'), all=e.target.closest('[data-all]');
  const card=e.target.closest('.ac-shad-card');
  if(!col&&!all&&!card) return;
  const item=card||e.target.closest('.ac-item'), x=item&&fromNode(item);
  if(card){
    const slot=x.kind==='event'&&get(x.id)?.undatedSlot;
    if(x.kind==='event' && !slot && !get(x.id)?.unscheduled)return;
    Object.assign(x,slot?C.move(slot,date+slot.start.slice(10)):{start:date,end:add(date,1)});
  }
  if(x&&(!['event','task','shad'].includes(x.kind)||item.classList.contains('ghost'))) return;
  if(!item&&e.target.closest('button')) return;
  const origin=col?.dataset.col||all?.dataset.all||date, start=col?minuteAt(col,e.clientY):null;
  const edge=e.target.dataset.resize, id=e.pointerId, sx=e.clientX,sy=e.clientY;
  let active=false, validDrop=false, target=origin, minute=start, selectedCol=col;
  const parkButton=x&&!card&&!edge?root.querySelector('.ac-shad-toggle'):null;
  let boardTray, boardTarget, parkTarget;
  const preview=document.createElement('span'); preview.className='ac-preview';
  const offset=x ? diff(origin,C.dateOf(x.start)) : 0;
  const grab=x&&start!=null ? start-(offset===0?C.minuteOf(x.start):0) : 0;
  const edgeOffset=edge&&start!=null ? start-C.span(origin+'T00:00',x[edge]) : 0;
  dragging=true;
  function proposed(){
    if(!x){
      if(start==null||minute==null) return null;
      const a=C.at(origin,start), b=C.at(target,minute);
      const from=a<b?a:b, to=a<b?b:a;
      return {start:from,end:from===to?C.at(C.dateOf(to),C.minuteOf(to)+dragStep):to};
    }
    if(edge && minute!=null){
      const next={start:x.start,end:x.end,[edge]:C.at(target,minute-edgeOffset)};
      return next.end>next.start ? next : null;
    }
    const d=add(target,offset);
    const dest=minute==null?(root.dataset.calMode==='month'?d+x.start.slice(10):d):
      C.at(d,B.clamp(minute-grab,0,C.DAY-dragStep));
    if((x.kind==='task'||x.kind==='shad') && x.start.length===10 && dest.length>10){
      const length=x.kind==='shad'?shadDuration(x.part):Math.max(1,B.task(x.id)?.est||30);
      return {start:dest,end:C.at(d,C.minuteOf(dest)+length)};
    }
    return C.move(x,dest);
  }
  function update(ev){
    if(ev.pointerId!==id)return;
    if(!active&&Math.hypot(ev.clientX-sx,ev.clientY-sy)<3)return;
    if(!active&&x&&!card&&!edge&&boardCard(resolveItem(x)?.view))boardTray=B.board.dropTray('Колонка на доске');
    active=true;dragging=true;
    boardTarget=boardTray?.target(ev.clientX,ev.clientY);
    const hit=document.elementFromPoint(ev.clientX,ev.clientY);
    parkTarget=parkButton?.contains(hit);
    parkButton?.classList.toggle('ac-park-over',!!parkTarget);
    const c=hit?.closest('[data-col]'), a=hit?.closest('[data-all]');
    validDrop=!boardTarget&&root.contains(c||a)&&!(!x && col && !c)&&!(!x && all && !a)&&!(edge&&!c);
    if(!validDrop){preview.remove();root.querySelector('.ac-drag-target')?.classList.remove('ac-drag-target');return;}
    selectedCol=c; target=c?.dataset.col||a.dataset.all;minute=c?minuteAt(c,ev.clientY,edge==='end'):null;
    root.querySelector('.ac-drag-target')?.classList.remove('ac-drag-target');
    (c||a).classList.add('ac-drag-target');
    const next=proposed();
    if(c&&next?.start.length>10){
      const first=C.dateOf(next.start), last=C.dateOf(next.end);
      const from=first<target?0:first===target?C.minuteOf(next.start):minute;
      const end=last>target?C.DAY:last===target?C.minuteOf(next.end):minute+dragStep;
      preview.style.top=from/C.DAY*100+'%';
      preview.style.height=Math.max(dragStep,end-from)/C.DAY*100+'%';
      preview.textContent=next.start.slice(11)+'–'+next.end.slice(11);
      c.append(preview);
    }else preview.remove();
  }
  function cleanup(){
    window.removeEventListener('pointermove',update);
    window.removeEventListener('pointerup',finish);
    window.removeEventListener('pointercancel',cancel);
    window.removeEventListener('keydown',cancel);
    window.removeEventListener('blur',cleanup);
    boardTray?.remove();parkButton?.classList.remove('ac-park-over');
    preview.remove();root.querySelector('.ac-drag-target')?.classList.remove('ac-drag-target');
    dragging=false;
    if(redrawAfterInteraction){redrawAfterInteraction=false;requestAnimationFrame(()=>B.render());}
  }
  function cancel(ev){
    if(ev.pointerId===id||ev.key==='Escape')cleanup();
  }
  function finish(ev){
    if(ev.pointerId!==id)return;
    if(active)update(ev);
    cleanup();
    if(!active)return;
    draggedAt=Date.now();
    if(parkTarget){parkItem(x);return;}
    if(boardTarget){copyToBoard(x,boardTarget);return;}
    if(!validDrop)return;
    if(!x){
      if(col&&selectedCol){
        const next=proposed();
        if(next) editor(newDraft(next.start,next.end),null,true);
      }else if(all) editor(newAll(origin<target?origin:target,add(origin<target?target:origin,1)),null,true);
      return;
    }
    const next=proposed();
    if(!next || (!card&&next.start===x.start&&next.end===x.end))return;
    if(x.kind==='event'){
      const event=get(x.id); if(!event)return;
      if(card){
        if(C.isUndated(event))B.historyStep(()=>writeOccurrence(event,C.dateOf(event.undatedSlot?.start || next.start),next,'all'));
        return;
      }
      const draft={...event,start:next.start,end:next.end};
      if(event.repeat) editor({...draft,on:x.on},event,true); else writeOccurrence(event,x.on,draft,'all');
    }else if(x.kind==='task'){
      if(!card||!B.task(x.id)?.due)B.calendarMoveTask(x.id,next.start,next.end);
    }
    else if(x.kind==='shad') B.calendarMoveShad(Number(x.id),x.part,next.start,next.end);
  }
  window.addEventListener('pointermove',update);
  window.addEventListener('pointerup',finish);
  window.addEventListener('pointercancel',cancel);
  window.addEventListener('keydown',cancel);
  window.addEventListener('blur',cleanup);
}
let wheel = {last:0, distance:0, done:false};
function canPan(sc,n){
  return n>0 ? sc.scrollLeft<sc.scrollWidth-sc.clientWidth-2 : sc.scrollLeft>2;
}
function swipePeriod(direction){
  scrollLeft=0;
  B.acts.acShift({dataset:{n:String(direction)}});
}
function mountGestures(sc,weekly){
  if(!weekly)sc.addEventListener('wheel',e=>{
    if(e.ctrlKey||e.metaKey)return;
    const x=e.shiftKey&&!e.deltaX?e.deltaY:e.deltaX;
    if(!x||(!e.shiftKey&&Math.abs(x)<Math.abs(e.deltaY)*1.2))return;
    const now=performance.now(), direction=Math.sign(x);
    if(now-wheel.last>180)wheel={last:now,distance:0,done:false};
    wheel.last=now;
    if(wheel.done){e.preventDefault();return;}
    if(canPan(sc,direction))return;
    e.preventDefault();
    wheel.distance+=x*(e.deltaMode===1?16:e.deltaMode===2?100:1);
    if(Math.abs(wheel.distance)>=38){wheel.done=true;swipePeriod(direction);}
  },{passive:false});
  let touch=null;
  sc.addEventListener('touchstart',e=>{
    if(e.touches.length!==1||e.target.closest('.ac-resize,.ac-grab,.ac-card-menu')){touch=null;return;}
    const p=e.touches[0];
    touch={id:p.identifier,x:p.clientX,y:p.clientY,start:performance.now(),target:e.target,
      left:canPan(sc,-1),right:canPan(sc,1)};
  },{passive:true});
  sc.addEventListener('touchcancel',()=>{touch=null;},{passive:true});
  sc.addEventListener('touchend',e=>{
    const p=[...e.changedTouches].find(p=>p.identifier===touch?.id), g=touch;
    if(!p)return;
    touch=null;
    const dx=p.clientX-g.x,dy=p.clientY-g.y;
    if(Math.abs(dx)>=48&&Math.abs(dx)>1.3*Math.abs(dy)){
      const direction=dx<0?1:-1;
      if(!weekly&&!(direction>0?g.right:g.left)){
        draggedAt=Date.now();swipePeriod(direction);
      }
      return;
    }
    if(Math.hypot(dx,dy)<8&&performance.now()-g.start<450&&!g.target.closest('button,a,.ac-item')){
      const col=g.target.closest('[data-col]');
      if(col)editor(newTimed(col.dataset.col,minuteAt(col,p.clientY)),null,true);
    }
  },{passive:true});
}
function mountWeekPan(root,sc){
  const cols=[...sc.querySelectorAll('.ac-col')], first=cols[0].dataset.col, last=cols.at(-1).dataset.col;
  const heading=root.querySelector('h1'), head=[...sc.querySelectorAll('.ac-head button')];
  const all=[...sc.querySelectorAll('.ac-allday')];
  let viewport=0, axis=0, offsets=[], left=0, visibleFrom=-1, visibleTo=-1;
  const renderedFrom=weekFrom||B.weekStart(date);
  const firstVisible=()=>Math.max(0,offsets.findLastIndex(x=>x<=left+1));
  function updateVisible(start){
    const end=offsets.findLastIndex(x=>x<left+viewport-axis-1)+1;
    if(start===visibleFrom&&end===visibleTo)return;
    visibleFrom=start; visibleTo=end;
    cols.forEach((col,i)=>{col.inert=head[i].inert=all[i].inert=i<start||i>=end;});
  }
  function restorePosition(){
    if(!sc.clientWidth||sc.clientWidth===viewport)return;
    viewport=sc.clientWidth;
    const origin=head[0].getBoundingClientRect().left;
    axis=head[0].previousElementSibling.getBoundingClientRect().width;
    // Берём координаты столбцов, поскольку браузеры округляют ширины сетки по-разному.
    offsets=head.map(el=>el.getBoundingClientRect().left-origin);
    const monday=B.weekStart(date), mondayIndex=diff(first,monday);
    const dayWidth=cols[mondayIndex].getBoundingClientRect().width;
    const capacity=Math.max(1,Math.floor((viewport-axis+1)/dayWidth));
    const start=weekFrom||add(monday,Math.max(0,B.wd(date)-capacity+1));
    const index=diff(first,start);
    const width=cols[index].getBoundingClientRect().width;
    sc.scrollLeft=Math.round(offsets[index]+weekFraction*width);
    left=sc.scrollLeft;
    updateVisible(firstVisible());
  }
  restorePosition();
  const resize=new ResizeObserver(()=>{
    if(sc.isConnected)restorePosition();
    else resize.disconnect();
  });
  resize.observe(sc); weekResize=resize;
  sc.addEventListener('wheel',e=>{
    if(e.shiftKey&&!e.deltaX&&e.deltaY&&!e.ctrlKey&&!e.metaKey){
      e.preventDefault();
      sc.scrollLeft+=e.deltaY*(e.deltaMode===1?16:e.deltaMode===2?sc.clientWidth:1);
    }
  },{passive:false});
  sc.addEventListener('scroll',()=>{
    if(!sc.isConnected)return;
    if(sc.clientWidth!==viewport){restorePosition();return;}
    if(!viewport||Math.abs(left-sc.scrollLeft)<.5)return;
    left=sc.scrollLeft;
    const day=firstVisible();
    const width=(offsets[day+1]??(offsets[day]+cols[day].offsetWidth))-offsets[day];
    weekFraction=Math.max(0,(left-offsets[day])/width);
    const next=cols[day].dataset.col;
    if(next!==(weekFrom||B.weekStart(date))){
      date=next;
      heading.textContent=weekTitle(next);
    }
    weekFrom=next;
    updateVisible(day);
    clearTimeout(weekScrollTimer);
    weekScrollTimer=setTimeout(()=>{
      weekScrollTimer=0;
      if(!sc.isConnected||dragging)return;
      // Переносим буфер дат за краем экрана, сохраняя дробный сдвиг.
      const nearEdge=(day<7&&first>'1900-01-01')||(diff(next,last)<14&&last<'2199-12-31');
      if(nearEdge||(side&&next!==renderedFrom)||(visible('@shad')&&B.weekStart(next)!==B.weekStart(renderedFrom))||redrawAfterInteraction){
        redrawAfterInteraction=false;
        B.render();
      }
    },180);
  },{passive:true});
}
let stopClock;
function unmount(){ cancelSecondaryDrag?.();stopClock?.(); stopClock=null; }
function mount(){
  const root=B.$('.ac'), sc=root?.querySelector('.ac-scroll');
  if(!sc)return;
  applyCardFont(root);
  if(previousUndatedCount!==null){
    const badge=root.querySelector('.ac-undated-count');
    if(badge && Number(badge.textContent)>previousUndatedCount)badge.classList.add('ac-park-added');
    previousUndatedCount=null;
  }
  clearTimeout(weekScrollTimer); weekScrollTimer=0;
  weekResize?.disconnect(); weekResize=null;
  const axis=root.querySelector('.ac-axis');
  if(axis){
    stopClock=B.mountCalendarClock(root);
    const workday=8*60;
    sc.scrollTop=scroll??Math.max(0,axis.offsetHeight*workday/C.DAY-20);
    if(mode==='week')mountWeekPan(root,sc); else sc.scrollLeft=scrollLeft;
    sc.addEventListener('scroll',()=>{
      if(!sc.isConnected)return;
      scroll=sc.scrollTop;
      if(mode!=='week')scrollLeft=sc.scrollLeft;
    },{passive:true});
  }
  if(mode==='month' && fullMonth){
    const month=date.slice(0,7);
    if(monthScroll?.month===month){
      sc.scrollTop=monthScroll.top; sc.scrollLeft=monthScroll.left;
    }
    sc.addEventListener('scroll',()=>{
      if(sc.isConnected)monthScroll={month,top:sc.scrollTop,left:sc.scrollLeft};
    },{passive:true});
  }
  if(mode==='year'){
    const year=date.slice(0,4);
    if(yearScroll?.year===year)sc.scrollTop=yearScroll.top;
    sc.addEventListener('scroll',()=>{
      if(sc.isConnected)yearScroll={year,top:sc.scrollTop};
    },{passive:true});
  }
  mountGestures(sc,mode==='week');
  if(editContext?.selected)markDraft(editContext.e,editContext.task);
  refreshEditorAnchor?.();
  root.addEventListener('pointerdown',e=>rangePointer(e,root));
  root.addEventListener('click',e=>{
    if(Date.now()-draggedAt<350&&e.target.closest('[data-col],[data-all],.ac-shad-card')){e.stopImmediatePropagation();e.preventDefault();}
  },true);
  root.addEventListener('dblclick',e=>{
    if(e.target.closest('.ac-item,button,a'))return;
    const col=e.target.closest('[data-col]'), all=e.target.closest('[data-all]');
    if(col) editor(clickedHour(col,e.clientY),null,true);
    else if(all) editor(newAll(all.dataset.all),null,true);
  });
}
function openReminder(id,on){
  const e=get(id);
  if(!e) return false;
  if(!C.validDate(on)) on=C.dateOf(e.start);
  const x=C.occurrences(e,on,on).find(item=>item.on===on);
  if(!x) return false;
  change(on);
  editor(x,e);
  return true;
}
B.views = B.views || {};
B.views.calendar = {title: 'Календарь', render, mount, unmount};
B.calendarView={openPlannerTask,pruneFiles,updateStep(card,stepId,done){
    const event=get(card.ref);
    if(!event)return;
    const patch=subs=>subs.map(s=>s.id===stepId?{...s,done,doneAt:done?Date.now():null}:s);
    if(event.plannerId){
      const t=B.task(event.plannerId);if(t)B.saveTask({...t,subs:patch(t.subs||[])});
    }else if(event.taskDetails)save({...event,taskDetails:{...event.taskDetails,subs:patch(event.taskDetails.subs||[])}});
  },newReminder(start,end){editor({...newDraft(start,end),type:'task',reminderDraft:C.dateOf(start)+'T'+(start.slice(11)||'09:00')});},render,mount,unmount,deleteKeyItem,itemsBetween,plannerOrigin,plannerEventDays,plannerRow,movePlannerEvent,openReminder,calendarCheck,actionButton,applyPlanSlot,
  canApplyPlanSlot:(item,start,end)=>!!planSlotEntry(item,start,end),
  eachDay,selectedDate:()=>date,selectDate,closeDayFullscreen:()=>setDayFullscreen(false),deferRender(){
  if(!dragging&&!weekScrollTimer)return false;
  redrawAfterInteraction=true;
  return true;
}};
})();
