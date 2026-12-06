const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');

const minute=60000, startTime=new Date(2026,10,26,8).getTime();
let devices=0;
function studio(storage=new Map(),native,initialDocs=[],start=startTime){
  let now=start,seq=0,tick,onReady,pickPoint,submitReview;
  const device=++devices, groveNode={}, docs=new Map(initialDocs),messages=[],sources=[],notifications=[],listeners=new Map(),events=new Map();
  class Clock extends Date{
    constructor(...args){super(...(args.length?args:[now]));}
    static now(){return now;}
  }
  class Audio{
    state='running';currentTime=0;destination={};
    createGain(){
      const gain={value:0,setTargetAtTime(v){this.value=v;},cancelScheduledValues(){}};
      return {gain,connect(){},disconnect(){}};
    }
    createBiquadFilter(){return {frequency:{},gain:{setTargetAtTime(){}},connect(){}};}
    createDynamicsCompressor(){return {threshold:{},knee:{},ratio:{},connect(){}};}
    createBufferSource(){const node={connect(){},disconnect(){},start(at,offset){sources.push({name:this.buffer.name,offset});},stop(){}};return node;}
    async decodeAudioData(raw){return {name:raw,duration:30};}
  }
  const B={acts:{},inputs:{},ver:0,esc:String,icon:()=>'',pad:n=>String(n).padStart(2,'0'),cfg:()=>({}),
    clamp:(v,a,b)=>Math.min(b,Math.max(a,v)),uid:()=>device+'-'+(++seq),today:()=> '2026-11-26',dayOf:()=> '2026-11-26',add:()=> '2026-11-26',
    get:k=>docs.get(k),list:prefix=>[...docs].filter(([k])=>k.startsWith(prefix)).map(x=>x[1]),
    put(k,v){docs.set(k,v);this.ver++;},on(k,fn){listeners.set(k,fn);},persistLocal(){},render(){},confirm:async()=>true,toast:t=>messages.push(t),
    onReady:fn=>{onReady=fn;},changed(){listeners.get('change')?.();},closeSheet(){},fmtW:String,fmt:String,hm:String,num:String,
    boardData:{all:()=>[],completed:()=>[]}};
  const form={addEventListener(type,fn){if(type==='submit')submitReview=fn;}};
  const page={B,Date:Clock,location:{hash:'#/board/focus'},document:{addEventListener(){},querySelector(selector){
    if(selector==='[data-focus-grove]')return groveNode;
    if(selector==='#grove-review')return form;
    return null;
  }},
    FormData:class {constructor(input){Object.assign(this,input.values); } get(key){return this[key];} getAll(key){return this[key]||[];}},
    FocusGrove:{plantPosition:i=>[i*3,0,i*3],growthStage:()=>({label:'Росток'}),widgetTree:t=>t,
      mount(node,frame,zoom,pick){pickPoint=pick;return {update(){},destroy(){},getZoom:()=>50};}},
    addEventListener:(event,fn)=>events.set(event,fn),setInterval:fn=>{tick=fn;},AudioContext:Audio,ZovDesktop:undefined,ZovFocus:native,
    localStorage:{getItem:key=>storage.get(key),setItem:(key,value)=>storage.set(key,value)},
    fetch:async url=>({ok:true,arrayBuffer:async()=>url.split('/').pop().split('.')[0]}),
    Notification:class {static permission='granted';constructor(label){notifications.push(label);}},navigator:{}};
  page.window=page;vm.createContext(page);
  for(const name of ['grove-ledger','focus'])vm.runInContext(fs.readFileSync('bamboo/js/'+name+'.js','utf8'),page);
  onReady();
  return {B,page,docs,messages,sources,notifications,events,pref:(k,v)=>B.put('focuspref_'+k,{value:v}),
    choose(species='spruce',x=1,z=2){B.acts.focusSpecies({dataset:{species}});B.focus.mountGrove();pickPoint({kind:'ground',x,z});},
    rate(depth,from=[],to=[]){submitReview({preventDefault(){},currentTarget:{values:{depth,from,to}}});},
    receive(k,v){B.put(k,v);listeners.get('change')();},
    advance:ms=>{now+=ms;tick();},tick:()=>tick()};
}
const settle=()=>new Promise(resolve=>setImmediate(resolve));

