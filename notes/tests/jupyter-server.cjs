// Integration with the public Jupyter Server API and a genuine IPython process.
// POLYA_JUPYTER_PYTHON must point to an environment containing jupyter_server and ipykernel.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { chromium } = require('playwright');

async function main() {
  const python = process.env.POLYA_JUPYTER_PYTHON;
  assert.ok(python, 'Set POLYA_JUPYTER_PYTHON to a Python environment with jupyter_server and ipykernel');
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'polya-jupyter-test-'));
  const server = http.createServer(async (request, response) => {
    if (request.url === '/') return response.writeHead(200, { 'Content-Type': 'text/html' }).end('<dialog id="dialog"></dialog>');
    if (!/^\/js\/[a-z-]+\.js$/.test(request.url)) return response.writeHead(404).end();
    try { response.writeHead(200, { 'Content-Type': 'text/javascript' }).end(await fs.readFile(path.join(__dirname, '..', request.url))); }
    catch { response.end(); }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  const probe = net.createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const port = probe.address().port;
  await new Promise(resolve => probe.close(resolve));
  const base = 'http://127.0.0.1:' + port + '/', token = randomUUID();
  const env = { ...process.env, PATH: path.dirname(python) + path.delimiter + process.env.PATH,
    JUPYTER_CONFIG_DIR: path.join(root, 'config'), JUPYTER_DATA_DIR: path.join(root, 'data'),
    JUPYTER_RUNTIME_DIR: path.join(root, 'runtime'), IPYTHONDIR: path.join(root, 'ipython'), JUPYTER_TOKEN: token };
  const jupyter = spawn(python, ['-m', 'jupyter_server', '--no-browser', '--ServerApp.root_dir=' + root,
    '--ServerApp.ip=127.0.0.1', '--ServerApp.port=' + port, '--ServerApp.port_retries=0',
    '--ServerApp.allow_origin=' + origin, '--ServerApp.open_browser=False'], { env, cwd: root, stdio: 'ignore' });
  const exited = once(jupyter, 'exit');
  const headers = { Authorization: 'token ' + token };
  let browser, page;
  try {
    let ready = false;
    for (let i = 0; i < 120; i++) {
      try { ready = (await fetch(base + 'api/kernelspecs', { headers })).ok; } catch {}
      if (ready) break;
      if (jupyter.exitCode !== null) throw Error('Jupyter exited: ' + jupyter.exitCode);
      await new Promise(resolve => setTimeout(resolve, 250));
    }
    assert.ok(ready, 'Jupyter readiness');
    browser = await chromium.launch({ executablePath: process.env.POLYA_CHROMIUM });
    page = await browser.newPage();
    await page.goto(origin);
    await page.evaluate(async () => {
      const { connectJupyter } = await import('/js/jupyter-kernel.js');
      window.connected = connectJupyter({ onStatus: status => window.kernelStatus = status });
    });
    await page.getByLabel('Адрес Jupyter Server').fill(base);
    await page.getByLabel('Токен доступа').fill('invalid-' + token);
    await page.getByRole('button', { name: 'Подключить', exact: true }).click();
    await page.locator('#dialog [role=status]').filter({ hasText: /недоступен|отклонил|HTTP/ }).waitFor();
    assert.deepEqual(await (await fetch(base + 'api/kernels', { headers })).json(), []);
    await page.getByLabel('Токен доступа').fill('');
    await page.getByLabel('Адрес Jupyter Server').fill(base + 'lab?token=' + token);
    await page.getByRole('button', { name: 'Подключить', exact: true }).click();
    await page.locator('#dialog').waitFor({ state: 'hidden', timeout: 75000 }).catch(async error => {
      console.error('Connection dialog:', await page.locator('#dialog [role=status]').innerText()); throw error;
    });
    await page.evaluate(async () => {
      window.testKernel = await window.connected;
      window.humanInput = testKernel.run('from getpass import getpass\na = input("Число: ")\nb = getpass("Пароль: ")\nint(a) + len(b)');
    });
    await page.getByLabel('Число:').fill('13');
    await page.getByRole('button', { name: 'Отправить' }).click();
    const password = page.getByLabel('Пароль:');
    assert.equal(await password.getAttribute('type'), 'password');
    await password.fill('test-secret');
    await page.getByRole('button', { name: 'Отправить' }).click();
    const inputResult = await page.evaluate(() => window.humanInput);
    assert.equal(inputResult.outputs.at(-1).data['text/plain'], '24');
    assert.doesNotMatch(JSON.stringify(inputResult.outputs), /test-secret/);
    await page.evaluate(() => { window.cancelInput = testKernel.run('input("Вопрос")'); });
    await page.getByLabel('Вопрос').waitFor();
    await page.getByRole('button', { name: 'Отмена', exact: true }).click();
    const cancelled = await page.evaluate(() => window.cancelInput);
    assert.equal(cancelled.ok, false);
    assert.match(cancelled.outputs.at(-1).evalue, /отменён/);
    const data = await page.evaluate(async () => {
      const k = window.testKernel;
      const input = await k.run('x = int(input("A? ")) + int(input("B? "))\nprint(x)\nx ** 2', { stdin:'2\n3' });
      const bytes = new Uint8Array(430000).map((_, i) => i % 251);
      await k.writeFile("данные 'x.csv", bytes);
      const fileCount = await k.run('import pathlib\nlen(next(pathlib.Path.cwd().glob("*.csv")).read_bytes())');
      const roundTrip = await k.readFile("данные 'x.csv");
      const fileEqual = bytes.every((b, i) => roundTrip[i] === b);
      const files = await k.listFiles(), variables = await k.variables();
      await k.removeFile("данные 'x.csv");
      const native = await k.run('import sys, subprocess\n%pip --version\nprint(subprocess.check_output([sys.executable, "-c", "print(1234)"], text=True))');
      const failed = await k.run('raise ValueError("контроль")');
      const display = await k.run('from IPython.display import display, clear_output\nprint("Исходный вывод")\nclear_output(wait=True)\nprint("Финальный вывод")');
      const missing = await k.run('input("Введите число")', { onInput: null });
      const long = k.run('import time\nprint("start", flush=True)\ntime.sleep(80)', {
        onOutput: output => { if (output.output_type === 'stream') void k.interrupt(); },
      });
      const interrupted = await long;
      await k.restart();
      const reset = await k.run('"x" in globals()');
      const after = await k.listFiles();
      await k.dispose();
      return { input, fileCount, fileEqual, files, variables, native, failed, display, missing, interrupted, reset, after };
    });
    assert.equal(data.input.executionCount, 3);
    assert.equal(data.input.outputs.at(-1).data['text/plain'], '25');
    assert.equal(data.fileCount.outputs.at(-1).data['text/plain'], '430000');
    assert.ok(data.fileEqual);
    assert.equal(data.files[0].size, 430000);
    assert.ok(data.variables.some(v => v.name === 'x' && v.value === '5'));
    assert.ok(data.native.ok);
    assert.match(JSON.stringify(data.native.outputs), /pip [0-9].*1234/);
    assert.equal(data.failed.outputs.at(-1).ename, 'ValueError');
    assert.doesNotMatch(JSON.stringify(data.display.outputs), /Исходный/);
    assert.match(JSON.stringify(data.display.outputs), /Финальный/);
    assert.equal(data.missing.ok, false);
    assert.equal(data.interrupted.ok, false);
    assert.equal(data.reset.outputs.at(-1).data['text/plain'], 'False');
    assert.deepEqual(data.after, []);
    await require('./python-editor.cjs').checkJupyterInput(page, base, token);
    assert.deepEqual(await (await fetch(base + 'api/kernels', { headers })).json(), []);
    assert.equal(await page.evaluate(() => localStorage.length), 0);
    console.log('PASS real Jupyter connect, stdin, rich/stream/error/clear outputs, pip, OS subprocess, variables, binary files, interrupt, restart and kernel shutdown');
  } finally {
    await page?.evaluate(() => window.testKernel?.dispose()).catch(() => {});
    await browser?.close();
    jupyter.kill('SIGTERM');
    await exited;
    await new Promise(resolve => server.close(resolve));
    await fs.rm(root, { recursive: true, force: true });
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
