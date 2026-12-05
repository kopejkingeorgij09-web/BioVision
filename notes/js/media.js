import { attachmentBlob } from './cloud.js';
import { createSurface, showExistingMarks } from './ink.js';
import { button, element } from './text.js';
import { choose, labelled } from './ui.js';

import { pdfDocument } from './pdf-runtime.js';
import { mountPdfPages, openPdf, pdfPageSizes } from './pdf-pages.js';
import { mountNotebook } from './notebook.js';
export { pdfBase, pdfDocument, pdfSearchPages } from './pdf-runtime.js';

export const maxFile = 50 * 1024 * 1024;
const extensions = {
  pdf: 'application/pdf', txt: 'text/plain', jpg: 'image/jpeg', jpeg: 'image/jpeg',
  png: 'image/png', webp: 'image/webp', gif: 'image/gif', avif: 'image/avif',
  tif: 'image/tiff', tiff: 'image/tiff', bmp: 'image/bmp',
  doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  ppt: 'application/vnd.ms-powerpoint', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  key: 'application/vnd.apple.keynote', odt: 'application/vnd.oasis.opendocument.text',
  odp: 'application/vnd.oasis.opendocument.presentation', rtf: 'application/rtf',
  heic: 'image/heic', heif: 'image/heif', mp4: 'video/mp4', webm: 'video/webm',
  mov: 'video/quicktime', m4v: 'video/x-m4v',
};

export function describeFile(file) {
  const mime = extensions[file.name.split('.').at(-1).toLowerCase()]
    ?? Object.values(extensions).find(type => type === file.type);
  if (!mime) throw new Error('Формат не поддерживается: ' + file.name);
  if (file.size > maxFile) throw new Error('Файл больше 50 МиБ: ' + file.name);
  if (!file.size) throw new Error('Пустой файл: ' + file.name);
  const originalOnly = !mime.startsWith('image/') && !mime.startsWith('video/') && !['text/plain', 'application/pdf'].includes(mime);
  const storageEncoding = originalOnly || ['image/tiff', 'image/bmp'].includes(mime) ? 'base64' : undefined;
  return { id: crypto.randomUUID(), name: file.name, mime, size: file.size, marks: {},
    ...(storageEncoding && { storageEncoding }) };
}

