import assert from 'node:assert/strict';
import test from 'node:test';
import { catalog, destinations, effectiveParents, selectionRoots, subtree } from '../js/catalog.js';
import { createWriteQueue } from '../js/write-queue.js';
import { readFile, readdir } from 'node:fs/promises';
import vm from 'node:vm';

const folder = (id, parent, extra) => ({ id, data: { kind: 'folder', title: id, parent, ...extra } });

test('trashing a folder hides descendants and restoring it keeps an already trashed child in the bin', () => {
  const root = folder('A', null, { trashedAt: 1 });
  const inner = folder('B', 'A');
  const child = folder('C', 'B', { trashedAt: 2 });
  const records = [child, inner, root];
  assert.deepEqual(catalog(records), { active: [], trash: [root] });
  delete root.data.trashedAt;
  assert.deepEqual(catalog(records), { active: [inner, root], trash: [child] });
  assert.deepEqual(selectionRoots([inner, root], records), [root]);
  assert.deepEqual(Object.keys(destinations([root], records)), ['']);
});

test('a write queued directly after awaiting its predecessor drains, including after a retry', async () => {
  const status = [], log = [];
  const queue = createWriteQueue(state => status.push(state));
  let first = true;
  await assert.rejects(queue.add(() => {
    if (first) { first = false; throw Error('temporary failure'); }
    log.push(1);
  }));
  await queue.add(() => log.push(2));
  await queue.add(() => log.push(3));
  await queue.flush();
  assert.deepEqual(log, [1, 2, 3]);
  assert.equal(status.at(-1), 'saved');
});

test('all shipped JS modules are in the offline shell', async () => {
  const worker = await readFile(new URL('../sw.js', import.meta.url), 'utf8');
  const context = { URL, self: { registration: { scope: 'http://localhost:5000/notes/' }, addEventListener() {} } };
  const modules = vm.runInNewContext(worker + '\nArray.from(known)', context);
  const files = await readdir(new URL('../js/', import.meta.url));
  assert.deepEqual([...modules].filter(url => /\/js\/[^/]+\.js$/.test(url)).map(url => url.split('/').at(-1)).sort(),
    files.filter(file => file.endsWith('.js')).sort());
});

test('opposing offline moves keep one stable root, visible descendants and a restorable trash entry', () => {
  const a = folder('A', 'B'), b = folder('B', 'C'), c = folder('C', 'A');
  const orphan = folder('D', 'missing');
  const leaf = { id: 'N', data: { kind: 'text', parent: 'B' } };
  for (const rows of [[b, leaf, a, c, orphan], [c, a, orphan, leaf, b]]) {
    const parents = effectiveParents(rows);
    assert.equal(parents.get('A'), null);
    assert.equal(parents.get('D'), null);
    assert.equal(parents.get('C'), 'A');
    assert.deepEqual(selectionRoots([a, b, c, leaf], rows), [a]);
    assert.deepEqual(subtree(rows, 'C').map(item => item.id).sort(), ['B', 'C', 'N']);
    assert.deepEqual(destinations([c], rows), { '': 'Библиотека', A: 'A', D: 'D' });
    a.data.trashedAt = 1;
    assert.deepEqual(catalog(rows), { active: [orphan], trash: [a] });
    delete a.data.trashedAt;
  }
});
