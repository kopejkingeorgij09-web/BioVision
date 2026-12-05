const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');

function studio(storage=new Map(),native){
  let now=new Date(2026,10,26,8).getTime(),seq=0,tick;
  const docs=new Map(),messages=[],sources=[],notifications=[],listeners=new Map(),events=new Map();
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
    clamp:(v,a,b)=>Math.min(b,Math.max(a,v)),uid:()=>String(++seq),today:()=> '2026-11-26',dayOf:()=> '2026-11-26',add:()=> '2026-11-26',
    get:k=>docs.get(k),list:prefix=>[...docs].filter(([k])=>k.startsWith(prefix)).map(x=>x[1]),
    put(k,v){docs.set(k,v);this.ver++;},on(k,fn){listeners.set(k,fn);},persistLocal(){},render(){},confirm:async()=>true,toast:t=>messages.push(t),
    fmtW:String, boardData:{all:()=>[],completed:()=>[]}};
  const page={B,Date:Clock,location:{hash:'#/board/focus'},document:{addEventListener(){},querySelector(){return null;}},
    addEventListener:(event,fn)=>events.set(event,fn),setInterval:fn=>{tick=fn;},AudioContext:Audio,ZovDesktop:undefined,ZovFocus:native,
    localStorage:{getItem:key=>storage.get(key),setItem:(key,value)=>storage.set(key,value)},
    fetch:async url=>({ok:true,arrayBuffer:async()=>url.split('/').pop().split('.')[0]}),
    Notification:class {static permission='granted';constructor(label){notifications.push(label);}},navigator:{}};
  page.window=page;vm.createContext(page);vm.runInContext(fs.readFileSync('bamboo/js/focus.js','utf8'),page);
  return {B,page,messages,sources,notifications,events,pref:(k,v)=>B.put('focuspref_'+k,{value:v}),
    receive(k,v){B.put(k,v);listeners.get('change')();},
    advance:ms=>{now+=ms;tick();},tick:()=>tick()};
}
const settle=()=>new Promise(resolve=>setImmediate(resolve));

