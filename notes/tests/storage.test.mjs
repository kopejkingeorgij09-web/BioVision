import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeNote } from '../js/merge.js';
import { exportBackup, incomingBackupFile, prepareImport, readBackup } from '../js/backup.js';
import { phagiStudent } from '../js/phagi-policy.js';

const uuid = () => crypto.randomUUID();
const stroke = (id, x) => ({ id, points: [[x, x, .5]] });
const sheet = strokes => ({ id: 'sheet', texts: [], strokes });
const note = data => ({ id: uuid(), library: 'local', data: { kind: 'pages', title: 'Тест', pages: [sheet([])], ...data } });
const file = () => ({ id: uuid(), name: 'Поле.pdf', mime: 'application/pdf' });

test('three-way merge preserves reordered pages, independent insertions and erasures', () => {
  const a = sheet([stroke('s', 1), stroke('t', 2)]);
  const b = { id: 'b' }, c = { id: 'c' }, added = { id: 'extra' };
  const result = mergeNote({ pages: [a, b, c] },
    { pages: [c, { ...a, strokes: [stroke('s', 1)] }, b] },
    { pages: [a, added, b, { ...c, title: 'remote' }] });
  assert.equal(result.conflict, false);
  assert.deepEqual(result.data.pages, [{ ...c, title: 'remote' }, sheet([stroke('s', 1)]), added, b]);
});

test('incompatible edits on the same geometry or delete versus editing are marked for a copy', () => {
  const base = { strokes: [stroke('s', 1)] };
  assert.equal(mergeNote(base, { strokes: [stroke('s', 2)] }, { strokes: [stroke('s', 3)] }).conflict, true);
  assert.equal(mergeNote(base, { strokes: [] }, { strokes: [stroke('s', 3)] }).conflict, true);
});

test('restored attachments can be stored independently of the selected archive file', async () => {
  const attachment = file();
  const content = new Uint8Array(1024 * 1024 + 17);
  content[0] = 8;
  content[content.length - 1] = 31;
  const item = note({ attachments: [attachment] });
  const backup = await exportBackup([item], () => new Blob([content]));
  const slices = new WeakSet();
  const selectedFile = {
    size: backup.blob.size,
    slice(...args) {
      const part = backup.blob.slice(...args);
      slices.add(part);
      return part;
    },
  };
  const { files: [restored] } = await readBackup(selectedFile);
  // WebKit can persist the entire selected file for each File.slice in IndexedDB.
  assert.equal(slices.has(restored.blob), false);
  assert.equal(restored.blob.type, attachment.mime);
  assert.deepEqual(new Uint8Array(await restored.blob.arrayBuffer()), content);
});

test('valid legacy .polya bytes restore and corrupted payloads of equal length are rejected', async () => {
  const source = file();
  const item = note({ attachments: [source] });
  const header = { format: 'polya-backup', version: 1, items: [item], files: [{ ...source, size: 3, offset: 0 }] };
  const bytes = new TextEncoder().encode(JSON.stringify(header));
  const legacy = new Blob(['POLYA1\n', String(bytes.length).padStart(12, '0'), bytes, '123']);
  assert.equal(await (await readBackup(legacy)).files[0].blob.text(), '123');
  const { blob } = await exportBackup([item], () => new Blob(['456']));
  const corrupt = new Blob([blob.slice(0, -1), '9']);
  await assert.rejects(() => readBackup(corrupt), /повреждено/);
});

test('external import validates a split signature and rejects unrelated streams without waiting for the whole file', async () => {
  const { blob } = await exportBackup([note({})], () => {});
  const chunks = [await blob.slice(0, 3).bytes(), await blob.slice(3).bytes()];
  const response = new Response(new ReadableStream({
    pull(controller) {
      if (chunks.length) controller.enqueue(chunks.shift());
      else controller.close();
    },
  }));
  const file = await incomingBackupFile(response, 'Тест.polya');
  assert.equal(file.name, 'Тест.polya');
  assert.equal((await readBackup(file)).items.length, 1);

  const wrongFormat = new Response(new ReadableStream({
    start(controller) { controller.enqueue(new Uint8Array([0x50, 0x4b, 0x03, 0x04])); },
  }));
  await assert.rejects(() => incomingBackupFile(wrongFormat, 'Пакет.zip'), /Выбери файл резервной копии/);
});

