// The cloud bucket also serves older Polya clients. Notebook data of any
// binary format travels as base64 text in bounded objects in that bucket.
// IndexedDB, .polya archives and Python always see the original bytes.
const partBytes = 24 * 1024 * 1024;
const maxFileBytes = 50 * 1024 * 1024;
const textExtension = /\.(?:txt|py|csv|tsv|json|ipynb|md|yaml|yml|toml|log)$/i;

// Concurrent offline replacements can introduce two immutable blobs with the
// same filename. Give each a stable, usable path on every device.
export function workspaceAttachments(attachments = []) {
  const files = attachments.filter(file => file.pythonFile);
  const reserved = new Set(files.map(file => file.name)), seen = new Set(), next = new Map();
  return files.sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0).map(file => {
    if (!seen.has(file.name)) { seen.add(file.name); return file; }
    const dot = file.name.lastIndexOf('.');
    const base = dot > 0 ? file.name.slice(0, dot) : file.name;
    const ext = dot > 0 ? file.name.slice(dot) : '';
    let suffix = next.get(file.name) || 2, name;
    do { name = base + ' (' + suffix++ + ')' + ext; } while (reserved.has(name));
    next.set(file.name, suffix);
    reserved.add(name);
    return { ...file, name };
  });
}

export function workspaceFile(name, bytes) {
  if (!name || name === '.' || name === '..' || /[\\/\u0000-\u001f]/u.test(name)) throw new Error('Недопустимое имя файла');
  if (!(bytes instanceof Uint8Array) || bytes.byteLength > maxFileBytes) throw new Error('В блокнот можно сохранить файл до 50 МиБ');
  const mime = textExtension.test(name) ? 'text/plain' : 'application/octet-stream';
  const meta = { id: crypto.randomUUID(), name, size: bytes.byteLength, mime, pythonFile: true };
  if (mime === 'application/octet-stream') meta.pythonEncoding = 'base64';
  return { meta, blob: new Blob([bytes], { type: mime }) };
}

function partCount(file) {
  if (!Number.isSafeInteger(file.size) || file.size < 0 || file.size > maxFileBytes) throw new Error('Неверный размер файла Python');
  return Math.max(1, Math.ceil(file.size / partBytes));
}

function partId(id, part) { return part === 0 ? id : id + '.part' + part; }

export async function uploadPythonFile(file, blob, send) {
  const count = partCount(file);
  if (blob.size !== file.size) throw new Error('Размер локального файла изменился');
  for (let i = 0; i < count; i++) {
    const part = blob.slice(i * partBytes, (i + 1) * partBytes);
    const encoded = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(reader.error);
      reader.onload = () => resolve(reader.result.slice(reader.result.indexOf(',') + 1));
      reader.readAsDataURL(part);
    });
    await send(partId(file.id, i), new Blob([encoded], { type: 'text/plain' }), 'text/plain');
  }
}

export async function downloadPythonFile(file, get) {
  const chunks = [];
  for (let i = 0, count = partCount(file); i < count; i++) {
    const raw = await get(partId(file.id, i));
    const expected = Math.min(partBytes, file.size - i * partBytes);
    if (raw.size !== 4 * Math.ceil(expected / 3)) throw new Error('Передан неполный файл Python');
    const text = await raw.text();
    const bytes = typeof Uint8Array.fromBase64 === 'function' ? Uint8Array.fromBase64(text)
      : Uint8Array.from(atob(text), char => char.charCodeAt(0));
    if (bytes.length !== expected) throw new Error('Повреждён файл Python');
    chunks.push(bytes);
  }
  return new Blob(chunks, { type: file.mime });
}