test('both timer modes notify once, pauses postpone the deadline, a reset cancels the alert',async()=>{
  for(const mode of ['timer','pomo']){
    const {B,pref,advance,tick,messages,sources,notifications}=studio();
    pref('mode',mode);pref('work',20);pref('notify',true);B.acts.focusToggle();await settle();
    advance(10000);B.acts.focusToggle();advance(120000);
    assert.equal(messages.length,0);assert.equal(B.focus.widgetSnapshot().until,0);
    B.acts.focusToggle();advance(20*60000-10001);assert.equal(messages.length,0);advance(1);
    tick();await settle();
    const label=mode==='timer'?'Таймер завершён':'Интервал помодоро завершён';
    assert.deepEqual(messages,[label]);assert.deepEqual(notifications,[label]);
    assert.equal(sources.filter(s=>s.name==='chime').length,1);
    assert.equal(B.focus.sessions().length,1);
    await B.acts.focusReset();B.acts.focusToggle();await B.acts.focusReset();advance(20*60000);
    assert.equal(messages.length,1);assert.equal(B.focus.widgetSnapshot().until,0);
    pref('chimeVolume',0);assert.equal(B.focus.widgetSnapshot().chime,false);
  }
});
test('Pomodoro rotation gives the selected short and long breaks and returns to work',()=>{
  const {B,pref,advance}=studio();
  pref('mode','pomo');pref('work',20);pref('short',2);pref('long',4);pref('every',2);
  for(const n of [2,4]){
    B.focus.append('toggle');assert.equal(B.focus.current().timer.phase,'work');advance(20*60000);
    B.focus.append('toggle');assert.equal(B.focus.current().timer.phase,'break');assert.equal(B.focus.current().timer.total,n*60000);
    advance(n*60000);
  }
  assert.equal(B.focus.sessions().length,2);
});
test('reload within a minute of completion cannot repeat the same notification; stale deadlines stay silent',()=>{
  const storage=new Map(),first=studio(storage);
  first.B.focus.append('toggle');const op=first.B.focus.current();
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

test('board selection starts one linked work interval and rechecks the target when switching',async()=>{
  const {B,advance}=studio();
  const cards=[{id:'event:talk:2026-11-26',lane:'plan',title:'Занятие'},
    {id:'task:study',lane:'active',title:'Занятие'}];
  B.boardData.all=()=>cards;
  B.boardData.move=(c,lane)=>{c.lane=lane;};
  const pick=i=>B.acts.focusStartCard({dataset:{id:cards[i].id}});
  await pick(0);
  const first=B.focus.current().timer;
  assert.equal(first.card,cards[0].id);assert.equal(cards[0].lane,'active');
  advance(5000);B.focus.append('toggle');
  const paused=B.focus.current();
  await pick(0);assert.equal(B.focus.current(),paused);
  B.confirm=async()=>false;
  await pick(1);assert.equal(B.focus.current(),paused);
  B.confirm=async()=>{cards[1].lane='done';return true;};
  await pick(1);assert.equal(B.focus.current(),paused);
  cards[1].lane='active';B.confirm=async()=>true;
  await pick(1);advance(25*60000);
  assert.deepEqual(Array.from(B.focus.sessions(),s=>s.card),[cards[1].id]);
  assert.equal(cards[1].lane,'active');
});

test('Today starts the chosen occurrence directly on the grove and cancellation keeps the live session',async()=>{
  const {B,page}=studio();
  const cards=[{id:'event:series:2026-11-25',title:'Дело',lane:'plan'},{id:'event:series:2026-11-26',title:'Дело',lane:'plan'}];
  B.boardData.all=()=>cards;
  B.boardData.move=(card,lane)=>{card.lane=lane;};
  const open=id=>B.acts.focusStartCard({dataset:{id,open:'studio'}});
  page.location.hash='#/today';
  await open(cards[1].id);
  assert.equal(page.location.hash,'#/board/focus/studio');
  const first=B.focus.current();
  assert.equal(first.timer.card,cards[1].id);
  page.location.hash='#/today';
  await open(cards[1].id);
  assert.equal(B.focus.current(),first);
  assert.equal(page.location.hash,'#/board/focus/studio');
  page.location.hash='#/today';
  B.confirm=async()=>false;
  await open(cards[0].id);
  assert.equal(page.location.hash,'#/today');
  assert.equal(B.focus.current(),first);
  B.confirm=async()=>true;
  await open(cards[0].id);
  assert.equal(page.location.hash,'#/board/focus/studio');
  assert.equal(B.focus.current().timer.card,cards[0].id);
});

test('history attributes actual work across pauses, switches, restarts and deadlines to individual cards',()=>{
  const {B,advance}=studio(), focus=B.focus;
  const a={id:'event:e:2026-11-26',lane:'active',title:'Урок'};
  const b={...a,id:'event:e:2026-11-27'};
  focus.append('start',a);advance(10000);focus.append('toggle');advance(60000);
  focus.append('toggle');advance(7000);focus.append('start',b);
  advance(33000);focus.append('reset');advance(40000);
  focus.append('start',a);advance(26*60000);focus.append('break',a);advance(4*60000);
  const totals=focus.timeByCard();
  assert.equal(totals.size,2);
  assert.equal(totals.get(a.id),25*60000+17000);
  assert.equal(totals.get(b.id),33000);
});

test('new work is 20–120 min; upgrading keeps legacy minutes and starts with an empty meadow',()=>{
  const {B,advance,pref,page}=studio(),f=B.focus,minute=60000;
  pref('work',1);f.append('start');assert.equal(f.current().timer.total,20*minute);
  f.append('reset');pref('work',180);f.append('start');assert.equal(f.current().timer.total,120*minute);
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

test('on return an ungraded completion prompts once, survives a new interval, and depth only changes tree size',()=>{
  const {B,advance,tick,page}=studio(),f=B.focus,minute=60000,sheets=[];
  f.append('start');const first=f.current().timer;
  B.sheet=html=>sheets.push(html);B.closeSheet=()=>{};
  page.document.hidden=true;advance(26*minute);assert.equal(sheets.length,0);
  f.append('start');
  page.document.hidden=false;B.sheetOpen=()=>true;tick();assert.equal(sheets.length,0);
  B.sheetOpen=()=>false;tick();tick();assert.equal(sheets.length,1);assert.match(sheets[0],/Насколько глубокий был фокус/);
  assert.equal(f.planting.model().trees.length,1);
  const before=f.planting.model().trees[0];
  B.acts.focusDepth({dataset:{id:first.id,depth:'4'}});
  B.acts.focusDepth({dataset:{id:first.id,depth:'1'}});
  const after=f.planting.model().trees[0];
  assert.equal(after.depth,4);assert.ok(after.scale>before.scale);
  assert.equal(after.id,first.id);assert.equal(f.planting.model().coins,5);assert.equal(f.planting.model().pending.length,0);
});

test('abandoning paused work needs confirmation, earns no coins, and breaks never plant',async()=>{
  const {B,advance}=studio(),f=B.focus;
  f.append('start');advance(60000);f.append('toggle');const first=f.current();
  B.confirm=async()=>false;await B.acts.focusBreak();await B.acts.focusReset();assert.equal(f.current(),first);
  B.confirm=async()=>true;await B.acts.focusBreak();advance(6*60000);
  const forest=f.planting.model();assert.equal(forest.coins,0);assert.equal(forest.trees.length,1);
  assert.equal(forest.trees[0].withered,true);assert.equal(forest.pending.length,0);
  await B.acts.focusReset();assert.equal(f.planting.model().trees.length,1);
});

test('a purchase debits coins only once, even across offline purchases; each session keeps the chosen species',async()=>{
  const {B,page,advance,pref}=studio(),f=B.focus,minute=60000;
  const pick=id=>B.acts.focusSpecies({dataset:{species:id}});
  await pick('pine');assert.equal(f.planting.model().selected,'spruce');
  pref('work',100);f.append('start');advance(100*minute);
  assert.equal(f.planting.model().coins,20);
  f.append('start');await pick('pine');await pick('pine');
  assert.equal(f.current().timer.species,'aspen');assert.equal(f.planting.model().coins,10);
  const at=page.Date.now();
  B.put('focusbuy_conflict',{id:'zzz',item:'birch',at});
  B.put('focusbuy_duplicate',{id:'z',item:'pine',at});
  assert.deepEqual([...f.planting.model().unlocked],['spruce','aspen','alder','pine']);assert.equal(f.planting.model().coins,10);
  advance(100*minute);f.append('start');assert.equal(f.current().timer.species,'pine');
  assert.ok(!f.planting.model().unlocked.includes('birch'));
  await B.acts.focusUnlockSound({dataset:{sound:'stream'}});
  assert.deepEqual([...f.planting.model().unlockedSounds],['stream']);
  assert.equal(f.planting.model().coins,12);
});

test('strict leave belongs to the device and the time of the running segment; late delivery preserves later commands',()=>{
  const replies=[],storage=new Map([['bamboo-focus-device','home']]);
  const {B,page,advance,pref,events}=studio(storage,{postMessage:m=>replies.push(m)}),f=B.focus;
  assert.deepEqual(replies,['ready']);pref('strict',true);f.append('start');
  const first=f.current(),leftAt=page.Date.now()+60000;
  assert.equal(f.strictSince(),first.at);assert.equal(f.widgetSnapshot().strictSince,first.at);
  advance(26*60000);const secondStart=page.Date.now();
  f.append('start');const second=f.current();
  const leave=at=>events.get('zov-focus-leave')({detail:{at}});
  leave(leftAt);leave(leftAt);
  assert.equal(f.current().timer.id,second.timer.id);
  assert.equal(f.planting.model().trees.length,1);assert.equal(f.planting.model().trees[0].withered,true);
  assert.equal(f.planting.model().coins,0);assert.equal(f.sessions().length,0);
  advance(2000);leave(secondStart+1000);assert.equal(f.current().timer,null);
  assert.equal(f.strictSince(),0);assert.equal(f.widgetSnapshot().strictSince,0);
  assert.equal(f.planting.model().trees.length,2);assert.ok(replies.includes('ack:'+leftAt));
  const other=studio(new Map([['bamboo-focus-device','other']]),{postMessage(){}});
  other.receive('focusop_'+first.id,first);other.advance(60000);
  assert.equal(other.B.focus.strictSince(),0);
  other.events.get('zov-focus-leave')({detail:{at:leftAt}});
  assert.equal(other.B.focus.current().timer.id,first.timer.id);
  f.append('start');advance(5000);f.append('toggle');assert.equal(f.strictSince(),0);
  advance(1000);f.append('toggle');assert.equal(f.strictSince(),page.Date.now());
  f.append('break');assert.equal(f.strictSince(),0);
});

test('mixed planting alternates real varieties and a coin-funded sapling cannot mint coins or focus minutes',async()=>{
  const {B,advance,pref,page}=studio(),focus=B.focus;
  assert.equal(focus.planting.species.length,12);
  for(let i=0;i<5;i++){focus.append('start');advance(25*60000);}
  const initial=focus.planting.model();
  assert.equal(initial.mixed,true);assert.equal(initial.coins,25);
  assert.deepEqual(Array.from(initial.trees,t=>t.species),['spruce','aspen','alder','spruce','aspen']);
  const before=focus.planting.summary().minutes;
  await Promise.all([1,2].map(()=>B.acts.focusBuySeedling({dataset:{species:'alder'}})));
  const purchased=focus.planting.model().trees.filter(t=>t.purchased);
  assert.equal(purchased.length,1);assert.equal(focus.planting.model().coins,0);
  assert.equal(focus.planting.model().pending.length,5);assert.equal(focus.planting.summary().minutes,before);
  assert.equal(focus.sessions().length,5);
  const at=page.Date.now();
  B.put('focusbuy_offline',{id:'other',item:'spruce',kind:'seedling',at});
  pref('work',120);focus.append('start');advance(120*60000);
  assert.equal(focus.planting.model().coins,24);assert.equal(focus.planting.model().trees.filter(t=>t.purchased).length,1);
});

test('two devices converge on the rewarded session, mixed selection and seedling when receipts arrive out of order',async()=>{
  const first=studio(),second=studio(),minutes=120*60000;
  first.pref('work',120);first.B.focus.append('start');
  first.advance(minutes);first.B.focus.append('start');first.advance(minutes);
  const trees=first.B.focus.planting.model().trees;
  first.B.closeSheet=()=>{};first.B.acts.focusDepth({dataset:{id:trees[0].id,depth:'5'}});
  await first.B.acts.focusBuySeedling({dataset:{species:'aspen'}});
  second.advance(2*minutes);
  const copy=k=>{second.receive(k,first.B.get(k));};
  const buy=first.B.list('focusbuy_')[0];
  copy('focusbuy_'+buy.id);copy('focusdepth_'+trees[0].id);
  for(const op of first.B.list('focusop_').reverse())copy('focusop_'+op.id);
  const snapshot=f=>JSON.stringify([f.planting.model().trees,f.planting.model().coins,f.planting.model().selected]);
  assert.equal(snapshot(second.B.focus),snapshot(first.B.focus));
  assert.equal(second.B.focus.planting.model().coins,23);
});
