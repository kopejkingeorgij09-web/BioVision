import { courseSource } from './course-update.js';
import { ownPhagiEntry, phagiStudent, phagiVisible } from './phagi-policy.js';
import { validPythonNotebook } from './python-notebook.js';

// The binary container stays compatible with POLYA1 archives. Offsets are in
// bytes from the end of the UTF-8 JSON manifest; large files remain Blob slices.
const magic = 'POLYA1\n';
const prefixSize = magic.length + 12;
const uuidPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const invalid = () => new Error('Формат резервной копии повреждён или не поддерживается');
const identifier = value => typeof value === 'string' && value.length > 0 && value.length <= 250;
const byteLength = n => Number.isSafeInteger(n) && n >= 0;
const uniqueIds = list => Array.isArray(list) && list.every(entry => object(entry) && identifier(entry.id)) &&
  new Set(list.map(entry => entry.id)).size === list.length;

function validMarks(mark) {
  return object(mark) && (mark.strokes == null || uniqueIds(mark.strokes) && mark.strokes.every(stroke =>
    Array.isArray(stroke.points) && stroke.points.every(point => Array.isArray(point) && point.length >= 2 &&
      Number.isFinite(point[0]) && Number.isFinite(point[1])))) &&
    (mark.texts == null || uniqueIds(mark.texts));
}

function validPageSize(size) {
  return object(size) && Number.isFinite(size.width) && Number.isFinite(size.height) && size.width > 0 && size.height > 0;
}

function validPage(page) {
  return validMarks(page) && (page.paperSize === undefined || validPageSize(page.paperSize)) &&
    (page.pdf === undefined || validPageSize(page.pdf) && identifier(page.pdf.fileId) &&
      Number.isSafeInteger(page.pdf.page) && page.pdf.page >= 1);
}

function validSource(source) {
  if (!object(source) || typeof source.taskId !== 'string' || !/^[\w-]{1,160}$/.test(source.taskId) ||
      source.sourcePath !== 'tasks/' + source.taskId || typeof source.key !== 'string' ||
      !source.key.startsWith(source.sourcePath + '/')) return false;
  const file = source.key.slice(source.sourcePath.length + 1);
  if (!/^[\w-]{1,160}$/.test(file) ||
      file.startsWith('S') && file.lastIndexOf('-') > 1 && file.slice(1, file.lastIndexOf('-')) !== phagiStudent) return false;
  return !source.links || Array.isArray(source.links) && source.links.every(link => {
    try {
      const target = new URL(link);
      return target.protocol === 'https:' && !target.username && !target.password;
    } catch { return false; }
  });
}

function validItem({ id, data, deleted, modified }) {
  if (!uuidPattern.test(id) || !object(data) || typeof data.title !== 'string' ||
      !['folder', 'board', 'pages', 'text'].includes(data.kind) ||
      (modified !== undefined && !byteLength(modified)) || (deleted !== undefined && typeof deleted !== 'boolean')) return false;
  if (data.tags !== undefined && (!Array.isArray(data.tags) || data.tags.some(tag => typeof tag !== 'string'))) return false;
  if (data.phagi && !validSource(data.phagi)) return false;
  if (data.kind === 'text' && typeof data.body !== 'string') return false;
  if (data.format === 'python' && !validPythonNotebook(data)) return false;
  if (['board', 'pages'].includes(data.kind) && !(uniqueIds(data.pages) && data.pages.every(validPage))) return false;
  if (data.attachments !== undefined && !(uniqueIds(data.attachments) && data.attachments.every(file =>
    typeof file.mime === 'string' && typeof file.name === 'string' &&
    (!file.phagiKey || file.phagiKey === data.phagi?.key) &&
    (!file.marks || object(file.marks) && Object.values(file.marks).every(validMarks))))) return false;
  return true;
}

async function digest(string) {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(string)));
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}

function attachments(items) {
  const files = new Map();
  for (const item of items) {
    for (const entry of item.data.attachments ?? []) files.set(entry.id, entry);
  }
  return files;
}

// A streaming CRC detects damaged file payloads without allocating a second
// copy of a large lecture PDF. Legacy manifests did not include checksums.
const crcTable = Uint32Array.from({ length: 256 }, (_, i) => {
  for (let bit = 0; bit < 8; bit++) i = (i >>> 1) ^ (i & 1 ? 0xedb88320 : 0);
  return i >>> 0;
});
const chunkSize = 1024 * 1024;
function checksumChunk(value, bytes) {
  for (const byte of bytes) value = (value >>> 8) ^ crcTable[(value ^ byte) & 255];
  return value;
}
const checksumText = value => ((value ^ 0xffffffff) >>> 0).toString(16).padStart(8, '0');

