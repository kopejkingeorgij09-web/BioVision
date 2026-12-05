import { attachmentBlob } from './cloud.js';
import { button, element } from './text.js';
import { choose, labelled } from './ui.js';
import { richField } from './text-format.js';
import { pdfDocument, rasterViewport } from './pdf-runtime.js';

const palette = {
  default: ['По теме', 'var(--raised)', 'var(--accent)', 'var(--ink)'],
  green: ['Зелёный', '#e4f2e9', '#367453', '#16392b'],
  blue: ['Синий', '#e9effb', '#4b69a0', '#1d3056'],
  gold: ['Янтарный', '#fbf0d9', '#9c6a22', '#4d3717'],
  rose: ['Розовый', '#f9e9ee', '#a0506c', '#512638'],
  violet: ['Сиреневый', '#efebfb', '#7756a0', '#3e275d'],
};
export function mindAppearance(node) {
  return { fill: colors(node)[1], stroke: colors(node)[2], weight: number(node.weight, 2, 1, 12) };
}
const shapes = { round: 'Скруглённый', rect: 'Прямоугольник', oval: 'Овал' };
const number = (value, fallback, min, max) => Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
const svg = tag => document.createElementNS('http://www.w3.org/2000/svg', tag);

function dimensions(node) {
  return [number(node.width, 294, 180, 1600), number(node.height, 166, 112, 1600)];
}

function colors(node) { return palette[node.color] ?? palette.default; }

