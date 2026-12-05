import { boundsOf } from './ink-geometry.js';

export function searchText(value) {
  return String(value ?? '').normalize('NFKC').toLocaleLowerCase('ru')
    .replaceAll('ё', 'е').replaceAll('\u00ad', '').replace(/\s+/gu, ' ').trim();
}

const indexed = new WeakMap();
const boundsByPoints = new WeakMap();

function handwritingRow(parts, height, page) {
  const left = Math.min(...parts.map(part => part.left)), right = Math.max(...parts.map(part => part.right));
  if (parts.length === 1 && right - left < height * .8) return null;
  const top = Math.min(...parts.map(part => part.top)), bottom = Math.max(...parts.map(part => part.bottom));
  parts.sort((a, b) => a.order - b.order);
  const key = parts.map(({ stroke }) => stroke.id + ':' + stroke.points.length).join('/');
  // Queries only need the anchor and original recognition key. Downsample the
  // actual pen vectors only when the Android recognizer requests this line.
  return { key, page, x: (left + right) / 2, y: (top + bottom) / 2,
    width: Math.max(12, right - left), height: Math.max(height, bottom - top),
    get strokes() {
      return parts.map(({ stroke }) => {
        const points = stroke.points, step = Math.ceil(points.length / 250), result = [];
        for (let i = 0; i < points.length; i += step) {
          const [x, y, , time] = points[i];
          result.push([x - left, y - top, time]);
        }
        if ((points.length - 1) % step) {
          const [x, y, , time] = points.at(-1);
          result.push([x - left, y - top, time]);
        }
        return result;
      });
    },
  };
}

export function handwritingLines(page) {
  if (!page.strokes?.length) return [];
  const cached = indexed.get(page.strokes);
  if (cached && cached.page === page.id) return cached.lines;
  const candidates = [];
  for (const [order, stroke] of page.strokes.entries()) {
    if (stroke.tool !== 'pen' || stroke.geometry || !stroke.points?.length) continue;
    const bounds = boundsByPoints.get(stroke.points) ?? boundsOf(stroke.points);
    boundsByPoints.set(stroke.points, bounds);
    const [left, top, right, bottom] = bounds;
    if (right - left < 460 && bottom - top < 170) candidates.push({ stroke, order, left, top, right, bottom });
  }
  const heights = candidates.map(part => part.bottom - part.top).filter(value => value >= 6).sort((a, b) => a - b);
  const height = Math.min(82, Math.max(10, heights[Math.floor(heights.length / 2)] ?? 14));
  const rows = [];
  for (const part of candidates.sort((a, b) => (a.top + a.bottom) - (b.top + b.bottom))) {
    const y = (part.top + part.bottom) / 2;
    const last = rows.at(-1);
    if (last && Math.abs(last.y - y) < height * .72) last.parts.push(part);
    else rows.push({ y, parts: [part] });
  }
  const lines = [];
  for (const row of rows) {
    let chunk = [], right = -Infinity;
    function finish() {
      if (!chunk.length) return;
      const line = handwritingRow(chunk, height, page.id);
      if (line) lines.push(line);
      chunk = []; right = -Infinity;
    }
    for (const part of row.parts.sort((a, b) => a.left - b.left)) {
      if (part.left - right >= height * 3.8 || chunk.length >= 120) finish();
      chunk.push(part);
      right = Math.max(right, part.right);
    }
    finish();
  }
  indexed.set(page.strokes, { page: page.id, lines });
  return lines;
}

const requests = new Map();
let nextRequest = 0;

export function recognizeInk(points, language, width = 0, height = 0, signal) {
  const bridge = window.NotesAndroid;
  if (signal?.aborted) return Promise.reject(signal.reason);
  if (!bridge?.recognizeIndexed) return Promise.reject(new Error('Распознавание доступно в приложении Android'));
  return new Promise((resolve, reject) => {
    const id = ++nextRequest;
    const timer = setTimeout(() => finish('', new Error('Модель не ответила. Проверь интернет при первой загрузке.')), 90000);
    function finish(text, error) {
      requests.delete(id);
      clearTimeout(timer);
      signal?.removeEventListener('abort', cancel);
      if (error) reject(error instanceof Error ? error : new Error(String(error)));
      else resolve(String(text ?? '').trim());
    }
    function cancel() { finish('', signal.reason); }
    requests.set(id, finish);
    signal?.addEventListener('abort', cancel, { once: true });
    try { bridge.recognizeIndexed(id, JSON.stringify(points), language, width, height); }
    catch (error) { finish('', error); }
  });
}

if (typeof window !== 'undefined') {
  window.notesIndexedInkResult = (id, text, error) => requests.get(Number(id))?.(text, error);
}
