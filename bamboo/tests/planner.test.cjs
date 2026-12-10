const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function planner(width = 390, saved = {}, beforeLoad = () => {}) {
  const noop = () => {};
  const data = new Map(Object.entries(saved));
  class Evening extends Date {
    constructor(...args) { super(...(args.length ? args : [2026, 10, 18, 21])); }
    static now() { return +new Evening(); }
  }
  const page = {
    Date: Evening, innerWidth: width, location: {hash: '#/study/alberts'},
    document: {addEventListener: noop}, localStorage: {getItem: k => data.get(k), setItem: (k,v) => data.set(k,v)},
    matchMedia: () => ({matches: width >= 960, addEventListener: noop}), addEventListener: noop,
    setTimeout: noop, clearTimeout: noop, setInterval: noop, requestAnimationFrame: () => 1
  };
  page.window = page;
  beforeLoad(page);
  vm.createContext(page);
  function load(name) { vm.runInContext(fs.readFileSync('bamboo/js/' + name + '.js','utf8'),page); }
  load('core');
  const B = page.B;
  Object.assign(B,{acts:{},inputs:{},views:{},icon:()=>'',bar:()=>'',PRI:[],render:noop});
  load('today'); load('tasks');
  return {B,page};
}

function noteSheet({B, page}) {
  const noop = () => {};
  const date = {value:''};
  const history = {value:'', parentElement:{}, replaceChildren(...options){ this.options = options; }};
  const elements = {
    '#sheet':{addEventListener:noop, removeEventListener:noop},
    '.day-notes-editor':{isConnected:true}, '.day-notes-content':{},
    '#day-notes-date':date, '#test-note-history':history,
    '#day-notes-status':{}, '#day-notes-reload':{}, h2:{focus:noop}
  };
  page.Option = class { constructor(text, value){ Object.assign(this, {text, value}); } };
  page.TextEncoder = TextEncoder;
  vm.runInContext(fs.readFileSync('bamboo/js/calendar-data.js', 'utf8'), page);
  let markup, loaded, change;
  B.$ = selector => selector === '#test-note-history' && !markup.includes('test-note-history') ? null : elements[selector];
  B.sheet = html => { markup = html; };
  B.noteEditor = {mount(container, write){
    assert.equal(container, elements['.day-notes-content']);
    change = write;
    return {set:note => { loaded = note; }, destroy:noop};
  }};
  return {
    date, history,
    open(day, action = 'dayNotes') { B.acts[action]({dataset:{d:day, act:action}}); },
    select(day, field = date) {
      field.value = day;
      B.inputs.dayNotesDate(field, {type:'change'});
    },
    edit(text, html) { change({text, html}); },
    get markup(){ return markup; },
    get note(){ return loaded; }
  };
}

