// Commands form a chain in the synced bamboo collection. Two offline clients can append
// without overwriting each other's documents. Only one successor advances a given state.
(function(){
const {esc,icon}=B, minute=60000;
const channels={rain:'Дождь',fireplace:'Камин',forest:'Лес',brown:'Коричневый шум',white:'Белый шум',ocean:'Океан',wind:'Ветер',cafe:'Кофейня',stream:'Лесной ручей'};
const defaults={mode:'timer',work:25,short:5,long:15,every:4,masterVolume:70,warmth:56,card:'',sound:false,chime:true,notify:false,chimeVolume:70,rain:35,fireplace:20,
  species:'mixed'};
function pref(k){
  const base=defaults[k] ?? 0,raw=B.get('focuspref_'+k)?.value ?? B.cfg().pomo?.[k] ?? base;
  if(k==='mode')return raw==='pomo'?'pomo':'timer';
  if(k.startsWith('mute_'))return raw===true;
  if(typeof base==='boolean')return raw===true;
  if(typeof base!=='number')return typeof raw==='string'?raw:base;
  if(k==='work')return Number.isFinite(Number(raw))?B.clamp(Math.round(Number(raw)),20,120):base;
  const volume=['masterVolume','warmth','chimeVolume'].includes(k)||Object.hasOwn(channels,k);
  return Number.isFinite(Number(raw))?B.clamp(Math.round(Number(raw)),volume?0:1,volume?100:k==='every'?20:180):base;
}
const set=(k,value)=>B.put('focuspref_'+k,{value});
const duration=k=>Math.max(1,Math.min(180,Number(pref(k))||defaults[k]))*minute;
const loadedAt=Date.now();
let cacheVersion=-1, path=[], operationIndex;
function operations(){
  if(operationIndex?.version===B.ver)return operationIndex;
  const children=new Map(), starts=[];
  const upgrades=B.list('groveupgrade_').filter(item=>Number.isSafeInteger(item?.at))
    .sort((a,b)=>a.at-b.at || (a.id||'').localeCompare(b.id||''));
  const cutover=Math.min(loadedAt,upgrades[0]?.at??Infinity);
  const adoptions=new Map();
  for(const entry of upgrades)if(entry.adopt && !adoptions.has(entry.adopt.id))adoptions.set(entry.adopt.id,entry.adopt);

  for(const op of B.list('focusop_')){
    if(!op || typeof op.id!=='string' || !op.id || typeof op.parent!=='string' || !Number.isFinite(op.at))continue;
    const sibling=children.get(op.parent);
    if(!sibling || op.at<sibling.at || op.at===sibling.at && op.id<sibling.id)children.set(op.parent,op);
    if(op.timer?.phase==='work' && op.timer.id===op.id)starts.push(op);
  }
  operationIndex={version:B.ver,children,starts,cutover,adoptions};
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
function current(){
  const op=chain().at(-1);
  return op?.leftAppAt!=null?{...op,timer:null}:op;
}
const remaining=(s,now)=>s?.running ? Math.max(0,s.until-now) : s?.left || 0;
const expired=(s,now)=>!!s?.running && s.until<=now;
let intervalCache;
function workIntervals(){
  if(intervalCache?.version===B.ver)return intervalCache.sessions;
  const {children,starts,cutover,adoptions}=operations();
  const result=[];
  // Each work start has a persistent ID. A separate offline start can contribute its
  // own elapsed time even if another branch wins the controls for the live clock.
  for(const first of starts){
    const s=first.timer;
    if(!Number.isFinite(s.total) || s.total<=0)continue;
    const active=[],pauses=[],visited=new Set();
    let endedAt=null,until=null;
    for(let op=first;op && !visited.has(op.id);op=children.get(op.id)){
      visited.add(op.id);
      const t=op.timer,next=children.get(op.id);
      const edge=next && next.at>=op.at ? next.at : Infinity;
      const leave=historicalLeave(op,next,cutover);
      const deadline=t.running && Number.isSafeInteger(t.until)?t.until:Infinity;
      const at=Math.min(edge,deadline,leave??Infinity);
      const segment=t.running?active:pauses;
      if(at>op.at)segment.push([op.at,at===Infinity?null:at]);
      if(at===deadline && t.running && at<Infinity || next && next.timer?.id!==s.id || leave!=null){
        endedAt=at===Infinity?null:at;
        break;
      }
      if(!next){
        if(t.running && deadline<Infinity)until=deadline;
        break;
      }
    }
    result.push({id:s.id,startedAt:first.at,endedAt,until,active,pauses,card:s.card||'',title:s.title||'',
      target:s.target||adoptions.get(s.id)?.target||null,totalMs:s.total,species:s.target?.variant?null:s.species});
  }
  intervalCache={version:B.ver,sessions:result};
  return result;
}
const spent=(intervals,now)=>intervals.reduce((sum,[from,to])=>sum+Math.max(0,Math.min(now,to??now)-from),0);
function sessions(now=Date.now()){
  return workIntervals().filter(s=>s.endedAt!=null && s.endedAt<=now).map(s=>({
    id:s.id,day:B.dayOf(s.endedAt),at:s.endedAt,minutes:spent(s.active,now)/minute,title:s.title,card:s.card
  })).filter(s=>s.minutes>0).sort((a,b)=>a.at-b.at || a.id.localeCompare(b.id));
}
function timeByCard(now=Date.now()){
  const totals=new Map();
  for(const s of workIntervals())if(s.card){
    const used=spent(s.active,now);
    if(used<=0)continue;
    const card=B.boardData?.resolveCardId?.(s.card) || s.card;
    totals.set(card,(totals.get(card)||0)+used);
  }
  return totals;
}
function activity(day){
  return chain().flatMap((op,i,ops)=>{
    const previous=ops[i-1]?.timer, timer=op.timer;
    const action=!timer?'сброс':!timer.running?'пауза':timer.id===previous?.id?'продолжение':timer.phase==='break'?'перерыв':'старт';
    const entries=[];
    if(B.dayOf(op.at)===day)entries.push({время:B.hm(op.at),действие:action,дело:(timer || previous)?.title || undefined});
    if(op.leftAppAt!=null && B.dayOf(op.leftAppAt)===day)entries.push({время:B.hm(op.leftAppAt),действие:'саженец увял',дело:timer?.title || undefined});
    return entries;
  });
}
const species=[
  {id:'spruce',name:'Ель',price:0,conifer:true}, {id:'aspen',name:'Осина',price:0}, {id:'alder',name:'Ольха',price:0},
  {id:'pine',name:'Сосна',price:10,conifer:true}, {id:'birch',name:'Берёза',price:20},
  {id:'rowan',name:'Рябина',price:24}, {id:'maple',name:'Клён',price:32}, {id:'oak',name:'Дуб',price:40},
  {id:'linden',name:'Липа',price:44}, {id:'larch',name:'Лиственница',price:48,conifer:true},
  {id:'willow',name:'Ива',price:54}, {id:'fir',name:'Пихта',price:60,conifer:true}
];
// One extra planting costs five ordinary 25-minute sessions.
const seedlingPrice=25;
const sounds=[{id:'stream',name:'Лесной ручей',price:18}];
const stock=new Map([...species,...sounds].map(item=>[item.id,item]));
const strictAvailable=()=>typeof window.ZovFocus?.postMessage==='function';
const strictSince=()=>0;
const spruceKinds=[
  {id:'spruce',variant:'abies',name:'Ель обыкновенная',latin:'Picea abies',rarity:'Обычная',price:1,conifer:true},
  {id:'blue-spruce',variant:'pungens',name:'Ель колючая',latin:'Picea pungens',rarity:'Необычная',price:5,conifer:true},
  {id:'serbian-spruce',variant:'omorika',name:'Ель сербская',latin:'Picea omorika',rarity:'Редкая',price:12,conifer:true}
];
const forestId='spruce-1', ruleVersion=1;
const spruceByVariant=variant=>spruceKinds.find(kind=>kind.variant===variant);
function growthForProgress(progress){
  const {sproutProgress,matureGrowth}=window.GroveLedger.rules;
  return Math.max(0,(progress-sproutProgress)/(1-sproutProgress)*matureGrowth);
}
let chosenPlant=null, placement=null;
function scaleFor(minutes,depth=null){
  return (.48+.67*B.clamp((minutes-20)/100,0,1))*(depth>=4?1.32:1);
}
// Only intervals started with a seed can plant. Pre-grove timers remain in focus history.
let forestCache;
function legacyForest(now=Date.now()){
  if(forestCache?.ver===B.ver && forestCache.at<=now && now<forestCache.next)return forestCache.model;
  const ops=chain(),trees=[],seen=new Set(),{adoptions}=operations();
  let next=Infinity;
  for(let i=0;i<ops.length;i++){
    const op=ops[i],s=op.timer;
    if(s?.phase!=='work' || s.target || adoptions.has(s.id) || !s.species || typeof s.id!=='string' || !Number.isFinite(s.total) || s.total<20*minute || seen.has(s.id))continue;
    const successor=ops[i+1];
    // Older clients do not annotate a reset or replacement of a newly planted tree.
    const replaced=successor && (successor.abandoned===s.id || s.species && successor.timer?.id!==s.id);
    const abandonedAt=op.leftAppAt ?? (replaced?successor.at:Infinity);
    const completed=s.running && s.until<=Math.min(successor?.at ?? Infinity,abandonedAt);
    const at=completed?s.until:abandonedAt;
    if(at>now){next=Math.min(next,at);continue;}
    const minutes=s.total/minute, storedDepth=B.get('focusdepth_'+s.id)?.value;
    const depth=completed && Number.isInteger(storedDepth) && storedDepth>=1 && storedDepth<=5?storedDepth:null;
    const tree={id:s.id,day:B.dayOf(at),at,minutes,depth,withered:!completed,title:s.title || '',card:s.card || '',
      species:species.some(kind=>kind.id===s.species)?s.species:'spruce',
      scale:completed?scaleFor(minutes,depth):.30,
      coins:completed?Math.floor(minutes/5):0};
    trees.push(tree);seen.add(s.id);
  }
  trees.sort((a,b)=>a.at-b.at || a.id.localeCompare(b.id));
  // Replay purchases against coins earned by that moment. Two offline purchases
  // may race. Every device accepts the same affordable orders and charges each item once.
  const purchases=B.list('focusbuy_').filter(p=>p && typeof p.id==='string' && stock.has(p.item) && Number.isFinite(p.at))
    .sort((a,b)=>a.at-b.at || a.id.localeCompare(b.id));
  const owned=new Set(species.filter(item=>item.price===0).map(item=>item.id)), extraTrees=[];
  const walletEvents=[];
  let coins=0,earned=0;
  function earn(tree){
    if(tree.coins>0){
      coins+=tree.coins;
      walletEvents.push({id:'legacy:'+tree.id,at:tree.at,coins:tree.coins});
    }
  }
  for(const p of purchases){
    if(p.at>now){next=Math.min(next,p.at);break;}
    while(earned<trees.length && trees[earned].at<=p.at)earn(trees[earned++]);
    const item=stock.get(p.item);
    if(p.kind==='seedling'){
      if(!owned.has(item.id) || !species.includes(item) || coins<seedlingPrice)continue;
      coins-=seedlingPrice;
      walletEvents.push({id:'legacy-purchase:'+p.id,at:p.at,coins:-seedlingPrice});
      extraTrees.push({id:'seed-'+p.id,day:p.day || B.dayOf(p.at),at:p.at,minutes:0,coins:0,depth:null,
        purchased:true,species:item.id,scale:.65,withered:false});
    }else if(!owned.has(item.id) && coins>=item.price){
      owned.add(item.id);coins-=item.price;
      if(item.price>0)walletEvents.push({id:'legacy-purchase:'+p.id,at:p.at,coins:-item.price,
        ...(sounds.includes(item)?{purchase:true,item:item.id}:{})});
    }
  }
  while(earned<trees.length)earn(trees[earned++]);
  const allTrees=trees.concat(extraTrees).sort((a,b)=>a.at-b.at || a.id.localeCompare(b.id));
  const model={trees:allTrees,walletEvents};
  forestCache={ver:B.ver,at:now,next,model};
  return model;
}
function treePosition(tree,index){
  if(Number.isFinite(tree.x) && Number.isFinite(tree.z))return {x:tree.x,z:tree.z};
  const xyz=window.FocusGrove?.plantPosition(index,tree.id);
  return xyz?{x:xyz[0],z:xyz[2]}:{x:0,z:0};
}
function hiddenLegacyIds(legacy,active){
  const migrations=B.list('grovecleanup_');
  const present=new Set(legacy.map(t=>t.id));
  if(active)present.add(active.id);
  return new Set(migrations.filter(m=>m?.version===1 && present.has(m.keepId) && Array.isArray(m.removeIds))
    .flatMap(m=>m.removeIds.filter(id=>typeof id==='string' && id!==m.keepId)));
}
let meadowCache;
function forestModel(now=Date.now()){
  if(meadowCache?.version===B.ver && meadowCache.now<=now && now<meadowCache.next)return meadowCache.model;
  const old=legacyForest(now), s=current()?.timer,{adoptions}=operations();
  const activeOld=s?.phase==='work' && !s.target && !adoptions.has(s.id) && s.species && !expired(s,now) ? s : null;
  const hidden=hiddenLegacyIds(old.trees.concat(Array.from(adoptions.values())),activeOld);
  const intervals=workIntervals(), byId=new Map(intervals.map(session=>[session.id,session]));
  const legacy=old.trees.map((tree,index)=>({...tree,...treePosition(tree,index),legacy:true,
    progress:tree.withered?0:1,plantedAt:byId.get(tree.id)?.startedAt??tree.at,sproutedAt:tree.at})).filter(tree=>!hidden.has(tree.id));
  if(activeOld){
    const startedAt=byId.get(activeOld.id)?.startedAt??current().at;
    const tree={id:activeOld.id,legacy:true,day:B.dayOf(startedAt),at:startedAt,plantedAt:startedAt,sproutedAt:startedAt,active:true,
      title:activeOld.title,species:activeOld.species,scale:scaleFor(activeOld.total/minute),withered:false,
      progress:B.clamp(1-remaining(activeOld,now)/activeOld.total,0,1)};
    legacy.push({...tree,...treePosition(tree,old.trees.length)});
  }
  const inherited=legacy.filter(tree=>!tree.withered && tree.species==='spruce').map(tree=>({
    ...tree,variant:'abies',forestId,price:0,baseGrowth:growthForProgress(tree.progress),
    history:[byId.get(tree.id)].filter(Boolean).map(s=>({
      sessionId:s.id,startedAt:s.startedAt,endedAt:s.endedAt,title:s.title,card:s.card,day:B.dayOf(s.startedAt),
      activeMinutes:spent(s.active,now)/minute,pauseMinutes:spent(s.pauses,now)/minute,depth:tree.depth
    }))
  }));
  for(const adopted of adoptions.values())if(byId.has(adopted.id)&&!hidden.has(adopted.id))inherited.push({
    ...adopted.target,plantedAt:adopted.plantedAt,sproutedAt:adopted.plantedAt,baseGrowth:adopted.baseGrowth
  });
  const reviews=B.list('grovereview_');
  const running=intervals.filter(row=>row.target && !hidden.has(row.target.id));
  const replay=window.GroveLedger.replay({now,sessions:running,inherited,reviews,dayOf:B.dayOf,
    walletEvents:old.walletEvents.concat(B.list('grovesound_'))});
  const grafted=new Map(legacy.map(t=>[t.id,t]));
  const managed=replay.trees.map(t=>{
    const prior=grafted.get(t.id), ongoing=t.history.some(h=>h.sessionId===s?.id && !expired(s,now));
    const adoption=adoptions.get(t.id);
    let progress=prior && !t.history.some(h=>h.sessionId!==prior.id) ? prior.progress : t.progress;
    if(Number.isFinite(adoption?.progress)){
      const baseline=adoption.baseGrowth+adoption.activeMinutes;
      const available=window.GroveLedger.rules.matureGrowth-baseline;
      const fraction=available>0?B.clamp((t.growth-baseline)/available,0,1):1;
      progress=adoption.progress+(1-adoption.progress)*fraction;
    }
    grafted.delete(t.id);
    return {...prior,...t,species:spruceByVariant(t.variant)?.id||'spruce',day:B.dayOf(t.plantedAt),
      at:t.plantedAt,progress,active:ongoing || !!prior?.active,scale:prior?.scale ?? .84};
  });
  const declined=new Set(replay.walletHistory.filter(row=>row.accepted===false).map(row=>row.id));
  const trees=[...grafted.values(),...managed].filter(t=>!t.purchased || !declined.has('legacy-purchase:'+t.id.slice(5)))
    .sort((a,b)=>a.plantedAt-b.plantedAt || a.id.localeCompare(b.id));
  const reviewed=new Set(reviews.filter(Boolean).map(r=>r.sessionId));
  const pending=running.filter(row=>row.endedAt!=null && row.endedAt<=now &&
    spent(row.active,now)>0 && !reviewed.has(row.id)).sort((a,b)=>b.endedAt-a.endedAt);
  const model={...replay,trees,pending,unlockedSounds:replay.unlockedItems};
  meadowCache={version:B.ver,now,next:Math.min(replay.nextAt,forestCache.next,activeOld?now+500:Infinity),model};
  return model;
}
const planting={species:spruceKinds,sounds,model:forestModel,scaleFor,summary(now){
  const {trees,coins}=forestModel(now),grown=trees.filter(t=>!t.withered&&!t.pending);
  return {count:grown.length,withered:trees.filter(t=>t.withered).length,minutes:sessions(now).reduce((sum,t)=>sum+t.minutes,0),coins};
}};
function plantingTarget(){
  if(!chosenPlant)return null;
  if(chosenPlant.draft)return chosenPlant.draft;
  const tree=forestModel().trees.find(t=>t.id===chosenPlant.id);
  if(!tree || tree.withered || !tree.variant)return null;
  return {id:tree.id,forestId,variant:tree.variant,price:tree.price,x:tree.x,z:tree.z,rulesVersion:ruleVersion};
}
function append(action,selectedCard){
  const head=current(), now=Math.max(Date.now(),head?.at || 0), old=head?.timer, finished=expired(old,now);
  if(finished)tick();
  const id=B.uid(), mode=pref('mode');
  let timer;
  if(action==='toggle' && old && !finished){
    timer=old.running ? {...old,running:false,left:remaining(old,now)} : {...old,running:true,until:now+old.left};
    delete timer.strict;delete timer.strictOwner;
  } else if(action==='reset')timer=null;
  else{
    const advance=finished && mode==='pomo' && old.mode==='pomo' && old.phase==='work' && action==='toggle';
    const count=action!=='start' && mode==='pomo' && old?.mode==='pomo' ? (old.count || 0)+(finished && old.phase==='work' ? 1 : 0) : 0;
    const phase=action==='break'||advance ? 'break' : 'work';
    const total=duration(phase==='work'?'work':advance && count%pref('every')===0?'long':'short');
    const card=selectedCard || activeCards().find(c=>c.id===pref('card'));
    timer={id,phase,count:mode==='pomo'?count:0,mode,card:card?.id || '',title:card?.title || '',
      total,left:total,running:true,until:now+total};
    if(phase==='work'){
      timer.target=plantingTarget();
      if(!timer.target){
        B.toast('Выбери ель и место посадки перед началом фокуса');
        return false;
      }
      if(groveDay)lastGroveDay=groveDay=B.today();
    }
    if(card && phase==='work' && card.lane==='plan')B.boardData.move(card,'active');
  }
  const op={id,parent:head?.id || '',at:now,timer};
  if(old?.phase==='work' && !finished && old.id!==timer?.id)op.abandoned=old.id;
  B.put('focusop_'+id,op,false,true);
  if(timer?.target && timer.id!==old?.id)chosenPlant=null;
  B.persistLocal();
  B.androidReminders?.focusChanged?.();
  tick();
  return true;
}
const format=ms=>{const sec=Math.ceil(ms/1000);return B.pad(Math.floor(sec/60))+':'+B.pad(sec%60);};

const activeCards=()=>B.boardData.all(B.today()).filter(card=>card.lane!=='done');
const channelIcons={rain:'cloud',fireplace:'flame',forest:'tree',brown:'wave',white:'wave',ocean:'waves',wind:'wind',cafe:'cup',stream:'waves'};
const glyphs={
  wave:'<path d="M3 13h2l2-7 3 13 3-15 3 14 2-8 2 3h1"/>',
  waves:'<path d="M2 8c3 0 3-3 6-3s3 3 6 3 3-3 6-3M2 15c3 0 3-3 6-3s3 3 6 3 3-3 6-3"/>',
  wind:'<path d="M3 9h12a3 3 0 1 0-3-3M2 13h16a3 3 0 1 1-3 3M4 17h4"/>',
  cup:'<path d="M4 9h12v5a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5zM16 10h2a2.5 2.5 0 0 1 0 5h-2M3 21h16M7 3v3m4-3v3"/>',
  sliders:'<path d="M3 6h3m5 0h10M3 12h10m5 0h3M3 18h2m5 0h11"/><circle cx="8.5" cy="6" r="2.5"/><circle cx="15.5" cy="12" r="2.5"/><circle cx="7.5" cy="18" r="2.5"/>',
  sound:'<path d="M4 9h4l5-4v14l-5-4H4zM16 8a6 6 0 0 1 0 8M19 5a10 10 0 0 1 0 14"/>',
  muted:'<path d="M4 9h4l5-4v14l-5-4H4zM17 9l5 6m0-6-5 6"/>'
};
const symbol=k=>glyphs[k]?`<svg class="ic" viewBox="0 0 24 24" aria-hidden="true">${glyphs[k]}</svg>`:icon(k);
const quickOrder=['rain','fireplace','forest','ocean','wind','cafe','brown','white','stream'];
const channelAvailable=key=>key!=='stream' || forestModel().unlockedSounds.includes(key);
const presets={
  hearth:{name:'У камина',values:{fireplace:70,rain:36,brown:10,warmth:75}},
  woodland:{name:'После дождя',values:{forest:74,rain:18,wind:15,warmth:54}},
  shore:{name:'У моря',values:{ocean:72,wind:27,warmth:42}}
};
const options=(obj,value)=>Object.entries(obj).map(([k,title])=>`<option value="${esc(k)}" ${k===value?'selected':''}>${esc(title)}</option>`).join('');
const inFocus=()=>/^#\/board\/focus(?:\/|$)/.test(location.hash);
const subpage=()=>['customize','themes','atmosphere'].includes(location.hash.split('/')[3])?'customize':'studio';
const isStudio=()=>inFocus() && subpage()==='studio';
let audio, bus, warmthFilter, unlocked=false, audioError='',lastEnded='',lastNative='',widgetKey='',widgetDay='';
let engineTransport='',legacyStart=0;
const buffers=new Map(),live=new Map(),preview=new Map();
const mixValue=key=>preview.has(key)?preview.get(key):pref(key);
function transport(now=Date.now()){
  const data=B.get('focuspref_sound') || {};
  const playing=pref('sound'), elapsed=Number(data.elapsed) || 0;
  // Older clients only stored the on/off switch.
  if(playing && !data.at && !legacyStart)legacyStart=now;
  if(!playing)legacyStart=0;
  return {playing,at:data.at || legacyStart,elapsed,
    position:elapsed+(playing?Math.max(0,now-(data.at || legacyStart)):0)};
}
function setTransport(playing,reset=false){
  const now=Date.now(), elapsed=reset?0:transport(now).position;
  B.put('focuspref_sound',{value:playing,elapsed,at:now});
  mix();
}
async function unlock(){
  try{
    audio ||= new (window.AudioContext || window.webkitAudioContext)();
    if(!bus){
      bus=audio.createGain();
      warmthFilter=audio.createBiquadFilter();warmthFilter.type='highshelf';warmthFilter.frequency.value=2400;
      const limiter=audio.createDynamicsCompressor();
      limiter.threshold.value=-12;limiter.knee.value=8;limiter.ratio.value=5;
      warmthFilter.connect(bus);bus.connect(limiter);limiter.connect(audio.destination);
    }
    if(audio.state!=='running')await audio.resume();
    unlocked=audio.state==='running';audioError='';mix();
  }catch{audioError='На этом устройстве не удалось включить звук';B.toast(audioError);}
}
async function buffer(name){
  if(!buffers.has(name))buffers.set(name,fetch('focus/audio/'+name+'.m4a?v=2')
    .then(r=>{if(!r.ok)throw Error(String(r.status));return r.arrayBuffer();}).then(raw=>audio.decodeAudioData(raw))
    .catch(error=>{buffers.delete(name);throw error;}));
  return buffers.get(name);
}
function stopChannel(key){
  const slot=live.get(key);live.delete(key);
  if(!slot?.node)return;
  const now=audio.currentTime;
  slot.gain.gain.cancelScheduledValues(now);
  slot.gain.gain.setTargetAtTime(0,now,.025);
  slot.node.stop(now+.14);
}
function mix(){
  if(!unlocked)return;
  const t=transport(), version=[t.playing,t.at,t.elapsed].join('/');
  if(version!==engineTransport){for(const key of live.keys())stopChannel(key);engineTransport=version;}
  bus.gain.setTargetAtTime(mixValue('masterVolume')/100,audio.currentTime,.05);
  warmthFilter.gain.setTargetAtTime((50-mixValue('warmth'))*.14,audio.currentTime,.07);
  for(const key in channels){
    const value=t.playing && channelAvailable(key) && !pref('mute_'+key)?mixValue(key)/100:0;
    const playing=live.get(key);
    if(!value){if(playing)stopChannel(key);continue;}
    if(playing){playing.gain?.gain.setTargetAtTime(value,audio.currentTime,.05);continue;}
    const slot={};live.set(key,slot);
    buffer(key).then(buf=>{
      if(live.get(key)!==slot)return;
      const node=audio.createBufferSource(),gain=audio.createGain();
      node.buffer=buf;node.loop=true;gain.gain.value=0;
      gain.gain.setTargetAtTime(mixValue(key)/100,audio.currentTime,.1);
      node.connect(gain);gain.connect(warmthFilter);Object.assign(slot,{node,gain});
      node.onended=()=>{node.disconnect();gain.disconnect();};
      node.start(0,(transport().position/1000)%buf.duration);
    }).catch(()=>{if(live.get(key)!==slot)return;live.delete(key);audioError='Не удалось загрузить запись «'+channels[key]+'»';B.toast(audioError);});
  }
}
async function playChime(){
  try{
    const buf=await buffer('chime'),node=audio.createBufferSource(),gain=audio.createGain();
    gain.gain.value=pref('chimeVolume')/100;node.buffer=buf;node.connect(gain);gain.connect(audio.destination);
    node.onended=()=>{node.disconnect();gain.disconnect();};node.start();
  }catch{B.toast('Не удалось воспроизвести сигнал');}
}
function updateNative(label){
  if(!window.ZovDesktop || label===lastNative)return;
  lastNative=label;window.ZovDesktop.postMessage(JSON.stringify({op:'focusClock',label}));
}
function widgetSnapshot(){
  const now=Date.now(),s=current()?.timer, day=B.today(), list=sessions(now);
  return {title:s?.title || (s?.phase==='break'?'Перерыв':'Фокус'),until:s?.running?s.until:0,strictSince:strictSince(),notify:pref('notify'),
    chime:pref('chime') && pref('chimeVolume')>0,
    clock:format(s?.running?0:s?.left ?? duration('work')),scene:'forest',
    plan:activeCards().slice(0,3).map(c=>c.title.slice(0,150)),
    week:Array.from({length:7},(_,i)=>list.filter(x=>x.day===B.add(day,i-6)).reduce((n,x)=>n+x.minutes,0))};
}
function groveSnapshot(){
  const scene=window.FocusGrove;
  if(!scene)return null;
  const now=Date.now(), forest=forestModel(now), s=current()?.timer;
  const active=forest.trees.find(t=>t.active);
  const trees=forest.trees.filter(t=>!t.pending && t!==active).map((t,index)=>
    [...scene.widgetTree(t,index),t.withered?1:t.progress]);
  const sprout=active?.pending?active.forecast?.sproutAt:null;
  const seed=active && (!active.pending || sprout!=null)?scene.widgetTree(active,forest.trees.length):null;
  const visual=seed && !active.legacy?{visualFrom:sprout??now,visualProgress:active.pending?window.GroveLedger.rules.sproutProgress:active.progress,
    visualPerMs:(1-window.GroveLedger.rules.sproutProgress)/(window.GroveLedger.rules.matureGrowth*minute)}:{};
  return {place:B.groveLocation?.current(),trees,
    session:s?{title:typeof s.title==='string'?s.title.slice(0,120):'',phase:s.phase,until:s.running?s.until:0,
      left:s.running?0:s.left,total:s.total,strictSince:strictSince(),seed,...visual}:null};
}
function syncWidget(){
  if(!window.ZovDesktop)return;
  const snapshot=widgetSnapshot(),key=JSON.stringify(snapshot);
  if(key!==widgetKey){widgetKey=key;window.ZovDesktop.postMessage(JSON.stringify({op:'focusWidget',snapshot}));}
  widgetDay=B.today();
}
function alertEnd(s){
  const text=s.phase==='break'?'Перерыв завершён':s.mode==='pomo'?'Интервал помодоро завершён':'Таймер завершён';
  B.toast(text);
  if(unlocked && pref('chime'))void playChime();
  if(pref('notify') && !window.ZovDesktop && !window.ZovReminder && window.Notification?.permission==='granted'){
    const options={body:s.title || 'Зов леса',tag:'zov-focus-'+s.id,silent:true};
    const display=async()=>{
      const registration=await navigator.serviceWorker?.getRegistration();
      if(registration)await registration.showNotification(text,options);
      else new Notification(text,options);
    };
    display().catch(()=>{});
  }
}
const alertWindow=60000, alertStorage='bamboo-focus-recent-alerts';
function announceCompletion(s){
  const claim=()=>{
    const now=Date.now();
    if(now<s.until || now-s.until>=alertWindow)return;
    try{
      const stored=JSON.parse(localStorage.getItem(alertStorage)||'[]');
      const recent=(Array.isArray(stored)?stored:[]).filter(item=>item && item.until>now-alertWindow);
      if(recent.some(item=>item.id===s.id))return;
      recent.push({id:s.id,until:s.until});
      localStorage.setItem(alertStorage,JSON.stringify(recent));
    }catch{/* Private browsing may disable storage; lastEnded still deduplicates in this window. */}
    alertEnd(s);
  };
  if(navigator.locks?.request)navigator.locks.request(alertStorage,claim).catch(claim);
  else claim();
}
const offeredDepth=new Set();
function openDepth(sessionId){
  const session=workIntervals().find(row=>row.id===sessionId && row.target);
  const now=Date.now();
  if(!session || session.endedAt==null || session.endedAt>now || !B.sheet)return;
  const entry=forestModel(now).trees.flatMap(t=>t.history||[]).find(h=>h.sessionId===sessionId);
  if(!entry)return;
  const recorded=B.list('grovereview_').filter(r=>r?.sessionId===sessionId)
    .sort((a,b)=>a.at-b.at || a.id.localeCompare(b.id)).at(-1);
  const offsets=recorded?.distractions?.map(pair=>pair.map(at=>(at-session.startedAt)/minute))||[];
  offeredDepth.add(sessionId);
  const recordedPauses=session.pauses.filter(([start,end])=>end>start);
  B.sheet(`<section class="gr-rating" data-focus-rating="${esc(sessionId)}">
    <h2>Как прошёл фокус?</h2>
    <p>${esc(session.title||'Сеанс фокуса')} · ${forestTime(entry.activeMinutes)} активной работы</p>
    <p class="hint">Паузы таймера · ${forestTime(entry.pauseMinutes)}</p>
    ${recordedPauses.length?`<ul class="gr-pauses">${recordedPauses.map(([start,end])=>`<li>${B.hm(start)}–${B.hm(end)}</li>`).join('')}</ul>`:''}
    <form class="gr-review-form" id="grove-review">
      <label class="field">Оценка<select name="depth">${options({'':'Без оценки',1:'1 · часто отвлекался',2:'2',3:'3',4:'4',5:'5 · полностью погрузился'},String(recorded?.depth??''))}</select></label>
      <details class="entry-extra"${offsets.length?' open':''}><summary>Указать отвлечения</summary>
        <p class="hint">Введи начало и конец в минутах от старта сеанса. Время, уже попавшее в паузу, будет исключено только один раз.</p>
        ${Array.from({length:Math.max(3,offsets.length)},(_,i)=>`<div class="gr-review-row">
          <label class="field">Начало<input type="number" step="any" min="0" name="from" value="${offsets[i]?.[0]??''}"></label>
          <label class="field">Конец<input type="number" step="any" min="0" name="to" value="${offsets[i]?.[1]??''}"></label>
        </div>`).join('')}
      </details>
      <p class="hint">Зачтено ${forestTime(entry.creditedMinutes)} · прирост ${B.num(entry.growth,1)} · монеты +${coinValue(entry.earned)}</p>
      <p role="alert" data-review-error hidden></p>
      <div class="fr-sheet-foot"><button type="button" class="btn ghost" data-act="closeSheet">Оценить позже</button>
        <button type="submit" class="btn primary">Сохранить</button></div>
    </form></section>`);
  document.querySelector('#grove-review')?.addEventListener('submit',event=>{
    event.preventDefault();
    const form=event.currentTarget, values=new FormData(form), from=values.getAll('from'), to=values.getAll('to');
    const distractions=[];
    for(let i=0;i<from.length;i++){
      if(!from[i]&&!to[i])continue;
      const a=Number(from[i])*minute,b=Number(to[i])*minute;
      if(!from[i] || !to[i] || !Number.isFinite(a) || !Number.isFinite(b) || a<0 || b<=a || Math.round(b)>session.endedAt-session.startedAt){
        const error=form.querySelector('[data-review-error]');
        error.textContent='Укажи начало и конец отвлечения в пределах сеанса.';
        error.hidden=false;
        return;
      }
      distractions.push([session.startedAt+Math.round(a),session.startedAt+Math.round(b)]);
    }
    const id=B.uid(), depth=Number(values.get('depth'))||null;
    B.put('grovereview_'+id,{id,sessionId,at:Date.now(),depth,distractions},false,true);
    B.persistLocal();B.closeSheet();B.toast('Оценка сохранена');
  });
}
function offerDepth(now){
  if(document.hidden || !isStudio() || !B.sheet || B.sheetOpen?.())return;
  if(document.querySelector('#dlgScrim:not([hidden])'))return;
  if(document.activeElement?.matches('input,textarea,select,[contenteditable=true]'))return;
  const session=forestModel(now).pending.find(row=>!offeredDepth.has(row.id));
  if(session)openDepth(session.id);
}
function tick(){
  const s=current()?.timer,now=Date.now(),done=expired(s,now);
  const time=format(s?remaining(s,now):duration('work'));
  const clock=document.querySelector('[data-focus-clock]');if(clock && clock.textContent!==time)clock.textContent=time;
  const line=document.querySelector('[data-focus-progress]');
  if(line)line.value=s?B.clamp(1-remaining(s,now)/s.total,0,1):0;
  if(isStudio() && !document.hidden)updateGrowingTree(now);
  if(window.ZovDesktop && widgetDay!==B.today())syncWidget();
  updateNative(s&&!done?(s.running?'':'Ⅱ ')+time:'');
  offerDepth(now);
  if(!done){lastEnded='';return;}
  if(lastEnded===s.id)return;
  lastEnded=s.id;syncWidget();
  if(now-s.until<alertWindow)announceCompletion(s);
  if(inFocus() || document.querySelector('.bd-focus-session'))B.render();
}


function act(action,label,iconName,cls='',extra=''){
  return `<button type="button" class="fr-button ${cls}" data-act="${action}" ${extra}>${iconName?symbol(iconName):''}<span>${esc(label)}</span></button>`;
}
function iconButton(action,label,iconName,extra=''){
  return `<button type="button" class="fr-icon" data-act="${action}" aria-label="${esc(label)}" title="${esc(label)}" ${extra}>${symbol(iconName)}</button>`;
}
const soundPlaying=()=>pref('sound') && unlocked && audio.state==='running';
const playLabel=()=>soundPlaying()?'Приостановить фон':'Воспроизвести фон';
const audible=()=>quickOrder.filter(k=>channelAvailable(k) && !pref('mute_'+k) && pref(k)>0);
function fader(key,label,compact=false){
  const value=pref(key), channel=Object.hasOwn(channels,key), muted=channel && pref('mute_'+key);
  return `<div class="fr-fader ${compact?'fr-compact':''}" data-muted="${muted}">
    ${channel?iconButton('focusMute',muted?'Включить канал «'+label+'»':'Выключить канал «'+label+'»',channelIcons[key],
        `data-key="${key}" aria-pressed="${!muted}"`):''}
    <label><span>${esc(label)}</span><output aria-hidden="true">${value}%</output>
    <input type="range" min="0" max="100" value="${value}" style="--volume:${value}%" data-in="focusPref" data-key="${key}" aria-label="${esc(label)}"></label></div>`;
}
function miniPlayer(){
  const selected=audible(), summary=selected.map(k=>channels[k]).join(' · ') || 'Тишина';
  const keys=[...new Set([...selected,...quickOrder])].slice(0,5);
  const folded=selected.length>2?selected.slice(0,2).map(k=>channels[k]).join(' · ')+' +'+(selected.length-2):summary;
  return `<div class="fr-player">
    ${iconButton('focusSound',playLabel(),soundPlaying()?'pause':'play')}
    <details class="fr-quick" data-fold="focus-quick"><summary aria-label="Быстрый микшер · ${esc(summary)}">
      <span class="fr-playing" data-playing="${soundPlaying()}">${soundPlaying()?'Играет':'На паузе'}</span>
      <strong>${esc(folded)}</strong>${symbol('sliders')}</summary>
      <section class="fr-pop"><div class="fr-card-heading"><h3>Быстрый микшер</h3>${iconButton('focusAudioReset','Сбросить воспроизведение фона','repeat')}</div>
        ${keys.map(k=>fader(k,channels[k],true)).join('')}
        <a class="fr-pop-link" href="#/board/focus/customize">Открыть микшер ${icon('arrow')}</a>
      </section></details>
    ${iconButton('focusAudioReset','Сбросить фон к началу','repeat')}</div>`;
}
let groveDay='', lastGroveDay='', groveExpanded=false;
const bySpecies=id=>spruceKinds.find(kind=>kind.id===id)||stock.get(id)||spruceKinds[0];
const visibleTrees=forest=>groveDay?forest.trees.filter(tree=>tree.day===groveDay ||
  tree.history?.some(row=>row.day===groveDay || row.endedAt!=null && B.dayOf(row.endedAt)===groveDay)):forest.trees;
const coinValue=coins=>B.num(Math.floor(Math.max(0,coins||0)*100)/100,2);
function forestTime(minutes=0){
  const rounded=Math.round(minutes*10)/10;
  if(rounded<60)return `${B.num(rounded,1)} мин`;
  const hours=Math.floor(rounded/60), rest=rounded-hours*60;
  return `${hours} ч${rest?' '+B.num(rest,1)+' мин':''}`;
}
const coinMark='<span class="gr-coin" aria-hidden="true"></span>';
function speciesMark(id){
  return `<span class="gr-species-mark" data-species="${esc(id)}" aria-hidden="true">${icon(bySpecies(id).conifer?'tree':'leaf')}</span>`;
}
const spruceSilhouettes={
  abies:{color:'#39714c',crown:'M20 3C18 10 16 13 13 16L17 16Q12 23 8 24L13 24Q8 31 4 33Q11 35 17 33L17 40H23V33Q29 36 36 33Q31 31 27 24L32 24Q27 21 23 16L27 17Q23 12 20 3Z'},
  pungens:{color:'#568b81',crown:'M20 5Q17 12 13 16L15 17Q10 24 7 26L12 26Q8 31 3 35Q10 38 17 35V41H23V35Q31 38 37 35Q31 31 28 26L33 26Q29 22 25 17L28 17Q24 12 20 5Z'},
  omorika:{color:'#2d6352',crown:'M20 2Q19 11 15 16L18 15Q15 23 13 24L17 23Q12 30 10 34Q14 36 18 35V42H22V35Q26 37 31 34Q27 30 23 23L27 24Q23 20 22 15L25 16Q22 10 20 2Z'}
};
function spruceThumbnail(kind){
  const silhouette=spruceSilhouettes[kind?.variant];
  if(!silhouette)return speciesMark(kind?.id||'spruce');
  return `<span class="gr-species-mark gr-spruce-thumb" data-species="${kind.id}" aria-hidden="true"><svg viewBox="0 0 40 44" width="32" height="34">
    <path d="${silhouette.crown}" fill="${silhouette.color}"/><path d="M20 8v33M20 30l-9-3M20 24l7-3M20 18l-4-3" stroke="#fff" stroke-opacity=".27" stroke-linecap="round" fill="none"/></svg></span>`;
}
B.acts.focusGroveScope=el=>{
  groveDay=el.dataset.scope==='day'?(lastGroveDay||B.today()):'';
  B.render(true);
};
function chooseGroveDay(day){
  if(!day || !/^\d{4}-\d{2}-\d{2}$/.test(day) || day>B.today() || B.ymd(B.parse(day))!==day)return;
  lastGroveDay=groveDay=day;
  B.render(true);
}
B.acts.focusGroveDay=el=>chooseGroveDay(el.dataset.day);
B.inputs.focusGroveDate=(el,event)=>{
  if(event.type!=='change')return;
  if(el.value && el.validity.valid)chooseGroveDay(el.value);
  el.value=groveDay;
};
B.acts.focusGroveExpand=()=>{groveExpanded=!groveExpanded;B.render(true);};
B.acts.focusDuration=()=>{
  const work=pref('work');
  B.sheet(`<section class="gr-length"><h2>Длительность фокуса</h2>
    <div class="gr-length-picks" role="group" aria-label="Выбрать длительность">${[20,25,45,60,90,120].map(n=>
      `<button type="button" class="btn" data-act="focusMinutes" data-minutes="${n}" aria-pressed="${n===work}">${n} мин</button>`).join('')}</div>
    ${input('work','Своя длительность, от 20 до 120 минут',120,20)}
    <div class="fr-sheet-foot"><button type="button" class="btn primary" data-act="closeSheet">Готово</button></div></section>`);
};
B.acts.focusMinutes=el=>{
  const minutes=Number(el.dataset.minutes);
  if(!Number.isInteger(minutes) || minutes<20 || minutes>120)return;
  set('work',minutes);B.closeSheet();
};
function placeKind(kind,x,z){
  const draft={id:B.uid(),forestId,variant:kind.variant,price:kind.price,x,z,rulesVersion:ruleVersion};
  chosenPlant={id:draft.id,draft};
  placement=null;
  B.render(true);
}
function pickFromGrove(hit){
  if(hit.kind==='tree')return openPlant(hit.id);
  if(hit.kind!=='ground' || !placement || !Number.isFinite(hit.x) || !Number.isFinite(hit.z))return;
  const x=Math.round(hit.x*100)/100,z=Math.round(hit.z*100)/100;
  const occupied=forestModel().trees.some(t=>Math.hypot(x-t.x,z-t.z)<2.5);
  if(occupied){B.toast('Выбери место чуть дальше от дерева');return;}
  placeKind(placement,x,z);
}
B.acts.focusNursery=()=>{
  const forest=planting.model();
  B.sheet(`<section class="gr-nursery"><h2>Питомник елового леса</h2>
    <p class="gr-purse">${coinMark} Доступно <strong>${coinValue(forest.coins)}</strong></p>
    <p class="hint">За 5 минут активного фокуса начисляется одна монета. Выбирай любую ель и место для неё.</p>
    <div class="gr-species-list">${spruceKinds.map(kind=>
      `<button class="gr-choice" type="button" data-act="focusSpecies" data-species="${kind.id}">
        ${spruceThumbnail(kind)}<span><b>${kind.name}</b><small>${kind.latin} · ${kind.rarity}</small></span>${kind.price} ${coinMark}</button>`
    ).join('')}</div>
  </section>`);
};
B.acts.focusSpecies=el=>{
  const kind=spruceKinds.find(x=>x.id===el.dataset.species);
  if(!kind)return;
  placement=kind;
  chosenPlant=null;
  groveDay='';
  B.closeSheet();
  if(!isStudio())location.hash='#/board/focus/studio';
  B.render(true);
};
B.acts.focusPlacementCancel=()=>{
  placement=null;
  chosenPlant=null;
  B.render(true);
};
function dateAndTime(at){
  if(!Number.isFinite(at))return '';
  return B.fmt(B.dayOf(at))+' · '+B.hm(at);
}
function plantStage(tree){
  return tree.pending?'Ожидает посадки':tree.withered?'Засохла':
    window.FocusGrove?.growthStage(tree.progress)?.label||'Растёт';
}
function contribution(row,tree){
  const label=tree.sproutedBy===row.sessionId?'Появился росток':row.live?'В процессе':'';
  const spending=[];
  if(row.deposit>0)spending.push('Из кошелька '+coinValue(row.deposit));
  if(row.invested>0)spending.push('В посадку '+coinValue(row.invested));
  if(row.freeEarned>0)spending.push('В кошелёк +'+coinValue(row.freeEarned));
  const before=(row.activeMinutes||0)-(row.postSproutMinutes||0);
  return `<li><time>${dateAndTime(row.startedAt)}</time>
    <div><b>${esc(row.title||'Фокус без дела')}</b><small>${forestTime(row.activeMinutes)}${label?' · '+label:''}${row.depth?' · '+row.depth+'/5':''}</small>
      ${row.invested>0?`<small>До всхода · ${forestTime(before)}</small>`:''}
      ${row.postSproutMinutes>0?`<small>После всхода · ${forestTime(row.postSproutMinutes)} · прирост ${B.num(row.growth,1)}</small>`:''}
      ${spending.length?`<small>${spending.join(' · ')}</small>`:''}</div>
    ${row.endedAt!=null && workIntervals().some(s=>s.id===row.sessionId&&s.target)?
      `<button type="button" class="btn sm" data-act="focusRate" data-id="${esc(row.sessionId)}" aria-label="Оценка сеанса ${esc(row.title||'фокуса')}">${icon('pen')}</button>`:''}
  </li>`;
}
function stageHistory(tree){
  if(tree.legacy || !tree.sproutedAt || !window.FocusGrove)return [];
  const rules=window.GroveLedger.rules;
  let previous=plantStage({...tree,progress:rules.sproutProgress}),growth=0;
  const rows=[];
  for(const entry of tree.history){
    if(entry.endedAt==null || !entry.growth)continue;
    growth+=entry.growth;
    const progress=Math.min(1,rules.sproutProgress+(1-rules.sproutProgress)*growth/rules.matureGrowth);
    const stage=plantStage({...tree,progress});
    if(stage!==previous)rows.push({at:entry.endedAt,stage});
    previous=stage;
  }
  return rows;
}
function openPlant(id){
  const tree=forestModel().trees.find(t=>t.id===id);
  if(!tree)return;
  const kind=bySpecies(tree.species), history=tree.history||[], stages=stageHistory(tree);
  const totals=new Map();
  for(const row of history){
    const name=row.title||'Фокус без дела',key=row.card||name, prior=totals.get(key)||{name,minutes:0,count:0};
    totals.set(key,{name,minutes:prior.minutes+row.activeMinutes,count:prior.count+1});
  }
  const eligible=!tree.withered && !!tree.variant, origin=history.find(row=>row.sessionId===tree.sproutedBy);
  B.sheet(`<section class="gr-plant-card">
    <header>${speciesMark(kind.id)}<div><h2>${esc(kind.name)}</h2><p>${plantStage(tree)}${kind.latin?' · '+kind.latin:''}</p></div></header>
    <dl><div><dt>Посадка</dt><dd>${dateAndTime(tree.plantedAt)}</dd></div>
      ${tree.pending?`<div><dt>Внесено</dt><dd>${coinValue(tree.paid)} из ${tree.price} ${coinMark}</dd></div>`:
        `<div><dt>Первый росток</dt><dd>${dateAndTime(tree.sproutedAt)}${origin?.title?' · '+esc(origin.title):''}</dd></div>`}
      <div><dt>В фокусе</dt><dd>${forestTime(history.reduce((total,row)=>total+row.activeMinutes,0))}</dd></div></dl>
    ${history.length?`<h3>История роста</h3><ol class="gr-plant-log">${history.map(row=>contribution(row,tree)).join('')}</ol>`:''}
    ${stages.length?`<details class="entry-extra"><summary>Стадии к концу сеанса</summary><ul>${stages.map(row=>`<li>${dateAndTime(row.at)} · ${esc(row.stage)}</li>`).join('')}</ul></details>`:''}
    ${Array.from(totals.values()).some(t=>t.count>1)?`<details class="entry-extra"><summary>Итого по делам</summary><ul>${Array.from(totals.values(),t=>`<li>${esc(t.name)} · ${forestTime(t.minutes)}</li>`).join('')}</ul></details>`:''}
    <div class="fr-sheet-foot">${eligible?act('focusContinueTree',tree.pending?'Продолжить посадку':'Продолжить выращивание','tree','primary',`data-id="${esc(tree.id)}"`):''}
      ${act('focusForestHistory','История леса','chart')}</div></section>`);
}
B.acts.focusOpenPlant=el=>openPlant(el.dataset.id);
B.acts.focusContinueTree=el=>{
  const tree=forestModel().trees.find(t=>t.id===el.dataset.id);
  if(!tree || tree.withered || !tree.variant)return;
  placement=null;chosenPlant={id:tree.id};
  B.closeSheet();B.render(true);
  if(liveWork(current()) && ((current().timer.target?.id||current().timer.id)!==tree.id)){
    B.toast('Выбор применится к следующему сеансу');
  }
};
function forestActivity(forest){
  const events=[];
  for(const tree of forest.trees){
    if(tree.sproutedAt!=null && tree.sproutedAt!==tree.plantedAt && !tree.withered && !tree.legacy)events.push({tree,at:tree.sproutedAt,label:'Появился росток'});
    for(const row of stageHistory(tree))events.push({tree,at:row.at,label:row.stage});
    for(const row of tree.history||[])if(row.endedAt!=null)events.push({tree,at:row.endedAt,
      label:(row.title||'Фокус без дела')+' · '+forestTime(row.activeMinutes)});
  }
  return events.sort((a,b)=>b.at-a.at);
}
function readyForest(){
  return B.list('groveready_').filter(item=>item?.forestId===forestId && Number.isFinite(item.at))
    .sort((a,b)=>a.at-b.at).at(0);
}
B.acts.focusForestHistory=()=>{
  const forest=forestModel(), done=readyForest(), events=forestActivity(forest);
  B.sheet(`<section class="gr-forest-history"><h2>История елового леса</h2>
    ${done?`<p>Лес готов · ${dateAndTime(done.at)}</p>`:act('focusForestReady','Отметить лес готовым','check')}
    ${forest.trees.length?`<ol class="gr-plant-log">${forest.trees.map(tree=>`<li><time>${dateAndTime(tree.plantedAt)}</time>
      <button type="button" class="btn ghost" data-act="focusOpenPlant" data-id="${esc(tree.id)}">${speciesMark(tree.species)} <span>${esc(bySpecies(tree.species).name)}<small>${plantStage(tree)}</small></span>${icon('right')}</button></li>`).join('')}</ol>`:
      '<p class="hint">Здесь появятся посаженные ели и их история.</p>'}
    ${events.length?`<details class="entry-extra"><summary>События леса</summary><ol class="gr-plant-log">${events.map(row=>`<li><time>${dateAndTime(row.at)}</time>
      <button class="btn ghost" type="button" data-act="focusOpenPlant" data-id="${esc(row.tree.id)}">${esc(row.label)}</button></li>`).join('')}</ol></details>`:''}
    </section>`);
};
B.acts.focusForestReady=async()=>{
  if(readyForest() || !await B.confirm('Отметить еловый лес готовым? В нём можно будет и дальше сажать и выращивать ели.','Отметить готовым'))return;
  if(readyForest())return;
  const id=B.uid();
  B.put('groveready_'+id,{forestId,at:Date.now()},false,true);
  B.persistLocal();B.acts.focusForestHistory();
};
function groveDayJournal(completed,trees){
  const today=B.today(), first=B.weekStart(groveDay), days=Array.from({length:7},(_,i)=>B.add(first,i));
  const minutesByDay=new Map(), forDay=[];
  for(const session of completed){
    minutesByDay.set(session.day,(minutesByDay.get(session.day)||0)+session.minutes);
    if(session.day===groveDay)forDay.push(session);
  }
  const maxMinutes=Math.max(1,...days.map(day=>minutesByDay.get(day)||0));
  const healthy=trees.filter(t=>!t.withered&&!t.pending);
  const rated=healthy.flatMap(t=>t.history?.filter(row=>row.depth!=null && (row.day===groveDay || row.endDay===groveDay))?.length?
    t.history.filter(row=>row.depth!=null && (row.day===groveDay || row.endDay===groveDay)):t.depth==null?[]:[t]);
  const meanDepth=rated.length?B.num(rated.reduce((sum,t)=>sum+t.depth,0)/rated.length,1):'';
  const planted=new Map();
  for(const tree of trees){
    planted.set(tree.id,tree);
    for(const row of tree.history||[])planted.set(row.sessionId,tree);
  }
  const rows=forDay.map(s=>{
    const tree=planted.get(s.id), name=tree?bySpecies(tree.species).name:'';
    const detail=[s.title?name:'',tree?.depth?'Глубина '+tree.depth+'/5':''].filter(Boolean).join(' · ');
    return {at:s.at,title:s.title||name||'Сеанс фокуса',detail,value:forestTime(s.minutes)};
  });
  for(const tree of trees){
    if(tree.purchased || tree.withered)rows.push({at:tree.at,title:bySpecies(tree.species).name,
      detail:tree.purchased?'Посадка за монеты':'Сеанс прерван',value:tree.purchased?'+1 дерево':'Саженец увял'});
  }
  rows.sort((a,b)=>b.at-a.at);
  const lastSession=completed.at(-1), nextWeek=B.add(groveDay,7);
  const weekLabel=B.fmtS(first)+' – '+B.fmtS(days[6])+(days[6].slice(0,4)!==today.slice(0,4)?' '+days[6].slice(0,4):'');
  const metric=(label,value)=>`<div><dt>${label}</dt><dd>${value}</dd></div>`;
  return `<div class="gr-days-tools"><div class="gr-days-week">
    <button type="button" data-act="focusGroveDay" data-day="${B.add(groveDay,-7)}" aria-label="Предыдущая неделя">${icon('left')}</button>
    <strong>${weekLabel}</strong>
    <button type="button" data-act="focusGroveDay" data-day="${nextWeek>today?today:nextWeek}" aria-label="Следующая неделя" ${days.includes(today)?'disabled':''}>${icon('right')}</button>
    </div><div class="gr-days-jump">${groveDay!==today?`<button type="button" data-act="focusGroveDay" data-day="${today}">Сегодня</button>`:''}
    <input type="date" data-in="focusGroveDate" aria-label="Выбрать дату" max="${today}" value="${groveDay}"></div></div>
    <div class="gr-days-chart" role="group" aria-label="Время в фокусе по дням недели">${days.map((day,i)=>{
      const minutes=minutesByDay.get(day)||0, label=B.fmtW(day)+', '+forestTime(minutes);
      const chartTime=minutes>=100?B.num(minutes/60,1)+' ч':minutes+' мин';
      return `<button type="button" class="gr-days-column" data-act="focusGroveDay" data-day="${day}" aria-pressed="${day===groveDay}" aria-label="${label}" title="${label}" ${day===today?'aria-current="date"':''} ${day>today?'disabled':''}>
        <span class="gr-days-number">${B.WD[i]} <b>${Number(day.slice(-2))}</b></span>
        <span class="gr-days-track" aria-hidden="true"><i style="height:${minutes?Math.max(3,minutes/maxMinutes*100):0}%"></i></span>
        <span class="gr-days-mins">${minutes?chartTime:'—'}</span></button>`;
    }).join('')}</div>
    <div class="gr-days-summary"><h3>${groveDay===today?'Сегодня, ':''}${B.fmt(groveDay)}</h3>
      <dl>${metric('В фокусе',forestTime(minutesByDay.get(groveDay)||0))}${metric('Сеансов',forDay.length)}${metric('Деревьев',healthy.length)}${rated.length?metric('Глубина',meanDepth+'<small> / 5</small>'):''}</dl>
    </div>
    ${rows.length?`<details class="gr-days-log" data-fold="grove-day-log"><summary>События дня ${icon('right')}</summary><ol>${rows.map(r=>`<li><time datetime="${new Date(r.at).toISOString()}">${B.hm(r.at)}</time>
      <span><b>${esc(r.title)}</b>${r.detail?`<small>${esc(r.detail)}</small>`:''}</span><strong>${esc(r.value)}</strong></li>`).join('')}</ol></details>`:
      `<div class="gr-days-empty"><span>В этот день сеансов и посадок пока нет.</span>${lastSession && lastSession.day!==groveDay?`<button type="button" data-act="focusGroveDay" data-day="${lastSession.day}">Последний сеанс · ${B.fmtS(lastSession.day)} ${icon('right')}</button>`:''}</div>`}`;
}
function grovePlot(forest){
  const trees=visibleTrees(forest), healthy=trees.filter(tree=>!tree.withered&&!tree.pending), completed=sessions();
  const minutes=completed.reduce((total,s)=>total+s.minutes,0), withered=trees.filter(t=>t.withered).length;
  const empty=!trees.length;
  return `<section class="gr-plot" data-daily="${!!groveDay}" aria-label="Лес по сеансам фокуса">
    <header class="gr-plot-head"><h2>${groveDay?'Лес за день':'Еловый лес'}</h2>
      <div class="gr-scope" role="group" aria-label="Период леса">
        ${act('focusGroveScope','Всё время','','',`data-scope="all" aria-pressed="${!groveDay}"`)}
        ${act('focusGroveScope','По дням','','',`data-scope="day" aria-pressed="${!!groveDay}"`)}</div></header>
    <div class="gr-forest-actions">
      ${act('focusForestHistory','История леса','chart','sm')}
      <span class="gr-forest-level" title="Откроется после разработки следующего леса">${icon('lock')} Уровень 2</span>
      <span class="gr-forest-level" title="Откроется после разработки следующего леса">${icon('lock')} Уровень 3</span>
    </div>
    <div class="gr-days" ${groveDay?'':'hidden'}>${groveDay?groveDayJournal(completed,trees):''}</div>
    <div class="gr-viewport" data-placing="${!!placement}"><div class="gr-stage" data-focus-grove></div>
      ${placement?`<div class="gr-placement"><span>${esc(placement.name)} · выбери место на земле</span>
        ${act('focusPlacementCancel','Отмена','','sm')}</div>` : ''}
      <button type="button" class="gr-expand" data-act="focusGroveExpand" aria-pressed="${groveExpanded}" aria-label="${groveExpanded?'Свернуть лес':'Развернуть лес'}" title="${groveExpanded?'Свернуть лес':'Развернуть лес'}">${icon(groveExpanded?'shrink':'expand')}</button>
      ${zoomControl()}
      <button type="button" class="gr-fit" data-act="focusGroveFit">Уместить дерево</button>
      <span class="gr-orbit" aria-hidden="true">${icon('repeat')} Потяни, чтобы повернуть</span>
    </div>
    ${groveDay?'':`<div class="gr-plot-foot"><div class="gr-totals" aria-label="Итоги за выбранный период">
      <div>${icon('tree')}<span><small>Выращено</small><b>${healthy.length}</b></span></div>
      <div>${icon('timer')}<span><small>В фокусе</small><b>${forestTime(minutes)}</b></span></div>
      ${withered?`<div>${icon('leaf')}<span><small>Засохло</small><b>${withered}</b></span></div>`:''}</div>
      ${act('focusWeek','Неделя','chart','gr-week')}</div>
      ${empty?`<p class="gr-empty">Выбери ель в питомнике и место на поляне.</p>`:''}`}
  </section>`;
}
function studio(){
  const s=current()?.timer,now=Date.now(),done=expired(s,now),live=s&&!done,pomo=pref('mode')==='pomo';
  const forest=planting.model(now), onBreak=s?.phase==='break';
  const planted=live && !onBreak?forest.trees.find(t=>t.id===(s.target?.id||s.id)):null;
  const selected=planted || forest.trees.find(t=>t.id===chosenPlant?.id);
  const draft=chosenPlant?.draft, kind=selected?bySpecies(selected.species):spruceByVariant(draft?.variant);
  const stage=planted?plantStage(planted):'';
  const phase=done?(onBreak?'Перерыв окончен':'Сеанс завершён'):live?(!s.running?'На паузе':onBreak?'Перерыв':'В фокусе'):'До посадки';
  const start=live?(s.running?'Пауза':'Продолжить'):done&&pomo&&!onBreak?'Начать перерыв':'Начать фокус';
  const targetReady=Boolean(live || done&&pomo&&!onBreak || chosenPlant);
  const cards=activeCards(),linked=live?s.card:pref('card');
  const chosen=cards.find(c=>c.id===linked) || (live && linked ? B.boardData.get(linked) : null);
  const title=chosen?.title || (live && s.title);
  const cycle=pomo && s?.mode==='pomo'?(onBreak?Math.max(0,s.count-1):s.count)%pref('every')+1:1;
  const level=live?B.clamp(1-remaining(s,now)/s.total,0,1):done?1:0;
  const pending=forest.pending[0];
  return `<div class="gr-layout ${groveExpanded?'gr-expanded':''}">${grovePlot(forest)}
    <section class="gr-session" aria-label="Сеанс фокуса"><header class="gr-session-head">
      <div class="gr-modes" role="group" aria-label="Режим таймера">${[['timer','Таймер'],['pomo','Помодоро']].map(([k,name])=>act('focusMode',name,'','',`data-mode="${k}" aria-pressed="${pref('mode')===k}"`)).join('')}</div>
      ${iconButton('focusSettings','Настройки сеанса','sliders')}</header>
      <div class="gr-clock-block"><p class="gr-status" data-running="${!!live&&s.running}"><i></i>${stage ? `${s.running?'':'На паузе · '}<span data-growth-stage>${esc(stage)}</span>` : phase}${pomo?` · ${cycle} из ${pref('every')}`:''}</p>
        <strong class="gr-clock" data-focus-clock>${format(s?remaining(s,now):duration('work'))}</strong>
        ${live?`<progress class="gr-progress" aria-label="Выполнено времени" data-focus-progress max="1" value="${level}"></progress>`:
          `<button type="button" class="gr-duration" data-act="focusDuration" aria-label="Изменить длительность сеанса, ${pref('work')} минут">${icon('timer')} ${pref('work')} мин ${symbol('sliders')}</button>`}
      </div>
      <div class="gr-choices"><button class="gr-species" type="button" data-act="${selected?'focusOpenPlant':'focusNursery'}" ${selected?`data-id="${esc(selected.id)}"`:''}>${spruceThumbnail(kind)}<span>
        <small>${planted?'Дерево сеанса':draft?'Место выбрано':selected?'Продолжение посадки':'Дерево для фокуса'}</small>
        <b>${kind?esc(kind.name):'Выбрать ель'}</b></span>${icon('right')}</button>
        ${kind?`<div class="gr-funding">
          ${planted?.pending?`<span data-plant-funding>${coinValue(planted.paid)} из ${planted.price} ${coinMark}</span>`:
            draft?`<span>${kind.price} ${coinMark} · ${forest.coins>=kind.price?'росток при старте':'доплата активным фокусом'}</span>`:''}
          ${!live?act('focusNursery','Новая ель','plus','sm'):''}
        </div>`:''}
        <div class="gr-task">${icon('board')}${title&&chosen?`<button class="gr-linked" type="button" data-act="boardEdit" data-id="${esc(chosen.id)}" title="Открыть дело">${esc(title)}</button>
          ${iconButton('focusPlan','Сменить дело с доски','sliders')}`:`<button class="gr-linked" type="button" data-act="focusPlan">${esc(title || 'Выбрать дело с доски')}</button>`}</div>
      </div>
      <div class="gr-actions">${targetReady?act('focusToggle',start,live&&s.running?'pause':'play','gr-start'):
        act('focusNursery',placement?'Сменить вид ели':'Выбрать ель','tree','gr-start')}
        ${live?iconButton('focusReset','Прервать сеанс','stop'):''}</div>
      ${pomo && (!s || !onBreak && !done)?act('focusBreak','Перейти к перерыву','cup','gr-break'):''}
      ${pending?act('focusRate','Оценить глубину фокуса','pen','gr-rate',`data-id="${esc(pending.id)}"`):''}
    </section>
    <div class="gr-sound"><span>${symbol('sound')} Звуковой фон</span>${miniPlayer()}</div>
  </div>`;
}
function custom(){
  const mixes=B.list('focusmix_').filter(m=>m?.id && m.name).sort((a,b)=>a.name.localeCompare(b.name,'ru'));
  return `<div class="fr-custom">
    <section class="fr-panel fr-mixer"><header class="fr-card-heading"><h2>Микшер</h2><div class="fr-small-controls">${act('focusSound',soundPlaying()?'Пауза':'Слушать',soundPlaying()?'pause':'play','fr-small-play')+iconButton('focusAudioReset','Сбросить воспроизведение фона','repeat')}</div></header>
      <div class="fr-presets"><label><span>Микс</span><select aria-label="Выбрать звуковой микс" data-in="focusPreset">
        <option value="">Текущий микс</option><optgroup label="Готовые миксы">${options(Object.fromEntries(Object.entries(presets).map(([k,p])=>['base:'+k,p.name])),'')}</optgroup>
        ${mixes.length?`<optgroup label="Мои миксы">${options(Object.fromEntries(mixes.map(m=>['saved:'+m.id,m.name])),'')}</optgroup>`:''}</select></label>
        ${iconButton('focusMixSheet','Сохранить микс или изменить коллекцию','plus')}</div>
      <div class="fr-channel-grid">${Object.entries(channels).map(([k,title])=>channelAvailable(k)?fader(k,title):
        act('focusUnlockSound',title+' · '+sounds[0].price+' монет','lock','fr-locked-channel','data-sound="stream"')).join('')}</div>
      ${audioError?`<p class="fr-audio-error" role="status">${esc(audioError)}</p>`:''}
    </section>
    <section class="fr-panel fr-sound-settings" aria-label="Настройки звука"><header class="fr-card-heading"><h2>Звучание</h2></header>
      <div class="fr-master">${fader('masterVolume','Общая громкость')+fader('warmth','Теплота звука')}</div>
      <div class="fr-mixer-foot">${act('focusSignal','Сигнал завершения','bell','fr-text')+act('focusChime','Прослушать','play','fr-text')}</div>
      ${B.music?.pill() || ''}
      <button class="fr-credit" type="button" data-act="focusCredits">Авторы звуков</button>
    </section></div>`;
}
let legacyRoute='';
function render(){
  const section=location.hash.split('/')[3] || 'studio', view=subpage(), route=location.hash;
  if(['week','plan'].includes(section) && legacyRoute!==route){
    legacyRoute=route;
    setTimeout(()=>{if(location.hash===route)(section==='week'?B.acts.focusWeek:B.acts.focusPlan)();},0);
  }else if(!['week','plan'].includes(section))legacyRoute='';
  return `<section class="focus-room" aria-labelledby="focus-heading" data-view="${view}">
    <header class="fr-top"><h1 id="focus-heading">${view==='studio'?'Лес фокуса':'Атмосфера'}</h1>
      <nav class="fr-nav" aria-label="Разделы фокуса">
      <a href="#/board/focus/studio" ${view==='studio'?'aria-current="page"':''}>${icon('tree')} Поляна</a>
      <a href="#/board/focus/customize" ${view==='customize'?'aria-current="page"':''}>${symbol('sliders')} Атмосфера</a></nav>
      ${view==='studio'?`<button class="gr-wallet" type="button" data-act="focusNursery" title="Монеты · открыть питомник" aria-label="Монеты · открыть питомник">${coinMark}<b data-grove-balance>${coinValue(planting.model().coins)}</b></button>`:''}</header>
    ${view==='studio'?studio():custom()}</section>`;
}


// Update the mounted room in place so a control change keeps the painted scene,
// gallery, keyboard focus and an open quick mixer.
function syncRoomNode(node,next){
  if(node.nodeName!==next.nodeName){
    node.replaceWith(next.cloneNode(true));
    return;
  }
  if(node.nodeType!==Node.ELEMENT_NODE){
    if(node.nodeValue!==next.nodeValue)node.nodeValue=next.nodeValue;
    return;
  }
  // Canvas, renderer-owned controls and their input listeners survive preference changes.
  if(node.hasAttribute('data-focus-grove') && next.hasAttribute('data-focus-grove'))return;
  if(node.matches('input[type=range]') && preview.has(node.dataset.key))return;
  for(const name of node.getAttributeNames()){
    if(!next.hasAttribute(name) && !(name==='open' && node.matches('details[data-fold]')))node.removeAttribute(name);
  }
  for(const name of next.getAttributeNames()){
    const value=next.getAttribute(name);
    if(node.getAttribute(name)!==value)node.setAttribute(name,value);
  }
  for(let i=0;i<next.childNodes.length;i++){
    const child=next.childNodes[i];
    if(node.childNodes[i])syncRoomNode(node.childNodes[i],child);
    else node.append(child.cloneNode(true));
  }
  while(node.childNodes.length>next.childNodes.length)node.lastChild.remove();
  if(node.matches('input,select') && node.value!==next.value)node.value=next.value;
}
function refresh(room){
  const template=document.createElement('template');
  template.innerHTML=render();
  if(!isStudio())unmountGrove();
  syncRoomNode(room,template.content.firstElementChild);
  mountGrove();
}

let groveNode,groveHandle,groveFrame;
function zoomControl(){
  return `<label class="gr-zoom" title="Масштаб леса"><span aria-hidden="true">−</span><input type="range" min="0" max="100" step="1" value="${groveHandle?.getZoom()??50}" data-in="groveZoom" aria-label="Масштаб леса"><span aria-hidden="true">+</span></label>`;
}
function showZoom(value){
  const slider=groveNode?.parentElement?.querySelector('[data-in="groveZoom"]');
  if(slider)slider.value=String(value);
}
B.inputs.groveZoom=el=>groveHandle?.setZoom(Number(el.value));
B.acts.focusGroveFit=()=>groveHandle?.fit();
function frameFor(forest){
  const draft=chosenPlant?.draft;
  return {plants:visibleTrees(forest),totalTrees:forest.trees.length,active:visibleTrees(forest).find(t=>t.active),
    selectedId:chosenPlant?.id||current()?.timer?.target?.id,placing:!!placement,preview:draft?{...draft,species:spruceByVariant(draft.variant)?.id}:null,
    location:B.groveLocation?.current()};
}
function unmountGrove(){
  groveHandle?.destroy();
  groveHandle=null;groveFrame=null;groveNode=null;
}
function mountGrove(){
  const node=document.querySelector('[data-focus-grove]');
  if(node!==groveNode)unmountGrove();
  if(!node || !window.FocusGrove)return;
  groveFrame=frameFor(planting.model());
  if(groveHandle)groveHandle.update(groveFrame);
  else{groveNode=node;groveHandle=window.FocusGrove.mount(node,groveFrame,showZoom,pickFromGrove);}
}
function updateGrowingTree(now){
  if(!groveHandle || !groveFrame)return;
  const forest=forestModel(now), next=frameFor(forest), active=next.active;
  const updateText=(selector,content)=>{
    const node=document.querySelector(selector);
    if(node && node.textContent!==content)node.textContent=content;
  };
  updateText('[data-grove-balance]',coinValue(forest.coins));
  if(active){
    updateText('[data-growth-stage]',plantStage(active));
    const funding=document.querySelector('[data-plant-funding]');
    if(funding){
      const amount=active.pending?`${coinValue(active.paid)} из ${active.price}`:'Росток появился';
      if(funding.firstChild?.nodeValue!==amount+' ')funding.firstChild.nodeValue=amount+' ';
    }
  }
  groveFrame=next;
  groveHandle.update(next);
}
B.acts.focusToggle=()=>{
  const s=current()?.timer, now=Date.now();
  const needsTarget=!s || expired(s,now) && (s.phase==='break'||pref('mode')!=='pomo'||s.mode!=='pomo');
  if(needsTarget && !plantingTarget()){B.acts.focusNursery();return;}
  void unlock();
  append('toggle');
};
function liveWork(head){return head?.timer?.phase==='work' && !expired(head.timer,Date.now());}
async function confirmSwitch(head,action,label){
  const consequence=liveWork(head)?'Отработанное время и накопленный вклад сохранятся. ':'';
  return await B.confirm(consequence+action,label) && current()?.id===head.id && current()?.timer?.id===head.timer?.id;
}
B.acts.focusReset=async()=>{
  const head=current();
  if(!head?.timer || liveWork(head) && !await confirmSwitch(head,'Завершить сеанс досрочно?','Завершить'))return;
  append('reset');
};
B.acts.focusBreak=async()=>{
  const head=current();
  if(liveWork(head) && !await confirmSwitch(head,'Начать перерыв сейчас?','Начать перерыв'))return;
  void unlock();append('break');
};
B.acts.focusMode=async el=>{
  const mode=el.dataset.mode, head=current();
  if(!['timer','pomo'].includes(mode)||pref('mode')===mode)return;
  if(head?.timer && !expired(head.timer,Date.now())){
    if(!await confirmSwitch(head,'Сменить режим и сбросить текущий отсчёт?', 'Сменить режим'))return;
  }
  if(current()?.timer)append('reset');
  set('mode',mode);B.render(true);
};
B.acts.focusRate=el=>openDepth(el.dataset.id);
B.acts.focusUnlockSound=async el=>{
  const item=sounds.find(s=>s.id===el.dataset.sound);
  if(!item || forestModel().unlockedSounds.includes(item.id))return;
  if(forestModel().coins<item.price || !await B.confirm('Открыть «'+item.name+'» за '+item.price+' монет?', 'Открыть'))return;
  const currentModel=forestModel();
  if(currentModel.coins<item.price || currentModel.unlockedSounds.includes(item.id))return;
  const id=B.uid(),at=Date.now();
  B.put('grovesound_'+id,{id,at,item:item.id,coins:-item.price,purchase:true},false,true);
  B.persistLocal();B.render();
};
B.acts.focusSound=async()=>{
  if(soundPlaying()){setTransport(false);return;}
  await unlock();
  if(!unlocked)return;
  if(!pref('sound'))setTransport(true);
  B.render();
};
B.acts.focusAudioReset=()=>{setTransport(false,true);B.toast('Воспроизведение сброшено');};
B.acts.focusMute=el=>{const k=el.dataset.key;if(Object.hasOwn(channels,k))set('mute_'+k,!pref('mute_'+k));};
B.acts.focusChime=async()=>{await unlock();if(unlocked)await playChime();};
function input(key,title,max,min=1){
  return `<label class="field">${title}<input type="number" min="${min}" max="${max}" value="${pref(key)}" data-key="${key}" data-in="focusPref"></label>`;
}
B.acts.focusSettings=()=>{
  const pomo=pref('mode')==='pomo';
  B.sheet(`<h2>${pomo?'Настройки помодоро':'Настройки таймера'}</h2><div class="fr-sheet-fields">
    ${input('work',pomo?'Рабочий интервал, мин':'Длительность, мин',120,20)}
    ${pomo?input('short','Короткий перерыв, мин',180)+input('long','Длинный перерыв, мин',180)+input('every','Интервалов до длинного перерыва',20):''}
    <label class="field fr-sheet-wide">Дело на сеанс<select data-in="focusPref" data-key="card">${options(Object.fromEntries([['','Без привязки'],...activeCards().map(c=>[c.id,c.title])]),pref('card'))}</select></label>
    </div><p class="hint">Таймер работает, пока ты занимаешься в другом приложении.</p>
    ${B.groveLocation?.setting()||''}
    ${current()?.timer && !expired(current()?.timer,Date.now())?'<p class="hint">Настройки применятся к следующему сеансу.</p>':''}
    <div class="fr-sheet-foot"><button class="btn" data-act="focusSignal">${icon('bell')} Сигнал завершения</button><button class="btn primary" data-act="closeSheet">Готово</button></div>`);
};
function togglePref(k,label){
  return `<label class="fr-toggle"><input type="checkbox" data-in="focusPref" data-key="${k}" ${pref(k)?'checked':''}>${label}</label>`;
}
B.acts.focusSignal=()=>{
  const canNotify=window.ZovDesktop || window.ZovReminder || 'Notification' in window;
  B.sheet(`<h2>Сигнал завершения</h2><div class="fr-sheet-fields fr-sheet-single">
    ${togglePref('chime','Проигрывать перезвон')}${fader('chimeVolume','Громкость перезвона')}
    ${canNotify?togglePref('notify','Показывать системное уведомление'):''}
    </div><div class="fr-sheet-foot"><button class="btn" data-act="focusChime">${icon('play')} Прослушать</button><button class="btn primary" data-act="closeSheet">Готово</button></div>`);
};
B.acts.focusWeek=el=>{
  const today=B.today(),days=Array.from({length:7},(_,i)=>B.add(today,i-6));
  const chosen=days.includes(el?.dataset.day)?el.dataset.day:today,week=sessions().filter(s=>days.includes(s.day)),forDay=week.filter(s=>s.day===chosen);
  const done=B.boardData.completed().filter(card=>card.day===chosen);
  B.sheet(`<h2>Фокус за неделю</h2><p class="hint">${week.reduce((a,s)=>a+s.minutes,0)} мин · сеансов ${week.length}</p>
    <div class="fr-days">${days.map(day=>`<button type="button" class="btn" data-act="focusWeek" data-day="${day}" aria-pressed="${day===chosen}">${esc(B.fmtW(day))}<b>${week.filter(s=>s.day===day).reduce((a,s)=>a+s.minutes,0)} мин</b></button>`).join('')}</div>
    <h3>${esc(B.fmtW(chosen))}</h3>${forDay.map(s=>`<p>${esc(B.hm(s.at))} · ${esc(s.title||'Фокус')} · ${s.minutes} мин</p>`).join('')||'<p>Завершённых сеансов пока нет.</p>'}
    ${done.length?`<h3>Выполнено дел · ${done.length}</h3>${done.map(c=>`<p>✓ ${esc(c.title)}</p>`).join('')}`:''}`);
};
function boardSession(){
  const s=current()?.timer;
  if(!s)return '';
  const now=Date.now(),left=remaining(s,now), done=expired(s,now);
  const working=s.phase==='work', kind=bySpecies(spruceByVariant(s.target?.variant)?.id||s.species);
  const status=done?'Сеанс завершён':!s.running?'На паузе':working?'Дерево растёт':'Перерыв';
  const pending=done && planting.model(now).pending.some(tree=>tree.id===s.id);
  return `<section class="bd-focus-session" aria-label="Текущий сеанс фокуса">
    <div class="bd-session-about">${working?speciesMark(kind.id):symbol('cup')}<div><small>${status}</small><strong>${esc(s.title || (working?kind.name:'Перерыв'))}</strong></div></div>
    <strong class="bd-session-clock" data-focus-clock>${format(left)}</strong>
    ${done?'':`<button type="button" class="btn sm" data-act="focusToggle">${icon(s.running?'pause':'play')}${s.running?'Пауза':'Продолжить'}</button>`}
    ${pending?`<button type="button" class="btn sm" data-act="focusRate" data-id="${esc(s.id)}">Оценить фокус</button>`:''}
    <a class="btn sm" href="#/board/focus/studio">На поляну ${icon('arrow')}</a>
  </section>`;
}
B.acts.focusPlan=()=>{
  const cards=activeCards(), timer=current()?.timer;
  const linked=timer?.phase==='work' && !expired(timer,Date.now())?timer.card:'';
  const groups=[['active','В работе'],['plan','В планах']].map(([lane,label])=>{
    const rows=cards.filter(c=>c.lane===lane);
    if(!rows.length)return '';
    return `<section class="fr-plan-group"><h3>${label}</h3>${rows.map(c=>
      `<button type="button" class="fr-plan-choice btn" data-act="focusStartCard" data-id="${esc(c.id)}" aria-label="${linked===c.id?'Открыть сеанс':'Выбрать дело для фокуса'} · ${esc(c.title)}">
        <span><strong>${esc(c.title)}</strong>${c.context?`<small>${esc(c.context)}</small>`:''}</span>${icon(linked===c.id?'timer':'play')}</button>`).join('')}</section>`;
  });
  B.sheet(`<h2>Фокус на деле</h2>${cards.length?groups.join(''):'<p>На сегодня нет дел в планах или в работе.</p>'}
    <a class="link" href="#/board">Перейти к делам на доске</a>`);
};
B.acts.focusStartCard=el=>{
  const id=el.dataset.id, card=activeCards().find(c=>c.id===id);
  if(!card){B.toast('Дело уже выбыло из плана на сегодня');return;}
  if(current()?.timer?.card!==id || !liveWork(current()))set('card',id);
  if(B.sheetOpen?.())B.closeSheet();
  location.hash='#/board/focus/studio';
  B.render(true);
};
B.acts.focusMixSheet=()=>{
  const mixes=B.list('focusmix_').filter(m=>m?.name);
  B.sheet(`<h2>Мои миксы</h2><div class="fr-sheet-fields fr-sheet-single"><label class="field">Название текущего микса<input id="focus-mix-name" maxlength="80" autocomplete="off"></label></div>
    <button class="btn primary" data-act="focusMixSave">Сохранить микс</button>
    ${mixes.map(m=>`<div class="fr-saved"><button class="btn ghost" data-act="focusMixUse" data-id="${esc(m.id)}">${esc(m.name)}</button>
    <button class="icon-btn" data-act="focusMixDelete" data-id="${esc(m.id)}" aria-label="Удалить микс ${esc(m.name)}">${icon('trash')}</button></div>`).join('')}`);
};
const mixKeys=[...Object.keys(channels),...Object.keys(channels).map(k=>'mute_'+k),'masterVolume','warmth'];
B.acts.focusMixSave=()=>{
  const name=B.$('#focus-mix-name').value.trim();if(!name){B.toast('Введи название микса');return;}
  const id=B.uid();B.put('focusmix_'+id,{id,name,values:Object.fromEntries(mixKeys.map(k=>[k,pref(k)]))});
  B.closeSheet();B.toast('Микс сохранён');
};
function applyMix(values){
  if(!values)return;
  for(const k of mixKeys){
    const fallback=k==='masterVolume'||k==='warmth'?pref(k):k.startsWith('mute_')?false:0;
    B.put('focuspref_'+k,{value:values[k]??fallback},true);
  }
  mix();B.emit('change');
}
B.inputs.focusPreset=(el,e)=>{
  if(e.type!=='change' || !el.value)return;
  const [type,id]=el.value.split(':');
  applyMix(type==='base'?presets[id]?.values:B.get('focusmix_'+id)?.values);
  B.toast('Микс применён');
};
B.acts.focusMixUse=el=>{applyMix(B.get('focusmix_'+el.dataset.id)?.values);B.closeSheet();};
B.acts.focusMixDelete=el=>{B.historyToast('Микс удалён',()=>B.put('focusmix_'+el.dataset.id,null));B.acts.focusMixSheet();};
let creditRows;
B.acts.focusCredits=async()=>{
  try{
    if(!creditRows){const response=await fetch('focus/credits.json?v=6');if(!response.ok)throw Error();creditRows=await response.json();}
    const ref=(name,url)=>/^https?:\/\//i.test(url)?`<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(name)}</a>`:esc(name);
    B.sheet(`<section aria-labelledby="focus-media-credits"><h2 id="focus-media-credits">Авторы звуков</h2><p class="hint">Звуковые записи адаптированы для непрерывного воспроизведения.</p><dl class="fr-credits">
      ${creditRows.filter(c=>c.kind==='audio').map(c=>`<dt>${ref(c.title,c.url)}</dt><dd>${esc(c.work || c.title)} · ${esc(c.author)}${c.editor?' · монтаж — '+esc(c.editor):''} · ${ref(c.license,c.licenseUrl)}</dd>`).join('')}</dl></section>`);
  }catch{B.toast('Не удалось открыть сведения об авторах');}
};
B.inputs.focusPref=async(el,ev)=>{
  const k=el.dataset.key;
  if(el.type==='range'){
    const value=Number(el.value),label=el.closest('label');
    label?.querySelector('output')?.replaceChildren(value+'%');el.style.setProperty('--volume',value+'%');
    if(ev.type==='input'){preview.set(k,value);mix();return;}
    preview.delete(k);
  }
  if(ev.type!=='change')return;
  let value=el.type==='checkbox'?el.checked:el.value;
  if(el.type==='range'||el.type==='number'){
    if(!el.validity.valid || value===''){el.value=pref(k);return;}
    value=Number(value);
  }
  if(k==='notify' && value){
    if(window.ZovDesktop)window.ZovDesktop.postMessage(JSON.stringify({op:'focusNotifyEnable'}));
    else if(window.ZovReminder)B.androidReminders?.enable();
    else {
      try{value=await window.Notification.requestPermission()==='granted';}catch{value=false;}
      if(!value){el.checked=false;B.toast('Уведомления выключены в разрешениях браузера');}
    }
  }
  set(k,value);mix();
};
document.addEventListener('click',e=>{
  const open=document.querySelector('.fr-quick[open]');
  if(open && !open.contains(e.target) && !e.target.closest('.fr-player'))open.open=false;
});
document.addEventListener('keydown',e=>{
  const open=document.querySelector('.fr-quick[open]');
  if(e.key==='Escape' && open && !B.sheetOpen()){
    e.preventDefault();e.stopImmediatePropagation();open.open=false;open.querySelector('summary')?.focus();
  }
},true);
B.focus={render,refresh,mountGrove,unmountGrove,boardSession,sessions,timeByCard,activity,current,remaining,append,widgetSnapshot,groveSnapshot,strictSince,isStudio,planting,notifications:()=>pref('notify')};
B.on('change',()=>{mix();tick();syncWidget();});
addEventListener('zov-clock-resume',tick);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)tick();});
addEventListener('zov-focus-leave',event=>{
  const at=event.detail?.at;
  if(strictAvailable() && Number.isSafeInteger(at))window.ZovFocus.postMessage('ack:'+at);
});
B.onReady?.(()=>{
  operationIndex=null;cacheVersion=-1;intervalCache=null;
  const head=current(), timer=head?.timer, now=Date.now();
  const adoptable=timer?.phase==='work' && timer.species==='spruce' && !timer.target &&
    !expired(timer,now) && !operations().adoptions.has(timer.id);
  if(!adoptable && B.list('groveupgrade_').length)return;
  const id=B.uid(), entry={id,at:loadedAt};
  if(adoptable){
    const session=workIntervals().find(row=>row.id===timer.id);
    if(session){
      const shape=B.clamp(1-remaining(timer,now)/timer.total,0,1);
      const activeMinutes=spent(session.active,now)/minute;
      const baseGrowth=Math.max(0,growthForProgress(shape)-activeMinutes);
      const point=treePosition(timer,legacyForest(now).trees.length);
      entry.adopt={id:timer.id,plantedAt:session.startedAt,baseGrowth,activeMinutes,progress:shape,
        target:{id:timer.id,forestId,variant:'abies',price:0,rulesVersion:ruleVersion,...point}};
    }
  }
  B.put('groveupgrade_'+id,entry,true,true);
  B.persistLocal();
  B.changed();
});
if(strictAvailable())window.ZovFocus.postMessage('ready');
setInterval(tick,500);
})();
