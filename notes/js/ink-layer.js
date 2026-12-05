import { boundsOf, overlap, shapeNode, shapeTag, svg } from './ink-geometry.js';

const tileSize = 128;

// Large shapes are kept in a separate bucket so a long diagonal does not
// allocate every cell in its bounding rectangle.
function tiles(bounds) {
  const [left, top, right, bottom] = bounds.map(value => Math.floor(value / tileSize));
  if (![left, top, right, bottom].every(Number.isSafeInteger) ||
      (right - left + 1) * (bottom - top + 1) > 1024) return null;
  const keys = [];
  for (let y = top; y <= bottom; y++) {
    for (let x = left; x <= right; x++) keys.push(x + ',' + y);
  }
  return keys;
}

export class StrokeLayer {
  constructor(group) {
    this.group = group;
    this.entries = new Map();
    this.tiles = new Map();
    this.large = new Set();
    this.visible = new Set();
    this.nextOrder = 0;
    this.viewport = null;
    this.strokes = undefined;
  }

  near(bounds) {
    const keys = tiles(bounds);
    if (keys === null) return this.entries.values();
    const result = new Set(this.large);
    for (const key of keys) {
      for (const entry of this.tiles.get(key) ?? []) result.add(entry);
    }
    return result;
  }

  reveal(entry) {
    if (!entry.painted) {
      shapeNode(entry.stroke, entry.node);
      entry.painted = true;
    }
    entry.node.style.display = '';
  }

  restoreVisibility(entry) {
    if (!this.viewport || overlap(entry.bounds, this.viewport)) {
      this.reveal(entry);
      this.visible.add(entry);
    } else {
      entry.node.style.display = 'none';
      this.visible.delete(entry);
    }
  }

  show(bounds) {
    this.viewport = bounds;
    for (const entry of this.visible) {
      if (!overlap(entry.bounds, bounds)) {
        entry.node.style.display = 'none';
        this.visible.delete(entry);
      }
    }
    for (const entry of this.near(bounds)) {
      if (!this.visible.has(entry) && overlap(entry.bounds, bounds)) this.restoreVisibility(entry);
    }
  }

  remove(id) {
    const entry = this.entries.get(id);
    if (!entry) return;
    for (const key of entry.keys ?? []) {
      const bucket = this.tiles.get(key);
      bucket.delete(entry);
      if (!bucket.size) this.tiles.delete(key);
    }
    this.large.delete(entry);
    this.visible.delete(entry);
    this.entries.delete(id);
    entry.node.remove();
  }

  insert(stroke) {
    const original = this.entries.get(stroke.id);
    const geometryBounds = boundsOf(stroke.points ?? []);
    const [left, top, right, bottom] = geometryBounds;
    const pad = (stroke.width ?? 2) * (stroke.tool === 'highlight' ? 2 : 1);
    const bounds = [left - pad, top - pad, right + pad, bottom + pad];
    const node = svg(shapeTag(stroke));
    const entry = { stroke, node, geometryBounds, bounds, order: original?.order ?? this.nextOrder++, keys: tiles(bounds) };
    if (original) {
      original.node.replaceWith(node);
      this.remove(stroke.id);
    } else {
      this.group.append(node);
    }
    this.entries.set(stroke.id, entry);
    if (entry.keys) {
      for (const key of entry.keys) {
        const bucket = this.tiles.get(key) ?? new Set();
        bucket.add(entry);
        this.tiles.set(key, bucket);
      }
    } else this.large.add(entry);
    this.restoreVisibility(entry);
  }

  change(strokes, { added = [], removed = [], reorder = false }) {
    for (const id of removed) this.remove(id);
    for (const stroke of added) this.insert(stroke);
    if (reorder) {
      // Splitting a stroke creates siblings at its original drawing depth.
      let next = null;
      for (let i = strokes.length - 1; i >= 0; i--) {
        const entry = this.entries.get(strokes[i].id);
        entry.order = i;
        if (entry.node.nextSibling !== next) this.group.insertBefore(entry.node, next);
        next = entry.node;
      }
      this.nextOrder = strokes.length;
    }
    this.strokes = strokes;
  }

  sync(strokes) {
    if (this.strokes === strokes) return;
    const ids = new Set();
    for (const stroke of strokes ?? []) {
      ids.add(stroke.id);
      if (this.entries.get(stroke.id)?.stroke !== stroke) this.insert(stroke);
    }
    for (const id of this.entries.keys()) if (!ids.has(id)) this.remove(id);
    this.strokes = strokes;
  }

  clear() {
    this.entries.clear();
    this.visible.clear();
    this.tiles.clear();
    this.large.clear();
  }
}
