const test = require('node:test');
const assert = require('node:assert/strict');
const {rules,replay} = require('../js/grove-ledger.js');

const minute=60000, minuteOf=n=>Math.round(n*minute);
const origin=Date.UTC(2026,11,6);
const at=n=>origin+minuteOf(n);
const plant=(id,price=5)=>({id,forestId:'spruce-1',variant:'abies',x:1,z:2,price,rulesVersion:1});
const work=(id,target,start,finish,title=id)=>({
  id,target,startedAt:at(start),endedAt:at(finish),active:[[at(start),at(finish)]],pauses:[],title,card:'card-'+id
});
const seedFunds=(coins,when=-1)=>({id:'existing',at:at(when),coins});
const view=(opts,when)=>replay({...opts,now:at(when)});
const approx=(actual,expected)=>assert.ok(Math.abs(actual-expected)<1e-8,`${actual} should equal ${expected}`);

test('only a confirmed start reserves the site; saved price and position survive a later catalogue change',()=>{
  const seed=plant('one'), balance=[seedFunds(7)];
  assert.equal(view({walletEvents:balance},0).coins,7);
  assert.deepEqual(view({walletEvents:balance,sessions:[{...work('a',seed,1,5)}]},0).trees,[]);
  const first=work('a',seed,0,0);
  let m=view({walletEvents:balance,sessions:[first,first]},0);
  assert.equal(m.coins,2);assert.equal(m.trees.length,1);
  assert.equal(m.trees[0].sproutedAt,at(0));assert.equal(m.trees[0].plantedAt,at(0));
  assert.equal(m.trees[0].sproutedBy,'a');assert.equal(m.trees[0].progress,rules.sproutProgress);
  const again=work('b',{...seed,price:12,x:23,variant:'pungens'},2,2);
  m=view({walletEvents:balance,sessions:[again,first]},2);
  assert.equal(m.coins,2);assert.equal(m.invested,5);assert.equal(m.trees[0].x,1);
  assert.equal(m.trees[0].variant,'abies');assert.deepEqual(m.trees[0].history.map(h=>h.deposit),[5,0]);
});

test('zero balance, two cards, the precise threshold during work, surplus, then a third session on the same tree',()=>{
  const target=plant('one');
  const first=work('a',target,0,10,'Дело А');
  const second={...work('b',target,20,40,'Дело Б'),endedAt:null,until:at(40),active:[[at(20),null]]};
  const sessions=[first,second], before=replay({sessions,now:at(35)-1});
  const pending=before.trees[0];assert.equal(pending.pending,true);
  approx(pending.paid,5-1/rules.msPerCoin);assert.equal(before.coins,0);
  approx(pending.forecast.minutesToSprout,1/minute);
  const crossed=view({sessions},35);assert.equal(crossed.trees[0].sproutedAt,at(35));assert.equal(crossed.trees[0].sproutedBy,'b');
  let m=view({sessions},41);let t=m.trees[0];assert.equal(m.coins,1);assert.equal(t.growth,5);
  assert.equal(t.activeMinutes,30);assert.equal(t.history[1].endedAt,at(40));
  assert.deepEqual(t.history.map(h=>[h.title,h.earned,h.invested,h.freeEarned]),[['Дело А',2,2,0],['Дело Б',4,3,1]]);
  m=view({sessions:[...sessions,work('c',target,60,70)]},70);t=m.trees[0];
  assert.equal(t.id,'one');assert.equal(t.history.length,3);assert.equal(t.debt,0);assert.equal(t.paid,5);
  assert.equal(m.coins,3);assert.equal(t.growth,15);assert.ok(t.progress<1);
  assert.equal(m.walletHistory.reduce((sum,h)=>sum+h.coins,0),3);
});

test('a later start pays only the outstanding debt; income arriving after a start never funds that start retroactively',()=>{
  const a=work('a',plant('spruce'),0,10), b=work('b',plant('spruce'),20,20);
  let m=view({sessions:[a],walletEvents:[seedFunds(5,15)]},16);
  assert.equal(m.trees[0].paid,2);assert.equal(m.coins,5);assert.equal(m.trees[0].pending,true);
  m=view({sessions:[a,b],walletEvents:[seedFunds(5,15)]},20);
  assert.equal(m.coins,2);assert.equal(m.trees[0].paid,5);assert.equal(m.trees[0].history[1].deposit,3);
  assert.equal(m.trees[0].sproutedAt,at(20));assert.equal(m.trees[0].sproutedBy,'b');
});

test('ordinary and rare zero-balance planting retain fractional active time across short interrupted sessions',()=>{
  for(const price of [1,5,12]){
    const target=plant('tree',price), length=price*5;
    const splits=[work('a',target,0,1),work('b',target,3,4),work('c',target,5,5+length-2)];
    const fraction=view({sessions:splits},1).trees[0];assert.equal(fraction.paid,.2);assert.equal(fraction.pending,true);
    const m=view({sessions:splits},5+length-2);
    const whole=view({sessions:[work('only',target,0,length)]},length);
    assert.equal(m.trees[0].paid,price);assert.equal(m.trees[0].pending,false);assert.equal(m.coins,whole.coins);
    assert.equal(m.trees[0].activeMinutes,whole.trees[0].activeMinutes);
  }
});