export async function openMedia(root, attachment, options) {
  const { library, signal, surfaceOptions, onMark, close, message } = options;
  const view = element('div', undefined, 'viewer');
  const controls = element('div', undefined, 'controls');
  const loading = element('p', 'Загрузка вложения…', 'muted');
  view.append(controls, loading);
  controls.append(button('← К заметке', close), element('strong', attachment.name));
  if (options.remove) controls.append(button('Удалить вложение', options.remove));
  root.append(view);

  let pageView;
  let paperSignal, detachSurface;
  function show(content, width, key) {
    paperSignal?.abort();
    detachSurface?.();
    paperSignal = new AbortController();
    pageView?.remove();
    const paper = element('div', undefined, 'paper mark-file' + (attachment.mime === 'application/pdf' ? ' pdf-paper' : ''));
    paper.append(content);
    view.append(paper);
    pageView = paper;
    attachment.marks ??= {};
    const surface = createSurface(paper, attachment.marks[key] ?? { strokes: [], texts: [] }, {
      ...surfaceOptions, signal: paperSignal.signal, width,
      commit(mark, history) {
        attachment.marks[key] = mark;
        onMark(attachment, history);
      },
    });
    detachSurface = options.onSurface?.(surface);
  }

  signal.addEventListener('abort', () => { paperSignal?.abort(); detachSurface?.(); }, { once: true });
  let blob;
  try {
    blob = await attachmentBlob(library, attachment.id, attachment);
    if (signal.aborted) return;
    loading.remove();
    const url = URL.createObjectURL(blob);
    signal.addEventListener('abort', () => URL.revokeObjectURL(url), { once: true });
    const download = element('a', 'Скачать оригинал');
    download.href = url;
    download.download = attachment.name;
    controls.append(download);

    if (attachment.mime === 'application/pdf') {
      loading.textContent = 'Подготовка страниц PDF…';
      view.append(loading);
      if (options.insert) controls.append(button('Вставить PDF в тетрадь', options.insert));
      const pdf = await openPdf(library, attachment, signal, blob);
      const sizes = await pdfPageSizes(pdf, { library, id: attachment.id, signal });
      if (signal.aborted) return;
      loading.remove();
      view.classList.add('pdf-viewer');
      const pages = sizes.map(([width, height], index) => ({
        strokes: [], texts: [], ...attachment.marks?.['page-' + (index + 1)],
        id: 'pdf-page-' + (index + 1), pdf: { fileId: attachment.id, page: index + 1, width, height },
      }));
      mountNotebook({
        root, parent: view, toolbar: controls, key: library + ':pdf:' + attachment.id,
        getData: () => ({ pages }), library, options: () => surfaceOptions, signal,
        attach: options.onSurface, viewerPdf: pdf, initialPage: options.initialPage, onPage: options.onPage,
        updatePage({ pdf, strokes, texts }, history) {
          attachment.marks ??= {};
          attachment.marks['page-' + pdf.page] = { strokes, texts };
          onMark(attachment, history);
        },
      });
      return;
    }

    if (attachment.mime === 'text/plain') {
      const text = await blob.text();
      if (signal.aborted) return;
      const lines = text.split(/\r?\n/).flatMap(line => line.match(/.{1,140}/gu) ?? ['']);
      const count = Math.ceil(lines.length / 42);
      let index = 0;
      const label = element('span');
      const prev = button('‹', () => draw(index - 1));
      const next = button('›', () => draw(index + 1));
      if (count > 1) controls.append(prev, label, next);
      function draw(page) {
        index = page;
        label.textContent = (index + 1) + ' / ' + count;
        prev.disabled = index === 0;
        next.disabled = index === count - 1;
        show(element('pre', lines.slice(index * 42, (index + 1) * 42).join('\n')), 1000, 'text-' + index);
      }
      draw(0);
      return;
    }

    if (attachment.mime.startsWith('image/')) {
      const image = element('img');
      image.alt = attachment.name;
      image.src = url;
      await image.decode();
      if (!signal.aborted) show(image, 1000, 'image');
      return;
    }

    if (!attachment.mime.startsWith('video/')) {
      view.append(element('p', 'Скачай оригинал, чтобы открыть его в редакторе документов или презентаций.', 'muted'));
      return;
    }
    const video = element('video');
    video.controls = true;
    video.playsInline = true;
    video.preload = 'metadata';
    video.src = url;
    view.append(video);
    signal.addEventListener('abort', () => { video.pause(); video.removeAttribute('src'); video.load(); }, { once: true });
    const frameControls = element('div', undefined, 'controls frame-controls');
    const frames = element('select');
    frames.setAttribute('aria-label', 'Пометки к кадрам');
    const caption = element('span');
    function fill() {
      const options = [new Option('Пометки по времени', '')];
      for (const key of Object.keys(attachment.marks ?? {}).filter(key => key.startsWith('frame-')).sort((a, b) => Number(a.slice(6)) - Number(b.slice(6)))) {
        options.push(new Option((Number(key.slice(6)) / 1000).toFixed(2) + ' с', key));
      }
      frames.replaceChildren(...options);
    }
    function capture(key) {
      if (!video.videoWidth || video.readyState < 2) return message('Дождись загрузки кадра');
      video.pause();
      const canvas = element('canvas');
      canvas.width = Math.min(1400, video.videoWidth);
      canvas.height = Math.round(canvas.width * video.videoHeight / video.videoWidth);
      canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
      caption.textContent = 'Кадр на ' + (Number(key.slice(6)) / 1000).toFixed(2) + ' с';
      show(canvas, 1000, key);
    }
    let sought = '';
    video.addEventListener('seeked', () => {
      if (!sought) return;
      capture(sought);
      sought = '';
    });
    video.addEventListener('play', () => { pageView?.remove(); paperSignal?.abort(); detachSurface?.(); detachSurface = undefined; caption.textContent = ''; fill(); });
    video.addEventListener('error', () => message('Этот формат видео не воспроизводится на устройстве'));
    frames.addEventListener('change', () => {
      if (!frames.value) return;
      video.pause();
      const time = Number(frames.value.slice(6)) / 1000;
      if (Math.abs(video.currentTime - time) < .001) capture(frames.value);
      else { sought = frames.value; video.currentTime = time; }
    });
    frameControls.append(button('Пометить кадр', () => capture('frame-' + Math.round(video.currentTime * 1000))), frames, caption);
    view.append(frameControls);
    fill();
  } catch (error) {
    if (signal.aborted) return;
    loading.textContent = 'Не удалось открыть вложение. ' + error.message;
    if (!loading.isConnected) view.append(loading);
  }
}