async function crc32(blob) {
  let value = 0xffffffff;
  for (let offset = 0; offset < blob.size; offset += chunkSize) {
    value = checksumChunk(value, new Uint8Array(await blob.slice(offset, offset + chunkSize).arrayBuffer()));
  }
  return checksumText(value);
}

async function unpackAttachment(file, start, entry) {
  // IndexedDB in WebKit persists a File.slice with its entire backing archive.
  // Build independent byte-backed pieces and discard each temporary buffer.
  const parts = [];
  let value = 0xffffffff;
  for (let offset = 0; offset < entry.size; offset += chunkSize) {
    const end = start + Math.min(entry.size, offset + chunkSize);
    const bytes = new Uint8Array(await file.slice(start + offset, end).arrayBuffer());
    if (entry.crc32 !== undefined) value = checksumChunk(value,bytes);
    parts.push(new Blob([bytes]));
  }
  if (entry.crc32 !== undefined && checksumText(value) !== entry.crc32) throw new Error('Вложение в резервной копии повреждено');
  return new Blob(parts,{type:entry.mime});
}

export async function exportBackup(records, blobOf) {
  const items = records.filter(item => !item.data.purged);
  const files = [], parts = [], missing = [];
  let offset = 0;
  for (const entry of attachments(items).values()) {
    try {
      const blob = await blobOf(entry.id, entry);
      if (!(blob instanceof Blob)) throw new Error();
      files.push({ id: entry.id, mime: entry.mime || blob.type, offset, size: blob.size, crc32: await crc32(blob) });
      parts.push(blob);
      offset += blob.size;
    } catch { missing.push(entry.name || entry.id); }
  }
  const source = items[0]?.library ? await digest(items[0].library) : undefined;
  const header = new TextEncoder().encode(JSON.stringify({
    format: 'polya-backup', version: 1, created: new Date().toISOString(), source,
    items: items.map(({ id, data, modified, deleted }) => ({ id, data, deleted, modified })), files,
  }));
  const blob = new Blob([magic, String(header.length).padStart(12, '0'), header, ...parts], { type: 'application/octet-stream' });
  return { blob, count: items.filter(item => !item.deleted).length, missing };
}

export async function incomingBackupFile(response, name) {
  if (!response.ok || !response.body) throw new Error('Не удалось прочитать файл .polya. Открой его ещё раз.');
  // Android can report other attachments as the same MIME type. Read the
  // signature before buffering the document received from another app.
  const preview = response.clone().body.getReader();
  let matched = 0;
  try {
    while (matched < magic.length) {
      const { value } = await preview.read();
      if (!value) throw invalid();
      for (let i = 0; i < value.length && matched < magic.length; i++, matched++) {
        if (value[i] !== magic.charCodeAt(matched)) throw new Error('Выбери файл резервной копии «Полей» (.polya)');
      }
    }
  } catch (error) {
    void response.body.cancel().catch(() => {});
    throw error;
  } finally {
    void preview.cancel().catch(() => {});
  }
  return new File([await response.blob()], name || 'Папка.polya');
}

export async function readBackup(file) {
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const prefix = decoder.decode(await file.slice(0, prefixSize).arrayBuffer());
  if (!prefix.startsWith(magic)) throw new Error('Выбери файл резервной копии «Полей» (.polya)');
  const lengthText = prefix.slice(magic.length);
  const end = prefixSize + Number(lengthText);
  if (!/^\d{12}$/.test(lengthText) || end > file.size || end === prefixSize) throw invalid();
  let archive;
  try { archive = JSON.parse(decoder.decode(await file.slice(prefixSize, end).arrayBuffer())); }
  catch { throw invalid(); }
  if (archive?.format !== 'polya-backup' || archive.version !== 1 || !uniqueIds(archive.items) ||
      !archive.items.every(validItem) || !uniqueIds(archive.files) ||
      (archive.source !== undefined && !/^[a-f0-9]{64}$/.test(archive.source))) throw invalid();
  const referenced = attachments(archive.items);
  let position = 0;
  const files = [];
  for (const entry of archive.files) {
    if (!referenced.has(entry.id) || entry.offset !== position || !byteLength(entry.size) ||
        position + entry.size > file.size - end || typeof entry.mime !== 'string') throw invalid();
    position += entry.size;
    const blob = await unpackAttachment(file, end + entry.offset, entry);
    files.push({ id: entry.id, blob });
  }
  if (end + position !== file.size) throw invalid();
  return { items: archive.items, files, source: archive.source, created: archive.created };
}

