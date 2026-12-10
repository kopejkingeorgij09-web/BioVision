const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');

const day='2026-12-10', timestamp=new Date(day+'T13:00:00').getTime();
const slot={start:day+'T10:00',end:day+'T10:30',plannerOrigin:'import'};
const header='РТУ МИРЭА · ХББО-04-26\n3-я пара · чётная неделя';
function load(docs={}){
  const storage=new Map([['bamboo-docs',JSON.stringify(docs)]]);
  const page={
    Date:class extends Date {static now(){return timestamp;}},
    localStorage:{getItem:key=>storage.get(key),setItem:(key,val)=>storage.set(key,val)},
    document:{addEventListener(){}},addEventListener(){},setTimeout(){},clearTimeout(){},
    requestAnimationFrame:()=>1,TextEncoder,navigator:{onLine:true}
  };
  page.window=page;
  vm.createContext(page);
  for(const file of ['core','calendar-data','retired-mirea'])
    vm.runInContext(fs.readFileSync('bamboo/js/'+file+'.js','utf8'),page);
  return {B:page.B,page,storage};
}
function ids(B){return Array.from(B.calData.events(),event=>event.id).sort();}

test('removes only confirmed MIREA imports and exact dependencies on startup',()=>{
  const {B}=load({
    e_import:{...slot,id:'import',icsUid:'confirmed-uid',notes:header,attachments:['only','shared']},
    e_child:{...slot,id:'child',seriesId:'import',boardCardId:'event:import:'+day},
    e_later:{...slot,id:'later',boardSeriesId:'import'},
    e_mirea_old:{...slot,id:'mirea_old',notes:'Old imported namespace'},
    e_generic:{...slot,id:'generic',icsUid:'person.ics',title:'Личное дело МИРЭА',notes:'РТУ МИРЭА · ХББО-04-26',attachments:['shared']},
    t_self:{id:'self',title:'Учёба в МИРЭА',proj:'personal',due:day},
    ef_only:{id:'only'},ef_shared:{id:'shared'},ef_other:{id:'other'},
    ['ec_cal_import_'+day]:{id:'cal_import_'+day,date:day},
    ['ec_cal_generic_'+day]:{id:'cal_generic_'+day,calendarId:'generic',date:day},
    ['boardlane_event:import:'+day]:{lane:'active'},
    boardlog_import:{card:'event:import:'+day},
    boardlog_personal:{card:'task:self'},
    dailyNote:{title:'Private'},
    ['d_'+day]:{top:['self'],focus:'event:import',focusOccurrence:'event:import:'+day,focusExtras:['task:self','event:child:single']},
  });
  assert.deepEqual(ids(B),['generic']);
  assert.deepEqual(Array.from(B.retiredMirea.eventIds()).sort(),['child','import','later','mirea_old']);
  assert.equal(B.retiredMirea.purge(),false);
  assert.equal(B.get('ef_only'),undefined);
  assert.ok(B.get('ef_shared'));
  assert.ok(B.get('ef_other'));
  assert.equal(B.get('ec_cal_import_'+day),undefined);
  assert.ok(B.get('ec_cal_generic_'+day));
  assert.equal(B.get('boardlane_event:import:'+day),undefined);
  assert.equal(B.get('boardlog_import'),undefined);
  assert.ok(B.get('boardlog_personal'));
  assert.equal(B.task('self').proj,'personal');
  assert.equal(B.day(day).focus,'');
  assert.deepEqual(Array.from(B.day(day).focusExtras),['task:self']);
  assert.deepEqual(Array.from(B.day(day).top),['self']);
});

test('older backups and ICS do not reintroduce a retired event; other ICS imports stay usable',()=>{
  const {B}=load({e_original:{...slot,id:'original',icsUid:'target.ics',notes:header}});
  B.importAll({app:'bamboo',docs:{
    e_original:{...slot,id:'original',notes:'Edited legacy description'},
    e_related:{...slot,id:'related',seriesId:'original',notes:'Detached occurrence'},
    e_personal:{...slot,id:'personal',icsUid:'other.ics'},
  }});
  assert.deepEqual(ids(B),['personal']);
  const ics=['BEGIN:VCALENDAR',
    ...['target.ics','normal.ics'].flatMap(uid=>['BEGIN:VEVENT','UID:'+uid,'DTSTART:20261210T100000','DTEND:20261210T110000','SUMMARY:Событие','END:VEVENT']),
    'END:VCALENDAR',''].join('\r\n');
  assert.deepEqual(Array.from(B.calData.importICS(ics).items,row=>row.icsUid),['normal.ics']);
});

