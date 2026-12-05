// Exercise real CPython on the same constrained origin used in the native apps.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const http = require('node:http');
const https = require('node:https');
const os = require('node:os');
const { execFileSync } = require('node:child_process');

async function main() {
  const source = path.resolve(__dirname, '..');
  const bundle = path.resolve(process.env.POLYA_WEB_ROOT || path.join(source, 'dist/Web'));
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end('<html data-bundled="true"><body></body></html>');
      return;
    }
    const root = url.pathname.startsWith('/vendor/python/') ? bundle : source;
    const file = path.resolve(root, '.' + url.pathname);
    try {
      if (!file.startsWith(root + path.sep)) throw Error();
      const bytes = await fs.readFile(file);
      res.setHeader('Content-Type', ({'.js':'text/javascript','.html':'text/html','.json':'application/json'})[path.extname(file)] || 'application/octet-stream');
      res.end(bytes);
    } catch { res.writeHead(404).end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const tls = await fs.mkdtemp(path.join(os.tmpdir(), 'polya-requests-'));
  const key = path.join(tls, 'key.pem'), cert = path.join(tls, 'cert.pem');
  execFileSync('openssl', ['req', '-x509', '-nodes', '-newkey', 'rsa:2048', '-subj', '/CN=localhost',
    '-days', '1', '-keyout', key, '-out', cert], { stdio: 'ignore' });
  const api = https.createServer({ key: await fs.readFile(key), cert: await fs.readFile(cert) }, (req, res) => {
    res.writeHead(200, { 'Access-Control-Allow-Origin': '*', 'Content-Type': 'application/json' }).end('{"value":21}');
  });
  await new Promise(resolve => api.listen(0, '127.0.0.1', resolve));
  const apiOrigin = 'https://127.0.0.1:' + api.address().port;
  let browser;
  try {
    browser = await chromium.launch({ executablePath: process.env.POLYA_CHROMIUM, headless: true });
    const page = await browser.newPage({ ignoreHTTPSErrors: true });
    const origin = 'http://127.0.0.1:' + server.address().port;
    await page.route('**/*', route => [origin, apiOrigin].some(host => route.request().url().startsWith(host + '/')) ? route.continue() : route.abort());
    page.on('pageerror', err => console.error('PAGE', err.message));
    page.on('console', msg => { if (msg.type() === 'error') console.error('CONSOLE', msg.text()); });
    await page.goto(origin);
    await page.evaluate(async () => {
      const { createPythonKernel } = await import('./js/python-kernel.js');
      window.kernel = createPythonKernel();
    });
    const run = (code, stdin) => page.evaluate(async ([code, stdin]) => {
      const result = await kernel.run(code, { stdin });
      if (!result.ok) throw Error(JSON.stringify(result.outputs));
      return result;
    }, [code, stdin]);
    const plain = result => result.outputs.filter(x => x.name === 'stdout').map(x => x.text).join('');
    const hello = await run('import sys\nx=21\nprint(sys.version_info.major, input())\nx*2', ['Готово']);
    assert.equal(plain(hello), '3 Готово\n');
    assert.equal(hello.outputs.at(-1).data['text/plain'], '42');
    assert.equal((await run('x**2')).outputs[0].data['text/plain'], '441');
    console.log('PASS CPython, stdin, stdout, repr, shared variables');
    const isolation = await run('from js import self\nprint(self.origin, hasattr(self,"NotesAndroid"), hasattr(self,"document"))\ntry:\n    self.indexedDB.open("probe")\nexcept Exception:\n    print("isolated")');
    assert.match(plain(isolation), /null False False\nisolated/);
    const rich = await run('import numpy as np, pandas as pd, matplotlib.pyplot as plt\na=np.array([2,3]); plt.plot(a); plt.show()\npd.DataFrame({"x":a})');
    assert.ok(rich.outputs.some(item => item.data?.['image/png']?.startsWith('iVBOR')));
    assert.ok(rich.outputs.some(item => item.data?.['text/html']?.includes('<table')));
    console.log('PASS isolated scientific packages, Matplotlib inline graph and pandas table offline');
    const libs = await run('import scipy.linalg, sklearn, sympy, openpyxl, seaborn, bs4, networkx, requests, PIL.Image, sqlite3, ssl, hashlib, lzma, statsmodels\nprint(sympy.factorint(91), round(scipy.linalg.norm([3,4])))');
    assert.match(plain(libs), /7: 1, 13: 1.*5/);
    await run('%pip install numpy\n!pip install -q seaborn\nprint("ok")');
    const network = await run('import requests, sqlite3, hashlib\nprint(requests.get(' + JSON.stringify(apiOrigin + '/') +
      ', timeout=8).json()["value"], sqlite3.connect(":memory:").execute("SELECT 6*7").fetchone()[0], hashlib.sha256(b"a").hexdigest()[:4])');
    assert.equal(plain(network), '21 42 ca97\n');
    console.log('PASS packaged data-science libraries, openpyxl, pip magics, requests over HTTPS, SQLite and hashlib');
    const files = await page.evaluate(async () => {
      await kernel.writeFile('ввод.bin', new Uint8Array([0, 65, 255]));
      await kernel.run('open("вывод.bin","wb").write(open("ввод.bin","rb").read()[::-1])');
      const list = await kernel.listFiles(), data = [...await kernel.readFile('вывод.bin')];
      await kernel.removeFile('ввод.bin');
      return { list, data, variables: await kernel.variables() };
    });
    assert.deepEqual(files.data, [255, 65, 0]);
    assert.ok(files.list.some(file => file.name === 'вывод.bin'));
    assert.ok(files.variables.some(v => v.name === 'x' && v.value === '21'));
    const failure = await page.evaluate(() => kernel.run('raise ValueError("пример")'));
    assert.equal(failure.ok, false);
    assert.equal(failure.outputs.at(-1).ename, 'ValueError');
    const stop = await page.evaluate(async () => {
      const pending = kernel.run('while True: pass').catch(err => err.name);
      await new Promise(resolve => setTimeout(resolve, 150));
      kernel.interrupt();
      return pending;
    });
    assert.equal(stop, 'AbortError');
    assert.equal((await run('"x" in globals()')).outputs[0].data['text/plain'], 'False');
    await page.evaluate(() => kernel.dispose());
    console.log('PASS kernel files, error traceback, interruption and fresh restart');
  } finally {
    await browser?.close();
    api.closeAllConnections();
    await new Promise(resolve => api.close(resolve));
    await fs.rm(tls, { recursive: true, force: true });
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
}
const timeout = setTimeout(() => { console.error('Python runtime test timed out'); process.exit(1); }, 240000);
main().then(() => clearTimeout(timeout), error => { clearTimeout(timeout); console.error(error); process.exitCode = 1; });
