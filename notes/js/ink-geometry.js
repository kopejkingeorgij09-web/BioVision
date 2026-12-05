const svgNamespace = 'http://www.w3.org/2000/svg';
export function svg(tag, attrs = {}, target) {
  const node = target ?? document.createElementNS(svgNamespace, tag);
  for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
  return node;
}

export const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
export const limit = (n, low, high) => Math.max(low, Math.min(n, high));
export const center = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
export const line = ([x, y]) => x.toFixed(2) + ' ' + y.toFixed(2);

// Both the live surface and PDF export use this pressure-sensitive ribbon.
export function outline(points, width = 2) {
  if (!points.length) return '';
  if (points.length === 1) {
    const [x, y, pressure = .5] = points[0];
    const radius = width * (.25 + pressure * .5);
    return `M ${x - radius} ${y} a ${radius} ${radius} 0 1 0 ${2 * radius} 0 a ${radius} ${radius} 0 1 0 ${-2 * radius} 0 Z`;
  }
  const edge = new Array(points.length * 2);
  for (let i = 0; i < points.length; i++) {
    const previous = points[Math.max(0, i - 1)];
    const next = points[Math.min(points.length - 1, i + 1)];
    const dx = next[0] - previous[0], dy = next[1] - previous[1];
    const [x, y, pressure = .5] = points[i];
    const scale = width * (.22 + pressure * .64) / (Math.hypot(dx, dy) || 1);
    edge[i] = [x - dy * scale, y + dx * scale];
    edge[edge.length - 1 - i] = [x + dy * scale, y - dx * scale];
  }
  const path = ['M', line(center(edge.at(-1), edge[0]))];
  for (let i = 0; i < edge.length; i++) {
    path.push('Q', line(edge[i]), line(center(edge[i], edge[(i + 1) % edge.length])));
  }
  path.push('Z');
  return path.join(' ');
}

export function shapeTag(stroke) {
  if (['line', 'rect', 'ellipse'].includes(stroke.tool)) return stroke.tool;
  if (stroke.geometry === 'polygon') return 'polygon';
  if (stroke.tool === 'highlight') return stroke.points?.length === 1 ? 'circle' : 'polyline';
  return 'path';
}

export function shapeNode(stroke, target) {
  const { points, tool, width = 2 } = stroke;
  const create = (tag, attributes) => svg(tag, attributes, target);
  if (!points?.length) return create(shapeTag(stroke), {});
  const legacyAuto = ['#28223c', '#eee9ff'].includes(stroke.color);
  let color = stroke.color === 'auto' || legacyAuto ? (tool === 'highlight' ? '#e8af2d' : 'var(--ink)') : stroke.color;
  if (tool !== 'highlight' && !stroke.fixedColor && color !== '#25242d' && /^#[0-9a-f]{6}$/i.test(color)) {
    const rgb = color.slice(1).match(/../g).map(value => {
      const channel = parseInt(value, 16) / 255;
      return channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4;
    });
    const luminance = rgb[0] * .2126 + rgb[1] * .7152 + rgb[2] * .0722;
    if (luminance > .60) color = 'var(--light-ink-fallback,' + color + ')';
    else if (luminance < .13) color = 'var(--dark-ink-fallback,' + color + ')';
  }
  const [x1, y1] = points[0], [x2, y2] = points.at(-1);
  const attrs = { fill: 'none', stroke: color, 'stroke-width': width, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' };
  if (tool === 'line') return create('line', { ...attrs, x1, y1, x2, y2 });
  if (tool === 'rect') return create('rect', { ...attrs, x: Math.min(x1, x2), y: Math.min(y1, y2), width: Math.abs(x2 - x1), height: Math.abs(y2 - y1) });
  if (tool === 'ellipse') return create('ellipse', { ...attrs, cx: (x1 + x2) / 2, cy: (y1 + y2) / 2, rx: Math.abs(x2 - x1) / 2, ry: Math.abs(y2 - y1) / 2 });
  if (stroke.geometry === 'polygon') return create('polygon', { ...attrs, points: points.map(line).join(' ') });
  if (tool === 'highlight' && points.length === 1) return create('circle', { cx: x1, cy: y1, r: width * 2, fill: color, opacity: .28 });
  if (tool === 'highlight') return create('polyline', {
    ...attrs, opacity: 0.28, 'stroke-width': width * 4, points: points.map(p => line(p)).join(' '),
  });
  return create('path', { fill: color, d: outline(points, width) });
}

export function within(p, polygon) {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [x, y] = polygon[i], [px, py] = polygon[j];
    if ((y > p[1]) !== (py > p[1]) && p[0] < (px - x) * (p[1] - y) / (py - y) + x) inside = !inside;
  }
  return inside;
}