test('both timer modes notify once, pauses postpone the deadline, a reset cancels the alert',async()=>{
  for(const mode of ['timer','pomo']){
    const {B,pref,advance,tick,messages,sources,notifications,choose}=studio();
    choose();
    pref('mode',mode);pref('work',20);pref('notify',true);B.acts.focusToggle();await settle();
    advance(10000);B.acts.focusToggle();advance(120000);
    assert.equal(messages.length,0);assert.equal(B.focus.widgetSnapshot().until,0);
    B.acts.focusToggle();advance(20*60000-10001);assert.equal(messages.length,0);advance(1);
    tick();await settle();
    const label=mode==='timer'?'Таймер завершён':'Интервал помодоро завершён';
    assert.deepEqual(messages,[label]);assert.deepEqual(notifications,[label]);
    assert.equal(sources.filter(s=>s.name==='chime').length,1);
    assert.equal(B.focus.sessions().length,1);
    const treeId=B.focus.current().timer.target.id;
    await B.acts.focusReset();B.acts.focusContinueTree({dataset:{id:treeId}});
    B.acts.focusToggle();await B.acts.focusReset();advance(20*60000);
    assert.equal(messages.length,1);assert.equal(B.focus.widgetSnapshot().until,0);
    pref('chimeVolume',0);assert.equal(B.focus.widgetSnapshot().chime,false);
  }
});
test('Pomodoro rotation gives the selected short and long breaks and returns to work',()=>{
  const {B,pref,advance,choose}=studio();
  pref('mode','pomo');pref('work',20);pref('short',2);pref('long',4);pref('every',2);
  for(const n of [2,4]){
    choose('spruce',n*3,2);
    B.focus.append('toggle');assert.equal(B.focus.current().timer.phase,'work');advance(20*60000);
    B.focus.append('toggle');assert.equal(B.focus.current().timer.phase,'break');assert.equal(B.focus.current().timer.total,n*60000);
    advance(n*60000);
  }
  assert.equal(B.focus.sessions().length,2);
});

