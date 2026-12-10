const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const widgetSource=fs.readFileSync('bamboo/android/web/widget-data.js','utf8');
function widgets(tasks,events=[]){
 const messages=[];
 const B={today:()=>new Date().toISOString().slice(0,10),tasks:()=>tasks,on:()=>{},ymd:d=>d.toISOString().slice(0,10),add:(s,n)=>new Date(Date.parse(s)+n*86400000).toISOString().slice(0,10),nextRep:(d,r)=>B.add(d,1),calData:{validDate:d=>/^\d{4}-\d\d-\d\d$/.test(d||''),events:()=>events,occurrences:e=>e.occ||[e],dateOf:d=>d.slice(0,10)}};
 vm.runInNewContext(widgetSource,{window:{B,ZovReminder:{postMessage:s=>messages.push(JSON.parse(s))},addEventListener:()=>{}},B,document:{addEventListener:()=>{}},setTimeout,clearTimeout});
 return messages.at(-1).items;
}
const today=new Date().toISOString().slice(0,10);
test('widget includes unfinished tasks and event occurrences; excludes completed and undated tasks',()=>{
 const items=widgets([{id:'a',due:today,time:'12:00',title:'Task'},{id:'b',due:today,done:true},{id:'c',title:'Undated'}],[{id:'e',start:today+'T10:00',end:today+'T11:00',title:'Event'}]);
 assert.deepEqual(items.map(x=>x.kind),['event','task']);assert.equal(items[1].id,'a');
});
test('recurrences are expanded, limited and snapshots remove deleted tasks',()=>{
 const items=widgets([{id:'r',due:today,rep:{},title:'Repeat'}]);assert.equal(items.length,15);
 assert.deepEqual(widgets([]),[]);
 assert.equal(widgets(Array.from({length:500},(_,i)=>({id:String(i),due:today,title:'T'}))).length,300);
});
test('calendar details come from the occurrence, including explicitly provided location and host',()=>{
 const event={id:'review',start:today+'T14:20',end:today+'T15:50',title:'Обсуждение проекта',building:'Главный',room:'215',instructor:'Ирина Н.'};
 const item=widgets([],[event])[0];
 assert.equal(item.location,'Корпус Главный · Ауд. 215');
 assert.equal(item.teacher,'Ирина Н.');assert.equal(item.end,event.end);
 const moved={...event,building:'Северный',room:'61',teacher:'Алексей П.'};
 const updated=widgets([],[{...event,occ:[moved]}])[0];
 assert.equal(updated.location,'Корпус Северный · Ауд. 61');assert.equal(updated.teacher,'Алексей П.');
});
test('unlabelled personal notes stay private and free-form locations remain literal',()=>{
 const event={id:'meeting',start:today+'T09:00',end:today+'T10:30',title:'Встреча',location:'Студия (2-й этаж)',notes:'Личные заметки: секрет'};
 const item=widgets([],[event])[0];
 assert.equal(item.location,'Студия (2-й этаж)');
 assert.equal(item.teacher,'');
 assert.equal(widgets([],[{...event,notes:'Преподаватель: Ирина Н.'}])[0].teacher,'Ирина Н.');
});
test('native reminder payload includes confirmed retired IDs alongside ordinary reminders',()=>{
 const messages=[], today=new Date().toISOString().slice(0,10), start=today+'T09:00';
 const B={ymd:d=>d.toISOString().slice(0,10),add:d=>d,allPlannerTasks:()=>[],
   retiredMirea:{eventIds:()=>['previous-import-id'],taskIds:()=>['previous-task-id']},
   calData:{DAY:1440,MIN:60000,events:()=>[{id:'normal-event',title:'Встреча',start,alerts:[0]}],
     dateOf:value=>value.slice(0,10),sharesPlannerReminder:()=>false},
   on(){},acts:{}};
 const reminderSource=fs.readFileSync('bamboo/android/web/android-reminders.js','utf8');
 vm.runInNewContext(reminderSource,{window:{B,ZovReminder:{postMessage:value=>messages.push(JSON.parse(value))}},
    B,document:{addEventListener(){}},setTimeout,clearTimeout});
 const {retiredEventIds,retiredTaskIds,items}=messages.find(message=>message.op==='sync');
 assert.deepEqual(retiredEventIds,['previous-import-id']);
 assert.deepEqual(retiredTaskIds,['previous-task-id']);
 assert.deepEqual(items.map(item=>item.id),['normal-event']);
});
test('one-off lesson retains homework on move; weekly occurrences stay separate',()=>{
 const html=fs.readFileSync('phagi/index.html','utf8');
 const source=html.match(/^const (?:publishedTask|occurrenceKey|lessonTasks)=[^;]+;/gm).join('\n');
 const tasks=[{id:'own',kind:'task',lesson:{eventId:'shad-w5',date:'2026-11-17'}},{id:'other',kind:'task',lesson:{eventId:'other',date:'2026-11-17'}}];
 const {match, key}=vm.runInNewContext(source+'\n({match:lessonTasks,key:occurrenceKey})',{myTasks:()=>tasks});
 const moved={id:'shad-w5',repeat:'none',date:'2026-11-22',occurrenceDate:'2026-11-17'};
 const occurrence=key(moved,moved.date);
 assert.equal(occurrence,'2026-11-17');
 assert.equal(match(moved,occurrence)[0].id,'own');
 assert.equal(match({id:'shad-w5',repeat:'weekly'},'2026-11-22').length,0);
 assert.equal(match({id:'shad-w5',repeat:'weekly'},'2026-11-17').length,1);
});

test('a pending habit action sets the recorded day once and acknowledges only durable changes',()=>{
 const messages=[],edits=[],days={}, habits=[
   {id:'walk',name:'Прогулка',created:'2020-01-01'},
   {id:'book',name:'Молбио',auto:'molbio'},
   {id:'old',name:'Архив',arch:true}
 ];
 let saved=false;
 const B={today:()=>today,get:key=>habits.find(h=>'h_'+h.id===key),
   habitVal:(h,d)=>days[d]?.h?.[h.id]||0,editDay:(d,fn)=>{edits.push(d);fn(days[d] ||= {});},
   persistLocal:()=>saved, tasks:()=>[],on:()=>{},ymd:d=>d.toISOString().slice(0,10),
   add:(s,n)=>new Date(Date.parse(s)+n*86400000).toISOString().slice(0,10),calData:{events:()=>[],validDate:d=>/^\d{4}-\d\d-\d\d$/.test(d)}};
 vm.runInNewContext(widgetSource,{window:{B,ZovReminder:{postMessage:s=>messages.push(JSON.parse(s))},addEventListener(){}},B,document:{addEventListener(){}},setTimeout,clearTimeout});
 const yesterday=B.add(today,-1), mark={id:'walk',date:yesterday,checked:true,token:'operation'};
 B.applyWidgetHabits([mark]);assert.deepEqual(edits,[yesterday]);assert.deepEqual(messages.at(-1).habitAcks,[]);
 saved=true;B.applyWidgetHabits([mark]);assert.deepEqual(edits,[yesterday]);assert.equal(messages.at(-1).habitAcks[0].token,'operation');
 B.applyWidgetHabits([{...mark,checked:false,token:'undo'},{...mark,id:'book'},{...mark,id:'old'}]);
 assert.deepEqual(edits,[yesterday,yesterday]);assert.deepEqual(Object.keys(days[yesterday].h),[]);
 assert.equal(messages.at(-1).habits,undefined);assert.equal(messages.at(-1).habitAcks.length,3);
});