test('evening home omits journal actions and preserves existing entries', () => {
  const {B} = planner();
  B.editDay(B.today(), d => { d.notebook = 'Сегодня'; });
  assert.doesNotMatch(B.views.today.render(), /#\/journal|Разбор дня написан|Вечерний разбор/);
  assert.equal(B.day(B.today()).notebook, 'Сегодня');
});

test('daily notes use the selected date, survive backup and preserve existing day records', () => {
  const {B, page} = planner();
  const sheet = noteSheet({B, page});
  const today = B.today(), yesterday = B.add(today, -1);
  B.editDay(yesterday, day => { day.read = [{min:30}]; });
  sheet.open(today);
  const plainText = 'Первая строка\n</textarea>';
  sheet.edit(plainText);
  assert.ok(B.reviewDone(today));
  sheet.open(today);
  assert.equal(sheet.note.text, plainText);
  assert.ok(!sheet.markup.includes('Первая строка'));
  assert.match(B.views.today.render(), /data-act="dayNotes"[^>]*data-filled/);

  sheet.select(yesterday);
  assert.equal(sheet.note.text, '');
  assert.equal(sheet.date.value, yesterday);
  sheet.edit('Написано позже');
  assert.equal(B.reviewDone(yesterday), false);
  assert.ok(B.persistLocal());
  const local = JSON.parse(page.localStorage.getItem('bamboo-docs'));
  assert.ok(Object.values(local).some(n => n.date === yesterday && n.text === 'Написано позже'));
  assert.equal(local['d_' + yesterday].notebook, undefined);
  sheet.select('');
  assert.equal(sheet.date.value, yesterday);
  const restored = planner().B;
  restored.importAll(JSON.parse(JSON.stringify(B.exportAll())));
  assert.equal(restored.dailyNote(yesterday).text, 'Написано позже');
  assert.equal(restored.dailyNote(today).text, plainText);
  sheet.edit('');
  assert.equal(B.dailyNote(yesterday).text, '');
  assert.equal(B.day(yesterday).read[0].min, 30);

  const older = B.add(yesterday, -1);
  B.editDay(older, day => { day.notebook = 'Старая запись без времени'; });
  sheet.select(older);
  assert.equal(sheet.note.text, 'Старая запись без времени');
  sheet.edit('Старая запись с правкой');
  assert.ok(B.reviewDone(older));
});

test('legacy testing notes remain in backups without appearing in the daily notebook', () => {
  const {B, page} = planner();
  const sheet = noteSheet({B, page});
  const day = B.today(), html = '<h3>Проверил сайт</h3>';
  B.writeTestNote(day, {base:B.testNote(day)}, {text:'Проверил сайт',html});
  B.editDay(day, entry => { entry.notebook = 'Личное'; });
  sheet.open(day);
  assert.match(sheet.markup, /Заметки дня/);
  assert.doesNotMatch(sheet.markup, /Журнал тестирования|test-note-history/);
  assert.equal(sheet.note.text, 'Личное');
  sheet.edit('Новая личная запись');
  assert.equal(B.testNote(day).html, html);
  assert.equal(B.dailyNote(day).text, 'Новая личная запись');
  const copy = JSON.parse(JSON.stringify(B.exportAll()));
  const restored = planner().B;
  restored.importAll(copy);
  assert.equal(restored.testNote(day).html, html);
  assert.doesNotMatch(B.views.today.render(), /data-act="testNotes"/);
});

test('two offline editors retain both versions and concurrent day changes after cloud sync', async () => {
  const documents = new Map([['cfg', {start:'2026-11-18'}]]);
  const clients = [planner(), planner()];
  const pull = [], send = [];
  for (const {B,page} of clients){
    const pending = new Map();
    page.setTimeout = (fn, delay) => { if (delay === 600) pending.set(fn, fn); return fn; };
    page.clearTimeout = id => pending.delete(id);
    page.BVAUTH = {ready:Promise.resolve({role:'admin'})};
    page.claude = {use:async () => ({
      doc: path => ({set:async value => documents.set(path.slice('bamboo/'.length), structuredClone(value))}),
      collection: name => ({onSnapshot: fn => {
        if (name === 'bamboo') pull.push(() => fn({docs:[...documents].map(([id,value]) => ({id,data:() => structuredClone(value)}))}));
      }})
    })};
    await B.connect();
    pull.at(-1)();
    send.push(async () => {
      for (const fn of [...pending.values()]){ pending.delete(fn); await fn(); }
    });
  }
  const [a,b] = clients.map(c => c.B), day = a.today();
  const draftA = {base:a.dailyNote(day)};
  a.writeDailyNote(day,draftA,'Тема занятия');
  await send[0]();
  pull.forEach(fn => fn());
  const draftB = {base:b.dailyNote(day)};
  // A keeps editing after B has read the earlier revision.
  a.writeDailyNote(day,draftA,'С телефона');
  b.writeDailyNote(day,draftB,'С компьютера');
  b.editDay(day, record => { record.h = {walk:1}; });
  await send[1]();
  await send[0]();
  pull.forEach(fn => fn());
  for (const client of [a,b]){
    assert.equal(client.dailyNote(day).versions,2);
    assert.deepEqual(client.dailyNote(day).text.split('\n\n').sort(),['С компьютера','С телефона']);
    assert.equal(client.day(day).h.walk,1);
  }
  a.writeDailyNote(day,{base:a.dailyNote(day)},'Объединённая запись');
  await send[0]();
  pull.forEach(fn => fn());
  assert.equal(b.dailyNote(day).text,'Объединённая запись');
  assert.equal(b.dailyNote(day).versions,1);
  b.writeDailyNote(day,{base:b.dailyNote(day)},'');
  await send[1]();
  pull.forEach(fn => fn());
  assert.equal(a.dailyNote(day).text,'');
  assert.equal(a.day(day).h.walk,1);
});

test('undo only removes an untouched recurrence, rechecking keeps edited instance', () => {
  const {B} = planner();
  const task = B.newTask({title:'Урок',due:B.today(),rep:{f:'week'}});
  B.saveTask(task);
  const complete = () => B.setDone(B.task(task.id),true).repNext;
  const undo = () => B.setDone(B.task(task.id),false);
  const first = complete();
  undo();
  assert.equal(B.task(first),undefined);
  const edited = complete();
  B.saveTask({...B.task(edited), notes:'Матрицы'});
  undo();
  assert.equal(complete(),edited);
  assert.equal(B.task(edited).notes,'Матрицы');
  assert.equal(B.tasks().length,2);
});

test('action undo keeps unrelated edits and refuses to overwrite a later edit of the same record', () => {
  const {B} = planner();
  B.put('event', {start:'09:00', end:'10:00'});
  let undo;
  B.historyStep(() => B.put('event', null), restore => {undo = restore;});
  B.put('task', {title:'Another edit'});
  assert.equal(undo(), true);
  assert.equal(B.get('event').start, '09:00');
  assert.equal(B.get('task').title, 'Another edit');
  assert.equal(B.redo(), true);
  assert.equal(B.get('event'), undefined);

  B.historyStep(() => B.put('event', {start:'10:00', end:'11:00'}), restore => {undo = restore;});
  B.put('event', {start:'11:00', end:'12:00'});
  assert.equal(undo(), false);
  assert.equal(B.get('event').start, '11:00');
});

test('legacy study checkmarks survive backup without awarding old XP', () => {
  const {B}=planner(), day=B.today(), at=+B.parse(day);
  B.importAll({app:'bamboo',docs:{cfg:{start:day}},shadMarks:{1:{s:2,at,o:{h:{date:day}}}}});
  assert.equal(B.legacyShadProgress(1).watched,true);
  assert.equal(B.calc().total,0);
  assert.equal(B.shad,undefined);
  const copy=JSON.parse(JSON.stringify(B.exportAll()));
  const dest=planner().B;
  dest.importAll(copy);
  assert.equal(dest.legacyShadProgress(1).watched,true);
  assert.equal(dest.calc().total,0);
  assert.equal(copy.shadMarks,undefined);
});

test('legacy study checkmarks remain fixed across offline reloads', () => {
  const prior='2026-11-17', at=+new Date(prior+'T12:00:00');
  const docs=JSON.stringify({cfg:{start:prior}});
  const {B,page}=planner(390,{'bamboo-docs':docs,'shad-track-progress':JSON.stringify({1:{s:2,at}})});
  assert.equal(B.legacyShadProgress(1).homework,false);
  const reopened=planner(390,{
    'bamboo-docs':docs,
    'bamboo-legacy-shad-source':page.localStorage.getItem('bamboo-legacy-shad-source'),
    'shad-track-progress':JSON.stringify({1:{s:4,at}})
  });
  assert.equal(reopened.B.legacyShadProgress(1).homework,false);
});

test('parallel tracker snapshots respect earlier viewing evidence and never award XP', () => {
  const {B,page}=planner(), day=B.today(), stamp=+B.parse(day), cutoff=page.Date.now();
  B.importAll({app:'bamboo',docs:{
    cfg:{start:day},
    legacyShad_first:{at:cutoff,entries:{1:{s:3,at:stamp},2:{s:2,at:stamp}},credits:{1:{b:7,at:stamp}}},
    legacyShad_second:{at:cutoff+5000,entries:{1:{s:3,at:stamp},2:{s:0,at:cutoff+1000},3:{s:2,at:stamp}},
      credits:{1:{b:7,at:stamp},3:{b:5,at:cutoff+1000}}}
  }});
  assert.equal(B.calc().total,0);
  assert.equal(B.legacyShadProgress(2).watched,true);
  assert.equal(B.legacyShadProgress(1).homework,true);
});

test('cloud connects only to Bamboo and reads standalone course checkmarks once', async () => {
  const {B,page}=planner(), day=B.today(), stamp=+B.parse(day);
  let snapshot, persist;
  const subscriptions=[], reads=[], writes=[], stampFuture=page.Date.now()+1000;
  page.setTimeout=(fn,ms)=>{if(ms===600)persist=fn;};
  const rows={
    shad:[{id:'w01',data:{s:3,at:stamp}},{id:'w02',data:{s:4,at:stampFuture}}],
    shadx:[{id:'w01',data:{at:stamp,b:7}},{id:'w02',data:{at:stamp,b:10}}],
  };
  page.BVAUTH={ready:Promise.resolve({role:'admin'})};
  page.claude={use:async()=>({
    collection:name=>({
      list:async()=>{reads.push(name);return rows[name];},
      onSnapshot(fn){subscriptions.push(name);if(name==='bamboo')snapshot=fn;}
    }),
    doc:path=>({get:async()=>({exists:false}),set:async value=>writes.push([path,value])})
  })};
  const offline=planner().B.exportAll();
  B.importAll(JSON.parse(JSON.stringify(offline)));
  assert.equal(B.list('legacyShad_').length,0);
  await B.connect();
  const documents={docs:[{id:'cfg',data:()=>({start:day})},{
    id:'t_external',data:()=>({id:'external',src:'phagi',due:day,done:true,doneAt:page.Date.now()})
  }]};
  snapshot(documents);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(B.calc().total,0);
  assert.equal(B.task('external'),undefined);
  assert.equal(B.legacyShadProgress(1).homework,true);
  assert.equal(B.legacyShadProgress(2),undefined);
  assert.deepEqual(subscriptions,['bamboo']);
  assert.deepEqual(reads,['shad']);
  await persist();
  const archive=writes.find(([path])=>path.startsWith('bamboo/legacyShad_'));
  assert.ok(archive);
  assert.ok(writes.every(([path])=>path.startsWith('bamboo/')));
  rows.shad[0].data={s:4,at:stamp};
  snapshot({docs:[...documents.docs,{id:archive[0].slice('bamboo/'.length),data:()=>archive[1]}]});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(B.calc().total,0);
  assert.deepEqual(reads,['shad']);
});

for (const width of [390,1440]) test('Today shows ordinary SHAD-related tasks without a separate study interface at width ' + width, () => {
  const {B,page} = planner(width);
  page.TextEncoder = TextEncoder;
  page.URLSearchParams = URLSearchParams;
  vm.runInContext(fs.readFileSync('bamboo/js/calendar-data.js','utf8'),page);
  vm.runInContext(fs.readFileSync('bamboo/js/calendar.js','utf8'),page);
  const day=B.today();
  B.saveTask(B.newTask({id:'manual',title:'Ручная задача ШАДа',due:day,time:'13:00'}));
  B.put('e_manual-phagi',{id:'manual-phagi',title:'Мои материалы про Фаги',type:'event',start:day,end:B.add(day,1),url:'https://example.test/lesson'});
  const entries = B.calendarView.itemsBetween(day,day);
  assert.deepEqual(Array.from(entries, e=>e.title), ['Мои материалы про Фаги','Ручная задача ШАДа']);
  const html=B.views.today.render();
  assert.match(html,/Ручная задача ШАДа/);
  assert.doesNotMatch(html,/План ШАД|Хвосты ШАД|Вебинары недели|openWeekPool|shadSet|data-id="@phagi"/);
});

test('stored habit pins survive backup and restore, including archived definitions', () => {
  const {B} = planner();
  for (const id of ['a','b','c']) B.put('h_' + id, {id, name:id, order:id.charCodeAt(0), arch:id==='b'});
  B.put('habitPins',{ids:['c','b']});
  const copy = JSON.parse(JSON.stringify(B.exportAll()));
  const restored = planner().B;
  restored.importAll(copy);
  assert.deepEqual(Array.from(restored.habitPins()), ['c']);
  assert.deepEqual(Array.from(restored.get('habitPins').ids), ['c','b']);
  assert.equal(restored.get('h_b').arch, true);
});

test('restoring prior trackers preserves history but leaves old experience reset', () => {
  function archivedProfile() {
    const {B,page} = planner();
    page.AlbertsPlan = require('../js/alberts-model.js');
    vm.runInContext(fs.readFileSync('bamboo/js/alberts.js','utf8'),page);
    return B;
  }
  const original=archivedProfile(), day='2026-11-17', start='2026-11-01';
  original.setCfg({start});
  original.put('h_lang',{id:'lang',name:'Язык',kind:'daily',created:start});
  original.put('h_read',{id:'read',name:'Молбио',kind:'daily',auto:'molbio',created:start,molbioSince:'2026-11-16'});
  original.put('study_alberts',{current:24,records:[{date:day,from:18,to:24}]});
  original.put('study_alberts_reader',{t:99,page:80,pages:{24:day,25:day}});
  original.put('b_saved',{id:'saved',title:'Сохранённая книга',notes:[{k:'q',t:'Цитата'}]});
  original.put('w_saved',{id:'saved',date:day,type:'gym'});
  original.saveDay(day,{h:{lang:1},read:[{book:'saved',min:27}],notebook:'Старая запись',notebookFirst:+original.parse(day)});
  const data=JSON.parse(JSON.stringify(original.exportAll()));
  const restored=archivedProfile();
  restored.importAll(data);
  assert.equal(restored.alberts.pagesOn(day),8);
  assert.equal(restored.readMin(day),27);
  assert.equal(restored.habitVal(restored.get('h_lang'),day),1);
  assert.equal(restored.habitVal(restored.get('h_read'),day),1);
  assert.equal(restored.calc().days[day].xp,0);
  assert.equal(restored.calc().days[day].xp,original.calc().days[day].xp);
  assert.equal(restored.calc().best,1);
  assert.equal(restored.calc().xpAll,original.calc().xpAll);
  assert.equal(restored.calc().total,original.calc().total);
  assert.equal(restored.get('b_saved').notes[0].t,'Цитата');
  assert.equal(restored.views.habits,undefined);
  assert.equal(restored.views.read,undefined);
});

test('a personal calendar task named like a workout keeps occurrence-specific ordinary marks', () => {
  const {B}=linkedPlanner(), C=B.calData, day=B.today(), next=B.add(day,7);
  const event={id:'gym-series',type:'task',title:'Зал · силовая тренировка',start:day+'T14:20',
    end:day+'T16:05',repeat:{freq:'weekly'}};
  B.put('e_'+event.id,event);
  const [first,second]=C.occurrences(event,day,next);
  C.toggle(first);
  assert.equal(C.done(first),true);
  assert.equal(C.done(second),false);
  assert.equal(B.list('w_').length,0);
  assert.equal(B.get('ec_cal_gym-series_'+day).calendarId,event.id);
  const shifted=B.add(day,1), moved={...first,id:'gym-moved',start:shifted+'T18:00',end:shifted+'T19:45',repeat:null,on:shifted};
  C.moveCompletions(event,moved,day,1,true);
  assert.equal(C.done(first),false);
  assert.equal(C.done(moved),true);
  C.toggle(moved);
  assert.equal(C.done(moved),false);
});

test('retired workout plans are hidden and old automatic workout earns no XP', () => {
  const {B}=linkedPlanner(), day=B.today(), next=B.add(day,1);
  const plan={id:'retired-gym',sportPlan:true,activity:'gym',type:'task',title:'План тренировки',start:day,end:next};
  B.put('e_'+plan.id,plan);
  B.put('w_cal_retired-gym_'+day,{id:'cal_retired-gym_'+day,calendarId:plan.id,date:day,type:'gym',at:+B.parse(day)});
  B.put('h_sport',{id:'sport',auto:'sport',kind:'weekly',target:3,created:day});
  assert.equal(B.calc().days[day].xp,0);
  assert.equal(B.calData.events().length,0);
  assert.equal(B.calData.allEvents()[0].id,plan.id);
  assert.equal(B.boardData.completed().length,0);
  B.put('boardlog_retired',{id:'retired',card:B.calData.boardCardId(plan,day),title:plan.title,at:+B.parse(day)},true,true);
  B.put('boardlog_old-shad',{id:'old-shad',card:'shad:web:1',title:'Импортированный вебинар',at:+B.parse(day)},true,true);
  B.put('boardlog_personal',{id:'personal',card:'task:manual',title:'Личная тренировка',at:+B.parse(day)},true,true);
  assert.deepEqual(Array.from(B.boardData.historyLogs(day),x=>x.id),['personal']);
  assert.equal(B.exportAll().docs['w_cal_retired-gym_'+day].calendarId,plan.id);
});
test('unchecking or moving a legacy ordinary calendar task preserves its linked record before cleanup', () => {
  const {B}=linkedPlanner(), today=B.today(), next=B.add(today,1);
  const event={id:'legacy-gym',type:'task',title:'Зал',start:today,end:next,on:today};
  const id='cal_'+event.id+'_'+today;
  B.put('e_'+event.id,event);
  B.put('w_'+id,{id,calendarId:event.id,date:today,type:'gym',at:+B.parse(today)});
  B.put('h_sport',{id:'sport',auto:'sport',kind:'weekly',target:3,created:today});
  assert.equal(B.calData.done(event),true);
  B.historyStep(()=>B.calData.toggle(event));
  assert.equal(B.calData.done(event),false);
  assert.equal(B.list('w_').length,1);
  assert.equal(B.calc().days[today].xp,0);
  B.undo();
  assert.equal(B.calData.done(event),true);

  const moved={...event,id:'shifted-gym',on:next,start:next,end:B.add(next,1)};
  B.calData.moveCompletions(event,moved,today,1,true);
  assert.equal(B.calData.done(event),false);
  assert.equal(B.calData.done(moved),true);
  assert.equal(B.get('w_'+id).date,today);
  assert.equal(B.calc().days[today].xp,0);
});

test('completing a regular calendar task leaves the workout tracker alone', () => {
  const {B, page} = planner();
  page.TextEncoder = TextEncoder;
  page.URLSearchParams = URLSearchParams;
  vm.runInContext(fs.readFileSync('bamboo/js/calendar-data.js', 'utf8'), page);
  const task = {id:'study',title:'Семинар',type:'task',on:'2026-11-18'};
  B.calData.toggle(task);
  assert.equal(B.calData.done(task),true);
  assert.equal(B.habitVal({auto:'sport'},task.on),0);
  B.calData.toggle(task);
  assert.equal(B.calData.done(task),false);
});

test('a calendar entry linked to a daily habit shares the tracker mark for its date', () => {
  const {B, page} = planner();
  page.TextEncoder = TextEncoder;
  page.URLSearchParams = URLSearchParams;
  vm.runInContext(fs.readFileSync('bamboo/js/calendar-data.js', 'utf8'), page);
  const C = B.calData, habit = {id:'python',name:'Python · 30–40 мин',created:'2026-11-23'};
  const monday = {id:'python-mon', habitId:habit.id, title:'Python', type:'task', on:'2026-11-23'};
  const tuesday = {...monday,id:'python-tue',on:'2026-11-24'};
  B.put('h_python',habit);
  B.editDay(monday.on,day=>{day.h = {english:1};});
  C.toggle(monday);
  assert.equal(C.done(monday),true);
  assert.equal(C.done(tuesday),false);
  assert.equal(B.habitVal(habit,monday.on),1);
  assert.equal(B.list('ec_').length,0);

  B.toggleHabitMark(habit.id,tuesday.on);
  assert.equal(C.done(tuesday),true);
  C.toggle(monday);
  assert.equal(B.habitVal(habit,monday.on),0);
  assert.equal(B.day(monday.on).h.english,1);
  assert.equal(C.done(tuesday),true);
});

test('postponing a task shows a clean date toast without undefined XP and escapes unsafe attachment data', async () => {
  const {B, page} = planner();
  const stubEl = () => ({addEventListener: () => {}, hidden: true, style: {}, scrollHeight: 24, classList: {add() {}, remove() {}, toggle() {}}, querySelector: () => ({addEventListener() {}}), querySelectorAll: () => [], value: ''});
  page.document.querySelector = () => stubEl();
  page.document.querySelectorAll = () => [];
  page.navigator = {};
  vm.runInContext(fs.readFileSync('bamboo/js/ui.js', 'utf8'), page);
  vm.runInContext(fs.readFileSync('bamboo/js/tasks.js', 'utf8'), page);

  const task = B.newTask({id: 'pp1', title: 'ДЗ', due: B.today()});
  B.saveTask(task);
  const nextDay = B.add(B.today(), 1);
  const replies = [nextDay, 'Появилось срочное'];
  const toasts = [];
  let sheetHtml = '';
  B.dialog = async () => replies.shift();
  B.toast = msg => toasts.push(msg);
  B.sheet = html => { sheetHtml = html; };

  await B.acts.postpone({dataset: {id: 'pp1'}});
  assert.equal(toasts.some(m => m.includes('undefined')), false);
  assert.match(toasts[0], /Перенесено на/);

  B.put('f_bad', {id: 'bad', task: 'pp1', name: 'evil.html', type: 'text/plain', data: 'javascript:alert(1)'}, true);
  B.put('f_html', {id: 'html', task: 'pp1', name: 'bad.html', type: 'image/png', data: 'data:text/html,<script>1</script>'}, true);
  B.put('f_ok', {id: 'ok', task: 'pp1', name: 'pic.jpg', type: 'image/jpeg', data: 'data:image/jpeg;base64,AA=='}, true);
  B.openTask('pp1');
  assert.equal(sheetHtml.includes('javascript:alert'), false);
  assert.equal(sheetHtml.includes('data:text/html'), false);
  assert.match(sheetHtml, /data:image\/jpeg;base64,AA==/);
});

test('onReady waits for first cloud snapshot, importAll clears undo and guards prototype keys, invalid reminders do not emit NaN', async () => {
  const {B, page} = planner();
  let readyCalls = 0, snapshotHandler = null;
  B.onReady(() => { readyCalls++; });
  const db = {
    doc: () => ({set: async () => {}, delete: async () => {}}),
    collection: name => ({onSnapshot(fn) { if (name === 'bamboo') snapshotHandler = fn; }})
  };
  page.BVAUTH = {ready: Promise.resolve({role: 'admin'})};
  page.claude = {use: async () => db};
  await B.connect();
  assert.equal(readyCalls, 0);
  snapshotHandler({docs: [{id: 'cfg', data: () => ({start: B.today(), migManual: 1})}]});
  assert.equal(readyCalls, 1);

  const mal = JSON.parse('{"app":"bamboo","docs":{"__proto__":{"polluted":true},"t_ok":{"id":"ok","title":"Задача"}}}');
  B.importAll(mal);
  assert.equal(({}).polluted, undefined);
  assert.equal(B.task('ok').title, 'Задача');
  assert.equal(B.undo(), false);

  const rep = B.newTask({id: 'rep1', title: 'Повтор', due: B.today(), rep: {f: 'day'}, remind: {at: 'not-a-date'}});
  B.saveTask(rep);
  const done = B.setDone(B.task('rep1'), true);
  const next = B.task(done.repNext);
  assert.equal(next.remind, null);
});

test('The upper navigation keeps legacy calendar, study, and notes routes reachable', () => {
  const {B, page} = planner();
  const stub = () => ({innerHTML: '', className: '', title: '', textContent: '', value: '', hidden: true, style: {}, scrollHeight: 24,
    classList: {add() {}, remove() {}, toggle() {}}, setAttribute() {}, addEventListener: () => {}, querySelector: () => stub(), querySelectorAll: () => [], contains: () => false});
  const elements = new Map();
  const getEl = id => { if (!elements.has(id)) elements.set(id, stub()); return elements.get(id); };
  page.document.getElementById = getEl;
  page.document.querySelector = () => stub();
  page.document.querySelectorAll = () => [];
  page.document.body = stub();
  page.document.documentElement = {setAttribute() {}, removeAttribute() {}};
  page.navigator = {};
  page.scrollY = 0;
  page.scrollTo = () => {};
  B.$ = () => stub();
  B.$$ = () => [];
  B.sheetOpen = () => false;
  page.history = {replaceState(_s, _t, url) { page.location.hash = url.slice(url.indexOf('#')); }};
  page.location = {hash: '#/tasks/calendar', pathname: '/bamboo/', search: ''};
  page.TextEncoder = TextEncoder;
  page.URLSearchParams = URLSearchParams;
  vm.runInContext(fs.readFileSync('bamboo/js/calendar-data.js', 'utf8'), page);
  vm.runInContext(fs.readFileSync('bamboo/js/calendar.js', 'utf8'), page);
  vm.runInContext(fs.readFileSync('bamboo/js/board.js', 'utf8'), page);
  B.views.notes = {render: () => '<h1>Заметки</h1>'};
  B.views.shad = {render: () => '<h1>ШАД</h1>'};
  vm.runInContext(fs.readFileSync('bamboo/js/app.js', 'utf8'), page);

  assert.equal(B.views.tasks, undefined);
  for (const [legacy, canonical, content] of [
    ['#/tasks/calendar','#/calendar',/class="ac-toolbar"/],
    ['#/tasks/calendar/day','#/calendar/day',/data-cal-mode="day"/],
    ['#/tasks/week','#/calendar/week',/data-cal-mode="week"/],
    ['#/tasks/month','#/calendar/month',/data-cal-mode="month"/],
    ['#/tasks/plan','#/today',/<h1 data-today-date>18\.11\.26<\/h1>/],
    ['#/tasks/alberts','#/today',/<h1 data-today-date>18\.11\.26<\/h1>/],
    ['#/study/alberts','#/today',/<h1 data-today-date>18\.11\.26<\/h1>/],
    ['#/study/shad','#/shad',/<h1>ШАД<\/h1>/],
    ['#/tasks/shad','#/shad',/<h1>ШАД<\/h1>/],
    ['#/notes/testing','#/notes',/<h1>Заметки<\/h1>/],
    ['#/habits/history','#/today',/<h1 data-today-date>18\.11\.26<\/h1>/],
    ['#/sport','#/today',/<h1 data-today-date>18\.11\.26<\/h1>/],
    ['#/stats','#/today/stats',/<h1 data-today-date>18\.11\.26<\/h1>/],
    ['#/read/book','#/notes',/<h1>Заметки<\/h1>/],
    ['#/notes','#/notes',/<h1>Заметки<\/h1>/]
  ]){
    page.location.hash = legacy;
    B.render(true);
    assert.equal(page.location.hash, canonical);
    assert.match(getEl('main').innerHTML, content);
  }
  const menu = getEl('app-tabs').innerHTML;
  assert.doesNotMatch(menu, /href="#\/(?:tasks|read|habits)/);
  assert.deepEqual([...menu.matchAll(/href="#\/([^"]+)"/g)].map(match=>match[1]),
    ['today','notes','calendar','board','shad']);
  const row = getEl('app-navigation');
  row.hidden = false;
  B.acts.navToggle();
  assert.equal(row.hidden,true);
  B.acts.navToggle();
  assert.equal(row.hidden,false);
});

test('ICS import opens the shared calendar choices with the inbox selected', () => {
  const {B,page}=planner();
  Object.assign(page,{TextEncoder,URLSearchParams});
  page.document.querySelector=()=>({addEventListener() {}});
  for (const name of ['ui','calendar-data','calendar'])
    vm.runInContext(fs.readFileSync('bamboo/js/'+name+'.js','utf8'),page);
  B.put('p_inbox',{id:'inbox',name:'Входящие'});
  B.put('p_study',{id:'study',name:'Учёба'});
  B.put('p_hidden',{id:'hidden',name:'Архив',arch:true});
  let sheet;
  B.sheet=html=>{sheet=html;};
  B.acts.acImport();
  const options=sheet.match(/<select id="acImportProject">([^]*?)<\/select>/)?.[1];
  assert.ok(options);
  assert.match(options,/<option value="inbox" selected>Входящие<\/option>/);
  assert.match(options,/<option value="study"[^>]*>Учёба<\/option>/);
  assert.doesNotMatch(options,/Архив/);
});

function linkedPlanner({hidden,saved,beforeLoad} = {}) {
  const {B,page}=planner(390,saved,beforeLoad);
  if (hidden) page.localStorage.setItem('bamboo-calendar',JSON.stringify({hidden}));
  Object.assign(page,{TextEncoder,URLSearchParams});
  page.document.querySelector=()=>null;
  for (const name of ['calendar-data','calendar','board-data','board','main-task-streak'])
    vm.runInContext(fs.readFileSync('bamboo/js/'+name+'.js','utf8'),page);
  return {B,page};
}

test('Today preserves the saved crown and manual priorities without bonus experience for extra tasks',()=>{
  const {B}=linkedPlanner(), date=B.today();
  for (const [id,pri] of [['crown',4],['first',2],['second',2],['manual',4]]){
    B.saveTask(B.newTask({id,title:'Одинаковое название',due:date,pri}));
  }
  B.editDay(date,day=>{day.top=['crown']; day.focusExtras=['task:manual'];});
  assert.match(B.views.today.render(),/data-act="crown"[^>]+data-id="crown"[^>]+aria-pressed="true"/);
  assert.deepEqual(Array.from(B.day(date).focusExtras),['task:manual']);
  B.setDone(B.task('manual'),true);
  assert.equal(B.calc().days[date].p.tasks,B.XP.task);
});

test('Today uses an explicit main task and keeps it selected after ordinary completion',()=>{
  const {B}=linkedPlanner(), date=B.today(), next=B.add(date,1);
  B.saveTask(B.newTask({id:'selected',title:'Главное вручную',due:date}));
  B.saveTask(B.newTask({id:'earlier',title:'Другое дело',due:date,time:'08:00'}));
  const html=()=>B.views.today.render();
  assert.equal(B.mainTaskForDay(date),null);
  assert.match(html(),/data-act="todayMainPick"[^>]*>Выбрать главное дело/);
  let sheet;
  B.sheet=markup=>{sheet=markup;};
  B.closeSheet=()=>{};
  B.acts.todayMainPick({dataset:{d:date}});
  assert.match(sheet,/Главное вручную/);
  B.acts.todayMainSelect({dataset:{d:date,key:'task:selected:'+date}});
  assert.equal(B.day(date).top[0],'selected');
  assert.match(html(),/today-main-check[^>]*data-act="toggleTask"[^>]*data-id="selected"/);
  assert.ok(html().indexOf('class="today-main"') < html().indexOf('class="card day-agenda"'));
  B.setDone(B.task('selected'),true);
  assert.equal(B.mainTaskForDay(date).done,true);
  assert.match(html(),/today-main-check[^>]*aria-pressed="true"/);
  assert.equal(B.calc().days[date].p.tasks,B.XP.taskP1);
  assert.equal(B.mainTaskForDay(next),null);

  B.setDone(B.task('selected'),false);
  B.saveTask({...B.task('selected'),due:next});
  assert.equal(B.mainTaskForDay(date),null);
  assert.equal(B.mainTaskForDay(next),null);
  assert.equal(B.day(date).top[0],'selected');
});

test('a task saved on the Board appears on the calendar and can become the main task with Inbox hidden',()=>{
  const {B,page}=linkedPlanner({hidden:['inbox']}), date=B.today();
  page.location.hash='#/board';
  let save, sheet;
  B.sheet=markup=>{sheet=markup;};
  B.closeSheet=()=>{};
  B.$=selector=>{
    assert.equal(selector,'#board-editor');
    return {addEventListener:(type,handler)=>{assert.equal(type,'submit');save=handler;}};
  };
  B.acts.boardAdd({dataset:{lane:'plan',day:date}});
  save({
    preventDefault(){},
    currentTarget:{elements:{
      title:{value:'Дело с доски'},notes:{value:''},steps:{value:''},lane:{value:'plan'}
    }}
  });
  const task=B.tasks().find(item=>item.title==='Дело с доски');
  assert.equal(task.due,date);
  assert.match(B.views.board.render(),/Дело с доски/);
  B.put('e_inbox-event',{id:'inbox-event',type:'event',title:'Событие во Входящих',
    proj:'inbox',start:date+'T12:00',end:date+'T13:00'});
  const calendar=()=>B.views.calendar.render('day');
  B.$=()=>null;
  B.acts.acAllToggle();
  assert.match(calendar(),/Дело с доски/);
  assert.doesNotMatch(calendar(),/Событие во Входящих/);
  B.acts.todayMainPick({dataset:{d:date}});
  assert.match(sheet,/Дело с доски/);
  assert.doesNotMatch(sheet,/Событие во Входящих/);
  B.acts.todayMainSelect({dataset:{d:date,key:'task:'+task.id+':'+date}});
  assert.equal(B.mainTaskForDay(date).item.id,task.id);

  B.inputs.acFilter({dataset:{id:'@tasks'},checked:false},{type:'change'});
  assert.doesNotMatch(calendar(),/Дело с доски/);
  B.editDay(date,day=>{day.top=[];});
  B.acts.todayMainPick({dataset:{d:date}});
  assert.match(sheet,/Дело с доски/);
  B.acts.todayMainSelect({dataset:{d:date,key:'task:'+task.id+':'+date}});
  assert.equal(B.mainTaskForDay(date).item.id,task.id);
});

test('Inbox visibility covers older planner task forms without changing calendar event filters',()=>{
  const {B}=linkedPlanner({hidden:['inbox']}), date=B.today();
  const slot={start:date+'T12:00',end:date+'T13:00',type:'task'};
  const older=B.newTask({id:'older',title:'Прежняя задача',due:date});
  delete older.proj;
  B.saveTask(older);
  B.saveTask(B.newTask({id:'advanced',title:'Задача с календарной записью',due:date,
    calendarEntry:{...slot,id:'planner/advanced',plannerId:'advanced'}}));
  B.put('e_standalone',{...slot,id:'standalone',title:'Самостоятельная запись',proj:'inbox'});
  const ids=()=>Array.from(B.calendarView.itemsBetween(date,date),item=>item.id);
  assert.deepEqual(ids(),['older','planner/advanced']);
  B.inputs.acFilter({dataset:{id:'inbox'},checked:true},{type:'change'});
  assert.deepEqual(ids(),['older','planner/advanced','standalone']);
  B.inputs.acFilter({dataset:{id:'@tasks'},checked:false},{type:'change'});
  assert.deepEqual(ids(),[]);
});

test('Today completes a crowned calendar task through the shared occurrence action',()=>{
  const {B}=linkedPlanner(), date=B.today();
  const event={id:'primary',type:'task',title:'Выбранное вхождение',
    start:date+'T12:00',end:date+'T13:00',repeat:{freq:'daily',every:1}};
  B.put('e_primary',event);
  B.acts.crownItem({dataset:{d:date,id:'event:primary',card:B.boardData.eventId(event,date)}});
  assert.match(B.views.today.render(),/today-main-check[^>]*data-act="acToggleTask"[^>]*data-id="primary"/);
  B.acts.acToggleTask({dataset:{id:'primary',on:date}});
  assert.equal(B.mainTaskForDay(date).done,true);
  const next=B.add(date,1);
  assert.equal(B.mainTaskForDay(next),null);
  assert.equal(B.calData.done(B.calData.occurrences(B.calData.getEvent('primary'),next,next)[0]),false);
});

test('Today uses only visible calendar occurrences and preserves untimed tasks and the legacy crown',()=>{
  const {B}=linkedPlanner(), date=B.today(), yesterday=B.add(date,-1), tomorrow=B.add(date,1);
  B.taskRow=task=>`<div data-task-row="${task.id}"></div>`;
  for (const [id,due,time] of [['timed',date,'12:00'],['another',date,'12:00'],['untimed',date,''],['late',yesterday,'']]){
    B.saveTask(B.newTask({id,title:'Работа',due,time}));
  }
  B.put('e_pair',{id:'pair',title:'Пара без часа',start:date,end:tomorrow});
  B.put('e_night',{id:'night',title:'Ночной слот',type:'task',start:yesterday+'T23:00',end:tomorrow+'T01:00',repeat:{freq:'daily',every:1}});
  B.editDay(date,day=>{day.focus='event:pair';});
  B.teaching={lessons:[{id:'lesson1',day:date,start:'09:45',title:'Урок на Фагах',names:'Участники'}]};
  const html=B.views.today.render();
  const keys=[...html.matchAll(/data-agenda-key="([^"]+)"/g)].map(match=>match[1]);
  assert.deepEqual(keys,[`event:pair:${date}`,`event:night:${yesterday}`,
    `task:timed:${date}`,`task:another:${date}`,`event:night:${date}`,`task:untimed:${date}`]);
  assert.match(html,/<h3>Весь день<\/h3>[\s\S]*?class="agenda-saved-crown"/);
  assert.match(html,/<details class="agenda-fold" data-fold="today-without-time"><summary>Без времени \(1\)/);
  assert.doesNotMatch(html,/data-fold="today-overdue"|data-task-row="late"/);
  assert.match(html,/data-act="qPri"[\s\S]*?data-enter="dayNew"/);
  assert.doesNotMatch(html,/lesson=lesson1|Урок на Фагах|class="card ph-card"/);
  assert.match(html,/class="ac-check habit-mark" data-act="toggleTask" data-id="timed"/);
  assert.match(html,/class="ac-check habit-mark" data-act="acToggleTask" data-id="night"/);
  assert.doesNotMatch(html,/Дела на сегодня|data-focus-card="event:pair:/);
  assert.equal(B.day(date).focus,'event:pair');
  B.calData.toggle({...B.get('e_night'),on:date});
  assert.equal(B.calData.done({...B.get('e_night'),on:date}),true);
  assert.equal(B.calData.done({...B.get('e_night'),on:yesterday}),false);
});

test('Today keeps hidden calendar events out of the timeline while their time remains occupied',()=>{
  const {B,page}=linkedPlanner({hidden:['private']});
  vm.runInContext(fs.readFileSync('bamboo/js/day-plan.js','utf8'),page);
  const date=B.today();
  B.put('p_private',{id:'private',name:'Скрытый календарь'});
  B.put('e_hidden',{id:'hidden',title:'Закрытая встреча',proj:'private',start:date+'T21:00',end:date+'T21:40'});
  B.saveTask(B.newTask({id:'mine',title:'Обычное дело',proj:'private',due:date}));
  const html=B.views.today.render();
  assert.doesNotMatch(html,/Закрытая встреча/);
  assert.doesNotMatch(html,/data-agenda-key="task:mine:/);
  assert.match(html,/Свободно 50 мин/);
  assert.match(html,/value="22:30" data-in="todayPlanningEnd"/);
});

test('Today shows tasks scheduled from brain dump once, with and without a time',()=>{
  const {B,page}=linkedPlanner();
  vm.runInContext(fs.readFileSync('bamboo/js/notes-library.js','utf8'),page);
  const date=B.today(), library=B.notesLibrary;
  const note=library.createNote({type:'unload',title:'Разгрузить префронтальную кору'});
  const timed=library.addDumpItem(note.id,'Задача со временем');
  const untimed=library.addDumpItem(note.id,'Задача без времени');
  const timedTask=library.scheduleDumpItem(note.id,timed.id,date,'09:30');
  const untimedTask=library.scheduleDumpItem(note.id,untimed.id,date);
  const html=B.views.today.render();
  const keys=[...html.matchAll(/data-agenda-key="([^"]+)"/g)].map(match=>match[1]);
  assert.deepEqual(keys,[`task:${timedTask.id}:${date}`,`task:${untimedTask.id}:${date}`]);
  assert.match(html,/<span class="agenda-start">09:30<\/span><span class="agenda-interval">09:30–10:00<\/span>/);
  assert.match(html,/Без времени \(1\)/);
});

test('Today updates its weekly invitation at Sunday evening and civil midnight without a full render',()=>{
  const {B,page}=planner();
  let now=+new Date(2026,10,22,17,59), timer;
  page.Date=class extends Date {
    constructor(...args){super(...(args.length ? args : [now]));}
    static now(){return now;}
  };
  page.setTimeout=(fn,delay)=>{timer={fn,delay};return 1;};
  const slot={hidden:true,innerHTML:''};
  B.$=selector=>selector==='[data-week-invitation]' ? slot : null;
  const week=B.weekStart(B.today());
  B.put('wk_'+B.add(week,-7),{change:'Оставить время на практику'});
  assert.match(B.views.today.render(),/На этой неделе меняю/);
  assert.doesNotMatch(B.views.today.render(),/Подведи итоги недели/);
  B.views.today.mount();
  assert.equal(timer.delay,60000);
  now=+new Date(2026,10,22,18);
  timer.fn();
  assert.equal(slot.hidden,false);
  assert.match(slot.innerHTML,/Подведи итоги недели/);
  assert.equal(timer.delay,6*3600000);
  now=+new Date(2026,10,23,0);
  timer.fn();
  assert.equal(slot.hidden,true);
  assert.equal(B.today(),'2026-11-23');
  now=+new Date(2026,10,22,19);
  B.put('wk_'+week,{change:'Итоги уже записаны'});
  B.views.today.mount();
  assert.equal(slot.hidden,true);
  assert.doesNotMatch(B.views.today.render(),/Подведи итоги недели/);
});

test('midnight refreshes Today and its streak, preserves the quick draft and crosses month and year', () => {
  let now=+new Date(2026,11,31,23,59), clock;
  const listeners=new Map();
  const {B,page}=linkedPlanner({beforeLoad(page){
    page.Date=class extends Date {
      constructor(...args){super(...(args.length?args:[now]));}
      static now(){return now;}
    };
    page.addEventListener=(name,fn)=>listeners.set(name,[...(listeners.get(name)||[]),fn]);
    page.setTimeout=(fn,delay)=>{if(delay===60000 || delay===86400000)clock=fn;return 1;};
  }});
  const old=B.today(), next='2027-01-01', calls=[];
  for(const [id,due] of [['old-main',old],['new-main',next]])B.saveTask(B.newTask({id,title:id,due}));
  B.editDay(old,d=>{d.top=['old-main'];});
  B.editDay(next,d=>{d.top=['new-main'];});
  B.setDone(B.task('old-main'),true);
  B.inputs.todayQuickDraft({value:'Черновик через полночь'});
  const header={textContent:'31.12.26'}, ui={
    '[data-today-date]':header,'[data-today-level]':{},'[data-today-xp]':{},'[data-main-task-streak]':{},'#dlgScrim':{hidden:true}
  };
  B.$=key=>ui[key] || null;
  B.sheetOpen=()=>false;
  page.document.activeElement={matches:()=>true};
  B.render=()=>calls.push('render');
  B.on('day-change',date=>calls.push(date));
  assert.equal(B.mainTaskStreak().count,1);

  now=+new Date(2027,0,1,0,0);
  clock();
  assert.equal(B.today(),next);
  assert.equal(header.textContent,'01.01.27');
  assert.equal(ui['[data-main-task-streak]'].textContent,'1 день подряд');
  assert.deepEqual(calls,[next]);
  assert.match(B.views.today.render(),/value="Черновик через полночь"/);
  assert.equal(B.mainTaskForDay(next).id,'task:new-main');
  B.setDone(B.task('new-main'),true);
  assert.equal(B.mainTaskStreak().count,2);

  now=+new Date(2027,0,3,7,30);
  for(const fn of listeners.get('zov-clock-resume'))fn();
  assert.equal(header.textContent,'03.01.27');
  assert.equal(ui['[data-main-task-streak]'].textContent,'0 дней подряд');
  assert.deepEqual(calls,[next,'2027-01-03']);
});

test('night marks retain their historical day while pre-reset XP stays zero', () => {
  const cutoff=+new Date(2026,10,18,14), night=+new Date(2026,10,18,2,30);
  const {B}=planner(390,{'bamboo-civil-day-from':JSON.stringify(cutoff)});
  B.setCfg({start:'2026-11-17'});
  B.saveTask(B.newTask({id:'historic-night',title:'Закрыто ночью',due:'2026-11-17',done:true,doneAt:night}));
  assert.equal(B.dayOf(night),'2026-11-17');
  assert.equal(B.dayOf(+new Date(2026,10,19,2,30)),'2026-11-19');
  assert.equal(B.calc().days['2026-11-17'].done,1);
  assert.equal(B.calc().total,0);
  const restored=planner().B;
  restored.importAll(JSON.parse(JSON.stringify(B.exportAll())));
  assert.equal(restored.calc().days['2026-11-17'].done,1);
  assert.equal(restored.calc().total,0);
  assert.equal(restored.dayOf(+new Date(2026,10,18,15)),'2026-11-18');
});

test('XP resets once and keeps newly proven tasks, steps and habit marks after a later restore', () => {
  const date='2026-11-18', early=+new Date(date+'T20:45:00'), reset=+new Date(date+'T21:00:00');
  const {B}=planner(390,{'bamboo-docs':JSON.stringify({
    cfg:{start:date}, t_before:{id:'before',title:'Старое сделано',due:date,done:true,doneAt:early},
    ['d_'+date]:{h:{sleep:1}},h_sleep:{id:'sleep',kind:'daily'},h_walk:{id:'walk',kind:'daily'}
  })});
  assert.equal(B.calc().level,1);
  assert.equal(B.calc().into,0);
  assert.equal(B.calc().need,125);
  B.saveTask(B.newTask({id:'new',due:date,subs:[{done:true,doneAt:reset}]}));
  B.setDone(B.task('new'),true);
  B.historyStep(()=>B.toggleHabitMark('walk',date));
  assert.equal(B.calc().total,19);
  B.undo();
  assert.equal(B.calc().total,9);
  B.redo();
  assert.equal(B.calc().total,19);

  const copy=JSON.parse(JSON.stringify(B.exportAll()));
  const restored=planner(390,{},page=>{
    const fixed=reset+60000;
    page.Date=class extends Date {static now(){return fixed;}};
  }).B;
  restored.importAll(copy);
  assert.equal(restored.calc().total,19);
  restored.importAll({app:'bamboo',docs:{t_stale:{id:'stale',due:date,done:true,doneAt:early}}});
  assert.equal(restored.calc().total,19);
});

test('a later signed-in device honors the first XP epoch and ignores late old records', async () => {
  const day='2026-11-18', reset=+new Date(day+'T19:00:00'), newer=reset+3600000;
  let remote, created=[];
  const {B,page}=planner(390,{},page=>{
    page.Date=class extends Date {static now(){return newer;}};
  });
  page.BVAUTH={ready:Promise.resolve({role:'admin'})};
  page.claude={use:async()=>({
    collection:name=>({onSnapshot(fn){if(name==='bamboo')remote=fn;},list:async()=>[]}),
    doc:path=>({set:async()=>created.push(path)})
  })};
  await B.connect();
  const base={
    cfg:{start:day},civilDay_first:{at:reset},
    t_new:{id:'new',due:day,done:true,doneAt:reset+60},
    t_old:{id:'old',due:day,done:true,doneAt:reset-60},
    h_walk:{id:'walk',kind:'daily'},['d_'+day]:{h:{walk:1}},
    ['xpHabit_'+day+'_walk']:{at:reset+60,value:1}
  };
  const publish=docs=>remote({docs:Object.entries(docs).map(([id,value])=>({id,data:()=>value}))});
  publish(base);
  assert.equal(B.calc().total,15);
  publish({...base,t_laterOld:{id:'laterOld',due:day,done:true,doneAt:reset-100}});
  assert.equal(B.calc().total,15);
  assert.deepEqual(Array.from(B.list('civilDay_'),row=>row.at),[reset]);
  assert.ok(created.every(path=>!path.includes('civilDay_')));
});

test('calendar week and expanded month keep ordinary events and add checkboxes only to tasks', () => {
  const {B}=linkedPlanner(), day=B.today();
  const slot={start:day+'T12:00',end:day+'T12:30'};
  for(const [id,title,type] of [
    ['vacuum','Пылесос','event'], ['packing','Сборы',undefined], ['travel','Дорога','event'],
    ['gym','Зал · силовая тренировка',undefined], ['practice','Python','task'], ['errand','Пылесос','task']
  ]) B.put('e_'+id,{...slot,id,title,type,repeat:{freq:'daily'}});
  B.calendarView.selectDate(day);
  B.$ = () => null;
  B.acts.acFullMonth();
  for(const view of ['week','month']){
    const html=B.views.calendar.render(view);
    for (const id of ['vacuum','packing','travel','gym']){
      assert.match(html,new RegExp('data-id="'+id+'"'));
      assert.doesNotMatch(html,new RegExp('data-act="acToggleTask" data-id="'+id+'"'));
    }
    for(const id of ['practice','errand']) assert.match(html,new RegExp('data-act="acToggleTask" data-id="'+id+'"'));
  }
  assert.equal(B.calendarView.itemsBetween(day,day).length,6);
  B.put('e_vacuum',{...B.get('e_vacuum'),type:'task'});
  assert.match(B.views.calendar.render('week'),/data-act="acToggleTask" data-id="vacuum"/);
});

test('search exposes undated tasks and links formatted notes by title or body text', () => {
  const {B,page}=planner();
  B.saveTask(B.newTask({id:'someday',title:'Купить бумагу'}));
  B.saveTask(B.newTask({id:'planned',title:'Назначенное дело',due:B.today()}));
  B.notesLibrary = {
    notes: () => [{id:'writing', title:'Лекция', type:'text'}],
    readText: () => ({text:'Рекуррентный ряд',html:'<p><strong>Рекуррентный ряд</strong></p>'})
  };
  vm.runInContext(fs.readFileSync('bamboo/js/search.js','utf8'), page);
  let markup = B.views.search.render();
  assert.match(markup,/Задачи без даты/);
  assert.match(markup,/data-act="openTask" data-id="someday"/);
  assert.doesNotMatch(markup,/data-id="planned"/);
  B.inputs.sq({value:'рекуррентный'});
  markup = B.views.search.render();
  assert.match(markup,/href="#\/notes\/writing"/);
  assert.match(markup,/<mark>Рекуррентный<\/mark> ряд/);
});

test('daily history retains earlier lanes and only counts work that ended complete', () => {
  const {B,page}=linkedPlanner(),day=B.today();
  const t=B.newTask({id:'proof',title:'Доказательство',due:day});
  B.saveTask(t);
  const card=()=>B.boardData.get('task:proof');
  const lanes=()=>Object.keys(B.boardData.history(B.today())).filter(k=>B.boardData.history(B.today())[k].some(x=>x.id===card().id));
  B.boardData.move(card(),'active');
  B.boardData.move(card(),'done');
  assert.deepEqual(lanes(),['plan','active','done']);
  B.boardData.move(card(),'active');
  assert.deepEqual(lanes(),['plan','active']);
  B.boardData.move(card(),'done');
  const next=page.Date.now()+86400000;
  page.Date.now=()=>next;
  B.boardData.move(card(),'active');
  assert.equal(B.boardData.history(day).done[0].id,'task:proof');
  assert.deepEqual(lanes(),['active']);
  B.put('t_proof',null);
  assert.equal(B.boardData.history(day).done[0].title,'Доказательство');
});

test('moving a calendar task preserves its lane but only the current occurrence is visible', () => {
  const {B}=linkedPlanner();
  const event={id:'lab:01',type:'task',title:'Занятие',start:'2026-11-18T10:00',end:'2026-11-18T10:30'};
  B.put('e_'+event.id,event);
  const id=B.boardData.eventId(event,'2026-11-18');
  B.historyStep(()=>B.boardData.move(B.boardData.get(id),'active'));
  assert.equal(B.boardData.get(id).lane,'active');
  assert.equal(B.undo(),true);
  assert.equal(B.boardData.get(id).lane,'plan');
  assert.equal(B.list('boardlog_').at(-1).lane,'plan');
  B.redo();
  B.put('e_'+event.id,{...event,start:'2026-11-23T12:00',end:'2026-11-23T13:00'});
  assert.equal(B.boardData.get(id).on,'2026-11-23');
  assert.equal(B.boardData.get(id).lane,'active');
  const repeat={...event,id:'r',repeat:{freq:'daily'},type:'task'};
  B.put('e_r',repeat);
  const first=B.boardData.eventId(repeat,'2026-11-18');
  B.boardData.move(B.boardData.get(first),'active');
  assert(!B.boardData.all('2026-11-19').some(c=>c.id===first));
  B.boardData.move(B.boardData.get(first),'done');
  assert.equal(B.boardData.get('event:r:2026-11-19').lane,'plan');
  assert.equal(B.boardData.history('2026-11-18').done.filter(c=>c.id===first).length,1);
});

test('today board includes checkable slots and live tasks in planner order', () => {
  const {B,page}=linkedPlanner(), day=B.today(), tomorrow=B.add(day,1), yesterday=B.add(day,-1);
  function putTask(id,due,extra={}){B.saveTask(B.newTask({id,title:id,due,...extra}));}
  putTask('Вторая',day,{ord:20});
  putTask('Первая',day,{ord:10});
  putTask('Обед',day,{time:'12:00'});
  putTask('Без даты','',{boardLane:'active'});
  putTask('Завтра',tomorrow);
  putTask('Вчера',yesterday,{boardLane:'active',rep:{f:'day'}});
  B.put('e_trip',{id:'trip',title:'Поезд',start:day+'T08:00',end:day+'T09:00'});
  B.put('e_old',{id:'old',title:'Вчера',type:'task',start:yesterday,end:day});
  B.put('board_legacy',{id:'legacy',title:'Старая карточка',lane:'active'});
  B.put('h_py',{id:'py',name:'Питон',created:yesterday});
  B.put('e_py',{id:'py',habitId:'py',title:'Python',type:'task',repeat:{freq:'daily'},start:yesterday+'T16:00',end:yesterday+'T17:00'});
  B.put('e_slot',{id:'slot',title:'Слот',type:'task',start:day,end:tomorrow});
  B.put('p_shad',{id:'shad',name:'ШАД'});
  putTask('Ручная задача ШАДа',day,{proj:'shad',ord:15});
  B.put('e_manual',{id:'manual',title:'Ручное событие ШАДа',proj:'shad',start:day+'T09:00',end:day+'T09:50'});
  B.phx={dl:{normal:{id:'normal',due:day,title:'Только просмотр'}}};
  const ids=()=>Array.from(B.boardData.all(),c=>c.id);
  assert.deepEqual(ids(),['event:slot:single','task:Первая','task:Ручная задача ШАДа','task:Вторая','task:Обед','event:py:'+day]);
  B.boardData.move(B.boardData.get('event:py:'+day),'done');
  assert.equal(B.day(day).h.py,1);
  const py=Array.from(B.boardData.completed()).filter(c=>c.title==='Python');
  assert.equal(py.length,1);
  B.toggleHabitMark('py',day);
  assert(!B.boardData.completed().some(c=>c.title==='Python'));
  page.location.hash='#/board';
  const html=B.views.board.render();
  assert.match(html,/Завершить · Python/);
  assert.doesNotMatch(html,/Поезд|Дата повторяющихся событий|Без даты|Только просмотр/);
});

test('completion archive uses actual marks, deduplicates and removes re-opened items', () => {
  const {B,page}=linkedPlanner();
  const day=B.today(), prev=B.add(day,-3), stamp=+B.parse(prev);
  B.put('t_arch',{id:'arch',title:'Решено раньше',done:true,doneAt:stamp,due:day},true,true);
  B.put('t_skip',{id:'skip',title:'В планах',due:day},true,true);
  B.put('e_g',{id:'g',type:'task',activity:'gym',title:'Зал',start:prev,end:B.add(prev,1)},true,true);
  B.put('ec_cal_g_'+prev,{id:'cal_g_'+prev,calendarId:'g',date:prev,at:stamp},true,true);
  B.put('w_cal_g_'+prev,{id:'cal_g_'+prev,calendarId:'g',date:prev,at:stamp},true,true);
  B.put('boardlog_legacy',{id:'legacy',card:'event:just-meeting:single',title:'Обычное событие',before:'active',lane:'done',at:stamp},true,true);
  B.put('boardlane_event:just-meeting:single',{card:'event:just-meeting:single',lane:'done'},true,true);
  B.put('e_just-meeting',{id:'just-meeting',title:'Обычное событие',start:prev,end:B.add(prev,1)});
  B.put('e_just-meeting',null);
  assert(!B.list('boardlog_').some(x=>x.source==='event' && x.card==='event:just-meeting:single'));
  const archive=()=>Array.from(B.boardData.completed(),x=>[x.title,x.day]);
  assert.deepEqual(archive(),[['Зал',prev]]);
  B.setDone(B.task('arch'),false);
  B.boardData.move(B.boardData.get('event:g:single'),'plan');
  assert(!archive().some(([title])=>title==='Зал'||title==='Решено раньше'));
  B.setDone(B.task('arch'),true);
  B.put('t_arch',null);
  assert(archive().some(([title,when])=>title==='Решено раньше'&&when===day));
  page.location.hash='#/board/history';
  const html=B.views.board.render();
  assert.match(html,/Завершённые дела/);
  assert.doesNotMatch(html,/Обычное событие|В планах|В работе|data-board-lane/);
});

test('overnight tasks use today’s visible time and completed exceptions survive series edits', () => {
  const {B}=linkedPlanner(), day=B.today(), prev=B.add(day,-1);
  const night={id:'night',type:'task',title:'Ночная задача',start:prev+'T23:55',end:day+'T00:20'};
  B.put('e_night',night);B.saveTask(B.newTask({id:'lunch',title:'Обед',due:day,time:'12:00'}));
  const [first,second]=B.boardData.all();
  assert.equal(first.id,'event:night:single');assert.equal(first.time,'');assert.equal(first.context,'До 00:20');
  assert.equal(second.id,'task:lunch');
  const recurring={id:'series',title:'Решить задачи',type:'task',repeat:{freq:'daily'},start:prev,end:day};
  B.put('e_series',recurring);B.calData.toggle({...recurring,on:day});
  B.put('e_series',{...recurring,skip:[day]});
  assert(!B.boardData.all().some(c=>c.ref==='series'));
  assert.equal(B.boardData.completed().filter(c=>c.id==='event:series:'+day).length,1);
  const habit={...recurring,id:'daily',title:'Английский',habitId:'lang'};
  B.put('h_lang',{id:'lang',name:'Английский',kind:'daily',created:prev});B.put('e_daily',habit);
  B.toggleHabitMark('lang',day);B.put('e_daily',{...habit,skip:[day]});
  assert(B.boardData.completed().some(c=>c.id==='event:daily:'+day && c.title==='Английский'));
  B.put('e_daily',null);
  assert(B.boardData.completed().some(c=>c.id==='event:daily:'+day));
  B.toggleHabitMark('lang',day);
  assert(!B.boardData.completed().some(c=>c.id==='event:daily:'+day));
});

test('weekly export compares the same weekdays and keeps the daily notebook private', () => {
  const {B,page}=linkedPlanner();
  B.calendarView.itemsBetween=()=>[];
  B.setCfg({start:'2026-11-01'});
  B.put('h_lang',{id:'lang',kind:'daily',name:'Язык',created:'2026-11-01'});
  const from=B.weekStart(B.today()),prior=B.add(from,-7);
  const note='Дневник '.repeat(1100);
  B.saveDay(prior,{notebook:note,read:[{min:25}],h:{lang:.5},pomo:[{title:'Старый сеанс'}]});
  const date=new page.Date(prior+'T13:00:00').getTime();
  B.put('b_one',{id:'one',title:'Книга',notes:[{at:date,k:'q',t:'Цитата недели'}]});
  B.put('focusop_legacy',{id:'legacy',parent:'',at:date,timer:{id:'legacy',phase:'work',running:true,total:1500000,until:date+1500000,title:'Архивный таймер'}});
  B.saveTask(B.newTask({id:'late',title:'Позднее завершение',due:prior,done:true,doneAt:page.Date.now()}));
  vm.runInContext(fs.readFileSync('bamboo/js/stats.js','utf8'),page);
  const report=week=>{const text=B.weekPrompt(week,null);return JSON.parse(text.slice(text.indexOf('{')));};
  const now=report(from),past=report(prior);
  assert.equal(now.индекс.дней,3);
  assert.equal(now.предыдущая_неделя.дней,3);
  assert.equal(now.предыдущая_неделя.балл,12);
  assert.ok(!JSON.stringify(past).includes(note));
  assert.doesNotMatch(B.weekPrompt(prior),/фокус|помодоро|Старый сеанс|Архивный таймер/iu);
  assert.equal(past.индекс.дней_с_результатом,0);
  assert.equal(past.индекс.учебных_дней,1);
  assert.equal(B.get('focusop_legacy').timer.title,'Архивный таймер');
  assert.equal(past.дни[0].книжная_полка[0].заметки[0].текст,'Цитата недели');
  assert.equal(past.дни[0].задачи[0].завершена,undefined);
  assert.equal(now.дни[6].будущий_день,true);
});


test('board history only credits work scheduled for the day it was checked',()=>{
  const {B,page}=linkedPlanner(), today=B.today(), past=B.add(today,-14), tomorrow=B.add(today,1);
  const series={id:'seminar',title:'Семинар',type:'task',repeat:{freq:'weekly'},start:past+'T10:00',end:past+'T11:00'};
  B.put('e_seminar',series);
  const toggle=day=>B.calData.toggle({...series,on:day});
  const rows=day=>Array.from(B.boardData.completed().filter(c=>c.day===day),c=>c.id);
  const stats=day=>Array.from(B.boardData.history(day).done,c=>c.id);
  page.Date.now=()=>+B.parse(past);toggle(past);
  page.Date.now=()=>+B.parse(today);toggle(past);toggle(past);
  B.saveTask(B.newTask({id:'late',title:'Прошлая задача',due:past}));
  B.setDone(B.task('late'),true);
  B.saveTask(B.newTask({id:'floating',title:'Без даты',due:''}));B.setDone(B.task('floating'),true);
  toggle(B.add(today,-7)); // First checked a week after it was scheduled.
  assert.deepEqual(rows(past),['event:seminar:'+past]);
  assert.deepEqual(rows(B.add(today,-7)),[]);
  toggle(today);
  assert.deepEqual(rows(today),['event:seminar:'+today]);
  assert.deepEqual(stats(today),['event:seminar:'+today]);
  B.saveTask(B.newTask({id:'moved',title:'Перенесено',due:today}));
  B.saveTask({...B.task('moved'),due:tomorrow});
  page.Date.now=()=>+B.parse(tomorrow);B.setDone(B.task('moved'),true);
  assert.deepEqual(rows(tomorrow),['task:moved']);
  assert.deepEqual(stats(tomorrow),['task:moved']);
});

test('moving a calendar row from the second day moves just its occurrence and board lane', () => {
  const {B}=linkedPlanner(), day=B.today(), second=B.add(day,1), target=B.add(day,3);
  const event={id:'gym',title:'Зал',type:'task',start:day+'T23:30',end:second+'T01:00',repeat:{freq:'weekly'}};
  B.put('e_gym',event);
  B.boardData.move(B.boardData.get(B.boardData.eventId(event,day)),'active');
  const attrs={...event,k:'event',on:day};
  B.calendarView.movePlannerEvent(attrs,second,target);
  B.calendarView.movePlannerEvent(attrs,second,target);
  assert.equal(B.boardData.all(day).length,0);
  const [card]=B.boardData.all(target);
  assert.equal(card.start,B.add(target,-1)+'T23:30');
  assert.equal(card.end,target+'T01:00');
  assert.equal(card.lane,'active');
  assert.equal(B.boardData.all(B.add(day,7)).length,1);
  assert.equal(B.calData.events().length,2);
});

test('main task streak only counts new selected completions and survives undo, redo and backup', () => {
  const {B,page}=linkedPlanner(), today=B.today(), next=B.add(today,1);
  const old=page.Date.now()-86400000;
  const make=(id,due,done=false)=>B.saveTask(B.newTask({id,due,done,doneAt:done?old:null}));
  make('already',today,true);
  B.editDay(today,d=>{d.top=['already'];});
  assert.equal(B.mainTaskStreak().count,0);
  make('first',today);
  make('other',today);
  B.editDay(today,d=>{d.top=['first'];});
  B.historyStep(()=>B.setDone(B.task('other'),true));
  assert.equal(B.mainTaskStreak().count,0);
  B.historyStep(()=>B.setDone(B.task('first'),true));
  assert.equal(B.mainTaskStreak().count,1);
  assert.equal(B.undo(),true);
  assert.equal(B.mainTaskStreak().count,0);
  assert.equal(B.redo(),true);
  assert.equal(B.mainTaskStreak().count,1);
  page.Date.now=()=>+B.parse(next);
  assert.equal(B.mainTaskStreak().count,1);
  assert.equal(B.mainTaskStreak().completedToday,false);
  make('second',next);
  B.editDay(next,d=>{d.top=['second'];});
  B.boardData.move(B.boardData.get('task:second'),'done');
  assert.equal(B.mainTaskStreak().count,2);
  assert.equal(B.mainTaskStreak().completedToday,true);
  const restored=linkedPlanner().B;
  restored.importAll(JSON.parse(JSON.stringify(B.exportAll())));
  assert.equal(restored.mainTaskStreak(next).count,2);
  B.setDone(B.task('second'),false);
  assert.equal(B.mainTaskStreak(next).count,1);
  B.setDone(B.task('second'),true);
  assert.equal(B.mainTaskStreak(B.add(next,2)).count,0);
});

test('main task streak credits the chosen calendar occurrence', () => {
  const {B}=linkedPlanner(), today=B.today(), next=B.add(today,1);
  const series={id:'main-repeat',type:'task',title:'Тренировка',start:today+'T10:00',end:today+'T11:00',repeat:{freq:'daily'}};
  B.put('e_'+series.id,series);
  B.editDay(today,d=>{d.focus='event:'+series.id;d.focusOccurrence=B.boardData.eventId(series,today);});
  B.calData.toggle({...series,on:next});
  assert.equal(B.mainTaskStreak().count,0);
  B.historyStep(()=>B.calData.toggle({...series,on:today}));
  assert.equal(B.mainTaskStreak().count,1);
  B.calData.toggle({...series,on:today});
  assert.equal(B.mainTaskStreak().count,0);
});

test('a transferred task cannot earn the old day and a stale legacy choice does not hide a valid one', () => {
  const {B}=linkedPlanner(), today=B.today(), next=B.add(today,1);
  for(const id of ['moved-main','valid-main','other-main'])B.saveTask(B.newTask({id,due:today}));
  B.editDay(today,d=>{d.top=['moved-main','valid-main'];});
  B.saveTask({...B.task('moved-main'),due:next});
  B.boardData.move(B.boardData.get('task:moved-main'),'done');
  assert.equal(B.mainTaskStreak().count,0);
  assert.equal(B.mainTaskForDay(today).id,'task:valid-main');
  B.setDone(B.task('valid-main'),true);
  B.editDay(today,d=>{d.top=['other-main'];});
  B.setDone(B.task('other-main'),true);
  assert.equal(B.mainTaskStreak().count,1);
  B.setDone(B.task('other-main'),false);
  assert.equal(B.mainTaskStreak().count,1);
  B.setDone(B.task('valid-main'),false);
  assert.equal(B.mainTaskStreak().count,0);

  B.saveTask(B.newTask({id:'moved-and-done',due:today}));
  B.editDay(today,d=>{d.top=['moved-and-done'];});
  B.saveTask({...B.task('moved-and-done'),due:next,done:true,doneAt:Date.now()});
  assert.equal(B.mainTaskStreak().count,0);
});

test('a cloud snapshot restores earned days without crediting old completed main tasks', async () => {
  const {B,page}=linkedPlanner(), today=B.today(), prior=B.add(today,-1);
  let snapshot;
  page.BVAUTH={ready:Promise.resolve({role:'admin'})};
  page.claude={use:async()=>({
    doc:()=>({set:async()=>{}}),
    collection:name=>({onSnapshot(fn){if(name==='bamboo')snapshot=fn;}})
  })};
  await B.connect();
  const base={
    cfg:{start:prior},
    ['d_'+today]:{top:['old']},
    t_old:B.newTask({id:'old',due:today,done:true,doneAt:+B.parse(prior)})
  };
  const publish=docs=>snapshot({docs:Object.entries(docs).map(([id,value])=>({id,data:()=>value}))});
  publish(base);
  assert.equal(B.mainTaskStreak().count,0);
  publish({...base,['mainstreak_'+prior+'_task%3Aother']:{date:prior,card:'task:other',owner:'task:other'}});
  assert.equal(B.mainTaskStreak().count,1);
  assert.equal(B.mainTaskStreak().completedToday,false);
});

test('pre-existing detached occurrences resolve old and current board card IDs',()=>{
  const {B}=linkedPlanner(), day=B.today(), next=B.add(day,1);
  const previous='event:past-series:'+day, current='event:past-exception:single';
  B.put('e_past-series',{id:'past-series',type:'task',title:'Серия',start:day,end:next,repeat:{freq:'daily'},skip:[day]});
  B.put('e_past-exception',{id:'past-exception',type:'task',title:'Отдельное дело',start:next,end:B.add(next,1),seriesId:'past-series',seriesOn:day});
  B.boardData.move(B.boardData.get(current),'active');
  for(const link of [previous,current]){
    const card=B.boardData.get(link);
    assert.equal(card.id,current);assert.equal(card.lane,'active');assert.equal(card.on,next);
    assert.equal(card.ref,'past-exception');
  }
  assert.equal(B.boardData.all(next).filter(card=>card.id===current).length,1);
});

test('full month shows every scheduled item in its calendar day', () => {
  const {B,page}=linkedPlanner(), day=B.today(), next=B.add(day,1);
  B.$=()=>null;
  for(let i=1;i<=6;i++) B.put('e_event'+i,{id:'event'+i,title:'Событие '+i,start:day+'T09:15',end:day+'T10:45'});
  B.put('e_overnight',{id:'overnight',title:'Ночное занятие',start:day+'T22:10',end:next+'T01:20'});
  const render=()=>B.views.calendar.render('month');
  assert.match(render(),/Ещё 4/);
  B.acts.acFullMonth();
  const html=render();
  assert.doesNotMatch(html,/class="ac-more"|class="ac-week-plan"/);
  assert.equal((html.match(/<small class="ac-month-time">09:15–10:45/g)||[]).length,6);
  assert.match(html,/>С 22:10<\/small>/);
  assert.match(html,/>До 01:20<\/small>/);
  assert.equal(JSON.parse(page.localStorage.getItem('bamboo-calendar')).fullMonth,true);
  B.acts.acFullMonth();
  assert.match(render(),/Ещё 4/);
});

test('year overview shows all twelve months, leap days, and available dates', () => {
  const {B}=linkedPlanner();
  B.calendarView.selectDate('2028-02-28');
  B.put('e_leap',{id:'leap',title:'Событие',start:'2028-02-29',end:'2028-03-01'});
  const render=()=>B.views.calendar.render('year');
  const html=render();
  assert.equal((html.match(/class="ac-year-month"/g)||[]).length,12);
  assert.match(html,/Февраль, 29 дней/);
  assert.match(html,/Апрель, 30 дней/);
  assert.match(html,/Декабрь, 31 день/);
  assert.match(html,/data-d="2028-02-29"[^>]+записей: 1/);
  B.acts.acShift({dataset:{n:'1'}});
  assert.match(render(),/Февраль, 28 дней/);
  assert.doesNotMatch(render(),/data-d="2029-02-29"/);
  B.acts.acMonth({dataset:{d:'2029-02-01'}});
  assert.match(B.views.calendar.render(),/data-cal-mode="month"/);
});

test('«Когда-нибудь» сохраняет задачу и отдельное вхождение события, допускает отмену и переживает перезапуск',()=>{
  const {B}=linkedPlanner(), day=B.today(), next=B.add(day,1), C=B.calData;
  B.historyToast=(_,action)=>B.historyStep(action);B.closeSheet=()=>{};B.toast=()=>{};
  B.updTask=(id,fields)=>B.saveTask({...B.task(id),...fields});
  const task=B.newTask({id:'prepare',title:'Подготовка к ПР',due:day,time:'13:00',est:40,notes:'План',remind:{at:B.add(day,-1)+'T17:45'}});
  B.saveTask(task);
  const row={dataset:{k:'task',id:task.id,on:day,start:day+'T13:00',end:day+'T13:40'}};
  B.acts.acPark(row);
  assert.equal(B.task(task.id).due,'');assert.equal(B.task(task.id).time,'');
  assert.equal(B.task(task.id).notes,'План');assert.equal(B.task(task.id).est,40);
  assert.equal(B.task(task.id).postpones.length,1);
  B.acts.acPark(row);
  assert.equal(B.task(task.id).postpones.length,1);
  assert.equal(B.task(task.id).remind.at,'');
  B.undo();assert.equal(B.task(task.id).due,day);assert.equal(B.task(task.id).remind.at,task.remind.at);B.redo();
  const event={id:'lesson',type:'task',title:'Занятие',start:day+'T14:00',end:day+'T15:30',repeat:{freq:'daily'},
    attachments:['f1'],notes:'Материалы',alerts:[15]};
  B.put('e_lesson',event);C.toggle({...event,on:day});
  B.acts.acPark({dataset:{...event,k:'event',on:day}});
  assert.deepEqual(Array.from(B.get('e_lesson').skip),[day]);
  const [saved]=C.undatedEvents();
  assert.equal(saved.start,'');assert.equal(saved.end,'');assert.equal(saved.undatedSlot.start,event.start);
  assert.equal(saved.notes,event.notes);assert.equal(saved.seriesOn,day);assert.equal(saved.attachments[0],'f1');
  assert.equal(saved.alerts[0],15);assert.equal(saved.repeat,null);
  assert.equal(C.done({...saved,on:day}),true);assert.equal(C.occurrences(saved,day,next).length,0);
  assert.equal(B.calendarView.itemsBetween(day,day).length,0);
  assert.equal(B.calendarView.itemsBetween(next,next).filter(e=>e.id==='lesson').length,1);
  const restored=linkedPlanner().B;
  restored.importAll(JSON.parse(JSON.stringify(B.exportAll())));
  restored.acts.acUndatedToggle();
  const html=restored.views.calendar.render('day');
  assert.match(html,/Без даты · .*?>1<\/span>/);assert.match(html,/Выполненные · 1/);assert.match(html,/data-act="acUndatedPick" data-k="task" data-id="prepare"/);
  assert.equal(restored.calData.undatedEvents()[0].seriesId,'lesson');
  const parkedTask=restored.task(task.id);
  restored.saveTask({...parkedTask,due:next});
  assert.equal(restored.task(task.id).remind.at,day+'T17:45');
  restored.saveTask(restored.newTask({id:'independent',title:'Напоминание',remind:{at:next+'T08:00'}}));
  assert.equal(restored.task('independent').remind.at,next+'T08:00');
});

test('счётчик «Без даты» учитывает видимые незавершённые дела',()=>{
  const {B}=linkedPlanner({hidden:['other']});
  B.put('p_other',{id:'other',name:'Скрытые'});
  B.saveTask(B.newTask({id:'old',title:'Готовая задача',done:true}));
  B.saveTask(B.newTask({id:'hidden',title:'Скрытая задача',proj:'other'}));
  B.saveTask(B.newTask({id:'own',title:'Личная задача по ШАДу'}));
  B.put('e_own',{id:'own',title:'Личное событие по ШАДу',start:'',end:'',undatedSlot:{start:B.today(),end:B.add(B.today(),1)}});
  B.acts.acUndatedToggle();
  const html=B.views.calendar.render('day');
  assert.match(html,/Без даты · .*?>2<\/span>/);
  assert.match(html,/<h2 class="ac-undated-title">Когда-нибудь<\/h2>/);
  assert.doesNotMatch(html,/ШАД на неделю|Скрытая задача/);
  const [open,closed]=html.split('class="ac-undated-done"');
  assert.match(open,/Личная задача по ШАДу/);assert.match(open,/Личное событие по ШАДу/);
  assert.doesNotMatch(open,/Готовая задача/);
  assert.match(closed,/Выполненные · 1/);assert.match(closed,/Готовая задача/);
});
