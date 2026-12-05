import { svg, distance, limit, center, line, shapeNode, within, segments, straighten, boundsOf, crossesLasso } from './ink-geometry.js';
import { StrokeLayer } from './ink-layer.js';
import { EraserGesture } from './ink-eraser.js';
import { paintFormatted, richField } from './text-format.js';
export { outline } from './ink-geometry.js';

// Leave room for the attachment strip and size toolbar above a focused file.
const attachmentTopInset = 88;

export function showExistingMarks(host, mark, width, height) {
  if (!mark) return;
  const scale = width / 1000;
  const layer = svg('svg', { class: 'board-existing-ink', viewBox: '0 0 1000 ' + height / scale });
  for (const stroke of mark.strokes ?? []) layer.append(shapeNode(stroke));
  const text = document.createElement('div');
  text.className = 'board-existing-text';
  text.style.transform = 'scale(' + scale + ')';
  for (const item of mark.texts ?? []) {
    const field = document.createElement('span');
    field.className = 'ink-existing-field';
    paintFormatted(field, item);
    field.style.left = item.x + 'px';
    field.style.top = item.y + 'px';
    field.style.width = (item.width ?? 250) + 'px';
    field.style.fontSize = (item.pt ?? 12) + 'pt';
    if (item.bold) field.style.fontWeight = '700';
    if (item.italic) field.style.fontStyle = 'italic';
    text.append(field);
  }
  host.append(layer, text);
}

