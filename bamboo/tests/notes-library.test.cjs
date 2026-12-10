const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const {randomUUID} = require('node:crypto');

const copy = value => JSON.parse(JSON.stringify(value));

function client(storage = new Map(), planning = false){
  const noop = () => {};
  const shell = {addEventListener:noop};
  class LocalDate extends Date {
    constructor(...args){ super(...(args.length ? args : [2026, 11, 5, 15])); }
    static now(){ return +new LocalDate(); }
  }
  const page = {
    Date:LocalDate, crypto:{randomUUID}, location:{host:'example.test', hash:'#/today', search:''},
    innerWidth:1200, URLSearchParams, TextEncoder,
    document:{addEventListener:noop, querySelector:() => shell},
    matchMedia:() => ({matches:true, addEventListener:noop}),
    localStorage:{getItem:key => storage.get(key), setItem:(key, value) => storage.set(key, value)},
    addEventListener:noop, requestAnimationFrame:() => 1, setTimeout:noop, clearTimeout:noop, setInterval:noop
  };
  page.window = page;
  vm.createContext(page);
  const load = name => vm.runInContext(fs.readFileSync('bamboo/js/' + name + '.js', 'utf8'), page);
  load('shad-stage'); load('core'); load('notes-library');
  load('calendar-data');
  if (planning){
    load('ui'); load('day-plan'); load('today'); load('notes'); load('tasks'); load('calendar'); load('board-data');
  }
  return page.B;
}
const merge = (a,b) => a.importAll(copy(b.exportAll()));

test('daily folder starts with the first real entry and shows existing records before any write', () => {
  const B = client(new Map(), true), L = B.notesLibrary, date = B.today(), past = B.add(date, -1);
  const id = L.dayFolderId, key = 'libfolder_' + id;
  B.writeDailyNote(date, {base:B.dailyNote(date)}, ' ');
  B.writeTestNote(date, {base:B.testNote(date)}, 'Только тестирование');
  assert.equal(L.folder(id), null);
  assert.equal(B.get(key), undefined);

  B.editDay(past, day => { day.notebook = 'Существующая запись'; });
  assert.equal(L.folder(id).name, 'Записи дня');
  assert.equal(L.removeFolder(id), false);
  assert.match(B.views.notes.render(id), new RegExp(`data-act="dayNotes" data-d="${past}"`));
  assert.doesNotMatch(B.views.notes.render(id), /testDayNotes|Только тестирование/);
  B.writeDailyNote(past, {base:B.dailyNote(past)}, '');
  assert.ok(B.get(key));
  assert.equal(L.folderHasEntries(id), false);
  assert.equal(L.removeFolder(id), true);
  assert.equal(L.folder(id), null);
  B.writeDailyNote(date, {base:B.dailyNote(date)}, 'Запись дня');
  assert.equal(L.folder(id).id, id);
});

test('two first offline saves keep one daily folder and preserve its renamed caption', () => {
  const a = client(), b = client(), A = a.notesLibrary, B = b.notesLibrary, date = a.today();
  const id = A.dayFolderId;
  a.writeDailyNote(date, {base:a.dailyNote(date)}, {text:'С компьютера',html:'<h3>С компьютера</h3>'});
  A.renameFolder(id, 'Мой дневник');
  b.writeDailyNote(date, {base:b.dailyNote(date)}, 'С телефона');
  merge(a,b);
  merge(b,a);
  for (const other of [a,b]){
    const folders = other.notesLibrary.folders();
    assert.deepEqual(folders.map(f => `${f.id}/${f.name}`).join(''), id + '/Мой дневник');
    assert.equal(other.notesLibrary.removeFolder(id), false);
    assert.deepEqual([...other.dailyNoteDates()], [date]);
    assert.equal(other.dailyNote(date).versions, 2);
    assert.ok(other.dailyNote(date).parts.some(part => part.html === '<h3>С компьютера</h3>'));
    assert.ok(other.dailyNote(date).parts.some(part => part.text === 'С телефона'));
  }
});

