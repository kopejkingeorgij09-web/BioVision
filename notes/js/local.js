import { courseBaseline, courseSource, updateCourseRecord } from './course-update.js';
import { prepareImport } from './backup.js';
import { mergeNote, reconcileRecord } from './merge.js';

// V1 and preview V2 stored complete documents in items. A compact head record
// lets an idle sync compare thousands of revisions without cloning their ink.
function headOf({ library, id, operation, revision, pending, deleted, modified }) {
  return { library, id, operation, revision: revision ?? 0, pending: Boolean(pending), deleted: Boolean(deleted), modified };
}
let connection;
function database() {
  if (connection) return connection;
  connection = new Promise((resolve, reject) => {
    const request = indexedDB.open('biovision-notes-v1', 3);
    request.onblocked = () => window.dispatchEvent(new Event('notes-db-blocked'));
    request.onupgradeneeded = event => {
      const db = request.result;
      if (event.oldVersion === 0) {
        for (const name of ['items', 'files']) {
          db.createObjectStore(name, { keyPath: ['library', 'id'] }).createIndex('library', 'library');
        }
      }
      const heads = db.createObjectStore('heads', { keyPath: ['library', 'id'] });
      heads.createIndex('library', 'library');
      const items = request.transaction.objectStore('items');
      if (items.indexNames.contains('head')) items.deleteIndex('head');
      const scan = items.openCursor();
      scan.onsuccess = () => {
        const cursor = scan.result;
        if (!cursor) return;
        heads.put(headOf(cursor.value));
        cursor.continue();
      };
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => { db.close(); connection = null; };
      db.onclose = () => { connection = null; };
      resolve(db);
    };
    request.onerror = () => { connection = null; reject(request.error); };
  });
  return connection;
}

const channel = typeof window !== 'undefined' && 'BroadcastChannel' in window
  ? new BroadcastChannel('polya-library-changes-v1') : null;

export function watchLibraryChanges(callback) {
  const listener = event => callback(event.data);
  channel?.addEventListener('message', listener);
  return () => channel?.removeEventListener('message', listener);
}

async function transact(names, mode, work) {
  const db = await database();
  return new Promise((resolve, reject) => {
    const tracksItems = mode === 'readwrite' && names.includes('items');
    const tx = db.transaction(tracksItems ? [...names, 'heads'] : names, mode);
    let result, failure;
    const changes = new Map();
    function abort(error) { failure = error; tx.abort(); }
    // All work and request callbacks run in the same active IDB transaction.
    function receive(request, handle) {
      request.onsuccess = () => {
        try { handle(request.result); } catch (error) { abort(error); }
      };
    }
    function write(record) {
      tx.objectStore('items').put(record);
      tx.objectStore('heads').put(headOf(record));
      if (!changes.has(record.library)) changes.set(record.library, []);
      changes.get(record.library).push(record.id);
      return record;
    }
    tx.oncomplete = () => {
      resolve(result);
      for (const [library, ids] of changes) channel?.postMessage({ library, ids });
    };
    tx.onabort = () => reject(failure ?? tx.error ?? new Error('Запись на устройство прервана'));
    try { work({ store: name => tx.objectStore(name), receive, write, finish: value => { result = value; } }); }
    catch (error) { abort(error); }
  });
}

export const list = (name, library) => transact([name], 'readonly', ({ store, receive, finish }) =>
  receive(store(name).index('library').getAll(library), finish));
export const listHeads = library => list('heads', library);
export function localFileSizes(library, ids) {
  return transact(['files'], 'readonly', ({ store, receive, finish }) => {
    const sizes = new Map();
    finish(sizes);
    for (const id of ids) receive(store('files').get([library, id]), file => {
      if (file?.blob instanceof Blob) sizes.set(id, file.blob.size);
    });
  });
}
export const read = (name, library, id) => transact([name], 'readonly', ({ store, receive, finish }) =>
  receive(store(name).get([library, id]), finish));