test('each new work interval needs a fresh planting choice after expiration or an early reset; pausing keeps the running interval',async()=>{
  for(const early of [false,true]){
    const {B,advance,choose}=studio(),f=B.focus;
    let dialog='';B.sheet=html=>{dialog=html;};
    choose('blue-spruce');B.acts.focusToggle();
    const first=f.current().timer,treeId=first.target.id;
    advance(minute);B.acts.focusToggle();advance(minute);B.acts.focusToggle();
    assert.equal(f.current().timer.id,first.id);assert.equal(f.current().timer.target.id,treeId);
    if(early)await B.acts.focusReset();else advance(24*minute);
    const head=f.current(),count=B.list('focusop_').length,account=f.planting.model();
    assert.equal(f.append('start'),false);dialog='';B.acts.focusToggle();
    assert.match(dialog,/Питомник елового леса/);
    assert.equal(f.current(),head);assert.equal(B.list('focusop_').length,count);
    assert.equal(f.planting.model().coins,account.coins);assert.equal(f.planting.model().trees[0].paid,account.trees[0].paid);
    B.acts.focusContinueTree({dataset:{id:treeId}});B.acts.focusToggle();
    const second=f.current().timer;
    assert.notEqual(second.id,first.id);assert.equal(second.target.id,treeId);
    assert.equal(f.planting.model().trees.length,1);assert.equal(f.planting.model().trees[0].history.length,2);
  }
});
test('reload within a minute of completion cannot repeat the same notification; stale deadlines stay silent',()=>{
  const storage=new Map(),first=studio(storage);
  first.choose();first.B.focus.append('toggle');const op=first.B.focus.current();
  first.advance(25*60000);assert.equal(first.messages.length,1);
  const reload=studio(storage);reload.advance(25*60000+15000);
  reload.receive('focusop_'+op.id,op);assert.deepEqual(reload.messages,[]);
  const late=studio();late.advance(26*60000);
  late.receive('focusop_'+op.id,op);assert.deepEqual(late.messages,[]);
});
test('week drilldown lists confirmed completions for the chosen day, including externally marked SHAD',()=>{
  const {B}=studio(),today=B.today();
  B.boardData.completed=()=>[{day:today,title:'Вебинар ШАД'}, {day:'2026-11-25',title:'Вчерашнее дело'}, {day:'',title:'Дата неизвестна'}];
  let sheet;B.sheet=html=>{sheet=html;};B.acts.focusWeek();
  assert.match(sheet,/Выполнено дел · 1/);assert.match(sheet,/✓ Вебинар ШАД/);
  assert.doesNotMatch(sheet,/Вчерашнее дело|Дата неизвестна/);
});
test('atmosphere resumes all loops at the saved playhead and reset returns to the start',async()=>{
  const {B,sources,advance}=studio();
  await B.acts.focusSound();await settle();assert.deepEqual(sources.map(s=>s.offset),[0,0]);
  advance(12500);await B.acts.focusSound();assert.equal(B.get('focuspref_sound').elapsed,12500);
  advance(23000);await B.acts.focusSound();await settle();assert.deepEqual(sources.slice(-2).map(s=>s.offset),[12.5,12.5]);
  B.acts.focusAudioReset();assert.equal(B.get('focuspref_sound').value,false);assert.equal(B.get('focuspref_sound').elapsed,0);
  await B.acts.focusSound();await settle();assert.deepEqual(sources.slice(-2).map(s=>s.offset),[0,0]);
});
test('a second device joins the current mix position, receives pause, resumes and rewinds',async()=>{
  const first=studio(),second=studio(),key='focuspref_sound';
  await first.B.acts.focusSound();first.advance(6500);second.advance(6500);
  second.receive(key,first.B.get(key));
  await second.B.acts.focusSound();await settle();
  assert.deepEqual(second.sources.map(s=>s.offset),[6.5,6.5]);
  await second.B.acts.focusSound();first.receive(key,second.B.get(key));
  first.advance(31000);second.advance(31000);await first.B.acts.focusSound();
  second.receive(key,first.B.get(key));await settle();
  assert.deepEqual(second.sources.slice(-2).map(s=>s.offset),[6.5,6.5]);
  first.B.acts.focusAudioReset();second.receive(key,first.B.get(key));
  await second.B.acts.focusSound();await settle();
  assert.deepEqual(second.sources.slice(-2).map(s=>s.offset),[0,0]);
});
test('new and legacy focus routes consistently expose exactly two tabs',()=>{
  const {B,page}=studio();
  for(const section of ['','studio','customize','themes','atmosphere']){
    page.location.hash='#/board/focus'+(section?'/'+section:'');const html=B.focus.render();
    const nav=html.match(/<nav class="fr-nav"[^>]*>([\s\S]*?)<\/nav>/)[1];
    assert.equal((nav.match(/<a /g)||[]).length,2);assert.equal((nav.match(/aria-current="page"/g)||[]).length,1);
    if(B.focus.isStudio())assert.match(html,/Быстрый микшер/);
    else{assert.doesNotMatch(html,/data-scene|focusSchedule|focusScene/);assert.match(html,/Теплота звука/);}
    assert.match(nav,/Поляна/);
  }
});

