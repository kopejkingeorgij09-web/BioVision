// Commands form a chain in the synced bamboo collection. Two offline clients can append
// without overwriting each other's documents. Only one successor advances a given state.
(function(){
const {esc,icon}=B, minute=60000;
const channels={rain:'Дождь',fireplace:'Камин',forest:'Лес',brown:'Коричневый шум',white:'Белый шум',ocean:'Океан',wind:'Ветер',cafe:'Кофейня',stream:'Лесной ручей'};
const defaults={mode:'timer',work:25,short:5,long:15,every:4,masterVolume:70,warmth:56,card:'',sound:false,chime:true,notify:false,chimeVolume:70,rain:35,fireplace:20,
  species:'mixed',strict:false};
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
let cacheVersion=-1, path=[];
function chain(){
  if(cacheVersion===B.ver)return path;
  const children=new Map();
  for(const op of B.list('focusop_')){
    if(!op || typeof op.id!=='string' || !op.id || typeof op.parent!=='string' || !Number.isFinite(op.at))continue;
    const sibling=children.get(op.parent);
    if(!sibling || op.at<sibling.at || op.at===sibling.at && op.id<sibling.id)children.set(op.parent,op);
  }
  path=[];
  const stopped=new Set(),visited=new Set();
  for(let op=children.get('');op && !visited.has(op.id);op=children.get(op.id)){
    visited.add(op.id);
    const s=op.timer;
    if(stopped.has(s?.id)){path.push({...op,timer:null});continue;}
    const leave=s?.strictOwner && B.get('focusleave_'+op.id);
    // The native callback may arrive after a restart or after another device advanced the chain.
    // A leave cuts only the running segment that actually contained its timestamp.
    if(leave && leave.owner===s.strictOwner && s.running && leave.at>=op.at && leave.at<s.until
       && leave.at<(children.get(op.id)?.at ?? Infinity)){
      stopped.add(s.id);
      path.push({...op,leftAppAt:leave.at});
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
function sessions(now=Date.now()){
  const ops=chain(), out=[];
  ops.forEach((op,i)=>{
    const s=op.timer;
    if(s?.phase==='work' && expired(s,Math.min(now,ops[i+1]?.at ?? now,op.leftAppAt ?? now)))
      out.push({id:s.id,day:B.dayOf(s.until),at:s.until,minutes:s.total/minute,title:s.title,card:s.card || ''});
  });
  return out;
}
// Charge each running work segment until the next command or its deadline.
function timeByCard(now=Date.now()){
  const ops=chain(), totals=new Map();
  ops.forEach((op,i)=>{
    const timer=op.timer;
    if(!timer?.running || timer.phase!=='work' || !timer.card)return;
    const end=Math.min(now,timer.until,ops[i+1]?.at ?? now,op.leftAppAt ?? now);
    if(end>op.at)totals.set(timer.card,(totals.get(timer.card) || 0)+end-op.at);
  });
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
let deviceId='';
function strictDevice(){
  if(!strictAvailable())return '';
  try{
    if(!deviceId){
      deviceId=localStorage.getItem('bamboo-focus-device') || window.crypto?.randomUUID?.() || B.uid();
      localStorage.setItem('bamboo-focus-device',deviceId);
    }
    return deviceId;
  }catch{return '';}
}
function strictSince(){
  const op=current(),s=op?.timer;
  return s?.phase==='work' && s.running && s.strictOwner && s.strictOwner===strictDevice()?op.at:0;
}
function scaleFor(minutes,depth=null){
  return (.48+.67*B.clamp((minutes-20)/100,0,1))*(depth>=4?1.32:1);
}
// Only intervals started with a seed can plant. Pre-grove timers remain in focus history.
let forestCache;
function forestModel(now=Date.now()){
  if(forestCache?.ver===B.ver && forestCache.at<=now && now<forestCache.next)return forestCache.model;
  const ops=chain(),trees=[],pending=[],seen=new Set();
  let next=Infinity;
  for(let i=0;i<ops.length;i++){
    const op=ops[i],s=op.timer;
    if(s?.phase!=='work' || !s.species || typeof s.id!=='string' || !Number.isFinite(s.total) || s.total<20*minute || seen.has(s.id))continue;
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
    if(completed && s.species && depth===null)pending.push(tree);
  }
  trees.sort((a,b)=>a.at-b.at || a.id.localeCompare(b.id));
  // Replay purchases against coins earned by that moment. Two offline purchases
  // may race. Every device accepts the same affordable orders and charges each item once.
  const purchases=B.list('focusbuy_').filter(p=>p && typeof p.id==='string' && stock.has(p.item) && Number.isFinite(p.at))
    .sort((a,b)=>a.at-b.at || a.id.localeCompare(b.id));
  const owned=new Set(species.filter(item=>item.price===0).map(item=>item.id)), extraTrees=[];
  let coins=0,earned=0;
  for(const p of purchases){
    if(p.at>now){next=Math.min(next,p.at);break;}
    while(earned<trees.length && trees[earned].at<=p.at)coins+=trees[earned++].coins;
    const item=stock.get(p.item);
    if(p.kind==='seedling'){
      if(!owned.has(item.id) || !species.includes(item) || coins<seedlingPrice)continue;
      coins-=seedlingPrice;
      extraTrees.push({id:'seed-'+p.id,day:p.day || B.dayOf(p.at),at:p.at,minutes:0,coins:0,depth:null,
        purchased:true,species:item.id,scale:.65,withered:false});
    }else if(!owned.has(item.id) && coins>=item.price){owned.add(item.id);coins-=item.price;}
  }
  while(earned<trees.length)coins+=trees[earned++].coins;
  const unlocked=species.filter(item=>owned.has(item.id)).map(item=>item.id);
  const allTrees=trees.concat(extraTrees).sort((a,b)=>a.at-b.at || a.id.localeCompare(b.id));
  const counts=new Map(unlocked.map(id=>[id,0]));
  for(const tree of allTrees){
    if(!tree.withered && counts.has(tree.species))counts.set(tree.species,counts.get(tree.species)+1);
  }
  const choice=pref('species'), mixed=!unlocked.includes(choice);
  const selected=mixed?unlocked.reduce((a,b)=>counts.get(a)<=counts.get(b)?a:b):choice;
  const model={trees:allTrees,pending:pending.reverse(),coins,unlocked,selected,mixed,
    unlockedSounds:sounds.filter(item=>owned.has(item.id)).map(item=>item.id),strict:pref('strict'),strictAvailable:strictAvailable()};
  forestCache={ver:B.ver,at:now,next,model};
  return model;
}
const planting={species,sounds,model:forestModel,scaleFor,summary(now){
  const {trees,coins}=forestModel(now),grown=trees.filter(t=>!t.withered);
  return {count:grown.length,withered:trees.length-grown.length,minutes:grown.reduce((sum,t)=>sum+t.minutes,0),coins};
}};
function append(action,selectedCard){
  const head=current(), now=Math.max(Date.now(),head?.at || 0), old=head?.timer, finished=expired(old,now);
  if(finished)tick();
  const id=B.uid(), mode=pref('mode');
  let timer;
  if(action==='toggle' && old && !finished){
    timer=old.running ? {...old,running:false,left:remaining(old,now)} : {...old,running:true,until:now+old.left};
    if(!old.running && old.strict)timer.strictOwner=strictDevice();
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
      timer.species=forestModel(now).selected;
      if(groveDay)lastGroveDay=groveDay=B.today();
      timer.strict=pref('strict') && strictAvailable();
      if(timer.strict)timer.strictOwner=strictDevice();
    }
    if(card && phase==='work' && card.lane==='plan')B.boardData.move(card,'active');
  }
  const op={id,parent:head?.id || '',at:now,timer};
  if(old?.phase==='work' && !finished && old.id!==timer?.id)op.abandoned=old.id;
  B.put('focusop_'+id,op,false,true);
  B.persistLocal();tick();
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
let widgetForest,widgetTrees;
function groveSnapshot(){
  const scene=window.FocusGrove;
  if(!scene)return null;
  const now=Date.now(), forest=forestModel(now), s=current()?.timer;
  if(widgetForest!==forest.trees){
    widgetForest=forest.trees;
    widgetTrees=forest.trees.map(scene.widgetTree);
  }
  const active=s&&!expired(s,now);
  const seed=active && s.phase==='work' && s.species
    ? scene.widgetTree({id:s.id,species:s.species,scale:scaleFor(s.total/minute)},forest.trees.length) : null;
  return {place:B.groveLocation?.current(),trees:widgetTrees,
    // At the deadline the last sapling can grow locally even if the WebView is asleep.
    session:s?{title:typeof s.title==='string'?s.title.slice(0,120):'',phase:s.phase,until:s.running?s.until:0,
      left:s.running?0:s.left,total:s.total,strictSince:strictSince(),seed}:null};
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
function openDepth(tree){
  if(!tree || tree.purchased || tree.withered || tree.depth!=null || !B.sheet)return;
  offeredDepth.add(tree.id);
  const kind=stock.get(tree.species);
  B.sheet(`<section class="gr-rating" data-focus-rating="${esc(tree.id)}">
    <h2>Насколько глубокий был фокус?</h2>
    <p>В лесу новое дерево · ${esc(kind.name)} · ${tree.minutes} мин${tree.title?' · '+esc(tree.title):''} · Монеты +${tree.coins}</p>
    <div class="gr-rating-choices" role="group" aria-label="Глубина фокуса от 1 до 5">
      ${[1,2,3,4,5].map(n=>`<button type="button" class="btn" data-act="focusDepth" data-id="${esc(tree.id)}" data-depth="${n}" aria-label="Глубина фокуса ${n} из 5">${n}</button>`).join('')}
    </div><p class="hint">1 — часто отвлекался, 5 — полностью погрузился. При оценке 4 или 5 дерево станет крупнее.</p>
    <button type="button" class="btn ghost" data-act="closeSheet">Оценить позже</button></section>`);
}
function offerDepth(now){
  if(document.hidden || !B.sheet)return;
  if(B.sheetOpen?.()){
    const rating=document.querySelector('#sheet [data-focus-rating]');
    if(rating && !forestModel(now).pending.some(t=>t.id===rating.dataset.focusRating))B.closeSheet();
    return;
  }
  if(document.querySelector('#dlgScrim:not([hidden])'))return;
  if(document.activeElement?.matches('input,textarea,select,[contenteditable=true]'))return;
  const tree=forestModel(now).pending.find(t=>!offeredDepth.has(t.id));
  if(tree)openDepth(tree);
}
function tick(){
  const s=current()?.timer,now=Date.now(),done=expired(s,now);
  const time=format(s?remaining(s,now):duration('work'));
  const clock=document.querySelector('[data-focus-clock]');if(clock && clock.textContent!==time)clock.textContent=time;
  const line=document.querySelector('[data-focus-progress]');
  if(line)line.value=s?B.clamp(1-remaining(s,now)/s.total,0,1):0;
  const stage=document.querySelector('[data-growth-stage]');
  if(stage && s){
    const label=window.FocusGrove?.growthStage?.(1-remaining(s,now)/s.total)?.label;
    if(label && stage.textContent!==label)stage.textContent=label;
  }
  if(isStudio())updateGrowingTree(now);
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
const bySpecies=id=>planting.species.find(species=>species.id===id) || planting.species[0];
const visibleTrees=forest=>groveDay?forest.trees.filter(tree=>tree.day===groveDay):forest.trees;
const forestTime=minutes=>minutes<60?minutes+' мин':Math.floor(minutes/60)+' ч'+(minutes%60?' '+minutes%60+' мин':'');
const coinMark='<span class="gr-coin" aria-hidden="true"></span>';
function speciesMark(id){
  return `<span class="gr-species-mark" data-species="${esc(id)}" aria-hidden="true">${icon(bySpecies(id).conifer?'tree':'leaf')}</span>`;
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
B.acts.focusNursery=()=>{
  const forest=planting.model();
  B.sheet(`<section class="gr-nursery"><h2>Питомник</h2>
    <p class="gr-purse">${coinMark} Баланс <strong>${forest.coins}</strong></p>
    <p class="hint">Каждые 5 минут завершённого сеанса приносят одну монету. Открытый вид можно выращивать в любом следующем сеансе.</p>
    <div class="gr-bonus"><span><small>Дополнительная посадка</small><b>${esc(bySpecies(forest.selected).name)}</b></span>
      <button class="btn" type="button" data-act="focusBuySeedling" data-species="${esc(forest.selected)}" ${forest.coins<seedlingPrice?'disabled':''}>
        ${coinMark} Посадить за ${seedlingPrice}</button></div>
    <button class="gr-choice gr-mixed" type="button" data-act="focusMixed" aria-pressed="${forest.mixed}">
      ${icon('tree')}<span><b>Смешанный лес</b><small>Чередовать хвойные и лиственные виды</small></span>${forest.mixed?icon('check'):''}</button>
    <div class="gr-species-list">${planting.species.map(species=>{
      const owned=forest.unlocked.includes(species.id), chosen=!forest.mixed && forest.selected===species.id;
      return `<button class="gr-choice" type="button" data-act="focusSpecies" data-species="${esc(species.id)}" aria-pressed="${chosen}" ${!owned && species.price>forest.coins?'disabled':''}>
        ${speciesMark(species.id)}<span><b>${esc(species.name)}</b><small>${chosen?'Для следующей посадки':owned?'Доступно для посадки':`Открыть за ${species.price} монет`}</small></span>
        ${chosen?icon('check'):owned?icon('right'):icon('lock')}</button>`;
    }).join('')}</div>
</section>`);
};
B.acts.focusMixed=()=>{set('species','mixed');B.persistLocal();B.acts.focusNursery();};
let buyingSeedling=false;
B.acts.focusBuySeedling=async el=>{
  const item=species.find(s=>s.id===el.dataset.species);
  if(!item || buyingSeedling)return;
  const affordable=()=>{const m=forestModel();return m.unlocked.includes(item.id) && m.coins>=seedlingPrice;};
  if(!affordable())return;
  buyingSeedling=true;
  try{
    if(!await B.confirm('Посадить саженец «'+item.name+'» на поляне за '+seedlingPrice+' монет?', 'Посадить'))return;
    if(!affordable()){B.toast('Монет уже недостаточно');return;}
    const id=B.uid(),at=Date.now();
    B.put('focusbuy_'+id,{id,item:item.id,kind:'seedling',at,day:B.dayOf(at)},false,true);
    B.persistLocal();B.closeSheet?.();B.toast('Новая посадка · '+item.name);
  }finally{buyingSeedling=false;}
};
function groveDayJournal(completed,trees){
  const today=B.today(), first=B.weekStart(groveDay), days=Array.from({length:7},(_,i)=>B.add(first,i));
  const minutesByDay=new Map(), forDay=[];
  for(const session of completed){
    minutesByDay.set(session.day,(minutesByDay.get(session.day)||0)+session.minutes);
    if(session.day===groveDay)forDay.push(session);
  }
  const maxMinutes=Math.max(1,...days.map(day=>minutesByDay.get(day)||0));
  const healthy=trees.filter(t=>!t.withered), rated=healthy.filter(t=>t.depth!=null);
  const meanDepth=rated.length?B.num(rated.reduce((sum,t)=>sum+t.depth,0)/rated.length,1):'';
  const planted=new Map(trees.map(t=>[t.id,t]));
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
  const trees=visibleTrees(forest), healthy=trees.filter(tree=>!tree.withered), completed=sessions();
  const minutes=completed.reduce((total,s)=>total+s.minutes,0), withered=trees.length-healthy.length;
  const empty=!trees.length&&!activeSapling(Date.now());
  return `<section class="gr-plot" data-daily="${!!groveDay}" aria-label="Лес по сеансам фокуса">
    <header class="gr-plot-head"><h2>${groveDay?'Лес за день':'Мой лес'}</h2>
      <div class="gr-scope" role="group" aria-label="Период леса">
        ${act('focusGroveScope','Всё время','','',`data-scope="all" aria-pressed="${!groveDay}"`)}
        ${act('focusGroveScope','По дням','','',`data-scope="day" aria-pressed="${!!groveDay}"`)}</div></header>
    <div class="gr-days" ${groveDay?'':'hidden'}>${groveDay?groveDayJournal(completed,trees):''}</div>
    <div class="gr-viewport"><div class="gr-stage" data-focus-grove></div>
      <button type="button" class="gr-expand" data-act="focusGroveExpand" aria-pressed="${groveExpanded}" aria-label="${groveExpanded?'Свернуть лес':'Развернуть лес'}" title="${groveExpanded?'Свернуть лес':'Развернуть лес'}">${icon(groveExpanded?'shrink':'expand')}</button>
      ${zoomControl()}
      <span class="gr-orbit" aria-hidden="true">${icon('repeat')} Потяни, чтобы повернуть</span>
    </div>
    ${groveDay?'':`<div class="gr-plot-foot"><div class="gr-totals" aria-label="Итоги за выбранный период">
      <div>${icon('tree')}<span><small>Выращено</small><b>${healthy.length}</b></span></div>
      <div>${icon('timer')}<span><small>В фокусе</small><b>${forestTime(minutes)}</b></span></div>
      ${withered?`<div>${icon('leaf')}<span><small>Засохло</small><b>${withered}</b></span></div>`:''}</div>
      ${act('focusWeek','Неделя','chart','gr-week')}</div>
      ${empty?`<p class="gr-empty">Заверши сеанс, чтобы вырастить первое дерево.</p>`:''}`}
  </section>`;
}
function studio(){
  const s=current()?.timer,now=Date.now(),done=expired(s,now),live=s&&!done,pomo=pref('mode')==='pomo';
  const planted=live && s.phase==='work' && !!s.species && s.total>=20*minute;
  const forest=planting.model(now),species=bySpecies(planted?s.species:forest.selected);
  const onBreak=s?.phase==='break';
  const phase=done?(onBreak?'Перерыв окончен':'Сеанс завершён'):live?(!s.running?'На паузе':onBreak?'Перерыв':planted?'Дерево растёт':'В фокусе'):'До посадки';
  const start=live?(s.running?'Пауза':'Продолжить'):done&&pomo&&!onBreak?'Начать перерыв':'Посадить дерево';
  const cards=activeCards(),linked=live?s.card:pref('card'),chosen=cards.find(c=>c.id===linked), title=chosen?.title || (live && s.title);
  const cycle=pomo && s?.mode==='pomo'?(onBreak?Math.max(0,s.count-1):s.count)%pref('every')+1:1;
  const level=live?B.clamp(1-remaining(s,now)/s.total,0,1):done?1:0;
  const pending=forest.pending[0];
  const stage=planted?window.FocusGrove?.growthStage?.(level)?.label:'';
  return `<div class="gr-layout ${groveExpanded?'gr-expanded':''}">${grovePlot(forest)}
    <section class="gr-session" aria-label="Сеанс фокуса"><header class="gr-session-head">
      <div class="gr-modes" role="group" aria-label="Режим таймера">${[['timer','Таймер'],['pomo','Помодоро']].map(([k,name])=>act('focusMode',name,'','',`data-mode="${k}" aria-pressed="${pref('mode')===k}"`)).join('')}</div>
      ${iconButton('focusSettings','Настройки сеанса','sliders')}</header>
      <div class="gr-clock-block"><p class="gr-status" data-running="${!!live&&s.running}"><i></i>${stage ? `${s.running?'':'На паузе · '}<span data-growth-stage>${esc(stage)}</span>` : phase}${pomo?` · ${cycle} из ${pref('every')}`:''}</p>
        <strong class="gr-clock" data-focus-clock>${format(s?remaining(s,now):duration('work'))}</strong>
        ${live?`<progress class="gr-progress" aria-label="Выполнено времени" data-focus-progress max="1" value="${level}"></progress>`:
          `<button type="button" class="gr-duration" data-act="focusDuration" aria-label="Изменить длительность сеанса, ${pref('work')} минут">${icon('timer')} ${pref('work')} мин ${symbol('sliders')}</button>`}
      </div>
      <div class="gr-choices"><button class="gr-species" type="button" data-act="focusNursery">${speciesMark(species.id)}<span><small>${planted?'Дерево сеанса':forest.mixed?'Смешанный лес · следующая посадка':'Дерево для посадки'}</small><b>${esc(species.name)}</b></span>${icon('right')}</button>
        <div class="gr-task">${icon('board')}${title&&chosen?`<button class="gr-linked" type="button" data-act="boardEdit" data-id="${esc(chosen.id)}" title="Открыть дело">${esc(title)}</button>
          ${iconButton('focusPlan','Сменить дело с доски','sliders')}`:`<button class="gr-linked" type="button" data-act="focusPlan">${esc(title || 'Выбрать дело с доски')}</button>`}</div>
      </div>
      <div class="gr-actions">${act('focusToggle',start,live&&s.running?'pause':start==='Посадить дерево'?'leaf':'play','gr-start')}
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
      ${view==='studio'?`<button class="gr-wallet" type="button" data-act="focusNursery" title="Монеты · открыть питомник" aria-label="Питомник, монет ${planting.model().coins}">${coinMark}<b>${planting.model().coins}</b></button>`:''}</header>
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
function activeSapling(now){
  const s=current()?.timer;
  if(s?.phase!=='work' || !s.species || s.total<20*minute || expired(s,now) || groveDay && groveDay!==B.today())return null;
  return {id:s.id,species:s.species || 'spruce',scale:planting.scaleFor(s.total/minute),progress:B.clamp(1-remaining(s,now)/s.total,0,1)};
}
function unmountGrove(){
  groveHandle?.destroy();
  groveHandle=null;groveFrame=null;groveNode=null;
}
function mountGrove(){
  const node=document.querySelector('[data-focus-grove]');
  if(node!==groveNode)unmountGrove();
  if(!node || !window.FocusGrove)return;
  const now=Date.now(),forest=planting.model(now);
  groveFrame={trees:visibleTrees(forest),totalTrees:forest.trees.length,selected:forest.selected,active:activeSapling(now),location:B.groveLocation?.current()};
  if(groveHandle)groveHandle.update(groveFrame);
  else{groveNode=node;groveHandle=window.FocusGrove.mount(node,groveFrame,showZoom);}
}
function updateGrowingTree(now){
  if(!groveHandle || !groveFrame.active)return;
  const active=activeSapling(now);
  if(!active || active.id!==groveFrame.active.id || Math.floor(active.progress*100)===Math.floor(groveFrame.active.progress*100))return;
  groveFrame={...groveFrame,active};
  groveHandle.update(groveFrame);
}

B.acts.focusToggle=()=>{void unlock();append('toggle');};
function liveWork(head){return head?.timer?.phase==='work' && !expired(head.timer,Date.now());}
async function confirmSwitch(head,action,label){
  const consequence=liveWork(head)?'Саженец текущего сеанса увянет. ':'';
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
B.acts.focusRate=el=>{
  const tree=forestModel().trees.find(t=>t.id===el.dataset.id);
  openDepth(tree);
};
B.acts.focusDepth=el=>{
  const {id,depth}=el.dataset, value=Number(depth);
  if(!Number.isInteger(value) || value<1 || value>5)return;
  const tree=forestModel().trees.find(t=>t.id===id);
  if(tree && !tree.purchased && !tree.withered && tree.depth===null){
    B.put('focusdepth_'+id,{value},false,true);
    B.persistLocal();
  }
  B.closeSheet();
};
async function chooseItem(item,isSound,el){
  if(!item)return;
  const fromNursery=!!el.closest?.('.gr-nursery');
  let model=forestModel();
  const isOwned=m=>(isSound?m.unlockedSounds:m.unlocked).includes(item.id);
  if(!isOwned(model)){
    if(model.coins<item.price){B.toast('До покупки осталось монет: '+(item.price-model.coins));return;}
    if(!await B.confirm('Открыть «'+esc(item.name)+'» за '+item.price+' монет?', 'Открыть'))return;
    model=forestModel();
    if(!isOwned(model)){
      if(model.coins<item.price){B.toast('Монет пока недостаточно');return;}
      const id=B.uid();
      B.put('focusbuy_'+id,{id,item:item.id,at:Date.now()},false,true);
    }
  }
  if(!isSound)set('species',item.id);
  B.persistLocal();
  if(fromNursery)B.acts.focusNursery?.();
  else B.render();
}
B.acts.focusSpecies=el=>chooseItem(species.find(item=>item.id===el.dataset.species),false,el);
B.acts.focusUnlockSound=el=>chooseItem(sounds.find(item=>item.id===el.dataset.sound),true,el);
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
    </div>${strictAvailable()?`${togglePref('strict','Строгий фокус')}<p class="hint">Если открыть другое приложение во время отсчёта, саженец увянет. Экран можно блокировать.</p>`:''}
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
  const working=s.phase==='work', kind=bySpecies(s.species);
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
      `<button type="button" class="fr-plan-choice btn" data-act="focusStartCard" data-id="${esc(c.id)}" aria-label="${linked===c.id?'Открыть сеанс':'Начать фокус'} · ${esc(c.title)}">
        <span><strong>${esc(c.title)}</strong>${c.context?`<small>${esc(c.context)}</small>`:''}</span>${icon(linked===c.id?'timer':'play')}</button>`).join('')}</section>`;
  });
  B.sheet(`<h2>Фокус на деле</h2>${cards.length?groups.join(''):'<p>На сегодня нет дел в планах или в работе.</p>'}
    <a class="link" href="#/board">Перейти к делам на доске</a>`);
};
B.acts.focusStartCard=async el=>{
  const id=el.dataset.id, fromPicker=!!el.closest?.('.fr-plan-group');
  const openStudio=fromPicker || el.dataset.open==='studio';
  let card=activeCards().find(c=>c.id===id);
  if(!card){B.toast('Дело уже выбыло из плана на сегодня');return;}
  const head=current(), s=head?.timer;
  const live=s && !expired(s,Date.now());
  if(live && s.card===id && s.phase==='work'){
    if(fromPicker)B.closeSheet();
    location.hash='#/board/focus/studio';
    return;
  }
  if(live){
    if(!await confirmSwitch(head,'Начать новый отсчёт для дела «'+esc(card.title)+'»?', 'Начать новый'))return;
    card=activeCards().find(c=>c.id===id);
    if(!card){B.toast('Дело уже выбыло из плана на сегодня');return;}
  }
  void unlock();
  set('card',id);
  append('start',card);
  if(fromPicker)B.closeSheet();
  if(openStudio)location.hash='#/board/focus/studio';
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
  if(!strictAvailable() || !Number.isSafeInteger(at))return;
  const ops=chain(), owner=strictDevice();
  const segment=ops.find((op,i)=>{
    const s=op.timer;
    return owner && s?.strictOwner===owner && s.running && op.at<=at && at<Math.min(s.until,ops[i+1]?.at ?? Infinity);
  });
  if(segment){
    if((segment.leftAppAt ?? Infinity)>at)B.put('focusleave_'+segment.id,{owner,at},false,true);
    if(B.persistLocal()===false)return;
    tick();syncWidget();
  }
  window.ZovFocus.postMessage('ack:'+at);
});
if(strictAvailable())window.ZovFocus.postMessage('ready');
setInterval(tick,500);
})();
