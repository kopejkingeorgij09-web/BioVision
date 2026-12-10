const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync('bamboo/js/retired-workouts.js','utf8');
const day = '2026-12-10';
function client(docs){
  const calls = [];
  const B = {
    exportAll:()=>({docs}),
    put(id,row,quiet,journal){
      calls.push({id,row,quiet,journal});
      if (row===null) delete docs[id];
      else docs[id]=structuredClone(row);
    }
  };
  vm.runInNewContext(source,{B});
  return {B,calls,docs};
}

test('removes only workout sources and their exact marks and leaves normal items intact',()=>{
  const retiredCard = 'event:retired:single', orphanCard = 'event:orphan_with_underscore:'+day;
  const normalCard = 'event:orphan_with_underscore-x:single';
  const designated = {id:'retired',sportPlan:true,boardCardId:'event:series:'+day};
  const ordinary = {id:'ordinary',title:'Тренировка',type:'task'};
  const {B,calls,docs}=client({
    'w_generic':{kind:'gym'},
    ['w_cal_orphan_with_underscore_'+day]:{date:day},
    w_identified:{calendarId:'from_mark',date:day},
    w_ordinary:{calendarId:'ordinary',date:day},
    e_retired:designated,
    e_ordinary:ordinary,
    t_named:{id:'named',title:'Тренировка'},
    libnote_named:{id:'named',title:'Тренировка'},
    ['ec_cal_orphan_with_underscore_'+day]:{date:day},
    ['ec_cal_ordinary_'+day]:{calendarId:'ordinary',date:day},
    ['boardlane_'+retiredCard]:{lane:'active'},
    ['boardlane_'+normalCard]:{lane:'active'},
    boardlog_retired:{card:retiredCard},
    boardlog_alias:{card:designated.boardCardId},
    boardlog_orphan:{card:orphanCard},
    boardlog_identified:{card:'event:from_mark:single'},
    boardlog_normal:{card:normalCard},
    boardlog_ordinary:{card:'event:ordinary:single'},
    mainstreak_retired:{card:orphanCard},
    mainstreak_other:{card:'task:named'},
    h_sport:{id:'sport',auto:'sport'},
    h_another:{id:'another',auto:'sport'},
    h_read:{id:'read',auto:'read'},
    habitPins:{ids:['sport','read','another']},
    cfg:{sportGoal:3,start:day,planningEnd:'23:20'},
    ['d_'+day]:{h:{sport:1,another:0.5,read:1},notebook:'Тренировка',focus:'event:retired',focusOccurrence:retiredCard,
      focusExtras:[orphanCard,normalCard],focusHidden:[retiredCard],top:['named']}
  });
  assert.equal(Object.keys(docs).some(id=>id.startsWith('w_')),false);
  assert.deepEqual(docs.e_ordinary,ordinary);
  assert.equal(docs.t_named.title,'Тренировка');
  assert.equal(docs.libnote_named.title,'Тренировка');
  assert.ok(docs['ec_cal_ordinary_'+day]);
  assert.ok(docs['boardlane_'+normalCard]);
  assert.ok(docs.boardlog_normal);
  assert.ok(docs.boardlog_ordinary);
  assert.ok(docs.mainstreak_other);
  assert.equal(docs.e_retired,undefined);
  assert.equal(docs.boardlog_orphan,undefined);
  assert.equal(docs.boardlog_identified,undefined);
  assert.equal(docs.boardlog_alias,undefined);
  assert.equal(docs.mainstreak_retired,undefined);
  assert.equal(docs['ec_cal_orphan_with_underscore_'+day],undefined);
  assert.deepEqual(docs.cfg,{start:day,planningEnd:'23:20'});
  assert.deepEqual(docs.habitPins,{ids:['read']});
  assert.deepEqual(docs['d_'+day],{h:{read:1},notebook:'Тренировка',focus:'',focusOccurrence:'',
    focusExtras:[normalCard],focusHidden:[],top:['named']});
  assert.ok(calls.every(call=>call.quiet && call.journal));

  const count = calls.length;
  assert.equal(B.retiredWorkouts.purge(docs),false);
  assert.equal(calls.length,count);

  docs.w_reimported={calendarId:'legacy',date:day};
  docs.boardlog_reimported={card:'event:legacy:'+day};
  assert.equal(B.retiredWorkouts.purge(docs),true);
  assert.equal(docs.w_reimported,undefined);
  assert.equal(docs.boardlog_reimported,undefined);
  assert.equal(calls.length,count+2);
});

