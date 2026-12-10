(() => {
  'use strict';

  const B = window.B;
  const svgNS = 'http://www.w3.org/2000/svg';
  const minWidth = 144, minHeight = 100, maxSize = 2000;
  const size = {w: 240, h: 136};
  const stickySize = {w: 176, h: 136};
  const clamp = (n, low, high) => Math.min(high, Math.max(low, n));
  const newId = () => window.crypto?.randomUUID?.() || B.uid();
  let clipboard;

  function nodeBox(node) {
    return {x:node.x, y:node.y, w:clamp(Number(node.w) || size.w, minWidth, maxSize),
      h:clamp(Number(node.h) || size.h, minHeight, maxSize)};
  }
  function between(a, b) {
    return {x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y)};
  }
  function bounds(boxes) {
    if (!boxes.length) return null;
    const left = Math.min(...boxes.map(item => item.x));
    const top = Math.min(...boxes.map(item => item.y));
    const right = Math.max(...boxes.map(item => item.x + item.w));
    const bottom = Math.max(...boxes.map(item => item.y + item.h));
    return {x:left, y:top, w:right - left, h:bottom - top};
  }
  const center = box => ({x:box.x + box.w / 2, y:box.y + box.h / 2});
  const midpoint = (a, b) => ({x:(a.x + b.x) / 2, y:(a.y + b.y) / 2});
  const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const overlaps = (a, b) => a.x <= b.x + b.w && a.x + a.w >= b.x && a.y <= b.y + b.h && a.y + a.h >= b.y;
  const contains = (box, point) => overlaps(box, {x:point.x, y:point.y, w:0, h:0});

  function arrowPoints(a, b) {
    const left = center(a), right = center(b);
    if (overlaps(a, b)) {
      const outer = Math.min(a.y, b.y) - 30;
      return [{x:left.x - a.w / 4, y:a.y}, {x:left.x - a.w / 4, y:outer},
        {x:right.x + b.w / 4, y:outer}, {x:right.x + b.w / 4, y:b.y}];
    }
    const dx = right.x - left.x, dy = right.y - left.y;
    const at = (box, origin, sign) => {
      const s = sign / Math.max(Math.abs(dx) / (box.w / 2), Math.abs(dy) / (box.h / 2));
      return {x:origin.x + dx * s, y:origin.y + dy * s};
    };
    return [at(a, left, 1), at(b, right, -1)];
  }
  function nearLine(a, b, point, tolerance) {
    const dx = b.x - a.x, dy = b.y - a.y;
    const length = dx * dx + dy * dy;
    const part = length ? clamp(((point.x - a.x) * dx + (point.y - a.y) * dy) / length, 0, 1) : 0;
    return distance(point, {x:a.x + dx * part, y:a.y + dy * part}) <= tolerance;
  }
  function crossesBox(a, b, box) {
    if (!overlaps(between(a, b), box)) return false;
    if (contains(box, a) || contains(box, b)) return true;
    const dx = b.x - a.x, dy = b.y - a.y;
    return (dx !== 0 && [box.x, box.x + box.w].some(x => {
      const part = (x - a.x) / dx, y = a.y + dy * part;
      return part >= 0 && part <= 1 && y >= box.y && y <= box.y + box.h;
    })) || (dy !== 0 && [box.y, box.y + box.h].some(y => {
      const part = (y - a.y) / dy, x = a.x + dx * part;
      return part >= 0 && part <= 1 && x >= box.x && x <= box.x + box.w;
    }));
  }
  const lineMatches = (points, match) => points.some((point, index) => index > 0 && match(points[index - 1], point));

  function mount(root, options) {
    const {editable, onChange, onEdit, renderContent} = options;
    const doc = root.ownerDocument;
    const abort = new AbortController();
    const on = (el, type, fn, config = {}) => el.addEventListener(type, fn, {...config, signal:abort.signal});
    const make = (name, className) => {
      const el = doc.createElement(name);
      if (className) el.className = className;
      return el;
    };
    const svg = (name, attrs = {}) => {
      const el = doc.createElementNS(svgNS, name);
      for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, value);
      return el;
    };
    const buttons = new Map(), cards = new Map(), paths = new Map();
    const pointers = new Map();
    let nodes, edges, selection = {nodes:new Set(), edges:new Set()};
    let mode = 'select', arrowStart, rewire, touchEditing = !!options.defaultTouchEdit, picked = [], transform, penPointer, lastPointerType;
    let draft = new Map(), gestureMoved = false, lasso, safariScale, frame, startFrame;
    let lastTap, stickyEdit, spacePan = false;
    const camera = {x:0, y:0, zoom:1};

    root.classList.add('note-map');
    root.innerHTML = `<div class="note-map-bar">
      <div class="note-map-tools" role="group" aria-label="Инструменты холста"${editable ? '' : ' hidden'}>
        <button type="button" class="btn primary sm" data-map-action="add">Новый блок</button>
        <button type="button" class="btn sm" data-map-action="arrow" aria-pressed="false">Стрелка</button>
        <button type="button" class="btn sm" data-map-action="lasso" aria-pressed="false">Лассо</button>
        <button type="button" class="btn sm" data-map-action="touch" aria-pressed="false">Правка пальцем</button>
      </div>
      <div class="note-map-nav" role="group" aria-label="Вид холста">
        <button type="button" class="btn sm" data-map-action="zoomOut" aria-label="Уменьшить масштаб">−</button>
        <output class="note-map-zoom" aria-label="Масштаб">100%</output>
        <button type="button" class="btn sm" data-map-action="zoomIn" aria-label="Увеличить масштаб">+</button>
        <button type="button" class="btn sm" data-map-action="fit">Уместить всё</button>
      </div>
    </div>
    <div class="note-map-actions" role="group" aria-label="Действия с выделением"${editable ? '' : ' hidden'}>
      <button type="button" class="btn ghost sm" data-map-action="copy">Копировать</button>
      <button type="button" class="btn ghost sm" data-map-action="paste">Вставить</button>
      <button type="button" class="btn ghost sm" data-map-action="duplicate">Дублировать</button>
      <button type="button" class="btn ghost danger sm" data-map-action="remove">Удалить выбранное</button>
    </div>
    <div class="note-map-viewport" tabindex="0" role="region" aria-label="Холст заметки">
      <div class="note-map-world"></div>
      <p class="note-map-status" role="status" hidden></p>
      <div class="note-map-marquee" hidden></div>
      <div class="note-map-picker" role="group" aria-label="Объекты в этой точке" hidden></div>
      <p class="note-map-empty" hidden>${editable ? 'Дважды нажмите на холст, чтобы добавить стикер.' : 'На холсте пока нет блоков.'}</p>
    </div>`;
    for (const button of root.querySelectorAll('[data-map-action]')) buttons.set(button.dataset.mapAction, button);
    const viewport = root.querySelector('.note-map-viewport');
    const world = root.querySelector('.note-map-world');
    const zoomLabel = root.querySelector('.note-map-zoom');
    const marquee = root.querySelector('.note-map-marquee');
    const picker = root.querySelector('.note-map-picker');
    const empty = root.querySelector('.note-map-empty');
    const status = root.querySelector('.note-map-status');
    const selectionBox = make('div', 'note-map-selection');
    const resizeHandle = make('button', 'note-map-resize');
    resizeHandle.type = 'button';
    resizeHandle.textContent = '↘';
    resizeHandle.setAttribute('aria-label', 'Изменить размер выделения');
    resizeHandle.title = 'Перетащите угол или используйте стрелки на клавиатуре';
    selectionBox.hidden = true;
    selectionBox.append(resizeHandle);
    world.append(selectionBox);
    const edgeHandles = ['from', 'to'].map(end => {
      const handle = make('button', 'note-map-edge-handle');
      const label = end === 'from' ? 'Изменить начало стрелки' : 'Изменить конец стрелки';
      handle.type = 'button';
      handle.dataset.mapEndpoint = end;
      handle.textContent = end === 'from' ? '●' : '▶';
      handle.setAttribute('aria-label', label);
      handle.title = label;
      handle.hidden = true;
      world.append(handle);
      return handle;
    });

    const markerId = 'note-arrow-' + newId();
    const arrowLayer = svg('svg', editable
      ? {class:'note-map-arrows', role:'group', 'aria-label':'Стрелки холста'}
      : {class:'note-map-arrows', 'aria-hidden':'true'});
    const defs = svg('defs');
    const marker = svg('marker', {id:markerId, viewBox:'0 0 10 10', refX:'9', refY:'5', markerWidth:'6', markerHeight:'6', orient:'auto-start-reverse'});
    marker.append(svg('path', {d:'M 0 0 L 10 5 L 0 10 z', class:'note-map-arrowhead'}));
    defs.append(marker);
    const edgeGroup = svg('g');
    arrowLayer.append(defs, edgeGroup);
    viewport.prepend(arrowLayer);

    const viewportCenter = () => ({x:viewport.clientWidth / 2, y:viewport.clientHeight / 2});
    const toWorld = p => ({x:(p.x - camera.x) / camera.zoom, y:(p.y - camera.y) / camera.zoom});
    function local(event) {
      const box = viewport.getBoundingClientRect();
      return {x:event.clientX - box.left, y:event.clientY - box.top};
    }
    const lookupBox = id => draft.get(id) || nodeBox(nodes.get(id));
    const selectedBoxes = () => [...selection.nodes].filter(id => nodes.has(id)).map(lookupBox);
    const spotOf = edge => arrowPoints(lookupBox(edge.from), lookupBox(edge.to));

    function setCamera() {
      const {x, y, zoom} = camera;
      const grid = Math.max(12, 24 * zoom);
      world.style.transform = `translate(${x}px, ${y}px) scale(${zoom})`;
      edgeGroup.setAttribute('transform', `translate(${x} ${y}) scale(${zoom})`);
      viewport.style.setProperty('--map-grid-origin', `${x}px ${y}px`);
      viewport.style.setProperty('--map-grid-step', `${grid}px`);
      const label = `${Math.round(zoom * 100)}%`;
      if (zoomLabel.textContent !== label) zoomLabel.textContent = label;
    }
    function zoomAt(point, factor) {
      const origin = toWorld(point);
      camera.zoom = clamp(camera.zoom * factor, 0.12, 4);
      camera.x = point.x - origin.x * camera.zoom;
      camera.y = point.y - origin.y * camera.zoom;
    }
    function fit() {
      const dimensions = [...nodes.values()].map(nodeBox);
      for (const edge of edges.values()) {
        for (const point of spotOf(edge)) dimensions.push({x:point.x, y:point.y, w:0, h:0});
      }
      const box = bounds(dimensions);
      const view = viewportCenter();
      camera.zoom = box ? clamp(Math.min((view.x * 2 - 60) / Math.max(1, box.w),
        (view.y * 2 - 60) / Math.max(1, box.h)), 0.12, 1.15) : 1;
      const origin = box ? center(box) : {x:0, y:0};
      camera.x = view.x - origin.x * camera.zoom;
      camera.y = view.y - origin.y * camera.zoom;
      setCamera();
    }
    function showInView(box) {
      const view = viewportCenter(), point = center(box), scale = camera.zoom;
      const x = point.x * scale + camera.x, y = point.y * scale + camera.y;
      if (x - box.w * scale / 2 < 12 || x + box.w * scale / 2 > view.x * 2 - 12 ||
          y - box.h * scale / 2 < 12 || y + box.h * scale / 2 > view.y * 2 - 12) {
        camera.x = view.x - point.x * scale;
        camera.y = view.y - point.y * scale;
        setCamera();
      }
    }

    function control(action, text, label, title = label) {
      const button = make('button', 'note-map-card-control');
      button.type = 'button';
      button.textContent = text;
      button.dataset.cardAction = action;
      button.setAttribute('aria-label', label);
      button.title = title;
      return button;
    }
    function createCard(node) {
      const card = make('article', 'note-map-card');
      card.dataset.mapNode = node.id;
      if (node.kind === 'sticky') card.dataset.mapKind = 'sticky';
      const body = make('div', 'note-map-card-content');
      if (!editable) body.tabIndex = 0;
      if (editable) {
        const tools = make('div', 'note-map-card-tools');
        tools.append(control('move', '⠿', 'Переместить блок', 'Перетащите блок или используйте стрелки на клавиатуре'),
          control('edit', '✎', 'Изменить текст блока'), control('branch', '+ Ветка', 'Добавить ветку'));
        card.append(tools);
      }
      card.append(body);
      world.append(card);
      const record = {card, body};
      cards.set(node.id, record);
      return record;
    }
    function setBox(el, box) {
      el.style.left = `${box.x}px`;
      el.style.top = `${box.y}px`;
      el.style.width = `${box.w}px`;
      el.style.height = `${box.h}px`;
    }
    function layout() {
      frame = 0;
      for (const [id, {card}] of cards) setBox(card, lookupBox(id));
      for (const [id, path] of paths) {
        let points = spotOf(edges.get(id));
        if (id === rewire?.id && rewire.point) {
          points = rewire.end === 'from' ? [rewire.point, points.at(-1)] : [points[0], rewire.point];
        }
        path.setAttribute('d', points.map((point, i) => `${i ? 'L' : 'M'} ${point.x} ${point.y}`).join(' '));
      }
      const selected = bounds(selectedBoxes());
      selectionBox.hidden = !editable || !selected;
      if (selected) setBox(selectionBox, selected);
      const edge = selection.edges.size === 1 && !selected && edges.get(selection.edges.values().next().value);
      const endpoints = edge && spotOf(edge);
      edgeHandles.forEach((handle, index) => {
        handle.hidden = !editable || !endpoints;
        if (endpoints) {
          const point = endpoints[index ? endpoints.length - 1 : 0];
          handle.style.left = `${point.x}px`;
          handle.style.top = `${point.y}px`;
        }
      });
    }
    function scheduleLayout() {
      if (!frame) frame = requestAnimationFrame(layout);
    }
    function render() {
      for (const [id, entry] of cards) {
        if (!nodes.has(id)) { entry.card.remove(); cards.delete(id); }
      }
      const sorted = [...nodes.values()].sort((a, b) => (a.z || 0) - (b.z || 0) || a.id.localeCompare(b.id));
      sorted.forEach((node, index) => {
        const entry = cards.get(node.id) || createCard(node);
        entry.card.style.zIndex = String(index + 1);
        if (stickyEdit?.id === node.id || (entry.text === node.text && entry.html === node.html)) return;
        entry.text = node.text;
        entry.html = node.html;
        entry.body.replaceChildren();
        if (node.text) {
          if (renderContent) renderContent(entry.body, node);
          else entry.body.textContent = node.text;
        } else {
          const placeholder = make('span', 'note-map-untitled');
          placeholder.textContent = 'Пустой блок';
          entry.body.append(placeholder);
        }
      });
      for (const [id, path] of paths) {
        if (!edges.has(id)) { path.remove(); paths.delete(id); }
      }
      for (const [id, edge] of edges) {
        let path = paths.get(id);
        if (!path) {
          path = svg('path', {class:'note-map-arrow', 'marker-end':`url(#${markerId})`});
          paths.set(id, path);
          edgeGroup.append(path);
        }
        if (editable) {
          path.dataset.mapEdge = id;
          path.setAttribute('role', 'button');
          path.setAttribute('tabindex', '0');
          path.setAttribute('aria-label', edgeLabel(edge));
        }
      }
      empty.hidden = !!nodes.size;
      updateSelection();
      if (frame) cancelAnimationFrame(frame);
      layout();
    }
    function refresh(next) {
      nodes = new Map((next.nodes || []).filter(node => Number.isFinite(node.x) && Number.isFinite(node.y)).map(node => [node.id, node]));
      edges = new Map((next.edges || []).filter(edge => edge.from !== edge.to && nodes.has(edge.from) && nodes.has(edge.to)).map(edge => [edge.id, edge]));
      for (const source of ['nodes', 'edges']) {
        const items = source === 'nodes' ? nodes : edges;
        selection[source] = new Set([...selection[source]].filter(id => items.has(id)));
      }
      if (stickyEdit && !nodes.has(stickyEdit.id)) finishSticky(false);
      if (!nodes.has(arrowStart)) arrowStart = undefined;
      if (rewire && !edges.has(rewire.id)) setMode('select');
      if (transform && [...transform.boxes.keys()].some(id => !nodes.has(id))) cancelTransform();
      if (picked.some(item => !(item.kind === 'nodes' ? nodes : edges).has(item.id))) hidePicker();
      render();
    }
    function commit(change) {
      if (onChange?.(change) === false) { render(); return false; }
      const nextNodes = new Map(nodes), nextEdges = new Map(edges);
      for (const id of change.removeNodes || []) nextNodes.delete(id);
      for (const id of change.removeEdges || []) nextEdges.delete(id);
      for (const node of change.nodes || []) nextNodes.set(node.id, node);
      for (const edge of change.edges || []) nextEdges.set(edge.id, edge);
      refresh({nodes:[...nextNodes.values()], edges:[...nextEdges.values()]});
      return true;
    }

    function updateSelection() {
      for (const [id, {card}] of cards) {
        card.classList.toggle('is-selected', selection.nodes.has(id));
        card.classList.toggle('is-arrow-start', arrowStart === id);
      }
      for (const [id, path] of paths) {
        const selected = selection.edges.has(id);
        path.classList.toggle('is-selected', selected);
        if (editable) path.setAttribute('aria-pressed', String(selected));
      }
      const selected = selection.nodes.size + selection.edges.size;
      for (const name of ['copy', 'duplicate', 'remove']) buttons.get(name).disabled = !selected;
      buttons.get('paste').disabled = !clipboard;
      buttons.get('touch').setAttribute('aria-pressed', String(touchEditing));
      buttons.get('arrow').setAttribute('aria-pressed', String(mode === 'arrow'));
      buttons.get('lasso').setAttribute('aria-pressed', String(mode === 'lasso'));
      viewport.dataset.mode = mode;
      const message = mode === 'arrow' ? (arrowStart ? 'Выберите блок, в который ведёт стрелка.' : 'Выберите блок, от которого идёт стрелка.')
        : mode === 'rewire' ? 'Перетащите конец стрелки на блок или выберите блок.'
        : mode === 'lasso' ? 'Проведите рамкой по блокам и стрелкам.'
        : selected ? `Выбрано ${selected}` : '';
      if (status.textContent !== message) status.textContent = message;
      status.hidden = !message;
    }
    function select(items, add = false) {
      if (!add) selection = {nodes:new Set(), edges:new Set()};
      for (const {kind, id} of items) selection[kind].add(id);
      updateSelection();
      scheduleLayout();
    }
    function setMode(next) {
      mode = next;
      arrowStart = undefined;
      if (next !== 'rewire') rewire = undefined;
      hidePicker();
      updateSelection();
      scheduleLayout();
    }
    function startRewire(end, pointer) {
      if (selection.edges.size !== 1) return;
      rewire = {id:selection.edges.values().next().value, end, pointer};
      setMode('rewire');
    }
    function label(node) {
      return (node?.text || '').trim().replace(/\s+/gu, ' ').slice(0, 50) || 'Пустой блок';
    }
    const edgeLabel = edge => `Стрелка · ${label(nodes.get(edge.from))} → ${label(nodes.get(edge.to))}`;
    function hitObjects(worldPoint) {
      const matches = [...nodes.values()].filter(node => contains(lookupBox(node.id), worldPoint))
        .sort((a, b) => (b.z || 0) - (a.z || 0) || b.id.localeCompare(a.id))
        .map(node => ({kind:'nodes', id:node.id, label:label(node)}));
      if (mode === 'arrow' || mode === 'rewire') return matches;
      for (const edge of [...edges.values()].reverse()) {
        if (lineMatches(spotOf(edge), (a, b) => nearLine(a, b, worldPoint, 10 / camera.zoom))) {
          matches.push({kind:'edges', id:edge.id, label:edgeLabel(edge)});
        }
      }
      return matches;
    }
    function hidePicker() {
      picked = [];
      picker.hidden = true;
    }
    function showPicker(items, point, add) {
      picked = items;
      picker.replaceChildren();
      const title = make('strong', 'note-map-picker-title');
      title.textContent = 'Объекты сверху вниз';
      picker.append(title);
      items.forEach(item => {
        const button = make('button', 'btn ghost sm');
        button.type = 'button';
        button.textContent = item.label;
        button.title = item.label;
        on(button, 'click', () => { hidePicker(); choose(item, add); viewport.focus({preventScroll:true}); });
        picker.append(button);
      });
      picker.hidden = false;
      picker.style.left = `${clamp(point.x, 6, Math.max(6, viewport.clientWidth - picker.offsetWidth - 6))}px`;
      picker.style.top = `${clamp(point.y, 6, Math.max(6, viewport.clientHeight - picker.offsetHeight - 6))}px`;
      picker.querySelector('button')?.focus({preventScroll:true});
    }
    function choose(item, add) {
      if (!item) {
        if (mode === 'rewire') setMode('select');
        else if (!add) select([]);
        return;
      }
      if (mode === 'rewire') {
        const edge = edges.get(rewire.id), changed = {...edge, [rewire.end]:item.id};
        if (changed.from === changed.to) return;
        if ([...edges.values()].some(other => other.id !== edge.id && other.from === changed.from && other.to === changed.to)) return;
        if (edge[rewire.end] === item.id || commit({edges:[changed]})) setMode('select');
        return;
      }
      if (mode !== 'arrow') { select([item], add); return; }
      if (!arrowStart) { arrowStart = item.id; updateSelection(); return; }
      if (arrowStart === item.id) { arrowStart = undefined; updateSelection(); return; }
      const existing = [...edges.values()].find(edge => edge.from === arrowStart && edge.to === item.id);
      const edge = existing || {id:newId(), from:arrowStart, to:item.id};
      if (existing || commit({edges:[edge]})) {
        setMode('select');
        select([{kind:'edges', id:edge.id}]);
      }
    }
    function tap(point, event) {
      if (!canEdit(event)) return;
      hidePicker();
      const hits = hitObjects(toWorld(point));
      if (hits.length > 1) showPicker(hits, point, event.shiftKey);
      else choose(hits[0], event.shiftKey);
    }

    const nextZ = () => [...nodes.values()].reduce((z, node) => Math.max(z, node.z || 0), 0) + 1;
    function finishSticky(save) {
      if (!stickyEdit) return;
      const {id, field, before} = stickyEdit;
      stickyEdit = undefined;
      const current = nodes.get(id), entry = cards.get(id);
      if (entry) entry.text = undefined;
      if (save && current && field.value !== before) {
        const text = current.text === before || current.text === field.value ? field.value
          : [current.text, field.value].filter(Boolean).join('\n\n');
        const {html, ...node} = current;
        commit({nodes:[{...node,text}]});
      } else if (current) render();
    }

    function editSticky(id) {
      if (stickyEdit?.id === id) { stickyEdit.field.focus(); return; }
      finishSticky(true);
      const entry = cards.get(id), node = nodes.get(id);
      if (!entry || node?.kind !== 'sticky') return;
      select([{kind:'nodes',id}]);
      const field = make('textarea','note-map-sticky-input');
      field.setAttribute('aria-label','Текст стикера');
      field.value = node.text;
      stickyEdit = {id,field,before:node.text};
      entry.body.replaceChildren(field);
      on(field,'blur',()=>{ if (stickyEdit?.field === field) finishSticky(true); });
      on(field,'keydown',event=>{
        if (event.isComposing || (event.key !== 'Escape' && (event.key !== 'Enter' || event.shiftKey))) return;
        event.preventDefault();
        event.stopPropagation();
        finishSticky(event.key !== 'Escape');
        viewport.focus({preventScroll:true});
      });
      field.focus({preventScroll:true});
      field.setSelectionRange(field.value.length,field.value.length);
    }

    function addSticky(point) {
      const position = toWorld(point);
      const node = {id:newId(),kind:'sticky',text:'',x:position.x - stickySize.w / 2,
        y:position.y - stickySize.h / 2,...stickySize,z:nextZ()};
      if (commit({nodes:[node]})) editSticky(node.id);
    }

    function tapOrEdit(point, event) {
      if (!canEdit(event)) return;
      const now = event.timeStamp;
      const double = mode === 'select' && lastTap?.type === event.pointerType &&
        now - lastTap.at < 370 && distance(lastTap.point,point) < 22;
      lastTap = double ? undefined : {point,type:event.pointerType,at:now};
      if (double) {
        const hits = hitObjects(toWorld(point));
        if (!hits.length) { addSticky(point); return; }
        if (hits.length === 1 && hits[0].kind === 'nodes' && nodes.get(hits[0].id)?.kind === 'sticky') {
          editSticky(hits[0].id);
          return;
        }
      }
      tap(point,event);
    }

    function addNode(parent) {
      const point = toWorld(viewportCenter());
      const base = parent && nodeBox(parent);
      const branchCount = parent ? [...edges.values()].filter(edge => edge.from === parent.id).length : 0;
      const node = {id:newId(), text:'', x:base ? base.x + base.w + 52 : point.x - size.w / 2,
        y:base ? base.y + branchCount * (size.h + 32) : point.y - size.h / 2, ...size, z:nextZ()};
      const edge = parent && {id:newId(), from:parent.id, to:node.id};
      if (!commit(edge ? {nodes:[node], edges:[edge]} : {nodes:[node]})) return;
      setMode('select');
      select([{kind:'nodes', id:node.id}]);
      showInView(node);
      onEdit?.(node.id);
    }
    function snapshot() {
      const ids = new Set(selection.nodes);
      const selectedEdges = [...edges.values()].filter(edge => selection.edges.has(edge.id) ||
        selection.nodes.has(edge.from) && selection.nodes.has(edge.to));
      for (const edge of selectedEdges) { ids.add(edge.from); ids.add(edge.to); }
      if (!ids.size) return null;
      return {nodes:[...ids].map(id => ({...nodes.get(id)})), edges:selectedEdges.map(edge => ({...edge}))};
    }
    function copy() {
      const current = snapshot();
      if (!current) return;
      clipboard = current;
      buttons.get('paste').disabled = false;
      B.toast?.('Объекты скопированы');
    }
    function paste(source, duplicate = false) {
      if (!source) return;
      const origin = center(bounds(source.nodes.map(nodeBox)));
      const target = duplicate ? {x:origin.x + 32, y:origin.y + 32} : toWorld(viewportCenter());
      const ids = new Map();
      let z = nextZ();
      const next = [...source.nodes].sort((a, b) => (a.z || 0) - (b.z || 0)).map(node => {
        const id = newId();
        ids.set(node.id, id);
        return {...node, id, x:node.x + target.x - origin.x, y:node.y + target.y - origin.y, z:z++};
      });
      const nextEdges = source.edges.map(edge => ({...edge, id:newId(), from:ids.get(edge.from), to:ids.get(edge.to)}));
      if (commit({nodes:next, edges:nextEdges})) {
        const objects = [...next.map(node => ({kind:'nodes', id:node.id})), ...nextEdges.map(edge => ({kind:'edges', id:edge.id}))];
        select(objects);
        showInView(bounds(next.map(nodeBox)));
      }
    }
    function remove() {
      if (selection.nodes.size || selection.edges.size) {
        commit({removeNodes:[...selection.nodes], removeEdges:[...selection.edges]});
        viewport.focus({preventScroll:true});
      }
    }

    function setSelectionTransform(kind, pointer, start) {
      const boxes = new Map([...selection.nodes].map(id => [id, nodeBox(nodes.get(id))]));
      if (!boxes.size) return;
      transform = {kind, pointer, start, boxes, bounds:bounds([...boxes.values()])};
    }
    function transformed(gesture, dx, dy) {
      const {kind, boxes, bounds:box} = gesture;
      const items = [...boxes.values()];
      const scale = (dimension, delta, minimum) => clamp(1 + delta / box[dimension],
        Math.max(...items.map(item => minimum / item[dimension])),
        Math.min(...items.map(item => maxSize / item[dimension])));
      if (kind === 'move') return new Map([...boxes].map(([id, item]) => [id, {...item, x:item.x + dx, y:item.y + dy}]));
      const sx = scale('w', dx, minWidth), sy = scale('h', dy, minHeight);
      return new Map([...boxes].map(([id, item]) => [id, {x:box.x + (item.x - box.x) * sx,
        y:box.y + (item.y - box.y) * sy, w:item.w * sx, h:item.h * sy}]));
    }
    function saveTransform(entries) {
      const updates = [];
      for (const [id, box] of entries) {
        const node = nodes.get(id);
        if (node && Object.keys(box).some(key => box[key] !== nodeBox(node)[key])) updates.push({...node, ...box});
      }
      if (updates.length) commit({nodes:updates});
      else scheduleLayout();
    }
    function cancelTransform(save = false) {
      const entries = draft;
      draft = new Map();
      transform = undefined;
      if (save) saveTransform(entries);
      else scheduleLayout();
    }
    function showLasso(first, last) {
      setBox(marquee, between(first, last));
      marquee.hidden = false;
    }
    function finishLasso(pointer, event, final) {
      marquee.hidden = true;
      if (event.type !== 'pointerup') return;
      if (distance(pointer.start, final) < 4) { tap(final, event); return; }
      const box = between(toWorld(pointer.start), toWorld(final));
      const matches = [];
      for (const id of nodes.keys()) if (overlaps(lookupBox(id), box)) matches.push({kind:'nodes', id});
      for (const edge of edges.values()) {
        if (lineMatches(spotOf(edge), (a, b) => crossesBox(a, b, box))) matches.push({kind:'edges', id:edge.id});
      }
      setMode('select');
      select(matches, event.shiftKey);
    }

    function canEdit(event) {
      if (!editable) return false;
      const pointer = event.pointerType || (event.detail ? lastPointerType : '');
      return pointer === 'touch' ? touchEditing : pointer !== 'pen' || !touchEditing;
    }
    function pointerDown(event) {
      if (event.button !== 0 && event.button !== 1) return;
      if (event.target.closest('.note-map-picker,.note-map-sticky-input')) return;
      if (event.pointerType === 'pen' && touchEditing) { event.preventDefault(); return; }
      if (event.pointerType === 'touch' && penPointer !== undefined) { event.preventDefault(); return; }
      if (event.pointerType === 'pen') {
        penPointer = event.pointerId;
        pointers.clear();
        cancelTransform();
        lasso = undefined;
        marquee.hidden = true;
      }
      if (pointers.size && [...pointers.values()][0].type !== event.pointerType) return;
      const point = local(event), type = event.pointerType;
      const control = event.target.closest('[data-card-action]');
      const card = control?.closest('[data-map-node]') || event.target.closest('[data-map-kind=sticky]');
      const pan = event.button === 1 || (type !== 'touch' && spacePan);
      const resize = event.target.closest('.note-map-resize');
      const endpoint = event.target.closest('[data-map-endpoint]');
      const editing = canEdit(event) && !pan;
      if (!pointers.size) {
        gestureMoved = false;
        if (!pan && mode === 'select' && !resize && (event.target.closest('a[href]') ||
            editing && control && control.dataset.cardAction !== 'move')) return;
        hidePicker();
        viewport.focus({preventScroll:true});
        if (editing && endpoint) startRewire(endpoint.dataset.mapEndpoint, event.pointerId);
        else if (editing && mode === 'select' && (resize || card)) {
          if (card && !selection.nodes.has(card.dataset.mapNode)) select([{kind:'nodes', id:card.dataset.mapNode}], event.shiftKey);
          setSelectionTransform(resize ? 'resize' : 'move', event.pointerId, point);
        } else if (editing && mode === 'lasso') {
          lasso = event.pointerId;
          showLasso(point, point);
        }
      } else if (type === 'touch') {
        lastTap = undefined;
        gestureMoved = true;
        cancelTransform();
        if (rewire?.pointer !== undefined) setMode('select');
        lasso = undefined;
        marquee.hidden = true;
      } else return;
      event.preventDefault();
      const scroll = type === 'touch' && card?.dataset.mapKind !== 'sticky' ? event.target.closest('.note-map-card-content') : null;
      pointers.set(event.pointerId, {start:point, point, type, button:event.button, pan, scroll});
      viewport.setPointerCapture(event.pointerId);
    }
    function pointerMove(event) {
      const pointer = pointers.get(event.pointerId);
      if (!pointer) return;
      const before = [...pointers.values()].map(item => item.point);
      const last = pointer.point, point = local(event);
      pointer.point = point;
      if (!gestureMoved && distance(pointer.start, point) >= 4) {
        gestureMoved = true;
        lastTap = undefined;
      }
      if (rewire?.pointer === event.pointerId) {
        if (gestureMoved) { rewire.point = toWorld(point); scheduleLayout(); }
        return;
      }
      if (lasso === event.pointerId) { showLasso(pointer.start, point); return; }
      if (transform?.pointer === event.pointerId) {
        if (gestureMoved) {
          draft = transformed(transform, (point.x - transform.start.x) / camera.zoom, (point.y - transform.start.y) / camera.zoom);
          scheduleLayout();
        }
        return;
      }
      if (!gestureMoved) return;
      if (pointers.size > 1) {
        const after = [...pointers.values()].map(item => item.point);
        const origin = midpoint(before[0], before[1]), target = midpoint(after[0], after[1]);
        const from = distance(before[0], before[1]), to = distance(after[0], after[1]);
        if (from > 0 && to > 0) zoomAt(origin, to / from);
        camera.x += target.x - origin.x;
        camera.y += target.y - origin.y;
      } else {
        const dx = point.x - last.x, dy = point.y - last.y;
        const scroll = pointer.scroll;
        let consumed = 0;
        if (scroll && Math.abs(dy) > Math.abs(dx)) {
          const beforeScroll = scroll.scrollTop;
          scroll.scrollTop -= dy / camera.zoom;
          consumed = (beforeScroll - scroll.scrollTop) * camera.zoom;
        }
        camera.x += dx;
        camera.y += dy - consumed;
      }
      setCamera();
    }
    function pointerEnd(event) {
      const pointer = pointers.get(event.pointerId);
      if (!pointer) return;
      if (event.type === 'lostpointercapture' && penPointer === event.pointerId) penPointer = undefined;
      const final = event.type === 'pointerup' ? local(event) : pointer.point;
      if (event.type === 'pointerup' && (transform?.pointer === event.pointerId || lasso === event.pointerId)) pointerMove(event);
      pointers.delete(event.pointerId);
      if (rewire?.pointer === event.pointerId) {
        rewire.pointer = undefined;
        rewire.point = undefined;
        scheduleLayout();
        if (event.type !== 'pointerup') setMode('select');
        else if (gestureMoved) {
          const hits = hitObjects(toWorld(final));
          if (hits.length > 1) showPicker(hits, final, false);
          else if (hits.length) choose(hits[0]);
          else setMode('select');
        }
      } else if (transform?.pointer === event.pointerId) cancelTransform(event.type === 'pointerup');
      else if (lasso === event.pointerId) { lasso = undefined; finishLasso(pointer, event, final); }
      else if (event.type === 'pointerup' && !gestureMoved && !pointer.pan && pointer.button === 0) tapOrEdit(final, event);
    }

    const actions = {
      add: () => addNode(),
      arrow: () => setMode(mode === 'arrow' ? 'select' : 'arrow'),
      lasso: () => setMode(mode === 'lasso' ? 'select' : 'lasso'),
      touch: () => { touchEditing = !touchEditing; updateSelection(); },
      zoomOut: () => { zoomAt(viewportCenter(), 1 / 1.25); setCamera(); },
      zoomIn: () => { zoomAt(viewportCenter(), 1.25); setCamera(); },
      fit,
      copy,
      paste: () => paste(clipboard),
      duplicate: () => paste(snapshot(), true),
      remove,
    };
    function keydown(event) {
      const isText = event.target.isContentEditable || event.target.matches('input,textarea,select');
      if (!editable || isText || event.isComposing) return;
      const key = event.key, mod = event.metaKey || event.ctrlKey;
      let run;
      if (mod && !event.altKey && !event.shiftKey) {
        const commands = {KeyC:copy, KeyV:actions.paste, KeyD:actions.duplicate,
          KeyA:() => select([...Array.from(nodes.keys(), id => ({kind:'nodes', id})),
            ...Array.from(edges.keys(), id => ({kind:'edges', id}))])};
        run = commands[event.code];
        if (event.code === 'KeyC' && !selection.nodes.size && !selection.edges.size) return;
        if (event.code === 'KeyV' && !clipboard) return;
      } else if ((key === 'Delete' || key === 'Backspace') && (selection.nodes.size || selection.edges.size)) run = remove;
      else if ((key === 'Enter' || key === ' ') && event.target.dataset.mapEdge) {
        run = () => { setMode('select'); select([{kind:'edges', id:event.target.dataset.mapEdge}], event.shiftKey); };
      }
      else if (key === 'Escape' && (!picker.hidden || mode !== 'select' || selection.nodes.size || selection.edges.size)) {
        run = () => { setMode('select'); select([]); viewport.focus({preventScroll:true}); };
      } else if (key.startsWith('Arrow') && (event.target === resizeHandle || event.target.dataset.cardAction === 'move')) {
        run = () => {
          const resize = event.target === resizeHandle;
          const id = event.target.closest('[data-map-node]')?.dataset.mapNode;
          if (id && !selection.nodes.has(id)) select([{kind:'nodes', id}]);
          setSelectionTransform(resize ? 'resize' : 'move');
          if (!transform) return;
          const step = event.shiftKey ? 30 : 8;
          const delta = {ArrowLeft:[-step, 0], ArrowRight:[step, 0], ArrowUp:[0, -step], ArrowDown:[0, step]}[key];
          if (delta) {
            draft = transformed(transform, ...delta);
            cancelTransform(true);
          }
        };
      }
      if (run) { event.preventDefault(); event.stopPropagation(); run(); }
    }
    on(root, 'pointerdown', event => { lastPointerType = event.pointerType; }, {capture:true});
    on(root, 'click', event => {
      const pointer = event.pointerType || (event.detail ? lastPointerType : '');
      if (touchEditing && pointer === 'pen') { event.preventDefault(); event.stopPropagation(); return; }
      const button = event.target.closest('button');
      if (!button) return;
      if (button.dataset.mapEndpoint && !event.detail) { startRewire(button.dataset.mapEndpoint); return; }
      const action = button.dataset.mapAction;
      if (action) {
        if (editable || ['zoomIn', 'zoomOut', 'fit'].includes(action)) actions[action]?.();
        return;
      }
      const node = nodes.get(button.closest('[data-map-node]')?.dataset.mapNode);
      if (!node || !canEdit(event)) return;
      if ((mode === 'arrow' || mode === 'rewire') && !event.detail) { choose({kind:'nodes', id:node.id}); return; }
      if (mode !== 'select') return;
      if (button.dataset.cardAction === 'edit') {
        if (node.kind === 'sticky') editSticky(node.id);
        else { select([{kind:'nodes', id:node.id}]); onEdit?.(node.id); }
      }
      if (button.dataset.cardAction === 'branch') addNode(node);
    }, {capture:true});
    on(root, 'keydown', keydown);
    function setSpacePan(on) {
      spacePan = on;
      viewport.toggleAttribute('data-space-pan',on);
      if (on) lastTap = undefined;
    }
    on(window,'keydown',event=>{
      if (event.code !== 'Space' || event.defaultPrevented || event.isComposing || event.altKey || event.metaKey || event.ctrlKey) return;
      const target = event.target;
      if (target.isContentEditable || target.closest?.('button,a,input,textarea,select,[role=button]')) return;
      if (target !== viewport && !(target === doc.body && viewport.matches(':hover'))) return;
      event.preventDefault();
      setSpacePan(true);
    });
    on(window,'keyup',event=>{ if (event.code === 'Space') setSpacePan(false); });
    on(window,'blur',()=>setSpacePan(false));
    on(viewport, 'pointerdown', pointerDown);
    on(viewport, 'pointermove', pointerMove);
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) on(viewport, type, pointerEnd);
    for (const type of ['pointerup', 'pointercancel']) on(window, type, event => {
      if (penPointer === event.pointerId) penPointer = undefined;
    });
    on(viewport, 'wheel', event => {
      if (safariScale) { event.preventDefault(); return; }
      const scrollable = event.target.closest('.note-map-card-content');
      if (!event.ctrlKey && !event.metaKey && scrollable &&
          (event.deltaY < 0 && scrollable.scrollTop > 0 || event.deltaY > 0 && scrollable.scrollTop + scrollable.clientHeight < scrollable.scrollHeight)) return;
      event.preventDefault();
      const units = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? viewport.clientHeight : 1;
      if (event.ctrlKey || event.metaKey) zoomAt(local(event), Math.exp(-event.deltaY * units * 0.006));
      else { camera.x -= event.deltaX * units; camera.y -= event.deltaY * units; }
      setCamera();
    }, {passive:false});
    on(viewport, 'gesturestart', event => {
      event.preventDefault();
      if (pointers.size < 2) safariScale = event.scale || 1;
    }, {passive:false});
    on(viewport, 'gesturechange', event => {
      if (!safariScale || !(event.scale > 0)) return;
      event.preventDefault();
      zoomAt(Number.isFinite(event.clientX) ? local(event) : viewportCenter(), event.scale / safariScale);
      safariScale = event.scale;
      setCamera();
    }, {passive:false});
    on(viewport, 'gestureend', () => { safariScale = undefined; });

    const touchAvailable = options.touchAvailable ?? (window.matchMedia('(any-pointer:coarse)').matches || navigator.maxTouchPoints > 0);
    buttons.get('touch').hidden = !touchAvailable;
    refresh(options);
    startFrame = requestAnimationFrame(fit);
    return {
      fit,
      refresh,
      destroy() {
        finishSticky(true);
        abort.abort();
        if (frame) cancelAnimationFrame(frame);
        cancelAnimationFrame(startFrame);
      },
    };
  }

  B.noteMap = {mount};
})();