export function createSurface(host, content, options) {
  const { settings, commit, notifySelection, showSelection, clipboard, notifyText, sideTool, penContact, signal } = options;
  const board = Boolean(options.board);
  const surface = svg('svg', { class: 'ink', 'aria-label': 'Область для рукописи' });
  const ink = svg('g'), preview = svg('g'), overlay = svg('g');
  surface.append(ink, preview, overlay);
  const typing = document.createElement('div');
  typing.className = 'ink-text';
  host.append(surface, typing);
  let view = options.initialView ?? { x: 0, y: 0, zoom: 1 };
  let lastView = { ...view };
  let active;
  let shapeTimer;
  let hold;
  let selected = [];
  let selectedTexts = [];
  let selectedObjects = [];
  const selectionTools = document.createElement('div');
  selectionTools.className = 'selection-tools';
  selectionTools.hidden = true;
  host.append(selectionTools);
  for (const [label, text, factor] of [['Уменьшить выделение', '−', .8], ['Увеличить выделение', '+', 1.25]]) {
    const control = document.createElement('button');
    control.type = 'button'; control.textContent = text; control.setAttribute('aria-label', label);
    control.addEventListener('click', () => scaleSelection(factor));
    selectionTools.append(control);
  }
  let selectedOutline = [];
  let state = content;
  const pointers = new Map();
  let gesture;
  let width, height;
  let newTextId;
  let interactionLocked = false;
  let frame = 0, viewDirty = false, previewDirty = false;
  let renderedTexts;
  const strokeLayer = new StrokeLayer(ink);
  function scheduleFrame(kind) {
    if (kind === 'view') viewDirty = true;
    else previewDirty = true;
    if (frame || signal?.aborted) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      if (viewDirty) { viewDirty = false; renderView(); }
      if (previewDirty) { previewDirty = false; if (active) strokePreview(); }
    });
  }

  function viewport() {
    const scale = board ? view.zoom : host.clientWidth / options.width;
    return { scale: scale || 1, left: board ? view.x : 0, top: board ? view.y : 0 };
  }

  function coordinates(x, y, rect = surface.getBoundingClientRect()) {
    const { scale, left, top } = viewport();
    const outer = rect.width / (host.clientWidth || 1) || 1;
    return [((x - rect.left) / outer - left) / scale, ((y - rect.top) / outer - top) / scale];
  }

  function renderView() {
    const { scale, left, top } = viewport();
    const nextWidth = host.clientWidth, nextHeight = host.clientHeight;
    if (width !== nextWidth || height !== nextHeight) {
      width = nextWidth; height = nextHeight;
      surface.setAttribute('viewBox', [0, 0, width || 1, height || 1].join(' '));
    }
    const transform = `translate(${left} ${top}) scale(${scale})`;
    for (const layer of [ink, preview, overlay]) layer.setAttribute('transform', transform);
    for (const layer of options.worldLayers ?? []) layer.style.transform = 'translate(' + left + 'px,' + top + 'px) scale(' + scale + ')';
    typing.style.transform = `translate(${left}px, ${top}px) scale(${scale})`;
    host.style.setProperty('--paper-scale', scale);
    host.style.setProperty('--paper-x', left + 'px');
    host.style.setProperty('--paper-y', top + 'px');
    if (board) {
      const margin = 180;
      strokeLayer.show([(-left - margin) / scale, (-top - margin) / scale,
        (width - left + margin) / scale, (height - top + margin) / scale]);
    }
    renderSelection();
    if (board && (view.x !== lastView.x || view.y !== lastView.y || view.zoom !== lastView.zoom)) {
      lastView = { ...view };
      options.onViewChange?.(lastView);
      host.dispatchEvent(new window.Event("boardviewchange"));
    }
    positionSelection();
  }

  function render() {
    strokeLayer.sync(state.strokes);
    renderSelection();
    if (renderedTexts === state.texts) return;
    renderedTexts = state.texts;
    typing.replaceChildren();
    for (let item of state.texts ?? []) {
      const box = document.createElement('div');
      box.className = 'ink-text-box';
      box.classList.toggle('lasso-target', settings().tool === 'lasso');
      box.style.left = item.x + 'px';
      box.style.top = item.y + 'px';
      const available = Math.max(48, (board ? Infinity : options.width) - item.x);
      const maxWidth = Math.min(available, 2200);
      const field = document.createElement('div');
      const handle = document.createElement('button');
      handle.className = 'text-resize';
      handle.type = 'button';
      handle.setAttribute('aria-label', 'Изменить ширину текстового поля');
      field.dataset.textId = item.id;
      field.dataset.placeholder = 'Текст…';
      field.setAttribute('aria-label', 'Текст рядом со штрихами');
      let width = limit(item.width ?? 250, 48, maxWidth);
      let snapshotTaken = item.id === newTextId;
      let resize;
      function measure() {
        box.style.width = width + 'px';
        field.style.fontSize = (item.pt ?? 12) + 'pt';
        field.style.fontWeight = item.bold ? '700' : '400';
        field.style.fontStyle = item.italic ? 'italic' : 'normal';
      }
      function editFormat(properties) {
        item = { ...item, ...properties };
        width = limit(item.width ?? width, 48, maxWidth);
        if (properties.width !== undefined) item.width = width;
        state = { ...state, texts: state.texts.map(text => text.id === item.id ? item : text) };
        renderedTexts = state.texts;
        commit(state);
        measure();
        notify();
      }
      function notify() {
        notifyText?.({ id: item.id, pt: item.pt ?? 12, width, bold: item.bold, italic: item.italic, edit: editFormat });
      }
      field.addEventListener('focus', notify);
      field.addEventListener('blur', () => { snapshotTaken = false; });
      richField(field, item, (props, format) => {
        item = { ...item, ...props };
        state = { ...state, texts: state.texts.map(text => text.id === item.id ? item : text) };
        renderedTexts = state.texts;
        commit(state, format || !snapshotTaken);
        snapshotTaken = true;
        measure();
      }, options.askLink);
      handle.addEventListener('pointerdown', event => {
        event.preventDefault();
        handle.setPointerCapture(event.pointerId);
        resize = { x: event.clientX, width };
        notify();
      });
      handle.addEventListener('pointermove', event => {
        if (!resize) return;
        width = limit(Math.round(resize.width + (event.clientX - resize.x) / (surface.getBoundingClientRect().width / (host.clientWidth || 1) * viewport().scale)), 48, maxWidth);
        measure();
      });
      function endResize(event) {
        if (!resize) return;
        const initial = resize.width;
        resize = null;
        if (event.type === 'pointerup' && width !== initial) editFormat({ width });
        else { width = initial; measure(); }
      }
      for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) handle.addEventListener(type, endResize);
      handle.addEventListener('keydown', event => {
        if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
        event.preventDefault();
        editFormat({ width: width + (event.key === 'ArrowLeft' ? -10 : 10) });
      });
      box.append(field, handle);
      typing.append(box);
      measure();
    }
    newTextId = undefined;
  }

  function clearSelection() {
    selected = [];
    selectedTexts = [];
    selectedObjects = [];
    selectionTools.hidden = true;
    selectedOutline = [];
    showSelection?.(null);
    notifySelection?.([], null);
  }

  function selectionData() {
    return { strokes: selected, texts: selectedTexts };
  }

  function shifted(data, dx, dy, duplicate) {
    return {
      strokes: data.strokes.map(stroke => ({
        ...stroke, id: duplicate ? crypto.randomUUID() : stroke.id,
        points: stroke.points.map(([x, y, ...sample]) => [x + dx, y + dy, ...sample]),
      })),
      texts: data.texts.map(text => ({
        ...text, id: duplicate ? crypto.randomUUID() : text.id, x: text.x + dx, y: text.y + dy,
      })),
    };
  }

  function removeSelected() {
    const ids = new Set([...selected, ...selectedTexts].map(item => item.id));
    clearSelection();
    update({
      ...state,
      strokes: (state.strokes ?? []).filter(stroke => !ids.has(stroke.id)),
      texts: (state.texts ?? []).filter(text => !ids.has(text.id)),
    }, [], { removed: ids });
  }

  function appendCopies(data, dx, dy, selectCopy = false) {
    const copy = shifted(data, dx, dy, true);
    clearSelection();
    update({
      ...state,
      strokes: [...(state.strokes ?? []), ...copy.strokes],
      texts: [...(state.texts ?? []), ...copy.texts],
    }, [], { added: copy.strokes });
    if (selectCopy) {
      selected = copy.strokes;
      selectedTexts = copy.texts;
      render();
      positionSelection();
    }
  }

  function positionSelection() {
    if (selectedObjects.length) { showSelection?.(null); return; }
    if (!selectedOutline.length || active) return;
    const rect = surface.getBoundingClientRect();
    const { scale, left, top } = viewport();
    const outer = rect.width / (host.clientWidth || 1) || 1;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const [x, y] of selectedOutline) {
      minX = Math.min(minX, x); minY = Math.min(minY, y);
      maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
    }
    showSelection?.({
      host, x: rect.left + (left + (minX + maxX) / 2 * scale) * outer,
      top: rect.top + (top + minY * scale) * outer,
      bottom: rect.top + (top + maxY * scale) * outer,
      duplicate: () => appendCopies(selectionData(), 18, 18),
      delete: removeSelected,
      copy: () => clipboard?.write(selectionData(), false),
      cut: () => { clipboard?.write(selectionData(), true); removeSelected(); },
    });
  }

  function addText(point) {
    const rect = surface.getBoundingClientRect();
    const fallback = coordinates(rect.left + Math.min(width * .18, 115), rect.top + Math.min(height * .28, 180));
    const [x, y] = point ?? fallback;
    const item = { id: crypto.randomUUID(), x: board ? x : limit(x, 0, options.width - 48), y, text: '', pt: settings().textPt ?? 12 };
    newTextId = item.id;
    update({ ...state, texts: [...(state.texts ?? []), item] });
    typing.lastElementChild?.querySelector('.formatted-field')?.focus();
  }

  function update(next, objects = [], inkChange) {
    state = next;
    if (inkChange) strokeLayer.change(next.strokes, inkChange);
    render();
    commit(next, true, objects);
    positionSelection();
  }

  function hasSelection() { return selected.length || selectedTexts.length || selectedObjects.length; }

  function selectionBounds() {
    const points = [];
    for (const stroke of selected) {
      const [l, t, r, b] = strokeLayer.entries.get(stroke.id).geometryBounds;
      points.push([l, t], [r, b]);
    }
    for (const item of selectedTexts) {
      const box = typing.querySelector('[data-text-id="' + item.id + '"]')?.parentElement;
      points.push([item.x, item.y], [item.x + (item.width ?? 250), item.y + (box?.offsetHeight || (item.pt ?? 12) * 2)]);
    }
    for (const object of selectedObjects) {
      const [x, y, w, h] = object.bounds(); points.push([x, y], [x + w, y + h]);
    }
    if (!points.length) return null;
    let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
    for (const [x, y] of points) { left = Math.min(left, x); top = Math.min(top, y); right = Math.max(right, x); bottom = Math.max(bottom, y); }
    return [left - 5, top - 5, right + 5, bottom + 5];
  }

  function renderSelection() {
    overlay.replaceChildren();
    const b = selectionBounds();
    selectionTools.hidden = !b;
    if (!b) return;
    const [l, t, r, bottom] = b, scale = viewport().scale;
    selectedOutline = [[l, t], [r, t], [r, bottom], [l, bottom]];
    overlay.append(svg('rect', { x: l, y: t, width: r - l, height: bottom - t, fill: '#7e80f014', stroke: '#7775e7',
      'stroke-width': 1.5, 'stroke-dasharray': '5 4', 'vector-effect': 'non-scaling-stroke' }));
    for (const [corner, x, y] of [['nw', l, t], ['ne', r, t], ['sw', l, bottom], ['se', r, bottom]]) {
      const size = 24 / scale;
      overlay.append(svg('rect', { x: x - size / 2, y: y - size / 2, width: size, height: size, rx: 4 / scale,
        fill: 'var(--paper)', stroke: '#7775e7', 'stroke-width': 2, 'vector-effect': 'non-scaling-stroke',
        'data-selection-corner': corner, class: 'selection-handle', 'aria-label': 'Изменить размер выделения' }));
    }
    const v = viewport();
    selectionTools.style.left = (l * v.scale + v.left) + 'px';
    selectionTools.style.top = Math.max(4, Math.min(height - 42, bottom * v.scale + v.top + 8)) + 'px';
  }

  function selectionScale(value) {
    if (active?.scaleLimits) return limit(value, ...active.scaleLimits);
    return limit(value, ...selectionScaleLimits());
  }

  function selectionScaleLimits() {
    let low = .05, high = 20;
    for (const stroke of selected) { low = Math.max(low, .1 / stroke.width); high = Math.min(high, 120 / stroke.width); }
    for (const item of selectedTexts) {
      low = Math.max(low, 48 / (item.width ?? 250), 4 / (item.pt ?? 12));
      high = Math.min(high, 2200 / (item.width ?? 250), 200 / (item.pt ?? 12));
    }
    for (const object of selectedObjects) {
      const width = object.bounds()[2]; low = Math.max(low, 64 / width); high = Math.min(high, 4000 / width);
    }
    return [low, Math.max(low, high)];
  }

  function selectionTransform() {
    const start = active.points[0], end = active.points.at(-1);
    if (active.tool === 'move') return { scale: 1, x: end[0] - start[0], y: end[1] - start[1], origin: [0, 0] };
    const origin = active.anchor, dx = start[0] - origin[0], dy = start[1] - origin[1];
    const scale = selectionScale(((end[0] - origin[0]) * dx + (end[1] - origin[1]) * dy) / (dx * dx + dy * dy || 1));
    return { scale, x: 0, y: 0, origin };
  }

  function transformed(point, transform) {
    const { scale, origin, x, y } = transform;
    return [origin[0] + (point[0] - origin[0]) * scale + x, origin[1] + (point[1] - origin[1]) * scale + y, ...point.slice(2)];
  }

  function objectTransforms(transform, originals) {
    return originals.map(({ object, bounds }) => {
      const [x, y] = transformed(bounds, transform);
      return { object, bounds: [x, y, bounds[2] * transform.scale, bounds[3] * transform.scale] };
    });
  }

  function previewSelection(transform, originals) {
    const { scale, origin, x, y } = transform;
    const tx = origin[0] * (1 - scale) + x, ty = origin[1] * (1 - scale) + y;
    active.selectionLayer.setAttribute('transform', `matrix(${scale} 0 0 ${scale} ${tx} ${ty})`);
    for (const { item, box } of active.selectionTexts) {
      const point = transformed([item.x, item.y], transform);
      if (box) { box.style.transformOrigin = '0 0'; box.style.transform = `translate(${point[0] - item.x}px,${point[1] - item.y}px) scale(${scale})`; }
    }
    for (const item of objectTransforms(transform, originals)) item.object.preview(item.bounds);
    overlay.setAttribute('transform', `translate(${viewport().left} ${viewport().top}) scale(${viewport().scale}) matrix(${scale} 0 0 ${scale} ${tx} ${ty})`);
    selectionTools.hidden = true;
  }

  function resetSelectionPreview(originals) {
    // Restore the original stacking order, including adjacent selected strokes.
    for (const { entry, next } of [...active.selectionNodes].reverse()) {
      ink.insertBefore(entry.node, next?.parentNode === ink ? next : null);
      strokeLayer.restoreVisibility(entry);
    }
    active.selectionLayer.remove();
    for (const { box } of active.selectionTexts) {
      if (box) box.style.transform = '';
    }
    for (const { object, bounds } of originals) object.preview(bounds);
    const v = viewport(); overlay.setAttribute('transform', `translate(${v.left} ${v.top}) scale(${v.scale})`);
  }

  function applySelection(transform, originals) {
    const ids = new Set(selected.map(stroke => stroke.id)), textIds = new Set(selectedTexts.map(item => item.id));
    const strokes = (state.strokes ?? []).map(stroke => ids.has(stroke.id) ? { ...stroke,
      points: stroke.points.map(point => transformed(point, transform)), width: stroke.width * transform.scale } : stroke);
    const texts = (state.texts ?? []).map(item => {
      if (!textIds.has(item.id)) return item;
      const [x, y] = transformed([item.x, item.y], transform);
      return { ...item, x, y, width: (item.width ?? 250) * transform.scale, pt: (item.pt ?? 12) * transform.scale };
    });
    selected = strokes.filter(stroke => ids.has(stroke.id));
    selectedTexts = texts.filter(item => textIds.has(item.id));
    const objects = objectTransforms(transform, originals).map(({ object, bounds }) => ({ id: object.id, ...object.commit(bounds) }));
    update({ ...state, strokes, texts }, objects, { added: selected });
  }

  function scaleSelection(factor) {
    const b = selectionBounds(); if (!b || active) return;
    const origin = [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2];
    applySelection({ scale: selectionScale(factor), origin, x: 0, y: 0 }, selectedObjects.map(object => ({ object, bounds: object.bounds() })));
  }

  function localPoint(event, rect) {
    const [x, y] = coordinates(event.clientX, event.clientY, rect);
    return [x, y, event.pointerType === 'pen' ? limit(event.pressure || 0.45, 0.05, 1) : 0.5, Math.round(event.timeStamp)];
  }

  function appendPoint(event, rect, terminal = false) {
    let point = localPoint(event, rect);
    const previous = active.points.at(-1);
    const smooth = active.pointerType === 'pen' && ['pen', 'highlight'].includes(active.tool);
    if (smooth) {
      const pixels = distance(point, previous) * viewport().scale;
      const alpha = terminal ? 1 : limit(pixels / 2, .65, 1);
      point = [previous[0] + (point[0] - previous[0]) * alpha,
        previous[1] + (point[1] - previous[1]) * alpha,
        terminal ? previous[2] : previous[2] + (point[2] - previous[2]) * .35, point[3]];
    }
    if (['move', 'resize'].includes(active.tool)) {
      active.points[1] = point;
    } else if (distance(point, previous) * viewport().scale > (active.tool === 'lasso' ? 1 : .15)) active.points.push(point);
  }

  function zoom(x, y, value) {
    const rect = surface.getBoundingClientRect();
    const point = coordinates(x, y);
    view.zoom = limit(value, 0.15, 6);
    view.x = x - rect.left - point[0] * view.zoom;
    view.y = y - rect.top - point[1] * view.zoom;
    scheduleFrame('view');
  }

  function erase(point) {
    active.eraser.sweep(point);
    if (active.eraser.dirty.size) scheduleFrame('preview');
  }

  function strokePreview() {
    if (active.eraser) { active.eraser.paint(); return; }
    if (active.shape) { preview.replaceChildren(shapeNode(active.shape)); return; }
    if (['move', 'resize'].includes(active.tool)) { previewSelection(selectionTransform(), active.objectBounds); return; }
    if (active.tool === 'pen') {
      // Freeze completed chunks. Even a very long stroke only rebuilds its short tail.
      const chunkSize = 128;
      active.previewEnd ??= 0;
      while (active.points.length - active.previewEnd > chunkSize + 2) {
        const points = active.points.slice(Math.max(0, active.previewEnd - 2), active.previewEnd + chunkSize + 1);
        preview.insertBefore(shapeNode({ ...active, points }), active.tail ?? null);
        active.previewEnd += chunkSize;
      }
      const tail = shapeNode({ ...active, points: active.points.slice(Math.max(0, active.previewEnd - 2)) });
      if (active.tail) active.tail.replaceWith(tail);
      else preview.append(tail);
      active.tail = tail;
    } else {
      preview.replaceChildren(active.tool === 'lasso' || active.tool === 'move'
        ? svg('polyline', {
          fill: 'none', stroke: '#7775e7', 'stroke-width': 1.5, 'stroke-dasharray': '5 4',
          'vector-effect': 'non-scaling-stroke', points: active.points.map(line).join(' '),
        }) : shapeNode(active));
    }
  }

  function waitForShape(event) {
    if (active.tool !== 'pen' || !settings().holdShapes || active.shape) return;
    const screen = [event.clientX, event.clientY];
    if (distance(screen, active.screen) < 5) return;
    active.screen = screen;
    clearTimeout(shapeTimer);
    const stroke = active;
    shapeTimer = setTimeout(() => {
      if (active !== stroke || signal?.aborted) return;
      const shape = straighten(stroke);
      if (shape === stroke) return;
      stroke.shape = shape;
      strokePreview();
    }, 500);
  }

  function beginStroke(event, tool, corner) {
    const prefs = settings();
    const point = localPoint(event);
    const onPdf = board && prefs.autoColor && Array.from(host.querySelectorAll('.board-pdf-page')).some(sheet => {
      const r = sheet.getBoundingClientRect();
      return event.clientX >= r.left && event.clientX <= r.right && event.clientY >= r.top && event.clientY <= r.bottom;
    });
    active = {
      id: crypto.randomUUID(), pointer: event.pointerId, pointerType: event.pointerType, tool,
      color: onPdf && tool !== 'highlight' ? '#25242d' : prefs.autoColor ? 'auto' : prefs.color,
      fixedColor: onPdf, width: prefs.width, points: [point],
      screen: [event.clientX, event.clientY],
    };
    if (['move', 'resize'].includes(tool)) {
      active.objectBounds = selectedObjects.map(object => ({ object, bounds: object.bounds() }));
      const b = selectionBounds();
      active.anchor = [corner?.includes('w') ? b[2] : b[0], corner?.includes('n') ? b[3] : b[1]];
      active.scaleLimits = selectionScaleLimits();
      active.selectionNodes = selected.map(stroke => {
        const entry = strokeLayer.entries.get(stroke.id);
        return { entry, next: entry.node.nextSibling };
      });
      active.selectionTexts = selectedTexts.map(item => ({ item,
        box: typing.querySelector('[data-text-id="' + item.id + '"]')?.parentElement }));
      active.selectionLayer = svg('g');
      for (const { entry } of active.selectionNodes) {
        strokeLayer.reveal(entry);
        active.selectionLayer.append(entry.node);
      }
      ink.append(active.selectionLayer);
    }
    if (tool === 'erase') {
      const radius = limit(Number(prefs.eraseRadius) || 16, 2, 96) / viewport().scale;
      active.eraser = new EraserGesture(strokeLayer, prefs.eraseMode, radius);
      erase(point);
      active.eraser.paint();
    }
    else if (tool !== 'hand' && tool !== 'text') strokePreview();
  }

  function cancelHold() {
    clearTimeout(hold?.timer);
    hold = undefined;
  }

  function pasteAt(data, targetX, targetY) {
    let left = Infinity, top = Infinity;
    for (const stroke of data.strokes) {
      const [x, y] = boundsOf(stroke.points);
      left = Math.min(left, x); top = Math.min(top, y);
    }
    for (const item of data.texts) { left = Math.min(left, item.x); top = Math.min(top, item.y); }
    if (!Number.isFinite(left) || !Number.isFinite(top)) return;
    appendCopies(data, targetX - left, targetY - top, true);
  }

  function offerPaste(x, y) {
    if (!clipboard?.offer) return;
    clipboard.offer(host, x, y, data => pasteAt(data, ...coordinates(x, y)));
  }

  surface.addEventListener('pointerdown', event => {
    if (interactionLocked) return;
    const prefs = settings();
    clipboard?.dismiss();
    const point = localPoint(event);
    const inside = prefs.tool === 'lasso' && selectedOutline.length && within(point, selectedOutline);
    const fingerDrawing = prefs.finger && prefs.tool !== 'hand';
    if (event.pointerType === 'touch' && !fingerDrawing && !active && !pointers.size && clipboard?.offer && !inside) {
      const { pointerId, clientX, clientY } = event;
      hold = { pointerId, clientX, clientY, timer: setTimeout(() => {
        cancelHold();
        clearTimeout(shapeTimer);
        pointers.delete(pointerId);
        gesture = null;
        if (active?.pointer === pointerId) finishStroke({ pointerId }, false, false);
        offerPaste(clientX, clientY);
      }, 500) };
    } else cancelHold();
    const corner = event.target.getAttribute?.('data-selection-corner');
    const selectedTouch = inside;
    const joinsFinger = active?.pointerType === 'touch' && active.pointer !== event.pointerId;
    if (event.pointerType === 'touch' && !corner &&
        (joinsFinger || pointers.size || !selectedTouch && !fingerDrawing)) {
      if (active?.pointerType === 'pen') return;
      event.preventDefault();
      if (joinsFinger) {
        pointers.set(active.pointer, active.screen);
        finishStroke({ pointerId: active.pointer }, false, false);
      }
      pointers.set(event.pointerId, [event.clientX, event.clientY]);
      surface.setPointerCapture(event.pointerId);
      const p = [...pointers.values()];
      gesture = { center: p.length > 1 ? center(...p) : p[0], distance: p.length > 1 ? distance(...p) : 0 };
      return;
    }
    // Recover a missed pen-up without joining two separate contacts.
    if (active && event.pointerType === 'pen') {
      // Discard a tentative finger mark when the stylus takes over. A second
      // pen contact closes a missed lift, even if Android reused a different ID.
      finishStroke({ pointerId: active.pointer }, active.pointerType === 'pen', false);
    }
    if (active || (event.button !== 0 && event.pointerType !== 'pen')) return;
    if (event.pointerType === 'pen') {
      if (event.button === 2 && !event.pressure && !(event.buttons & 1)) return;
      pointers.clear();
      gesture = null;
      penContact?.();
    }
    let tool = sideTool?.(event, true) ?? prefs.tool;
    if (tool === 'text') {
      event.preventDefault();
      if (hold) {
        surface.setPointerCapture(event.pointerId);
        beginStroke(event, 'text');
      } else addText(point);
      return;
    }
    if (board && (event.shiftKey || tool === 'hand')) tool = 'hand';
    if (corner && hasSelection()) { tool = 'resize'; showSelection?.(null); }
    else if (tool === 'lasso' && hasSelection() && within(point, selectedOutline)) { tool = 'move'; showSelection?.(null); }
    else if (tool !== 'hand') {
      clearSelection();
      overlay.replaceChildren();
    }
    event.preventDefault();
    surface.setPointerCapture(event.pointerId);
    beginStroke(event, tool, corner);
  });

  surface.addEventListener('pointermove', event => {
    if (hold?.pointerId === event.pointerId && Math.hypot(event.clientX - hold.clientX, event.clientY - hold.clientY) > 9) cancelHold();
    if (pointers.has(event.pointerId)) {
      pointers.set(event.pointerId, [event.clientX, event.clientY]);
      const p = [...pointers.values()];
      const prefs = settings();
      if (p.length === 1 && prefs.finger && prefs.tool !== 'hand') return;
      const next = p.length > 1 ? center(...p) : p[0];
      const span = p.length > 1 ? distance(...p) : 0;
      const factor = gesture.distance && span ? span / gesture.distance : 1;
      const dx = next[0] - gesture.center[0], dy = next[1] - gesture.center[1];
      if (board) {
        if (factor !== 1) zoom(...gesture.center, view.zoom * factor);
        view.x += dx;
        view.y += dy;
        scheduleFrame('view');
      } else {
        if (factor !== 1) options.pinch?.(factor, ...gesture.center);
        host.closest('#content')?.scrollBy({ left: -dx, top: -dy, behavior: 'instant' });
      }
      gesture = { center: next, distance: span };
      return;
    }
    if (!active || event.pointerId !== active.pointer) return;
    if (event.pointerType === 'touch' && active.tool !== 'hand') active.screen = [event.clientX, event.clientY];
    if (active.tool === 'text') return;
    if (event.pointerType === 'pen') {
      // Samsung WebView may deliver a final MOVE after contact is already gone.
      // Its hover position must never become part of the written stroke.
      if (event.pressure === 0 && !(event.buttons & 1) && !(event.buttons & 32)) {
        finishStroke(event, true, false);
        return;
      }
      const next = sideTool?.(event);
      // Once erasing, keep that contact an eraser even if the barrel button
      // flickers or is released. Otherwise its final moves become random ink.
      if (next === 'erase' && ['pen', 'highlight'].includes(active.tool)) {
        finishStroke(event, false, false);
        beginStroke(event, next);
      }
    }
    if (active.shape) return;
    if (active.tool === 'hand') {
      view.x += event.clientX - active.screen[0];
      view.y += event.clientY - active.screen[1];
      active.screen = [event.clientX, event.clientY];
      scheduleFrame('view');
      return;
    }
    const rect = surface.getBoundingClientRect();
    const samples = event.getCoalescedEvents?.();
    for (const sample of samples?.length ? samples : [event]) {
      // A short barrel-button press can exist only in the hardware samples.
      if (event.pointerType === 'pen' && (sample.buttons & 34 || sample.button === 2 || sample.button === 5) &&
          ['pen', 'highlight'].includes(active.tool) && sideTool?.(sample) === 'erase') {
        finishStroke(event, false, false);
        beginStroke(sample, 'erase');
        active.pointer = event.pointerId;
      }
      if (active.tool === 'erase') erase(localPoint(sample, rect));
      else if (event.pointerType !== 'pen' || sample.pressure !== 0) appendPoint(sample, rect);
    }
    if (['lasso', 'move', 'resize'].includes(active.tool)) scheduleFrame('preview');
    else if (active.tool !== 'erase') {
      // Show the first movement immediately; batch later hardware samples at
      // display cadence without dropping pressure, timestamps, or the pen tip.
      if (!active.moved) strokePreview();
      else scheduleFrame('preview');
      active.moved = true;
      waitForShape(event);
    }
  });

  function end(event) {
    if (hold?.pointerId === event.pointerId) cancelHold();
    if (pointers.delete(event.pointerId)) {
      const p = [...pointers.values()];
      gesture = p.length ? { center: p.length > 1 ? center(...p) : p[0], distance: p.length > 1 ? distance(...p) : 0 } : null;
    }
    finishStroke(event, event.type === 'pointerup');
  }

  function finishStroke(event, save, includeTerminal = true) {
    if (!active || active.pointer !== event.pointerId) return;
    if (save && includeTerminal && active.tool === 'erase' && event.type === 'pointerup') {
      const rect = surface.getBoundingClientRect();
      for (const sample of event.getCoalescedEvents?.() ?? []) if (sample.pressure > 0) erase(localPoint(sample, rect));
      // UP belongs to the contact; hover recovery deliberately excludes it.
      erase(localPoint(event, rect));
    }
    if (save && includeTerminal && !['hand', 'erase'].includes(active.tool)) {
      const rect = surface.getBoundingClientRect();
      const freehand = active.pointerType === 'pen' && ['pen', 'highlight'].includes(active.tool);
      if (freehand && !active.shape) {
        for (const sample of event.getCoalescedEvents?.() ?? []) {
          if (sample.pressure > 0) appendPoint(sample, rect);
        }
      }
      const liftDistance = distance(localPoint(event, rect), active.points.at(-1)) * viewport().scale;
      if (!(freehand && event.pressure === 0 && liftDistance > 12)) appendPoint(event, rect, true);
    }
    const { id, points, tool, color, width, eraser, objectBounds, fixedColor, shape } = active;
    const transform = ['move', 'resize'].includes(tool) ? selectionTransform() : null;
    if (transform) resetSelectionPreview(objectBounds);
    clearTimeout(shapeTimer);
    active = null;
    preview.replaceChildren();
    previewDirty = false;
    eraser?.close();
    if (!save) { render(); return; }
    if (tool === 'text') { addText(points[0]); return; }
    if (tool === 'hand') return;
    if (tool === 'erase') {
      const edit = eraser.result(state.strokes ?? []);
      if (edit) update({ ...state, strokes: edit.strokes }, [], edit.change);
      return;
    }
    if (transform) {
      if (Math.abs(transform.scale - 1) > .001 || Math.abs(transform.x) + Math.abs(transform.y) > .1) applySelection(transform, objectBounds);
      else render();
      return;
    }
    if (tool === 'lasso') {
      if (points.length < 3) return;
      const bounds = points.reduce(([l, t, r, b], [x, y]) => [Math.min(l, x), Math.min(t, y), Math.max(r, x), Math.max(b, y)],
        [Infinity, Infinity, -Infinity, -Infinity]);
      selected = [...strokeLayer.near(bounds)].filter(entry => {
        const [l, t, r, b] = entry.geometryBounds;
        if (r < bounds[0] || l > bounds[2] || b < bounds[1] || t > bounds[3]) return false;
        return crossesLasso(entry.segments ??= segments(entry.stroke), points);
      }).sort((a, b) => a.order - b.order).map(entry => entry.stroke);
      const boxes = Array.from(typing.children);
      selectedTexts = (state.texts ?? []).filter((text, index) => {
        const width = boxes[index]?.offsetWidth ?? text.width ?? 250;
        const height = boxes[index]?.offsetHeight ?? 30;
        const right = text.x + width, bottom = text.y + height;
        const corners = [[text.x, text.y], [right, text.y], [text.x, bottom], [right, bottom], [text.x + width / 2, text.y + height / 2]];
        return corners.some(point => within(point, points)) ||
          points.some(([x, y]) => x >= text.x && x <= right && y >= text.y && y <= bottom);
      });
      selectedObjects = (options.objects?.() ?? []).filter(object => object.lasso !== false).filter(object => {
        const [x, y, w, h] = object.bounds();
        return [[x, y], [x + w, y], [x, y + h], [x + w, y + h], [x + w / 2, y + h / 2]].some(point => within(point, points)) ||
          points.some(([px, py]) => px >= x && px <= x + w && py >= y && py <= y + h);
      });
      selectedOutline = hasSelection() ? points : [];
      notifySelection?.(selected, text => {
        const p = selectedOutline[0] ?? [25, 25];
        clearSelection();
        update({ ...state, texts: [...(state.texts ?? []), { id: crypto.randomUUID(), x: p[0], y: p[1], text }] });
      }, () => {
        const ids = new Set(selected.map(stroke => stroke.id));
        clearSelection();
        update({ ...state, strokes: state.strokes.map(stroke => ids.has(stroke.id) ? straighten(stroke) : stroke) });
      });
      render();
      positionSelection();
      return;
    }
    const stroke = shape
      ? { id, points: shape.points, tool: shape.tool, color, width, ...(shape.geometry ? { geometry: shape.geometry } : {}) }
      : { id, points: ['line', 'rect', 'ellipse'].includes(tool) ? [points[0], points.at(-1)] : points, tool, color, width };
    if (fixedColor) stroke.fixedColor = true;
    update({ ...state, strokes: [...(state.strokes ?? []), stroke] }, [], { added: [stroke] });
  }
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) surface.addEventListener(type, end);
  surface.addEventListener('contextmenu', event => {
    event.preventDefault();
    if (event.pointerType !== 'touch' && event.button === 2) offerPaste(event.clientX, event.clientY);
  });
  if (board) host.addEventListener('wheel', event => {
    const zooming = event.ctrlKey || event.metaKey;
    if (!zooming && !surface.contains(event.target)) return;
    event.preventDefault();
    if (interactionLocked) return;
    if (zooming) zoom(event.clientX, event.clientY, view.zoom * Math.exp(-event.deltaY * 0.006));
    else {
      view.x -= event.deltaX;
      view.y -= event.deltaY;
      scheduleFrame('view');
    }
  }, { capture: true, passive: false, signal });
  const resize = new ResizeObserver(() => scheduleFrame('view'));
  resize.observe(host);
  host.closest('#content')?.addEventListener('scroll', positionSelection, { passive: true, signal });
  signal?.addEventListener('abort', () => {
    cancelHold(); clearTimeout(shapeTimer); showSelection?.(null);
    resize.disconnect();
    cancelAnimationFrame(frame);
    active?.eraser?.close();
    strokeLayer.clear();
    active = null;
  }, { once: true });
  renderView();
  render();
  return {
    host,
    view: () => ({ ...view }),
    refreshSelection: renderSelection,
    setInteractionLocked(locked) {
      if (locked && active) finishStroke({ pointerId: active.pointer }, false, false);
      if (locked) cancelHold();
      interactionLocked = locked;
      pointers.clear(); gesture = null;
      overlay.style.visibility = locked ? 'hidden' : '';
      if (locked) selectionTools.hidden = true; else renderSelection();
    },
    camera() {
      return { x: (width / 2 - view.x) / view.zoom, y: (height / 2 - view.y) / view.zoom,
        zoom: view.zoom, width: width / view.zoom, height: height / view.zoom };
    },
    jump(x, y, zoom = view.zoom) {
      if (!board) return;
      zoom = limit(zoom, .15, 6);
      view = { x: width / 2 - x * zoom, y: height / 2 - y * zoom, zoom };
      renderView();
    },
    deselect() { clearSelection(); render(); },
    paste(data) {
      const rect = host.getBoundingClientRect(), area = host.closest('#content').getBoundingClientRect();
      const x = Math.max(rect.left, area.left), y = Math.max(rect.top, area.top);
      pasteAt(data, ...coordinates(x + 26, y + 60));
    },
    addTextNear(clientX, clientY) {
      const point = coordinates(clientX, clientY);
      const nearby = (state.texts ?? []).filter(item => Math.abs(item.x - point[0]) < 5 && Math.abs(item.y - point[1]) < 160);
      if (nearby.length) point[1] = Math.max(...nearby.map(item => item.y)) + 35;
      addText(point);
    },
    focus(x, y, fitWidth = 0) {
      if (!board) return;
      const zoom = fitWidth ? limit(Math.min(1, (width - 44) / fitWidth), 0.15, 6) : view.zoom;
      view = { x: 22 - x * zoom, y: (fitWidth ? attachmentTopInset : 49) - y * zoom, zoom };
      renderView();
    },
    zoom(factor) {
      const rect = surface.getBoundingClientRect();
      zoom(rect.x + width / 2, rect.y + height / 2, view.zoom * factor);
    },
    fit() {
      const corners = [];
      for (const entry of strokeLayer.entries.values()) {
        const [l, t, r, b] = entry.bounds;
        if (Number.isFinite(l)) corners.push([l, t], [r, b]);
      }
      for (const item of state.texts ?? []) corners.push([item.x, item.y], [item.x + (item.width ?? 250), item.y + (item.pt ?? 12) * 2]);
      const boardFiles = options.worldLayers?.[0]?.querySelectorAll('.board-file') ?? [];
      const mindNodes = options.worldLayers?.[1]?.querySelectorAll('.mind-node') ?? [];
      for (const file of [...boardFiles, ...mindNodes]) {
        const x = file.offsetLeft, y = file.offsetTop;
        corners.push([x, y], [x + file.offsetWidth, y + file.offsetHeight]);
      }
      if (!corners.length) view = { x: 0, y: 0, zoom: 1 };
      else {
        const [left, top, right, bottom] = boundsOf(corners);
        const inset = boardFiles.length ? attachmentTopInset : 0;
        const availableHeight = Math.max(1, height - inset);
        const zoom = limit(Math.min(width / (right - left + 240), availableHeight / (bottom - top + 160)), 0.15, 2);
        view = { zoom, x: (width - (left + right) * zoom) / 2, y: (height + inset - (top + bottom) * zoom) / 2 };
      }
      renderView();
    },
  };
}
