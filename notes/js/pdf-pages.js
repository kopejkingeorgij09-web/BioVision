import { element } from './text.js';
import { pdfDocument, rasterViewport } from './pdf-runtime.js';
import { attachmentBlob } from './cloud.js';
import { showExistingMarks } from './ink.js';

const queues = new WeakMap();
const keptSizes = new Map();

// The limit applies to the entire board, including multiple PDF attachments.
class PaintQueue {
  pending = new Set();
  running = 0;

  add(job) {
    this.pending.add(job);
    this.drain();
  }
  drain() {
    while (this.running < 2 && this.pending.size) {
      const job = this.pending.values().next().value;
      this.pending.delete(job);
      this.running++;
      job().finally(() => { this.running--; this.drain(); });
    }
  }
}

function release(canvas) {
  if (!canvas) return;
  canvas.remove();
  canvas.width = canvas.height = 0;
}

function paintQueue(host) {
  const queue = queues.get(host) ?? new PaintQueue();
  queues.set(host, queue);
  return queue;
}

export async function openPdf(library, file, signal, blob) {
  const original = blob ?? await attachmentBlob(library, file.id, file, { signal });
  signal.throwIfAborted();
  const task = await pdfDocument(original);
  const close = () => void task.destroy().catch(() => {});
  if (signal.aborted) {
    close();
    signal.throwIfAborted();
  }
  signal.addEventListener('abort', close, { once: true });
  try { return await task.promise; }
  catch (error) {
    signal.removeEventListener('abort', close);
    if (!signal.aborted) close();
    throw error;
  }
}

export function mountPdfBackground(node, host, document, number, signal) {
  const queue = paintQueue(host);
  const source = Promise.resolve(document).then(pdf => ({ pdf }), error => ({ error }));
  let currentCanvas, painting, density = 0, busy = false, failed = false;
  function targetDensity() {
    return Math.max(1000, Math.ceil(node.clientWidth * (devicePixelRatio || 1) * 1.5 / 128) * 128);
  }
  function schedule() {
    if (!signal.aborted && !busy && !failed && targetDensity() !== density) queue.add(paint);
  }
  async function paint() {
    if (signal.aborted || busy || failed) return;
    busy = true;
    const target = targetDensity();
    let page, canvas;
    try {
      const { pdf, error } = await source;
      if (error) throw error;
      if (signal.aborted) return;
      page = await pdf.getPage(number);
      if (signal.aborted) return;
      const viewport = rasterViewport(page, target);
      canvas = element('canvas', undefined, 'pdf-sheet-image');
      canvas.setAttribute('aria-hidden', 'true');
      canvas.width = Math.max(1, Math.floor(viewport.width));
      canvas.height = Math.max(1, Math.floor(viewport.height));
      painting = page.render({ canvas, canvasContext: canvas.getContext('2d'), viewport });
      await painting.promise;
      if (signal.aborted) return;
      release(currentCanvas);
      currentCanvas = canvas;
      node.prepend(canvas);
      density = target;
      canvas = null;
    } catch (error) {
      if (!signal.aborted && error.name !== 'RenderingCancelledException') {
        failed = true;
        node.prepend(element('small', 'Не удалось показать PDF. Пометки сохранены.', 'pdf-sheet-error'));
      }
    } finally {
      painting = null;
      release(canvas);
      page?.cleanup();
      busy = false;
      schedule();
    }
  }
  const resize = new ResizeObserver(schedule);
  resize.observe(node);
  signal.addEventListener('abort', () => {
    resize.disconnect();
    queue.pending.delete(paint);
    painting?.cancel();
    release(currentCanvas);
  }, { once: true });
  schedule();
}

