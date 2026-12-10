// Read-only compatibility with focus records used by weekly reports.
(function(){
const minute=60000;
const cutoffKey='bamboo-focus-history-cutoff';
function firstLaunch(){
  try {
    const saved=Number(localStorage.getItem(cutoffKey));
    if(Number.isSafeInteger(saved) && saved>0)return saved;
    const now=Date.now();
    localStorage.setItem(cutoffKey,String(now));
    return now;
  } catch {
    // When storage is unavailable, count only endings corroborated by a record.
    return 0;
  }
}
const legacyDeadline=firstLaunch();
let cacheVersion=-1, path=[], operationIndex;
function operations(){
  if(operationIndex?.version===B.ver)return operationIndex;
  const children=new Map(), starts=[];
  const upgrades=B.list('groveupgrade_').filter(item=>Number.isSafeInteger(item?.at))
    .sort((a,b)=>a.at-b.at || (a.id||'').localeCompare(b.id||''));
  const cutover=Math.min(legacyDeadline||Infinity,upgrades[0]?.at??Infinity);
  const adoptions=new Set();
  for(const entry of upgrades)if(entry.adopt)adoptions.add(entry.adopt.id);

  for(const op of B.list('focusop_')){
    if(!op || typeof op.id!=='string' || !op.id || typeof op.parent!=='string' || !Number.isFinite(op.at))continue;
    const sibling=children.get(op.parent);
    if(!sibling || op.at<sibling.at || op.at===sibling.at && op.id<sibling.id)children.set(op.parent,op);
    if(op.timer?.phase==='work' && op.timer.id===op.id)starts.push(op);
  }
  const reviews=new Map();
  for(const review of B.list('grovereview_')){
    if(review?.sessionId && Number.isFinite(review.at))
      reviews.set(review.sessionId,Math.max(reviews.get(review.sessionId)??0,review.at));
  }
  operationIndex={version:B.ver,children,starts,cutover,adoptions,reviews};
  return operationIndex;
}
function historicalLeave(op,next,cutover){
  const s=op.timer, leave=s?.strictOwner && !operations().adoptions.has(s.id) && B.get('focusleave_'+op.id);
  if(leave && leave.owner===s.strictOwner && s.running && Number.isSafeInteger(leave.at)
      && leave.at>=op.at && leave.at<Math.min(s.until,next?.at??Infinity,cutover))return leave.at;
  return null;
}
function chain(){
  if(cacheVersion===B.ver)return path;
  const {children,cutover}=operations();
  path=[];
  const stopped=new Set(),visited=new Set();
  for(let op=children.get('');op && !visited.has(op.id);op=children.get(op.id)){
    visited.add(op.id);
    const s=op.timer;
    if(stopped.has(s?.id)){path.push({...op,timer:null});continue;}
    const leftAppAt=historicalLeave(op,children.get(op.id),cutover);
    if(leftAppAt!=null){
      stopped.add(s.id);
      path.push({...op,leftAppAt});
    }else path.push(op);
  }
  cacheVersion=B.ver;
  return path;
}
let intervalCache;
function workIntervals(){
  if(intervalCache?.version===B.ver)return intervalCache.sessions;
  const {children,starts,cutover,reviews}=operations();
  const result=[];
  // Each work start has a persistent ID. A separate offline start can contribute its
  // own elapsed time even if another branch wins the controls for the live clock.
  for(const first of starts){
    const s=first.timer;
    if(!Number.isFinite(s.total) || s.total<=0)continue;
    const visited=new Set();
    let endedAt=null,elapsed=0;
    for(let op=first;op?.timer?.id===s.id && !visited.has(op.id);op=children.get(op.id)){
      visited.add(op.id);
      const t=op.timer,next=children.get(op.id);
      const edge=next && next.at>=op.at ? next.at : Infinity;
      const leave=historicalLeave(op,next,cutover);
      // Expiry used to be implicit. An unreviewed open timer can only
      // expire before this installation first ran or before a recorded action.
      const latestEvidence=Math.max(legacyDeadline,next?.at??0,reviews.get(s.id)??0);
      const deadline=t.running && Number.isSafeInteger(t.until) && t.until<=latestEvidence ? t.until : Infinity;
      const at=Math.min(edge,deadline,leave??Infinity);
      if(t.running && at>op.at && at<Infinity)elapsed+=at-op.at;
      if(at<Infinity && (at===deadline || (next && next.timer?.id!==s.id) || leave!=null)){
        endedAt=at;
        break;
      }
    }
    if(endedAt!=null && elapsed>0)result.push({id:s.id,endedAt,minutes:elapsed/minute,card:s.card||'',title:s.title||''});
  }
  intervalCache={version:B.ver,sessions:result};
  return result;
}
function sessions(now=Date.now()){
  return workIntervals().filter(s=>s.endedAt<=now).map(s=>({
    id:s.id,day:B.dayOf(s.endedAt),at:s.endedAt,minutes:s.minutes,title:s.title,card:s.card
  })).sort((a,b)=>a.at-b.at || a.id.localeCompare(b.id));
}
function activity(day){
  return chain().flatMap((op,i,ops)=>{
    const previous=ops[i-1]?.timer, timer=op.timer;
    const action=!timer?'сброс':!timer.running?'пауза':timer.id===previous?.id?'продолжение':timer.phase==='break'?'перерыв':'старт';
    const entries=[];
    if(B.dayOf(op.at)===day)entries.push({время:B.hm(op.at),действие:action,дело:(timer || previous)?.title || undefined});
    if(op.leftAppAt!=null && B.dayOf(op.leftAppAt)===day)entries.push({время:B.hm(op.leftAppAt),действие:'выход из приложения',дело:timer?.title || undefined});
    return entries;
  });
}
B.focusHistory={sessions,activity};
})();
