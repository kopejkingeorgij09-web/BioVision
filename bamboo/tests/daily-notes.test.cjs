const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const {randomUUID} = require('node:crypto');

const source = fs.readFileSync('bamboo/js/core.js', 'utf8');
const copy = value => JSON.parse(JSON.stringify(value));

function client(storage = new Map()){
  const noop = () => {};
  const page = {
    crypto:{randomUUID},
    location:{host:'example.test'},
    document:{addEventListener:noop},
    localStorage:{getItem:key => storage.get(key), setItem:(key, value) => storage.set(key, value)},
    addEventListener:noop, requestAnimationFrame:() => 1, setTimeout:noop, clearTimeout:noop, setInterval:noop
  };
  page.window = page;
  vm.runInNewContext(source, page);
  return page.B;
}

test('personal notes retain literal legacy text and the time of the first write through format changes', () => {
  const B = client(), date = B.today(), first = Date.now();
  const text = '# Название\n**текст**';
  B.editDay(date, day => { day.notebook = text; day.notebookAt = first; });
  assert.deepEqual(copy(B.dailyNote(date)), {text, first, heads:[], versions:1});

  const edit = {base:B.dailyNote(date)};
  const html = '<p># Название</p><p><strong>**текст**</strong></p>';
  const richHead = B.writeDailyNote(date, edit, {text, html});
  assert.equal(B.dailyNote(date).html, html);
  assert.equal(B.dailyNote(date).heads[0], richHead);
  assert.equal(B.dailyNote(date).first, first);
  assert.equal(B.reviewDone(date), true);

  B.writeDailyNote(date, {base:B.dailyNote(date)}, text);
  assert.equal(B.dailyNote(date).html, html);
  const plainHead = B.writeDailyNote(date, edit, {text});
  assert.notEqual(plainHead, richHead);
  assert.equal(B.dailyNote(date).html, undefined);
  assert.equal(B.dailyNote(date).first, first);
  assert.equal(B.day(date).notebook, text);
});

test('daily history joins legacy and current dates once, excluding empty and testing entries', () => {
  const B = client(), today = B.today();
  const legacy = B.add(today, -1), testing = B.add(today, -2), blank = B.add(today, -3);
  B.editDay(legacy, day => { day.notebook = 'Запись из прошлого'; });
  B.editDay(blank, day => { day.notebook = '  '; });
  B.writeDailyNote(today, {base:B.dailyNote(today)}, {text:'Сегодня',html:'<h3>Сегодня</h3>'});
  B.writeTestNote(testing, {base:B.testNote(testing)}, 'Только журнал тестирования');
  assert.deepEqual([...B.dailyNoteDates()], [today, legacy]);

  B.writeDailyNote(legacy, {base:B.dailyNote(legacy)}, 'Прежняя запись с правкой');
  assert.deepEqual([...B.dailyNoteDates()], [today, legacy]);
  assert.ok(B.reviewDone(legacy));
  B.writeDailyNote(legacy, {base:B.dailyNote(legacy)}, '');
  assert.deepEqual([...B.dailyNoteDates()], [today]);
  assert.equal(B.day(legacy).notebook, 'Запись из прошлого');
  assert.equal(B.dailyNote(legacy).text, '');
  assert.deepEqual([...B.testNoteDates()], [testing]);
});

test('testing history is separate by date and from the personal notes persisted on the same day', () => {
  const storage = new Map(), B = client(storage), today = B.today(), yesterday = B.add(today, -1);
  B.writeDailyNote(yesterday, {base:B.dailyNote(yesterday)}, 'Личное');
  B.writeTestNote(today, {base:B.testNote(today)}, '  ');
  assert.deepEqual([...B.testNoteDates()], []);
  assert.equal(B.list('testnote_').length, 0);

  const testNote = {text:'Кнопка входа', html:'<h3>Кнопка <a href="https://example.com/">входа</a></h3>'};
  B.writeTestNote(today, {base:B.testNote(today)}, testNote);
  B.writeTestNote(yesterday, {base:B.testNote(yesterday)}, 'Проверил расписание');
  B.put('testnote_imported', {date:'2026-11-40', id:'imported', text:'Дата вне календаря'});
  assert.deepEqual([...B.testNoteDates()], [today, yesterday]);
  assert.equal(B.dailyNote(today).text, '');
  assert.equal(B.reviewDone(today), false);

  B.persistLocal();
  const fromBackup = client();
  fromBackup.importAll(copy(B.exportAll()));
  for (const restored of [client(storage), fromBackup]){
    assert.equal(restored.dailyNote(yesterday).text, 'Личное');
    assert.equal(restored.testNote(yesterday).text, 'Проверил расписание');
    assert.equal(restored.testNote(today).html, testNote.html);
  }
  B.writeTestNote(yesterday, {base:B.testNote(yesterday)}, {text:''});
  assert.deepEqual([...B.testNoteDates()], [today]);
  assert.equal(B.testNote(yesterday).text, '');
  assert.equal(B.dailyNote(yesterday).text, 'Личное');
});

test('concurrent testing edits preserve formatting per revision until a merged edit replaces them', () => {
  const first = client(), second = client(), date = first.today();
  const initial = {text:'Проверка', html:'<p><b>Проверка</b></p>'};
  const firstEdit = {base:first.testNote(date)};
  first.writeTestNote(date, firstEdit, initial);
  second.importAll(copy(first.exportAll()));
  const secondEdit = {base:second.testNote(date)};

  const formatted = {text:'Проверка', html:'<h3>Проверка</h3>'};
  const plain = {text:'Проверка'};
  first.writeTestNote(date, firstEdit, formatted);
  second.writeTestNote(date, secondEdit, plain);
  second.importAll(copy(first.exportAll()));
  const note = second.testNote(date);
  assert.equal(note.versions, 2);
  assert.equal(note.html, undefined);
  assert.equal(note.text, 'Проверка\n\nПроверка');
  assert.ok(note.parts.some(part => part.html === formatted.html));
  assert.ok(note.parts.some(part => part.html === undefined));

  const merged = {text:'Проверка пройдена', html:'<p><b>Проверка</b> пройдена</p>'};
  const mergedHead = second.writeTestNote(date, {base:note}, merged);
  first.importAll(copy(second.exportAll()));
  assert.equal(first.testNote(date).versions, 1);
  assert.deepEqual([...first.testNote(date).heads], [mergedHead]);
  assert.equal(first.testNote(date).html, merged.html);
});
