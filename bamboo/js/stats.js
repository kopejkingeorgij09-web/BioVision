/* «Итоги» внутри экрана «Сегодня». Опыт и разбор по дням, неделям и месяцам.
   Для недели ещё разбор: причины переносов и вопрос «что меняю на следующей неделе» (документ wk_<понедельник>). */
(function(){
function dayReport(day, sessions, lessons){
  const d=B.day(day), calc=B.calc().days[day], future=day>B.today();
  const history=future?{plan:[],active:[],done:[]}:B.boardData.history(day);
  const tasks=B.list('t_'), dateOf=ts=>ts ? B.dayOf(ts) : '';
  const habits=B.list('h_').filter(h=>h.auto!=='sport'&&(!h.created||day>=h.created)&&(!h.archAt||day<h.archAt));
  const calendar=B.calendarView.itemsBetween(day,day,{includeHidden:true});
  const sessionList=sessions.filter(x=>x.day===day);
  const chosen = d.focus && !d.focus.startsWith('shad:') && !(
    d.focus.startsWith('event:') && B.calData.getEvent(d.focus.slice(6))?.sportPlan === true
  ) ? d.focus : undefined;
  return {
    дата:day,будущий_день:future || undefined,главное:(d.top||[]).map(id=>B.task(id)?.title||id),выбранное:chosen,
    задачи:tasks.filter(t=>t.due===day||dateOf(t.created)===day||dateOf(t.doneAt)===day).map(t=>({
      название:t.title,срок:t.due||undefined,создана:dateOf(t.created)===day?day:undefined,завершена:dateOf(t.doneAt)===day?day:undefined,
      календарь:B.proj(t.proj)?.name,заметка:t.notes||undefined})),
    шаги:tasks.flatMap(t=>(t.subs||[]).filter(s=>dateOf(s.doneAt)===day).map(s=>[t.title,s.t])),
    переносы:tasks.flatMap(t=>(t.postpones||[]).filter(p=>dateOf(p.at)===day).map(p=>[t.title,p.from,p.to,p.why])),
    вложения:B.list('f_').filter(f=>dateOf(f.at)===day).map(f=>({задача:B.task(f.task)?.title,название:f.name})),
    календарь:calendar.map(e=>({тип:e.kind,дело:e.title,начало:e.start,конец:e.end,отметка:e.done||undefined,повтор:e.ghost||undefined})),
    доска:Object.fromEntries(Object.entries(history).map(([k,rows])=>[{plan:'В планах',active:'В работе',done:'Готово'}[k],rows.map(r=>r.title)])),
    переходы:B.boardData.historyLogs(day).filter(x=>dateOf(x.at)===day).map(x=>[B.hm(x.at),x.title,x.before,x.lane]),
    привычки:habits.map(h=>({название:h.name,тип:h.kind,цель:h.target,доля:B.habitVal(h,day)})),
    чтение:(d.read||[]).map(r=>({книга:B.books().find(b=>b.id===r.book)?.title || r.book,мин:r.min,страница:r.page})),
    книжная_полка:B.books().flatMap(b=>{
      const notes=(b.notes||[]).filter(n=>dateOf(n.at)===day).map(n=>({вид:n.k,текст:n.t}));
      const events=[['добавлена',b.added],['начата',b.started],['прочитана',b.finished]].filter(([,d])=>d===day).map(([label])=>label);
      return notes.length||events.length?[{книга:b.title,события:events,заметки:notes}]:[];
    }),
    Альбертс:B.alberts?.pagesOn(day)||0,
    фокус:sessionList.map(x=>({дело:x.title,мин:x.minutes,конец:B.hm(x.at)})),
    старые_записи_помодоро:d.pomo || undefined,
    управление_фокусом:B.focusHistory.activity(day),
    Фаги:{день:B.phxDay(day),сроки:B.phxOn(day),занятия:(lessons?.lessons||[]).filter(x=>x.day===day)
      .map(x=>({урок:x.title,время:x.start,материалы:x.files,задания:x.tasks})),
      ответы:(lessons?.reviews||[]).filter(x=>String(x.submitted||'').startsWith(day)).map(x=>x.title)},
    итоги:calc?{опыт:calc.xp,источники:calc.p,уровень:B.levelOf(calc.total).L}:undefined,
    записи:{разбор:d.review,мысли:d.notes,план:d.plan,условие:d.when}
  };
}
// The same three components and thresholds apply to both periods, including incomplete weeks.
function efficiency(rows){
  if(!rows.length)return null;
  let productive=0, habitSum=0, habitCount=0, study=0;
  for(const r of rows){
    if(r.доска.Готово.length || r.шаги.length || r.фокус.length)productive++;
    for(const h of r.привычки.filter(h=>h.тип!=='weekly')){habitSum+=h.доля;habitCount++;}
    if(r.Альбертс>0 || r.чтение.reduce((n,x)=>n+(x.мин||0),0)+r.фокус.reduce((n,x)=>n+x.мин,0)>=25)study++;
  }
  return {балл:habitCount?Math.round(50*productive/rows.length+30*habitSum/habitCount+20*study/rows.length):null,
    дней:rows.length,дней_с_результатом:productive,баллы_привычек:habitSum,возможных_отметок:habitCount,учебных_дней:study};
}
function weekPrompt(from=B.weekStart(B.today()), lessons=null){
  const today=B.today(),start=B.cfg().start, sessions=B.focusHistory.sessions(),days=Array.from({length:7},(_,i)=>B.add(from,i));
  const rows=days.map(d=>dayReport(d,sessions,lessons));
  const tracked=rows.filter(r=>r.дата<=today && r.дата>=start);
  const prev=tracked.map(r=>B.add(r.дата,-7)).filter(d=>d>=start).map(d=>dayReport(d,sessions,null));
  const data={выбранная_неделя:from,конец:days[6],дата_выгрузки:today,начало_учёта:start,
    индекс:efficiency(tracked),предыдущая_неделя:prev.length===tracked.length?efficiency(prev):null,
    уроки_Фагов:lessons&&!lessons.failed?'доступны':'облачные данные недоступны',
    план_изменений:B.get('wk_'+from)?.change,дни:rows};
  return 'Разбери мою неделю по записям «Зова леса». Что получилось, что мешало, какие привычки изменились? Приведи конкретные дни и три решения для следующей недели. Событие в календаре означает план. Отмечай неполные данные и будущие дни.\n'
    +'Индекс эффективности v2 (0–100) = округлить(50 × доля дней с результатом + 30 × доля выполненных ежедневных привычек + 20 × доля учебных дней). Результат — завершённое дело, шаг или полный фокус-сеанс. Учебный день — страницы Альбертса или суммарно 25 минут чтения и фокуса. Мини-версия привычки даёт 0,5. Без наблюдаемых дней или ежедневных привычек балл не определён. Сравни только одинаковые дни недели при сопоставимой полноте учёта. Укажи разницу в баллах и объясни её по компонентам.\n'
    +JSON.stringify(data,null,2);
}
B.weekPrompt=weekPrompt;
B.acts.aiWeek=async el=>{
  const from=el?.dataset.week || B.weekStart(B.today());
  const prepare=async()=>{
    let feed=null;
    if(B.cloud){
      try{feed=await BVAUTH.teachingWeek(from);}
      catch{feed=null;}
    }
    return weekPrompt(from,feed);
  };
  const pending=prepare();
  try{
    if(typeof ClipboardItem==='function' && navigator.clipboard?.write){
      await navigator.clipboard.write([new ClipboardItem({'text/plain':pending.then(t=>new Blob([t],{type:'text/plain'}))})]);
    }else await navigator.clipboard.writeText(await pending);
    B.toast('Промпт за неделю скопирован');
  }catch{
    const content=await pending;
    B.sheet(`<h2>Промпт за неделю</h2><textarea id="week-copy" readonly rows="12">${B.esc(content)}</textarea><button class="btn primary" data-act="weekCopyAgain">Скопировать текст</button>`);
    B.acts.weekCopyAgain();
  }
};
B.acts.weekCopyAgain=()=>{
  const field=B.$('#week-copy');if(!field)return;
  field.select();
  if(document.execCommand('copy')){B.closeSheet();B.toast('Промпт за неделю скопирован');}
  else B.toast('Текст выделен. Выбери «Копировать».');
};
const {esc, icon} = B;
let mode = 'week', anchor = null;
B.todayStatsWeek = () => { mode = 'week'; anchor = null; };

function range(){
  const t = B.today(), c = B.calc();
  if (mode === 'week'){ const ws = anchor || B.weekStart(t); return {from: ws, to: B.add(ws, 6), label: `${B.fmtS(ws)} – ${B.fmtS(B.add(ws, 6))}`}; }
  if (mode === 'month'){
    const a = B.parse(anchor || t.slice(0, 8) + '01'), from = B.ymd(new Date(a.getFullYear(), a.getMonth(), 1, 12)), to = B.ymd(new Date(a.getFullYear(), a.getMonth() + 1, 0, 12));
    return {from, to, label: `${B.MONF[a.getMonth()]} ${a.getFullYear()}`};
  }
  return {from: c.start, to: t, label: `с ${B.fmt(c.start)}`};
}
function days(r){ const out = []; for (let d = r.from; d <= r.to; d = B.add(d, 1)) out.push(d); return out; }

function summary(list){
  const c = B.calc(), t = B.today();
  let xp = 0, good = 0, past = 0;
  list.forEach(d => {
    const r = c.days[d]; if (!r) return;
    xp += r.xp;
    if (d <= t){ past++; if (r.review) good++; }
  });
  return {xp, good, past};
}

function xpChart(list){
  const c = B.calc();
  let pts = list.map(d => ({k: d, v: (c.days[d] || {}).xp || 0, r: (c.days[d] || {}).result || '', l: B.parse(d).getDate()}));
  if (pts.length > 45){   // всё время: по неделям
    const by = {}; pts.forEach(p => { const w = B.weekStart(p.k); by[w] = by[w] || {k: w, v: 0, r: 'week', l: B.fmtS(w)}; by[w].v += p.v; });
    pts = Object.values(by);
  }
  const max = Math.max(50, ...pts.map(p => Math.abs(p.v)));
  const step = Math.ceil(pts.length / 8);
  return `<div class="bars ${pts.length > 10 ? 'dense' : ''}">${pts.map((p, i) => `<div class="bar-col r-${p.r}" title="${p.r === 'week' ? 'неделя с ' + p.l : B.fmtW(p.k)}: ${p.v > 0 ? '+' : ''}${p.v} XP">
    <span class="bv">${pts.length <= 10 && p.v ? p.v : ''}</span><span class="bw"><i style="height:${(Math.max(0, p.v) / max * 100).toFixed(1)}%"></i></span>
    <span class="bl">${pts.length <= 10 ? B.WD[B.wd(p.k)] : i % step === 0 ? p.l : ''}</span></div>`).join('')}</div>
    <div class="legend"><span><i class="lgd good"></i>с разбором</span><span><i class="lgd some"></i>без разбора</span><span><i class="lgd empty"></i>пустой</span></div>`;
}

function weekReview(r){
  const reasons = {};
  B.tasks().forEach(t => (t.postpones || []).forEach(p => { const d = B.dayOf(p.at); if (d >= r.from && d <= r.to) if (p.why) reasons[p.why] = (reasons[p.why] || 0) + 1; }));
  const top = Object.entries(reasons).sort((a, b) => b[1] - a[1]).slice(0, 3);
  const doc = B.get('wk_' + r.from) || {};
  const c = B.calc(), list = days(r).filter(d => c.days[d]);
  const best = list.slice().sort((a, b) => c.days[b].xp - c.days[a].xp)[0];
  const ended = r.to < B.today() || B.wd(B.today()) >= 5;
  return `<section class="card">
    <h2>${icon('pen')}Разбор недели</h2>
    ${best ? `<p class="muted">Лучший день: ${B.WDF[B.wd(best)]}, ${c.days[best].xp} XP.</p>` : ''}
    ${top.length ? `<div class="sub-h">Почему переносил</div><ul class="plain dots">${top.map(([w, n]) => `<li>${esc(w)} <span class="muted">× ${n}</span></li>`).join('')}</ul>` : '<p class="muted">Переносов не было.</p>'}
    ${ended ? `<label class="field">Что меняю на следующей неделе<textarea rows="3" data-in="wkChange" data-w="${r.from}" placeholder="Одно-два конкретных изменения. Например: главные дела ставить на утро">${esc(doc.change || '')}</textarea></label>
      <p class="hint">Ответ будет висеть на главном экране всю следующую неделю.</p>` : '<p class="hint">Поле для плана на следующую неделю откроется в субботу.</p>'}
    <button class="btn ghost" data-act="aiWeek" data-week="${r.from}">${icon('sparkle')} Скопировать промпт за неделю</button>
  </section>`;
}
B.inputs.wkChange = el => B.put('wk_' + el.dataset.w, {change: el.value, at: Date.now()}, true);

function levelCard(){
  const c=B.calc(), xp=B.XP;
  return `<section class="card level-guide"><h2>${icon('tree')}Уровень ${c.level}</h2>
    <p>Накоплено <b>${B.num(c.total)} XP</b>. До уровня ${c.level+1} осталось <b>${B.num(c.need-c.into)} XP</b>.</p>
    ${B.bar(c.frac)}
    <details><summary>Как считаются уровни</summary>
      <p>Для перехода с первого уровня на второй нужно ${B.need(1)} XP. Каждый следующий переход требует ещё ${B.need(2)-B.need(1)} XP.</p>
      <ul><li>Задача из быстрого ввода «Новое дело» — ${xp.task} XP, задача первого приоритета или главная задача дня — ${xp.taskP1} XP. Выполненный шаг — ${xp.sub} XP.</li>
      <li>Отметка привычки — ${xp.habit} XP, её минимальная версия — ${xp.habit/2} XP. Для еженедельной привычки учитываются отметки в пределах её цели.</li>
      <li>За сданное задание на «Фагах» начисляется ${xp.task} XP.</li></ul>
      <p>У записи, созданной в календаре с типом «Задача», своя отметка выполнения. Она даёт опыт, если связана с привычкой.</p>
    </details></section>`;
}
B.todayStats = () => {
  const r = range(), list = days(r), s = summary(list);
  return `<header class="today-stats-header">
      <h2 id="today-stats-heading" tabindex="-1">Итоги</h2>
      <button type="button" class="btn ghost" data-act="todayStatsClose">${icon('left')} К расписанию</button>
    </header>
    <div class="row between today-stats-period">
      <h3 aria-live="polite">${esc(r.label)}</h3>
      ${mode !== 'all' ? `<div class="row"><button type="button" class="icon-btn" data-act="stShift" data-k="-1" aria-label="Предыдущий период">${icon('left')}</button>
        <button type="button" class="icon-btn" data-act="stShift" data-k="1" aria-label="Следующий период">${icon('right')}</button></div>` : ''}
    </div>
    <div class="toggle wide st-mode" role="group" aria-label="Период итогов">${[['week', 'Неделя'], ['month', 'Месяц'], ['all', 'Всё время']].map(([k, l]) =>
      `<button type="button" class="${mode === k ? 'on' : ''}" aria-pressed="${mode === k}" data-act="stMode" data-k="${k}">${l}</button>`).join('')}</div>
    <div class="cols">
      <div class="col">
        <section class="card"><div class="kpis">
          <div class="kpi"><b>${s.good}/${s.past}</b><span>дней с разбором</span></div>
          <div class="kpi"><b>${s.xp > 0 ? '+' : ''}${B.num(s.xp)}</b><span>XP</span></div>
        </div></section>
        <section class="card"><h3>${icon('chart')} Опыт по дням</h3>${xpChart(list)}</section>
        ${mode === 'week' ? weekReview(r) : ''}
      </div>
      <div class="col">${levelCard()}</div>
    </div>`;
};
function refreshStats(el) {
  const stats = B.$('#today-stats');
  if (!stats || stats.hidden) return;
  stats.innerHTML = B.todayStats();
  stats.querySelector(`[data-act="${el.dataset.act}"][data-k="${el.dataset.k}"]`)?.focus({preventScroll:true});
}
B.acts.stMode = el => {
  if (!['week','month','all'].includes(el.dataset.k)) return;
  mode = el.dataset.k; anchor = null;
  refreshStats(el);
};
B.acts.stShift = el => {
  const k = Number(el.dataset.k);
  if (mode === 'all' || Math.abs(k) !== 1) return;
  const r = range();
  if (mode === 'week') anchor = B.add(r.from, 7 * k);
  else { const a = B.parse(r.from); anchor = B.ymd(new Date(a.getFullYear(), a.getMonth() + k, 1, 12)); }
  refreshStats(el);
};
})();
