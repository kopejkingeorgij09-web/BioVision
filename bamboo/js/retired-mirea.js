(function(){
const receiptPrefix='retiredMirea_', taskReceiptPrefix='retiredUniTask_', projectReceiptPrefix='retiredUniProject_';
const namespace=/^mirea(?:[-_:]|$)/i;
const schoolHeader=/^РТУ МИРЭА\s*·\s*ХББО-04-26$/i;
const slotHeader=/^\d+-я пара\s*·\s*(?:неч[её]тная|ч[её]тная) неделя$/i;
const ownerOfCard=card=>typeof card==='string'
  ? /^event:(.+):(?:single|\d{4}-\d{2}-\d{2})$/.exec(card)?.[1] : undefined;
const ownerOfCheck=key=>/^(?:ec|w)_cal_(.+)_\d{4}-\d{2}-\d{2}$/.exec(key)?.[1];
function source(event,id=event?.id){
  if(namespace.test(id || '') || namespace.test(event?.icsUid || ''))return true;
  const notes=typeof event?.notes==='string'?event.notes:'';
  const [school,slot]=notes.split(/\r?\n/).map(line=>line.trim()).filter(Boolean);
  return schoolHeader.test(school || '') && slotHeader.test(slot || '');
}
function collection(records){
  return {
    ids:new Set(records.map(row=>row.id)),
    mireaIds:new Set(records.filter(row=>row.mirea || row.uid).map(row=>row.id)),
    uids:new Set(records.flatMap(row=>row.uid?[row.uid]:[])),
    files:new Set(records.flatMap(row=>row.files||[])),
    cards:new Set(records.flatMap(row=>row.card?[row.card]:[]))
  };
}
let cachedVersion=-1, cached;
function receipts(){
  if(cachedVersion!==B.ver){
    cached=collection(B.list(receiptPrefix).filter(row=>typeof row?.id==='string'));
    cached.projects=new Set(['uni',...B.list(projectReceiptPrefix).filter(row=>typeof row?.id==='string').map(row=>row.id)]);
    cached.tasks=new Set(B.list(taskReceiptPrefix).filter(row=>typeof row?.id==='string').map(row=>row.id));
    cachedVersion=B.ver;
  }
  return cached;
}
function matches(event){
  if(!event || event.plannerId || event.src==='phagi')return false;
  const {ids,uids,projects}=receipts();
  return projects.has(event.proj) || source(event) || ids.has(event.id) || uids.has(event.icsUid) ||
    [event.seriesId,event.boardSeriesId,ownerOfCard(event.boardCardId)].some(id=>ids.has(id) || namespace.test(id || ''));
}
function purge(docs=B.exportAll().docs){
  const entries=Object.entries(docs), events=entries.filter(([key,row])=>key.startsWith('e_') && row && row.src!=='phagi');
  const known=collection(entries.filter(([key,row])=>key.startsWith(receiptPrefix) && typeof row?.id==='string').map(([,row])=>row));
  const projectIds=new Set(['uni',...entries.filter(([key,row])=>key.startsWith(projectReceiptPrefix) && typeof row?.id==='string').map(([,row])=>row.id)]);
  const projectRemoval=new Map();
  let child;
  do {
    child=false;
    for(const [key,row] of entries){
      if(!key.startsWith('p_') || !row || projectRemoval.has(key))continue;
      const id=key.slice(2);
      if(!projectIds.has(id) && !projectIds.has(row.parent))continue;
      projectRemoval.set(key,row);
      projectIds.add(id);
      child=true;
    }
  }while(child);
  const taskReceipts=entries.filter(([key,row])=>key.startsWith(taskReceiptPrefix) && typeof row?.id==='string').map(([,row])=>row);
  const retiredTasks=new Set(taskReceipts.map(row=>row.id)), taskRemoval=new Map();
  for(const [key,row] of entries){
    if(!key.startsWith('t_') || !row || row.src==='phagi')continue;
    const id=key.slice(2);
    if(!projectIds.has(row.proj) && !retiredTasks.has(id))continue;
    taskRemoval.set(key,row);
    retiredTasks.add(id);
    if(row.id && !docs['t_'+row.id])retiredTasks.add(row.id);
    if(row.calendarEntry?.id)known.ids.add(row.calendarEntry.id);
  }
  const retired=known.ids, knownUids=known.uids, removal=new Map();
  // Split series can have fresh IDs. Follow only explicit recurrence or card linkage.
  let found;
  do {
    found=false;
    for(const [key,event] of events){
      const id=key.slice(2), refs=[event.seriesId,event.boardSeriesId,ownerOfCard(event.boardCardId)];
      const mirea=source(event,id) || known.mireaIds.has(id) || knownUids.has(event.icsUid) ||
        refs.some(ref=>known.mireaIds.has(ref) || namespace.test(ref || ''));
      if(mirea && !known.mireaIds.has(id)){
        known.mireaIds.add(id);
        if(event.icsUid)knownUids.add(event.icsUid);
        found=true;
      }
      if(removal.has(key) || (!projectIds.has(event.proj) && !mirea && !retired.has(id) && !refs.some(ref=>retired.has(ref))))continue;
      removal.set(key,event);
      retired.add(id);
      if(event.id && !docs['e_'+event.id])retired.add(event.id);
      if(ownerOfCard(event.boardCardId))known.cards.add(event.boardCardId);
      found=true;
    }
  }while(found);
  const retiredCard=card=>known.cards.has(card) || retired.has(ownerOfCard(card)) || namespace.test(ownerOfCard(card) || '') ||
    (typeof card==='string' && card.startsWith('task:') && retiredTasks.has(card.slice(5)));
  const attachments=row=>[...(row.attachments||[]),...(row.calendarEntry?.attachments||[]),...(row.entryExtras?.attachments||[])];
  const detachedFiles=new Set([...known.files,...taskReceipts.flatMap(row=>row.files||[]),
    ...[...removal.values(),...taskRemoval.values()].flatMap(attachments)]);
  const liveFiles=new Set(entries.filter(([key,row])=>row && !removal.has(key) && !taskRemoval.has(key) && /^(?:e|t)_/.test(key))
    .flatMap(([,row])=>attachments(row)));
  let changed=false;
  function replace(key,value){
    B.put(key,value,true,true);
    changed=true;
  }
  function rememberEvent(id,event={},mirea=false){
    const receipt=receiptPrefix+encodeURIComponent(id), previous=docs[receipt];
    const files=[...new Set([...(previous?.files||[]),...(event.attachments||[])])];
    const uid=previous?.uid || (mirea?event.icsUid:undefined), card=previous?.card || event.boardCardId;
    if(!previous || (mirea && !previous.mirea) || files.length!==(previous.files?.length||0) || uid!==previous.uid || card!==previous.card)
      replace(receipt,{id,...(mirea||previous?.mirea?{mirea:true}:{}),...(uid?{uid}:{}),...(card?{card}:{}),...(files.length?{files}:{})});
  }
  for(const [key,task] of taskRemoval){
    const id=key.slice(2), aliases=[id];
    if(task.id && retiredTasks.has(task.id) && task.id!==id)aliases.push(task.id);
    for(const alias of aliases){
      const receipt=taskReceiptPrefix+encodeURIComponent(alias), previous=docs[receipt];
      const files=[...new Set([...(previous?.files||[]),...attachments(task)])];
      if(!previous || files.length!==(previous.files?.length||0))
        replace(receipt,{id:alias,...(files.length?{files}:{})});
    }
    if(task.calendarEntry?.id)rememberEvent(task.calendarEntry.id,task.calendarEntry);
    replace(key,null);
  }
  for(const [key,event] of removal){
    const id=key.slice(2);
    const mirea=known.mireaIds.has(id);
    rememberEvent(id,event,mirea);
    if(event.id && retired.has(event.id) && event.id!==id)rememberEvent(event.id,event,mirea);
    replace(key,null);
  }
  for(const [key,row] of entries){
    const check=ownerOfCheck(key);
    if((check && (retired.has(row?.calendarId || check) || namespace.test(row?.calendarId || check))) ||
        (key.startsWith('boardlane_') && retiredCard(key.slice('boardlane_'.length))) ||
        ((key.startsWith('boardlog_') || key.startsWith('mainstreak_')) && (retiredCard(row?.card) || retiredCard(row?.owner))) ||
        (key.startsWith('f_') && retiredTasks.has(row?.task)) ||
        (key.startsWith('ef_') && detachedFiles.has(key.slice(3)) && !liveFiles.has(key.slice(3)))){
      replace(key,null);
    }else if(key.startsWith('t_') && row && row.src!=='phagi' && !taskRemoval.has(key) && retiredTasks.has(row.repNext)){
      const {repNext,...task}=row;
      replace(key,task);
    }else if(key.startsWith('d_') && row){
      const patch={};
      const selected=typeof row.focus==='string' && row.focus.startsWith('event:')?row.focus.slice(6):'';
      if(retired.has(selected) || namespace.test(selected) || retiredCard(row.focusOccurrence)){
        patch.focus='';
        patch.focusOccurrence='';
      }
      if(Array.isArray(row.top) && row.top.some(id=>retiredTasks.has(id)))patch.top=row.top.filter(id=>!retiredTasks.has(id));
      if(row.when && Object.keys(row.when).some(id=>retiredTasks.has(id)))
        patch.when=Object.fromEntries(Object.entries(row.when).filter(([id])=>!retiredTasks.has(id)));
      for(const field of ['focusExtras','focusHidden']){
        if(Array.isArray(row[field]) && row[field].some(retiredCard))patch[field]=row[field].filter(card=>!retiredCard(card));
      }
      if(Object.keys(patch).length)replace(key,{...row,...patch});
    }
  }
  for(const key of projectRemoval.keys()){
    const id=key.slice(2), receipt=projectReceiptPrefix+encodeURIComponent(id);
    if(id!=='uni' && !docs[receipt])replace(receipt,{id});
    replace(key,null);
  }
  return changed;
}
B.retiredMirea={matches,purge,eventIds:()=>[...receipts().ids],taskIds:()=>[...receipts().tasks]};
purge();
})();