export const boardFileWidth = 720;

const minBoardFileWidth = 64;
const maxBoardFileWidth = 4000;
const clampBoardFileWidth = width => Math.max(minBoardFileWidth, Math.min(maxBoardFileWidth, width));

function editBoardFile(panel, tools, file, options, place) {
  tools.classList.add('board-image-tools');
  panel.classList.add('board-image-panel');
  const label = file.mime === 'application/pdf' ? 'PDF' : file.mime.startsWith('image/') ? 'изображение' : 'вложение';
  const actions = element('div', undefined, 'board-size-toolbar');
  actions.setAttribute('role', 'group');
  actions.setAttribute('aria-label', 'Размер и положение: ' + file.name);
  const move = button('⠿', () => {}, 'board-image-move');
  move.setAttribute('aria-label', 'Переместить ' + label + ' ' + file.name);
  move.title = 'Перетащи, чтобы переместить';
  const resize = button('↘', () => {}, 'board-image-resize');
  resize.setAttribute('aria-label', 'Изменить размер ' + label + ' ' + file.name);
  resize.title = 'Потяни за угол, чтобы изменить размер';
  const smaller = button('−', () => stepWidth(-1));
  smaller.setAttribute('aria-label', 'Уменьшить ширину: ' + file.name);
  const larger = button('+', () => stepWidth(1));
  larger.setAttribute('aria-label', 'Увеличить ширину: ' + file.name);
  const size = element('button', undefined, 'board-file-size');
  size.type = 'button';
  size.setAttribute('aria-label', 'Изменить размер ' + label + ' сверху');
  size.title = 'Потяни в сторону или нажми, чтобы ввести ширину';
  actions.append(move, smaller, size, larger);
  tools.append(actions, resize);
  let gesture, frame = 0, widthDragged = false;

  function layout([x, y, width]) {
    width = clampBoardFileWidth(width);
    place(x, y, width);
    panel.style.setProperty('--image-scale', width / boardFileWidth);
    size.textContent = Math.round(width) + ' пкс';
    size.setAttribute('aria-description', 'Текущая ширина ' + Math.round(width) + ' пикселей');
    smaller.disabled = width <= minBoardFileWidth;
    larger.disabled = width >= maxBoardFileWidth;
    for (const text of panel.querySelectorAll('.board-existing-text')) text.style.transform = 'scale(' + width / 1000 + ')';
    options.host.dispatchEvent(new Event('boardviewchange'));
  }
  const object = {
    id: file.id,
    lasso: file.mime.startsWith('image/'),
    bounds() {
      const width = file.boardWidth ?? boardFileWidth;
      return [file.boardPosition.x, file.boardPosition.y, width, panel.offsetHeight * width / (parseFloat(panel.style.width) || width)];
    },
    preview: layout,
    commit(bounds) {
      const width = clampBoardFileWidth(bounds[2]);
      file.boardPosition = { x: bounds[0], y: bounds[1] };
      file.boardWidth = width;
      layout([bounds[0], bounds[1], width]);
      return { boardPosition: { ...file.boardPosition }, boardWidth: width };
    },
  };
  layout(object.bounds());
  options.registerObject?.(object);

  function changeWidth(value) {
    const bounds = object.bounds();
    const width = clampBoardFileWidth(value);
    if (Math.abs(width - bounds[2]) < .01) return;
    bounds[2] = width;
    object.commit(bounds);
    options.onTransform?.(file);
  }

  function stepWidth(direction) {
    const width = object.bounds()[2];
    changeWidth(Math.round(width) + direction * Math.max(8, Math.round(width * .1)));
  }

  size.addEventListener('click', event => {
    if (widthDragged && event.detail > 0) { widthDragged = false; return; }
    choose('Ширина вложения', (dialog, close) => {
      const form = element('form');
      const field = element('input');
      Object.assign(field, { type: 'number', min: minBoardFileWidth, max: maxBoardFileWidth,
        value: Math.round(object.bounds()[2]), required: true });
      const apply = element('button', 'Применить', 'primary');
      apply.type = 'submit';
      const buttons = element('div', undefined, 'dialog-actions');
      buttons.append(button('Отмена', close), apply);
      form.append(labelled('Ширина, пкс', field), buttons);
      dialog.append(form);
      form.onsubmit = event => {
        event.preventDefault();
        if (!field.reportValidity()) return;
        changeWidth(field.valueAsNumber);
        close();
      };
      field.select();
    });
  }, { signal: options.signal });

  function nextBounds(event) {
    const { bounds, start, mode, zoom } = gesture;
    const dx = (event.clientX - start[0]) / zoom, dy = (event.clientY - start[1]) / zoom;
    if (mode === 'move') return [bounds[0] + dx, bounds[1] + dy, bounds[2], bounds[3]];
    const aspect = bounds[3] / bounds[2];
    const delta = mode === 'width' ? dx : (dx + dy * aspect) / (1 + aspect * aspect);
    const width = clampBoardFileWidth(bounds[2] + delta);
    return [bounds[0], bounds[1], width, bounds[3] * width / bounds[2]];
  }
  for (const [handle, mode] of [[move, 'move'], [size, 'width'], [resize, 'resize']]) {
    handle.addEventListener('pointerdown', event => {
      if (gesture || (event.button !== 0 && event.pointerType !== 'pen')) return;
      event.preventDefault(); event.stopPropagation();
      if (mode === 'width') widthDragged = false;
      handle.setPointerCapture(event.pointerId);
      options.onInteraction?.(true);
      gesture = { pointer: event.pointerId, bounds: object.bounds(), start: [event.clientX, event.clientY], mode,
        zoom: options.boardView?.().zoom ?? 1 };
    }, { signal: options.signal });
    handle.addEventListener('pointermove', event => {
      if (!gesture || gesture.pointer !== event.pointerId) return;
      event.preventDefault(); gesture.next = nextBounds(event);
      if (!frame) frame = requestAnimationFrame(() => { frame = 0; if (gesture) layout(gesture.next); });
    }, { signal: options.signal });
    function finish(event) {
      if (!gesture || gesture.pointer !== event.pointerId) return;
      cancelAnimationFrame(frame); frame = 0;
      const before = gesture.bounds, after = nextBounds(event);
      if (mode === 'width') widthDragged = Math.abs(event.clientX - gesture.start[0]) > 3;
      gesture = null;
      if (event.type === 'pointerup' && after.some((value, i) => Math.abs(value - before[i]) > .1)) {
        object.commit(after); options.onTransform?.(file);
      } else layout(before);
      options.onInteraction?.(false);
    }
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) handle.addEventListener(type, finish, { signal: options.signal });
    handle.addEventListener('keydown', event => {
      if (gesture) return;
      const bounds = object.bounds();
      const step = event.shiftKey ? 20 : 5;
      if (mode === 'move' && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) {
        event.preventDefault();
        bounds[0] += event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0;
        bounds[1] += event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0;
      } else if (mode !== 'move' && ['ArrowLeft', 'ArrowDown', 'ArrowRight', 'ArrowUp'].includes(event.key)) {
        event.preventDefault(); bounds[2] *= ['ArrowRight', 'ArrowUp'].includes(event.key) ? 1.05 : 1 / 1.05;
      } else return;
      object.commit(bounds); options.onTransform?.(file);
    }, { signal: options.signal });
  }
  options.signal.addEventListener('abort', () => { cancelAnimationFrame(frame); gesture = null; options.onInteraction?.(false); }, { once: true });
}