test('library metadata backs up locally without rewriting the existing personal and test notes', () => {
  const storage = new Map(), B = client(storage), L = B.notesLibrary, date = B.today();
  B.writeDailyNote(date, {base:B.dailyNote(date)}, 'Личный дневник');
  B.writeTestNote(date, {base:B.testNote(date)}, 'Существующая запись теста');

  assert.equal(L.createNote({type:'unknown'}), null);
  assert.equal(L.createNote({type:'text', folderId:'invalid/id'}), null);
  assert.equal(L.createFolder('   '), null);
  const folder = L.createFolder(' Сайт ');
  const note = L.createNote({type:'text', title:'Формы', folderId:folder.id});
  assert.equal(L.removeFolder(folder.id), false);
  assert.equal(L.setTestFolder('missing'), false);
  assert.equal(L.setTestFolder(folder.id), true);
  assert.equal(L.testFolder().name, 'Сайт');
  const renamed = L.renameFolder(folder.id, 'Проверка сайта');
  assert.equal(renamed.id, folder.id);
  assert.equal(L.moveNote(note.id, null).folderId, null);
  assert.deepEqual([...L.notes(null)].map(entry => entry.id), [note.id]);

  assert.equal(L.removeFolder(folder.id), true);
  assert.equal(L.testFolder(), null);
  assert.equal(L.restoreFolder(folder.id).id, folder.id);
  assert.equal(L.testFolder().name, 'Проверка сайта');
  assert.equal(L.moveNote(note.id, folder.id).folderId, folder.id);
  B.persistLocal();
  const restored = client();
  merge(restored, B);
  for (const other of [client(storage), restored]){
    assert.equal(other.notesLibrary.testFolder().id, folder.id);
    assert.equal(other.notesLibrary.note(note.id).title, 'Формы');
    assert.equal(other.dailyNote(date).text, 'Личный дневник');
    assert.equal(other.testNote(date).text, 'Существующая запись теста');
  }
});

test('an offline folder deletion retains a concurrently moved and renamed note for recovery', () => {
  const a = client(), b = client(), A = a.notesLibrary, B = b.notesLibrary;
  const folder = A.createFolder('Проект'), note = A.createNote({type:'text'});
  merge(b,a);
  A.renameNote(note.id, 'Проверить главную');
  assert.equal(A.removeFolder(folder.id), true);
  B.renameFolder(folder.id, 'Рабочий проект');
  B.moveNote(note.id, folder.id);
  merge(a,b);
  merge(b,a);
  for (const L of [A,B]){
    assert.equal(L.folder(folder.id), null);
    assert.equal(L.note(note.id).title, 'Проверить главную');
    assert.equal(L.note(note.id).folderId, null);
    assert.equal(L.note(note.id).parentId, folder.id);
  }
  assert.equal(B.restoreFolder(folder.id).name, 'Рабочий проект');
  assert.equal(B.note(note.id).folderId, folder.id);
});

test('rich text protects formatted conflicts and independent metadata edits', () => {
  const a = client(), b = client(), A = a.notesLibrary, B = b.notesLibrary;
  const entry = A.createNote({type:'text', title:'Исходное имя'});
  const first = {base:A.readText(entry.id)};
  A.writeText(entry.id, first, 'Исходный текст');
  merge(b,a);
  const second = {base:B.readText(entry.id)};
  A.renameNote(entry.id, 'Новое имя');
  A.writeText(entry.id, first, {text:'Заголовок', html:'<h3>Заголовок</h3>'});
  B.writeText(entry.id, second, {text:'С телефона', html:'<p><strong>С телефона</strong></p>'});
  merge(b,a);
  const received = B.readText(entry.id);
  assert.equal(received.versions, 2);
  assert.equal(B.textPreviews([entry.id]).get(entry.id), received.text);
  assert.deepEqual(received.parts.map(part => part.html).sort().join(' '),
    '<h3>Заголовок</h3> <p><strong>С телефона</strong></p>');
  assert.equal(B.note(entry.id).title, 'Новое имя');
  const head = B.writeText(entry.id, {base:received}, 'Объединено');
  merge(a,b);
  assert.deepEqual(copy(A.readText(entry.id)), {text:'Объединено', heads:[head], versions:1});
  assert.equal(A.textPreviews([entry.id]).get(entry.id), 'Объединено');
  a.historyStep(() => A.removeNote(entry.id));
  assert.equal(A.readText(entry.id), null);
  assert.ok(a.undo());
  assert.equal(A.readText(entry.id).text, 'Объединено');
});

test('map writes independent nodes and cleans connected edges on deletion', () => {
  const a = client(), b = client(), A = a.notesLibrary, B = b.notesLibrary;
  const map = A.createNote({type:'map'});
  const node = (id,x) => ({id,x,y:5,w:240,h:136,z:1,text:id,html:`<p><strong>${id}</strong></p>`});
  const link = {id:'link', from:'first', to:'second'};
  assert.equal(A.updateMap(map.id, {nodes:[node('first',0),node('second',20)], edges:[link]}), true);
  merge(b,a);
  assert.equal(A.updateMap(map.id, {nodes:[node('first',60)]}), true);
  assert.equal(B.updateMap(map.id, {nodes:[node('second',80)]}), true);
  // Compare the independent geometry writes by moving just their changed documents.
  b.put('libmapnode_first', copy(a.get('libmapnode_first')));
  assert.deepEqual(copy(B.readMap(map.id)).nodes.map(({x}) => x), [60,80]);
  assert.equal(B.readMap(map.id).nodes[0].html, '<p><strong>first</strong></p>');
  assert.equal(B.updateMap(map.id, {nodes:[node('third',0)], edges:[{...link, to:'missing'}]}), false);
  assert.equal(B.readMap(map.id).nodes.length, 2);
  assert.equal(B.updateMap(map.id, {removeNodes:['first']}), true);
  assert.equal(B.readMap(map.id).edges.length, 0);
  assert.equal(b.get('libmapedge_link'), undefined);
  assert.ok(b.undo());
  assert.deepEqual(copy(B.readMap(map.id).edges), [link]);
});

