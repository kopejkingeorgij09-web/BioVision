// Run against scripts/bundle-web.sh output. A real service worker must serve the
// complete app and a previously untouched PDF codec with its HTTP server stopped.
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
const { once } = require('node:events');
const { chromium } = require('playwright');

const root = path.resolve(process.env.POLYA_WEB_ROOT || path.join(__dirname, '../dist/Web'));
const types = {
  html: 'text/html', js: 'text/javascript', mjs: 'text/javascript', css: 'text/css',
  svg: 'image/svg+xml', webmanifest: 'application/manifest+json', wasm: 'application/wasm',
  woff: 'font/woff', woff2: 'font/woff2',
};
async function main() {
  await fs.access(path.join(root, 'vendor/pdfjs/wasm/openjpeg.wasm'));
  const server = http.createServer(async (req, res) => {
    try {
      const pathname = new URL(req.url, 'http://localhost').pathname;
      if (!pathname.startsWith('/notes/')) throw Error();
      const file = path.resolve(root, decodeURIComponent(pathname.slice(7)) || 'index.html');
      if (!file.startsWith(root + path.sep)) throw Error();
      const body = await fs.readFile(file);
      res.writeHead(200, { 'Content-Type': types[path.extname(file).slice(1)] || 'application/octet-stream' }).end(body);
    } catch { res.writeHead(404).end(); }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port + '/notes/';
  const context = await chromium.launchPersistentContext('', {
    channel: 'chromium', executablePath: process.env.POLYA_CHROMIUM,
    headless: true, viewport: { width: 1200, height: 900 },
  });
  const host = process.env.POLYA_INSTALL_PWA === '1' ? await context.browser().newBrowserCDPSession() : null;
  let installed;
  try {
    let page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.setDefaultTimeout(12000);
    await page.goto(base);
    await page.locator('.library-view').waitFor();
    await page.waitForFunction(() => navigator.serviceWorker.controller?.state === 'activated', null, { timeout: 120000 });
    const cdp = await context.newCDPSession(page);
    const { installabilityErrors } = await cdp.send('Page.getInstallabilityErrors');
    assert.deepEqual(installabilityErrors, []);
    if (host) {
      const { appId } = await cdp.send('Page.getAppId');
      await host.send('PWA.install', { manifestId: appId, installUrlOrBundleUrl: base });
      installed = appId;
    }

    async function create(kind, title) {
      await page.locator('#new-item').click();
      const dialog = page.locator('dialog[open]');
      await dialog.getByLabel('Тип', { exact: true }).selectOption(kind);
      await dialog.getByPlaceholder('Название', { exact: true }).fill(title);
      await dialog.getByRole('button', { name: 'Создать', exact: true }).click();
      await dialog.waitFor({ state: 'hidden' });
    }
    await create('folder', 'Курс');
    await create('pages', 'Архив лекций');
    const noteId = await page.evaluate(() => location.hash.slice(6));
    const text = 'Семинар: разбор конспекта';
    await page.locator('#file-picker').setInputFiles({ name: 'Семинар.txt', mimeType: 'text/plain', buffer: Buffer.from(text) });
    await page.locator('.attachments button').filter({ hasText: 'Семинар.txt' }).waitFor();
    await page.locator('#back-to-folder').click();
    await page.getByRole('button', { name: 'Действия с папкой', exact: true }).click();
    await page.getByRole('button', { name: 'Сохранить для офлайн' }).click();
    await page.getByRole('status').filter({ hasText: '1 из 1' }).waitFor();
    await page.getByRole('button', { name: 'Закрыть', exact: true }).click();

    // Generate only the long fixture through the production repository. All
    // file, navigation, drawing and reading actions below go through the UI.
    await page.evaluate(async id => {
      const { read, saveRecord } = await import('./js/local.js');
      const item = await read('items', 'local', id);
      const pages = [...item.data.pages];
      while (pages.length < 120) pages.push({ id: crypto.randomUUID(), texts: [], strokes: [] });
      await saveRecord(item, { ...item, operation: crypto.randomUUID(), modified: Date.now(), data: { ...item.data, pages } });
    }, noteId);
    await page.goto(base + '#note=' + noteId);
    await page.reload();
    await page.waitForFunction(() => document.querySelectorAll('.page').length === 120);
    let latePage = page.locator('.page').nth(110);
    await latePage.scrollIntoViewIfNeeded();
    await latePage.locator('svg.ink').waitFor();
    assert.ok(await page.locator('.page svg.ink').count() < 10);
    const rect = await latePage.boundingBox();
    const viewport = await page.locator('#content').boundingBox();
    const y = (Math.max(viewport.y, rect.y) + Math.min(viewport.y + viewport.height, rect.y + rect.height)) / 2;
    assert.equal(await page.evaluate(({ x, y }) => Boolean(document.elementFromPoint(x, y)?.closest('svg.ink')),
      { x: rect.x + 80, y }), true);
    await page.mouse.move(rect.x + 80, y);
    await page.mouse.down();
    await page.mouse.move(rect.x + 170, y + 20, { steps: 7 });
    await page.mouse.up();
    await latePage.locator('svg.ink > g:first-child > *').first().waitFor();
    assert.equal(await page.evaluate(async id => {
      const { read } = await import('./js/local.js');
      return (await read('items', 'local', id)).data.pages[110].strokes.length;
    }, noteId), 1);
    await page.locator('.page').first().scrollIntoViewIfNeeded();
    await latePage.locator('svg.ink').waitFor({ state: 'detached' });

    await context.setOffline(true);
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    const offline = await page.reload();
    assert.ok(offline.fromServiceWorker());
    if (host) {
      await page.close();
      const launchUrl = base + '#note=' + noteId;
      const [launched] = await Promise.all([context.waitForEvent('page', {
        predicate: async candidate => {
          try { await candidate.waitForURL(launchUrl, { timeout: 12000 }); return true; }
          catch { return false; }
        }, timeout: 16000,
      }), host.send('PWA.launch', { manifestId: installed, url: launchUrl })]);
      page = launched;
      page.on('pageerror', error => errors.push(error.message));
      page.setDefaultTimeout(12000);
      latePage = page.locator('.page').nth(110);
    }
    await latePage.scrollIntoViewIfNeeded();
    await latePage.locator('svg.ink > g:first-child > *').first().waitFor();
    await page.getByRole('button', { name: 'Семинар.txt', exact: true }).click();
    await page.getByText(text, { exact: true }).waitFor();
    const codec = await page.evaluate(async () => {
      const res = await fetch('./vendor/pdfjs/wasm/openjpeg.wasm');
      return [...new Uint8Array(await res.arrayBuffer()).slice(0, 4)];
    });
    assert.deepEqual(codec, [0, 97, 115, 109]);
    await create('python', 'Офлайн-лаборатория');
    const field = page.getByLabel('Код Python', { exact: true });
    await field.fill('import numpy as np\nprint(int(np.arange(10).sum()))');
    await field.press('Control+Enter');
    await page.locator('.py-stdout').filter({ hasText: '45' }).waitFor({ timeout: 90000 });
    console.log('PASS first Python and NumPy launch after server shutdown');
    assert.deepEqual(errors, []);
    console.log('PASS Chromium installability and installed service worker, offline reload, folder attachment, 120-page lazy notebook and saved stroke, offline PDF codec' +
      (installed ? ', launched installed PWA with HTTP server stopped' : ''));
  } finally {
    if (installed) await host.send('PWA.uninstall', { manifestId: installed });
    await context.close();
    if (server.listening) server.close();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