export function segmentDistance(p, a, b) {
  const x = b[0] - a[0], y = b[1] - a[1], length = x * x + y * y;
  if (!length) return distance(p, a);
  const t = limit(((p[0] - a[0]) * x + (p[1] - a[1]) * y) / length, 0, 1);
  return distance(p, [a[0] + t * x, a[1] + t * y]);
}

// Distance between two complete paths, including crossings between samples.
export function segmentGap(a, b, c, d) {
  const cross = (p, q, r) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  const ab = [cross(a, b, c), cross(a, b, d)], cd = [cross(c, d, a), cross(c, d, b)];
  if (ab[0] * ab[1] < 0 && cd[0] * cd[1] < 0) return 0;
  return Math.min(segmentDistance(a, c, d), segmentDistance(b, c, d), segmentDistance(c, a, b), segmentDistance(d, a, b));
}

export function segments(stroke) {
  if (!stroke.points?.length) return [];
  const [a, b] = [stroke.points[0], stroke.points.at(-1)];
  if (stroke.tool === 'rect') return [a, [b[0], a[1]], b, [a[0], b[1]], a];
  if (stroke.tool === 'ellipse') {
    const [cx, cy] = center(a, b);
    return Array.from({ length: 25 }, (_, i) => {
      const angle = i * Math.PI / 12;
      return [cx + (b[0] - a[0]) / 2 * Math.cos(angle), cy + (b[1] - a[1]) / 2 * Math.sin(angle)];
    });
  }
  return stroke.points;
}

function simplify(points, tolerance) {
  let farthest = tolerance, split = -1;
  for (let i = 1; i < points.length - 1; i++) {
    const error = segmentDistance(points[i], points[0], points.at(-1));
    if (error > farthest) { farthest = error; split = i; }
  }
  if (split === -1) return [points[0], points.at(-1)];
  return simplify(points.slice(0, split + 1), tolerance).slice(0, -1).concat(simplify(points.slice(split), tolerance));
}

function evenSamples(points) {
  const lengths = [0];
  for (let i = 1; i < points.length; i++) lengths.push(lengths[i - 1] + distance(points[i - 1], points[i]));
  const length = lengths.at(-1);
  let i = 1;
  const samples = Array.from({ length: 65 }, (_, index) => {
    const target = length * index / 64;
    while (lengths[i] < target && i < points.length - 1) i++;
    const fraction = (target - lengths[i - 1]) / (lengths[i] - lengths[i - 1] || 1);
    const a = points[i - 1], b = points[i];
    return [a[0] + (b[0] - a[0]) * fraction, a[1] + (b[1] - a[1]) * fraction];
  });
  return { length, samples };
}

function regularRectangle(corners) {
  const [a, b, c, d] = corners;
  const x = b[0] - a[0] + c[0] - d[0], y = b[1] - a[1] + c[1] - d[1];
  const angle = Math.atan2(y, x), u = [Math.cos(angle), Math.sin(angle)], v = [-u[1], u[0]];
  const project = ([x, y], axis) => x * axis[0] + y * axis[1];
  const us = corners.map(p => project(p, u)), vs = corners.map(p => project(p, v));
  const midU = (Math.min(...us) + Math.max(...us)) / 2, midV = (Math.min(...vs) + Math.max(...vs)) / 2;
  let halfU = (Math.max(...us) - Math.min(...us)) / 2, halfV = (Math.max(...vs) - Math.min(...vs)) / 2;
  if (Math.min(halfU, halfV) >= Math.max(halfU, halfV) * .84) halfU = halfV = (halfU + halfV) / 2;
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j]) => {
    const s = midU + i * halfU, t = midV + j * halfV;
    return [s * u[0] + t * v[0], s * u[1] + t * v[1]];
  });
}