export const put = (name, value) => transact([name], 'readwrite', ({ store, write }) => {
  if (name === 'items') write(value);
  else store(name).put(value);
});

export function edit(library, id, mutate, file) {
  return transact(file ? ['items', 'files'] : ['items'], 'readwrite', ({ store, receive, write, finish }) => {
    receive(store('items').get([library, id]), current => {
      const next = mutate(current);
      if (!next) return;
      if (file) store('files').put(file);
      finish(write(next));
    });
  });
}

function serverBase(existing) {
  if (!existing?.revision) return undefined;
  return existing.pending ? existing.syncBase : { revision: existing.revision, data: existing.data, deleted: existing.deleted };
}

function conflictCopy(source) {
  const { syncBase, ...copy } = source;
  return { ...copy, id: crypto.randomUUID(), operation: crypto.randomUUID(), revision: 0,
    deleted: false, modified: Date.now(), pending: source.library !== 'local',
    data: { ...source.data, title: source.data.title + ' · конфликтная копия',
      conflict: { original: source.id, wasDeleted: Boolean(source.deleted) } } };
}

function saveBatch(changes, file) {
  const files = Array.isArray(file) ? file : file ? [file] : [];
  if (!changes.length) return Promise.resolve([]);
  const owner = changes[0].next.library;
  if (!owner || changes.some(({ base, next }) => base.id !== next.id || next.library !== owner ||
      (base.library && base.library !== owner)) || files.some(entry => entry.library !== owner) ||
      new Set(changes.map(({ next }) => next.id)).size !== changes.length) {
    return Promise.reject(new Error('Несовместимые записи библиотеки'));
  }
  return transact(files.length ? ['items', 'files'] : ['items'], 'readwrite', ({ store, receive, write, finish }) => {
    const saved = [];
    finish(saved);
    for (const entry of files) store('files').put(entry);
    changes.forEach(({ base, next }, index) => {
      const items = store('items');
      const full = () => receive(items.get([owner, next.id]), current => {
        const { record, conflict } = reconcileRecord(base, next, current);
        if (conflict) write(conflictCopy(current));
        const ancestor = record.pending ? serverBase(current) : undefined;
        if (ancestor) record.syncBase = ancestor;
        else delete record.syncBase;
        saved[index] = write(record);
      });
      // A matching compact head makes the editor's immutable base trustworthy.
      // A queued optimistic cloud edit may not have received its ancestor yet.
      const hasAncestor = !next.pending || !base.pending || !base.revision || base.syncBase?.revision === base.revision;
      if (hasAncestor && typeof base.operation === 'string' && Number.isInteger(base.revision)) {
        receive(store('heads').get([owner, next.id]), head => {
          if (head?.operation !== base.operation || head.revision !== base.revision || head.pending !== Boolean(base.pending)) {
            full();
            return;
          }
          const record = { ...next, revision: base.revision };
          const ancestor = record.pending ? serverBase(base) : undefined;
          if (ancestor) record.syncBase = ancestor;
          else delete record.syncBase;
          saved[index] = write(record);
        });
      } else full();
    });
  });
}

export const saveRecords = changes => saveBatch(changes);
export const saveRecord = (base, next, file) => saveBatch([{ base, next }], file).then(records => records[0]);

export const fromServer = (library, row) => ({
  library, id: row.id, data: row.data, deleted: row.deleted, revision: row.revision,
  operation: row.operation_id, modified: Date.parse(row.updated_at), pending: false,
});

export const mergeRemote = (library, row) => edit(library, row.id, current => {
  if (!current?.pending && (!current || current.revision < row.revision)) return fromServer(library, row);
});

export const acknowledge = (library, sent, row) => edit(library, sent.id, current => {
  if (!current?.pending || current.revision > row.revision) return;
  if (current.operation === sent.operation) return fromServer(library, row);
  if (current.revision === sent.revision) return { ...current, revision: row.revision,
    syncBase: { revision: row.revision, data: row.data, deleted: row.deleted } };
});

