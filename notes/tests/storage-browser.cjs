// Use the same Playwright environment as browser.cjs. The server below is an
// in-memory replica of the documented notes_save compare-and-swap contract.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.POLYA_CHROMIUM, headless: true });
  const server = new Map(), files = new Map(), attempts = new Map(), failOnce = new Set();
  const owner = '8b965ed0-41cb-425e-8900-451ee3e48a35';
  const id = 'c6843616-7cf4-46f9-8875-80538c927a8e';

  async function device(version) {
    const context = await browser.newContext();
    await context.route('https://studio.test/**', async route => {
      const req = route.request(), url = new URL(req.url());
      const reply = json => route.fulfill({ json });
      if (url.pathname === '/') return route.fulfill({ contentType: 'text/html', body: '<title>storage-test</title>' });
      if (/^\/js\/[a-z-]+\.js$/.test(url.pathname)) return route.fulfill({
        contentType: 'text/javascript', body: await fs.readFile(path.join(__dirname, '..', url.pathname), 'utf8'),
      });
      if (url.pathname === '/cloud/auth/v1/logout') return reply({});
      if (url.pathname === '/cloud/auth/v1/token') return reply({
        access_token: 'mock-session', refresh_token: 'mock-refresh', user: { id: owner }, expires_in: 3600,
      });
      if (req.headers().authorization !== 'Bearer mock-session') return route.fulfill({ status: 401, json: {} });
      if (url.pathname.endsWith('/rpc/notes_save')) {
        const { p_id, p_base, p_operation, p_data, p_deleted } = req.postDataJSON();
        const current = server.get(p_id);
        if (p_base === (current?.revision ?? 0)) {
          const row = { id: p_id, operation_id: p_operation, data: p_data, deleted: p_deleted,
            revision: p_base + 1, updated_at: new Date().toISOString() };
          server.set(p_id, row);
          return reply({ saved: true, item: row });
        }
        return reply({ saved: current?.operation_id === p_operation, item: current });
      }
      if (url.pathname.endsWith('/notes_items')) {
        const ids = url.searchParams.get('id')?.slice(4, -1).split(',');
        return reply(ids ? ids.map(id => server.get(id)) : Array.from(server.values(), ({ id, revision }) => ({ id, revision })));
      }
      if (url.pathname.includes('/storage/v1/object/')) {
        const file = url.pathname.split('/').at(-1);
        if (req.method() === 'POST') { files.set(file, req.postDataBuffer()); return reply({}); }
        attempts.set(file, (attempts.get(file) ?? 0) + 1);
        if (failOnce.delete(file)) return route.fulfill({ status: 503, json: { message: 'Тестовая задержка' } });
        return route.fulfill({ body: files.get(file), contentType: 'application/octet-stream' });
      }
      throw Error('Unexpected endpoint ' + url.pathname);
    });
    const page = await context.newPage();
    await page.goto('https://studio.test');
    await page.evaluate(async version => {
      localStorage.setItem('biovision-notes-cloud', JSON.stringify({ url: location.origin + '/cloud', key: 'public-test' }));
      // Build the old v1 schema before importing the new storage module.
      await new Promise((resolve, reject) => {
        const request = indexedDB.open('biovision-notes-v1', version);
        request.onupgradeneeded = () => {
          for (const name of ['items', 'files']) request.result.createObjectStore(name,
            { keyPath: ['library', 'id'] }).createIndex('library', 'library');
          const items = request.transaction.objectStore('items');
          if (version === 2) items.createIndex('head', ['library', 'id', 'operation', 'revision']);
          items.put({ id: 'legacy-note', library: 'preview-fixture', data: { kind: 'text', title: 'Старая запись', body: 'Данные' } });
          request.transaction.objectStore('files').put({ library: 'preview-fixture', id: 'legacy-file', blob: new Blob(['old']) });
        };
        request.onsuccess = () => { request.result.close(); resolve(); };
        request.onerror = () => reject(request.error);
      });
      window.local = await import('/js/local.js');
      window.cloud = await import('/js/cloud.js');
      window.backup = await import('/js/backup.js');
      await cloud.signIn('test', 'mock');
      window.scope = cloud.libraryId();
      window.write = (base, data, blob) => local.saveRecord(base, {
        ...base, data, library: base.library, modified: Date.now(), operation: crypto.randomUUID(),
        pending: base.library !== 'local', deleted: false,
      }, blob);
      window.sync = () => cloud.synchronize(scope);
    }, version);
    return page;
  }

  try {
    const a = await device(1), b = await device(2);
    for (const page of [a, b]) {
      const legacy = await page.evaluate(async () => {
        const [head] = await local.listHeads('preview-fixture');
        return [head.id, head.revision, 'data' in head, (await local.read('items', 'preview-fixture', head.id)).data.body,
          await (await local.read('files', 'preview-fixture', 'legacy-file')).blob.text()];
      });
      assert.deepEqual(legacy, ['legacy-note', 0, false, 'Данные', 'old']);
    }
    const result = await a.evaluate(async id => {
      const file = { id: crypto.randomUUID(), name: 'Тест.pdf', mime: 'application/pdf', marks: {} };
      const data = { title: 'Тетрадь', kind: 'pages', pages: [{ id: 'p', strokes: [], texts: [] }], attachments: [file] };
      await write({ library: scope, id, revision: 0 }, data, { id: file.id, library: scope, blob: new Blob(['%PDF-test']) });
      await sync();
      return file.id;
    }, id);
    assert.equal(files.get(result).toString(), '%PDF-test');
    await b.evaluate(async () => { await sync(); });
    assert.equal(await b.evaluate(async id => (await cloud.attachmentBlob(scope, id)).text(), result), '%PDF-test');
    const fullReads = await b.evaluate(async () => {
      const proto = IDBObjectStore.prototype, originalGet = proto.get, originalAll = proto.getAll;
      let docReads = 0;
      for (const [key, original] of [['get', originalGet], ['getAll', originalAll]]) proto[key] = function(...args) {
        if (this.name === 'items') docReads++;
        return original.apply(this, args);
      };
      const originalIndex = IDBIndex.prototype.getAll;
      IDBIndex.prototype.getAll = function(...args) {
        if (this.objectStore.name === 'items') docReads++;
        return originalIndex.apply(this, args);
      };
      try { await sync(); return docReads; }
      finally { proto.get = originalGet; proto.getAll = originalAll; IDBIndex.prototype.getAll = originalIndex; }
    });
    assert.equal(fullReads, 0, 'idle synchronization must not read whole notebooks');
    const concurrent = (page, field) => page.evaluate(async ({ id, field }) => {
      const item = await local.read('items', scope, id);
      await write(item, { ...item.data, [field]: true });
    }, { id, field });
    await Promise.all([concurrent(a, 'favorite'), concurrent(b, 'archived')]);
    await a.evaluate(() => sync());
    assert.equal((await b.evaluate(() => sync())).conflicts, 0);
    assert.equal(server.get(id).data.favorite, true);
    assert.equal(server.get(id).data.archived, true);
    const rename = (page, title) => page.evaluate(async ({ id, title }) => {
      const item = await local.read('items', scope, id);
      await write(item, { ...item.data, title });
    }, { id, title });
    await a.evaluate(() => sync());
    await Promise.all([rename(a, 'Правка A'), rename(b, 'Правка B')]);
    await a.evaluate(() => sync());
    assert.equal((await b.evaluate(() => sync())).conflicts, 1);
    assert.deepEqual([...server.values()].map(row => row.data.title).sort(), ['Правка A', 'Правка B · конфликтная копия']);
    console.log('PASS independent offline edits merge, conflicting edits fork, binary attachment transfers');
    const textId = await a.evaluate(async () => {
      const id = crypto.randomUUID();
      await write({ library: scope, id }, { kind: 'text', title: 'Лекция', body: 'Начало\r\nСередина\r\nКонец\r\n' });
      await sync();
      return id;
    });
    await b.evaluate(() => sync());
    async function editBody(page, from, to) {
      await page.evaluate(async ({ id, from, to }) => {
        const item = await local.read('items', scope, id);
        await write(item, { ...item.data, body: item.data.body.replace(from, to) });
      }, { id: textId, from, to });
    }
    const readBody = page => page.evaluate(async id => (await local.read('items', scope, id)).data.body, textId);
    const originalCount = server.size;
    await Promise.all([a.context().setOffline(true), b.context().setOffline(true)]);
    await Promise.all([editBody(a, 'Начало', 'Дополнение A'), editBody(b, 'Конец', 'Дополнение B')]);
    await Promise.all([a.context().setOffline(false), b.context().setOffline(false)]);
    await a.evaluate(() => sync());
    assert.equal((await b.evaluate(() => sync())).conflicts, 0);
    await a.evaluate(() => sync());
    const merged = 'Дополнение A\r\nСередина\r\nДополнение B\r\n';
    assert.equal(await readBody(a), merged);
    assert.equal(await readBody(b), merged);
    assert.equal(server.size, originalCount);

    await Promise.all([editBody(a, 'Середина', 'Версия A'), editBody(b, 'Середина', 'Версия B')]);
    await a.evaluate(() => sync());
    assert.equal((await b.evaluate(() => sync())).conflicts, 1);
    await a.evaluate(() => sync());
    for (const device of [a, b]) {
      const bodies = await device.evaluate(async () => (await local.list('items', scope))
        .filter(row => row.data.kind === 'text').map(row => row.data.body).sort());
      assert.deepEqual(bodies, [merged.replace('Середина', 'Версия A'), merged.replace('Середина', 'Версия B')]);
    }
    console.log('PASS disjoint offline text edits converge in both profiles; overlapping changes preserve both bodies');
    const archiveResult = await a.evaluate(async () => {
      const parent = crypto.randomUUID(), note = crypto.randomUUID(), book = crypto.randomUUID(), fid = crypto.randomUUID();
      await write({ library: 'local', id: parent }, { kind: 'folder', title: 'Папка' });
      await write({ library: 'local', id: book }, { kind: 'pages', title: 'Тетрадь', parent,
        pages: [{ id: 'one', strokes: [{ id: 's', points: [[10, 20, 0.3]] }], texts: [] }], attachments: [] });
      await write({ library: 'local', id: note }, { kind: 'text', title: 'Конспект', favorite: true, parent,
        body: '[[' + book + '|К тетради]]', resume: { target: { file: fid, pdfPage: 2 } },
        attachments: [{ id: fid, name: 'Фото.png', mime: 'image/png', marks: {} }] },
      { library: 'local', id: fid, blob: new Blob([new Uint8Array([255, 50, 0, 173])]) });
      const rows = await local.list('items', 'local');
      const blobOf = async id => (await local.read('files', 'local', id)).blob;
      const { blob, missing } = await backup.exportBackup(rows, blobOf);
      let rejected = false;
      try { await backup.readBackup(blob.slice(0, -1)); } catch { rejected = true; }
      const unwrapped = await backup.readBackup(blob);
      const copied = await local.restoreBackup(scope, unwrapped);
      const retry = await local.copyLibrary('local', scope);
      const records = await local.list('items', scope);
      const text = records.find(row => row.data.title === 'Конспект'), folder = records.find(row => row.data.title === 'Папка');
      const notebook = records.find(row => row.data.parent === folder.id && row.data.kind === 'pages');
      const file = text.data.attachments[0];
      return { rejected, missing, copied, retry,
        parent: text.data.parent === folder.id && folder.id !== parent,
        link: text.data.body === '[[' + notebook.id + '|К тетради]]', file: file.id !== fid && text.data.resume.target.file === file.id,
        bytes: Array.from(new Uint8Array(await (await local.read('files', scope, file.id)).blob.arrayBuffer())) };
    });
    assert.equal(archiveResult.rejected, true);
    assert.deepEqual(archiveResult.missing, []);
    assert.deepEqual(archiveResult.copied, { added: 3, skipped: 0, updated: 0, missing: [] });
    assert.deepEqual(archiveResult.retry, { skipped: 3, added: 0, updated: 0, missing: [] });
    assert.ok(archiveResult.parent && archiveResult.link && archiveResult.file);
    assert.deepEqual(archiveResult.bytes, [255, 50, 0, 173]);
    console.log('PASS v1 IndexedDB, backup binary round trip, truncation, idempotent account copy with internal links');
    const atomic = await a.evaluate(async () => {
      const rows = await local.list('items', 'local');
      const changes = rows.map(base => ({ base, next: { ...base, operation: crypto.randomUUID(), data: { ...base.data, junk: 1 } } }));
      changes.at(-1).next.data.junk = () => 'uncloneable';
      let failed = false;
      try { await local.saveRecords(changes); } catch { failed = true; }
      return failed && (await local.list('items', 'local')).every(item => !('junk' in item.data));
    });
    assert.equal(atomic, true);
    console.log('PASS invalid last mutation rolls back earlier writes in a bulk transaction');
    const restore = await a.evaluate(async () => {
      const current = (await local.list('items', 'local')).find(row => row.data.kind === 'text');
      const blobOf = async id => (await local.read('files', 'local', id)).blob;
      const archive = await backup.readBackup((await backup.exportBackup([current], blobOf)).blob);
      const older = { ...archive.items[0], modified: current.modified - 10, data: { ...current.data, title: 'Старое' } };
      const newer = { ...archive.items[0], modified: current.modified + 10, data: { ...current.data, title: 'Новое' } };
      const skip = await local.restoreBackup('local', { ...archive, items: [older] });
      const update = await local.restoreBackup('local', { ...archive, items: [newer] });
      const missing = await local.restoreBackup('different-target', { ...archive, files: [] });
      return [skip.skipped, update.updated, (await local.read('items', 'local', current.id)).data.title,
        missing.skipped, missing.missing, (await local.list('items', 'different-target')).length];
    });
    assert.deepEqual(restore, [1, 1, 'Новое', 1, ['Фото.png'], 0]);
    console.log('PASS restore preserves newer edits and reports incomplete archives without dangling file references');

    files.set('offline-A', Buffer.from('abc'));
    files.set('offline-B', Buffer.from('defg'));
    failOnce.add('offline-B');
    await a.evaluate(async () => {
      document.body.append(Object.assign(document.createElement('dialog'), { id: 'dialog' }));
      const { openOfflineLibrary } = await import('/js/offline-library.js');
      const folder = { library: scope, id: 'folder', data: { title: 'Лекции', kind: 'folder' } };
      const note = (id, parent, attachments, trashedAt) => ({ library: scope, id, data: { title: id, kind: 'text', parent, attachments, trashedAt } });
      const f = (id, size) => ({ id, mime: 'text/plain', name: id + '.txt', size });
      const records = [folder, { ...folder, id: 'child', data: { ...folder.data, parent: 'folder' } },
        note('a', 'folder', [f('offline-A', 3)]), note('b', 'child', [f('offline-A', 3), f('offline-B', 4)]),
        note('elsewhere', null, [f('different-folder', 5)]), note('trash', 'folder', [f('in-trash', 5)], 10)];
      openOfflineLibrary({ scope, getScope: () => scope, records, rootId: 'folder' });
    });
    await a.getByRole('button', { name: 'Сохранить на устройстве' }).click();
    await a.getByRole('button', { name: 'Повторить' }).waitFor();
    assert.match(await a.locator('dialog').innerText(), /1 из 2/);
    await a.getByRole('button', { name: 'Повторить' }).click();
    await a.waitForFunction(() => document.querySelector('dialog [role=status]').textContent.includes('2 из 2'));
    assert.deepEqual(await a.evaluate(async () => [...(await local.localFileSizes(scope, ['offline-A', 'offline-B'])).values()]), [3, 4]);
    assert.deepEqual([...['offline-A', 'offline-B', 'different-folder', 'in-trash'].map(id => attempts.get(id) ?? 0)], [1, 2, 0, 0]);
    await a.getByRole('button', { name: 'Закрыть' }).click();
    const aborted = await a.evaluate(async () => {
      const { prepareOffline } = await import('/js/offline-library.js');
      const state = { scope };
      try {
        await prepareOffline({ scope, getScope: () => state.scope, files: [{ id: 'offline-A' }, { id: 'never-download' }],
          progress(update) { if (update.file) state.scope = 'local'; } });
        return false;
      } catch (error) { return error.name === 'AbortError'; }
    });
    assert.equal(aborted, true);
    assert.equal(attempts.has('never-download'), false);
    console.log('PASS offline folder UI (2 files, one transient failure), nested folders, dedup, verified bytes, retry, cancellation on scope change');

    const tab = await a.context().newPage();
    await tab.goto('https://studio.test');
    await tab.evaluate(async () => {
      const cloud = await import('/js/cloud.js');
      window.notices = [];
      cloud.watchAccountChange(() => notices.push(cloud.libraryId()));
    });
    await a.evaluate(async () => { await cloud.signOut(); });
    await tab.waitForFunction(() => window.notices[0] === 'local');
    await tab.close();
    console.log('PASS signing out in one tab switches account identity in a second tab');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
