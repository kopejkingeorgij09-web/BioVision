// A trashed folder hides its descendants while preserving their parent links.
// Older records without trash or favorite fields need no migration.
import { phagiVisible } from './phagi-policy.js';

// Two offline moves can put folders inside each other. Break each cycle at
// the same ID on every device without modifying either saved move.
export function effectiveParents(records) {
  const folders = new Set(records.filter(item => item.data.kind === 'folder').map(item => item.id));
  const parents = new Map(records.map(item => [item.id, folders.has(item.data.parent) ? item.data.parent : null]));
  const done = new Set();
  for (const start of folders) {
    if (done.has(start)) continue;
    const path = new Set();
    let id = start;
    while (id && !done.has(id) && !path.has(id)) {
      path.add(id);
      id = parents.get(id);
    }
    if (path.has(id)) {
      let root = id;
      for (let next = parents.get(id); next !== id; next = parents.get(next)) {
        if (next < root) root = next;
      }
      parents.set(root, null);
    }
    for (const visited of path) done.add(visited);
  }
  return parents;
}

export function catalog(records) {
  const eligible = records.filter(phagiVisible);
  const byId = new Map(eligible.map(item => [item.id, item]));
  const parents = effectiveParents(eligible);
  const hidden = new Map();

  function inTrash(item) {
    const path = new Set();
    let cursor = item;
    while (cursor && !path.has(cursor.id) && !hidden.has(cursor.id)) {
      path.add(cursor.id);
      if (cursor.data.trashedAt) break;
      cursor = byId.get(parents.get(cursor.id));
    }
    const result = Boolean(cursor?.data.trashedAt || hidden.get(cursor?.id));
    for (const id of path) hidden.set(id, result);
    return result;
  }
  const active = eligible.filter(item => !inTrash(item));
  const trash = eligible.filter(item => item.data.trashedAt && !hidden.get(parents.get(item.id)));
  return { active, trash };
}

// Include the chosen item and its descendants even in large or cyclic legacy trees.
export function subtree(records, rootId) {
  const children = new Map();
  const parents = effectiveParents(records);
  for (const item of records) {
    const parent = parents.get(item.id);
    if (!children.has(parent)) children.set(parent, []);
    children.get(parent).push(item.id);
  }
  const visited = new Set(), queue = [rootId];
  for (let index = 0; index < queue.length; index++) {
    const id = queue[index];
    if (visited.has(id)) continue;
    visited.add(id);
    for (const child of children.get(id) ?? []) queue.push(child);
  }
  return records.filter(item => visited.has(item.id));
}

// Moving a folder already moves its entire contents. A cyclic legacy parent
// chain must not trap the picker or remove every record from the selection.
export function selectionRoots(selected, records) {
  const parents = effectiveParents(records);
  const selectedIds = new Set(selected.map(entry => entry.id));
  return selected.filter(item => {
    for (let id = parents.get(item.id); id; id = parents.get(id)) {
      if (selectedIds.has(id)) return false;
    }
    return true;
  });
}

export function destinations(selected, records) {
  const folders = new Map(records.filter(item => item.data.kind === 'folder').map(item => [item.id, item]));
  const parents = effectiveParents(records);
  const excluded = new Set(selected.map(item => item.id));
  const choices = { '': 'Библиотека' };
  const paths = [];
  for (const folder of folders.values()) {
    const titles = [];
    let cursor = folder;
    while (cursor && !excluded.has(cursor.id)) {
      titles.unshift(cursor.data.title);
      cursor = folders.get(parents.get(cursor.id));
    }
    if (!cursor) paths.push([folder.id, titles.join(' › ')]);
  }
  paths.sort((a, b) => a[1].localeCompare(b[1], 'ru', { numeric: true }));
  return Object.assign(choices, Object.fromEntries(paths));
}