// Return the pending document to upload, including a fork when edits overlap.
export function resolveRemoteConflict(library, sent, row) {
  return transact(['items'], 'readwrite', ({ store, receive, write, finish }) => {
    receive(store('items').get([library, sent.id]), current => {
      if (!current?.pending || current.revision !== sent.revision) return;
      const remote = fromServer(library, row);
      const ancestor = current.syncBase;
      if (ancestor?.revision === current.revision && remote.deleted === ancestor.deleted && current.deleted === ancestor.deleted) {
        const { data, conflict } = mergeNote(ancestor.data, current.data, remote.data);
        if (!conflict) {
          const record = write({ ...current, data, operation: crypto.randomUUID(), revision: remote.revision, syncBase: serverBase(remote) });
          finish({ record, conflict: false });
          return;
        }
      }
      const record = write(conflictCopy(current));
      write(remote);
      finish({ record, conflict: true });
    });
  });
}

export async function restoreBackup(library, archive, options = {}) {
  const incoming = await prepareImport(library, archive, options.asCopies);
  const distribution = !options.asCopies && archive.source === courseSource && incoming.items.length > 0 &&
    incoming.items.every(item => Number.isSafeInteger(item.data.polyaCourseRevision) && item.data.polyaCourseRevision > 0 && !item.deleted);
  if (distribution) for (const item of incoming.items) item.data = courseBaseline(item.data);
  return transact(['items', 'files'], 'readwrite', ({ store, receive, write, finish }) => {
    const result = { added: 0, updated: 0, skipped: 0, missing: [] };
    const available = new Set();
    const missing = new Set();
    const incomingFiles = new Map(incoming.files.map(file => [file.id, file.blob]));
    const needed = new Set(incoming.items.flatMap(item => (item.data.attachments ?? []).map(file => file.id)));
    let remaining = needed.size;
    const files = store('files');
    function applyItems() {
      for (const entry of incoming.items) {
        const absent = (entry.data.attachments ?? []).filter(file => !available.has(file.id));
        absent.forEach(file => missing.add(file.name || file.id));
        receive(store('items').get([library, entry.id]), current => {
          // A recovered older copy must never overwrite a more recent edit.
          const update = distribution && current && !absent.length ? updateCourseRecord(current, entry.data) : null;
          if (absent.length || current && !update && (distribution || incoming.copies || (current.modified ?? 0) >= (entry.modified ?? 0))) {
            result.skipped++;
            return;
          }
          const record = { library, id: entry.id, data: update || entry.data, deleted: Boolean(entry.deleted),
            modified: update ? Date.now() : (entry.modified ?? Date.now()), revision: current?.revision ?? 0,
            operation: crypto.randomUUID(), pending: library !== 'local' };
          const ancestor = record.pending ? serverBase(current) : undefined;
          if (ancestor) record.syncBase = ancestor;
          write(record);
          if (current) result.updated++; else result.added++;
        });
      }
      result.missing = Array.from(missing);
    }
    finish(result);
    if (!remaining) applyItems();
    for (const id of needed) {
      receive(files.getKey([library, id]), key => {
        if (key !== undefined) available.add(id);
        else if (incomingFiles.has(id)) {
          files.put({ library, id, blob: incomingFiles.get(id), remote: false });
          available.add(id);
        }
        if (--remaining === 0) applyItems();
      });
    }
  });
}

export async function copyLibrary(source, target) {
  if (!source || !target || source === target) throw new Error('Выбери другую библиотеку');
  const archive = await transact(['items', 'files'], 'readonly', ({ store, receive, finish }) => {
    const result = { items: [], files: [] };
    finish(result);
    receive(store('items').index('library').getAll(source), records => {
      result.items = records.filter(item => !item.deleted && !item.data.purged);
      const ids = new Set(result.items.flatMap(item => (item.data.attachments ?? []).map(file => file.id)));
      for (const id of ids) receive(store('files').get([source, id]), file => {
        if (file) result.files.push({ id, blob: file.blob });
      });
    });
  });
  return restoreBackup(target, archive, { asCopies: true });
}
