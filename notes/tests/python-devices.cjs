const assert = require('node:assert/strict');
const fs = require('node:fs/promises');

module.exports = async function pythonAcrossDevices({ device, sync, signIn, bundled }) {
  const { page: laptop } = await device(1280), { page: phone } = await device(390);
  const button = (root, name) => root.getByRole('button', { name, exact: true });
  const dialog = page => page.locator('#dialog[open]');
  await signIn(laptop);
  await signIn(phone);
  await button(laptop, 'Создать · Python-блокнот').click();
  assert.equal(await dialog(laptop).getByLabel('Тип', { exact: true }).inputValue(), 'python');
  await dialog(laptop).getByPlaceholder('Название', { exact: true }).fill('Численный эксперимент');
  await button(dialog(laptop), 'Создать').click();
  const first = laptop.getByLabel('Код Python', { exact: true }).first();
  await first.fill("from pathlib import Path\nvalue = sum(Path('данные.bin').read_bytes())\nprint(value)");
  await button(laptop, 'Код').click();
  await laptop.getByLabel('Код Python', { exact: true }).nth(1).fill('import numpy as np\nimport matplotlib.pyplot as plt\nplt.plot(np.arange(3), [0, value, 0])\nplt.show()');
  const bytes = Buffer.from([0, 255, 1, 8]);
  await laptop.locator('.py-notebook input[type=file]').setInputFiles({ name: 'данные.bin', mimeType: 'application/octet-stream', buffer: bytes });
  await laptop.waitForFunction(async () => {
    const {list} = await import('./js/local.js'), {libraryId} = await import('./js/cloud.js');
    return (await list('items', libraryId())).some(row => row.data.title === 'Численный эксперимент' && row.data.attachments.length);
  });
  if (bundled) {
    await button(laptop, 'Запустить всё').click();
    await laptop.locator('.py-stdout').filter({ hasText: '264' }).waitFor({ timeout: 90000 });
    await laptop.locator('.py-notebook img[src^="data:image/png"]').waitFor({ timeout: 120000 });
  }
  const id = new URL(laptop.url()).hash;
  await sync(laptop); await sync(phone);
  await phone.goto(new URL(id, phone.url()).href);
  await phone.reload();
  assert.match(await phone.getByLabel('Код Python', { exact: true }).first().inputValue(), /данные\.bin/);
  if (bundled) {
    await phone.locator('.py-notebook img[src^="data:image/png"]').waitFor();
    assert.equal(await phone.locator('iframe[title="Изолированная среда Python"]').count(), 0);
  }
  await button(phone, 'Файлы').click();
  const downloaded = phone.waitForEvent('download');
  await button(phone, 'Скачать · данные.bin').click();
  assert.deepEqual(await fs.readFile(await (await downloaded).path()), bytes);
  await button(phone, 'Закрыть панель').click();
  await phone.getByLabel('Меню блокнота', { exact: true }).click();
  const archive = phone.waitForEvent('download');
  await button(phone, 'Скачать .ipynb').click();
  const file = await archive, notebook = JSON.parse(await fs.readFile(await file.path(), 'utf8'));
  assert.equal(notebook.nbformat, 4);
  assert.equal(notebook.cells.length, 2);
  if (bundled) assert.ok(notebook.cells[1].outputs.some(output => output.data?.['image/png']));
  const input = phone.waitForEvent('filechooser');
  await phone.getByLabel('Меню блокнота', { exact: true }).click();
  await button(phone, 'Открыть .ipynb…').click();
  await (await input).setFiles({ name: 'Копия.ipynb', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(notebook)) });
  await phone.waitForFunction(() => document.querySelector('#title').value === 'Копия');
  assert.equal(await phone.getByLabel('Код Python', { exact: true }).count(), 2);
  assert.equal(await phone.locator('iframe[title="Изолированная среда Python"]').count(), 0);
  if (bundled) {
    await phone.locator('#more').click();
    const pdfDownload = phone.waitForEvent('download');
    await button(dialog(phone), 'Экспорт в PDF').click();
    const pdf = await fs.readFile(await (await pdfDownload).path());
    assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
    assert.ok(pdf.length > 10000);
  }
  await laptop.locator('#back-to-folder').click();
  await laptop.locator('#query').click();
  await dialog(laptop).getByLabel('Запрос').fill('plt.plot');
  await dialog(laptop).getByRole('button', { name: /Численный эксперимент · Ячейка 2/ }).click();
  assert.equal(await laptop.getByLabel('Код Python', { exact: true }).nth(1).evaluate(node => node === document.activeElement), true);
  if (bundled) {
    await laptop.getByLabel('Код Python', { exact: true }).nth(1).fill('value * 2');
    await laptop.getByLabel('Код Python', { exact: true }).nth(1).press('Control+Enter');
    await laptop.getByText('528', { exact: true }).waitFor();
  }
  console.log('PASS Python library creation, cross-device cells, byte-exact binary files, Jupyter export, cell search' +
    (bundled ? ', real execution, persisted plot and shared tab state' : ''));
};