test('a calendar card selects its occurrence, leaves the timer unstarted and never spends money before confirmation',()=>{
  const {B,choose,advance}=studio(),focus=B.focus;
  const cards=[{id:'event:series:2026-11-26',title:'Занятие',lane:'plan'},
    {id:'event:series:2026-11-27',title:'Занятие',lane:'active'}];
  B.boardData.all=()=>cards;
  B.boardData.move=(card,lane)=>{card.lane=lane;};
  B.acts.focusStartCard({dataset:{id:cards[0].id}});
  assert.equal(focus.current(),undefined);assert.equal(cards[0].lane,'plan');
  let dialog='';B.sheet=html=>{dialog=html;};B.acts.focusToggle();
  assert.match(dialog,/Питомник елового леса/);assert.equal(focus.current(),undefined);
  B.acts.focusSpecies({dataset:{species:'blue-spruce'}});
  assert.equal(focus.append('start'),false);assert.equal(focus.planting.model().trees.length,0);
  choose('blue-spruce');B.acts.focusPlacementCancel();
  assert.equal(focus.append('start'),false);assert.equal(focus.planting.model().coins,0);
  choose();B.acts.focusToggle();const head=focus.current();
  assert.equal(head.timer.card,cards[0].id);assert.equal(cards[0].lane,'active');
  advance(1000);B.acts.focusStartCard({dataset:{id:cards[1].id}});
  assert.equal(focus.current(),head);assert.equal(focus.current().timer.card,cards[0].id);
});

test('Today opens the chosen occurrence and reopening a running session preserves its ID and clock',()=>{
  const {B,page,choose,advance}=studio();
  const cards=[{id:'event:series:2026-11-25',title:'Дело',lane:'plan'},{id:'event:series:2026-11-26',title:'Дело',lane:'plan'}];
  B.boardData.all=()=>cards;B.boardData.move=(card,lane)=>{card.lane=lane;};
  const open=id=>B.acts.focusStartCard({dataset:{id,open:'studio'}});
  page.location.hash='#/today';open(cards[1].id);
  assert.equal(page.location.hash,'#/board/focus/studio');assert.equal(B.focus.current(),undefined);
  choose();B.acts.focusToggle();const first=B.focus.current();
  assert.equal(first.timer.card,cards[1].id);advance(1000);
  page.location.hash='#/today';open(cards[1].id);
  assert.equal(B.focus.current(),first);assert.equal(page.location.hash,'#/board/focus/studio');
  assert.equal(B.list('focusop_').length,1);
  cards[0].lane='done';open(cards[0].id);assert.equal(B.focus.current(),first);
});

test('history attributes actual work across pauses, switches, restarts and deadlines to individual cards',()=>{
  const {B,advance,choose}=studio(), focus=B.focus;choose();
  const a={id:'event:e:2026-11-26',lane:'active',title:'Урок'};
  const b={...a,id:'event:e:2026-11-27'};
  focus.append('start',a);advance(10000);focus.append('toggle');advance(60000);
  focus.append('toggle');advance(7000);choose('spruce',7,2);focus.append('start',b);
  advance(33000);focus.append('reset');advance(40000);
  choose('spruce',14,2);focus.append('start',a);advance(26*60000);focus.append('break',a);advance(4*60000);
  const totals=focus.timeByCard();
  assert.equal(totals.size,2);
  assert.equal(totals.get(a.id),25*60000+17000);
  assert.equal(totals.get(b.id),33000);
});

test('new work is 20–120 min; upgrading keeps legacy minutes and starts with an empty meadow',()=>{
  const {B,advance,pref,page,choose}=studio(),f=B.focus,minute=60000;choose();
  pref('work',1);f.append('start');assert.equal(f.current().timer.total,20*minute);
  f.append('reset');pref('work',180);choose('spruce',7,2);f.append('start');assert.equal(f.current().timer.total,120*minute);
  const legacy=studio(),start=page.Date.now();
  let sheet;legacy.B.sheet=html=>{sheet=html;};
  const old=(id,parent,at,minutes)=>({id,parent,at,timer:{id,total:minutes*minute,until:at+minutes*minute,running:true,phase:'work'}});
  legacy.receive('focusop_a',old('a','',start,10));legacy.advance(11*minute);
  legacy.receive('focusop_b',old('b','a',start+11*minute,25));legacy.advance(25*minute);
  assert.equal(legacy.B.focus.sessions().length,2);
  const forest=legacy.B.focus.planting.model();
  assert.equal(forest.trees.length,0);assert.equal(forest.coins,0);
  assert.equal(forest.pending.length,0);assert.equal(sheet,undefined);
});

