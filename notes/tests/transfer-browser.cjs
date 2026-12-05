const assert = require('node:assert/strict');
const fs = require('node:fs/promises');

module.exports = async function checkTransfers({ device, create, signIn, origin }) {
  const { page: src } = await device(1280), { page: dst } = await device(1280);
  const byName = (root, name) => root.getByRole('button', { name, exact: true });
  const dialog = page => page.locator('#dialog[open]');
  const root = page => byName(page.locator('#tree'), 'Моя библиотека').click();
  const library = page => page.locator('#backup-library').click();
  const file = Buffer.from([0, 128, 255, 92, 65, 10]);
  const note = 'Архивная заметка', folder = 'Лаборатория', sub = 'Протоколы', body = 'Проверка архивной копии';
  await create(src, 'folder', 'Семестр за пределами копии');
  await create(src, 'folder', folder);
  await create(src, 'folder', sub);
  await create(src, 'text', note);
  await src.getByLabel('Текст конспекта').fill(body);
  await src.locator('#file-picker').setInputFiles({ name: 'Замеры.txt', mimeType: 'text/plain', buffer: file });
  await src.waitForFunction(async () => {
    const { list } = await import('/js/local.js');
    return (await list('files', 'local')).length === 1;
  });
  await src.locator('#back-to-folder').click();
  await create(src, 'text', 'Удалённый протокол');
  await src.locator('#more').click();
  await byName(dialog(src), 'В корзину').click();
  await byName(dialog(src), 'В корзину').click();
  await dialog(src).waitFor({ state: 'hidden' });
  await root(src);
  await byName(src.locator('#content'), 'Семестр за пределами копии').click();
  await byName(src, 'Действия с «' + folder + '»').click();
  await byName(dialog(src), 'Экспорт в .polya').click();
  assert.equal(await dialog(src).locator('h2').textContent(), 'Копия «' + folder + '»');
  const downloaded = src.waitForEvent('download');
  await byName(dialog(src), 'Сохранить копию').click();
  const archive = await downloaded;
  assert.match(archive.suggestedFilename(), /^Лаборатория-\d{4}-\d{2}-\d{2}\.polya$/);
  const archivePath = await archive.path();
  const archiveBytes = await fs.readFile(archivePath);
  await byName(dialog(src), 'Закрыть').click();

  await library(dst);
  const bad = Buffer.from(archiveBytes);
  bad[bad.length - 1] ^= 1;
  await dialog(dst).locator('input[type=file]').setInputFiles({ name: 'Повреждено.polya', mimeType: 'application/octet-stream', buffer: bad });
  await dialog(dst).getByText('Вложение в резервной копии повреждено').waitFor();
  await dialog(dst).locator('input[type=file]').setInputFiles(archivePath);
  await byName(dialog(dst), 'Отмена').click();
  await dialog(dst).waitFor({ state: 'hidden' });
  assert.equal(await dst.locator('.library-card-open').count(), 0);
  await library(dst);
  await dialog(dst).locator('input[type=file]').setInputFiles(archivePath);
  await byName(dialog(dst), 'Восстановить').click();
  await dialog(dst).waitFor({ state: 'hidden' });
  assert.deepEqual(await dst.locator('.library-item-text strong').allTextContents(), [folder]);
  await byName(dst.locator('#content'), folder).click();
  await byName(dst.locator('#content'), sub).click();
  await byName(dst.locator('#content'), note).click();
  assert.equal(await dst.getByLabel('Текст конспекта').inputValue(), body);
  const imported = await dst.evaluate(async () => {
    const { list } = await import('/js/local.js');
    const rows = await list('items', 'local'), files = await list('files', 'local');
    return { titles: rows.map(row => row.data.title).sort(), bytes: Array.from(new Uint8Array(await files[0].blob.arrayBuffer())) };
  });
  assert.deepEqual(imported.titles, [folder, sub, note].sort());
  assert.deepEqual(imported.bytes, [...file]);

  await dst.locator('#more').click();
  await byName(dialog(dst), 'Экспорт в .polya').click();
  const noteDownload = dst.waitForEvent('download');
  await byName(dialog(dst), 'Сохранить копию').click();
  const noteArchive = await noteDownload;
  assert.ok(noteArchive.suggestedFilename().startsWith(note + '-'));
  const single = await fs.readFile(await noteArchive.path());
  const headerEnd = 19 + Number(single.subarray(7, 19).toString('ascii'));
  const header = JSON.parse(single.subarray(19, headerEnd).toString('utf8'));
  assert.deepEqual(header.items.map(item => [item.data.title, item.data.parent]), [[note, null]]);
  assert.deepEqual(single.subarray(headerEnd), file);
  await byName(dialog(dst), 'Закрыть').click();

  // The Android picker reports user cancellation or a provider write error.
  // Both must keep the transfer dialog usable for a retry.
  await dst.evaluate(() => {
    let id;
    window.NotesAndroid = {
      beginBackupExport(value) { id = value; return true; }, appendPdfChunk() { return true; },
      finishPdfExport() { queueMicrotask(() => window.notesBackupSaved(id, false, window.providerError)); },
      cancelPdfExport() {},
    };
  });
  await library(dst);
  await byName(dialog(dst), 'Сохранить копию').click();
  await dialog(dst).getByText('Сохранение отменено.').waitFor();
  await dst.evaluate(() => { window.providerError = 'Запись недоступна'; });
  await byName(dialog(dst), 'Сохранить копию').click();
  await dialog(dst).getByText('Запись недоступна').waitFor();
  await dst.evaluate(() => { delete window.NotesAndroid; });
  await byName(dialog(dst), 'Закрыть').click();

  // Hold checksum I/O across cancellation and a second tab's sign-in.
  await dst.evaluate(() => {
    const original = Blob.prototype.arrayBuffer;
    Blob.prototype.arrayBuffer = async function () {
      if (window.holdArchive) {
        await new Promise(resolve => { window.releaseArchive = resolve; });
        window.holdArchive = false;
      }
      return original.call(this);
    };
  });
  const hold = async () => {
    await dst.evaluate(() => { window.releaseArchive = null; window.holdArchive = true; });
    await library(dst);
    await dialog(dst).locator('input[type=file]').setInputFiles(archivePath);
    await dst.waitForFunction(() => Boolean(window.releaseArchive));
  };
  await hold();
  await byName(dialog(dst), 'Закрыть').click();
  await dst.evaluate(() => window.releaseArchive());
  await library(dst);
  assert.equal(await dialog(dst).locator('h2').textContent(), 'Резервная копия');
  await byName(dialog(dst), 'Закрыть').click();
  const peer = await dst.context().newPage();
  await peer.goto(origin);
  await peer.locator('.library-view, .text-note').first().waitFor();
  await hold();
  await signIn(peer);
  await dst.waitForFunction(() => document.querySelector('#account').textContent !== 'Войти' && !document.querySelector('#app').inert);
  assert.equal(await dialog(dst).count(), 0);
  assert.equal(await dst.locator('#title').inputValue(), '');
  assert.equal((await dst.locator('#app').innerText()).includes(note), false);
  await dst.evaluate(() => window.releaseArchive());
  await peer.locator('#account').click();
  await byName(dialog(peer), 'Выйти').click();
  await dst.waitForFunction(() => document.querySelector('#account').textContent === 'Войти' && !document.querySelector('#app').inert);
  assert.equal(await dst.getByLabel('Текст конспекта').inputValue(), body);
  assert.equal(await dialog(dst).count(), 0);
  await peer.close();
  console.log('PASS scoped .polya download, archive corruption, cancelled restore, folder/bytes round-trip, account switch while reading');
};