export function straighten(stroke) {
  if (stroke.tool !== 'pen' || stroke.geometry || stroke.points.length < 2) return stroke;
  const { length, samples: points } = evenSamples(stroke.points);
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const [x, y] of points) {
    left = Math.min(left, x); top = Math.min(top, y);
    right = Math.max(right, x); bottom = Math.max(bottom, y);
  }
  const width = right - left, height = bottom - top, span = Math.hypot(width, height);
  if (span < 22) return stroke;
  const start = points[0], end = points.at(-1);
  const gap = distance(start, end);
  if (gap >= span * .78 && length <= gap * 1.5 &&
      points.every(point => segmentDistance(point, start, end) <= gap * .10)) {
    const finish = [...end];
    if (Math.abs(end[0] - start[0]) < gap * .07) finish[0] = start[0];
    if (Math.abs(end[1] - start[1]) < gap * .07) finish[1] = start[1];
    return { ...stroke, tool: 'line', points: [start, finish] };
  }
  if (gap > span * .26 || Math.min(width, height) < span * .19 || length < span * 1.9 || length > span * 3.5) return stroke;

  // Start at the point farthest from the seam, then simplify both halves of the loop.
  const seam = center(start, end);
  const opposite = points.reduce((far, point, i) => distance(point, seam) > distance(points[far], seam) ? i : far, 0);
  const ring = points.slice(opposite, -1).concat([seam], points.slice(1, opposite + 1));
  const split = points.length - opposite - 1;
  const vertices = simplify(ring.slice(0, split + 1), span * .07).slice(0, -1)
    .concat(simplify(ring.slice(split), span * .07).slice(0, -1));
  const corners = vertices.filter((point, i) =>
    segmentDistance(point, vertices[(i + vertices.length - 1) % vertices.length], vertices[(i + 1) % vertices.length]) > span * .05);
  const area = Math.abs(corners.reduce((sum, [x, y], i) => {
    const [a, b] = corners[(i + 1) % corners.length];
    return sum + x * b - y * a;
  }, 0)) / 2;
  const closesPolygon = area > width * height * .28 &&
    corners.every((p, i) => distance(p, corners[(i + 1) % corners.length]) > span * .16);
  if (closesPolygon && (corners.length === 3 || corners.length === 4)) {
    let polygon = corners;
    if (corners.length === 4) {
      const nearlyRight = corners.every((p, i) => {
        const prev = corners[(i + 3) % 4], next = corners[(i + 1) % 4];
        const dot = (prev[0] - p[0]) * (next[0] - p[0]) + (prev[1] - p[1]) * (next[1] - p[1]);
        return Math.abs(dot) / (distance(p, prev) * distance(p, next)) < .48;
      });
      polygon = nearlyRight ? regularRectangle(corners) : null;
    }
    if (polygon) {
      const closed = polygon.concat([polygon[0]]).map(([x, y]) => [x, y, .5]);
      return { ...stroke, geometry: 'polygon', points: closed };
    }
  }

  const radialErrors = points.map(([x, y]) => Math.abs(Math.hypot(2 * (x - left) / width - 1, 2 * (y - top) / height - 1) - 1));
  if (area < width * height * .45 || Math.max(...radialErrors) > .30 ||
      radialErrors.reduce((sum, value) => sum + value, 0) / points.length > .12) return stroke;
  if (Math.min(width, height) >= Math.max(width, height) * .83) {
    const cx = (left + right) / 2, cy = (top + bottom) / 2, radius = (width + height) / 4;
    return { ...stroke, tool: 'ellipse', points: [[cx - radius, cy - radius], [cx + radius, cy + radius]] };
  }
  return { ...stroke, tool: 'ellipse', points: [[left, top], [right, bottom]] };
}

export function boundsOf(points) {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const [x, y] of points) {
    left = Math.min(left, x); top = Math.min(top, y);
    right = Math.max(right, x); bottom = Math.max(bottom, y);
  }
  return [left, top, right, bottom];
}

export function overlap(a, b) {
  return a[2] >= b[0] && a[0] <= b[2] && a[3] >= b[1] && a[1] <= b[3];
}

// A long line may cross a lasso without any of its sampled points lying inside.
export function crossesLasso(path, polygon) {
  if (path.some(point => within(point, polygon))) return true;
  for (let i = 1; i < path.length; i++) {
    for (let j = 0, k = polygon.length - 1; j < polygon.length; k = j++) {
      if (segmentGap(path[i - 1], path[i], polygon[k], polygon[j]) === 0) return true;
    }
  }
  return false;
}