test('a late review is offered once and recomputes only that work interval including manually recorded distractions',()=>{
  const {B,advance,tick,page,choose,rate}=studio(),f=B.focus,sheets=[];
  choose();f.append('start');const first=f.current().timer,treeId=first.target.id;
  B.sheet=html=>sheets.push(html);page.document.hidden=true;
  advance(26*minute);assert.equal(sheets.length,0);
  B.acts.focusContinueTree({dataset:{id:treeId}});f.append('start');
  page.document.hidden=false;B.sheetOpen=()=>true;tick();assert.equal(sheets.length,0);
  B.sheetOpen=()=>false;tick();tick();assert.equal(sheets.length,1);
  assert.match(sheets[0],/Как прошёл фокус/);
  const before=f.planting.model().trees[0];assert.equal(before.history[0].depth,null);
  rate('4',['8'],['10']);
  const reviewed=f.planting.model(),after=reviewed.trees[0];
  assert.equal(after.history[0].depth,4);assert.equal(after.history[0].creditedMinutes,23);
  assert.equal(after.history[0].growth,19.8);assert.equal(after.history[1].depth,null);
  assert.equal(after.history[0].earned,5);assert.equal(after.id,treeId);
  assert.equal(reviewed.coins,4);assert.equal(reviewed.pending.length,0);
  B.acts.focusRate({dataset:{id:first.id}});rate('1',['8'],['10']);
  assert.equal(f.planting.model().trees[0].history[0].growth,10.8);
  assert.equal(f.planting.model().coins,4);
});

test('explicitly abandoning paused work retains its first minute and breaks never plant',async()=>{
  const {B,advance,choose}=studio(),f=B.focus;choose('blue-spruce');
  f.append('start');advance(minute);f.append('toggle');const first=f.current();
  B.confirm=async()=>false;await B.acts.focusBreak();await B.acts.focusReset();assert.equal(f.current(),first);
  B.confirm=async()=>true;await B.acts.focusBreak();advance(6*minute);
  const forest=f.planting.model();assert.equal(forest.coins,0);assert.equal(forest.trees.length,1);
  const tree=forest.trees[0];assert.equal(tree.paid,.2);assert.equal(tree.pending,true);
  assert.equal(tree.history[0].activeMinutes,1);assert.equal(tree.history[0].live,false);
  await B.acts.focusReset();assert.equal(f.planting.model().trees.length,1);
  B.acts.focusContinueTree({dataset:{id:tree.id}});f.append('start');advance(5*minute);
  assert.equal(f.planting.model().trees[0].paid,1.2);assert.equal(f.planting.model().trees[0].history.length,2);
});

test('the nursery contains only spruces; repeated and parallel purchase of the same sound debits exactly once',async()=>{
  const {B,advance,pref,choose,page}=studio(),f=B.focus;
  assert.deepEqual(Array.from(f.planting.species,x=>x.variant),['abies','pungens','omorika']);
  choose();pref('work',120);f.append('start');advance(120*minute);
  const model=f.planting.model();assert.equal(model.coins,23);
  const buy=()=>B.acts.focusUnlockSound({dataset:{sound:'stream'}});
  await Promise.all([buy(),buy()]);await buy();
  B.put('grovesound_offline',{id:'duplicate',at:page.Date.now(),coins:-18,purchase:true,item:'stream'});
  assert.deepEqual([...f.planting.model().unlockedSounds],['stream']);
  assert.equal(f.planting.model().coins,5);assert.equal(f.planting.model().trees.length,1);
  assert.equal(f.planting.model().trees[0].history[0].activeMinutes,120);
});

