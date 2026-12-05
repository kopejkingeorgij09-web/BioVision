// Note data is JSON. Missing object fields and deleted array entries are distinct
// from null. Arrays of marks, pages, attachments and study cards use stable ids.
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);

function equal(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every(key => Object.hasOwn(b, key) && equal(a[key], b[key]));
}

function indexed(list) {
  const result = new Map();
  for (const entry of list) {
    if (!object(entry) || typeof entry.id !== 'string' || result.has(entry.id)) return null;
    result.set(entry.id, entry);
  }
  return result;
}

// Use the reordered side as the backbone. Insert extra entries next to their
// nearest preceding sibling in the other list, in one pass.
function combinedOrder(primary, secondary) {
  const ids = new Set(primary);
  const after = new Map();
  let anchor = null;
  for (const id of secondary) {
    if (ids.has(id)) anchor = id;
    else {
      if (!after.has(anchor)) after.set(anchor, []);
      after.get(anchor).push(id);
    }
  }
  return [...(after.get(null) ?? []), ...primary.flatMap(id => [id, ...(after.get(id) ?? [])])];
}

// Represent each side as a single replacement in base-line coordinates. Keep
// the earliest possible start as well when repeated lines admit several cuts.
function lineEdit(original, text) {
  const revised = text.split('\n');
  const limit = Math.min(original.length, revised.length);
  let start = 0, suffix = 0;
  while (start < limit && original[start] === revised[start]) start++;
  while (suffix < limit && original[original.length - 1 - suffix] === revised[revised.length - 1 - suffix]) suffix++;
  const earliest = Math.min(start, limit - suffix);
  const tail = Math.min(suffix, limit - start);
  return { start, earliest, end: original.length - tail, lines: revised.slice(start, revised.length - tail) };
}

function mergeBody(base, ours, theirs) {
  // Retaining CR within each line and the empty final line preserves original
  // line endings. Two replacements that could touch the same line stay a fork.
  const lines = base.split('\n');
  const a = lineEdit(lines, ours), b = lineEdit(lines, theirs);
  function precedes(left, right) {
    if (left.end !== right.earliest) return left.end < right.earliest;
    return left.start !== left.end || right.start !== right.end;
  }
  let first = a, last = b;
  if (!precedes(a, b)) {
    if (!precedes(b, a)) return undefined;
    first = b; last = a;
  }
  return lines.slice(0, first.start).concat(first.lines, lines.slice(first.end, last.start),
    last.lines, lines.slice(last.end)).join('\n');
}

export function mergeNote(base, ours, theirs) {
  let conflict = false;
  function merge(before, mine, other, field, notebookCell = false) {
    if (equal(mine, other)) return mine;
    if (equal(mine, before)) return other;
    if (equal(other, before)) return mine;
    if (field === 'formattedText') { conflict = true; return mine; }
    // Changing cell type can remove outputs and the execution count. A
    // simultaneous run/edit from the previous type must survive in a copy.
    if (notebookCell && mine && other && mine.cell_type !== other.cell_type) {
      conflict = true;
      return mine;
    }
    if (field === 'body' && [before, mine, other].every(value => typeof value === 'string')) {
      const body = mergeBody(before, mine, other);
      if (body !== undefined) return body;
    }
    if (field === 'tags' && [before, mine, other].every(tags => tags === undefined ||
        Array.isArray(tags) && tags.every(tag => typeof tag === 'string'))) {
      const key = tag => tag.normalize('NFKC').trim().toLocaleLowerCase('ru');
      const original = new Set((before ?? []).map(key)), left = new Set((mine ?? []).map(key)), right = new Set((other ?? []).map(key));
      const result = new Map();
      for (const label of [...(mine ?? []), ...(other ?? [])]) {
        const id = key(label);
        // An existing tag removed on either device stays removed. Independent
        // additions from both devices remain, including on a pre-tag notebook.
        if (!result.has(id) && (!original.has(id) || left.has(id) && right.has(id))) result.set(id, label);
      }
      return [...result.values()];
    }
    if (object(mine) && object(other) && (before === undefined || object(before))) {
      const result = [];
      const keys = new Set([...Object.keys(mine), ...Object.keys(other)]);
      // Plain content and the formatted representation describe the same text.
      // Keep them together when an older editor changes the plain text.
      if ([before, mine, other].some(item => typeof item?.rich === 'string')) {
        const pair = item => ({
          text: item?.text,
          rich: item?.text !== before?.text && item?.rich === before?.rich ? undefined : item?.rich,
        });
        const selected = merge(pair(before), pair(mine), pair(other), 'formattedText');
        for (const key of ['text', 'rich']) {
          if (selected[key] !== undefined) result.push([key, selected[key]]);
          keys.delete(key);
        }
      }
      for (const key of keys) {
        const value = merge(before && Object.hasOwn(before, key) ? before[key] : undefined,
          Object.hasOwn(mine, key) ? mine[key] : undefined, Object.hasOwn(other, key) ? other[key] : undefined,
          notebookCell && key === 'source' ? 'body' : key);
        if (value !== undefined) result.push([key, value]);
      }
      return Object.fromEntries(result);
    }
    if (Array.isArray(mine) && Array.isArray(other) && (before === undefined || Array.isArray(before))) {
      const original = indexed(before ?? []), left = indexed(mine), right = indexed(other);
      if (original && left && right) {
        const common = [...original.keys()].filter(id => left.has(id) && right.has(id));
        const retained = new Set(common);
        const sequence = map => [...map.keys()].filter(id => retained.has(id));
        const leftOrder = sequence(left), rightOrder = sequence(right);
        const localReorder = !equal(leftOrder, common);
        if (localReorder && !equal(rightOrder, common) && !equal(leftOrder, rightOrder)) conflict = true;
        const order = localReorder ? combinedOrder([...left.keys()], [...right.keys()])
          : combinedOrder([...right.keys()], [...left.keys()]);
        const result = [];
        for (const id of order) {
          const value = merge(original.get(id), left.get(id), right.get(id), undefined, field === 'cells');
          if (value !== undefined) result.push(value);
        }
        return result;
      }
    }
    conflict = true;
    return mine;
  }
  const data = merge(base, ours, theirs);
  return { data, conflict };
}

export function reconcileRecord(base, local, existing) {
  if (!existing || base.operation === existing.operation) return { record: { ...local, revision: existing?.revision ?? 0 }, conflict: false };
  const { data, conflict } = mergeNote(base.data, local.data, existing.data);
  const simultaneousDelete = existing.deleted !== local.deleted &&
    (existing.deleted && !equal(local.data, base.data) || local.deleted && !equal(existing.data, base.data));
  return {
    record: { ...local, data, operation: crypto.randomUUID(), revision: existing.revision,
      deleted: local.deleted !== base.deleted ? local.deleted : existing.deleted },
    conflict: conflict || simultaneousDelete,
  };
}