export async function mountPdfPages(panel, pdf, file, options) {
  const { host, signal } = options;
  const queue = paintQueue(host);
  const sheets = new WeakMap(), visible = new Set();

  function targetDensity() {
    const zoom = options.boardView?.().zoom ?? 1;
    const width = parseFloat(panel.style.width) || 720;
    return Math.max(200, Math.ceil(width * zoom * (devicePixelRatio || 1) * 1.25 / 128) * 128);
  }

  function schedule(state) {
    if (state.visible && !state.busy && !state.error && !signal.aborted && targetDensity() !== state.density) queue.add(state.paint);
  }

  function hide(state) {
    visible.delete(state);
    state.visible = false;
    state.generation++;
    queue.pending.delete(state.paint);
    state.task?.cancel();
    release(state.canvas);
    state.canvas = null;
    state.density = 0;
    for (const mark of state.node.querySelectorAll('.board-existing-ink,.board-existing-text')) mark.remove();
  }

  const observer = new IntersectionObserver(entries => {
    if (signal.aborted) return;
    for (const entry of entries) {
      const state = sheets.get(entry.target);
      if (!state || entry.isIntersecting === state.visible) continue;
      if (!entry.isIntersecting) { hide(state); continue; }
      visible.add(state);
      state.visible = true;
      const width = parseFloat(panel.style.width) || 720;
      showExistingMarks(state.node, file.marks?.['page-' + state.number], width, width * state.aspect);
      schedule(state);
    }
  }, { root: host, rootMargin: '240px' });
  let timer;
  host.addEventListener('boardviewchange', () => {
    clearTimeout(timer);
    timer = setTimeout(() => { for (const state of visible) schedule(state); }, 140);
  }, { signal });
  signal.addEventListener('abort', () => {
    observer.disconnect();
    clearTimeout(timer);
    for (const state of visible) hide(state);
  }, { once: true });

  function sheet(number, [width, height]) {
    const node = element('section', undefined, 'board-pdf-page');
    node.dataset.page = number;
    node.style.aspectRatio = width + ' / ' + height;
    node.style.height = 'auto';
    node.setAttribute('aria-label', 'Страница ' + number + ' из ' + pdf.numPages);
    node.append(element('small', number + ' / ' + pdf.numPages, 'board-page-number'));
    const state = { node, number, aspect: height / width, generation: 0, density: 0, visible: false };
    state.paint = async () => {
      if (!state.visible || signal.aborted || state.busy || targetDensity() === state.density) return;
      state.busy = true;
      const generation = state.generation;
      const current = () => generation === state.generation && state.visible && !signal.aborted;
      let page, canvas;
      try {
        page = await pdf.getPage(number);
        if (!current()) return;
        const density = targetDensity();
        const viewport = rasterViewport(page, density);
        canvas = element('canvas');
        canvas.width = Math.max(1, Math.floor(viewport.width));
        canvas.height = Math.max(1, Math.floor(viewport.height));
        state.task = page.render({ canvas, canvasContext: canvas.getContext('2d'), viewport });
        await state.task.promise;
        if (!current()) return;
        release(state.canvas);
        state.canvas = canvas;
        state.density = density;
        node.prepend(canvas);
        canvas = null;
      } catch (error) {
        if (current() && error.name !== 'RenderingCancelledException') {
          state.error = true;
          node.append(element('p', 'Не удалось показать страницу ' + number));
        }
      } finally {
        release(canvas);
        page?.cleanup();
        state.task = null;
        state.busy = false;
        schedule(state);
      }
    };
    sheets.set(node, state);
    panel.append(node);
    observer.observe(node);
  }

  try {
    await pdfPageSizes(pdf, { library: options.library, id: file.id, signal, onSize: (size, number) => sheet(number, size) });
  } catch (error) { if (!signal.aborted) throw error; }
}

export async function pdfPageSizes(pdf, { library, id, signal, onSize }) {
  const key = JSON.stringify([library, id, pdf.numPages]);
  const cached = keptSizes.get(key);
  if (cached) {
    signal.throwIfAborted();
    if (onSize) cached.forEach((size, index) => onSize(size, index + 1));
    return cached;
  }
  // Exact page boxes keep old handwriting aligned even when page sizes differ.
  const sizes = [];
  for (let first = 1; first <= pdf.numPages; first += 8) {
    signal.throwIfAborted();
    const count = Math.min(8, pdf.numPages - first + 1);
    const group = await Promise.all(Array.from({ length: count }, async (_, offset) => {
      const page = await pdf.getPage(first + offset);
      const { width, height } = page.getViewport({ scale: 1 });
      return [width, height];
    }));
    signal.throwIfAborted();
    for (const size of group) {
      sizes.push(size);
      onSize?.(size, sizes.length);
    }
  }
  if (sizes.length <= 12000) {
    if (keptSizes.size >= 16) keptSizes.delete(keptSizes.keys().next().value);
    keptSizes.set(key, sizes);
  }
  return sizes;
}
