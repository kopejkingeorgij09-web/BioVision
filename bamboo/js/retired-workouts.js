/* Remove retired workout records from local storage, imported backups and cloud snapshots. */
(function(){
const completionOwner = id => /^ec_cal_(.+)_\d{4}-\d{2}-\d{2}$/.exec(id)?.[1];
const workoutOwner = id => /^w_cal_(.+)_\d{4}-\d{2}-\d{2}$/.exec(id)?.[1];
const cardOwner = card => typeof card==='string'
  ? /^event:(.+):(?:single|\d{4}-\d{2}-\d{2})$/.exec(card)?.[1] : undefined;

function purge(docs = B.exportAll().docs){
  const entries = Object.entries(docs);
  const eventIds = new Set(), seriesIds = new Set(), specialCards = new Set(), liveEvents = new Map();
  const habits = new Set(entries.filter(([id,row])=>id.startsWith('h_') && row?.auto==='sport').map(([id])=>id.slice(2)));
  // The retired seeded habit uses this ID, even in partial snapshots without its definition.
  if (!docs.h_sport) habits.add('sport');
  for (const [id,row] of entries){
    if (id.startsWith('e_')){
      if (row?.sportPlan===true){
        eventIds.add(id.slice(2));
        if (row.boardSeriesId) seriesIds.add(row.boardSeriesId);
        if (typeof row.boardCardId==='string' && row.boardCardId.startsWith('event:')) specialCards.add(row.boardCardId);
      } else liveEvents.set(id.slice(2),row);
    } else if (id.startsWith('t_') && !row?.deleted && row?.calendarEntry?.id) liveEvents.set(row.calendarEntry.id,row.calendarEntry);
  }
  for (const [id,row] of entries){
    if (!id.startsWith('w_')) continue;
    const owner = row?.calendarId || workoutOwner(id);
    // A surviving ordinary event can have an independent completion despite an old workout mark.
    if (typeof owner==='string' && owner && !liveEvents.has(owner)) eventIds.add(owner);
  }
  const retiredCard = card => specialCards.has(card) || eventIds.has(cardOwner(card)) || seriesIds.has(cardOwner(card));
  let changed = false;
  function replace(id,row){
    B.put(id,row,true,true);
    changed = true;
  }
  for (const [id,row] of entries){
    if (id.startsWith('w_cal_')){
      const owner = workoutOwner(id), event = liveEvents.get(owner), completion = 'ec_'+id.slice(2);
      if (event?.type==='task' && !event.habitId && !eventIds.has(owner)
          && !Object.hasOwn(docs,completion) && row?.done!==false && (!row?.calendarId || row.calendarId===owner)){
        // Old ordinary calendar tasks used the workout collection for their checkmarks.
        replace(completion,{id:id.slice(2),calendarId:owner,date:id.slice(-10),
          ...(Number.isFinite(row?.at)?{at:row.at}:{})});
      }
    }
    if (id.startsWith('w_') || (id.startsWith('e_') && row?.sportPlan===true)
        || (id.startsWith('h_') && row?.auto==='sport')
        || (id.startsWith('ec_cal_') && eventIds.has(row?.calendarId || completionOwner(id)))
        || (id.startsWith('boardlane_') && retiredCard(id.slice('boardlane_'.length)))
        || ((id.startsWith('boardlog_') || id.startsWith('mainstreak_')) &&
            (retiredCard(row?.card) || habits.has(row?.habitId || row?.habit)))){
      replace(id,null);
    } else if (id.startsWith('d_') && row){
      const patch = {};
      if (row.h && [...habits].some(habit=>Object.hasOwn(row.h,habit))){
        patch.h={...row.h};
        for (const habit of habits) delete patch.h[habit];
      }
      if (typeof row.focus==='string' && row.focus.startsWith('event:') && eventIds.has(row.focus.slice(6))){
        patch.focus='';
        patch.focusOccurrence='';
      }
      if (retiredCard(row.focusOccurrence)) patch.focusOccurrence='';
      for(const field of ['focusExtras','focusHidden']){
        if (Array.isArray(row[field]) && row[field].some(retiredCard)) patch[field]=row[field].filter(card=>!retiredCard(card));
      }
      if (Object.keys(patch).length) replace(id,{...row,...patch});
    } else if (id==='cfg' && row && Object.hasOwn(row,'sportGoal')){
      const next = {...row};
      delete next.sportGoal;
      replace(id,next);
    } else if (id==='habitPins' && Array.isArray(row?.ids) && row.ids.some(habit=>habits.has(habit))){
      replace(id,{...row,ids:row.ids.filter(habit=>!habits.has(habit))});
    }
  }
  return changed;
}

B.retiredWorkouts={purge};
purge();
})();