// Cloud rows have globally unique ids. Copies entering another account need
// stable new keys so a retry never duplicates notes or overwrites originals.
async function copyId(library, kind, id) {
  const hex = await digest(JSON.stringify(['polya-copy-v1', library, kind, id]));
  return [hex.slice(0, 8), hex.slice(8, 12), '8' + hex.slice(13, 16), 'a' + hex.slice(17, 20), hex.slice(20, 32)].join('-');
}

export async function prepareImport(library, archive, asCopies = false) {
  // Archives without an owner fingerprint predate cross-account exports.
  // Copy into an authenticated library to avoid collisions with global row ids.
  const own = archive.source ? archive.source === await digest(library) : library === 'local';
  if (own && !asCopies) return { ...archive, copies: false };
  const notes = new Map(), files = new Map();
  await Promise.all(archive.items.map(async item => notes.set(item.id, await copyId(library, 'note', item.id))));
  const entries = attachments(archive.items);
  const fileIds = new Set(entries.keys());
  if (archive.source === courseSource) for (const file of entries.values()) if (uuidPattern.test(file.polyaCourseAsset || '')) fileIds.add(file.polyaCourseAsset);
  await Promise.all(Array.from(fileIds, async id => files.set(id, await copyId(library, 'file', id))));
  const allowed = archive.items.filter(item => phagiVisible(item) &&
    (!item.data.phagi || ownPhagiEntry(item.data.phagi) && validSource(item.data.phagi)));
  const noteLinks = source => source.replace(/\[\[([a-f0-9-]{36})(?=\||\]\])/gi,
    (text, id) => notes.has(id) ? '[[' + notes.get(id) : text);
  const items = allowed.map(entry => {
    const data = { ...entry.data, parent: notes.get(entry.data.parent) ?? null };
    // Personal copies are plain documents, independent of the source account's
    // homework integration and of any submission / publication permissions.
    delete data.phagi;
    delete data.phagiFolder;
    if (data.conflict) data.conflict = { ...data.conflict, original: notes.get(data.conflict.original) ?? null };
    if (data.resume?.target?.file) data.resume = {
      ...data.resume, target: { ...data.resume.target, file: files.get(data.resume.target.file) ?? data.resume.target.file },
    };
    if (data.body) data.body = noteLinks(data.body);
    if (data.kind === 'pages') data.pages = data.pages.map(page => page.pdf ? {
      ...page, pdf: { ...page.pdf, fileId: files.get(page.pdf.fileId) ?? page.pdf.fileId },
    } : page);
    if (data.format === 'python') {
      data.cells = data.cells.map(cell => cell.cell_type === 'markdown' ? { ...cell, source: noteLinks(cell.source) } : cell);
    }
    if (data.attachments) data.attachments = data.attachments.map(entry => {
      const file = { ...entry, id: files.get(entry.id) };
      if (archive.source === courseSource && files.has(entry.polyaCourseAsset)) file.polyaCourseAsset = files.get(entry.polyaCourseAsset);
      delete file.phagiKey;
      return file;
    });
    return { ...entry, id: notes.get(entry.id), data };
  });
  return { copies: true, items, files: archive.files.map(file => ({ ...file, id: files.get(file.id) })) };
}

let sequence = 0;
const saves = new Map();
if (typeof window !== 'undefined') {
  window.notesBackupSaved = (id, saved, message) => {
    const pending = saves.get(id);
    if (!pending) return;
    saves.delete(id);
    if (message) pending.reject(new Error(message));
    else pending.resolve(saved);
  };
}

export async function saveFile(blob, name) {
  const native = window.NotesAndroid;
  if (native?.beginBackupExport) {
    const id = ++sequence;
    if (!native.beginBackupExport(id, name)) throw new Error('Дождись завершения предыдущего сохранения.');
    try {
      const size = 3 * 16384;
      for (let i = 0; i < blob.size; i += size) {
        const bytes = new Uint8Array(await blob.slice(i, i + size).arrayBuffer());
        if (!native.appendPdfChunk(btoa(String.fromCharCode(...bytes)))) throw new Error('Не удалось записать резервную копию.');
      }
      const completion = new Promise((resolve, reject) => saves.set(id, { resolve, reject }));
      native.finishPdfExport();
      return await completion;
    } catch (error) {
      saves.delete(id);
      native.cancelPdfExport();
      throw error;
    }
  }
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  return true;
}
