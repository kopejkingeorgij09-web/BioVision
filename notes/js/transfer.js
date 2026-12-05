import { copyLibrary, list, listHeads, restoreBackup } from './local.js';
import { courseSource } from './course-update.js';
import { exportBackup, prepareImport, readBackup, saveFile } from './backup.js';
import { attachmentBlob } from './cloud.js';
import { catalog, subtree } from './catalog.js';
import { button, element } from './text.js';
import { $, choose, message, report } from './ui.js';
import { phagiVisible } from './phagi-policy.js';

function archivePicker(selected) {
  const picker = element('input');
  picker.type = 'file';
  picker.accept = '.polya,application/octet-stream';
  picker.hidden = true;
  picker.onchange = () => {
    const [file] = picker.files;
    picker.value = '';
    if (file) void selected(file);
  };
  return picker;
}

export function createTransfer({ getScope, titleOf, settle, refresh, queue }) {
  function transfers(rootId = null) {
    const owner = getScope();
    const scoped = typeof rootId === 'string';
    const title = scoped ? titleOf(rootId) : '';
    if (scoped && title == null) return message('Объект уже недоступен.');
    choose(scoped ? 'Копия «' + title + '»' : 'Резервная копия', (dialog, close, signal) => {
      const active = () => !signal.aborted && dialog.open && owner === getScope();
      const status = element('p', scoped
        ? 'Файл .polya содержит выбранный объект, его вложения и содержимое вложенных папок.'
        : 'Файл .polya переносит папки, заметки и вложения между устройствами.', 'muted');
      status.setAttribute('role', 'status');
      const picker = archivePicker(file => run(async () => {
        const archive = await readBackup(file);
        if (!active()) return;
        confirmTransfer(owner, 'Восстановить копию?', 'Восстановить',
          [element('p', file.name), element('p', 'Содержимое будет добавлено в открытую библиотеку. Совпадающие записи будут проверены перед восстановлением.', 'muted')],
          () => restoreBackup(owner, archive));
      }));
      const load = button('Восстановить из файла', () => picker.click());
      const down = button('Сохранить копию', () => run(async () => {
        await settle();
        if (!active()) return;
        let records = (await list('items', owner)).filter(phagiVisible);
        if (!active()) return;
        let basename = 'Поля';
        if (scoped) {
          records = subtree(catalog(records).active, rootId);
          const root = records.find(item => item.id === rootId);
          if (!root) throw new Error('Объект уже недоступен.');
          basename = root.data.title.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-').trim().slice(0, 80) || 'Поля';
          records = records.map(item => item === root ? { ...item, data: { ...item.data, parent: null } } : item);
        }
        const result = await exportBackup(records, (id, file) => {
          if (!active()) throw new DOMException('Отменено', 'AbortError');
          return attachmentBlob(owner, id, file, { signal });
        });
        if (!active()) return;
        const filename = basename + '-' + new Date().toISOString().slice(0, 10) + '.polya';
        const download = async () => {
          if (!active()) return;
          const saved = await saveFile(result.blob, filename);
          if (active()) status.textContent = saved ? 'Копия подготовлена. Объектов · ' + result.count : 'Сохранение отменено.';
        };
        if (result.missing.length) {
          status.textContent = 'Недоступны вложения (' + result.missing.length + '). Можно сохранить остальные данные или подключиться к сети и повторить.';
          status.append(button('Сохранить доступные данные', () => run(download)));
        } else await download();
      }), 'primary');

      async function run(action) {
        if (!active() || down.disabled) return;
        down.disabled = load.disabled = true;
        status.textContent = 'Подготовка…';
        try { await action(); }
        catch (error) { if (active()) status.textContent = error.message; }
        finally { down.disabled = load.disabled = false; }
      }

      dialog.append(status, down);
      if (!scoped) dialog.append(load, picker);
      dialog.append(button('Закрыть', close));
    });
  }

  function importFolder() {
    const owner = getScope();
    choose('Импорт папки', (dialog, close, signal) => {
      const status = element('p', 'Выбери полученный файл .polya с заметками и вложениями.', 'muted');
      status.setAttribute('role', 'status');
      const picker = archivePicker(async file => {
        load.disabled = true;
        status.textContent = 'Проверяю файл…';
        try {
          const archive = await readBackup(file);
          if (signal.aborted || owner !== getScope()) return;
          confirmFolder(owner, file.name, archive);
        } catch (error) {
          if (!signal.aborted) status.textContent = error.message;
        } finally { load.disabled = false; }
      });
      const load = button('Выбрать файл .polya', () => picker.click(), 'primary');
      dialog.append(status, picker, load, button('Закрыть', close));
    });
  }

  function confirmFolder(owner, name, archive) {
    const items = archive.items.filter(item => !item.deleted);
    if (!items.length) throw new Error('В файле нет заметок или папок для импорта.');
    const destination = owner === 'local'
      ? 'Папка появится в локальной библиотеке.'
      : 'Папка появится в аккаунте и синхронизируется с другими устройствами.';
    return confirmTransfer(owner, 'Импортировать в библиотеку?', 'Импортировать',
      [element('p', name), element('p', destination + ' Повторный импорт сохранит твои правки.', 'muted')],
      async () => {
        const incoming = { ...archive, items };
        // Match the IDs produced when this folder was first imported offline
        // and later copied from the device's local library into the account.
        if (owner !== 'local') Object.assign(incoming, await prepareImport('local', incoming, true));
        return restoreBackup(owner, incoming, { asCopies: true });
      });
  }

  async function importPackage(file) {
    const owner = getScope();
    const archive = await readBackup(file);
    const dialog = $('dialog');
    while (dialog.open) await new Promise(resolve => dialog.addEventListener('close', resolve, { once: true }));
    if (owner !== getScope()) throw new Error('Библиотека изменилась. Открой файл ещё раз.');
    return confirmFolder(owner, file.name, archive);
  }

  function confirmTransfer(owner, title, label, explanation, perform) {
    return new Promise(resolve => choose(title, (dialog, close, signal) => {
      const active = () => !signal.aborted && dialog.open && owner === getScope();
      const cancel = button('Отмена', close);
      const apply = button(label, async () => {
        if (!active() || apply.disabled) return;
        apply.disabled = cancel.disabled = true;
        try {
          const result = await queue(() => active() ? perform() : undefined);
          if (!active() || !result) return;
          await refresh();
          if (!active()) return;
          resolve(result);
          close();
          message(summary(result));
        } catch (error) { if (active()) report(error); }
        finally { apply.disabled = cancel.disabled = false; }
      }, 'primary');
      signal.addEventListener('abort', () => resolve(null), { once: true });
      dialog.addEventListener('cancel', event => { if (apply.disabled) event.preventDefault(); }, { signal });
      dialog.append(...explanation, apply, cancel);
    }));
  }

  function copyLocal() {
    const owner = getScope();
    if (owner === 'local') return;
    confirmTransfer(owner, 'Скопировать заметки в аккаунт?', 'Скопировать в аккаунт',
      [element('p', 'Папки, заметки и вложения локальной библиотеки этого устройства появятся в аккаунте после синхронизации. Исходная копия останется на устройстве.')],
      () => copyLibrary('local', owner));
  }

  async function offerLocalCopy() {
    const owner = getScope();
    if (owner === 'local') return;
    const heads = await listHeads('local');
    if (owner === getScope() && heads.some(item => !item.deleted)) copyLocal();
  }
  async function installCourse(file) {
    const owner = getScope();
    const archive = await readBackup(file);
    if (archive.source !== courseSource || !archive.items.length || archive.items.some(item =>
      item.deleted || !Number.isSafeInteger(item.data.polyaCourseRevision) || item.data.polyaCourseRevision <= 0)) {
      throw new Error('Файл не является проверяемой поставкой курса.');
    }
    const prepared = await prepareImport(owner, archive);
    const home = prepared.items.find(entry => entry.data.notebookMetadata?.polyaMap === 'home');
    const folder = prepared.items.find(entry => entry.id === home?.data.parent && entry.data.kind === 'folder');
    if (!home || !folder) throw new Error('В поставке отсутствует стартовая тетрадь или папка курса.');
    const result = await queue(() => {
      if (owner !== getScope()) throw new Error('Во время импорта сменилась библиотека.');
      return restoreBackup(owner, archive);
    });
    if (owner !== getScope()) throw new Error('После импорта сменилась библиотека.');
    await refresh();
    message(summary(result));
    return { ...result, homeId: home.id, folderId: folder.id };
  }

  return { transfers, importFolder, importPackage, copyLocal, offerLocalCopy, installCourse };
}

function summary({ added, updated, skipped, missing }) {
  let text = 'Добавлено ' + added + ' · обновлено ' + updated + ' · пропущено ' + skipped;
  if (missing.length) text += ' · недоступных вложений ' + missing.length;
  return text;
}
