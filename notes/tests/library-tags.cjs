const assert = require('node:assert/strict');

module.exports = async function checkTags({ desktop, phone, create, sync }) {
  const byName = (root, name) => root.getByRole('button', { name, exact: true });
  async function apply(page, labels, remove = false) {
    const modal = page.getByRole('dialog', { name: 'Метки' });
    if (remove) await modal.getByLabel('Действие с метками', { exact: true }).selectOption('remove');
    await modal.getByLabel('Метки через запятую').fill(labels);
    await byName(modal, 'Применить').click();
    await modal.waitFor({ state: 'hidden' });
  }

  const nav = desktop.locator('#tree');
  await byName(nav, 'Моя библиотека').click();
  await create(desktop, 'text', 'Шпаргалка');
  await byName(nav, 'Недавние').click();
  await byName(desktop, 'Действия с «Курс»').click();
  await byName(desktop.getByRole('dialog'), 'Метки').click();
  await apply(desktop, 'Лекции');

  const content = desktop.locator('#content');
  await byName(content, 'Выбрать').click();
  await byName(content, 'Выбрать все').click();
  await byName(content, 'Метки').click();
  await apply(desktop, 'повторить, Экзамен');
  await byName(nav, 'повторить 2').click();
  assert.deepEqual((await content.locator('.library-item-text strong').allTextContents()).sort(), ['Курс', 'Шпаргалка']);
  await byName(content, 'Выбрать').click();
  await content.getByRole('checkbox', { name: 'Выбрать «Шпаргалка»' }).check();
  await byName(content, 'Метки').click();
  await apply(desktop, 'ПОВТОРИТЬ', true);
  assert.deepEqual(await content.locator('.library-item-text strong').allTextContents(), ['Курс']);
  await sync(desktop);
  await sync(phone);
  await phone.locator('#show-library').click();
  await byName(phone.locator('#tree'), 'Экзамен 2').click();
  const cards = phone.locator('#content .library-card');
  assert.equal(await cards.count(), 2);
  await byName(cards.filter({ has: byName(phone, 'Курс') }), 'Все объекты с меткой «Лекции»').click();
  assert.deepEqual(await phone.locator('.library-item-text strong').allTextContents(), ['Курс']);
  console.log('PASS cross-folder bulk tagging, case-insensitive removal, unrelated tags and phone topic navigation');
};
