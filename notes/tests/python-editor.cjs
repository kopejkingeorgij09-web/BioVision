// Run with POLYA_WEB_ROOT pointing at a bundled web client (for offline Python).
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const http = require('node:http');
const { chromium } = require('playwright');

async function main() {
  const source = path.resolve(__dirname, '..'), bundle = path.resolve(process.env.POLYA_WEB_ROOT || path.join(source, 'dist/Web'));
  const server = http.createServer(async (req, res) => {
    const entry = new URL(req.url, 'http://localhost').pathname;
    if (entry === '/') {
      return res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(
        '<html lang="ru" data-theme="white" data-bundled="true"><link rel="stylesheet" href="style.css"><link rel="stylesheet" href="python-editor.css"><body><main style="height:100vh;overflow:auto"></main></body></html>');
    }
    const dir = entry.startsWith('/vendor/python/') ? bundle : source, file = path.resolve(dir, '.' + entry);
    try {
      if (!file.startsWith(dir + path.sep)) throw Error();
      const bytes = await fs.readFile(file);
      res.writeHead(200, { 'Content-Type': ({ '.js': 'text/javascript', '.html': 'text/html', '.css': 'text/css', '.json': 'application/json' })[path.extname(file)] || 'application/octet-stream' }).end(bytes);
    } catch { res.writeHead(404).end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: process.env.POLYA_CHROMIUM, headless: true });
    const page = await browser.newPage({ viewport: { width: 1200, height: 850 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const origin = 'http://127.0.0.1:' + server.address().port;
    await page.route('**/*', route => route.request().url().startsWith(origin) ? route.continue() : route.abort());
    await page.goto(origin);
    await page.evaluate(async () => {
      const { mountPythonEditor } = await import('./js/python-editor.js');
      const { newPythonNotebook } = await import('./js/python-notebook.js');
      let data = { ...newPythonNotebook(), title: 'Анализ' };
      const files = new Map();
      window.editor = mountPythonEditor({
        root: document.querySelector('main'), getData: () => data, update: patch => { data = { ...data, ...patch }; },
        signal: new AbortController().signal,
        getFiles: () => [...files].map(([name, value]) => ({ name, size: value.length, id: name })),
        readSavedFile: id => files.get(id), saveWorkspaceFile: (name, bytes) => files.set(name, bytes),
        removeWorkspaceFile: id => files.delete(id), downloadFile: () => {},
      });
      window.remotePatch = source => {
        data = { ...data, cells: data.cells.map((cell, i) => i ? cell : { ...cell, source }) };
        editor.refresh();
      };
      window.notebook = () => data;
    });
    const first = page.getByLabel('Код Python', { exact: true }).first();
    await first.fill('pri');
    await first.press('Control+Space');
    await page.getByRole('option', { name: 'print', exact: true }).waitFor();
    await first.press('Tab');
    assert.equal(await first.inputValue(), 'print');
    await page.evaluate(() => {
      const field = document.activeElement;
      field.setSelectionRange(2, 2);
      window.remotePatch('price = 21');
    });
    assert.equal(await first.evaluate(field => field === document.activeElement && field.selectionStart === 2), true);
    await first.fill('price = 21');
    await first.press('Shift+Enter');
    const last = page.getByLabel('Код Python', { exact: true }).nth(1);
    await last.waitFor({ timeout: 120000 });
    await last.fill('print(price * 2)');
    await last.press('Control+Enter');
    await page.locator('.py-output pre').filter({ hasText: '42' }).waitFor();
    await page.getByRole('button', { name: 'Переменные', exact: true }).click();
    await page.locator('.py-variable code').getByText('price', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Закрыть панель' }).click();
    await last.fill('print(input())');
    await last.press('Control+Enter');
    await page.locator('.py-notice').filter({ hasText: 'Добавь ответы для input()' }).waitFor();
    await page.getByRole('textbox', { name: 'Ввод для input()', exact: true }).fill('Ада\n2');
    await last.fill('name = input()\nprint(name * int(input()))');
    await last.press('Control+Enter');
    await page.locator('.py-output pre').getByText('АдаАда', { exact: false }).waitFor();
    await page.getByRole('button', { name: 'Файлы', exact: true }).click();
    await page.locator('.py-notebook input[type=file]').setInputFiles({ name: 'данные.csv', mimeType: 'text/csv', buffer: Buffer.from('1,2') });
    await page.getByText('данные.csv', { exact: true }).waitFor();
    await last.fill('open("result.txt","w").write(open("данные.csv").read())');
    await last.press('Control+Enter');
    await page.getByRole('button', { name: 'Сохранить в блокнот · result.txt' }).click();
    await page.locator('.py-file').filter({ hasText: 'result.txt' }).getByText(/в блокноте/).waitFor();
    await page.getByRole('button', { name: 'Закрыть панель' }).click();
    await page.getByRole('button', { name: 'Добавить текст', exact: true }).click();
    const markdown = page.getByLabel('Текст Markdown', { exact: true });
    await markdown.fill('# Выводы');
    await markdown.press('Control+Enter');
    await page.getByRole('heading', { name: 'Выводы' }).waitFor();
    const markdownCard = page.locator('.py-cell').last();
    await markdownCard.locator('summary').click();
    await page.getByRole('button', { name: 'Переместить выше' }).last().click();
    assert.equal(await page.locator('.py-cell').nth(1).getAttribute('data-type'), 'markdown');
    const final = page.getByLabel('Код Python', { exact:true }).last();
    await final.fill('while True: pass');
    await final.press('Control+Enter');
    await page.getByRole('button', { name: 'Остановить', exact: true }).click();
    await page.locator('.py-error-text').filter({ hasText: 'KeyboardInterrupt' }).waitFor();
    await final.fill('print("price" in globals(), open("result.txt").read())');
    await final.press('Control+Enter');
    await page.locator('.py-output pre').filter({ hasText: 'False 1,2' }).waitFor();
    await final.fill('import pandas as pd\npd.DataFrame({"данные": [2, 4]})');
    await final.press('Control+Enter');
    await page.locator('.py-output table').getByText('данные').waitFor({ timeout: 120000 });
    await final.fill('import matplotlib.pyplot as plt\nplt.plot([0,1], [2,4])\nplt.show()');
    await final.press('Control+Enter');
    await page.locator('.py-output img').waitFor({ timeout: 120000 });
    assert.equal(await page.locator('.py-output img').evaluate(img => img.src.startsWith('data:image/png;')), true);
    const rich = await page.evaluate(async () => {
      const { renderOutputs } = await import('./js/python-output.js');
      const host = document.createElement('div'); document.body.append(host);
      const html = '<table><tr><td onclick="alert(1)">значение<img src=x onerror="window.unsafe=true"></td></tr></table>' +
        '<script>window.unsafe=true</script><iframe srcdoc="<script>window.unsafe=true</script>"></iframe>';
      renderOutputs(host, [{ output_type: 'display_data', data: { 'text/html': html } }]);
      const result = [host.textContent, host.querySelectorAll('script,iframe,img,[onclick],[onerror]').length, window.unsafe];
      host.remove(); return result;
    });
    assert.deepEqual(rich, ['значение', 0, undefined]);
    await page.setViewportSize({ width: 390, height: 800 });
    await page.getByLabel('Среда выполнения', { exact: true }).click();
    await page.getByRole('button', { name: 'Библиотеки', exact: true }).click();
    await page.getByLabel('Найти библиотеку').fill('numpy');
    await page.locator('.py-packages code').getByText('numpy', { exact: true }).waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.deepEqual(errors, []);
    console.log('PASS notebook editor: retained focus and cursor, completion, cell execution and stdin, variables, files, Markdown, reorder, interrupt, mobile package list');
  } finally { await browser?.close(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
}
// Reuse the running real server in jupyter-server.cjs for inline input.
async function checkJupyterInput(page, base, token) {
  await page.evaluate(async ({ base, token }) => {
    const { mountPythonEditor } = await import('/js/python-editor.js');
    const { newPythonNotebook } = await import('/js/python-notebook.js');
    const { openJupyter } = await import('/js/jupyter-kernel.js');
    const root = document.createElement('main'); document.body.append(root);
    let data = newPythonNotebook();
    window.currentDocument = () => data;
    window.inlineSession = new AbortController();
    mountPythonEditor({
      root, getData: () => data, update: patch => { data = { ...data, ...patch }; }, signal: inlineSession.signal,
      connectJupyter: async options => window.inlineKernel = await openJupyter({ address: base, token, ...options }),
    });
  }, { base, token });
  await page.getByLabel('Среда выполнения', { exact: true }).click();
  await page.getByRole('button', { name: 'Сервер Jupyter…' }).click();
  await page.locator('.py-kernel-status').filter({ hasText: 'Jupyter · Готов' }).waitFor({ timeout: 45000 });
  const field = page.getByRole('textbox', { name: 'Код Python' }), form = page.locator('.py-cell .py-live-input');
  await field.fill('from getpass import getpass\nname=input("Имя")\nsecret=getpass("Пароль")\nprint(name, len(secret))');
  await field.press('Control+Enter');
  await form.getByRole('textbox', { name: 'Имя' }).fill('Ада');
  await form.getByRole('button', { name: 'Отправить' }).click();
  const password = form.getByLabel('Пароль', { exact: true });
  assert.equal(await password.getAttribute('type'), 'password');
  await password.fill('private-value');
  await password.press('Enter');
  await page.locator('.py-output').getByText('Ада 13').waitFor();
  assert.doesNotMatch(await page.evaluate(() => JSON.stringify(currentDocument())), /private-value/);

  await field.fill('input("Отмена")');
  await field.press('Control+Enter');
  await form.getByRole('button', { name: 'Отмена', exact: true }).click();
  await page.locator('.py-error-text').filter({ hasText: 'отменён' }).waitFor();
  await field.fill('input("Прервать")');
  await field.press('Control+Enter');
  await form.getByLabel('Прервать').waitFor();
  await page.getByRole('button', { name: 'Остановить', exact: true }).click();
  await form.waitFor({ state: 'detached' });
  await page.locator('.py-kernel-status').filter({ hasText: 'Готов' }).waitFor();
  await field.fill('input("Закрыть")');
  await field.press('Control+Enter');
  await form.getByLabel('Закрыть').waitFor();
  await page.evaluate(async () => { inlineSession.abort(); await inlineKernel.dispose(); });
  await form.waitFor({ state: 'detached' });
  console.log('PASS inline Jupyter input and hidden getpass in the executing cell, cancel, interrupt and close');
}

module.exports = { checkJupyterInput };
if (require.main === module) main().catch(error => { console.error(error); process.exitCode = 1; });
