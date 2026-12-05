import { createSurface } from './ink.js';
import { mountMindMap } from './mind-map.js';
import { boardMap } from './board-map.js';
import { boardViewport } from './viewports.js';
import { button, element } from './text.js';
import { choose, labelled } from './ui.js';
import { boardFilesWithPositions, boardFileWidth, mountBoardFile } from './media.js';

export function mountBoard({ root, bar, scope, noteId, getData, commonSurface, signal, mutate,
  selectedFile, focusFile, pickFile, attach, tools, mind }) {
  const note = getData();
  const page = note.pages[0];
  const paper = element('div', undefined, 'paper board ' + note.paper);
  paper.dataset.pageId = page.id;
  paper.dataset.note = noteId;
  const layers = [element('div', undefined, 'board-world'), element('div', undefined, 'board-world board-world-controls')];
  const fileControls = element('div', undefined, 'board-screen-controls');
  paper.append(...layers, fileControls);
  root.append(paper);
  const objects = new Map();
  const camera = boardViewport(scope, noteId, signal);
  const files = boardFilesWithPositions((note.attachments ?? []).filter(file =>
    !note.mindNodes?.some(node => node.id === file.mindNodeId)));
  if (note.phagi && !camera.initialView && files.length) {
    const first = files[0];
    const zoom = Math.max(.15, Math.min(1, (paper.clientWidth - 32) / (first.boardWidth ?? boardFileWidth)));
    camera.initialView = { zoom, x: 16 - first.boardPosition.x * zoom, y: 60 - first.boardPosition.y * zoom };
  }
  let map;
  const surface = createSurface(paper, structuredClone(page), {
    ...commonSurface(), ...camera, board: true, width: 794, worldLayers: layers, objects: () => [...objects.values()],
    onViewChange(view) { camera.onViewChange?.(view); map?.update(); },
    commit(next, history, updated = []) {
      const changes = new Map(updated.map(object => [object.id, object]));
      const data = getData();
      mutate({ ...data, pages: data.pages.map(item => item.id === page.id ? next : item),
        attachments: (data.attachments ?? []).map(file => changes.has(file.id) ? { ...file, ...changes.get(file.id) } : file),
      }, history);
      map?.update();
    },
  });
  function changeFile(updated, history) {
    const data = getData();
    const snapshot = { ...updated, marks: { ...updated.marks },
      ...(updated.boardPosition && { boardPosition: { ...updated.boardPosition } }) };
    mutate({ ...data, attachments: data.attachments.map(file => file.id === updated.id ? snapshot : file) }, history);
  }
  const nav = element('nav', undefined, 'board-file-nav');
  nav.setAttribute('aria-label', 'Файлы на доске');
  function selectFile(id) {
    for (const chip of nav.children) chip.setAttribute('aria-pressed', String(chip.dataset.file === id));
    for (const control of paper.querySelectorAll('[data-board-attachment]')) {
      control.classList.toggle('board-file-active', control.dataset.boardAttachment === id);
    }
  }
  for (const file of files) {
    void mountBoardFile(...layers, fileControls, structuredClone(file), {
      signal, library: scope, host: paper, surfaceOptions: commonSurface(), boardView: surface.view,
      onInteraction: surface.setInteractionLocked, registerObject: object => objects.set(object.id, object),
      onTransform(updated) { changeFile(updated); surface.refreshSelection(); map?.update(); },
      onMark: changeFile, onSurface: attach,
    }).then(() => map?.update());
    function focus() {
      pickFile(file.id);
      selectFile(file.id);
      const latest = getData().attachments.find(item => item.id === file.id) ?? file;
      surface.focus(latest.boardPosition?.x ?? file.boardPosition.x, latest.boardPosition?.y ?? file.boardPosition.y, latest.boardWidth ?? boardFileWidth);
    }
    const chip = button('▣ ' + file.name, focus);
    chip.dataset.file = file.id;
    chip.dataset.attachment = file.id;
    nav.append(chip);
    if (file.id === selectedFile && focusFile) focus();
  }
  if (nav.childElementCount) {
    root.append(nav);
    selectFile(files.find(file => file.id === selectedFile)?.id ?? files.at(-1).id);
  }
  tools(surface);
  const mindMap = mountMindMap({ content: layers[0], controls: layers[1], paper, surface, getData, mutate,
    library: scope, signal, ...mind, onLayout: () => map?.update() });
  bar.append(button('＋ Блок карты', mindMap.add));
  map = boardMap(surface, getData, bookmarks => mutate({ ...getData(), bookmarks }), bookmarkTitle, signal);
  bar.append(map.control);
  root.append(map.panel);
  return surface;
}

function bookmarkTitle(title, value, done) {
  choose(title, (dialog, close) => {
    const form = element('form'), field = element('input'), save = element('button', 'Сохранить', 'primary');
    field.value = value; field.required = true; field.maxLength = 80; save.type = 'submit';
    form.append(labelled('Название закладки', field), save, button('Отмена', close));
    form.onsubmit = event => {
      event.preventDefault();
      if (field.value.trim()) { done(field.value.trim()); close(); }
    };
    dialog.append(form);
  });
}