test('personal copies keep only authorized homework and detach account-specific actions and sources', async () => {
  const source = { student: phagiStudent, taskId: 'abc', sourcePath: 'tasks/abc', key: 'tasks/abc/worksheet', links: [] };
  const attachment = { ...file(), phagiKey: source.key };
  const own = note({ phagi: source, attachments: [attachment] });
  const hidden = note({ phagi: { ...source, excluded: true } });
  const foreign = note({ phagi: { ...source, student: 'unrelated' } });
  const archive = { items: [own, hidden, foreign], files: [{ id: attachment.id, blob: new Blob(['x']) }] };
  const copy = await prepareImport('account', archive, true);
  assert.equal(copy.items.length, 1);
  const [item] = copy.items;
  assert.equal(item.data.phagi, undefined);
  assert.equal(item.data.attachments[0].phagiKey, undefined);
  assert.notEqual(own.id, item.id);
  assert.equal(item.data.attachments[0].id, copy.files[0].id);
  assert.equal(own.data.phagi, source);
});

test('reject corrupt archive metadata before any library writes', async () => {
  const data = { kind: 'board', title: 'Тетрадь', pages: [sheet([])], attachments: [],
    phagi: { taskId: 'a', sourcePath: 'tasks/a', key: 'tasks/a/worksheet', links: ['unsupported:payload'] } };
  const { blob } = await exportBackup([note(data)], () => {});
  await assert.rejects(() => readBackup(blob), /повреждён/);
});

test('tag changes commute across devices, including removals and old untagged documents', () => {
  const data = { title: 'План' };
  const merge = (base, local, other) => mergeNote(base, { ...data, tags: local }, { ...data, tags: other });
  assert.deepEqual(merge(data, ['Экзамен', 'Лекция'], ['экзамен', 'Семинар']),
    { conflict: false, data: { ...data, tags: ['Экзамен', 'Лекция', 'Семинар'] } });
  const base = { ...data, tags: ['Лекция', 'Экзамен'] };
  const { data: changed, conflict } = merge(base, ['Лекция', 'Новая'], ['Экзамен', 'План']);
  assert.equal(conflict, false);
  assert.deepEqual(changed.tags, ['Новая', 'План']);
  assert.deepEqual(mergeNote(data, { ...data, title: 'Новое' }, data).data, { title: 'Новое' });
});

test('disjoint text edits merge in either order with exact CRLF and final newline', () => {
  const merge = (base, a, b) => mergeNote({ body: base }, { body: a }, { body: b });
  for (const [base, a, b, expected] of [
    ['A\r\nB\r\nC\r\n', 'X\r\nB\r\nC\r\n', 'A\r\nB\r\nY\r\n', 'X\r\nB\r\nY\r\n'],
    ['A\nB\nC', 'B\nC', 'A\nB\nY', 'B\nY'],
    ['A\nB', 'start\nA\nB', 'A\nB\nend\n', 'start\nA\nB\nend\n'],
    ['A\nB', 'A\ninsert\nB', 'A\nchanged', 'A\ninsert\nchanged'],
    ['A\nB\n', 'A\nB', 'X\nB\n', 'X\nB'],
    ['A\nB', 'B', 'A', ''],
  ]) {
    const success = { data: { body: expected }, conflict: false };
    assert.deepEqual(merge(base, a, b), success);
    assert.deepEqual(merge(base, b, a), success);
  }
});

test('overlaps, differing insertions at one boundary and ambiguous repeated lines retain both versions', () => {
  for (const [base, a, b] of [
    ['A\nB\nC', 'A\nX\nC', 'A\nY\nC'],
    ['A\nB', 'A\nX\nB', 'A\nY\nB'],
    ['A\nB\nC', 'A\nC', 'A\nX\nC'],
    ['A\nA\nB', 'A\nB', 'X\nA\nB'],
    ['A\nB\nC', 'X\nB\nZ', 'A\nY\nC'],
  ]) {
    assert.equal(mergeNote({ body: base }, { body: a }, { body: b }).conflict, true);
    assert.equal(mergeNote({ body: base }, { body: b }, { body: a }).conflict, true);
  }
});
