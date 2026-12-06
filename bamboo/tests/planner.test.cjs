const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function planner(width = 390) {
  const noop = () => {};
  const data = new Map();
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
  vm.createContext(page);
  function load(name) { vm.runInContext(fs.readFileSync('bamboo/js/' + name + '.js','utf8'),page); }
  load('shad-stage'); load('core');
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

test('testing opens its own editor and restores formatted notes when choosing from history', () => {
  const {B, page} = planner();
  const sheet = noteSheet({B, page});
  const today = B.today(), yesterday = B.add(today, -1);
  const html = '<h3>Проверил сайт</h3>';
  B.writeTestNote(yesterday, {base:B.testNote(yesterday)}, {text:'Проверил сайт', html});
  B.editDay(yesterday, day => { day.notebook = 'Личное'; });
  sheet.open(today, 'testDayNotes');
  assert.match(sheet.markup, /Журнал тестирования/);
  assert.equal(sheet.note.text, '');
  assert.deepEqual(sheet.history.options.map(option => option.value), ['', yesterday]);
  sheet.select(yesterday, sheet.history);
  assert.equal(sheet.date.value, yesterday);
  assert.equal(sheet.note.html, html);
  const editedHtml = '<h3>Проверил <strong>сайт</strong></h3>';
  sheet.edit('Проверил сайт', editedHtml);
  assert.equal(B.testNote(yesterday).html, editedHtml);
  assert.equal(B.dailyNote(yesterday).text, 'Личное');
  assert.equal(B.testNote(today).text, '');
  assert.match(B.views.today.render(), /data-act="testNotes"/);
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

test('SHAD stage and placement survive backup round trip and legacy import', () => {
  const {B} = planner();
  const mark = {s:2,o:{h:{date:'2026-11-21'}}};
  B.shadRestore(1,mark);
  const copy = JSON.parse(JSON.stringify(B.exportAll()));
  const dest = planner().B;
  dest.importAll(copy);
  dest.importAll({app:'bamboo',docs:{}});
  assert.deepEqual(dest.shad.marks[1],mark);
});

for (const width of [390,1440]) test('weekly SHAD placement opens from Today at width ' + width, () => {
  const {B,page} = planner(width);
  const date = B.today();
  B.shad.plan = [{n:1,w:{date},wk:B.weekStart(date),t:'Матан'}, {n:2,w:{date},wp:true,wk:B.weekStart(date),t:'Уже назначен'}];
  const visits = [];
  B.calendarView = {selectDate(day){ visits.push(day); }};
  let html;
  B.sheet = value => { html = value; };
  page.location.hash = '#/today';
  B.acts.openWeekPool();
  assert.equal(page.location.hash,'#/today');
  assert.deepEqual(visits,[date]);
  assert.match(html,/Матан/);
  assert.doesNotMatch(html,/Уже назначен/);
  assert.match(html,/data-act="acShadPick" data-id="1" data-part="web"/);
});

test('cloud status includes pending SHAD writes until acknowledgement', async () => {
  const {B,page} = planner();
  let confirmWrite;
  const db = {
    doc: () => ({set: () => new Promise(resolve => { confirmWrite = resolve; })}),
    collection: () => ({onSnapshot() {}})
  };
  page.BVAUTH = {ready: Promise.resolve({role:'admin'})};
  page.claude = {use: async () => db};
  await B.connect();
  const saving = B.setShadStage(1,2);
  assert.equal(B.shadPending(1),true);
  assert.equal(B.sync.mode,'pending');
  confirmWrite();
  await saving;
  assert.equal(B.shadPending(1),false);
  assert.equal(B.sync.mode,'cloud');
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

test('restoring prior trackers preserves history and its experience without tracker views', () => {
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
  assert.equal(restored.habitVal({auto:'sport'},day),1);
  assert.equal(restored.calc().days[day].p.habits,2*restored.XP.habit);
  assert.equal(restored.calc().days[day].xp,original.calc().days[day].xp);
  assert.equal(restored.calc().best,1);
  assert.equal(restored.calc().xpAll,original.calc().xpAll);
  assert.equal(restored.calc().total,original.calc().total);
  assert.equal(restored.get('b_saved').notes[0].t,'Цитата');
  assert.equal(restored.views.habits,undefined);
  assert.equal(restored.views.read,undefined);
});

test('a gym series records only the completed occurrence in the workout tracker', () => {
  const {B, page} = planner();
  page.TextEncoder = TextEncoder;
  page.URLSearchParams = URLSearchParams;
  vm.runInContext(fs.readFileSync('bamboo/js/calendar-data.js', 'utf8'), page);
  const C = B.calData, habit = {auto:'sport'};
  const event = {id:'gym-series', title:'Зал · силовая тренировка',
    start:'2026-11-18T14:20', end:'2026-11-18T16:05', repeat:{freq:'weekly',every:1}};
  const [first, next] = C.occurrences(event,'2026-11-18','2026-11-25');

  assert.equal(C.isTask(first),true);
  assert.equal(C.isTask({...first,type:'event'}),false);
  C.toggle(first);
  assert.equal(C.done(first),true);
  assert.equal(C.done(next),false);
  assert.equal(B.habitVal(habit,first.on),1);
  assert.equal(B.habitVal(habit,next.on),0);
  assert.equal(B.exportAll().docs['w_cal_gym-series_2026-11-18'].type,'gym');

  const moved = {...first,id:'gym-moved',start:'2026-11-19T18:00',end:'2026-11-19T19:45',repeat:null,on:'2026-11-19'};
  C.moveCompletions(event,moved,first.on,1,true);
  assert.equal(C.done(first),false);
  assert.equal(C.done(moved),true);
  assert.equal(B.habitVal(habit,moved.on),1);
  B.put('w_manual',{id:'manual',date:moved.on});
  C.toggle(moved);
  assert.equal(C.done(moved),false);
  assert.equal(B.habitVal(habit,moved.on),1);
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

test('Notes replaces Tasks in both navigation menus while old calendar and study links still open', () => {
  const {B, page} = planner();
  const stub = () => ({innerHTML: '', className: '', title: '', textContent: '', value: '', hidden: true, style: {}, scrollHeight: 24,
    classList: {add() {}, remove() {}, toggle() {}}, addEventListener: () => {}, querySelector: () => stub(), querySelectorAll: () => [], contains: () => false});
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
  B.shadPlanView = () => '<section>Темы ШАДа</section>';
  vm.runInContext(fs.readFileSync('bamboo/js/app.js', 'utf8'), page);

  assert.equal(B.views.tasks, undefined);
  for (const [legacy, canonical, content] of [
    ['#/tasks/calendar','#/calendar',/class="ac-toolbar"/],
    ['#/tasks/calendar/day','#/calendar/day',/data-cal-mode="day"/],
    ['#/tasks/week','#/calendar/week',/data-cal-mode="week"/],
    ['#/tasks/month','#/calendar/month',/data-cal-mode="month"/],
    ['#/tasks/plan','#/study/shad',/Темы ШАДа/],
    ['#/tasks/alberts','#/study/shad',/Темы ШАДа/],
    ['#/study/alberts','#/study/shad',/Темы ШАДа/],
    ['#/habits/history','#/today',/<h1>Сегодня<\/h1>/],
    ['#/read/book','#/notes',/<h1>Заметки<\/h1>/],
    ['#/notes','#/notes',/<h1>Заметки<\/h1>/]
  ]){
    page.location.hash = legacy;
    B.render(true);
    assert.equal(page.location.hash, canonical);
    assert.match(getEl('main').innerHTML, content);
  }
  for (const id of ['side', 'bottom']){
    const menu = getEl(id).innerHTML;
    assert.doesNotMatch(menu, /href="#\/(?:tasks|read|habits)/);
    const notes = menu.indexOf('href="#/notes"'), calendar = menu.indexOf('href="#/calendar"'), board = menu.indexOf('href="#/board"');
    assert.ok(notes > -1 && calendar > notes && board > calendar);
  }
  assert.equal((getEl('bottom').innerHTML.match(/class="bn\b/g) || []).length,5);
  let more;
  B.sheet = html => { more = html; };
  B.acts.more();
  assert.deepEqual([...more.matchAll(/href="#\/([^"]+)"/g)].map(match=>match[1]), ['sport','stats','search','settings']);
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

function linkedPlanner({hidden} = {}) {
  const {B,page}=planner();
  if (hidden) page.localStorage.setItem('bamboo-calendar',JSON.stringify({hidden}));
  Object.assign(page,{TextEncoder,URLSearchParams});
  page.document.querySelector=()=>null;
  for (const name of ['calendar-data','calendar','board-data','board','focus'])
    vm.runInContext(fs.readFileSync('bamboo/js/'+name+'.js','utf8'),page);
  return {B,page};
}

test('Today preserves the saved crown and manual focus choices without bonus experience for extra tasks',()=>{
  const {B}=linkedPlanner(), date=B.today();
  for (const [id,pri] of [['crown',4],['first',2],['second',2],['manual',4]]){
    B.saveTask(B.newTask({id,title:'Одинаковое название',due:date,pri}));
  }
  B.editDay(date,day=>{day.top=['crown']; day.focusExtras=['task:manual'];});
  const chosen=()=>[...B.views.today.render().matchAll(/data-focus-card="([^"]+)" data-focus-role="(main|extra)"/g)]
    .map(match=>[match[1],match[2]]);
  assert.deepEqual(chosen(),[['task:crown','main'],['task:manual','extra'],['task:first','extra']]);
  B.acts.todayFocusRemove({dataset:{id:'task:manual',d:date}});
  assert.deepEqual(chosen(),[['task:crown','main'],['task:first','extra'],['task:second','extra']]);

  let submit;
  const error={hidden:true};
  const form={elements:{main:{value:'task:second'},extra1:{value:'task:second'},extra2:{value:''}},
    querySelector:()=>error,addEventListener:(_,fn)=>{submit=fn;}};
  B.sheet=()=>{};
  B.closeSheet=()=>{};
  B.$=()=>form;
  B.acts.todayFocusConfigure();
  submit({preventDefault(){},currentTarget:form});
  assert.match(error.textContent,/разные дела/);
  form.elements.extra1.value='task:manual';
  form.elements.extra2.value='task:first';
  submit({preventDefault(){},currentTarget:form});
  assert.deepEqual(chosen(),[['task:second','main'],['task:manual','extra'],['task:first','extra']]);
  B.setDone(B.task('manual'),true);
  assert.equal(B.calc().days[date].p.tasks,B.XP.task);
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
  assert.match(html,/<time>09:30<\/time>/);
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
  assert.equal(B.today(),'2026-11-22');
  now=+new Date(2026,10,22,19);
  B.put('wk_'+week,{change:'Итоги уже записаны'});
  B.views.today.mount();
  assert.equal(slot.hidden,true);
  assert.doesNotMatch(B.views.today.render(),/Подведи итоги недели/);
});

function sportPlanner(){
  const {B,page}=linkedPlanner();
  B.historyToast = (_,action) => B.historyStep(action);
  vm.runInContext(fs.readFileSync('bamboo/js/sport.js','utf8'),page);
  return B;
}

test('training month ignores old gym schedules, preserves actuals and colors only explicit missed plans red', () => {
  const B=sportPlanner(), today=B.today(), past=B.add(today,-2), other=B.add(today,-1), future=B.add(today,1);
  const legacy={id:'legacy',date:other,type:'gym',note:'Старая запись',ex:[{name:'Приседания',sets:[{r:8,w:40}]}]};
  B.put('e_gym',{id:'gym',title:'Зал',activity:'gym',type:'task',start:past,end:B.add(past,1),repeat:{freq:'daily',every:1}});
  B.put('w_legacy',legacy);
  const cell = day => B.views.sport.render(today.slice(0,7)).match(new RegExp('<button[^>]+data-d="'+day+'"[^>]*>'))?.[0];
  assert.doesNotMatch(cell(past),/data-sport-state/);
  assert.doesNotMatch(cell(today),/data-sport-state/);
  assert.doesNotMatch(cell(future),/data-sport-state/);
  assert.match(cell(other),/data-sport-state="done"/);
  assert.match(B.views.sport.render(other),/Старая запись|Приседания/);
  assert.doesNotMatch(B.views.sport.render(other),/data-act="sportPlanDay"/);
  const plan=day=>B.acts.sportPlanDay({dataset:{d:day}});
  plan(past); plan(today); plan(future); plan(other);
  assert.equal(B.calData.events().filter(event=>event.sportPlan).length,3);
  assert.match(cell(past),/data-sport-state="missed"/);
  assert.match(cell(today),/data-sport-state="planned"/);
  assert.match(cell(future),/data-sport-state="planned"/);
  assert.doesNotMatch(B.views.sport.render(future),/data-in="sportEntry"|data-act="sportMarkDone"/);
  const pending=B.calData.events().find(event=>event.sportPlan && event.start===future);
  B.acts.sportCancelPlan({dataset:{d:future,id:pending.id}});
  assert.doesNotMatch(cell(future),/data-sport-state/);
  assert.deepEqual(B.get('w_legacy'),legacy);
});

test('explicit training uses the shared calendar workout key and moving its plan preserves the original actual', () => {
  const B=sportPlanner(), C=B.calData, today=B.today(), tomorrow=B.add(today,1);
  B.acts.sportPlanDay({dataset:{d:today}});
  const plan=C.events()[0], item={...plan,on:today}, id='cal_'+plan.id+'_'+today;
  assert.equal(plan.type,'task');
  assert.equal(B.calendarView.plannerEventDays(today,today,()=>true).get(today)[0].id,plan.id);
  B.acts.sportMarkDone({dataset:{d:today}});
  assert.equal(B.workouts().length,1);
  assert.equal(C.done(item),true);
  assert.equal(B.get('w_'+id).calendarId,plan.id);
  B.inputs.sportNoteOld({dataset:{id},value:'Бег и растяжка'});
  B.acts.sportCancelPlan({dataset:{d:today,id:plan.id}});
  assert.equal(B.get('e_'+plan.id),plan);
  assert.doesNotMatch(B.views.sport.render(today),/data-act="sportCancelPlan"|data-act="sportShowMove"/);

  B.calendarView.movePlannerEvent({...item,k:'event'},today,tomorrow);
  const moved={...B.get('e_'+plan.id),on:tomorrow};
  assert.equal(moved.start,tomorrow);
  assert.equal(C.toggle(moved),false);
  assert.equal(C.done(moved),false);
  assert.equal(B.workouts().length,1);
  assert.equal(B.get('w_'+id).date,today);
  assert.equal(B.get('w_'+id).note,'Бег и растяжка');

  const split = {...plan,id:'same-day-occurrence',on:today};
  C.moveCompletions(plan,split,today,0,true);
  assert.equal(B.workouts().length,1);
  assert.equal(C.workout(split).date,today);
  assert.equal(C.workout(split).note,'Бег и растяжка');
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
    for (const id of ['vacuum','packing','travel']){
      assert.match(html,new RegExp('data-id="'+id+'"'));
      assert.doesNotMatch(html,new RegExp('data-act="acToggleTask" data-id="'+id+'"'));
    }
    for(const id of ['gym','practice','errand']) assert.match(html,new RegExp('data-act="acToggleTask" data-id="'+id+'"'));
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

test('today board includes checkable slots, SHAD and live tasks in planner order', () => {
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
  B.shad.plan=[
    {n:1,t:'Линал',wp:true,hp:true,w:{date:day},h:{date:day,from:'09:30'}},
    {n:2,t:'Без дня',w:{date:day},wk:B.weekStart(day)}, {n:3,t:'Позже',w:{date:tomorrow},wp:true}];
  B.phx.dl={normal:{id:'normal',due:day,title:'Только просмотр'},mirror:{id:'mirror',due:day,shad:1,title:'Основное ДЗ'},elsewhere:{id:'elsewhere',due:day,shad:3,title:'Срок сдачи'},fix:{id:'fix',due:day,shad:1,fix:true,title:'Пересдача'}};
  const ids=()=>Array.from(B.boardData.all(),c=>c.id);
  assert.deepEqual(ids(),['event:slot:single','task:Первая','task:Вторая','shad:web:1','phagi:elsewhere','phagi:fix','shad:hw:1','task:Обед','event:py:'+day]);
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
  B.shad.plan=[{n:4,t:'Непрерывность',wp:true,hp:true,w:{date:day},h:{date:day}}];
  B.shad.marks[4]={s:3,at:stamp};
  const archive=()=>Array.from(B.boardData.completed(),x=>[x.title,x.day]);
  assert.deepEqual(archive(),[['Зал',prev],['Непрерывность',''],['Непрерывность','']]);
  B.boardData.move(B.boardData.get('shad:hw:4'),'active');
  assert.equal(B.boardData.completed().filter(x=>x.title==='Непрерывность').length,1);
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

test('SHAD webinar and homework keep independent completion dates in both clients', async () => {
  const {B,page}=linkedPlanner(), day=B.today(), next=B.add(day,1);
  B.shad.plan=[{n:35,t:'Матанализ',wp:true,w:{date:day},hp:true,h:{date:next}}];
  await B.setShadStage(35,2);
  const w=B.shad.marks[35].at, h=+B.parse(next);
  const ext=page.ShadStages.change(B.shad.marks[35],3,h);
  assert.equal(page.ShadStages.completionTimes(ext).web,w);
  assert.equal(page.ShadStages.completionTimes(ext).hw,h);
  B.shad.marks[35]={...ext,note:'Решил заново'};
  const dates=()=>Object.fromEntries(Array.from(B.boardData.completed(),c=>[c.part,c.day]));
  assert.deepEqual(dates(),{hw:next,web:day});
  const externalReset=page.ShadStages.change(ext,1,h+100);
  assert(!externalReset.completed.web && !externalReset.completed.hw);
  B.shad.marks[35]=externalReset;assert.deepEqual(dates(),{});
  B.shad.marks[35]={...externalReset,s:3,at:h+200};
  assert.deepEqual(dates(),{web:'',hw:''}); // Older app wrote a new stage without completion timestamps.
});

test('two devices completing the same Pomodoro phase contribute one session', () => {
  const {B,page}=linkedPlanner();
  const start=page.Date.now(),total=60000;
  const t={id:'work',phase:'work',mode:'pomo',running:true,left:total,total,until:start+total};
  const put=(id,parent,at,timer)=>B.put('focusop_'+id,{id,parent,at,timer},false,true);
  put('work','',start,t);
  put('pause2','work',start+10000,{...t,running:false,left:50000});
  put('pause1','work',start+10000,{...t,running:false,left:50000});
  put('resume','pause1',start+30000,{...t,until:start+80000});
  assert.equal(B.focus.sessions(start+60000).length,0);
  assert.equal(B.focus.sessions(start+80000).length,1);
  put('break2','resume',start+82000,{...t,id:'b2',phase:'break',until:start+900000});
  put('break1','resume',start+81500,{...t,id:'b1',phase:'break',until:start+900000});
  assert.equal(B.focus.current().id,'break1');
  assert.equal(B.focus.sessions(start+1000000).length,1);
  assert.equal(B.focus.activity(B.today()).length,4);
});

test('weekly export compares the same weekdays and keeps the daily notebook private', () => {
  const {B,page}=linkedPlanner();
  B.calendarView.itemsBetween=()=>[];
  B.setCfg({start:'2026-11-01'});
  B.put('h_lang',{id:'lang',kind:'daily',name:'Язык',created:'2026-11-01'});
  const from=B.weekStart(B.today()),prior=B.add(from,-7);
  const note='Дневник '.repeat(1100);
  B.saveDay(prior,{notebook:note,read:[{min:25}],h:{lang:.5}});
  const date=new page.Date(prior+'T13:00:00').getTime();
  B.put('b_one',{id:'one',title:'Книга',notes:[{at:date,k:'q',t:'Цитата недели'}]});
  B.saveTask(B.newTask({id:'late',title:'Позднее завершение',due:prior,done:true,doneAt:page.Date.now()}));
  vm.runInContext(fs.readFileSync('bamboo/js/stats.js','utf8'),page);
  const report=week=>{const text=B.weekPrompt(week,null);return JSON.parse(text.slice(text.indexOf('{')));};
  const now=report(from),past=report(prior);
  assert.equal(now.индекс.дней,3);
  assert.equal(now.предыдущая_неделя.дней,3);
  assert.equal(now.предыдущая_неделя.балл,12);
  assert.ok(!JSON.stringify(past).includes(note));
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

test('pre-existing detached occurrences resolve both focus links and count each original session once',()=>{
  const {B,page}=linkedPlanner(), day=B.today(), next=B.add(day,1);
  const previous='event:past-series:'+day, current='event:past-exception:single';
  B.put('e_past-series',{id:'past-series',type:'task',title:'Серия',start:day,end:next,repeat:{freq:'daily'},skip:[day]});
  B.put('e_past-exception',{id:'past-exception',type:'task',title:'Отдельное дело',start:next,end:B.add(next,1),seriesId:'past-series',seriesOn:day});
  B.boardData.move(B.boardData.get(current),'active');
  const start=page.Date.now()-60*60000;
  for(const [i,card] of [previous,current].entries()){
    const id='legacy-'+i,at=start+i*20*60000,total=10*60000;
    B.put('focusop_'+id,{id,parent:i?'legacy-0':'',at,timer:{id,phase:'work',card,title:'Историческое название',running:true,total,until:at+total}});
  }
  for(const link of [previous,current]){
    const card=B.boardData.get(link);
    assert.equal(card.id,current);assert.equal(card.lane,'active');assert.equal(card.on,next);
    assert.equal(card.ref,'past-exception');
  }
  assert.equal(B.boardData.all(next).filter(card=>card.id===current).length,1);
  assert.deepEqual(Array.from(B.focus.timeByCard(),([id,ms])=>[id,ms]),[[current,20*60000]]);
  assert.deepEqual(Array.from(B.focus.sessions(),s=>[s.card,s.minutes]),[[previous,10],[current,10]]);
});

test('full month shows every scheduled item and the unassigned items for each week', () => {
  const {B,page}=linkedPlanner(), day=B.today(), next=B.add(day,1), week=B.weekStart(day);
  B.$=()=>null;
  for(let i=1;i<=6;i++) B.put('e_event'+i,{id:'event'+i,title:'Событие '+i,start:day+'T09:15',end:day+'T10:45'});
  B.put('e_overnight',{id:'overnight',title:'Ночное занятие',start:day+'T22:10',end:next+'T01:20'});
  B.shad.plan=[
    {n:17,t:'Вебинар без дня',w:{date:day},wk:week},
    {n:18,t:'Следующая неделя',h:{date:B.add(day,7)},hk:B.add(week,7)},
    {n:19,t:'Отложено',w:{date:day,someday:true},wk:week}
  ];
  const render=()=>B.views.calendar.render('month');
  assert.match(render(),/Ещё 4/);
  B.acts.acFullMonth();
  const html=render();
  assert.doesNotMatch(html,/class="ac-more"/);
  assert.equal((html.match(/<small class="ac-month-time">09:15–10:45/g)||[]).length,6);
  assert.match(html,/>С 22:10<\/small>/);
  assert.match(html,/>До 01:20<\/small>/);
  const plans=new Map(Array.from(html.matchAll(/class="ac-week-plan" data-week="([^"]+)"[^>]*>([\s\S]*?)<\/section>/g),m=>[m[1],m[2]]));
  assert.equal(plans.size,6);
  assert.match(plans.get(week),/Вебинар без дня/);
  assert.doesNotMatch(plans.get(week),/Следующая неделя|Отложено/);
  assert.match(plans.get(B.add(week,7)),/Следующая неделя/);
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
  const {B}=linkedPlanner({hidden:['@shad']}), day=B.today(), next=B.add(day,1), C=B.calData;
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
  const restored=linkedPlanner({hidden:['@shad']}).B;
  restored.importAll(JSON.parse(JSON.stringify(B.exportAll())));
  restored.acts.acShadToggle();
  const html=restored.views.calendar.render('day');
  assert.match(html,/Когда-нибудь · 1/);assert.match(html,/Выполненные · 1/);assert.match(html,/data-act="acUndatedPick" data-k="task" data-id="prepare"/);
  assert.equal(restored.calData.undatedEvents()[0].seriesId,'lesson');
  const parkedTask=restored.task(task.id);
  restored.saveTask({...parkedTask,due:next});
  assert.equal(restored.task(task.id).remind.at,day+'T17:45');
  restored.saveTask(restored.newTask({id:'independent',title:'Напоминание',remind:{at:next+'T08:00'}}));
  assert.equal(restored.task('independent').remind.at,next+'T08:00');
});

test('счётчик «Без даты» учитывает видимые незавершённые дела и раздельные стадии веба и ДЗ',()=>{
  const {B}=linkedPlanner({hidden:['other']});
  B.put('p_other',{id:'other',name:'Скрытые'});
  B.saveTask(B.newTask({id:'old',title:'Готовая задача',done:true}));
  B.saveTask(B.newTask({id:'hidden',title:'Скрытая задача',proj:'other'}));
  B.shad.plan=[{n:20,t:'Прошёл веб',w:{someday:true},h:{someday:true}},
    {n:21,t:'Готовы оба',w:{someday:true},h:{someday:true}},
    {n:22,t:'Неделя',w:{date:B.today()},wk:B.weekStart(B.today())}];
  B.shad.marks={20:{s:2},21:{s:3}};
  B.acts.acShadToggle();
  const html=B.views.calendar.render('day');
  assert.match(html,/Когда-нибудь · 1/);assert.match(html,/ШАД на неделю · 1/);
  const [open,closed]=html.split('class="ac-undated-done"');
  assert.match(open,/data-id="20" data-part="hw"/);assert.doesNotMatch(open,/data-id="20" data-part="web"|Готовая задача|Готовы оба/);
  assert.match(closed,/Выполненные · 4/);assert.match(closed,/Готовая задача/);assert.doesNotMatch(html,/Скрытая задача/);
});
