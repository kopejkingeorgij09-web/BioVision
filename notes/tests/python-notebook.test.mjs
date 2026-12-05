import assert from 'node:assert/strict';
import test from 'node:test';
import { exportBackup, prepareImport, readBackup } from '../js/backup.js';
import { mergeNote } from '../js/merge.js';
import { exportIpynb, exportPythonSource, importIpynb, isPythonNotebook, newPythonCell, newPythonNotebook,
  readIpynbFile, validPythonNotebook } from '../js/python-notebook.js';

function externalNotebook() {
  return {
    nbformat: 4, nbformat_minor: 0, metadata: { language_info: { name: 'python' }, colab: { name: 'Семинар' } },
    cells: [
      { cell_type: 'markdown', metadata: { id: 'heading' }, source: ['# Заголовок\n', '![A](attachment:a.png)'],
        attachments: { 'a.png': { 'image/png': 'aW1hZ2U=' } } },
      { cell_type: 'code', metadata: { tags: ['первый'] }, source: ['x = 1\r\n', 'x'],
        execution_count: 3, outputs: [
          { output_type: 'stream', name: 'stderr', text: ['one\n', 'two\n'] },
          { output_type: 'display_data', metadata: { 'image/png': { width: 5 } }, data: {
            'image/png': ['aW1hZ2U='], 'text/html': '<b>text</b>', 'application/vnd.example+json': { rows: [1, 2] },
          } },
          { output_type: 'execute_result', execution_count: 3, metadata: {}, data: { 'text/plain': '1' } },
          { output_type: 'error', ename: 'ValueError', evalue: 'x', traceback: ['ValueError: x'] },
        ] },
      { cell_type: 'raw', id: 'heading', metadata: {}, source: '  LaTeX  ' },
    ],
  };
}

test('v4 Colab/Jupyter round-trip preserves source, metadata, attachments, MIME and all standard output types', async () => {
  const external = externalNotebook();
  const data = await readIpynbFile(new Blob(['\uFEFF', JSON.stringify(external)]));
  assert.equal(isPythonNotebook(data), true);
  assert.equal(data.cells[1].source, 'x = 1\r\nx');
  assert.equal(data.cells[0].id, 'heading');
  assert.equal(new Set(data.cells.map(cell => cell.id)).size, 3);
  const exported = JSON.parse(exportIpynb(data));
  assert.equal(exported.nbformat_minor, 5);
  assert.deepEqual(exported.metadata, external.metadata);
  assert.deepEqual(exported.cells[0].attachments, external.cells[0].attachments);
  assert.deepEqual(exported.cells[1].outputs, external.cells[1].outputs);
  assert.equal(exported.cells[2].cell_type, 'raw');
  assert.deepEqual(importIpynb(exported), data);
  assert.match(exportPythonSource(data), /^# %% \[markdown\]\n# # Заголовок/m);
  assert.match(exportPythonSource(data), /x = 1\r\nx\n\n# %% \[raw\]/);
  const empty = { nbformat: 4, nbformat_minor: 5, metadata: {}, cells: [] };
  assert.deepEqual(JSON.parse(exportIpynb(importIpynb(empty))), empty);
});

test('new notebooks contain separate blank cells, and malformed input is rejected before saving', async () => {
  assert.notEqual(newPythonNotebook().cells[0].id, newPythonNotebook().cells[0].id);
  assert.equal(isPythonNotebook({ kind: 'text', body: '42' }), false);
  assert.throws(() => importIpynb('{}'), /версии 4/);
  assert.throws(() => importIpynb('{'), /JSON/);
  const notebook = externalNotebook();
  notebook.cells[1].outputs[0].text = { unsafe: true };
  assert.throws(() => importIpynb(notebook), /ячейку 2/);
  await assert.rejects(readIpynbFile(new Blob([Uint8Array.of(255)])), /UTF-8/);
  await assert.rejects(readIpynbFile({ size: 50 * 1024 * 1024 + 1 }), /50 МиБ/);
});

test('notebook backup transfers attachments and remaps references in Markdown while leaving Python source exact', async () => {
  const id = crypto.randomUUID(), target = crypto.randomUUID(), file = crypto.randomUUID();
  const reference = '[[' + target + '|Материалы]]';
  const data = { ...newPythonNotebook(), title: 'Python', cells: [newPythonCell('markdown', reference),
    newPythonCell('code', 's = "' + reference + '"')], attachments: [{ id: file, name: 'таблица.csv', mime: 'text/plain' }] };
  const { blob } = await exportBackup([{ library: 'first', id, data }, {
    library: 'first', id: target, data: { title: 'Материалы', kind: 'text', body: '' },
  }], () => new Blob(['a,b\n1,2']));
  const archive = await readBackup(blob);
  assert.deepEqual(archive.items[0].data, data);
  const migrated = await prepareImport('second', archive);
  const [copy, linked] = migrated.items;
  assert.notEqual(copy.id, id);
  assert.deepEqual(copy.data.cells.map(cell => cell.id), data.cells.map(cell => cell.id));
  assert.equal(copy.data.cells[0].source, '[[' + linked.id + '|Материалы]]');
  assert.equal(copy.data.cells[1].source, data.cells[1].source);
  assert.equal(copy.data.attachments[0].id, migrated.files[0].id);
  assert.equal(await migrated.files[0].blob.text(), 'a,b\n1,2');
  const { blob: invalid } = await exportBackup([{ id, data: { ...data, cells: [data.cells[0], data.cells[0]] } }], () => new Blob());
  await assert.rejects(readBackup(invalid), /повреждён/);
});

test('two devices can edit independent cells or source lines, and running a converted cell preserves a conflict copy', () => {
  const base = newPythonNotebook();
  base.cells[0].source = 'a = 1\nb = 2\nc = 3\n';
  const [first] = base.cells;
  const left = { ...base, cells: [{ ...first, source: 'a = 5\nb = 2\nc = 3\n' }, newPythonCell('markdown', 'Лекция')] };
  const right = { ...base, cells: [{ ...first, source: 'a = 1\nb = 2\nc = 8\n' }] };
  const merged = mergeNote(base, left, right);
  assert.equal(merged.conflict, false);
  assert.equal(merged.data.cells[0].source, 'a = 5\nb = 2\nc = 8\n');
  assert.equal(merged.data.cells[1].source, 'Лекция');
  const markdown = { ...base, cells: [{ ...newPythonCell('markdown', first.source), id: first.id }] };
  const run = { ...base, cells: [{ ...first, execution_count: 2, outputs: [{ output_type: 'stream', name: 'stdout', text: '2' }] }] };
  assert.equal(mergeNote(base, run, markdown).conflict, true);
  assert.equal(mergeNote(base, markdown, run).conflict, true);
  assert.equal(validPythonNotebook(mergeNote(base, markdown, run).data), true);
});

test('two offline replacements with the same workspace name remain accessible on both devices', async () => {
  const { workspaceAttachments } = await import('../js/python-files.js');
  const file = (id, name) => ({ id, name, pythonFile: true });
  const entries = [file('b', 'sample.csv'), file('c', 'sample (2).csv'), file('a', 'sample.csv')];
  const names = items => workspaceAttachments(items).map(row => [row.id, row.name]);
  assert.deepEqual(names(entries), [['a', 'sample.csv'], ['b', 'sample (3).csv'], ['c', 'sample (2).csv']]);
  assert.deepEqual(names([...entries].reverse()), names(entries));
});