test('paused work retains its early payment; background, wake and elapsed deadline cannot credit breaks or overtime',()=>{
  const target=plant('one',12);
  const paused={id:'s',target,startedAt:at(0),endedAt:null,active:[[at(0),at(7)]],pauses:[[at(7),null]]};
  const a=view({sessions:[paused]},9),later=view({sessions:[paused]},26);
  assert.equal(a.trees[0].paid,1.4);assert.equal(later.trees[0].paid,1.4);
  assert.equal(later.trees[0].history[0].pauseMinutes,19);
  const resumed={...paused,until:at(39),active:[...paused.active,[at(26),null]],pauses:[[at(7),at(26)]]};
  const after=view({sessions:[resumed]},150), row=after.trees[0].history[0];
  assert.equal(after.trees[0].paid,4);assert.equal(row.activeMinutes,20);assert.equal(row.endedAt,at(39));
  assert.equal(row.wallMinutes,39);assert.equal(row.live,false);
  assert.deepEqual(view({sessions:[resumed,resumed]},155),after);
});

test('rating after a second session uses the original interval, caps distractions to active time, and leaves price intact',()=>{
  const target=plant('one'), base=[seedFunds(5)];
  // The supplied active interval intentionally overlaps the explicit pause.
  const first={...work('first',target,0,30),pauses:[[at(10),at(15)]]};
  const second=work('next',target,35,44);
  const rev={id:'r1',sessionId:'first',at:at(1441),depth:4,
    distractions:[[at(9),at(16)],[at(15),at(17)],[at(4),at(4)],[at(42),at(44)]]};
  const before=view({walletEvents:base,sessions:[first,second]},1440);
  const after=view({walletEvents:base,sessions:[first,second],reviews:[rev,rev]},1441);
  const [row,next]=after.trees[0].history;
  assert.equal(row.activeMinutes,25);assert.equal(row.pauseMinutes,5);assert.equal(row.wallMinutes,30);
  assert.equal(row.distractionMinutes,3);assert.equal(row.creditedMinutes,22);assert.equal(row.earned,5);
  assert.equal(row.postSproutMinutes,25);assert.equal(row.growth,24.2);assert.equal(row.depth,4);
  assert.equal(next.depth,null);assert.equal(next.growth,9);assert.equal(row.day,before.trees[0].history[0].day);
  assert.equal(after.coins,before.coins);assert.equal(after.invested,5);
  const low={...rev,id:'r2',at:at(1442),depth:1};
  const reordered=view({walletEvents:base,sessions:[first,second],reviews:[low,rev]},1443);
  approx(reordered.trees[0].history[0].growth,13.2);assert.equal(reordered.coins,after.coins);
  assert.equal(before.trees[0].history[0].depth,null);assert.equal(before.trees[0].history[0].growth,25);
});

test('two offline starts with five coins retain both activities and deterministically fund just one of two sites',()=>{
  const walletEvents=[seedFunds(5)], a=work('a',plant('a'),0,5), b=work('b',{...plant('b'),x:8},0,5);
  const first=view({walletEvents,sessions:[b,a]},0);
  assert.equal(first.coins,0);assert.deepEqual(first.trees.map(t=>[t.id,t.paid,t.pending]),[['a',5,false],['b',0,true]]);
  assert.equal(first.walletHistory.find(r=>r.id==='b').deferred,true);
  const m=view({walletEvents,sessions:[a,b]},5);
  assert.equal(m.coins,1);assert.equal(m.trees[1].paid,1);
  assert.deepEqual(m.trees.map(t=>t.history[0].activeMinutes),[5,5]);
  assert.deepEqual(m,view({walletEvents:[...walletEvents,...walletEvents],sessions:[b,a,b,a]},5));
  const detached=view({walletEvents,sessions:[b]},0);assert.equal(detached.trees[0].paid,5);
  assert.deepEqual(m,view({walletEvents,sessions:[b,a]},5));
});

test('overlapping work on the same planting crosses a single price, simultaneous quality and purchase replay reconcile',()=>{
  const target=plant('shared',1),sessions=[work('b',target,0,5),work('a',target,0,5)];
  const incoming={id:'old',at:at(-10),coins:2};
  const spend={id:'s',at:at(-9),coins:-2,item:'stream',purchase:true};
  const again={...spend,id:'s2',at:at(5)};
  const m=view({sessions,walletEvents:[again,spend,incoming,spend]},5);
  assert.equal(m.trees.length,1);assert.equal(m.trees[0].sproutedAt,at(2.5));assert.equal(m.coins,1);
  assert.equal(m.trees[0].growth,5);assert.equal(m.trees[0].paid,1);
  assert.deepEqual(m.trees[0].history.map(h=>h.invested),[.5,.5]);assert.deepEqual(m.unlockedItems,['stream']);
  assert.equal(m.walletHistory.find(r=>r.id==='s2').accepted,false);
  assert.deepEqual(m,view({sessions:sessions.slice().reverse(),walletEvents:[incoming,spend,again]},5));
});