export function mountMindMap({ content, controls, paper, surface, getData, mutate, library, signal,
  selected, selection, paste, offer, openFile, fileChooser, askLink, render, onLayout }) {
  const edges = svg('svg');
  edges.classList.add('mind-edges');
  edges.setAttribute('aria-hidden', 'true');
  content.prepend(edges);
  const elements = new Map(), placements = new Map();
  const nodes = () => getData().mindNodes ?? [];
  const commit = (list, history = true) => mutate({ ...getData(), mindNodes: list }, history);
  const selectNode = id => {
    selected = id;
    selection(id);
    for (const [key, card] of elements) card.classList.toggle('mind-selected', key === id);
  };

  function move(id, fields, history = true) {
    commit(nodes().map(node => node.id === id ? { ...node, ...fields } : node), history);
  }

  function bounds(node) {
    const draft = placements.get(node.id);
    return draft ?? [number(node.x, 0, -100000, 100000), number(node.y, 0, -100000, 100000), ...dimensions(node)];
  }

  function place(card, node) {
    const [x, y, width, height] = bounds(node);
    const [, fill, stroke, ink] = colors(node);
    Object.assign(card.style, { left: x + 'px', top: y + 'px', width: width + 'px', height: height + 'px' });
    card.style.setProperty('--mind-fill', fill);
    card.style.setProperty('--mind-stroke', stroke);
    card.style.setProperty('--mind-ink', ink);
    card.style.setProperty('--mind-weight', number(node.weight, 2, 1, 12) + 'px');
    card.dataset.shape = Object.hasOwn(shapes, node.shape) ? node.shape : 'round';
    card.dataset.worldBox = [x, y, width, height].join(',');
  }

  function redrawEdges() {
    const list = nodes(), byId = new Map(list.map(node => [node.id, node]));
    const lines = [];
    for (const child of list) {
      const parent = byId.get(child.parentId);
      if (!parent || parent === child) continue;
      const [px, py, pw, ph] = bounds(parent), [cx, cy, cw, ch] = bounds(child);
      const dx = (cx + cw / 2) - (px + pw / 2), dy = (cy + ch / 2) - (py + ph / 2);
      const path = svg('path');
      if (Math.abs(dx) >= Math.abs(dy)) {
        const a = px + (dx >= 0 ? pw : 0), b = cx + (dx >= 0 ? 0 : cw), m = (a + b) / 2;
        path.setAttribute('d', `M ${a} ${py + ph / 2} C ${m} ${py + ph / 2}, ${m} ${cy + ch / 2}, ${b} ${cy + ch / 2}`);
      } else {
        const a = py + (dy >= 0 ? ph : 0), b = cy + (dy >= 0 ? 0 : ch), m = (a + b) / 2;
        path.setAttribute('d', `M ${px + pw / 2} ${a} C ${px + pw / 2} ${m}, ${cx + cw / 2} ${m}, ${cx + cw / 2} ${b}`);
      }
      path.setAttribute('stroke', colors(child)[2]);
      path.setAttribute('stroke-width', number(child.weight, 2, 1, 12));
      lines.push(path);
    }
    edges.replaceChildren(...lines);
    onLayout?.();
  }

  function add(parent) {
    const { x, y, zoom } = surface.view();
    const [px, py, pw, ph] = parent ? bounds(parent) : [(paper.clientWidth / 2 - x) / zoom - 147, (paper.clientHeight / 2 - y) / zoom - 83, 0, 0];
    const siblings = parent ? nodes().filter(node => node.parentId === parent.id).length : 0;
    const node = { id: crypto.randomUUID(), parentId: parent?.id ?? null,
      x: parent ? px + pw + 68 : px, y: parent ? py + siblings * (ph + 24) : py,
      width: 294, height: 166, color: parent?.color ?? 'default', shape: 'round', weight: 2, text: '' };
    commit([...nodes(), node]);
    drawNode(node);
    redrawEdges();
    selectNode(node.id);
    const field = elements.get(node.id).querySelector('.formatted-field');
    field.focus({ preventScroll: true });
    const room = paper.getBoundingClientRect(), box = field.getBoundingClientRect();
    if (box.left < room.left || box.right > room.right || box.top < room.top || box.bottom > room.bottom) surface.focus(node.x, node.y);
  }

  function options(node) {
    choose('Оформление блока', (dialog, close) => {
      const form = element('form');
      const menu = (choices, value) => {
        const control = element('select');
        for (const [id, label] of Object.entries(choices)) control.add(new Option(label, id));
        if (Object.hasOwn(choices, value)) control.value = value;
        return control;
      };
      const numeric = (value, min, max) => {
        const control = element('input');
        Object.assign(control, { type: 'number', value, min, max, required: true });
        return control;
      };
      const shape = menu(shapes, node.shape), color = menu(Object.fromEntries(Object.entries(palette).map(([id, c]) => [id, c[0]])), node.color);
      const [w, h] = dimensions(node);
      const width = numeric(w, 180, 1600), height = numeric(h, 112, 1600), weight = numeric(node.weight ?? 2, 1, 12);
      const apply = element('button', 'Применить', 'primary'); apply.type = 'submit';
      form.append(labelled('Форма', shape), labelled('Цвет', color), labelled('Толщина линии', weight),
        labelled('Ширина', width), labelled('Высота', height),
        button('Удалить блок', () => {
          const data = getData();
          mutate({ ...data, mindNodes: nodes().filter(row => row.id !== node.id).map(row =>
            row.parentId === node.id ? { ...row, parentId: node.parentId ?? null } : row),
          attachments: (data.attachments ?? []).map(file => {
            if (file.mindNodeId !== node.id) return file;
            const { mindNodeId, ...standalone } = file;
            return standalone;
          }) });
          selectNode(node.parentId ?? null);
          close(); render();
        }), apply);
      dialog.append(form);
      form.onsubmit = event => {
        event.preventDefault();
        const fields = { shape: shape.value, color: color.value, width: width.valueAsNumber, height: height.valueAsNumber, weight: weight.valueAsNumber };
        move(node.id, fields);
        place(elements.get(node.id), { ...node, ...fields });
        redrawEdges();
        close();
      };
    });
  }

  function drag(handle, card, nodeId, resizing) {
    let dragState;
    handle.addEventListener('pointerdown', event => {
      if (event.button !== 0 || dragState) return;
      const node = nodes().find(entry => entry.id === nodeId);
      if (!node) return;
      selectNode(nodeId);
      dragState = { node, pointer: event.pointerId, x: event.clientX, y: event.clientY, zoom: surface.view().zoom, start: bounds(node) };
      handle.setPointerCapture(event.pointerId);
      surface.setInteractionLocked(true);
      event.preventDefault();
    });
    handle.addEventListener('pointermove', event => {
      if (dragState?.pointer !== event.pointerId) return;
      const { node, start, x, y, zoom } = dragState;
      const dx = (event.clientX - x) / zoom, dy = (event.clientY - y) / zoom;
      const [left, top, width, height] = start;
      placements.set(nodeId, resizing ? [left, top, number(Math.round(width + dx), width, 180, 1600), number(Math.round(height + dy), height, 112, 1600)]
        : [left + dx, top + dy, width, height]);
      place(card, node); redrawEdges();
    });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) handle.addEventListener(type, event => {
      if (dragState?.pointer !== event.pointerId) return;
      const { node } = dragState, next = placements.get(nodeId);
      dragState = null;
      placements.delete(nodeId);
      if (type === 'pointerup' && next) {
        const [x, y, width, height] = next;
        move(nodeId, { x, y, width, height });
      }
      place(card, nodes().find(entry => entry.id === nodeId) ?? node);
      redrawEdges();
      surface.setInteractionLocked(false);
    });
  }

  function drawNode(node) {
    const card = element('section', undefined, 'mind-node');
    card.dataset.mindNode = node.id;
    card.tabIndex = 0;
    card.setAttribute('aria-label', 'Блок карты');
    place(card, node);
    const tools = element('div', undefined, 'mind-node-tools');
    const moveHandle = button('⠿', () => selectNode(node.id)); moveHandle.setAttribute('aria-label', 'Переместить блок');
    const branch = button('+ Ветка', () => add(nodes().find(n => n.id === node.id)));
    const settings = button('⋯', () => options(nodes().find(n => n.id === node.id) ?? node));
    settings.setAttribute('aria-label', 'Оформление блока');
    const attach = button('↥', () => fileChooser(node.id)); attach.setAttribute('aria-label', 'Прикрепить файл к блоку');
    tools.append(moveHandle, branch, attach, settings);
    const field = element('div');
    field.dataset.placeholder = 'Текст блока';
    field.dataset.mindEditor = node.id;
    field.setAttribute('aria-label', 'Текст блока');
    let editedAt = 0;
    richField(field, node, (props, format) => {
      const now = Date.now();
      move(node.id, props, format || now - editedAt >= 800);
      editedAt = now;
    }, askLink);
    const media = element('div', undefined, 'mind-media');
    for (const file of getData().attachments ?? []) {
      if (file.mindNodeId === node.id) addPreview(media, file, library, signal, () => openFile(file.id));
    }
    const resize = button('↘', () => selectNode(node.id)); resize.classList.add('mind-resize');
    resize.setAttribute('aria-label', 'Изменить размер блока');
    card.append(tools, field, media, resize);
    card.addEventListener('pointerdown', () => selectNode(node.id));
    card.addEventListener('focusin', () => selectNode(node.id));
    card.addEventListener('contextmenu', event => {
      event.preventDefault(); event.stopPropagation();
      selectNode(node.id);
      offer(event.clientX, event.clientY, () => paste(node.id), () => add(nodes().find(n => n.id === node.id)));
    });
    controls.append(card);
    elements.set(node.id, card);
    drag(moveHandle, card, node.id, false);
    drag(resize, card, node.id, true);
  }

  for (const node of nodes()) drawNode(node);
  redrawEdges();
  selectNode(elements.has(selected) ? selected : null);
  paper.addEventListener('pointerdown', event => { if (!event.target.closest('.mind-node')) selectNode(null); }, { signal });
  return { add: () => add() };
}

