/* Дневник тренировок: явные планы в календаре и фактические записи w_<id>. */
(function(){
const {esc, icon} = B;
B.SPORT_TYPES = {home: 'Тренировка', tread: 'Беговая дорожка', gym: 'Зал', run: 'Бег', bike: 'Велосипед', walk: 'Ходьба', stretch: 'Растяжка', other: 'Другое'};

const onDay = date => B.workouts().filter(w => w.date === date);
/* текст записи: заметка, а у старых записей ещё и упражнения */
B.workoutText = w => {
  const ex = (w.ex || []).filter(e => e.name).map(e => `${e.name}: ${(e.sets || []).map(s => `${s.r}${+s.w ? ' × +' + s.w + ' кг' : ''}`).join(', ')}`);
  return [w.note || '', ex.join('; '), w.min ? B.mins(+w.min) : '', w.dist ? w.dist + ' км' : ''].filter(Boolean).join(' · ');
};
function markDay(date){
  const plan = plansOn(date).find(item => !B.calData.done(item));
  if (plan){
    B.calData.toggle(plan);
    return B.calData.workout(plan);
  }
  const id = B.uid();
  const record = {id, date, type: 'home', note: '', at: Date.now()};
  B.put('w_' + id, record);
  return record;
}
/* снять отметку за день; если в записи есть текст, сначала спросить */
B.unmarkSport = async date => {
  const list = onDay(date);
  if (list.some(w => B.workoutText(w)) && !(await B.confirm('В записи за этот день есть заметка. Снять отметку и удалить её?', 'Удалить', true))) return false;
  list.forEach(w => B.put('w_' + w.id, null));
  return true;
};
B.toggleSport = async date => {
  if (onDay(date).length){ if (await B.unmarkSport(date)) B.toast('Отметка тренировки снята'); return; }
  if (!B.calData.validDate(date) || date > B.today()) return;
  markDay(date);
  B.toast(`<b class="pos">Тренировка отмечена</b> <button class="toast-btn" data-act="sportOpen" data-d="${date}">Заметка</button>`, 4000);
};

B.acts.sportDay = el => { const d = el.dataset.d; if (onDay(d).length) B.sportSheet(d); else B.toggleSport(d); };
/* тренировка за день: заметка и снятие отметки */
B.sportSheet = d => {
  const list = onDay(d), w = list[0]; if (!w) return;
  B.sheet(`<h2>${icon('run')} Тренировка · ${B.WDF[B.wd(d)]}, ${B.fmt(d)}</h2>
    <label class="field">Заметка<textarea rows="5" data-in="sportNoteOld" data-id="${w.id}" placeholder="Что делал: подтягивания 4 × 8, дорожка 20 минут. Как себя чувствовал.">${esc(w.note || '')}</textarea></label>
    ${list.some(x => (x.ex || []).length || x.min) ? `<p class="muted">${esc(list.map(x => B.workoutText(Object.assign({}, x, {note: ''}))).filter(Boolean).join(' · '))}</p>` : ''}
    <div class="row between"><button class="btn ghost danger" data-act="sportDel" data-d="${d}">${icon('x')} Снять отметку</button><button class="btn primary" data-act="closeSheet">Готово</button></div>`);
};
B.acts.sportOpen = el => B.sportSheet(el.dataset.d);
B.inputs.sportNoteOld = el => { const w = B.get('w_' + el.dataset.id); if (w) B.put('w_' + w.id, Object.assign({}, w, {note: el.value}), true); };
B.acts.sportDel = async el => { if (await B.unmarkSport(el.dataset.d)){ B.closeSheet(); B.toast('Отметка тренировки снята'); } };

const monthOf = day => day.slice(0,7);
const monthPath = month => '#/sport/' + month;
const calendarMonth = arg => B.calData.validDate(arg + '-01') ? arg : monthOf(B.today());
let observer, focusDay;

function monthDays(month){
  const first = month + '-01', next = B.addMonth(first,1);
  const count = Math.ceil((B.wd(first) + B.diff(first,next)) / 7) * 7;
  return Array.from({length:count},(_,i)=>B.add(first,i-B.wd(first)));
}
function plannedDays(from, to){
  const byDay = new Map();
  for (const event of B.calData.events().filter(e=>e.sportPlan === true && e.type === 'task' && e.activity === 'gym' && !e.habitId)){
    for (const occurrence of B.calData.occurrences(event,from,to)){
      const day = occurrence.on;
      if (day < from || day > to) continue;
      if (!byDay.has(day)) byDay.set(day,[]);
      byDay.get(day).push(occurrence);
    }
  }
  return byDay;
}
const plansOn = day => plannedDays(day,day).get(day) || [];
const stateText = {planned:'тренировка запланирована', missed:'запланированная тренировка пропущена', done:'тренировка выполнена'};
function workoutState(day, today, planned, logged){
  if (logged) return 'done';
  if (!planned) return '';
  return day < today ? 'missed' : 'planned';
}
const stateLabel = (day,state) => B.fmt(day) + (state ? ', ' + stateText[state] : '');

function planRow(plan, day, records){
  const complete = records.length > 0 || B.calData.done(plan);
  const time = plan.start.length > 10 ? plan.start.slice(11) + ' · ' : '';
  const status = workoutState(day,B.today(),true,complete);
  return `<div class="sport-plan-row">
    <div><strong>${esc(time + plan.title)}</strong><small>${stateText[status]}</small></div>
    ${complete ? '' : `<div class="sport-plan-actions">
      <button type="button" class="btn sm" data-act="sportShowMove" aria-expanded="false">Перенести</button>
      <button type="button" class="btn ghost sm" data-act="sportCancelPlan" data-d="${day}" data-id="${esc(plan.id)}">Отменить план</button>
    </div><form class="sport-plan-move" data-d="${day}" data-id="${esc(plan.id)}" hidden>
      <label class="field">Новая дата<input name="date" type="date" min="1900-01-01" max="2199-12-31" required></label>
      <button type="submit" class="btn primary sm">Сохранить перенос</button>
      <p class="sport-plan-error" role="alert" hidden></p>
    </form>`}
  </div>`;
}
function entryField(w,day){
  const details = w && B.workoutText({...w,note:''});
  return `<div class="sport-entry">
    <label><span>${esc(B.SPORT_TYPES[w?.type] || 'Запись тренировки')}</span>
    <textarea rows="6" data-in="sportEntry" data-d="${day}" data-id="${esc(w?.id || '')}" placeholder="Запись о тренировке">${esc(w?.note || '')}</textarea></label>
    ${details ? `<p class="sport-details">${esc(details)}</p>` : ''}
    <button type="button" class="sport-remove" data-act="sportRemoveEntry" ${w?'':'hidden'}>Удалить запись</button>
  </div>`;
}
function dayEditor(day,plans){
  const records = onDay(day);
  return `<section class="sport-editor" role="dialog" aria-labelledby="sportEditorDate">
    <header><div><small>${B.WDF[B.wd(day)]}</small><h2 id="sportEditorDate">${B.fmt(day)}</h2></div>
      <button class="icon-btn" data-act="sportClose" aria-label="Вернуться к месяцу">${icon('x')}</button></header>
    <div class="sport-editor-body">
      ${plans.length || !records.length ? `<div class="sport-plan">
        ${plans.length ? plans.map(plan=>planRow(plan,day,records)).join('')
          : `<button type="button" class="btn sm" data-act="sportPlanDay" data-d="${day}">Запланировать тренировку</button>`}
      </div>` : ''}
      ${!records.length && day <= B.today() ? `<button type="button" class="btn primary sm sport-mark-done" data-act="sportMarkDone" data-d="${day}">Отметить выполненной</button>` : ''}
      ${(records.length ? records : day <= B.today() ? [null] : []).map(w=>entryField(w,day)).join('')}
    </div>
  </section>`;
}
B.views.sport = {
  title:'Тренировки',
  render(arg){
    const day = B.calData.validDate(arg) ? arg : '';
    const month = day ? monthOf(day) : calendarMonth(arg);
    const first = month + '-01', days = monthDays(month);
    const today = B.today();
    const logged = new Set(B.workouts().map(w=>w.date)), plans = plannedDays(days[0],days.at(-1));
    const title = B.MONF[B.parse(first).getMonth()] + ' ' + month.slice(0,4);
    return `<div class="sport-month" data-month="${month}">
      <header class="sport-heading"><h1>Тренировки</h1>
        <div class="sport-controls"><button class="icon-btn" data-act="sportMonth" data-step="-1" aria-label="Предыдущий месяц">${icon('left')}</button>
          <h2>${title}</h2><button class="icon-btn" data-act="sportMonth" data-step="1" aria-label="Следующий месяц">${icon('right')}</button></div></header>
      <div class="sport-calendar" aria-label="${title}">
        <div class="sport-weekdays">${B.WD.map(w=>`<span>${w}</span>`).join('')}</div>
        <div class="sport-grid" style="--weeks:${days.length/7}">${days.map(d=>{
          if (monthOf(d)!==month) return '<div class="sport-spacer" aria-hidden="true"></div>';
          const state = workoutState(d,today,plans.has(d),logged.has(d));
          return `<button class="sport-date" data-act="sportPick" data-d="${d}"${state ? ` data-sport-state="${state}"` : ''} aria-label="${stateLabel(d,state)}" aria-expanded="${day===d}" ${d===today?'aria-current="date"':''}><span>${Number(d.slice(8))}</span></button>`;
        }).join('')}</div>
      </div>${day?dayEditor(day,plans.get(day)||[]):''}
    </div>`;
  },
  mount(){
    const panel = B.$('.sport-editor');
    if (!panel){
      if (focusDay) B.$(`.sport-date[data-d="${focusDay}"]`)?.focus({preventScroll:true});
      focusDay = '';
      return;
    }
    const anchor = B.$('.sport-date[aria-expanded=true]');
    const position = () => {
      const a = anchor.getBoundingClientRect(), p = panel.getBoundingClientRect(), gap = 8;
      const left = a.right + gap + p.width <= innerWidth-gap ? a.right+gap : a.left-gap-p.width;
      panel.style.setProperty('--sport-left',Math.max(gap,left)+'px');
      panel.style.setProperty('--sport-top',Math.max(gap,Math.min(innerHeight-p.height-gap,a.top+(a.height-p.height)/2))+'px');
    };
    position();
    observer = new ResizeObserver(position);
    observer.observe(panel);
    observer.observe(B.$('.sport-month'));
    panel.querySelectorAll('.sport-plan-move').forEach(form=>form.addEventListener('submit',event=>{
      event.preventDefault();
      movePlan(form);
    }));
    // Keep the phone keyboard closed until the user taps the note.
    panel.querySelector('[data-act=sportClose]').focus({preventScroll:true});
    panel.addEventListener('keydown',e=>{
      if (e.key==='Escape' && !e.isComposing && !B.sheetOpen() && B.$('#dlgScrim').hidden){
        e.preventDefault();B.closeSportDay();
      }
    });
  },
  unmount(){observer?.disconnect();observer=null;}
};
B.acts.sportMonth = el => {
  const month = B.$('.sport-month').dataset.month;
  const next = B.addMonth(month+'-01',Number(el.dataset.step));
  location.hash = monthPath(monthOf(next));
};
B.acts.sportPick = el => {
  const day = el.dataset.d, month = monthOf(day);
  const previous = history.state?.sportMonth;
  if (!B.$('.sport-editor')){
    history.replaceState(null,'',monthPath(month));
    history.pushState({sportMonth:month},'',monthPath(day));
  } else history.replaceState(previous ? {sportMonth:previous} : null,'',monthPath(day));
  B.render(true);
};
B.closeSportDay = () => {
  const day = location.hash.split('/')[2];
  if (!location.hash.startsWith('#/sport/') || !B.calData.validDate(day) || !B.$('.sport-editor')) return false;
  focusDay = day;
  if (history.state?.sportMonth===monthOf(day)) history.back();
  else { history.replaceState(null,'',monthPath(monthOf(day))); B.render(true); }
  return true;
};
B.acts.sportClose = B.closeSportDay;
B.acts.sportPlanDay = el => {
  const day = el.dataset.d;
  if (!B.calData.validDate(day) || plansOn(day).length || onDay(day).length) return;
  const end = B.add(day,1);
  if (!B.calData.validDate(end)) return;
  const id = B.uid();
  B.historyToast('Тренировка запланирована',()=>B.put('e_'+id,{id,title:'Тренировка',proj:'inbox',
    plannerOrigin:'personal',type:'task',activity:'gym',sportPlan:true,start:day,end}));
};
function pendingPlan(day,id){
  if (!B.calData.validDate(day) || onDay(day).length) return;
  const plan = plansOn(day).find(item=>item.id===id);
  if (plan && !B.calData.done(plan)) return plan;
}
B.acts.sportShowMove = el => {
  const form = el.closest('.sport-plan-row').querySelector('.sport-plan-move');
  form.hidden = !form.hidden;
  el.setAttribute('aria-expanded',String(!form.hidden));
  if (!form.hidden) form.elements.date.focus({preventScroll:true});
};
B.acts.sportCancelPlan = el => {
  const {d:day,id} = el.dataset, plan = pendingPlan(day,id);
  if (!plan) return;
  const original = B.get('e_'+id);
  B.historyToast('План тренировки отменён',()=>B.put('e_'+id,original.repeat ?
    {...original,skip:[...new Set([...(original.skip || []),day])]} : null));
};
function movePlan(form){
  const {d:day,id} = form.dataset, plan = pendingPlan(day,id), target = form.elements.date.value;
  const error = form.querySelector('.sport-plan-error');
  function showError(text){
    error.textContent = text;
    error.hidden = false;
  }
  if (!plan) return showError('План уже изменён. Откройте день заново.');
  if (!B.calData.validDate(target) || target === day) return showError('Выберите другую доступную дату.');
  const delta = B.diff(day,target);
  if (!B.calData.valid(B.calData.shifted(plan.end,delta))) return showError('Выберите другую доступную дату.');
  if (plansOn(target).length || onDay(target).length) return showError('На эту дату уже есть тренировка.');
  B.calendarView.movePlannerEvent({...plan,k:'event'},day,target);
  if (!plansOn(target).length) return showError('План уже изменён. Откройте день заново.');
  location.hash = monthPath(target);
  B.toast('Тренировка перенесена');
}
B.acts.sportMarkDone = el => {
  const day = el.dataset.d;
  if (!B.calData.validDate(day) || day > B.today() || onDay(day).length) return;
  B.historyToast('Тренировка отмечена',()=>markDay(day));
};
B.inputs.sportEntry = el => {
  const day = el.dataset.d, note = el.value, existing = B.get('w_' + el.dataset.id);
  if (!B.calData.validDate(day) || (el.dataset.id && (!existing || existing.date!==day))) return;
  if (existing?.note===note || (!existing && (day > B.today() || !note.trim() || onDay(day).length))) return;
  const record = existing || markDay(day);
  if (!record) return;
  B.put('w_' + record.id,{...record,note},true);
  el.dataset.id = record.id;
  el.closest('.sport-entry').querySelector('.sport-remove').hidden = false;
  const cell = B.$(`.sport-date[data-d="${day}"]`);
  if (cell){
    cell.dataset.sportState = 'done';
    cell.setAttribute('aria-label',stateLabel(day,'done'));
  }
  if (!existing){
    const panel = el.closest('.sport-editor'), planPanel = panel.querySelector('.sport-plan'), plans = plansOn(day);
    panel.querySelector('.sport-mark-done')?.remove();
    if (plans.length) planPanel.innerHTML = plans.map(plan=>planRow(plan,day,[record])).join('');
    else planPanel?.remove();
  }
};
B.acts.sportRemoveEntry = async el => {
  const id = el.closest('.sport-entry').querySelector('textarea').dataset.id;
  if (B.get('w_'+id) && await B.confirm('Удалить эту запись о тренировке?', 'Удалить', true)) B.put('w_'+id,null);
};
})();