test('archived species and a purchased seedling retain their IDs; old and new clients cannot both charge for the same sound',()=>{
  const docs=new Map(), total=120*minute;
  let parent='';
  for(const [i,species] of ['spruce','aspen','alder'].entries()){
    const id='legacy-'+i,at=startTime-(600-i*140)*minute;
    docs.set('focusop_'+id,{id,parent,at,timer:{id,phase:'work',species,total,running:true,until:at+total}});
    parent=id;
  }
  docs.set('focusbuy_paid',{id:'paid',at:startTime-60*minute,item:'alder',kind:'seedling'});
  docs.set('focusbuy_sound',{id:'sound',at:startTime-50*minute,item:'stream'});
  const app=studio(new Map(),undefined,docs),f=app.B.focus;
  const initial=f.planting.model();
  assert.deepEqual(Array.from(initial.trees,t=>[t.id,t.species]),[
    ['legacy-0','spruce'],['legacy-1','aspen'],['legacy-2','alder'],['seed-paid','alder']]);
  assert.equal(initial.coins,29);assert.equal(f.planting.summary().minutes,360);
  app.receive('grovesound_new',{id:'new',at:startTime,item:'stream',purchase:true,coins:-18});
  const final=f.planting.model();
  assert.equal(final.coins,29);assert.equal(f.planting.summary().minutes,360);assert.equal(final.trees.length,4);
  assert.deepEqual(Array.from(final.unlockedSounds),['stream']);
  assert.equal(final.walletHistory.find(e=>e.id==='new').accepted,false);
});

test('new timers ignore the previous strict preference and duplicate native leave callbacks in the background',()=>{
  const replies=[], client=studio(new Map(),{postMessage:m=>replies.push(m)});
  const {B,advance,pref,choose,page,events}=client,f=B.focus;
  pref('strict',true);choose();f.append('start');const op=f.current();
  assert.equal(f.strictSince(),0);assert.equal(f.widgetSnapshot().strictSince,0);
  assert.equal(op.timer.strictOwner,undefined);
  page.document.hidden=true;advance(minute);
  const at=page.Date.now();
  events.get('zov-focus-leave')({detail:{at}});events.get('zov-focus-leave')({detail:{at}});
  client.receive('focusleave_'+op.id,{owner:'old-device',at});
  advance(25*minute);page.document.hidden=false;client.tick();
  assert.equal(f.sessions()[0].minutes,25);assert.equal(f.current().timer.id,op.timer.id);
  assert.equal(f.planting.model().coins,4);assert.equal(f.planting.model().trees[0].pending,false);
  assert.deepEqual(replies,['ready','ack:'+at,'ack:'+at]);
});

test('upgrading a running or paused legacy spruce preserves the individual, remaining time, date and original work intervals',()=>{
  for(const paused of [false,true]){
    const start=startTime-4*minute;
    const timer={id:'old',card:'python',title:'Python',running:true,total:25*minute,until:start+25*minute,
      mode:'pomo',phase:'work',species:'spruce',strictOwner:'legacy'};
    const snapshot=[['focusop_old',{id:'old',parent:'',at:start,timer}]];
    if(paused)snapshot.push(['focusop_pause',{id:'pause',parent:'old',at:start+3*minute,
      timer:{...timer,running:false,left:22*minute}}]);
    const fresh=studio(new Map(),undefined,snapshot), f=fresh.B.focus;
    const tree=f.planting.model().trees[0], elapsed=paused?3:4;
    assert.equal(tree.id,'old');assert.equal(tree.plantedAt,start);assert.equal(tree.pending,false);
    assert.equal(tree.price,0);assert.equal(tree.history[0].card,'python');
    assert.equal(tree.history[0].activeMinutes,elapsed);
    assert.ok(Math.abs(tree.progress-elapsed/25)<1e-12);
    const receipt=fresh.B.list('groveupgrade_').find(r=>r.adopt);
    assert.equal(receipt.adopt.target.id,'old');
    // A suspended old client may send a leave timestamp from before this upgrade.
    // The active tree was already adopted with its original intervals intact.
    for(const at of [startTime+1,start+2*minute]){
      const leave={owner:'legacy',at};
      fresh.receive('focusleave_old',leave);fresh.receive('focusleave_old',leave);
    }
    fresh.advance(2*minute);
    assert.equal(f.current().timer.running,!paused);
    assert.equal(f.planting.model().trees[0].history[0].activeMinutes,paused?3:6);
    if(paused)f.append('toggle');
    fresh.advance(30*minute);
    assert.equal(f.planting.model().trees.length,1);
    assert.equal(f.planting.model().trees[0].history[0].activeMinutes,25);
    assert.equal(f.planting.model().coins,5);
    const reloaded=studio(new Map(),undefined,fresh.docs,startTime+32*minute);
    assert.equal(reloaded.B.list('groveupgrade_').filter(r=>r.adopt).length,1);
    assert.equal(reloaded.B.focus.planting.model().coins,5);
  }
});

