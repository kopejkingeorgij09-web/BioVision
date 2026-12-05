import { saveFile } from './backup.js';
import { connectJupyter } from './jupyter-kernel.js';
import { mountPythonEditor } from './python-editor.js';
import { workspaceAttachments, workspaceFile } from './python-files.js';
import { exportIpynb } from './python-notebook.js';

// A tab owns its Python session. Navigation can detach the editor from the
// document without discarding variables or redirecting background cell output.
export function pythonWorkspace({ getItem, update, readAttachment, importNotebook, openNote, askLink }) {
  const controller = new AbortController();
  const root = document.createElement('section');
  root.className = 'python-workspace';
  function item() {
    if (controller.signal.aborted) throw new DOMException('Блокнот закрыт', 'AbortError');
    const row = getItem();
    if (!row || row.deleted || row.data.trashedAt) throw new Error('Блокнот уже закрыт');
    return row;
  }
  const getFiles = () => workspaceAttachments(item().data.attachments);
  const editor = mountPythonEditor({
    root, getData: () => item().data, update, signal: controller.signal, openNote, importNotebook, askLink,
    downloadFile: saveFile, connectJupyter, getFiles,
    exportNotebook() {
      const data = item().data;
      const name = data.title.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_') || 'Блокнот';
      return saveFile(new Blob([exportIpynb(data)], { type: 'application/x-ipynb+json' }), name + '.ipynb');
    },
    async readStepikVideo(name) {
      const file = (item().data.attachments || []).find(entry => entry.polyaStepikVideo === true
        && entry.name === name && entry.mime === 'video/mp4');
      return file ? readAttachment(file.id, file, controller.signal) : null;
    },
    async readSavedFile(id) {
      const file = getFiles().find(entry => entry.id === id);
      if (!file) throw new Error('Файл удалён из блокнота');
      const blob = await readAttachment(id, file, controller.signal);
      return new Uint8Array(await blob.arrayBuffer());
    },
    async saveWorkspaceFile(name, bytes) {
      const { blob, meta } = workspaceFile(name, bytes);
      const previous = getFiles().find(file => file.name === name);
      const aliases = new Map(getFiles().map(file => [file.id, file.name]));
      const files = (item().data.attachments ?? []).filter(file => file.id !== previous?.id)
        .map(file => aliases.has(file.id) && aliases.get(file.id) !== file.name ? { ...file, name: aliases.get(file.id) } : file);
      await update({ attachments: [...files, meta] }, true, { library: item().library, id: meta.id, blob, remote: false });
    },
    removeWorkspaceFile(id) {
      return update({ attachments: (item().data.attachments ?? []).filter(file => !(file.pythonFile && file.id === id)) }, true);
    },
  });
  return { root, editor, close() { controller.abort(); root.remove(); } };
}
