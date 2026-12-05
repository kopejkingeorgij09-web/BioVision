// Two independent browser profiles use one in-memory implementation of the
// existing cloud API. No credentials, live accounts, or network access needed.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require('playwright');

const origin = 'http://localhost:3335';
const cloud = origin + '/cloud';
const source = path.resolve(process.env.POLYA_WEB_ROOT || path.join(__dirname, '..'));
const mime = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml' };

async function main() {
  const browser = await chromium.launch({ executablePath: process.env.POLYA_CHROMIUM, headless: true });
  const records = new Map();
  const blobs = new Map();
  const errors = [];
  const session = { access_token: 'mock-session', refresh_token: 'mock-refresh', expires_in: 3600,
    user: { id: 'test-reader', email: 'reader@example.test' } };
  async function device(width) {
    const context = await browser.newContext({ viewport: { width, height: 880 } });
    let offline = false;
    await context.addInitScript(({ cloud }) => {
      if (window.top !== window) return;
      // Mock network routes in the main page without probing serviceWorker
      // inside the opaque-origin Python sandbox.
      navigator.serviceWorker.register = async () => {};
      localStorage.setItem('biovision-notes-cloud', JSON.stringify({ url: cloud, key: 'mock' }));
    }, { cloud });
    await context.route('**/*', async route => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin === origin && !url.pathname.startsWith('/cloud/')) {
        const file = path.join(source, url.pathname === '/' ? 'index.html' : url.pathname);
        if (!file.startsWith(source + path.sep)) return route.abort();
        return route.fulfill({ body: await fs.readFile(file), contentType: mime[path.extname(file)] || 'application/octet-stream' });
      }
      if (!url.href.startsWith(cloud + '/') || offline) return route.abort();
      url.pathname = url.pathname.slice('/cloud'.length);
      function json(value) { return route.fulfill({ json: value }); }
      if (url.pathname === '/functions/v1/notes-code') return json(session);
      assert.equal(request.headers().authorization, 'Bearer mock-session');
      if (url.pathname === '/auth/v1/logout') return json({});
      if (url.pathname === '/rest/v1/rpc/notes_save') {
        const write = request.postDataJSON();
        const head = records.get(write.p_id);
        if (head?.operation_id === write.p_operation) return json({ saved: true, item: head });
        if ((head?.revision || 0) !== write.p_base) return json({ saved: false, item: head });
        const row = { id: write.p_id, revision: write.p_base + 1, operation_id: write.p_operation,
          deleted: write.p_deleted, data: write.p_data, updated_at: new Date().toISOString() };
        records.set(row.id, row);
        return json({ saved: true, item: row });
      }
      if (url.pathname === '/rest/v1/notes_items') {
        if (url.searchParams.has('select')) return json([...records.values()].map(({id, revision}) => ({id, revision})));
        const ids = url.searchParams.get('id').slice(4, -1).split(',');
        return json(ids.map(id => records.get(id)));
      }
      if (url.pathname.startsWith('/storage/v1/object/')) {
        const id = url.pathname.split('/').at(-1);
        if (request.method() === 'POST') { blobs.set(id, request.postDataBuffer()); return json({}); }
        return route.fulfill({ body: blobs.get(id), contentType: 'text/plain' });
      }
      throw Error('Unexpected API request ' + url.pathname);
    });
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(origin);
    await page.locator('.library-view').waitFor();
    return { page, offline(value) { offline = value; return context.setOffline(value); } };
  }
  const byName = (page, name) => page.getByRole('button', { name, exact: true });
  const dialog = page => page.locator('#dialog[open]');
  async function sync(page) {
    await page.locator('#sync').click();
    const action = byName(dialog(page), 'Синхронизировать сейчас');
    await action.click();
    await page.waitForFunction(() => {
      const button = [...document.querySelectorAll('#dialog button')].find(node => node.textContent === 'Синхронизировать сейчас');
      return button && !button.disabled && document.querySelector('#sync').textContent === 'Синхронизировано';
    }).catch(async error => { throw Error('Синхронизация: ' + await dialog(page).innerText() + ' / ' + await page.locator('#sync').innerText(), { cause: error }); });
    await byName(dialog(page), 'Закрыть').click();
  }
  async function signIn(page) {
    await page.locator('#sync').click();
    await byName(dialog(page), 'Войти в аккаунт').click();
    await dialog(page).getByLabel('Код доступа').fill('0123456789abcdef0123456789abcdef');
    await byName(dialog(page), 'Войти по коду').click();
    await dialog(page).waitFor({ state: 'hidden' });
    await sync(page);
  }
  async function create(page, kind, title) {
    await page.locator('#new-item').click();
    const modal = dialog(page);
    await modal.getByLabel('Тип', { exact: true }).selectOption(kind);
    await modal.getByPlaceholder('Название', { exact: true }).fill(title);
    await byName(modal, 'Создать').click();
    await modal.waitFor({ state: 'hidden' });
  }
  try {
    const laptop = await device(1200), phone = await device(390);
    const a = laptop.page, b = phone.page;
    await create(a, 'folder', 'Семестр');
    await create(a, 'text', 'Курс');
    await a.getByLabel('Текст конспекта').fill('Введение\nЛекция два\nЛекция три');
    await a.locator('#file-picker').setInputFiles({ name: 'Лекция.txt', mimeType: 'text/plain', buffer: Buffer.from('Раздаточный материал') });
    await a.locator('#back-to-folder').click();
    await byName(a, 'В избранное · Курс').click();
    await byName(a, 'Убрать из избранного · Курс').waitFor();
    await signIn(a);
    await a.locator('#sync').click();
    await byName(dialog(a), 'Скопировать локальную библиотеку').click();
    await byName(dialog(a), 'Скопировать в аккаунт').click();
    await dialog(a).waitFor({ state: 'hidden' });
    await sync(a);
    assert.equal(records.size, 2);
    assert.equal(blobs.size, 1);
    await signIn(b);
    await b.locator('.library-card-open').filter({ hasText: 'Семестр' }).click();
    await byName(b, 'Убрать из избранного · Курс').waitFor();
    await byName(b, 'Курс').click();
    const field = b.getByLabel('Текст конспекта');
    assert.equal(await field.inputValue(), 'Введение\nЛекция два\nЛекция три');
    await field.evaluate(node => { node.focus(); node.setSelectionRange(12, 12); });
    await b.locator('#more').click();
    await byName(dialog(b), 'Отметить место для другого устройства').click();
    await dialog(b).waitFor({ state: 'hidden' });
    await sync(b);
    await sync(a);
    await a.locator('.resume-card').click();
    assert.equal(await a.getByLabel('Текст конспекта').evaluate(node => node.selectionStart), 12);
    console.log('PASS local folder, favorite, attachment and reading place across desktop and phone');
    await phone.offline(true);
    await field.fill('Введение\nИзменено на телефоне офлайн');
    await a.locator('#back-to-folder').click();
    await byName(a, 'Убрать из избранного · Курс').click();
    await byName(a, 'В избранное · Курс').waitFor();
    await sync(a);
    await phone.offline(false);
    await sync(b);
    await sync(a);
    const note = [...records.values()].find(row => row.data.kind === 'text');
    assert.equal(note.data.body, 'Введение\nИзменено на телефоне офлайн');
    assert.equal(note.data.favorite, false);
    assert.equal(records.size, 2);
    console.log('PASS concurrent offline edit and desktop metadata merge');
    await a.locator('#tree').getByRole('button', { name: 'Моя библиотека' }).click();
    await byName(a, 'Действия с «Семестр»').click();
    await byName(dialog(a), 'В корзину').click();
    await byName(dialog(a), 'В корзину').click();
    await dialog(a).waitFor({ state: 'hidden' });
    await sync(a);
    await sync(b);
    await b.locator('.library-view').waitFor();
    await b.locator('#show-library').click();
    await b.locator('#tree').getByRole('button', { name: /Корзина/ }).click();
    await byName(b, 'Восстановить «Семестр»').click();
    await byName(b, 'Восстановить «Семестр»').waitFor({ state: 'detached' });
    await sync(b);
    await sync(a);
    await a.locator('.library-card-open').filter({ hasText: 'Семестр' }).click();
    await byName(a, 'Курс').click();
    assert.equal(await a.getByLabel('Текст конспекта').inputValue(), note.data.body);
    assert.deepEqual(errors, []);
    console.log('PASS remote folder trash, recovery of descendants, opening restored note');
    await require('./library-tags.cjs')({ desktop: a, phone: b, create, sync });
    await require('./transfer-browser.cjs')({ device, create, signIn, origin });
    await require('./python-devices.cjs')({ device, sync, signIn, bundled: Boolean(process.env.POLYA_WEB_ROOT) });
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
