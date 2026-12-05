import { button } from './text.js';

const notebookZoom = new Map();

export function boardViewport(scope, id, signal) {
  const key = 'biovision-notes-board-view:' + scope + ':' + id;
  let initialView, pending, timer;
  try {
    const view = JSON.parse(localStorage.getItem(key));
    if (view && [view.x, view.y, view.zoom].every(Number.isFinite) && view.zoom >= .15 && view.zoom <= 6) initialView = view;
  } catch { /* Storage can be unavailable in a private session. */ }
  function flush() {
    clearTimeout(timer);
    timer = undefined;
    if (!pending) return;
    try { localStorage.setItem(key, JSON.stringify(pending)); } catch { /* The board remains usable. */ }
    pending = undefined;
  }
  signal.addEventListener('abort', flush, { once: true });
  window.addEventListener('pagehide', flush, { signal });
  document.addEventListener('visibilitychange', () => { if (document.hidden) flush(); }, { signal });
  return { initialView, onViewChange(view) {
    pending = view;
    timer ??= setTimeout(flush, 180);
  } };
}

export function notebookViewport(root, pages, id, signal) {
  let scale = notebookZoom.get(id) ?? 1;
  const apply = () => {
    const base = Math.max(120, Math.min(794, root.clientWidth - 30));
    pages.style.setProperty('--sheet-width', base * scale + 'px');
  };
  function setScale(value, x, y) {
    const viewport = root.getBoundingClientRect();
    x ??= viewport.left + viewport.width / 2;
    y ??= viewport.top + viewport.height / 2;
    const target = Array.from(pages.querySelectorAll('.page')).reduce((best, page) => {
      const rect = page.getBoundingClientRect();
      const distance = Math.max(rect.top - y, y - rect.bottom, 0);
      return !best || distance < best.distance ? { page, rect, distance } : best;
    }, null);
    scale = Math.min(3, Math.max(.4, value));
    notebookZoom.set(id, scale);
    apply();
    if (target) {
      const next = target.page.getBoundingClientRect();
      root.scrollLeft += next.left + (x - target.rect.left) * next.width / target.rect.width - x;
      root.scrollTop += next.top + (y - target.rect.top) * next.height / target.rect.height - y;
    }
    update();
  }
  const zoomOut = button('−', () => setScale(scale / 1.2));
  const zoomIn = button('＋', () => setScale(scale * 1.2));
  const fit = button('По ширине', () => setScale(1));
  zoomOut.setAttribute('aria-label', 'Уменьшить масштаб листа');
  zoomIn.setAttribute('aria-label', 'Увеличить масштаб листа');
  fit.setAttribute('aria-label', 'Масштаб по ширине');
  function update() {
    fit.textContent = scale === 1 ? 'По ширине' : Math.round(scale * 100) + '% · По ширине';
    zoomOut.disabled = scale <= .4;
    zoomIn.disabled = scale >= 3;
  }
  const resize = new ResizeObserver(apply);
  resize.observe(root);
  signal.addEventListener('abort', () => resize.disconnect(), { once: true });
  root.addEventListener('wheel', event => {
    if (!event.ctrlKey && !event.metaKey) return;
    event.preventDefault();
    setScale(scale * Math.exp(-event.deltaY * .008), event.clientX, event.clientY);
  }, { passive: false, signal });
  apply();
  update();
  return { controls: [zoomOut, zoomIn, fit], pinch: (factor, x, y) => setScale(scale * factor, x, y) };
}
