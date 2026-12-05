import { boundsOf, overlap, segmentDistance, segmentGap, segments, shapeNode, svg } from './ink-geometry.js';

// Return the part of a sample segment inside a circle, as fractions of [a, b].
function insideDisk(a, b, center, radius) {
  const dx = b[0] - a[0], dy = b[1] - a[1], length2 = dx * dx + dy * dy;
  const x = a[0] - center[0], y = a[1] - center[1];
  if (!length2) return x * x + y * y <= radius * radius ? [0, 1] : null;
  const dot = x * dx + y * dy;
  const cross = x * dy - y * dx;
  const discriminant = radius * radius * length2 - cross * cross;
  if (discriminant <= 0) return null;
  const root = Math.sqrt(discriminant);
  return [(-dot - root) / length2, (-dot + root) / length2];
}

function slab(start, end, low, high) {
  const delta = end - start;
  if (delta === 0) return start < low || start > high ? null : [0, 1];
  const a = (low - start) / delta, b = (high - start) / delta;
  return delta > 0 ? [a, b] : [b, a];
}

// Intersect the stroke with the swept disk between two eraser samples. This
// also cuts a two-point line when neither of its endpoints is near the eraser.
function capsuleCut(a, b, from, to, radius) {
  const dx = to[0] - from[0], dy = to[1] - from[1], length = Math.hypot(dx, dy);
  const parts = [insideDisk(a, b, from, radius)];
  if (length) {
    parts.push(insideDisk(a, b, to, radius));
    const ux = dx / length, uy = dy / length;
    const ax = a[0] - from[0], ay = a[1] - from[1];
    const bx = b[0] - from[0], by = b[1] - from[1];
    const along = slab(ax * ux + ay * uy, bx * ux + by * uy, 0, length);
    const across = slab(ay * ux - ax * uy, by * ux - bx * uy, -radius, radius);
    if (along && across) {
      const low = Math.max(along[0], across[0]), high = Math.min(along[1], across[1]);
      if (low < high) parts.push([low, high]);
    }
  }
  let start = 1, end = 0;
  for (const part of parts) {
    if (!part || part[0] >= 1 || part[1] <= 0) continue;
    start = Math.min(start, Math.max(0, part[0]));
    end = Math.max(end, Math.min(1, part[1]));
  }
  return start < end ? [start, end] : null;
}

function interpolate(a, b, t) {
  if (t === 0) return a;
  if (t === 1) return b;
  // Keep pressure and original sample times for handwriting recognition.
  return a.map((value, i) => value + t * ((b[i] ?? value) - value));
}

function survivingPieces(points, cuts) {
  const pieces = [];
  let piece = [];
  function finish() {
    if (piece.length > 1) pieces.push(piece);
    piece = [];
  }
  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i], b = points[i + 1];
    let start = 0;
    for (const [low, high] of cuts.get(i) ?? []) {
      if (low > start) {
        if (!piece.length) piece.push(interpolate(a, b, start));
        piece.push(interpolate(a, b, low));
      }
      finish();
      start = high;
    }
    if (start < 1) {
      if (!piece.length) piece.push(interpolate(a, b, start));
      piece.push(b);
    }
  }
  finish();
  return pieces;
}

function recordCut(cuts, index, next) {
  const ranges = cuts.get(index) ?? [];
  let i = 0;
  while (i < ranges.length && ranges[i][1] < next[0]) i++;
  const start = i;
  while (i < ranges.length && ranges[i][0] <= next[1]) {
    next = [Math.min(next[0], ranges[i][0]), Math.max(next[1], ranges[i][1])];
    i++;
  }
  ranges.splice(start, i - start, next);
  cuts.set(index, ranges);
}

function fragments(hit) {
  const { stroke } = hit.entry;
  const geometry = ['rect', 'ellipse'].includes(stroke.tool) || stroke.geometry === 'polygon';
  const pieces = survivingPieces(hit.entry.segments, hit.cuts);
  return pieces.map(points => {
    if (!geometry) return { ...stroke, points };
    const part = { ...stroke, tool: 'pen', points: points.map(([x, y]) => [x, y, .44]) };
    delete part.geometry;
    return part;
  });
}

export class EraserGesture {
  constructor(layer, mode, radius) {
    this.layer = layer;
    this.mode = mode;
    this.radius = radius;
    this.hits = new Map();
    this.dirty = new Set();
    this.previous = null;
  }

  sweep(point) {
    const from = this.previous ?? point;
    this.previous = point;
    const [l, t, r, b] = boundsOf([from, point]);
    const area = [l - this.radius, t - this.radius, r + this.radius, b + this.radius];
    for (const entry of this.layer.near(area)) {
      if (!overlap(entry.bounds, area)) continue;
      const stroke = entry.stroke;
      if (this.mode === 'highlight' && stroke.tool !== 'highlight') continue;
      if (this.mode !== 'partial' && this.hits.has(stroke.id)) continue;
      const reach = this.radius + (stroke.width ?? 2) * (stroke.tool === 'highlight' ? 2 : 1);
      const path = entry.segments ??= segments(stroke);
      if (!path.length) continue;
      if (this.mode === 'partial' && path.length > 1) {
        let hit = this.hits.get(stroke.id);
        for (let i = 1; i < path.length; i++) {
          const cut = capsuleCut(path[i - 1], path[i], from, point, reach);
          if (!cut) continue;
          if (!hit) {
            hit = { entry, cuts: new Map(), preview: svg('g') };
            entry.node.parentNode.insertBefore(hit.preview, entry.node);
            entry.node.style.opacity = '0';
            this.hits.set(stroke.id, hit);
          }
          recordCut(hit.cuts, i - 1, cut);
          this.dirty.add(hit);
        }
      } else {
        const touches = path.length === 1
          ? segmentDistance(path[0], from, point) <= reach
          : path.some((p, i) => i && segmentGap(from, point, path[i - 1], p) <= reach);
        if (!touches) continue;
        entry.node.style.opacity = '0';
        this.hits.set(stroke.id, { entry });
      }
    }
  }

  paint() {
    for (const hit of this.dirty) {
      hit.preview.replaceChildren();
      for (const part of fragments(hit)) hit.preview.append(shapeNode(part));
    }
    this.dirty.clear();
  }

  close() {
    for (const { entry, preview } of this.hits.values()) {
      preview?.remove();
      entry.node.style.opacity = '';
    }
    this.dirty.clear();
  }

  result(strokes) {
    if (!this.hits.size) return null;
    const removed = new Set(this.hits.keys()), added = [], next = [];
    for (const stroke of strokes) {
      const hit = this.hits.get(stroke.id);
      if (!hit) {
        next.push(stroke);
      } else if (hit.cuts) {
        for (const part of fragments(hit)) {
          part.id = crypto.randomUUID();
          added.push(part);
          next.push(part);
        }
      }
    }
    return { strokes: next, change: { added, removed, reorder: added.length > 0 } };
  }
}
