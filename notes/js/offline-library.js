import { catalog, subtree } from './catalog.js';
import { attachmentBlob } from './cloud.js';
import { localFileSizes } from './local.js';
import { button, element } from './text.js';
import { choose } from './ui.js';

function formatBytes(value) {
  const unit = value >= 1024 ** 3 ? ['ГБ', 1024 ** 3] : value >= 1024 ** 2 ? ['МБ', 1024 ** 2] : ['КБ', 1024];
  return (value / unit[1]).toLocaleString('ru', { maximumFractionDigits: 1 }) + ' ' + unit[0];
}

export function offlineContents(scope, records, rootId) {
  const { active } = catalog(records.filter(row => row.library === scope));
  const included = rootId ? subtree(active, rootId) : active;
  const files = new Map();
  for (const item of included) for (const file of item.data.attachments ?? []) files.set(file.id, file);
  return { files: [...files.values()], notes: included.filter(item => item.data.kind !== 'folder').length };
}

export async function ensureOfflinePdf(signal) {
  if (document.documentElement.dataset.bundled === 'true') return 'bundled';
  if (!navigator.serviceWorker?.controller || !window.caches) throw new Error('Открой веб-приложение повторно при подключении к сети.');
  const { pdfBase } = await import('./pdf-runtime.js');
  const cache = await caches.open('biovision-notes-assets-v1');
  for (const path of ['pdf.mjs', 'pdf.worker.mjs']) {
    signal?.throwIfAborted();
    const url = pdfBase + path;
    if (!await cache.match(url)) await cache.add(new Request(url, { signal }));
  }
  return 'core';
}

function checked(scope, getScope, signal) {
  signal?.throwIfAborted();
  if (scope !== getScope()) throw new DOMException('Открыта другая библиотека', 'AbortError');
}

// Track actual IndexedDB Blobs, including when the record has no .size field
// (old libraries and linked homework). Only one download is in flight at a time.
export async function prepareOffline({ scope, getScope, files, signal, progress = () => {} }) {
  const ready = new Map(), failed = new Map();
  for (const file of files) {
    checked(scope, getScope, signal);
    progress({ current: file });
    try {
      const blob = await attachmentBlob(scope, file.id, file, { signal });
      checked(scope, getScope, signal);
      if (!(blob instanceof Blob)) throw new Error('Пустой ответ хранилища');
      ready.set(file.id, blob.size);
      progress({ file, bytes: blob.size });
    } catch (error) {
      checked(scope, getScope, signal);
      const reason = error.message ?? String(error);
      failed.set(file.id, reason);
      progress({ file, reason });
    }
  }
  return { ready, failed };
}

export function openOfflineLibrary({ scope, getScope, records, rootId = null }) {
  const { files, notes } = offlineContents(scope, records, rootId);
  const pdf = files.some(file => file.mime === 'application/pdf');
  choose('Вложения без интернета', (dialog, close, lifetime) => {
    const where = records.find(row => row.library === scope && row.id === rootId)?.data.title ?? 'Вся библиотека';
    dialog.append(element('p', where));
    const status = element('p', 'Проверяю файлы на устройстве…');
    status.setAttribute('role', 'status');
    const viewer = element('p', '', 'muted');
    const failedList = element('ul');
    const ready = new Map(), failed = new Map();
    let running, checkedFiles = false, pdfReady = false;
    function display(current) {
      const bytes = Array.from(ready.values()).reduce((sum, size) => sum + size, 0);
      status.textContent = 'Заметок · ' + notes + '. Файлов на устройстве · ' + ready.size + ' из ' + files.length +
        (ready.size ? ' (' + formatBytes(bytes) + ')' : '') + (current ? '. Загружаю ' + current.name : '.');
      failedList.replaceChildren(...files.filter(file => failed.has(file.id)).map(file =>
        element('li', file.name + ' — ' + failed.get(file.id))));
      failedList.hidden = failed.size === 0;
      action.textContent = failed.size || viewer.dataset.failed ? 'Повторить' : 'Сохранить на устройстве';
      action.disabled = Boolean(running) || !checkedFiles || ready.size === files.length && (!pdf || pdfReady);
      stop.hidden = !running;
    }
    const action = button('Сохранить на устройстве', async () => {
      if (running) return;
      running = new AbortController();
      const signal = running.signal;
      const abort = () => running?.abort();
      lifetime.addEventListener('abort', abort, { once: true });
      try {
        checked(scope, getScope, signal);
        delete viewer.dataset.failed;
        await prepareOffline({ scope, getScope, files: files.filter(file => !ready.has(file.id)), signal,
          progress(part) {
            if (part.file) {
              if (part.reason) failed.set(part.file.id, part.reason);
              else { ready.set(part.file.id, part.bytes); failed.delete(part.file.id); }
            }
            display(part.current);
          },
        });
        checked(scope, getScope, signal);
        if (pdf && !pdfReady) {
          viewer.textContent = 'Проверяю модуль просмотра PDF…';
          try {
            const mode = await ensureOfflinePdf(signal);
            checked(scope, getScope, signal);
            pdfReady = true;
            viewer.textContent = mode === 'bundled' ? 'Просмотрщик PDF встроен в приложение.'
              : 'Основной просмотрщик PDF сохранён. Отдельным документам могут потребоваться дополнительные шрифты или кодеки.';
          } catch (error) {
            checked(scope, getScope, signal);
            viewer.dataset.failed = 'true';
            viewer.textContent = 'PDF можно сохранить как файл. Модуль просмотра пока недоступен · ' + error.message;
          }
        }
      } catch (error) {
        if (!lifetime.aborted) viewer.textContent = error.name === 'AbortError' ? 'Загрузка остановлена.' : error.message;
      } finally {
        lifetime.removeEventListener('abort', abort);
        running = null;
        if (!lifetime.aborted) display();
      }
    }, 'primary');
    const stop = button('Остановить', () => running?.abort());
    stop.hidden = true;
    action.disabled = true;
    dialog.append(status, viewer, failedList, action, stop, button('Закрыть', close));

    async function inspect() {
      checked(scope, getScope, lifetime);
      const sizes = await localFileSizes(scope, files.map(file => file.id));
      for (const file of files) {
        const bytes = sizes.get(file.id);
        if (bytes !== undefined && (!Number.isSafeInteger(file.size) || bytes === file.size)) ready.set(file.id, bytes);
      }
      checked(scope, getScope, lifetime);
      if (pdf && document.documentElement.dataset.bundled === 'true') {
        pdfReady = true;
        viewer.textContent = 'Просмотрщик PDF встроен в приложение.';
      }
      checkedFiles = true;
      display();
    }
    inspect().catch(error => { if (!lifetime.aborted) status.textContent = error.message; });
  });
}
