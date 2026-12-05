import { button, element } from './text.js';

import { boundsOf, segments, svg } from './ink-geometry.js';

function mapStroke(stroke) {
  const points = segments(stroke);
  const bounds = boundsOf(stroke.points);
  const step = Math.max(1, Math.ceil(points.length / 28));
  const commands = [];
  for (let i = 0; i < points.length; i += step) {
    commands.push(i ? 'L' : 'M', points[i][0], points[i][1]);
  }
  if (points.length) commands.push('L', points.at(-1)[0], points.at(-1)[1]);
  return { bounds, path: commands.join(' ') };
}

export function boardMap(surface, data, change, ask, signal) {
  const panel = element('aside', undefined, 'board-map');
  panel.hidden = true;
  panel.setAttribute('aria-label', 'Карта доски');
  const header = element('div', undefined, 'map-header');
  const close = button('×', () => toggle(false));
  close.setAttribute('aria-label', 'Скрыть карту');
  header.append(element('strong', 'Карта доски'), close);
  const map = svg('svg', { viewBox: '0 0 240 144', 'aria-label': 'Обзор доски' });
  const list = element('div', undefined, 'map-bookmarks');
  const add = button('＋ Закладка', () => {
    const { x, y, zoom } = surface.camera();
    ask('Новая закладка', '', label => {
      change([...data().bookmarks ?? [], { id: crypto.randomUUID(), label, x, y, zoom }]);
      refresh();
    });
  });
  panel.append(header, map, add, list);
  const control = button('Карта', () => toggle(panel.hidden));
  control.setAttribute('aria-expanded', 'false');
  function toggle(visible) {
    panel.hidden = !visible;
    control.setAttribute('aria-expanded', String(visible));
    if (visible) refresh();
  }

  const paths = new WeakMap();
  const drawing = svg('path', { class: 'map-ink', 'vector-effect': 'non-scaling-stroke' });
  const objects = svg('g'), viewport = svg('rect', { class: 'map-viewport' });
  map.append(drawing, objects, viewport);
  let frame, inverse, lastStrokes, inkBounds;

  function draw() {
    frame = undefined;
    if (panel.hidden || signal.aborted) return;
    const view = surface.camera(), note = data(), page = note.pages[0];
    const strokes = page.strokes;
    if (strokes !== lastStrokes) {
      lastStrokes = strokes;
      const pieces = [], step = Math.max(1, Math.ceil((strokes?.length ?? 0) / 600));
      inkBounds = null;
      for (const [index, stroke] of (strokes ?? []).entries()) {
        if (!stroke.points?.length) continue;
        const sample = paths.get(stroke) ?? mapStroke(stroke);
        paths.set(stroke, sample);
        const [l, t, r, b] = sample.bounds;
        inkBounds = inkBounds ? [Math.min(l, inkBounds[0]), Math.min(t, inkBounds[1]),
          Math.max(r, inkBounds[2]), Math.max(b, inkBounds[3])] : sample.bounds;
        if (index % step === 0) pieces.push(sample.path);
      }
      drawing.setAttribute('d', pieces.join(' '));
    }

    const x = view.x - view.width / 2, y = view.y - view.height / 2;
    let left = x, right = x + view.width, top = y, bottom = y + view.height;
    function include(x, y) {
      left = Math.min(left, x); right = Math.max(right, x);
      top = Math.min(top, y); bottom = Math.max(bottom, y);
    }
    if (inkBounds) { include(inkBounds[0], inkBounds[1]); include(inkBounds[2], inkBounds[3]); }
    for (const item of [...page.texts ?? [], ...note.bookmarks ?? []]) include(item.x, item.y);
    const files = Array.from(surface.host.querySelectorAll('.board-file, .mind-node'), file => ({
      x: file.offsetLeft, y: file.offsetTop, width: file.offsetWidth, height: file.offsetHeight,
    }));
    for (const file of files) {
      include(file.x, file.y);
      include(file.x + file.width, file.y + file.height);
    }
    const scale = Math.min(220 / Math.max(right - left, 1), 124 / Math.max(bottom - top, 1));
    const dx = 120 - (left + right) / 2 * scale, dy = 72 - (top + bottom) / 2 * scale;
    inverse = (x, y) => [(x - dx) / scale, (y - dy) / scale];
    drawing.setAttribute('transform', `translate(${dx} ${dy}) scale(${scale})`);
    for (const [name, value] of Object.entries({ x: x * scale + dx, y: y * scale + dy,
      width: view.width * scale, height: view.height * scale })) viewport.setAttribute(name, value);
    objects.replaceChildren();
    for (const file of files) {
      objects.append(svg('rect', { x: file.x * scale + dx, y: file.y * scale + dy,
        width: Math.max(2, file.width * scale), height: Math.max(2, file.height * scale), class: 'map-file' }));
    }
    for (const item of page.texts ?? []) {
      objects.append(svg('circle', { cx: item.x * scale + dx, cy: item.y * scale + dy, r: 1.6, class: 'map-file' }));
    }
    for (const item of note.bookmarks ?? []) {
      const pin = svg('circle', { cx: item.x * scale + dx, cy: item.y * scale + dy, r: 3, class: 'map-pin' });
      const title = svg('title'); title.textContent = item.label; pin.append(title);
      objects.append(pin);
    }
  }
  map.addEventListener('click', event => {
    if (!inverse) return;
    const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(map.getScreenCTM().inverse());
    surface.jump(...inverse(point.x, point.y));
    update();
  });
  function update() {
    if (!panel.hidden && frame === undefined) frame = requestAnimationFrame(draw);
  }
  function refresh() {
    list.replaceChildren();
    for (const mark of data().bookmarks ?? []) {
      const row = element('div', undefined, 'map-mark');
      const jump = button(mark.label, () => { surface.jump(mark.x, mark.y, mark.zoom); update(); });
      const edit = button('✎', () => ask('Переименовать закладку', mark.label, label => {
        change(data().bookmarks.map(item => item.id === mark.id ? { ...item, label } : item)); refresh();
      }));
      const remove = button('×', () => {
        change(data().bookmarks.filter(item => item.id !== mark.id)); refresh();
      });
      edit.setAttribute('aria-label', 'Переименовать «' + mark.label + '»');
      remove.setAttribute('aria-label', 'Удалить закладку «' + mark.label + '»');
      row.append(jump, edit, remove);
      list.append(row);
    }
    if (!list.childElementCount) list.append(element('p', 'Сохрани текущую область доски закладкой.', 'muted'));
    update();
  }
  const resize = new ResizeObserver(update);
  resize.observe(surface.host);
  signal.addEventListener('abort', () => { resize.disconnect(); cancelAnimationFrame(frame); }, { once: true });
  return { panel, control, update };
}