test('personal cleanup retains the paused spruce and its original clock; redelivery cannot re-create the three retired plants',()=>{
  const docs=new Map();
  const total=25*minute, elapsed=(3*60+24)*1000;
  let parent='';
  for(let n=0;n<3;n++){
    const id='lost-'+n, at=startTime-(30-n*3)*minute;
    docs.set('focusop_'+id,{id,parent,at,timer:{id,phase:'work',species:'spruce',title:'Old '+n,
      card:'old-card-'+n,total,running:true,until:at+total}});
    parent=id;
  }
  const keep='my-first-spruce', start=startTime-4*minute;
  const timer={id:keep,phase:'work',mode:'pomo',count:0,species:'spruce',title:'Python',card:'python',
    total,running:true,until:start+total};
  docs.set('focusop_'+keep,{id:keep,parent,at:start,timer});
  docs.set('focusop_pause',{id:'pause',parent:keep,at:start+elapsed,timer:{...timer,running:false,left:total-elapsed}});
  const other=studio(new Map(),undefined,docs);
  assert.equal(other.B.focus.planting.model().trees.filter(t=>t.withered).length,3);
  const owner=studio(new Map(),undefined,docs);
  const history=JSON.stringify([...owner.B.focus.timeByCard()]);
  const mark={id:'migration',version:1,keepId:keep,removeIds:['lost-0','lost-1','lost-2']};
  owner.receive('grovecleanup_'+mark.id,mark);
  function verify(client){
    const trees=client.B.focus.planting.model().trees;
    assert.equal(trees.length,1);assert.equal(trees[0].id,keep);
    assert.equal(trees[0].history[0].activeMinutes,elapsed/minute);
    assert.equal(trees[0].history[0].title,'Python');
    assert.equal(client.B.focus.current().timer.left,21*minute+36000);
    assert.equal(client.B.focus.current().timer.running,false);
    assert.equal(JSON.stringify([...client.B.focus.timeByCard()]),history);
    assert.equal(client.B.focus.planting.summary().withered,0);
  }
  verify(owner);
  const reload=studio(new Map(),undefined,owner.docs,startTime+minute);
  for(const [key,op] of [...docs].reverse())reload.receive(key,op);
  reload.receive('grovecleanup_'+mark.id,mark);
  verify(reload);
  assert.equal(other.B.focus.planting.model().trees.length,4);
});

test('separate offline starts survive repeated out-of-order synchronization and render the identical chronological ledger',()=>{
  const a=studio(),b=studio();
  a.choose('spruce',1,2);b.choose('blue-spruce',8,1);
  a.B.focus.append('start');b.B.focus.append('start');
  a.advance(10*minute);b.advance(7*minute);a.B.focus.append('reset');b.B.focus.append('reset');
  b.advance(3*minute);
  const ops=client=>[...client.docs].filter(([k])=>k.startsWith('focusop_')).reverse();
  const left=ops(a),right=ops(b);
  for(const [k,v] of right.concat(right))a.receive(k,v);
  for(const [k,v] of left.concat(left))b.receive(k,v);
  const summary=client=>JSON.stringify(client.B.focus.planting.model().trees);
  assert.equal(summary(a),summary(b));
  const trees=a.B.focus.planting.model().trees;
  assert.equal(trees.length,2);assert.equal(trees.find(t=>t.variant==='abies').growth,5);
  assert.equal(trees.find(t=>t.variant==='pungens').paid,1.4);
  assert.equal(a.B.focus.planting.model().coins,1);assert.equal(b.B.focus.planting.model().coins,1);
  assert.equal(a.B.focus.sessions().length,2);assert.equal(b.B.focus.sessions().length,2);
});
