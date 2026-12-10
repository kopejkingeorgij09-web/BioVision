/* Snapshot for native home-screen widgets. No profile codes leave the WebView. */
(() => {
  const bridge = window.ZovReminder;
  if (!bridge || !window.B) return;
  const C = B.calData;
  let timer, last = '';
  let habitAcks = [];
  const text = (value, max = 220) => typeof value === 'string' ? value.trim().slice(0, max) : '';
  function details(e){
    let teacher = text(e.teacher || e.instructor), location = text(e.location);
    const notes = text(e.notes, 1600).split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
    if(!teacher){
      const labelled = notes.filter(x=>/^(?:преподаватель|преподаватели|ведущий)\s*:/i.test(x));
      if(labelled.length) teacher = labelled.map(x=>x.replace(/^[^:]+:\s*/, '')).join('\n');
      // The imported MIREA calendar stores teachers after its group and lesson headers.
      // Do not infer a teacher from arbitrary private notes or from a subject's name.
      else if(/^РТУ МИРЭА · ХББО-04-26$/.test(notes[0] || '') && /^\d+-я пара · (?:нечётная|чётная) неделя$/.test(notes[1] || ''))
        teacher = notes.slice(2).join('\n').replace(/(\d)-я подгруппа\s*[—–-]\s*/g, '$1-я п/г · ');
    }
    const building = text(e.building, 70), room = text(e.room, 70);
    if(building || room) location = [building && 'Корпус '+building, room && 'Ауд. '+room, !room && location].filter(Boolean).join(' · ');
    else {
      const match = location.match(/^(.+?)\s*\((В-86|МП-1)\)$/);
      if(match) location = 'Корпус '+match[2]+' · '+(/^ФОК$/i.test(match[1])?'ФОК':'ауд. '+match[1]);
      else if(/^[А-ЯA-Z]-\d[\dа-яa-z]*(?:\s*\/\s*[А-ЯA-Z]-\d[\dа-яa-z]*)*$/i.test(location)) location = 'Ауд. '+location;
    }
    return {location:text(location), teacher:text(teacher)};
  }
  let lastMonth = '';
  function syncMonth(today){
    if (!B.calendarView) return;
    const from = today.slice(0,8)+'01';
    const nextMonth = B.add(from,32).slice(0,8)+'01';
    const to = B.add(B.add(nextMonth,32).slice(0,8)+'01',-1);
    const days = {};
    const entries = B.calendarView.itemsBetween(from,to);
    for(const [date,items] of B.calendarView.eachDay(entries,from,to)){
      days[date] = {count:items.length, rows:items.slice(0,8).map(item=>({
        title:text(item.title,100), time:item.start.startsWith(date+'T') ? item.start.slice(11,16) : ''
      }))};
    }
    const packet = JSON.stringify({op:'monthSnapshot',month:{version:2,from,to,days}});
    if(packet !== lastMonth){bridge.postMessage(packet);lastMonth=packet;}
  }
  function sync(){
    const today = B.ymd(new Date()), until = B.add(today, 14), items = [];
    const push = (kind, id, date, time, title, extra = {}) => {
      if (C.validDate(date) && date <= until)
        items.push({kind, id: String(id), date, time: time || '', title: String(title || '').slice(0,160), ...extra});
    };
    for (const t of B.tasks()) {
      if (t.done || !C.validDate(t.due)) continue;
      push('task', t.id, t.due, t.time, t.title);
      if (t.rep) for (let d = B.nextRep(t.due,t.rep), i=0; d && d<=until && i<100; d=B.nextRep(d,t.rep),i++)
        if(d>=today) push('task',t.id,d,t.time,t.title);
    }
    for (const e of C.events()) for (const x of C.occurrences(e,today,until))
      push('event',e.id,C.dateOf(x.start),x.start.length>10?x.start.slice(11):'',x.title,{end:x.end,...details(x)});
    items.sort((a,b)=>a.date.localeCompare(b.date)||a.time.localeCompare(b.time)||a.title.localeCompare(b.title,'ru'));
    // Bound binder size. Keep overdue work plus the nearest two weeks.
    const packet = JSON.stringify({op:'widgets',items:items.slice(0,300),habitAcks});
    if(habitAcks.length || packet!==last){bridge.postMessage(packet);last=packet;}
    habitAcks=[];
    syncMonth(today);
  }
  // Commands carry the requested final state. A replay after a process restart is idempotent.
  B.applyWidgetHabits = changes => {
    const ack=[];
    for (const change of changes){
      const {id,date,checked,token}=change;
      if (!C.validDate(date) || date>B.today() || typeof checked!=='boolean' || !token) continue;
      const h=B.get('h_'+id);
      if (!h) continue;
      if (!h.arch && !h.auto && (!h.created || date>=h.created) && !!B.habitVal(h,date)!==checked){
        B.editDay(date,d => {
          d.h={...d.h};
          if (checked) d.h[id]=1; else delete d.h[id];
        });
      }
      ack.push({id,date,token});
    }
    if (ack.length && B.persistLocal()){habitAcks=ack;sync();}
  };
  function queue(){clearTimeout(timer);timer=setTimeout(sync,180);}
  B.on('change',queue);
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)sync();});
  window.addEventListener('pageshow',sync);
  sync();
  B.androidReminders?.refresh();
})();
