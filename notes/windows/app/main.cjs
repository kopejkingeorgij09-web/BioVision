'use strict';
const { app, BrowserWindow, dialog, ipcMain, Menu, protocol, session, shell } = require('electron');
const { spawn } = require('node:child_process');
const { createHash, createPublicKey, randomUUID, verify } = require('node:crypto');
const { once } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const { Readable, Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');

const origin = 'polya-student://library';
const webRoot = path.join(__dirname, 'Web');
const profile = process.platform === 'win32'
  ? path.join(process.env.LOCALAPPDATA || app.getPath('appData'), 'PolyaStudent', 'User Data')
  : app.commandLine.getSwitchValue('user-data-dir') || path.join(app.getPath('appData'), 'PolyaStudent', 'User Data');
fs.mkdirSync(profile, { recursive: true });
app.setName('Поля · Ученик');
app.setPath('userData', profile);
app.setPath('sessionData', profile);
if (process.platform === 'win32') app.setAppUserModelId('org.biovision.PolyaStudent');
protocol.registerSchemesAsPrivileged([{scheme:'polya-student', privileges:{
  standard:true, secure:true, supportFetchAPI:true, corsEnabled:true, stream:true
}}]);

const mime = {
  '.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.mjs':'text/javascript; charset=utf-8',
  '.css':'text/css; charset=utf-8', '.json':'application/json', '.webmanifest':'application/manifest+json',
  '.svg':'image/svg+xml', '.png':'image/png', '.woff':'font/woff', '.woff2':'font/woff2', '.ttf':'font/ttf',
  '.wasm':'application/wasm', '.map':'application/json'
};
const policy = [
  "default-src 'self'", "script-src 'self' 'wasm-unsafe-eval'", "style-src 'self' 'unsafe-inline'",
  "font-src 'self' data: blob:", "img-src 'self' blob: data: https:", "media-src 'self' blob: data: https:",
  "connect-src 'self' https: wss: blob: data:", "worker-src 'self' blob:", "frame-src 'self' blob:",
  "object-src 'none'", "base-uri 'none'", "frame-ancestors 'none'", "form-action 'none'"
].join('; ');
let win, active, ready = false, draining = false;
let updating = false;
const waiting = [];

function libraryUrl(input) {
  try {
    const u = new URL(input);
    return u.protocol === 'polya-student:' && u.host === 'library' && !u.username && !u.password ? u : null;
  } catch { return null; }
}
function topPage(url) {
  const u = libraryUrl(url);
  return u && (u.pathname === '/' || u.pathname === '/index.html');
}
function clipboardPermission(wc, permission, details, origin) {
  return !!win && !win.isDestroyed() && wc === win.webContents &&
    details?.isMainFrame === true && !!topPage(wc.getURL()) && !!topPage(details.requestingUrl) &&
    (!origin || !!libraryUrl(origin)) && ['clipboard-sanitized-write', 'clipboard-read'].includes(permission);
}
function external(input) {
  try {
    const u = new URL(input);
    if (['https:', 'http:'].includes(u.protocol) && u.hostname && !u.username && !u.password) {
      shell.openExternal(u.href).catch(() => {});
    }
  } catch { /* Invalid links do not leave the application. */ }
}
function trusted(event) {
  return win && !win.isDestroyed() && event.sender === win.webContents &&
    event.senderFrame && !event.senderFrame.parent && !!topPage(event.senderFrame.url);
}

const maxInstallerSize = 256 * 1024 * 1024;
const releaseInstaller = /^https:\/\/github\.com\/kopejkingeorgij09-web\/BioVision\/releases\/download\/polya-v(\d{1,8}\.\d{1,8}\.\d{1,8})\/Polya-Student-Windows-x64-\1\.exe$/;
const updateSigningKey = createPublicKey({
  type: 'spki', format: 'der', key: Buffer.concat([
    Buffer.from('302a300506032b6570032100', 'hex'),
    Buffer.from('fLmYUbwpQ61E6efTYqOj4a88/oQsV/HpuLXVBIzoy8Q=', 'base64'),
  ]),
});

function verifiedRelease(raw, expectedHash, build, encodedSignature) {
  const match = typeof raw === 'string' && releaseInstaller.exec(raw);
  if (!match || match[0] !== raw || typeof expectedHash !== 'string' || !/^[a-f0-9]{64}$/.test(expectedHash) ||
      expectedHash.length !== 64 || !Number.isSafeInteger(build) || build < 1 ||
      typeof encodedSignature !== 'string' || encodedSignature.length !== 88) return null;
  const release = match[1].split('.').map(Number);
  const current = app.getVersion().split('.').map(Number);
  const firstDifference = release.findIndex((part, index) => part !== current[index]);
  if (firstDifference === -1 || release[firstDifference] <= current[firstDifference]) return null;
  const signature = Buffer.from(encodedSignature, 'base64');
  const payload = Buffer.from(`polya-update-v1\nstudentWindows\n${match[1]}\n${build}\n${expectedHash}\n`);
  return signature.length === 64 && verify(null, payload, updateSigningKey, signature) ? raw : null;
}

async function downloadInstaller(url, expectedHash, file) {
  const signal = AbortSignal.timeout(10 * 60 * 1000);
  const options = { redirect: 'manual', signal };
  let response = await fetch(url, options);
  if ([301, 302, 303, 307, 308].includes(response.status)) {
    const location = response.headers.get('location');
    await response.body?.cancel();
    const asset = location && new URL(location, url);
    if (!asset || asset.origin !== 'https://release-assets.githubusercontent.com' || asset.username || asset.password) {
      throw new Error('Ссылка на установщик ведёт за пределы хранилища GitHub.');
    }
    response = await fetch(asset, options);
  }
  const advertised = Number(response.headers.get('content-length'));
  if (response.status !== 200 || !response.body || advertised > maxInstallerSize) {
    await response.body?.cancel();
    throw new Error('Не удалось скачать установщик.');
  }
  const digest = createHash('sha256');
  let bytes = 0;
  const verify = new Transform({
    transform(chunk, _encoding, callback) {
      bytes += chunk.length;
      if (bytes > maxInstallerSize) return callback(new Error('Файл установки слишком большой.'));
      digest.update(chunk);
      callback(null, chunk);
    },
  });
  await pipeline(Readable.fromWeb(response.body), verify, fs.createWriteStream(file, { flags: 'wx', mode: 0o600 }), { signal });
  if (!bytes || digest.digest('hex') !== expectedHash) throw new Error('Проверка контрольной суммы установщика не прошла.');
}

async function installUpdate(event, url, expectedHash, build, signature) {
  if (!trusted(event) || updating || process.platform !== 'win32') return false;
  function status(phase, message) {
    if (!event.sender.isDestroyed() && topPage(event.sender.getURL())) event.sender.send('polya-update-status', phase, message);
  }
  const source = verifiedRelease(url, expectedHash, build, signature);
  if (!source) {
    status('error', 'Не удалось проверить источник обновления.');
    return false;
  }
  const installed = path.join(process.env.LOCALAPPDATA || app.getPath('appData'), 'Programs', 'PolyaStudent', 'PolyaStudent.exe');
  if (path.resolve(process.execPath).toLowerCase() !== path.resolve(installed).toLowerCase()) {
    status('error', 'Обновление доступно для «Полей», установленных через официальный установщик.');
    return false;
  }
  updating = true;
  let staging;
  try {
    status('downloading', 'Скачиваю и проверяю обновление…');
    staging = await fs.promises.mkdtemp(path.join(app.getPath('temp'), 'PolyaUpdate-'));
    const installer = path.join(staging, path.posix.basename(new URL(source).pathname));
    await downloadInstaller(source, expectedHash, installer);
    if (!trusted(event) || !await event.sender.executeJavaScript('window.notesPrepareUpdate?.()')) {
      throw new Error('Не удалось сохранить заметки перед обновлением.');
    }
    const child = spawn(installer, ['/UPDATEPID=' + process.pid], { detached: true, stdio: 'ignore' });
    await once(child, 'spawn');
    child.unref();
    status('installing', 'Закрываю «Поля» для запуска установщика…');
    setImmediate(() => app.quit());
    return true;
  } catch (error) {
    if (staging) await fs.promises.rm(staging, { recursive: true, force: true }).catch(() => {});
    status('error', error.message || 'Не удалось запустить обновление.');
    updating = false;
    return false;
  }
}

function enqueue(args, cwd = process.cwd()) {
  for (const arg of args) {
    if (typeof arg !== 'string' || arg.startsWith('-') || path.extname(arg).toLowerCase() !== '.polya' ||
        /^[a-z][a-z0-9+.-]*:\/\//i.test(arg) || /^[\\/]{2}/.test(arg)) continue;
    waiting.push(path.resolve(cwd, arg));
  }
  void drain();
}
async function drain() {
  if (draining || !ready || !win || win.isDestroyed()) return;
  draining = true;
  try {
    while (ready && waiting.length && win && !win.isDestroyed()) {
      let handle;
      try {
        const name = waiting.shift();
        handle = await fs.promises.open(name, 'r');
        const info = await handle.stat();
        if (!info.isFile()) throw Error();
        active = { handle, size:info.size, token:randomUUID(), name:path.basename(name) };
        await win.webContents.executeJavaScript(
          '(async()=>{const p=await window.NotesWindows.openedArchive();if(p)await window.notesOpenPackage(p);})()'
        );
      } catch {
        if (win && !win.isDestroyed() && ready) await dialog.showMessageBox(win, { type:'warning',
          message:'Не удалось открыть файл .polya', detail:'Проверь, что файл доступен, и открой его ещё раз.' });
      } finally {
        active = null;
        if (handle) await handle.close().catch(() => {});
      }
    }
  } finally { draining = false; }
}

function fileResponse(stream, type, size) {
  return new Response(stream, {headers:{
    'Content-Type':type, 'Content-Length':String(size), 'X-Content-Type-Options':'nosniff',
    'Content-Security-Policy':policy, 'Cache-Control':'no-store'
  }});
}
async function serve(request) {
  const u = libraryUrl(request.url);
  if (!u || !['HEAD','GET'].includes(request.method)) return new Response(null, {status:403});
  try {
    const pathname = decodeURIComponent(u.pathname || '/');
    if (pathname.startsWith('/__open/')) {
      if (!active || pathname !== '/__open/' + active.token) return new Response(null, {status:404});
      const body = request.method === 'HEAD' || !active.size ? null :
        Readable.toWeb(active.handle.createReadStream({start:0, end:active.size-1, autoClose:false}));
      return fileResponse(body, 'application/octet-stream', active.size);
    }
    const parts = pathname === '/' ? ['index.html'] : pathname.slice(1).split('/');
    if (parts.some(p => !p || p === '.' || p === '..' || /[\\:\0]/.test(p))) return new Response(null, {status:404});
    const file = path.join(webRoot, ...parts);
    const info = await fs.promises.stat(file);
    if (!info.isFile()) return new Response(null, {status:404});
    const body = request.method === 'HEAD' || !info.size ? null : Readable.toWeb(fs.createReadStream(file));
    return fileResponse(body, mime[path.extname(file)] || 'application/octet-stream', info.size);
  } catch { return new Response(null, {status:404}); }
}
function createWindow() {
  win = new BrowserWindow({
    title:'Поля · Ученик', width:1200, height:800, minWidth:365, minHeight:430,
    backgroundColor:'#f6f7f4', autoHideMenuBar:true,
    webPreferences:{ preload:path.join(__dirname,'preload.cjs'), sandbox:true, contextIsolation:true,
      nodeIntegration:false, webSecurity:true, webviewTag:false, navigateOnDragDrop:false }
  });
  const wc = win.webContents;
  // HTTP product tokens must be ASCII. Keep the localized product name for the window and installer.
  const product = app.getName().replace(/\s/g, '') + '/' + app.getVersion();
  wc.setUserAgent(wc.getUserAgent().replace(product, 'PolyaStudent/' + app.getVersion()));
  wc.setWindowOpenHandler(({url}) => { external(url); return {action:'deny'}; });
  wc.on('will-navigate', (event, url) => { if (!topPage(url)) { event.preventDefault(); external(url); } });
  wc.on('will-attach-webview', event => event.preventDefault());
  wc.on('did-start-navigation', (_event, _url, sameDocument, mainFrame) => { if (mainFrame && !sameDocument) ready = false; });
  win.on('closed', () => { win = null; ready = false; });
  void win.loadURL(origin + '/');
}
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', (_e, argv, cwd) => {
    if (win) { if (win.isMinimized()) win.restore(); win.focus(); }
    enqueue(argv.slice(1), cwd);
  });
  app.on('window-all-closed', () => app.quit());
  ipcMain.on('polya-ready', e => { if (trusted(e)) { ready = true; void drain(); } });
  ipcMain.handle('polya-opened-archive', e => {
    if (trusted(e) && active) return { url:origin + '/__open/' + active.token, name:active.name };
    return null;
  });
  ipcMain.handle('polya-install-update', installUpdate);
  app.whenReady().then(() => {
    Menu.setApplicationMenu(null);
    const sess = session.defaultSession;
    sess.setPermissionRequestHandler((wc, permission, callback, details) =>
      callback(clipboardPermission(wc, permission, details)));
    sess.setPermissionCheckHandler((wc, permission, origin, details) =>
      clipboardPermission(wc, permission, details, origin));
    sess.protocol.handle('polya-student', serve);
    enqueue(process.argv.slice(1));
    createWindow();
  });
}