function addPreview(host, file, library, signal, open) {
  const box = element('div', undefined, 'mind-attachment');
  box.dataset.attachment = file.id;
  const label = button(file.name, open);
  label.title = 'Открыть вложение ' + file.name;
  box.append(label);
  host.append(box);
  const kind = file.mime.startsWith('image/') ? 'img' : file.mime.startsWith('video/') ? 'video' :
    file.mime === 'application/pdf' ? 'canvas' : null;
  if (!kind) return;
  const preview = element(kind);
  preview.setAttribute('aria-label', file.name);
  box.prepend(preview);
  const observe = new IntersectionObserver(([entry]) => {
    if (!entry.isIntersecting || signal.aborted) return;
    observe.disconnect();
    void show().catch(() => { if (!signal.aborted) preview.remove(); });
  });
  observe.observe(box);
  signal.addEventListener('abort', () => observe.disconnect(), { once: true });
  async function show() {
    const blob = await attachmentBlob(library, file.id, file, { signal });
    if (signal.aborted) return;
    if (kind === 'canvas') {
      const task = await pdfDocument(blob);
      if (signal.aborted) { await task.destroy(); return; }
      const stop = () => { void task.destroy().catch(() => {}); };
      signal.addEventListener('abort', stop, { once: true });
      try {
        const pdf = await task.promise;
        const page = await pdf.getPage(1), viewport = rasterViewport(page, 520);
        preview.width = Math.ceil(viewport.width);
        preview.height = Math.ceil(viewport.height);
        await page.render({ canvas: preview, canvasContext: preview.getContext('2d'), viewport }).promise;
      } finally {
        signal.removeEventListener('abort', stop);
        if (!signal.aborted) await task.destroy();
      }
      return;
    }
    const url = URL.createObjectURL(blob);
    if (kind === 'img') preview.alt = file.name;
    else { preview.preload = 'metadata'; preview.controls = true; preview.playsInline = true; }
    preview.src = url;
    signal.addEventListener('abort', () => {
      if (kind === 'video') { preview.pause(); preview.removeAttribute('src'); preview.load(); }
      URL.revokeObjectURL(url);
    }, { once: true });
  }
}
