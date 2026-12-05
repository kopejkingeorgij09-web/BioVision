import { button, element } from './text.js';

const repository = 'kopejkingeorgij09-web/BioVision';
const manifest = `https://raw.githubusercontent.com/${repository}/polya-studio-release/notes/release.json`;
const releases = `https://github.com/${repository}/releases/download/`;

export function updatePackage(feed, platform, current) {
  const { code, version, assets } = feed ?? {};
  if (!Number.isSafeInteger(code) || code <= 0 || !/^\d{1,5}\.\d{1,5}\.\d{1,5}$/.test(version)) throw new Error('Неверные данные обновления');
  const asset = assets?.[platform];
  if (code <= current || !asset) return null;
  const { sha256, signature } = asset;
  if (!/^[a-f0-9]{64}$/.test(sha256) || !/^[A-Za-z0-9+/]{86}==$/.test(signature)) throw new Error('Неверные данные установщика');
  const filenames = {
    macos: `Polya-macOS-${version}.zip`,
    android: `Polya-Android-${version}-${code}.apk`,
    studentAndroid: `Polya-Sasha-Android-${version}-${code}.apk`,
    studentWindows: `Polya-Student-Windows-x64-${version}.exe`,
  };
  if (!filenames[platform]) throw new Error('Для этой платформы нет установщика');
  return { code, version, sha256, signature, url: `${releases}polya-v${version}/${filenames[platform]}` };
}

export function nativeUpdates({ version, student, prepare, message }) {
  const android = window.NotesAndroid;
  const windows = window.NotesWindows;
  const mac = window.webkit?.messageHandlers?.notesInstallUpdate;
  const platform = android?.installUpdate ? (student ? 'studentAndroid' : 'android')
    : mac ? 'macos' : windows?.installUpdate ? 'studentWindows' : '';
  if (!platform) return null;

  let phase = 'idle';
  let details = 'Версия ' + version.name;
  let release;
  let displayed;
  const busy = () => ['checking', 'downloading', 'permission', 'installing'].includes(phase);
  function show() {
    if (!displayed) return;
    displayed.status.textContent = details;
    displayed.check.disabled = busy();
    displayed.install.hidden = !release || phase === 'installing';
    displayed.install.disabled = busy();
    if (release) displayed.install.textContent = 'Установить ' + release.version;
  }
  function status(next, text) {
    phase = next;
    details = text;
    show();
    if (['error', 'permission', 'installing', 'ready'].includes(next) && !displayed) message(text);
  }
  window.notesUpdateStatus = status;
  window.notesPrepareUpdate = prepare;
  windows?.onUpdateStatus?.(status);

  async function check() {
    if (busy()) return;
    release = null;
    status('checking', 'Проверяю обновления…');
    try {
      const response = await fetch(manifest, { cache: 'no-store', signal: AbortSignal.timeout(12000) });
      if (!response.ok) throw new Error('Манифест обновлений недоступен');
      release = updatePackage(await response.json(), platform, version.code);
      if (release) status('available', 'Доступна версия ' + release.version);
      else status('idle', 'Установлена актуальная версия ' + version.name);
    } catch (error) {
      status('error', 'Не удалось проверить обновления. ' + error.message);
    }
  }
  async function install() {
    if (!release || busy()) return;
    status('downloading', 'Подготовка обновления…');
    try {
      await prepare();
      const { url, sha256, code, signature } = release;
      if (platform === 'macos') mac.postMessage(release);
      else if (android) android.installUpdate(url, sha256, code);
      else await windows.installUpdate(url, sha256, code, signature);
    } catch (error) {
      status('error', 'Не удалось начать обновление. ' + error.message);
    }
  }

  return (dialog, signal) => {
    const note = element('div', undefined, 'muted');
    note.setAttribute('role', 'status');
    const checkButton = button('Проверить обновления', check);
    const installButton = button('Установить обновление', install, 'primary');
    const controls = { status: note, check: checkButton, install: installButton };
    displayed = controls;
    signal.addEventListener('abort', () => { if (displayed === controls) displayed = null; }, { once: true });
    dialog.append(note, checkButton, installButton);
    show();
  };
}
