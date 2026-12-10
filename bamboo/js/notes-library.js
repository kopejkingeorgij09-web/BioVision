/* Метаданные личных заметок. Содержимое хранится независимо от названия и папки. */
(function(){
const B = window.B;
const types = Object.freeze(['text', 'map', 'unload']);
const FOLDER = 'libfolder_', REMOVED = 'libfolderstatus_';
const NOTE = 'libnote_', HIDDEN = 'libnotestatus_', TITLE = 'libnotename_', LOCATION = 'libnoteplace_';
const DAY_FOLDER = {id:'daily-notes', name:'Записи дня', created:0};
const DAY_FOLDER_NAME = 'libfoldername_' + DAY_FOLDER.id;
const idOk = id => typeof id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(id);
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const label = value => typeof value === 'string' ? value.trim() : '';
const stamp = value => Number.isFinite(value) && value >= 0 ? value : 0;
const uid = () => window.crypto?.randomUUID?.() || B.uid();

function record(prefix, id){
  if (!idOk(id)) return null;
  const raw = B.get(prefix + id);
  return object(raw) && raw.id === id ? raw : null;
}
function readAll(prefix, read){
  return B.list(prefix)
    .filter(raw => object(raw) && record(prefix, raw.id) === raw)
    .map(raw => read(raw.id)).filter(Boolean);
}

function folder(id, includeDeleted = false){
  const daily = id === DAY_FOLDER.id;
  const hasDayNotes = daily && B.dailyNoteDates().length > 0;
  const raw = record(FOLDER, id) || (hasDayNotes ? DAY_FOLDER : null);
  if (!raw) return null;
  const name = (daily ? label(B.get(DAY_FOLDER_NAME)?.name) : '') || label(raw.name);
  if (!name) return null;
  const deleted = !hasDayNotes && B.get(REMOVED + id)?.deleted === true;
  return includeDeleted || !deleted ? {id, name, created:stamp(raw.created), deleted} : null;
}
function folders({includeDeleted = false} = {}){
  const list = readAll(FOLDER, id => folder(id, includeDeleted));
  // Old daily entries can arrive before folder metadata, including on an offline upgrade.
  if (!record(FOLDER, DAY_FOLDER.id)){
    const daily = folder(DAY_FOLDER.id, includeDeleted);
    if (daily) list.push(daily);
  }
  return list.sort((a,b) => a.name.localeCompare(b.name, 'ru') || a.id.localeCompare(b.id));
}
function note(id){
  const raw = record(NOTE, id);
  if (!raw || !types.includes(raw.type) || B.get(HIDDEN + id)?.deleted === true) return null;
  const title = label(B.get(TITLE + id)?.title) || label(raw.title) || 'Без названия';
  const movedTo = B.get(LOCATION + id)?.folderId;
  const original = idOk(raw.parentId) ? raw.parentId : null;
  const parentId = movedTo === null || idOk(movedTo) ? movedTo : original;
  const type = raw.type === 'unload' ? 'text' : raw.type;
  return {id, type, title, created:stamp(raw.created), parentId, folderId:folder(parentId)?.id || null};
}
function notes(folderId){
  return readAll(NOTE, note).filter(entry => folderId === undefined || entry.folderId === folderId)
    .sort((a,b) => b.created - a.created || a.id.localeCompare(b.id));
}

function createFolder(name){
  name = label(name);
  if (!name) return null;
  const id = uid();
  B.put(FOLDER + id, {id, name, created:Date.now()});
  return folder(id);
}
function saveDayFolder(){
  if (!record(FOLDER, DAY_FOLDER.id)) B.put(FOLDER + DAY_FOLDER.id, {...DAY_FOLDER}, true);
  if (B.get(REMOVED + DAY_FOLDER.id)?.deleted === true) B.put(REMOVED + DAY_FOLDER.id, {deleted:false}, true);
}
B.on('daily-note-saved', saveDayFolder);
function renameFolder(id, name){
  const entry = folder(id), nextName = label(name);
  if (!entry || !nextName) return null;
  if (id === DAY_FOLDER.id && nextName !== entry.name){
    saveDayFolder();
    // A concurrent first save only writes the default folder record, not its name override.
    B.put(DAY_FOLDER_NAME, {name:nextName});
    return folder(id);
  }
  if (nextName !== entry.name) B.put(FOLDER + id, {id, name:nextName, created:entry.created});
  return folder(id);
}
const folderHasEntries = id => (id === DAY_FOLDER.id && B.dailyNoteDates().length > 0) || notes(id).length > 0;
function removeFolder(id){
  if (!folder(id) || folderHasEntries(id)) return false;
  // Separate marker so an offline rename cannot undo deletion. Notes moved here
  // concurrently appear without a folder and retain their original placement.
  B.put(REMOVED + id, {deleted:true});
  return true;
}
function restoreFolder(id){
  const entry = folder(id, true);
  if (!entry) return null;
  if (entry.deleted) B.put(REMOVED + id, {deleted:false});
  return folder(id);
}
function createNote(options){
  if (!object(options)) return null;
  const {type, title = 'Без названия', folderId = null} = options;
  const name = label(title);
  if (!types.includes(type) || !name || (folderId !== null && !folder(folderId))) return null;
  const id = uid();
  B.put(NOTE + id, {id, type, title:name, parentId:folderId, created:Date.now()});
  return note(id);
}
function renameNote(id, title){
  const entry = note(id), name = label(title);
  if (!entry || !name) return null;
  // Keep the title and placement in separate documents so offline changes merge.
  if (name !== entry.title) B.put(TITLE + id, {title:name});
  return note(id);
}
function moveNote(id, folderId){
  const entry = note(id);
  if (!entry || (folderId !== null && !folder(folderId))) return null;
  if (folderId !== entry.parentId) B.put(LOCATION + id, {folderId});
  return note(id);
}
function removeNote(id){
  if (!note(id)) return false;
  B.put(HIDDEN + id, {deleted:true});
  return true;
}

const TEST_FOLDER = 'libpref_testfolder';
const testFolder = () => folder(B.get(TEST_FOLDER)?.id);
function setTestFolder(id){
  if (id !== null && !folder(id)) return false;
  if (B.get(TEST_FOLDER)?.id !== id) B.put(TEST_FOLDER, {id});
  return true;
}

const TEXT = 'libtextrev_', DUMP_TEXT = 'libdumprev_';
const DUMP_ITEM = 'libdumpitem_', NODE = 'libmapnode_', EDGE = 'libmapedge_';

function rich(value){
  if (typeof value === 'string') return {text:value};
  if (!object(value) || typeof value.text !== 'string') return null;
  const {text, html} = value;
  return text.trim() && typeof html === 'string' && html ? {text, html} : {text};
}
const revisionKey = entry => entry.id + '/' + entry.revision;
const contentPrefix = (prefix, id) => prefix + id + '_';
const validRevision = entry => idOk(entry?.id) && Number.isSafeInteger(entry.revision) && rich(entry);
const revisions = (prefix, id) => B.list(contentPrefix(prefix, id)).filter(entry => entry?.owner === id && validRevision(entry));

function readContent(prefix, id, initial = {text:''}, entries = revisions(prefix, id)){
  if (!entries.length) return {...initial, heads:[], versions:initial.text.trim() ? 1 : 0};
  const replaced = new Set(entries.flatMap(entry => entry.replaces || []));
  const heads = entries.filter(entry => !replaced.has(revisionKey(entry))).sort((a,b) => a.id.localeCompare(b.id));
  const variants = new Map();
  for (const entry of heads){
    if (!entry.text.trim()) continue;
    const part = rich(entry);
    variants.set(JSON.stringify(part), part);
  }
  const parts = [...variants.values()];
  const result = {text:parts.length ? parts.map(part => part.text).join('\n\n') : heads[0]?.text || '',
    heads:heads.map(revisionKey), versions:parts.length};
  if (parts.length === 1 && parts[0].html) result.html = parts[0].html;
  if (parts.length > 1 && parts.some(part => part.html)) result.parts = parts;
  return result;
}
function writeContent(prefix, id, edit, value){
  const data = rich(value);
  if (!data || !Array.isArray(edit?.base?.heads) || (edit.id && !idOk(edit.id))) return null;
  const stem = contentPrefix(prefix, id);
  const previous = edit.id && B.get(stem + edit.id);
  const prior = previous || edit.base;
  if (data.text === prior.text && data.html === prior.html && !prior.parts) return previous ? revisionKey(previous) : null;
  if (!edit.id) edit.id = uid();
  const next = {id:edit.id, owner:id, revision:(previous?.revision || 0) + 1, replaces:edit.base.heads, ...data};
  B.put(stem + edit.id, next, true);
  return revisionKey(next);
}
// Older brain dumps keep their original records and note ID. Existing text revisions
// take precedence, including an explicit empty edit, so the archived source is never reapplied.
function textState(id, entries = revisions(TEXT,id)) {
  const initial = !entries.length && record(NOTE,id)?.type === 'unload' ? archivedDumpText(id) : {text:''};
  return readContent(TEXT,id,initial,entries);
}
const readText = id => note(id)?.type === 'text' ? textState(id) : null;
const writeText = (id, edit, value) => note(id)?.type === 'text' ? writeContent(TEXT, id, edit, value) : null;

function textPreviews(ids) {
  const sources = new Map(ids.map(id => [id, []]));
  if (!sources.size) return new Map();
  for (const entry of B.list(TEXT)) {
    const parts = sources.get(entry?.owner);
    if (!parts || !validRevision(entry)) continue;
    if (B.get(contentPrefix(TEXT, entry.owner) + entry.id) === entry) parts.push(entry);
  }
  return new Map(Array.from(sources, ([id, entries]) => [id, textState(id,entries).text]));
}

function mapNode(value){
  const body = rich(value);
  if (!body || !idOk(value.id) || ![value.x, value.y, value.w, value.h, value.z].every(Number.isFinite) ||
    value.w <= 0 || value.h <= 0) return null;
  const {id, x, y, w, h, z} = value;
  return {id, x, y, w, h, z, ...(value.kind === 'sticky' ? {kind:'sticky'} : {}), ...body};
}
function mapEdge(value){
  if (!object(value) || !idOk(value.id) || !idOk(value.from) || !idOk(value.to) || value.from === value.to) return null;
  return {id:value.id, from:value.from, to:value.to};
}
function mapElements(noteId, prefix, read){
  return readAll(prefix, id => {
    const raw = record(prefix, id);
    return raw.noteId === noteId ? read(raw) : null;
  });
}
function readMap(id){
  if (note(id)?.type !== 'map') return {nodes:[], edges:[]};
  const nodes = mapElements(id, NODE, mapNode).sort((a,b) => a.z - b.z || a.id.localeCompare(b.id));
  const nodeIds = new Set(nodes.map(node => node.id));
  const edges = mapElements(id, EDGE, mapEdge).filter(edge => nodeIds.has(edge.from) && nodeIds.has(edge.to))
    .sort((a,b) => a.id.localeCompare(b.id));
  return {nodes, edges};
}
const ownElement = (prefix, id, owner) => {
  const raw = record(prefix, id);
  return !raw || raw.noteId === owner;
};
function updateMap(id, changes){
  if (note(id)?.type !== 'map' || !object(changes)) return false;
  const {nodes = [], edges = [], removeNodes = [], removeEdges = []} = changes;
  if (![nodes, edges, removeNodes, removeEdges].every(Array.isArray)) return false;
  const nextNodes = nodes.map(mapNode), nextEdges = edges.map(mapEdge);
  if (nextNodes.some(node => !node || !ownElement(NODE, node.id, id)) ||
    nextEdges.some(edge => !edge || !ownElement(EDGE, edge.id, id)) ||
    removeNodes.some(key => !idOk(key) || !ownElement(NODE, key, id)) ||
    removeEdges.some(key => !idOk(key) || !ownElement(EDGE, key, id))) return false;

  const current = readMap(id);
  const removed = new Set(removeNodes);
  const nodeIds = new Set([...current.nodes, ...nextNodes].map(node => node.id).filter(key => !removed.has(key)));
  if (nextNodes.some(node => removed.has(node.id)) || nextEdges.some(edge =>
    removeEdges.includes(edge.id) || !nodeIds.has(edge.from) || !nodeIds.has(edge.to))) return false;
  const routed = new Map(nextEdges.map(edge => [edge.id, edge]));
  const deletedEdges = new Set(removeEdges);
  for (const edge of current.edges){
    const next = routed.get(edge.id) || edge;
    if (removed.has(next.from) || removed.has(next.to)) deletedEdges.add(edge.id);
  }

  B.historyStep(() => {
    for (const key of deletedEdges) if (B.get(EDGE + key)) B.put(EDGE + key, null);
    for (const key of removed) if (B.get(NODE + key)) B.put(NODE + key, null);
    for (const node of nextNodes) saveElement(NODE, id, node, mapNode);
    for (const edge of nextEdges) saveElement(EDGE, id, edge, mapEdge);
  });
  return true;
}
function saveElement(prefix, noteId, entry, read){
  const key = prefix + entry.id;
  if (JSON.stringify(read(B.get(key))) !== JSON.stringify(entry)) B.put(key, {noteId, ...entry});
}

const taskForDump = itemId => 'dump-' + itemId;
const isLegacyDump = id => record(NOTE,id)?.type === 'unload' && !!note(id);
function getDump(noteId, itemId){
  if (!isLegacyDump(noteId)) return null;
  const item = record(DUMP_ITEM, itemId);
  return item?.noteId === noteId && rich(item) ? item : null;
}
function dumpItem(noteId,itemId,includeScheduled=false){
  const item = getDump(noteId, itemId);
  if (!item || (!includeScheduled && B.task(taskForDump(itemId)))) return null;
  return {id:itemId, created:stamp(item.created), ...readContent(DUMP_TEXT, itemId, rich(item))};
}
function dumpItems(noteId,includeScheduled=false){
  return readAll(DUMP_ITEM, itemId => dumpItem(noteId, itemId, includeScheduled))
    .sort((a,b) => b.created - a.created || a.id.localeCompare(b.id));
}
function archivedDumpText(noteId) {
  const parts = dumpItems(noteId,true).flatMap(item=>item.parts || [{text:item.text,html:item.html}]);
  const text = parts.map(part=>part.text).join('\n\n');
  if (parts.length === 1 && parts[0].html) return {text,html:parts[0].html};
  return parts.some(part=>part.html) ? {text,parts} : {text};
}
function addDumpItem(noteId, value){
  const body = rich(value);
  if (!isLegacyDump(noteId) || !body?.text.trim()) return null;
  const id = uid();
  B.put(DUMP_ITEM + id, {id, noteId, created:Date.now(), ...body});
  return dumpItem(noteId, id);
}
function writeDumpItem(noteId, itemId, edit, value){
  if (!dumpItem(noteId, itemId)) return null;
  return writeContent(DUMP_TEXT, itemId, edit, value);
}
function removeDumpItem(noteId, itemId){
  if (!dumpItem(noteId, itemId)) return false;
  const stem = contentPrefix(DUMP_TEXT, itemId);
  B.historyStep(() => {
    B.put(DUMP_ITEM + itemId, null);
    for (const entry of revisions(DUMP_TEXT, itemId)) B.put(stem + entry.id, null);
  });
  return true;
}
function scheduleDumpItem(noteId, itemId, date, time = ''){
  const source = getDump(noteId, itemId);
  if (!source || !B.calData?.validDate(date) || typeof time !== 'string' || (time && !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time))) return null;
  const id = taskForDump(itemId), previous = B.task(id);
  if (previous) return previous.deleted ? null : previous;
  const text = readContent(DUMP_TEXT, itemId, rich(source)).text.trim();
  if (!text) return null;
  const title = text.split('\n')[0].trim();
  const task = B.newTask({id, title, notes:text === title ? '' : text, due:date, time, unloadItem:itemId});
  B.historyStep(() => B.saveTask(task));
  return task;
}

B.notesLibrary = {types, dayFolderId:DAY_FOLDER.id, folders, folder, notes, note, folderHasEntries,
  createFolder, renameFolder, removeFolder, restoreFolder,
  createNote, renameNote, moveNote, removeNote, testFolder, setTestFolder, readText, writeText, textPreviews, readMap, updateMap,
  dumpItems, dumpItem, addDumpItem, writeDumpItem, removeDumpItem, scheduleDumpItem};
})();