test('cloud snapshot handles receipts and descendants together without touching ordinary events',async()=>{
  const {B,page}=load();
  let deliver;
  const removed=[];
  page.BVAUTH={ready:Promise.resolve({role:'admin'})};
  page.claude={use:async()=>({
    collection:name=>({onSnapshot(fn){if(name==='bamboo')deliver=fn;},list:async()=>[]}),
    doc:key=>({set:async()=>{},delete:async()=>removed.push(key)})
  })};
  await B.connect();
  const data={
    cfg:{start:day},retiredMirea_original:{id:'original',uid:'target.ics',files:['old']},
    e_late:{...slot,id:'late',seriesId:'original'},ef_old:{id:'old'},
    e_normal:{...slot,id:'normal',icsUid:'normal.ics'}
  };
  deliver({docs:Object.entries(data).map(([id,value])=>({id,data:()=>value}))});
  assert.deepEqual(ids(B),['normal']);
  assert.equal(B.get('ef_old'),undefined);
  assert.ok(removed.includes('bamboo/e_late'));
  assert.ok(removed.includes('bamboo/ef_old'));
  assert.ok(!removed.includes('bamboo/e_normal'));
});

test('removes the exact University subtree and preserves unrelated projects with the same name',()=>{
  const {B}=load({
    p_nested:{id:'nested',name:'Подпроект',parent:'phys'},
    p_phys:{id:'phys',name:'Физика',parent:'uni'},
    p_chem:{id:'chem',name:'Химия',parent:'uni'},
    p_uni:{id:'uni',name:'Вуз'},
    p_other:{id:'other',name:'Вуз'},
    t_direct:{id:'direct',title:'Прямое дело',proj:'uni',calendarEntry:{...slot,id:'planner/direct'}},
    t_child:{id:'child',title:'Вложенное дело',proj:'nested'},
    t_other:{id:'other',title:'Одноимённое личное дело',proj:'other',repNext:'child'},
    t_integration:{id:'integration',src:'phagi',proj:'uni'},
    'e_child-event':{...slot,id:'child-event',proj:'nested',icsUid:'child.ics'},
    'e_other-event':{...slot,id:'other-event',proj:'other',icsUid:'child.ics'},
    f_child:{id:'child-file',task:'child'},
    ['d_'+day]:{top:['child','other'],when:{child:'plan',other:'keep'},focusExtras:['task:child','task:other']},
    mainstreak_removed:{card:'task:child',owner:'task:child',date:day}
  });
  assert.deepEqual(ids(B),['other-event']);
  assert.deepEqual(Array.from(B.retiredMirea.taskIds()).sort(),['child','direct']);
  assert.deepEqual(Array.from(B.retiredMirea.eventIds()).sort(),['child-event','planner/direct']);
  for(const id of ['uni','phys','chem','nested'])assert.equal(B.proj(id),undefined);
  assert.equal(B.proj('other').name,'Вуз');
  assert.equal(B.task('other').repNext,undefined);
  assert.ok(B.get('t_integration'));
  assert.equal(B.get('f_child'),undefined);
  assert.equal(B.get('mainstreak_removed'),undefined);
  assert.deepEqual(Array.from(B.day(day).top),['other']);
  assert.deepEqual(Array.from(B.day(day).focusExtras),['task:other']);
  assert.equal(B.day(day).when.other,'keep');
  assert.equal(B.day(day).when.child,undefined);
  B.importAll({app:'bamboo',docs:{t_late:{id:'late',proj:'nested'}}});
  assert.equal(B.task('late'),undefined);
});

test('a fresh offline profile has no seeded University projects',async()=>{
  const {B}=load();
  await B.connect();
  assert.deepEqual(Array.from(B.projects(),row=>row.id),['inbox','life']);
});