export function boardFilesWithPositions(files) {
  let nextX = files.reduce((next, file) => file.boardPosition ? Math.max(next, file.boardPosition.x + 800) : next, 70);
  return files.map(file => {
    if (file.boardPosition) return file;
    const placed = { ...file, boardPosition: { x: nextX, y: 80 } };
    nextX += 800;
    return placed;
  });
}

export async function mountBoardFile(content, overlays, controls, file, options) {
  const { signal, library, host, surfaceOptions, onMark, onSurface } = options;
  const { x, y } = file.boardPosition;
  const panel = element('section', undefined, 'board-file');
  const tools = element('div', undefined, 'board-file-controls');
  panel.dataset.boardAttachment = file.id;
  tools.dataset.boardAttachment = file.id;
  let annotations, sheet, frame;
  function place(left, top, width) {
    const box = { left: left + 'px', top: top + 'px', width: width + 'px' };
    Object.assign(panel.style, box);
    if (annotations) Object.assign(annotations.style, box);
    tools.style.setProperty('--file-x', box.left);
    tools.style.setProperty('--file-y', box.top);
    tools.style.setProperty('--file-width', box.width);
  }
  place(x, y, file.boardWidth ?? boardFileWidth);
  panel.dataset.attachment = file.id;
  const title = element('div', file.name, 'board-file-title');
  const status = element('p', 'Загрузка…', 'muted');
  panel.append(title, status);
  content.append(panel);
  controls.append(tools);
  const resize = new ResizeObserver(() => {
    tools.style.setProperty('--file-height', panel.offsetHeight + 'px');
    if (annotations) {
      tools.style.setProperty('--video-top', sheet.offsetTop + 'px');
      if (frame) frame.style.top = sheet.offsetTop + 'px';
    }
  });
  resize.observe(panel);
  signal.addEventListener('abort', () => resize.disconnect(), { once: true });
  try {
    const blob = await attachmentBlob(library, file.id, file);
    if (signal.aborted) return;
    status.remove();

    if (file.mime === 'application/pdf') {
      const task = await pdfDocument(blob);
      if (signal.aborted) { await task.destroy(); return; }
      signal.addEventListener('abort', () => void task.destroy().catch(() => {}), { once: true });
      const pdf = await task.promise;
      if (signal.aborted) return;
      await mountPdfPages(panel, pdf, file, options);
      if (signal.aborted) return;
      editBoardFile(panel, tools, file, options, place);
      return;
    }

    if (file.mime === 'text/plain') {
      const text = await blob.text();
      if (signal.aborted) return;
      const lines = text.split(/\r?\n/).flatMap(line => line.match(/.{1,140}/gu) ?? ['']);
      for (let i = 0; i < lines.length; i += 42) {
        const page = element('section', undefined, 'board-file-sheet');
        page.append(element('pre', lines.slice(i, i + 42).join('\n')));
        panel.append(page);
        showExistingMarks(page, file.marks?.['text-' + i / 42], boardFileWidth, page.offsetHeight);
      }
      editBoardFile(panel, tools, file, options, place);
      return;
    }

    const url = URL.createObjectURL(blob);
    signal.addEventListener('abort', () => URL.revokeObjectURL(url), { once: true });
    sheet = element('section', undefined, 'board-file-sheet');
    panel.append(sheet);
    if (file.mime.startsWith('image/')) {
      const image = element('img');
      image.alt = file.name;
      image.src = url;
      sheet.append(image);
      await image.decode();
      if (!signal.aborted) {
        showExistingMarks(sheet, file.marks?.image, file.boardWidth ?? boardFileWidth, sheet.offsetHeight);
        editBoardFile(panel, tools, file, options, place);
      }
      return;
    }

    if (!file.mime.startsWith('video/')) {
      const download = element('a', 'Скачать оригинал');
      download.href = url; download.download = file.name; download.classList.add('board-original');
      sheet.append(download);
      editBoardFile(panel, tools, file, options, place);
      return;
    }
    const video = element('video');
    video.playsInline = true;
    video.preload = 'metadata';
    video.src = url;
    sheet.append(video);
    annotations = element('div', undefined, 'board-video-annotations');
    annotations.dataset.boardAttachment = file.id;
    Object.assign(annotations.style, { left: panel.style.left, top: panel.style.top, width: panel.style.width });
    annotations.classList.toggle('board-file-active', panel.classList.contains('board-file-active'));
    overlays.append(annotations);
    video.addEventListener('loadedmetadata', () => { if (!signal.aborted) editBoardFile(panel, tools, file, options, place); }, { once: true });
    const play = button('Воспроизвести', () => video.paused ? video.play().catch(() => {}) : video.pause());
    const time = element('input');
    time.type = 'range';
    time.min = 0;
    time.step = 0.1;
    time.value = 0;
    time.disabled = true;
    time.setAttribute('aria-label', 'Позиция видео');
    video.addEventListener('loadedmetadata', () => {
      if (Number.isFinite(video.duration)) { time.max = video.duration; time.disabled = false; }
    });
    let frameSignal, unregister, seek;
    const frames = element('select');
    frames.setAttribute('aria-label', 'Пометки к кадрам');
    function frameOptions() {
      const options = [new Option('Пометки к кадрам', '')];
      for (const key of Object.keys(file.marks ?? {}).filter(key => key.startsWith('frame-')).sort((a, b) => Number(a.slice(6)) - Number(b.slice(6)))) {
        options.push(new Option((Number(key.slice(6)) / 1000).toFixed(2) + ' с', key));
      }
      frames.replaceChildren(...options);
    }
    function closeFrame() {
      unregister?.();
      unregister = undefined;
      frameSignal?.abort();
      frame?.remove();
      frame = null;
    }
    function capture(key) {
      if (video.readyState < 2 || !video.videoWidth) return;
      video.pause();
      closeFrame();
      frameSignal = new AbortController();
      frame = element('section', undefined, 'paper board-video-frame');
      frame.style.top = sheet.offsetTop + 'px';
      const canvas = element('canvas');
      canvas.width = Math.min(1200, video.videoWidth);
      canvas.height = Math.round(canvas.width * video.videoHeight / video.videoWidth);
      canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
      frame.append(canvas);
      annotations.append(frame);
      const surface = createSurface(frame, structuredClone(file.marks?.[key] ?? { strokes: [], texts: [] }), {
        ...surfaceOptions, signal: frameSignal.signal, width: 1000,
        commit(mark, history) {
          file.marks ??= {};
          file.marks[key] = mark;
          onMark?.(file, history);
          frameOptions();
          frames.value = key;
        },
      });
      unregister = onSurface?.(surface);
    }
    video.addEventListener('play', () => { closeFrame(); play.textContent = 'Пауза'; });
    video.addEventListener('pause', () => { play.textContent = 'Воспроизвести'; });
    video.addEventListener('timeupdate', () => { time.value = video.currentTime; });
    video.addEventListener('seeked', () => { if (seek) { capture(seek); seek = ''; } });
    time.oninput = () => { closeFrame(); video.currentTime = time.valueAsNumber; };
    frames.onchange = () => {
      if (!frames.value) return;
      video.pause();
      const seconds = Number(frames.value.slice(6)) / 1000;
      if (Math.abs(video.currentTime - seconds) < 0.002) capture(frames.value);
      else { seek = frames.value; video.currentTime = seconds; }
    };
    const playback = element('div', undefined, 'board-video-controls');
    playback.setAttribute('role', 'group');
    playback.setAttribute('aria-label', 'Видео: ' + file.name);
    playback.append(play, time, button('Пометить кадр', () => capture('frame-' + Math.round(video.currentTime * 1000))), frames);
    tools.append(playback);
    const visibility = new IntersectionObserver(([entry]) => { playback.hidden = !entry.isIntersecting; }, { root: host });
    visibility.observe(sheet);
    frameOptions();
    signal.addEventListener('abort', () => {
      visibility.disconnect(); closeFrame(); video.pause(); video.removeAttribute('src'); video.load();
    }, { once: true });
  } catch (error) {
    if (!signal.aborted) panel.append(element('p', 'Не удалось открыть файл. ' + error.message));
  }
}
