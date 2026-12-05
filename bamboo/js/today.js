/* Зов леса: фокус дня, расписание, быстрые заметки и итоги. */
(function(){
const {esc, icon} = B;
B.views = B.views || {};
B.acts.reloadTeaching = () => B.refreshTeaching();

let qCrown = false, qPri = 4;
function quickTask(date){
  return `<div class="add-line quick today-quick" data-d="${date}">
      <button type="button" class="icon-btn qcrown${qCrown ? ' on' : ''}" data-act="qCrown" aria-label="Сразу сделать главным" aria-pressed="${qCrown}">${icon('crown')}</button>
      <button type="button" class="icon-btn qflag p${qPri}" data-act="qPri" aria-label="Важность: ${B.PRI[qPri]}">${icon('flag')}</button>
      <input class="day-new" placeholder="Новое дело" aria-label="Новое дело" data-enter="dayNew" data-d="${date}" autocomplete="off">
      <button type="button" class="btn sm" data-act="dayNew" data-d="${date}" aria-label="Добавить дело">${icon('plus')}</button>
    </div>`;
}

B.shadRow = (it, date) => {
  const p = it.p, s = B.shadStage(p.n), course = B.shad.courses[p.c] || {};
  const ok = s >= it.need, late = !ok && date < B.today();
  return `<div class="shad-row ${ok ? 'ok' : ''} ${late ? 'late' : ''}">
    <div class="shad-top"><span class="cchip c-${p.c}">${esc(course.name || p.c)}</span><span class="mono">${it.kind === 'web' ? '' : 'ДЗ · '}${esc(p.code)}</span>${it.from ? `<span class="mono muted">${it.from}–${it.to}</span>` : `<span class="muted">${(it.kind === 'web' ? p.wp : p.hp) ? (it.kind === 'hw' ? 'до ' : '') + B.fmtS(it.kind === 'web' ? p.w.date : p.h.date) : 'неделя ' + B.fmtS(it.kind === 'web' ? p.wk : p.hk)}</span>`}${date===B.today()&&!ok?crownButton(date,'shad:'+it.kind+':'+p.n,p.t):''}</div>
    <button class="study-title" data-act="shadOpen" data-n="${p.n}">${esc(p.t)}</button>
    <div class="row between"><small>${B.SHAD_STAGES[s]}</small>
    ${s === 2 ? `<a class="btn sm" href="${esc(B.phagiLink({shadHw:p.n}))}">Открыть ДЗ на Фагах</a>` : s < 4 ? `<button class="btn sm" data-act="shadSet" data-n="${p.n}" data-s="${s+1}">${['Начать веб','Отметить просмотр','','Закрыть тему'][s]}</button>` : ''}</div>
  </div>`;
};
B.acts.shadSet = el => {
  const n = +el.dataset.n, stage = +el.dataset.s;
  if (stage === B.shadStage(n) + 1) B.setShadStage(n, stage);
};
function shadCard(c){
  const items = B.shadOn(c.today), late = B.shadLate().filter(x => !items.some(y => y.p.n === x.p.n));
  const free = B.shadWeek(B.weekStart(c.today)).filter(it => !it.old && B.shadStage(it.p.n) < it.need).length;
  const webs = B.shadWeekAll(B.weekStart(c.today)).filter(it => it.kind === 'web');
  if (!webs.length && !late.length && !free) return '';
  const done = webs.filter(it => B.shadStage(it.p.n) >= it.need).length;
  return `<section class="card shad-summary">
    <div class="row between"><h2>ШАД</h2><a href="#/study/shad">План ШАД →</a></div>
    ${webs.length ? `<div class="row between"><span>Вебинары недели</span><b>${done} из ${webs.length}</b></div>${B.bar(done/webs.length)}` : ''}

    ${free ? `<button class="shad-free btn" data-act="openWeekPool">Распланировать неделю · ${free} без даты →</button>` : ''}
    ${late.length ? `<details data-fold="shad-late"><summary>Хвосты ШАД · ${late.length}</summary>${late.map(it => B.shadRow(it, '0')).join('')}</details>` : ''}
  </section>`;
}

/* «Фаги»: ближайшие несданные ДЗ и карточки за день. Всё открывается на Фагах */
function phagiCard(c){
  if (!B.cloud) return '';
  const soon = Object.values(B.phx.dl).filter(x => !x.done && x.due && x.due <= B.add(c.today, 7) && (!x.shad || x.fix)).sort((a, b) => a.due.localeCompare(b.due)).slice(0, 4);
  const day = B.phxDay(c.today), cards = day ? day.cards || 0 : 0;
  const week = B.teaching;
  const lesson = l => `<a class="ph-dl" href="${esc(phagiLessonLink(l))}"><b>${esc(B.fmtW(l.day))} ${esc(l.start || '')}</b><span>${esc(l.title)}<br><small>${esc(l.names)} · ${l.files || l.tasks ? [l.files && 'есть материалы', l.tasks && ('ДЗ: '+l.tasks)].filter(Boolean).join(', ') : 'Подготовить урок'}</small></span></a>`;
  const upcoming = (week?.lessons || []).filter(l => l.day > c.today);
  const recent = (week?.lessons || []).filter(l => l.day < c.today);
  const reviews = week?.reviews || [];
  return `<section class="card ph-card">
    <div class="row between"><h2>${icon('book')}Фаги</h2><a class="muted" href="${B.PHAGI}" target="_blank" rel="noopener">открыть →</a></div>
    ${week?.failed ? '<p class="muted">Не удалось загрузить занятия и ответы. <button class="btn sm" data-act="reloadTeaching">Повторить</button></p>' : ''}
    ${upcoming.length ? '<div class="sub-h">Мои уроки на неделе</div>' + upcoming.map(lesson).join('') : ''}
    ${recent.length ? '<details data-fold="phagi-recent"><summary>Вчерашние уроки</summary>' + recent.map(lesson).join('') + '</details>' : ''}
    ${reviews.length ? '<div class="sub-h">Проверить работы · '+reviews.length+'</div>' + reviews.map(r=>`<a class="ph-dl" href="${esc(B.phagiLink({task:r.id,review:r.uid,role:'teacher'}))}"><b>${esc(r.name)}</b><span>${esc(r.title)}</span></a>`).join('') : ''}
    ${soon.length ? `<div class="sub-h">Моя учёба · сдать</div>${soon.map(x => { const k = B.diff(c.today, x.due); return `<a class="ph-dl ${k < 0 ? 'late' : k <= 1 ? 'near' : ''}" href="${esc(B.phagiTask(x.id))}"><b>${k < 0 ? 'просрочено' : k === 0 ? 'сегодня' : k === 1 ? 'завтра' : B.fmtW(x.due)}</b><span>${esc(x.title)}</span></a>`; }).join('')}` : ''}
    ${cards ? `<p class="muted ph-cards">Карточек за сегодня: ${cards}</p>` : ''}
  </section>`;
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
  return `<a class="card week-cta" href="#/stats">${icon('chart')}<span class="grow"><b>Подведи итоги недели</b><small>5 минут: что мешало и что меняешь</small></span>${icon('right')}</a>`;
}
function weekCard(c){
  const prev = B.get('wk_' + B.add(B.weekStart(c.today), -7));
  const cta = weekInvitation(c.today,new Date());
  return `${(prev?.change || '').trim() ? `<section class="card week-note"><div class="eyebrow">На этой неделе меняю</div><p>${esc(prev.change)}</p></section>` : ''}
    <div data-week-invitation${cta ? '' : ' hidden'}>${cta}</div>`;
}

function agendaKey(e){
  return e.kind === 'shad' ? 'shad:' + e.part + ':' + e.id : e.kind + ':' + e.id;
}
const occurrenceKey = e => agendaKey(e) + ':' + e.on;
const cardIdFor = e => e.kind === 'event' ? B.boardData?.eventId?.(e,e.on) : agendaKey(e);
const cardKey = card => card.source === 'event' ? 'event:' + card.ref : card.id;
function isCrowned(day, id, key){
  return key.startsWith('task:') ? (day.top || []).includes(key.slice(5))
    : day.focus === key && (!day.focusOccurrence || day.focusOccurrence === id);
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
function findFocusCards(date){
  const cards = (B.boardData?.all?.(date) || []).filter(card => card.lane !== 'done');
  const priority = card => (card.source === 'task' ? B.task(card.ref)?.pri : undefined) || 4;
  return cards.sort((a,b) => priority(a) - priority(b));
}
function crownedCard(day,cards){
  for (const id of day.top || []){
    const card = cards.find(candidate=>candidate.id==='task:'+id);
    if (card) return card;
  }
  return cards.find(card=>card.source!=='task' && isCrowned(day,card.id,cardKey(card)));
}
function dayFocus(date, day, cards){
  const byId = new Map(cards.map(card=>[card.id,card]));
  const hidden = new Set(day.focusHidden || []);
  const explicit = crownedCard(day,cards);
  const manual = [...new Set(day.focusExtras || [])].map(id=>byId.get(id)).filter(card=>card && card !== explicit && !hidden.has(card.id));
  const reserved = new Set(manual);
  const available = cards.filter(card=>!hidden.has(card.id) && !reserved.has(card));
  const main = explicit || available.find(card=>card.source === 'shad' && card.part === 'hw')
    || available.find(card=>card.source === 'shad') || available[0] || manual[0];
  if (!cards.length) return '';
  const selected = [main, ...[...manual,...available].filter(card=>card!==main).slice(0,2)].filter(Boolean);
  const rows = selected.map((card,index)=>{
    const title = card.title || 'Без названия';
    const started = B.focus?.current?.()?.timer;
    const live = started?.card === card.id && started.phase === 'work' && B.focus.remaining(started,Date.now()) > 0;
    return `<article class="day-focus-item" data-focus-card="${esc(card.id)}" data-focus-role="${index ? 'extra' : 'main'}">
      <div class="day-focus-item-content"><small>${index ? 'Дополнительное' : icon('crown') + ' Главное дело'}</small><h3>${esc(title)}</h3>
        ${card.context ? `<span class="muted">${esc(card.context)}</span>` : ''}</div>
      <div class="day-focus-actions">
        <button type="button" class="btn ${index ? '' : 'primary '}sm" data-act="focusStartCard" data-id="${esc(card.id)}" data-open="studio" aria-label="${live ? 'Открыть фокус' : 'Начать фокус'} · ${esc(title)}">${icon(live ? 'timer' : 'play')}${live ? 'Открыть фокус' : 'Начать фокус'}</button>
        <button type="button" class="icon-btn" data-act="todayFocusRemove" data-id="${esc(card.id)}" data-d="${date}" aria-label="Убрать из фокуса · ${esc(title)}">${icon('x')}</button>
      </div></article>`;
  }).join('');
  return `<section class="card day-focus"><div class="row between day-focus-head"><h2>Фокус дня</h2>
    <button type="button" class="btn ghost sm" data-act="todayFocusConfigure">Выбрать дела</button></div>
    ${rows || '<p class="muted">Дела для фокуса не выбраны.</p>'}</section>`;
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
B.acts.todayFocusRemove = el => {
  const {id,d:date} = el.dataset;
  const card = date === B.today() && findFocusCards(date).find(candidate=>candidate.id===id);
  if (!card) return;
  B.editDay(date,day=>{
    if (isCrowned(day,id,cardKey(card))) pickMain(day,null);
    day.focusExtras = (day.focusExtras || []).filter(x=>x!==id);
    day.focusHidden = [...new Set([...(day.focusHidden || []),id])];
  });
};
B.acts.todayFocusConfigure = () => {
  const date = B.today(), day = B.day(date), cards = findFocusCards(date);
  if (!cards.length) return;
  const byId = new Map(cards.map(card=>[card.id,card]));
  const main = crownedCard(day,cards);
  const keep = 'keep';
  const oldMain = main?.id || ((day.top || []).length || day.focus ? keep : '');
  const extras = (day.focusExtras || []).filter(id=>id!==oldMain && byId.has(id));
  const field = (name,label,value,legacy)=>`<label class="field">${label}<select name="${name}">
    <option value="">Автоматически</option>${legacy ? `<option value="${keep}" selected>Сохранить прежнюю корону</option>` : ''}
    ${cards.map(card=>`<option value="${esc(card.id)}"${card.id===value ? ' selected' : ''}>${esc([card.title,card.context].filter(Boolean).join(' · '))}</option>`).join('')}
  </select></label>`;
  B.sheet(`<form id="day-focus-form" class="day-focus-form"><h2>Выбрать дела для фокуса</h2>
    ${field('main','Главное дело',oldMain,oldMain===keep)}
    ${field('extra1','Первое дополнительное',extras[0])}
    ${field('extra2','Второе дополнительное',extras[1])}
    <p class="day-focus-error" role="alert" hidden></p>
    <div class="row end"><button type="button" class="btn ghost" data-act="closeSheet">Отмена</button><button type="submit" class="btn primary">Сохранить</button></div></form>`);
  B.$('#day-focus-form').addEventListener('submit',event=>{
    event.preventDefault();
    if (date !== B.today()) return B.closeSheet();
    const form = event.currentTarget, id = form.elements.main.value;
    const extra = [form.elements.extra1.value,form.elements.extra2.value].filter(Boolean);
    const picked = [id===keep ? '' : id,...extra].filter(Boolean);
    const fresh = new Map(findFocusCards(date).map(card=>[card.id,card]));
    if (new Set(picked).size !== picked.length || picked.some(key=>!fresh.has(key))){
      const error = form.querySelector('.day-focus-error');
      error.textContent = new Set(picked).size !== picked.length ? 'Выберите разные дела.' : 'Список дел изменился. Откройте выбор заново.';
      error.hidden = false;
      return;
    }
    B.editDay(date,current=>{
      if (id!==keep) pickMain(current,fresh.get(id));
      current.focusExtras = extra;
      current.focusHidden = (current.focusHidden || []).filter(key=>!picked.includes(key));
    });
    B.closeSheet();
    requestAnimationFrame(()=>B.$('.day-focus [data-act=todayFocusConfigure]')?.focus({preventScroll:true}));
  });
};
function agendaAttrs(e){
  return `data-act="acOpen" data-k="${e.kind}" data-id="${esc(e.id)}" data-on="${e.on}" data-start="${e.start}" data-end="${e.end}" data-part="${e.part || ''}"`;
}
function agendaShadAction(e, date){
  if (e.kind!=='shad') return '';
  const stage=B.shadStage(e.id);
  if(e.part==='hw' && stage===2){
    const link=esc(B.phagiLink({shadHw:e.id,backDay:date}));
    return `<a class="icon-btn" href="${link}" title="Открыть ДЗ" aria-label="Открыть ДЗ">${icon('out')}</a>`;
  }
  if(e.part==='hw' && stage===3){
    return `<button class="icon-btn" data-act="shadSet" data-n="${e.id}" data-s="4" title="Закрыть тему" aria-label="Закрыть тему">${icon('check')}</button>`;
  }
  if (e.part==='web' && stage<2){
    const label=stage===0?'Начать вебинар':'Отметить просмотр';
    return `<button class="icon-btn" data-act="shadSet" data-n="${e.id}" data-s="${stage+1}" title="${label}" aria-label="${label}">${icon(stage===0?'arrow':'check')}</button>`;
  }
  return '';
}
function phagiLessonLink(lesson){
  const {id,day,occurrence} = lesson;
  return B.phagiLink({lesson:id,date:day,role:'teacher',...(occurrence && occurrence!==day ? {occ:occurrence} : {})});
}
function dayEntries(date){
  const entries = B.calendarView?.itemsBetween(date,date) || [];
  const personal = B.calendarView?.itemsBetween(date,date,{includeHidden:true}).filter(item=>item.kind==='task') || [];
  const lessons = (B.teaching?.lessons || []).filter(lesson=>lesson.day===date).map(lesson=>({
    kind:'phagiLesson', id:lesson.id, on:lesson.occurrence || date,
    start:/^\d{2}:\d{2}/.test(lesson.start || '') ? date + 'T' + lesson.start.slice(0,5) : date,
    title:lesson.title, location:lesson.names, link:phagiLessonLink(lesson),
  }));
  const unique = new Map();
  for (const item of entries.concat(personal,lessons)){
    const key = occurrenceKey(item);
    if (!item.ghost && !unique.has(key)) unique.set(key,item);
  }
  return [...unique.values()].sort((a,b)=>a.start.localeCompare(b.start));
}
function agendaRow(date,day,e,next,selectable){
  const timed = e.start.includes('T'), featured = next === e;
  const task = e.kind === 'task' ? B.task(e.id) : null;
  const link = e.kind === 'phagi' ? B.phagiTask(e.id,date) : e.link;
  const detail = e.kind === 'shad' ? [e.part==='hw' ? 'ДЗ' : 'Вебинар',e.course].filter(Boolean).join(' · ')
    : task ? [B.proj(task.proj)?.name,(day.when || {})[e.id]].filter(Boolean).join(' · ') : e.location;
  const title = e.title || 'Без названия', tag = link ? 'a' : 'button';
  const body = `<${tag} class="agenda-line" ${link ? `href="${esc(link)}"` : `type="button" ${agendaAttrs(e)}`}>
      ${timed ? `<time>${e.start<date ? '00:00' : e.start.slice(11,16)}</time>` : ''}${icon(e.kind==='shad' ? 'book' : task || e.calendarTask ? 'list' : 'cal')}
      <span>${featured ? '<small class="agenda-upcoming-label">Дальше</small>' : ''}<b>${esc(title)}</b>${detail ? `<small>${esc(detail)}</small>` : ''}</span></${tag}>`;
  const id = cardIdFor(e), key = agendaKey(e);
  const complete = task ? `<button type="button" class="ac-check${e.done ? ' done' : ''}" data-act="toggleTask" data-id="${esc(e.id)}" aria-pressed="${!!e.done}" aria-label="${e.done ? 'Вернуть' : 'Выполнить'} · ${esc(title)}">${e.done ? '✓' : '○'}</button>`
    : e.calendarTask ? B.calendarView.calendarCheck(e,true) : agendaShadAction(e,date);
  const crown = !e.done && selectable.has(id) ? crownButton(date,key,title,id)
    : isCrowned(day,id,key) ? `<span class="agenda-saved-crown" title="Главное дело" aria-label="Главное дело">${icon('crown')}</span>` : '';
  const actions = complete + crown;
  return `<div class="agenda-entry${timed ? '' : ' agenda-untimed'}${featured ? ' agenda-upcoming' : ''}${e.done ? ' agenda-done' : ''}" data-agenda-key="${esc(occurrenceKey(e))}">
    ${body}${actions ? `<div class="agenda-actions">${actions}</div>` : ''}</div>`;
}
function dayAgenda(date, day, entries, cards){
  const now = new Date(), at = B.ymd(now) + 'T' + B.hm(now.getTime());
  const timed = entries.filter(e=>e.start.includes('T'));
  const allDay = entries.filter(e=>!e.start.includes('T') && (e.kind==='event' && !e.calendarTask || e.kind==='phagiLesson'));
  const withoutTime = entries.filter(e=>!e.start.includes('T') && !allDay.includes(e));
  const next = timed.find(e=>!e.done && e.start>=at);
  const selectable = new Set(cards.map(card=>card.id));
  const row = e => agendaRow(date,day,e,next,selectable);
  const shown = new Set(entries.filter(e=>e.kind==='task').map(e=>e.id));
  const overdue = B.tasks().filter(task=>!shown.has(task.id) && !task.done && task.due && task.due<date)
    .sort((a,b)=>(a.pri||4)-(b.pri||4) || a.due.localeCompare(b.due) || B.compareTasks(a,b));
  const completed = B.tasks().filter(task=>!shown.has(task.id) && task.done && task.doneAt && B.dayOf(task.doneAt)===date);
  const fold = (id,label,rows,render) => rows.length ? `<details class="agenda-fold" data-fold="${id}"><summary>${label} (${rows.length})</summary>${rows.map(render).join('')}</details>` : '';
  return `<section class="card day-agenda">
    <div class="row between"><h2>Расписание</h2><button type="button" class="agenda-link" data-act="todayCalendar" data-d="${date}">В календарь ${icon('right')}</button></div>
    ${quickTask(date)}
    ${allDay.length ? `<div class="agenda-all-day"><h3>Весь день</h3>${allDay.map(row).join('')}</div>` : ''}
    ${timed.map(row).join('') || '<p class="empty sm">Сегодня нет записей со временем.</p>'}
    ${fold('today-without-time','Без времени',withoutTime,row)}
    ${fold('today-overdue','Просрочено',overdue,task=>B.taskRow(task,{crownDate:date,when:(day.when || {})[task.id]}))}
    ${fold('today-completed','Завершено сегодня',completed,task=>B.taskRow(task))}</section>`;
}

const dayEndDefault='22:30';
function planMinutes(value){
  const number=Number(value);
  return Number.isInteger(number)&&number>0&&number<=1440?number:0;
}
function taskMinutes(e, task){
  if(e.kind==='shad'){
    const hours=Number(B.shad.hours?.[e.part]||1);
    return planMinutes(Math.round(hours*12)*5);
  }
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
    (e.kind==='task'||e.kind==='shad'||e.calendarTask)).map(item=>{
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
const noteDateLabel = new Intl.DateTimeFormat('ru-RU', {day:'numeric', month:'long', year:'numeric'});
function readNote(session){
  return session.testing ? B.testNote(session.date) : B.dailyNote(session.date);
}
function selectNoteDay(session, date){
  session.date = date;
  session.dateField.value = date;
  session.base = readNote(session);
  session.id = session.head = null;
  session.editor.set(session.base);
}
function updateNoteHistory(session){
  const {history} = session;
  if (!history) return;
  const dates = B.testNoteDates();
  const key = dates.join(',');
  if (key !== session.dateKey){
    history.replaceChildren(new Option('Выбрать дату', ''),
      ...dates.map(date => new Option(noteDateLabel.format(B.parse(date)), date)));
    session.dateKey = key;
  }
  history.value = dates.includes(session.date) ? session.date : '';
  history.parentElement.hidden = !dates.length;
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
  const latest = readNote(session);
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
  updateNoteHistory(session);
}
function openDayNotes(el, testing){
  const date = el.dataset.d;
  if (!B.calData.validDate(date)) return;
  const action = testing ? 'testDayNotes' : 'dayNotes';
  noteEdit?.destroy();
  B.sheet(`<section class="day-notes-editor">
    <h2>${testing ? 'Журнал тестирования' : 'Заметки дня'}</h2>
    <div class="day-notes-dates">
      <label class="field day-notes-date">Дата<input id="day-notes-date" type="date" data-in="dayNotesDate" min="1900-01-01" max="2199-12-31" required></label>
      ${testing ? '<label class="field" hidden>История<select id="test-note-history" data-in="dayNotesDate"></select></label>' : ''}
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
      const source = `#main [data-act="${action}"]`;
      (B.$(`${source}[data-d="${date}"]`) || B.$(source))?.focus({preventScroll:true});
    });
  });
  const sheet = B.$('#sheet');
  const root = B.$('.day-notes-editor', sheet);
  const session = {testing, root, dateField:B.$('#day-notes-date', root), history:B.$('#test-note-history', root),
    status:B.$('#day-notes-status', root), reload:B.$('#day-notes-reload', root)};
  session.editor = B.noteEditor.mount(B.$('.day-notes-content', root), value => {
    const write = testing ? B.writeTestNote : B.writeDailyNote;
    session.head = write(session.date, session, value) || session.head;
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
}
B.acts.dayNotes = el => openDayNotes(el, false);
B.acts.testDayNotes = el => openDayNotes(el, true);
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
    updateNoteHistory(session);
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
B.views.today = {
  title: 'Сегодня',
  render(){
    const c = B.calc(), d = B.day(c.today);
    const entries = dayEntries(c.today), cards = findFocusCards(c.today);
    const plan=dayPlanning(c.today);
    const date = B.parse(c.today), r = c.days[c.today] || {};
    return `<div class="page today">
      <header class="page-h today-h">
        <div><h1>Сегодня</h1><p class="day-date">${B.WDF[B.wd(c.today)]}, ${date.getDate()} ${B.MONG[date.getMonth()]}</p></div>
        <div class="today-header-actions">
          <button type="button" class="btn today-notes" data-act="dayNotes" data-d="${c.today}" aria-haspopup="dialog"${B.dailyNote(c.today).text.trim() ? ' data-filled aria-label="Заметки, есть запись за сегодня"' : ''}>${icon('pen')}Заметки</button>
          <button type="button" class="btn today-notes" data-act="testNotes">${icon('list')}Тестирование</button>
          <a class="today-stat" href="#/stats" title="Уровень и опыт за сегодня">
            <span>${icon('tree')}<b>${c.level}</b> ур.</span><span><b>${r.xp > 0 ? '+' : ''}${r.xp || 0}</b> XP</span>
          </a>
        </div>
      </header>
      ${weekStrip(c.today)}
      ${weekCard(c)}
      <div class="cols">
        <div class="col">
          ${dayFocus(c.today,d,cards)}
          ${dayPlanningCard(plan)}
          ${dayAgenda(c.today,d,entries,cards)}
        </div>
        <div class="col">
          ${shadCard(c)}
          ${phagiCard(c)}
          ${deadlineCard(c)}
          ${bigCard()}
        </div>
      </div>
    </div>`;
  },
  mount: refreshWeekInvitation,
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

function refreshTodayPlanning(){
  if(!document.hidden&&B.$('.page.today')&&!B.sheetOpen()&&document.activeElement===document.body) B.render();
}
setInterval(refreshTodayPlanning,60000);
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
B.acts.dayNew = el => {
  const box = el.closest('.today-quick'), input = box?.querySelector('.day-new'), date = pdate(el);
  if (!input?.value.trim()) return;
  const task = B.addQuick(input.value.trim(),{due:date,pri:qPri});
  if (!task) return;
  if (task.pri===4 && qPri!==4) B.updTask(task.id,{pri:qPri},true);
  if (qCrown) B.acts.crown({dataset:{id:task.id,d:date}});
  qCrown = false;
  qPri = 4;
  input.value = '';
  quickControls(box);
  // Refresh both the focus choices and the selected timetable, including Enter while the input has focus.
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