test('keeps a manually tracked habit with the old ID and removes orphaned seeded marks',()=>{
  const manual = client({h_sport:{id:'sport',kind:'daily'},['d_'+day]:{h:{sport:1}}});
  assert.equal(manual.calls.length,0);
  assert.equal(manual.docs['d_'+day].h.sport,1);

  const orphan = client({habitPins:{ids:['sport','other']},['d_'+day]:{h:{sport:1,other:1}}});
  assert.deepEqual(orphan.docs['d_'+day].h,{other:1});
  assert.deepEqual(orphan.docs.habitPins.ids,['other']);
});

test('keeps only the independent calendar check for a surviving ordinary task',()=>{
  const retiredId = 'w_cal_retired_'+day, ordinaryId = 'w_cal_ordinary_'+day;
  const {docs}=client({
    e_retired:{id:'retired',type:'task',sportPlan:true},
    e_ordinary:{id:'ordinary',type:'task',title:'Зал'},
    [retiredId]:{id:retiredId.slice(2),calendarId:'retired',date:day,note:'Запись о тренировке'},
    [ordinaryId]:{id:ordinaryId.slice(2),calendarId:'ordinary',date:day,at:1,note:'Запись о тренировке',type:'gym'}
  });
  assert.equal(docs[ordinaryId],undefined);
  assert.equal(docs[retiredId],undefined);
  assert.equal(docs['ec_'+retiredId.slice(2)],undefined);
  assert.deepEqual(docs['ec_'+ordinaryId.slice(2)],{id:ordinaryId.slice(2),calendarId:'ordinary',date:day,at:1});
});

test('local startup, backup import and full cloud snapshots retire documents without new undo entries',async ()=>{
  const cfg = {start:day,readGoal:30};
  const location = {search:'',hash:'#/today'};
  let restore;
  const sent = [], timers = [];
  const local = new Map([['bamboo-docs',JSON.stringify({cfg,w_local:{kind:'gym'}})]]);
  const page = {
    location, URLSearchParams, Date, TextEncoder,
    document:{addEventListener(){}},
    navigator:{onLine:true},
    localStorage:{getItem:key=>local.get(key),setItem:(key,val)=>local.set(key,val)},
    addEventListener(){}, setTimeout(fn){timers.push(fn);return timers.length;},
    clearTimeout(){}, requestAnimationFrame(){return 1;},
    BVAUTH:{ready:Promise.resolve({role:'admin'})},
    claude:{use:async()=>({
      collection:name=>({onSnapshot(fn){if(name==='bamboo')restore=fn;},get:async()=>({docs:[]})}),
      doc:path=>({set:async()=>{},delete:async()=>{sent.push(path);}})
    })}
  };
  page.window=page;
  vm.createContext(page);
  vm.runInContext(fs.readFileSync('bamboo/js/core.js','utf8'),page);
  vm.runInContext(source,page);
  const B=page.B;
  assert.equal(B.get('w_local'),undefined);
  assert.equal(B.undo(),false);
  B.importAll({app:'bamboo',docs:{w_import:{date:day},t_normal:{id:'normal',title:'Тренировка'}}});
  assert.equal(B.get('w_import'),undefined);
  assert.equal(B.get('t_normal').title,'Тренировка');
  assert.equal(B.undo(),false);
  B.persistLocal();
  assert.equal(JSON.parse(local.get('bamboo-docs')).w_local,undefined);
  assert.equal(JSON.parse(local.get('bamboo-docs')).w_import,undefined);
  assert.ok(JSON.parse(local.get('bamboo-dirty')).w_local);
  assert.ok(JSON.parse(local.get('bamboo-dirty')).w_import);

  await B.connect();
  const cloud=(entries)=>restore({docs:Object.entries(entries).map(([id,row])=>({id,data:()=>row}))});
  const marker={at:Date.now()};
  cloud({cfg,civilDay_initial:marker,w_remote:{calendarId:'orphan',date:day},boardlog_remote:{card:'event:orphan:single'}});
  assert.equal(B.get('w_remote'),undefined);
  assert.equal(B.get('boardlog_remote'),undefined);
  assert.equal(B.undo(),false);
  assert.deepEqual(sent.sort(),['bamboo/boardlog_remote','bamboo/w_import','bamboo/w_local','bamboo/w_remote']);
  await Promise.resolve();
  cloud({cfg,civilDay_initial:marker});
  assert.equal(sent.length,4);
});
