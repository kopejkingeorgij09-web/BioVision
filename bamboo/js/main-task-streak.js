(function(){
const prefix='mainstreak_';
const todayPrefix=date=>prefix+date+'_';
const mainOn=date=>B.mainTaskForDay?.(date);

// Different cards can be marked on the same day. Keep each mark separately for
// unchecking and syncing, then count the day once.
function record(date,card,done,details={}){
  const key=todayPrefix(date)+encodeURIComponent(card), existing=B.get(key);
  if(done && !existing)B.put(key,{date,card,...details},true);
  else if(!done && existing)B.put(key,null,true);
}
function taskChange(task,next){
  const date=B.today(), id='task:'+task.id;
  if(!next.done){
    for(const entry of B.list(todayPrefix(date))){
      if(entry?.owner===id)record(date,entry.card,false);
    }
    return;
  }
  if(task.due!==next.due && next.due!==date){
    const slot=next.calendarEntry;
    if(!B.calData?.valid(slot?.start) || !B.calData.valid(slot.end))return;
    if(slot.start>=B.add(date,1) || slot.end<=(slot.end.length===10?date:date+'T00:00'))return;
  }
  const main=mainOn(date);
  const ownSlot=task.calendarEntry && main?.item.kind==='event' &&
    main.item.id===task.calendarEntry.id && (!task.calendarEntry.repeat || main.item.on===task.due);
  if(main?.id===id || ownSlot)record(date,main.id,true,{owner:id});
}
function habitChange(on,before,after){
  if(JSON.stringify(before||{})===JSON.stringify(after||{}))return;
  const date=B.today();
  for(const entry of B.list(todayPrefix(date))){
    const habit=entry?.habit;
    if(habit && entry.on===on && before?.[habit] && !after?.[habit])record(date,entry.card,false);
  }
  const main=mainOn(date);
  if(main?.item.kind!=='event' || main.item.on!==on)return;
  const habitId=B.calData.getEvent(main.item.id)?.habitId, habit=habitId && B.get('h_'+habitId);
  if(habit && !habit.auto && !habit.arch && !before?.[habitId] && after?.[habitId])
    record(date,main.id,true,{habit:habitId,on});
}
B.mainTaskHistory={
  onWrite(key,before,after){
    if(key.startsWith('t_') && before && after && !before.deleted && !after.deleted && !!before.done!==!!after.done)
      taskChange(before,after);
    else if(key.startsWith('d_') && (before?.h || after?.h))habitChange(key.slice(2),before?.h,after?.h);
  },
  calendar(event,done){
    const date=B.today(), id=B.boardData.eventId(event,event.on);
    if(!done || mainOn(date)?.id===id)record(date,id,done);
  }
};
B.mainTaskStreak=(date=B.today())=>{
  const completed=new Set(B.list(prefix).map(entry=>entry?.date));
  const completedToday=completed.has(date);
  let count=0, day=completedToday ? date : B.add(date,-1);
  while(completed.has(day)){
    count++;
    day=B.add(day,-1);
  }
  return {count,completedToday};
};
})();