test('brain dump conversion is idempotent and uses the existing calendar, today and board tasks', () => {
  const a = client(new Map(), true), b = client(), A = a.notesLibrary, B = b.notesLibrary;
  const note = A.createNote({type:'unload'}), date = a.today();
  const item = A.addDumpItem(note.id, {text:'Решить пример\nПроверить решение', html:'<p><strong>Решить пример</strong></p><p>Проверить решение</p>'});
  assert.equal(A.scheduleDumpItem(note.id, item.id, '2026-02-31', '09:00'), null);
  assert.equal(A.scheduleDumpItem(note.id, item.id, date, '25:00'), null);
  assert.equal(a.tasks().length, 0);
  merge(b,a);
  const task = A.scheduleDumpItem(note.id, item.id, date, '09:00');
  const retry = A.scheduleDumpItem(note.id, item.id, a.add(date, 1), '11:00');
  assert.equal(retry.id, task.id);
  assert.equal(retry.due, date);
  assert.equal(task.title, 'Решить пример');
  assert.equal(task.notes, 'Решить пример\nПроверить решение');
  assert.equal(A.dumpItems(note.id).length, 0);
  assert.ok(a.calendarView.itemsBetween(date,date).some(entry => entry.id === task.id && entry.start === date + 'T09:00'));
  assert.ok(a.boardData.all(date).some(entry => entry.ref === task.id));
  assert.match(a.views.today.render(), /Решить пример/);
  const other = B.scheduleDumpItem(note.id, item.id, date);
  assert.equal(other.id, task.id);
  merge(a,b);
  assert.equal(a.tasks().length, 1);
  a.delTask(task.id);
  assert.equal(a.tasks().length, 0);
  assert.equal(A.dumpItems(note.id).length, 0);
  assert.equal(A.scheduleDumpItem(note.id, item.id, date), null);
});

test('discarding a brain dump item removes its contents without affecting other entries', () => {
  const a = client(), A = a.notesLibrary;
  const note = A.createNote({type:'unload'});
  const item = A.addDumpItem(note.id, 'Первая запись');
  const keeper = A.addDumpItem(note.id, 'Оставить');
  A.writeDumpItem(note.id, item.id, {base:item}, {text:'Новый текст', html:'<h3>Новый текст</h3>'});
  assert.equal(A.removeDumpItem(note.id,item.id), true);
  assert.equal(A.dumpItem(note.id,item.id), null);
  assert.equal(A.dumpItems(note.id)[0].id, keeper.id);
  assert.doesNotMatch(JSON.stringify(a.exportAll()), /Первая запись|Новый текст/);
});

test('a saved brain dump opens as the same rich-text note without changing scheduled tasks or rewriting backups', () => {
  const B = client(), L = B.notesLibrary, folder = L.createFolder('Исследование');
  const note = L.createNote({type:'unload',title:'Перед семинаром',folderId:folder.id});
  const first = L.addDumpItem(note.id,{text:'Сверить данные',html:'<p><strong>Сверить данные</strong></p>'});
  const second = L.addDumpItem(note.id,'Записать вопросы');
  const task = L.scheduleDumpItem(note.id,first.id,B.today(),'13:00');
  const saved = copy(B.exportAll());
  const before = copy(L.readText(note.id));
  assert.equal(L.note(note.id).type,'text');
  assert.equal(L.note(note.id).title,'Перед семинаром');
  assert.equal(L.note(note.id).folderId,folder.id);
  assert.equal(before.text.includes('Сверить данные'),true);
  assert.equal(before.text.includes('Записать вопросы'),true);
  assert.ok(before.parts.some(part=>part.html?.includes('<strong>')));
  assert.equal(L.textPreviews([note.id]).get(note.id),before.text);
  assert.deepEqual(copy(B.exportAll()),saved);
  L.writeText(note.id,{base:before},{text:'Обе проверки отмечены'});
  B.importAll(saved);
  const reopened = client();
  reopened.importAll(copy(B.exportAll()));
  assert.equal(reopened.notesLibrary.readText(note.id).text,'Обе проверки отмечены');
  assert.equal(reopened.notesLibrary.notes(folder.id).length,1);
  assert.equal(reopened.get('libdumpitem_'+first.id).text,'Сверить данные');
  assert.equal(reopened.get('libdumpitem_'+second.id).text,'Записать вопросы');
  assert.deepEqual(copy(reopened.task(task.id)),copy(B.task(task.id)));
});