test('inherited tree keeps its stable ID, paid state, growth and original date; old timers alone do not mint money',()=>{
  const old={id:'first-spruce',forestId:'spruce-1',variant:'abies',x:-4,z:2,
    plantedAt:at(-1500),sproutedAt:at(-1490),baseGrowth:80};
  const oldTimer={id:'old',startedAt:at(-1400),endedAt:at(-1390),active:[[at(-1400),at(-1390)]]};
  const borrowed=work('today',{...plant('first-spruce',0)},0,5);
  const m=view({sessions:[oldTimer,borrowed],inherited:[old],walletEvents:[seedFunds(7)]},31);
  const t=m.trees[0];assert.equal(m.trees.length,1);assert.equal(t.growth,85);assert.equal(m.coins,8);
  assert.equal(t.plantedAt,old.plantedAt);assert.equal(t.sproutedAt,old.sproutedAt);
  assert.equal(t.x,-4);assert.equal(t.history.length,1);assert.equal(t.history[0].deposit,0);
});

test('calendar day boundaries use the caller’s accounting clock; planting, sprouting, session and later review keep distinct dates',()=>{
  const start=Date.UTC(2026,11,6,0,55), shiftedDay=ts=>new Date(ts-3600000).toISOString().slice(0,10);
  const s={id:'s',target:plant('one',1),startedAt:start,endedAt:start+10*minute,active:[[start,null]]};
  const r={id:'r',sessionId:'s',at:start+2*86400000,depth:3};
  const m=replay({now:r.at,sessions:[s],reviews:[r],dayOf:shiftedDay});
  assert.equal(shiftedDay(m.trees[0].plantedAt),'2026-12-05');
  assert.equal(shiftedDay(m.trees[0].sproutedAt),'2026-12-06');
  assert.equal(m.trees[0].history[0].day,'2026-12-05');assert.equal(m.trees[0].history[0].endDay,'2026-12-06');
});

test('forecast uses only confirmed remaining work, and an incomplete timer cannot outgrow its original duration',()=>{
  const t=plant('a',1), running={id:'s',startedAt:at(0),target:t,active:[[at(0),null]],totalMs:10*minute};
  const live=view({sessions:[running]},3).trees[0];assert.equal(live.forecast.sproutAt,at(5));
  const shorter=view({sessions:[{...running,totalMs:4*minute}]},3).trees[0];
  assert.equal(shorter.forecast.sproutAt,null);assert.equal(shorter.forecast.minutesToSprout,2);
  const late=view({sessions:[running]},90);
  assert.equal(late.trees[0].activeMinutes,10);assert.equal(late.trees[0].history[0].wallMinutes,10);
  assert.equal(late.trees[0].history[0].endedAt,at(10));assert.equal(late.coins,1);
  const malformed=view({sessions:[{...running,totalMs:null}]},90);
  assert.equal(malformed.trees[0].activeMinutes,0);assert.equal(malformed.coins,0);
});

test('switching to a different planting on the next day leaves each deposit and task history at its original site',()=>{
  const day=1440, first=plant('first',5), second={...plant('second',1),variant:'pungens',x:8};
  const sessions=[work('a',first,0,10,'А'),work('b',first,day,day+6,'Б'),
    work('c',second,2*day,2*day+10,'В')];
  const split=view({sessions},2*day+10);
  const [pending,sprouted]=split.trees;
  assert.equal(pending.paid,3.2);assert.equal(pending.pending,true);assert.equal(pending.debt,1.8);
  assert.equal(sprouted.paid,1);assert.equal(sprouted.sproutedAt,at(2*day+5));assert.equal(split.coins,1);
  assert.deepEqual(pending.history.map(row=>[row.title,row.activeMinutes]),[['А',10],['Б',6]]);
  assert.deepEqual(sprouted.history.map(row=>row.title),['В']);
  const resumed=view({sessions:[...sessions,work('d',first,3*day,3*day+5,'Г')]},3*day+5);
  const last=resumed.trees[0].history.at(-1);
  assert.equal(last.deposit,1);assert.equal(last.invested,.8);assert.equal(last.freeEarned,.2);
  assert.equal(resumed.trees[0].sproutedAt,at(3*day+4));
  assert.equal(resumed.trees[0].growth,1);assert.equal(resumed.trees[1].growth,5);
  assert.equal(resumed.coins,.2);assert.equal(resumed.invested,6);
});
