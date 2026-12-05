import { list, listHeads, read, saveRecord, saveRecords, watchLibraryChanges } from './local.js';
import { accountLabel, createAccountDialog } from './account.js';
import { attachmentBlob, identity, libraryId, phagiAvailable, phagiRequest, synchronize, watchAccountChange } from './cloud.js';
import { resetPhagiSync, syncPhagi } from './phagi.js';
import { catalog, destinations, effectiveParents, subtree } from './catalog.js';
import { createLibraryView } from './library.js';
import { createLibraryActions, folderColors } from './library-actions.js';
import { createWriteQueue } from './write-queue.js';
import { createTransfer } from './transfer.js';
import { incomingBackupFile } from './backup.js';
import { showSyncCenter } from './sync-center.js';
import { ensureOfflinePdf, openOfflineLibrary } from './offline-library.js';
import { isPythonNotebook, newPythonNotebook, newPythonCell, readIpynbFile } from './python-notebook.js';
import { pythonWorkspace } from './python-workspace.js';
import { insertNotebookPdf, mountNotebook } from './notebook.js';
import { mountBoard } from './board.js';
import { readingPlace } from './reading-place.js';
import { courseProgressPanel, rememberCourseReading, savedCourseCell } from './course-progress.js';
import { $, choose, labelled, message, report, select } from './ui.js';
import { clipboardFiles, readClipboardFiles } from './clipboard.js';
import { boardFilesWithPositions, boardFileWidth, describeFile, openMedia } from './media.js';
import { button, element, markdown, noteReferences, textEditor } from './text.js';
import { studentEdition } from './config.js';
import { nativeUpdates } from './update.js';
import { createPenButton, defaultPenButton } from './pen-button.js';
import { createUtilities } from './utilities.js';
import { exportAttachmentPdf, exportNotesPdf, savePdf } from './pdf-export.js';
import { recognizeInk, searchText } from './note-search.js';
import { openSearchDialog } from './search-dialog.js';

const kinds = {
  folder: ['▤', 'Папка', 'Папка для конспектов'],
  pages: ['▧', 'Тетрадь', 'Страницы с вертикальной прокруткой'],
  board: ['⊞', 'Доска', 'Бесконечное поле для схем'],
  python: ['</>', 'Python-блокнот', 'Код, данные и графики'],
  text: ['¶', 'Текстовый конспект', 'Набор с клавиатуры, формулы и ссылки'],
};
const layouts = { grid: 'Клетка', dots: 'Точка', lines: 'Линейка', blank: 'Чистый лист' };
const tools = { pen: 'Перо', highlight: 'Маркер', erase: 'Ластик', lasso: 'Лассо', text: 'Текст', hand: 'Рука', line: 'Линия', rect: 'Прямоугольник', ellipse: 'Эллипс' };
const blank = () => ({ id: crypto.randomUUID(), strokes: [], texts: [] });
// Surface mark states are immutable; detach the mutable attachment wrapper only.
const attachmentSnapshot = file => ({ ...file, marks: { ...file.marks }, ...(file.boardPosition ? { boardPosition: { ...file.boardPosition } } : {}) });
const preferenceKey = 'biovision-notes-pen';
const themes = { system: 'Как в системе', white: 'Белая', gray: 'Серая', warm: 'Тёплая белая', violet: 'Тёмно-фиолетовая', green: 'Тёмно-зелёная', black: 'Чёрная' };
const appVersion = { name: '1.1.2', code: 19 };
const darkMode = matchMedia('(prefers-color-scheme: dark)');
let existingPrefs = {};
try { existingPrefs = JSON.parse(localStorage.getItem(preferenceKey)) || {}; } catch { /* Use defaults for unreadable preferences. */ }

const prefs = {
  tool: 'pen', color: matchMedia('(prefers-color-scheme: dark)').matches ? '#eee9ff' : '#28223c',
  width: 3, textPt: 12, finger: studentEdition, theme: 'system', holdShapes: true,
  autoColor: !existingPrefs.color || ['#28223c', '#eee9ff'].includes(existingPrefs.color),
  ...existingPrefs,
  penButtonsVersion: 2,
};
if (!existingPrefs.penButtonsVersion && prefs.tool === 'lasso') prefs.tool = 'pen';
let scope = libraryId();
let accountGeneration = 0;
let loadingLibrary = false;
let items = [];
let current;
let folder = null;
let attachmentId = null;
let boardFileId = null;
let focusBoardFile = false;
let moreInkTools = false;
let editor = new AbortController();
let syncRequest;
let syncError = '';
let repeatRefresh = false;
const contacts = new Set();
let composing = false;
let syncTimer;
let back = [], forward = [];
let selectedStrokes = [];
let recognizedText;
let shapeSelection;
let failedWrite = false;
let surfaces = [];
let notebook;
const pythonTabs = new Map();
let selectedText;
let documentText;
let objectClipboard;
let selectionHost;
const tabPositions = new Map();
let tabIds = [], tabStamp;
let pdfPage = 1;
const utilities = createUtilities($('utilities'), $('timer-chip'), message);
let fullscreen = false;

const buttonSettings = () => ({ ...defaultPenButton, ...prefs.penButton });
const holdActions = { none: 'Без действия', pen: 'Перо', erase: 'Ластик', highlight: 'Маркер', lasso: 'Лассо' };
const pressActions = { ...holdActions, text: 'Текст', newText: 'Новое текстовое поле', undo: 'Отменить', redo: 'Повторить' };
let gestureTool;
let penSettingsDraft;
const baseTool = () => gestureTool ?? prefs.tool;
const penButton = createPenButton({
  settings: () => penSettingsDraft ?? buttonSettings(),
  enabled: () => Boolean(penSettingsDraft || current && surfaces.length && !$('dialog').open),
  changed: updateToolButtons,
  activate(action, gesture) {
    if (penSettingsDraft) {
      $('pen-button-status').textContent = (gesture === 'double' ? 'Двойное нажатие' : 'Короткое нажатие') + ' → ' + pressActions[action];
      return;
    }
    if (action === 'undo' || action === 'redo') { history(action === 'redo'); return; }
    if (action === 'newText') { addTextBlock(); return; }
    if (!tools[action]) return;
    const previous = baseTool();
    gestureTool = gestureTool === action ? undefined : action;
    if (previous === 'lasso' && baseTool() !== 'lasso') surfaces.forEach(surface => surface.deselect());
    updateToolButtons();
  },
});

function chooseTool(tool) {
  if (baseTool() === 'lasso' && tool !== 'lasso') surfaces.forEach(surface => surface.deselect());
  gestureTool = undefined;
  prefs.tool = tool;
  remember();
  updateToolButtons();
}

function updateToolButtons() {
  const held = penButton.held();
  const effective = held === 'none' ? baseTool() : held;
  for (const control of document.querySelectorAll('[data-ink-tool]')) {
    control.setAttribute('aria-pressed', String(control.dataset.inkTool === effective));
  }
  $('content').classList.toggle('lasso-mode', effective === 'lasso');
  const status = $('pen-button-status');
  if (status) status.textContent = penButton.isPressed()
    ? 'Кнопка нажата → ' + holdActions[held] : 'Кнопка отпущена';
}

window.notesPenButton = (down, contact, canceled, time, source) => {
  penButton.input(down, contact, canceled, time);
  const diagnostic = $('pen-button-signal');
  const channel = { button: 'событие кнопки', touch: 'касание', hover: 'наведение' }[source];
  if (diagnostic && channel) {
    diagnostic.textContent = 'Сигнал Android · ' + channel + ' · ' + (down ? 'нажата' : 'отпущена');
  }
};

function sideTool(event, contactStart = false) {
  if (event.pointerType !== 'pen') return baseTool();
  const bridge = window.NotesAndroid;
  const pointerButton = Boolean(event.buttons & 2) || event.button === 2;
  // The Android bridge is synchronous. Query once at contact start; button
  // changes during writing arrive through notesPenButton without blocking input.
  const held = pointerButton || (contactStart && bridge?.penButtonPressed ? bridge.penButtonPressed() : penButton.isPressed());
  if (held) {
    const tool = buttonSettings().hold;
    return tool === 'none' ? baseTool() : tool;
  }
  if (event.button === 5 || event.buttons & 32) return 'erase';
  return baseTool();
}

function applyTheme() {
  document.documentElement.dataset.theme = prefs.theme === 'system' ? (darkMode.matches ? 'violet' : 'white') : prefs.theme;
  if (prefs.autoColor) prefs.color = getComputedStyle(document.documentElement).getPropertyValue('--ink').trim();
  if ($('pen-color')) $('pen-color').value = prefs.color;
}
function remember() {
  try { localStorage.setItem(preferenceKey, JSON.stringify(prefs)); } catch { /* Preferences remain available in memory. */ }
  $('content').classList.toggle('finger', prefs.finger);
  const focus = Boolean(current && prefs.focusMode);
  $('app').classList.toggle('focus-mode', focus);
  $('focus-mode').setAttribute('aria-pressed', String(focus));
  $('focus-mode').setAttribute('aria-label', focus ? 'Вернуть библиотеку' : 'Скрыть библиотеку');
  $('focus-mode').title = focus ? 'Вернуть библиотеку' : 'Скрыть библиотеку';
}

function updateFullscreen(active) {
  fullscreen = Boolean(active);
  const control = $('fullscreen');
  control.hidden = !current && !fullscreen;
  control.setAttribute('aria-pressed', String(fullscreen));
  control.title = fullscreen ? 'Выйти из полного экрана' : 'Полный экран';
  control.setAttribute('aria-label', control.title);
  $('app').classList.toggle('fullscreen', fullscreen);
  $('app').classList.remove('library-open');
}
window.notesFullscreenChanged = updateFullscreen;
document.addEventListener('fullscreenchange', () => updateFullscreen(Boolean(document.fullscreenElement)));

async function setFullscreen(active) {
  if (window.NotesAndroid?.setFullscreen) { window.NotesAndroid.setFullscreen(active); return; }
  if (window.webkit?.messageHandlers?.notesFullscreen) {
    window.webkit.messageHandlers.notesFullscreen.postMessage(active);
    return;
  }
  try {
    if (active) {
      await document.documentElement.requestFullscreen();
    } else if (document.fullscreenElement) {
      await document.exitFullscreen();
    } else updateFullscreen(false);
  } catch {
    updateFullscreen(active);
    if (active) message('Этот браузер оставляет свою панель на экране.');
  }
}

function numberControl(id, title, value, min, max, step, change) {
  const field = element('input');
  field.type = 'number';
  field.id = id;
  field.min = min;
  field.max = max;
  field.step = step;
  field.value = value;
  field.setAttribute('aria-label', title);
  field.onchange = () => {
    const number = field.valueAsNumber;
    const next = Number.isFinite(number) ? Math.min(max, Math.max(min, number)) : Number(value);
    change(next);
    field.value = next;
  };
  const label = labelled(title, field);
  label.className = 'tool-number';
  return label;
}

function addTextBlock() {
  const host = $('content').getBoundingClientRect();
  const visibleSurface = surfaces.map(surface => {
    const rect = surface.host.getBoundingClientRect();
    return { surface, size: Math.max(0, Math.min(rect.bottom, host.bottom) - Math.max(rect.top, host.top)) };
  }).sort((a, b) => b.size - a.size)[0];
  if (!visibleSurface) return;
  const rect = visibleSurface.surface.host.getBoundingClientRect();
  const top = Math.max(rect.top, host.top);
  const bottom = Math.min(rect.bottom, host.bottom);
  visibleSurface.surface.addTextNear(rect.left + Math.min(rect.width * .18, 115), top + Math.min((bottom - top) * .28, 140));
}

function setTextSize(pt) {
  pt = Math.min(96, Math.max(6, pt));
  if (selectedText) selectedText.edit({ pt });
  else if (documentText) documentText(pt);
  else { prefs.textPt = pt; remember(); }
  if ($('text-pt')) $('text-pt').value = pt;
}

function textControls(bar, pt, withWidth) {
  bar.append(numberControl('text-pt', 'Текст, pt', pt, 6, 96, 1, setTextSize));
  if (withWidth) {
    const width = numberControl('text-width', 'Ширина поля', 250, 48, 2200, 1, value => {
      selectedText?.edit({ width: value });
      queueMicrotask(() => { if ($('text-width') && selectedText) $('text-width').value = selectedText.width; });
    });
    width.querySelector('input').disabled = true;
    bar.append(width);
  }
}

function schedule(delay = 1200) {
  clearTimeout(syncTimer);
  if (identity() && navigator.onLine) syncTimer = setTimeout(runSync, delay);
}

const writer = createWriteQueue((status, error) => {
  failedWrite = status === 'failed';
  const badge = $('sync');
  if (failedWrite) {
    badge.textContent = 'Ошибка сохранения · повторить';
    report(error);
  } else if (status === 'writing') {
    badge.textContent = 'Сохранение…';
  } else {
    badge.textContent = identity() ? 'Сохранено локально' : 'Сохранено на устройстве';
    schedule();
  }
});

function nextRecord(item, data) {
  return { ...item, library: scope, data, modified: Date.now(), deleted: false,
    operation: crypto.randomUUID(), pending: scope !== 'local' };
}

function replaceRecord(next) {
  const index = items.findIndex(entry => entry.id === next.id);
  if (index === -1) items.push(next);
  else items[index] = next;
  if (current?.id === next.id) current = next;
  if (current?.data.notebookMetadata?.polyaMap && !coursePanelFrame) {
    coursePanelFrame = requestAnimationFrame(() => { coursePanelFrame = 0; refreshCoursePanel(); });
  }
}

function save(data, { file, item = current } = {}) {
  const next = nextRecord(item, data);
  replaceRecord(next);
  return writer.add(async () => {
    const saved = await saveRecord(item, next, file);
    const head = items.find(entry => entry.id === next.id);
    if (scope === next.library && head?.operation === next.operation) {
      if (saved.operation !== next.operation) requestRefresh();
      else replaceRecord(saved);
    }
    return saved;
  });
}

async function batch(records, transform) {
  const changes = records.map(base => ({ base, next: nextRecord(base, transform(base.data)) }));
  if (!changes.length) return;
  await writer.add(() => saveRecords(changes));
}

function mutate(data, history = true, file) {
  if (!current) return;
  if (history) { back.push(current.data); if (back.length > 40) back.shift(); forward = []; }
  const committed = save(data, { file });
  updateUndo();
  return committed;
}

function history(redo = false) {
  const [source, target] = redo ? [forward, back] : [back, forward];
  if (!current || !source.length) return;
  target.push(current.data);
  const field = document.activeElement;
  const id = field?.dataset.textId;
  const mindId = field?.dataset.mindEditor;
  const textDocument = field?.matches('.text-note textarea');
  const cursor = field?.selectionStart;
  const scrollTop = $('content').scrollTop;
  const snapshot = { ...source.pop() };
  for (const key of ['parent', 'favorite', 'tags', 'resume', 'trashedAt', 'phagi']) {
    if (Object.hasOwn(current.data, key)) snapshot[key] = current.data[key];
    else delete snapshot[key];
  }
  save(snapshot);
  if (isPythonNotebook(snapshot) && pythonTabs.has(current.id) && !attachmentId) {
    pythonTabs.get(current.id).editor.refresh();
    updateUndo();
    return;
  }
  render();
  $('content').scrollTop = scrollTop;
  const focused = id ? $('content').querySelector('[data-text-id="' + id + '"]')
    : mindId ? $('content').querySelector('[data-mind-editor="' + CSS.escape(mindId) + '"]')
      : textDocument ? $('content').querySelector('.text-note textarea') : null;
  if (focused) { focused.focus({ preventScroll: true }); focused.setSelectionRange?.(cursor, cursor); }
}

function updateUndo() {
  if ($('undo')) $('undo').disabled = !back.length;
  if ($('redo')) $('redo').disabled = !forward.length;
}

const visible = () => catalog(items).active;
const actions = createLibraryActions({
  state: () => ({ ...catalog(items), scope }), batch, refresh: () => refreshRecords(true),
});
const transfer = createTransfer({
  getScope: () => scope, titleOf: id => visible().find(item => item.id === id)?.data.title,
  settle: writer.flush, refresh: () => refreshRecords(true), queue: writer.add,
});
const account = createAccountDialog({ changeAccount, settle: writer.flush, syncCenter, offerLocalCopy: transfer.offerLocalCopy });
const libraryView = createLibraryView({
  content: $('content'), tree: $('tree'), open, create: createDialog, more, remember,
  getState() {
    const { active, trash } = catalog(items);
    return { records: active, trashed: trash, folder, current, scope, prefs };
  },
  ...actions, backup: transfer.transfers, importFolder: studentEdition ? transfer.importFolder : undefined, resume: item => open(item.id, { target: item.data.resume?.target }),
});
function renderLibrary() { libraryView.sidebar(); }
function welcome() { libraryView.workspace(); }

async function preload(item, owner) {
  if (!identity() || !navigator.onLine) return;
  for (const file of item.data.attachments ?? []) {
    if (owner !== scope) return;
    try {
      await attachmentBlob(owner, file.id, file);
      if (file.mime === 'application/pdf') {
        await ensureOfflinePdf();
      }
    } catch (error) {
      if (!await read('files', owner, file.id)) message('Не удалось сохранить для офлайн: ' + file.name);
      else if (file.mime === 'application/pdf') message('Просмотр PDF офлайн ещё не подготовлен');
    }
  }
}

const tabsKey = () => 'biovision-notes-tabs:' + scope;

function loadTabs() {
  try {
    const saved = JSON.parse(localStorage.getItem(tabsKey()));
    tabIds = Array.isArray(saved?.ids) ? [...new Set(saved.ids)] : [];
    return saved?.active;
  } catch { tabIds = []; }
}

function renderTabs() {
  const nav = $('note-tabs');
  const byId = new Map(visible().filter(item => item.data.kind !== 'folder').map(item => [item.id, item]));
  tabIds = tabIds.filter(id => byId.has(id));
  for (const [id, session] of pythonTabs) if (!tabIds.includes(id) || !isPythonNotebook(byId.get(id)?.data)) {
    session.close();
    pythonTabs.delete(id);
  }
  const stamp = JSON.stringify([scope, current?.id, ...tabIds.map(id => [id, byId.get(id).data.title])]);
  if (tabStamp === stamp) return;
  tabStamp = stamp;
  nav.replaceChildren();
  nav.hidden = !tabIds.length;
  for (const id of tabIds) {
    const item = byId.get(id), active = id === current?.id;
    const tab = element('div', undefined, 'note-tab');
    const pick = button(kinds[isPythonNotebook(item.data) ? 'python' : item.data.kind][0] + ' ' + item.data.title, () => open(id));
    pick.title = item.data.title;
    if (active) pick.setAttribute('aria-current', 'page');
    const dismiss = button('×', () => closeTab(id));
    dismiss.setAttribute('aria-label', 'Закрыть вкладку «' + item.data.title + '»');
    tab.append(pick, dismiss);
    nav.append(tab);
    if (active && (tab.offsetLeft < nav.scrollLeft || tab.offsetLeft + tab.offsetWidth > nav.scrollLeft + nav.clientWidth)) {
      nav.scrollLeft = tab.offsetLeft - 8;
    }
  }
  if (loadingLibrary) return;
  try { localStorage.setItem(tabsKey(), JSON.stringify({ ids: tabIds, active: current?.id ?? null })); } catch { /* Tabs still work in memory. */ }
}

function closeTab(id) {
  const index = tabIds.indexOf(id);
  tabIds = tabIds.filter(tab => tab !== id);
  if (current?.id === id) open(tabIds[Math.min(index, tabIds.length - 1)] ?? folder);
  else renderTabs();
  tabPositions.delete(id);
  $('note-tabs').querySelector('[aria-current]')?.focus({ preventScroll: true });
}

let coursePanelFrame = 0;
function rememberCoursePosition() {
  if (current && !attachmentId) rememberCourseReading(scope, current, $('content'), pythonTabs.get(current.id)?.editor.selection());
}

let courseScrollTimer = 0;
$('content').addEventListener('scroll', () => {
  if (!current?.data.notebookMetadata?.polyaUnitId && !current?.data.notebookMetadata?.polyaUniversityWork) return;
  if (courseScrollTimer) return;
  const note = current.id, owner = scope;
  courseScrollTimer = setTimeout(() => {
    courseScrollTimer = 0;
    if (scope === owner && current?.id === note) rememberCourseReading(scope, current, $('content'), null);
  }, 250);
}, { passive: true });

function open(id, { replace = false, target } = {}) {
  const records = visible();
  const item = records.find(entry => entry.id === id);
  if (id && !item) {
    message('Заметка не найдена на этом устройстве');
    if (replace) open(null, { replace: true });
    return;
  }
  if (current && item?.id === current.id && !target && !replace) return;
  if (current && current.id !== item?.id) {
    clearTimeout(courseScrollTimer); courseScrollTimer = 0;
    rememberCoursePosition();
  }
  if (current) tabPositions.set(current.id, { operation: current.operation, attachmentId, boardFileId, pdfPage, back, forward,
    scroll: [$('content').scrollLeft, $('content').scrollTop] });
  if (item?.data.kind === 'folder') { folder = item.id; current = null; }
  else { current = item; folder = item ? effectiveParents(records).get(item.id) : null; }
  if (current && !tabIds.includes(current.id)) tabIds.push(current.id);
  const previous = current ? tabPositions.get(current.id) : undefined;
  if (previous && previous.operation !== current.operation) { previous.back = []; previous.forward = []; }
  attachmentId = target ? target.file ?? null : previous?.attachmentId ?? null;
  boardFileId = target ? target.file ?? null : previous?.boardFileId ?? null;
  pdfPage = target?.pdfPage ?? previous?.pdfPage ?? 1;
  focusBoardFile = false;
  back = previous?.back ?? [];
  forward = previous?.forward ?? [];
  const hash = item ? '#note=' + item.id : location.pathname + location.search;
  if (replace) window.history.replaceState(null, '', hash);
  else if ((item ? hash : '') !== location.hash) window.history.pushState(null, '', hash);
  $('app').classList.remove('library-open');
  render();
  if (target) revealSearchResult(target);
  else if (previous?.scroll) $('content').scrollTo(...previous.scroll);
  else if (replace) {
    const cell = savedCourseCell(scope, current);
    if (cell) revealSearchResult({ cell, read: true });
  }
  if (item) void preload(item, scope);
}

async function create(kind, title, paper, color, imported) {
  if (studentEdition && kind === 'python') return;
  const item = { id: crypto.randomUUID(), library: scope, revision: 0 };
  const data = kind === 'python' ? { ...(imported || newPythonNotebook()), title, parent: folder }
    : { kind, title, parent: folder, paper };
  if (kind === 'pages' || kind === 'board') data.pages = [blank()];
  if (kind === 'text') data.body = '';
  if (kind !== 'folder') data.attachments = [];
  else data.color = color;
  await save(data, { item });
  if (scope !== item.library) return;
  open(item.id);
  if (kind === 'text') $('content').querySelector('textarea')?.focus();
}

function createDialog(defaultKind = 'pages') {
  if (studentEdition && defaultKind === 'python') defaultKind = 'pages';
  choose('Новая заметка или папка', (dialog, close, signal) => {
    const form = element('form');
    const available = Object.entries(kinds).filter(([key]) => !studentEdition || key !== 'python');
    const kind = select(Object.fromEntries(available.map(([key, value]) => [key, value[1]])), defaultKind, 'Тип');
    const title = element('input');
    title.placeholder = 'Название';
    title.maxLength = 150;
    title.required = true;
    const paper = select(layouts, 'dots', 'Разметка');
    const pattern = labelled('Разметка', paper);
    const color = select(folderColors, 'violet', 'Цвет папки');
    const folderColor = labelled('Цвет папки', color);
    const importButton = button('Открыть .ipynb или .py…', () => pickPythonFile(close, signal));
    const toggle = () => {
      importButton.hidden = kind.value !== 'python';
      pattern.hidden = !['board', 'pages'].includes(kind.value);
      folderColor.hidden = kind.value !== 'folder';
    };
    kind.addEventListener('change', toggle);
    toggle();
    const actions = element('div', undefined, 'dialog-actions');
    const submit = element('button', 'Создать', 'primary');
    submit.type = 'submit';
    actions.append(button('Отмена', close), submit);
    form.append(labelled('Тип', kind), labelled('Название', title), pattern, folderColor, importButton, actions);
    form.onsubmit = async event => {
      event.preventDefault();
      if (!title.value.trim()) return;
      submit.disabled = true;
      try { await create(kind.value, title.value.trim(), paper.value, color.value); close(); }
      catch (error) { report(error); submit.disabled = false; }
    };
    dialog.append(form);
    title.focus();
  });
}

function pickPythonFile(onImported, signal) {
  const owner = scope, generation = accountGeneration, parent = folder, initialNote = current?.id;
  const stillHere = () => !signal?.aborted && owner === scope && generation === accountGeneration &&
    folder === parent && current?.id === initialNote;
  const picker = element('input');
  picker.type = 'file';
  picker.accept = '.ipynb,.py,application/x-ipynb+json,text/x-python,application/json,application/octet-stream';
  picker.onchange = async () => {
    const [file] = picker.files;
    if (!file || !stillHere()) return;
    try {
      if (file.size > 50 * 1024 * 1024) throw new Error('Файл больше 50 МиБ');
      const data = /\.py$/i.test(file.name)
        ? { ...newPythonNotebook(), cells: [newPythonCell('code', await file.text())] }
        : await readIpynbFile(file);
      if (!stillHere()) return;
      const title = file.name.replace(/\.(ipynb|py)$/i, '').slice(0, 150) || 'Python-блокнот';
      await create('python', title, undefined, undefined, data);
      onImported?.();
    } catch (error) { report(error); }
  };
  picker.click();
}

function refreshCoursePanel() {
  const root = $('content');
  const previous = root.querySelector(':scope > .course-progress');
  if (attachmentId || !current?.data.notebookMetadata?.polyaMap) { previous?.remove(); return; }
  const panel = courseProgressPanel(current, visible(), scope, (id, cell) => open(id, { target: { cell, read: true } }));
  if (previous && panel) previous.replaceWith(panel);
  else if (panel) root.prepend(panel);
  else previous?.remove();
}

function displayPython(root) {
  const id = current.id, owner = scope;
  let mounted = pythonTabs.get(id);
  if (!mounted) {
    const getItem = () => scope === owner && items.find(row => row.id === id);
    const update = (patch, history = true, file) => {
      const item = getItem();
      if (!item || !pythonTabs.has(id) || item.data.trashedAt || item.deleted) return;
      const data = { ...item.data, ...patch };
      if (current?.id === id) return mutate(data, history, file);
      return save(data, { item, file });
    };
    mounted = pythonWorkspace({ getItem, update, importNotebook: () => pickPythonFile(), openNote: open,
      readAttachment: (key, file, signal) => attachmentBlob(owner, key, file, { signal }), askLink: askWebLink });
    pythonTabs.set(id, mounted);
  }
  root.append(mounted.root);
  mounted.editor.refresh();
  refreshCoursePanel();
}

function fileBar() {
  const bar = element('div', undefined, 'attachments');
  for (const item of current.data.attachments ?? []) {
    if (item.pythonFile && !studentEdition) continue;
    const control = button(item.name, () => { attachmentId = item.id; pdfPage = 1; render(); });
    control.dataset.attachment = item.id;
    control.setAttribute('aria-pressed', String(item.id === attachmentId));
    bar.append(control);
  }
  return bar;
}

function manageAttachments(note) {
  choose('Вложения', (dialog, close) => {
    const files = note.data.attachments?.filter(file => studentEdition || !file.pythonFile) ?? [];
    for (const file of files) {
      const row = element('div', undefined, 'attachment-management-row');
      row.append(element('span', file.name), button('Удалить', () => confirmAttachmentRemoval(note, file)));
      dialog.append(row);
    }
    dialog.append(button('Закрыть', close));
  });
}

function confirmAttachmentRemoval(note, file) {
  const owner = scope;
  choose('Удалить вложение?', (dialog, close, signal) => {
    const cancel = button('Отмена', close);
    const remove = button('Удалить', async () => {
      const latest = items.find(row => row.id === note.id && !row.deleted);
      if (scope !== owner || !latest || remove.disabled) return;
      const previous = latest.data.attachments ?? [];
      const attachments = previous.filter(entry => entry.id !== file.id);
      if (attachments.length === previous.length) { close(); return; }
      remove.disabled = cancel.disabled = true;
      try {
        const data = { ...latest.data, attachments };
        if (data.kind === 'pages') data.pages = data.pages.map(page => {
          if (page.pdf?.fileId !== file.id) return page;
          const { pdf, ...marks } = page;
          return { ...marks, paperSize: { width: 1000, height: pdf.height * 1000 / pdf.width } };
        });
        if (current?.id === latest.id) await mutate(data);
        else await save(data, { item: latest });
        if (scope !== owner) return;
        if (!signal.aborted) close();
        if (current?.id === latest.id) {
          if (attachmentId === file.id) { attachmentId = null; pdfPage = 1; }
          if (boardFileId === file.id) boardFileId = null;
          render();
        }
        message('Вложение удалено.');
      } catch (error) { report(error); }
      finally { remove.disabled = cancel.disabled = false; }
    });
    dialog.addEventListener('cancel', event => { if (remove.disabled) event.preventDefault(); }, { signal });
    dialog.append(element('p', file.name));
    if (note.data.pages?.some(page => page.pdf?.fileId === file.id)) {
      dialog.append(element('p', 'Фон PDF исчезнет. Рисунки и пометки останутся на листах.', 'muted'));
    }
    dialog.append(remove, cancel);
  });
}

function notePicker(title, records, onPick) {
  const active = visible();
  const folders = new Map(active.filter(item => item.data.kind === 'folder').map(item => [item.id, item]));
  const parents = effectiveParents(active);
  const paths = new Map();
  function location(parent) {
    if (paths.has(parent)) return paths.get(parent);
    const trail = [];
    let folder = folders.get(parent);
    while (folder) {
      trail.unshift(folder.data.title);
      folder = folders.get(parents.get(folder.id));
    }
    const label = trail.join(' › ') || 'Моя библиотека';
    paths.set(parent, label);
    return label;
  }
  choose(title, (dialog, close) => {
    const search = element('input');
    search.type = 'search';
    search.setAttribute('aria-label', 'Название заметки или папки');
    search.placeholder = 'Название заметки или папки';
    const list = element('div', undefined, 'search-results');
    const options = records.map(item => {
      const folder = location(parents.get(item.id));
      return { item, folder, terms: searchText(item.data.title + ' ' + folder) };
    });
    let limit = 60;
    function draw() {
      const query = searchText(search.value);
      const matches = options.filter(option => option.terms.includes(query));
      const choices = matches.slice(0, limit).map(({ item, folder }) => {
        const control = button('', () => { close(); onPick(item); });
        control.append(element('strong', item.data.title), element('small', folder, 'muted'));
        return control;
      });
      if (matches.length > limit) choices.push(button('Показать ещё', () => { limit += 60; draw(); }));
      list.replaceChildren(...choices);
      if (!matches.length) list.append(element('p', 'Заметок с таким названием нет.'));
    }
    search.oninput = () => { limit = 60; draw(); };
    search.onkeydown = event => { if (event.key === 'Enter' && !event.isComposing) list.querySelector('button')?.click(); };
    draw();
    dialog.append(search, list, button('Закрыть', close));
  });
}

function askWebLink(apply) {
  choose('Добавить ссылку', (dialog, close) => {
    const form = element('form');
    const address = element('input');
    address.type = 'url';
    address.required = true;
    address.placeholder = 'https://example.org';
    const submit = element('button', 'Вставить ссылку', 'primary');
    submit.type = 'submit';
    const actions = element('div', undefined, 'dialog-actions');
    actions.append(button('Отмена', close), submit);
    form.append(labelled('Адрес ссылки', address), actions);
    form.onsubmit = event => {
      event.preventDefault();
      address.setCustomValidity('');
      if (!apply(address.value)) {
        address.setCustomValidity('Укажи адрес, начинающийся с https:// или http://');
        address.reportValidity();
        return;
      }
      close();
    };
    address.oninput = () => address.setCustomValidity('');
    dialog.append(form);
  });
}

function insertLink(editor) {
  const notes = visible().filter(item => item.id !== current.id && item.data.kind !== 'folder');
  if (!notes.length) return message('Создай ещё одну заметку, чтобы вставить ссылку.');
  notePicker('Ссылка на заметку', notes, item => {
    editor.insert('[[' + item.id + '|' + item.data.title.replace(/[\]|\n]/g, ' ') + ']]');
  });
}

function showReferences(item) {
  const notes = visible().filter(({ data }) => isPythonNotebook(data)
    ? data.cells.some(cell => cell.cell_type === 'markdown' && noteReferences(cell.source).has(item.id))
    : data.kind === 'text' && noteReferences(data.body).has(item.id));
  if (!notes.length) return choose('Ссылки на эту заметку', (dialog, close) => {
    dialog.append(element('p', 'Пока ссылок нет. В текстовом конспекте нажми «Ссылка» и выбери эту заметку.'),
      button('Закрыть', close));
  });
  notePicker('Ссылки на эту заметку', notes, record => open(record.id));
}

function recognition() {
  choose('Распознать рукопись', (dialog, close) => {
    const info = element('p', 'Выбери язык рукописи. При первом запуске на Android понадобится скачать языковую модель.');
    const lang = select({ ru: 'Русский', en: 'English' }, 'ru', 'Язык');
    const field = element('input');
    field.placeholder = 'Распознанный текст';
    const result = recognizedText;
    const strokes = selectedStrokes;
    const run = button('Распознать', async () => {
      run.disabled = true;
      try { field.value = await recognizeInk(strokes.map(stroke => stroke.points.map(([x, y, , time]) => [x, y, time])), lang.value); }
      catch (error) { info.textContent = error.message; }
      finally { run.disabled = false; }
    });
    dialog.append(info, lang, run, field, button('Вставить', () => {
      if (field.value.trim()) { result?.(field.value.trim()); close(); }
    }, 'primary'), button('Закрыть', close));
  });
}

function searchLibrary() {
  openSearchDialog({ scope: () => scope, visible, getItem: id => visible().find(item => item.id === id),
    save, open, prefs, remember });
}

function revealSearchResult(target) {
  const signal = editor.signal, root = $('content');
  if (target.cell && current && isPythonNotebook(current.data)) {
    if (target.read) {
      const card = root.querySelector('[data-cell-id="' + CSS.escape(target.cell) + '"]');
      card?.classList.add('course-progress-target');
      card?.focus({ preventScroll: true });
      card?.scrollIntoView({ block: 'start', inline: 'nearest' });
      return;
    }
    const cell = current.data.cells.find(entry => entry.id === target.cell);
    if (cell) pythonTabs.get(current.id)?.editor.focusCell(cell.id, target.cursor ?? Math.max(0, searchText(cell.source).indexOf(target.query)));
    return;
  }
  const board = surfaces.find(surface => surface.host.classList.contains('board'));
  if (board && target.file) {
    const find = () => {
      const file = board.host.querySelector('.board-file[data-attachment="' + CSS.escape(target.file) + '"]');
      if (!file) return false;
      const sheet = target.pdfPage && file.querySelector('[data-page="' + target.pdfPage + '"]');
      if (target.pdfPage && !sheet) return false;
      board.focus(file.offsetLeft, file.offsetTop + (sheet?.offsetTop ?? 0), boardFileWidth);
      (sheet || file).classList.add('search-landing');
      return true;
    };
    if (!find()) {
      const observer = new MutationObserver(() => { if (find()) { clearTimeout(stop); observer.disconnect(); } });
      observer.observe(board.host, { subtree: true, childList: true });
      const stop = setTimeout(() => { observer.disconnect(); if (!signal.aborted) message('Страница PDF ещё не загрузилась'); }, 20000);
      signal.addEventListener('abort', () => { clearTimeout(stop); observer.disconnect(); }, { once: true });
    }
  } else if (board && Number.isFinite(target.x) && Number.isFinite(target.y)) {
    board.jump(target.x, target.y, target.zoom);
  } else if (!target.file && target.page) {
    const page = root.querySelector('[data-page-id="' + CSS.escape(target.page) + '"]');
    if (page) {
      notebook?.mount(page);
      const rect = page.getBoundingClientRect();
      root.scrollTop += rect.top - root.getBoundingClientRect().top + (target.y ?? 0) * rect.width / (Number(page.dataset.pageWidth) || 794) - 75;
      page.classList.add('search-landing');
    }
  }
  const field = target.text ? root.querySelector('.text-note textarea') : target.field && root.querySelector('[data-text-id="' + CSS.escape(target.field) + '"]');
  if (field) {
    if (Number.isInteger(target.cursor)) {
      const cursor = Math.max(0, Math.min((field.value ?? field.innerText).length, target.cursor));
      field.focus();
      field.setSelectionRange?.(cursor, cursor);
      return;
    }
    const start = searchText(field.value ?? field.innerText).indexOf(target.query);
    field.focus({ preventScroll: true });
    if (start >= 0) field.setSelectionRange?.(start, start + target.query.length);
  }
}

function inkControls(board, surface, withLayout, canPan = board || withLayout) {
  const bar = $('tools'), extra = $('extra-tools');
  if (!canPan && prefs.tool === 'hand') prefs.tool = 'pen';
  for (const key of ['pen', 'erase', 'highlight', 'lasso', 'text', 'hand', 'line', 'rect', 'ellipse']) {
    const label = tools[key];
    if (key === 'hand' && !canPan) continue;
    const control = button(label, () => {
      chooseTool(key);
      if (key === 'pen') {
        const panel = $('pen-quick');
        panel.hidden = !panel.hidden;
        control.setAttribute('aria-expanded', String(!panel.hidden));
      }
    });
    control.dataset.inkTool = key;
    if (key === 'pen') { control.setAttribute('aria-expanded', 'false'); control.setAttribute('aria-controls', 'pen-quick'); }
    if (['line', 'rect', 'ellipse'].includes(key)) extra.append(control);
    else bar.append(control);
  }
  const color = element('input');
  color.type = 'color';
  color.id = 'pen-color';
  color.value = prefs.color;
  color.setAttribute('aria-label', 'Цвет пера');
  color.onchange = () => { prefs.color = color.value; prefs.autoColor = false; remember(); };
  const width = numberControl('pen-width', 'Толщина пера', prefs.width, .5, 36, .1, value => { prefs.width = value; remember(); });
  const presets = element('div', undefined, 'pen-presets');
  presets.setAttribute('aria-label', 'Избранные перья');
  const colors = () => prefs.penPresets ?? [
    { color: '#5b55d0', width: 2 }, { color: '#238561', width: 3 }, { color: '#d25c54', width: 5 },
  ];
  function drawPresets() {
    presets.replaceChildren();
    for (const [index, item] of colors().entries()) {
      const control = button('', () => {
        prefs.color = color.value = item.color;
        prefs.width = width.querySelector('input').valueAsNumber = item.width;
        prefs.autoColor = false;
        chooseTool('pen');
        drawPresets();
        presets.children[index]?.focus();
      });
      control.title = 'Перо ' + (index + 1) + ' · ' + item.width;
      control.setAttribute('aria-label', control.title);
      const swatch = element('span', undefined, 'pen-swatch');
      swatch.style.setProperty('--swatch', item.color);
      swatch.style.setProperty('--tip', Math.min(8, item.width + 1) + 'px');
      control.append(swatch);
      presets.append(control);
    }
  }
  drawPresets();
  const quick = element('div', undefined, 'pen-quick');
  quick.id = 'pen-quick'; quick.hidden = true;
  quick.setAttribute('role', 'group'); quick.setAttribute('aria-label', 'Настройки пера');
  const step = delta => {
    prefs.width = Math.max(.5, Math.min(36, Math.round((prefs.width + delta) * 10) / 10));
    width.querySelector('input').value = prefs.width; remember();
  };
  const minus = button('−', () => step(-.1)); minus.setAttribute('aria-label', 'Уменьшить толщину пера на 0,1');
  const plus = button('+', () => step(.1)); plus.setAttribute('aria-label', 'Увеличить толщину пера на 0,1');
  quick.append(color, minus, width, plus);
  bar.querySelector('[data-ink-tool="pen"]').after(quick);
  bar.append(presets);
  const editPresets = button('Настроить перья', () => choose('Избранные перья', (dialog, close) => {
    const form = element('form');
    const fields = colors().map((item, i) => {
      const row = element('div', undefined, 'preset-field');
      const shade = element('input');
      shade.type = 'color'; shade.value = item.color;
      const size = element('input');
      size.type = 'number'; size.min = '.5'; size.max = '36'; size.step = '.1'; size.value = item.width; size.required = true;
      row.append(labelled('Цвет пера ' + (i + 1), shade), labelled('Толщина', size));
      form.append(row);
      return [shade, size];
    });
    const apply = element('button', 'Сохранить', 'primary');
    apply.type = 'submit';
    form.append(apply, button('Отмена', close));
    form.onsubmit = event => {
      event.preventDefault();
      prefs.penPresets = fields.map(([shade, size]) => ({ color: shade.value, width: size.valueAsNumber }));
      remember(); drawPresets(); close();
    };
    dialog.append(form);
  }));
  const finger = button('Рисовать пальцем', () => {
    prefs.finger = !prefs.finger;
    finger.setAttribute('aria-pressed', String(prefs.finger));
    remember();
  });
  finger.setAttribute('aria-pressed', String(prefs.finger));
  const recognize = button('Распознать', recognition);
  recognize.id = 'recognize';
  recognize.disabled = true;
  const straighten = button('Выровнять фигуру', () => shapeSelection?.());
  straighten.id = 'straighten';
  straighten.disabled = true;
  const paste = button('Вставить объекты', pasteObjects);
  paste.id = 'paste-objects';
  paste.disabled = !objectClipboard;
  const eraserMode = select({ stroke: 'Весь штрих', partial: 'Часть штриха', highlight: 'Только маркер' }, prefs.eraseMode ?? 'stroke', 'Режим ластика');
  eraserMode.onchange = () => { prefs.eraseMode = eraserMode.value; remember(); };
  extra.append(editPresets, labelled('Ластик', eraserMode), finger, recognize, straighten, paste);
  textControls(extra, prefs.textPt, true);
  const advanced = button('Дополнительно', () => {
    moreInkTools = !moreInkTools;
    extra.hidden = !moreInkTools;
    advanced.setAttribute('aria-expanded', String(moreInkTools));
  });
  advanced.setAttribute('aria-expanded', String(moreInkTools));
  extra.hidden = !moreInkTools;
  bar.append(advanced);
  if (withLayout) {
    const paper = select(layouts, current.data.paper, 'Разметка');
    paper.onchange = () => {
      mutate({ ...current.data, paper: paper.value });
      for (const node of $('content').querySelectorAll('.page:not(.pdf-paper),.board')) {
        node.classList.remove(...Object.keys(layouts));
        node.classList.add(paper.value);
      }
    };
    extra.append(paper, numberControl('grid-size', 'Шаг разметки', current.data.gridSize ?? 24, 8, 100, 1, value => {
      mutate({ ...current.data, gridSize: value });
      $('content').style.setProperty('--grid-size', value + 'px');
    }));
  }
  updateToolButtons();
  if (board) bar.append(button('−', () => surface.zoom(.8)), button('＋', () => surface.zoom(1.25)), button('Уместить', surface.fit));
}

function selectionActions(selection) {
  const menu = $('selection-actions');
  if (!selection) { menu.hidden = true; selectionHost = undefined; return; }
  const mode = selection.actions ? 'actions' : selection.paste ? 'paste' : 'selection';
  if (mode === 'selection' && !menu.hidden && menu.dataset.mode !== 'selection') return;
  if (selectionHost !== selection.host || menu.hidden || menu.dataset.mode !== mode) {
    const previous = surfaces.find(surface => surface.host === selectionHost && surface.host !== selection.host);
    previous?.deselect();
    menu.dataset.mode = mode;
    menu.replaceChildren(...(selection.actions?.map(([label, run]) => button(label, run)) ?? (selection.paste ? [button('Вставить', selection.paste)] :
      [button('Копировать', selection.copy), button('Вырезать', selection.cut), button('Дублировать', selection.duplicate), button('Удалить', selection.delete)])));
    selectionHost = selection.host;
  }
  const area = $('content').getBoundingClientRect();
  menu.hidden = selection.bottom < area.top || selection.top > area.bottom;
  if (menu.hidden) return;
  const width = menu.offsetWidth, height = menu.offsetHeight;
  const minX = Math.max(6, area.left + 5), maxX = Math.max(minX, area.right - width - 5);
  const left = Math.max(minX, Math.min(maxX, selection.x - width / 2));
  const preferred = selection.top - height - 8 >= area.top ? selection.top - height - 8 : selection.bottom + 8;
  const top = Math.max(area.top + 5, Math.min(area.bottom - height - 5, preferred));
  menu.style.left = left + 'px';
  menu.style.top = top + 'px';
}

function pasteObjects() {
  if (!objectClipboard) return;
  const area = $('content').getBoundingClientRect();
  const visible = surface => {
    const rect = surface.host.getBoundingClientRect();
    return Math.max(0, Math.min(rect.bottom, area.bottom) - Math.max(rect.top, area.top));
  };
  const target = surfaces.find(surface => surface.host === selectionHost) ??
    [...surfaces].sort((a, b) => visible(b) - visible(a))[0];
  if (target) { chooseTool('lasso'); target.paste(objectClipboard); }
}

let mindSelection;
let fileSelection;
const pasteNativeText = () => window.webkit?.messageHandlers?.notesClipboardText?.postMessage(null);
const activeMindNode = () => mindSelection?.note === current?.id && scope === mindSelection?.owner ? mindSelection.id : null;

function offerMindActions(x, y, paste, branch) {
  const host = $('content').querySelector('.board');
  if (!host) return;
  selectionActions(null);
  selectionActions({ host, x, top: y - 8, bottom: y + 8, paste() { selectionActions(null); paste(); } });
  $('selection-actions').append(button('Добавить ветку', () => { selectionActions(null); branch(); }));
}

function commonSurface() {
  return {
    settings: () => ({ ...prefs, tool: baseTool() }), signal: editor.signal,
    sideTool, askLink: askWebLink,
    showSelection: selectionActions,
    clipboard: {
      has: () => Boolean(objectClipboard),
      dismiss() {
        if ($('selection-actions').dataset.mode === 'paste') selectionActions(null);
      },
      offer(host, x, y, paste) {
        selectionActions({ host, x, top: y - 8, bottom: y + 8, paste() {
          selectionActions(null);
          void pasteMedia(null, null);
        } });
        if (objectClipboard) $('selection-actions').append(button('Вставить штрихи', () => {
          selectionActions(null); chooseTool('lasso'); paste(objectClipboard);
        }));
      },
      write(data, cut) {
      objectClipboard = structuredClone(data);
      if ($('paste-objects')) $('paste-objects').disabled = false;
      message((cut ? 'Вырезано. ' : 'Скопировано. ') + 'Зажми палец на листе или нажми ⌘V / Ctrl+V.');
    } },
    penContact: () => penButton.use(),
    notifyText(text) {
      selectedText = text;
      $('text-pt').value = text.pt;
      $('text-width').disabled = false;
      $('text-width').value = text.width;
    },
    notifySelection(strokes, insert, reshape) {
      selectedStrokes = strokes;
      recognizedText = insert;
      shapeSelection = reshape;
      if ($('recognize')) $('recognize').disabled = !strokes.length;
      if ($('straighten')) $('straighten').disabled = !strokes.length;
    },
  };
}

function render() {
  editor.abort();
  notebook = undefined;
  editor = new AbortController();
  selectedStrokes = [];
  recognizedText = null;
  shapeSelection = null;
  selectedText = documentText = undefined;
  surfaces = [];
  const root = $('content'), bar = $('tools'), extra = $('extra-tools');
  root.replaceChildren();
  root.style.setProperty('--source-height', '0px');
  bar.replaceChildren();
  extra.replaceChildren();
  extra.hidden = true;
  bar.hidden = !current;
  root.scrollTop = 0;
  root.style.setProperty('--grid-size', (current?.data.gridSize ?? 24) + 'px');
  $('title').hidden = !current;
  $('heading').hidden = Boolean(current);
  $('heading').textContent = 'Библиотека';
  $('back-to-folder').hidden = !current;
  $('more').hidden = !current;
  $('focus-mode').hidden = !current;
  $('fullscreen').hidden = !current && !fullscreen;
  if (!current && fullscreen) void setFullscreen(false);
  renderLibrary();
  renderTabs();
  remember();
  if (!current) { welcome(); return; }
  $('title').value = current.data.title;
  if (current.data.phagi) {
    const source = current.data.phagi;
    const banner = element('aside', undefined, 'phagi-source');
    banner.append(element('span', 'Фаги · ' + source.title));
    for (const url of source.links ?? []) {
      if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) continue;
      const link = element('a', url.includes('chatgpt.com') ? 'Исходный файл ↗' : 'Задание ↗');
      link.href = url; link.target = '_blank'; link.rel = 'noopener'; banner.append(link);
    }
    if (!current.data.attachments?.some(file => file.mime === 'application/pdf')) banner.append(element('small', 'Добавь PDF через «Прикрепить» и решай прямо на нём.'));
    if (source.taskId && phagiAvailable()) {
      const send = button(current.data.phagi.sentAt ? 'Отправить повторно' : 'Отправить в Фаги', () => void sendHomework(send));
      send.className = 'primary'; banner.append(send);
      if (source.sentAt) banner.append(element('small', 'Отправлено ' + new Date(source.sentAt).toLocaleString('ru-RU')));
    }
    root.append(banner);
    const observer = new ResizeObserver(() => root.style.setProperty('--source-height', banner.offsetHeight + 12 + 'px'));
    observer.observe(banner);
    editor.signal.addEventListener('abort', () => observer.disconnect(), { once: true });
  }
  const attachment = current.data.attachments?.find(item => item.id === attachmentId);
  const files = fileBar();
  if (files.childElementCount && (current.data.kind !== 'board' || attachment)) root.append(files);
  const undo = button('↶', () => history());
  const redo = button('↷', () => history(true));
  undo.id = 'undo'; redo.id = 'redo';
  undo.setAttribute('aria-label', 'Отменить');
  redo.setAttribute('aria-label', 'Повторить');
  const insertPdf = fileId => insertNotebookPdf({
    root, getData: () => current.data, library: scope, signal: editor.signal, mutate, blank, fileId,
    render() { attachmentId = null; pdfPage = 1; render(); },
  });
  const registerSheet = surface => {
    surfaces.push(surface);
    return () => { surfaces = surfaces.filter(item => item !== surface); };
  };
  if (attachment) {
    inkControls(false, null, false, attachment.mime === 'application/pdf');
    void openMedia(root, structuredClone(attachment), {
      library: scope, signal: editor.signal, surfaceOptions: commonSurface(), message,
      initialPage: pdfPage, onPage: value => { pdfPage = value; },
      close() { attachmentId = null; render(); },
      remove: () => confirmAttachmentRemoval(current, attachment),
      insert: current.data.kind === 'pages' ? () => insertPdf(attachment.id) : null,
      onSurface: registerSheet,
      onMark(updated, history) {
        mutate({ ...current.data, attachments: current.data.attachments.map(file => file.id === updated.id ? attachmentSnapshot(updated) : file) }, history);
      },
    });
  } else if (isPythonNotebook(current.data)) {
    bar.hidden = true;
    if (studentEdition) {
      const article = element('article', undefined, 'text-note');
      for (const cell of current.data.cells) {
        if (cell.cell_type === 'markdown') article.append(markdown(cell.source, open));
        else article.append(element('pre', cell.source));
      }
      root.append(article);
    } else displayPython(root);
    return;
  } else if (current.data.kind === 'text') {
    let lastEdit = 0;
    const field = textEditor(current.data.body, body => {
      const now = Date.now();
      mutate({ ...current.data, body }, now - lastEdit > 900);
      lastEdit = now;
    }, open, askWebLink);
    function updateSize(pt) { field.root.style.setProperty('--note-font', pt + 'pt'); }
    documentText = pt => {
      mutate({ ...current.data, textPt: pt });
      updateSize(pt);
    };
    const pt = current.data.textPt ?? 12;
    updateSize(pt);
    root.append(field.root);
    textControls(bar, pt, false);
    const fence = String.fromCharCode(96).repeat(3);
    const preview = button('Просмотр', () => {
      preview.textContent = field.toggle() ? 'Редактировать' : 'Просмотр';
    });
    bar.append(preview, button('Заголовок', () => field.insert('# ', '', 'Заголовок')),
      button('Список', () => field.insert('- ', '', 'Пункт')),
      button('Формула', () => field.insert('$', '$', 'x^2')),
      button('Код', () => field.insert(fence + '\n', '\n' + fence, 'код')),
      button('Таблица', () => field.insert('\n| Столбец 1 | Столбец 2 |\n| --- | --- |\n| Значение | Значение |\n')),
      button('Ссылка', () => insertLink(field)));
  } else if (current.data.kind === 'pages') {
    inkControls(false, null, true);
    notebook = mountNotebook({
      root, toolbar: bar, key: scope + ':' + current.id, getData: () => current.data, library: scope,
      options: commonSurface, signal: editor.signal, mutate, blank, render, attach: registerSheet,
    });
    if (current.data.attachments?.some(file => file.mime === 'application/pdf')) {
      bar.append(button('Вставить PDF в тетрадь', () => insertPdf()));
    }
  } else {
    const board = mountBoard({
      root, bar, scope, noteId: current.id, getData: () => current.data, commonSurface, signal: editor.signal, mutate,
      selectedFile: boardFileId, focusFile: focusBoardFile,
      pickFile(id) { boardFileId = id; },
      attach(surface) {
        surfaces.unshift(surface);
        return () => { surfaces = surfaces.filter(item => item !== surface); selectedText = undefined; };
      },
      tools: surface => inkControls(true, surface, true),
      mind: {
        selected: activeMindNode(),
        selection(id) { mindSelection = { note: current.id, owner: scope, id }; },
        paste: id => void pasteMedia(null, id),
        offer: offerMindActions, askLink: askWebLink,
        fileChooser(id) {
          fileSelection = { note: current.id, owner: scope, id };
          $('file-picker').click();
        },
        openFile(id) { attachmentId = id; pdfPage = 1; render(); },
        render,
      },
    });
    focusBoardFile = false;
    surfaces.push(board);
  }
  const attach = button('Прикрепить', () => { fileSelection = null; $('file-picker').click(); });
  const paste = button('Вставить', () => void pasteMedia(paste));
  paste.title = 'Вставить фото или файл из буфера обмена (⌘V / Ctrl+V)';
  bar.insertBefore(paste, bar.querySelector('[data-ink-tool="highlight"]') ?? bar.firstChild);
  bar.append(attach, button('PDF', () => void exportPdf(current)), undo, redo);
  updateUndo();
}

let exportingPdf = false;
async function exportPdf(item = null) {
  if (exportingPdf) { message('PDF уже готовится…'); return; }
  exportingPdf = true;
  const library = scope;
  try {
    await writer.flush();
    if (scope !== library) return;
    const all = visible();
    const chosen = item ? subtree(all, item.id) : all;
    const notes = structuredClone(chosen.filter(entry => entry.data.kind !== 'folder'));
    if (!notes.length) throw new Error('Нет заметок для экспорта.');
    const bytes = await exportNotesPdf(notes, library, status => message('Создание PDF · ' + status));
    if (scope !== library) return;
    const filename = (item?.data.title ?? 'Поля - все заметки').replace(/[\\/:*?"<>|]/g, '_') + '.pdf';
    await savePdf(bytes, filename);
    message(window.NotesAndroid?.beginPdfExport ? 'Выбери, куда сохранить PDF.' : 'PDF готов.');
  } catch (error) { message('Не удалось экспортировать PDF: ' + error.message); }
  finally { exportingPdf = false; }
}
window.notesPdfSaved = error => message(error || 'PDF сохранён.');

const sendingHomework = new Set();
async function sendHomework(control, chosen) {
  const note = current, owner = scope;
  if (!note?.data.phagi?.taskId || !phagiAvailable() || sendingHomework.has(note.id)) return;
  const files = boardFilesWithPositions(note.data.attachments ?? []).filter(file => file.mime === 'application/pdf');
  if (!files.length) return message('Сначала прикрепи PDF с заданием.');
  if (files.length > 1 && !chosen) {
    choose('Какой PDF отправить?', (dialog, close) => {
      for (const file of files) dialog.append(button(file.name, () => { close(); void sendHomework(control, file.id); }));
    });
    return;
  }
  const file = files.find(file => file.id === chosen) ?? files[0];
  sendingHomework.add(note.id); control.disabled = true;
  try {
    if (!navigator.onLine) throw new Error('Для отправки подключись к интернету. Решение сохранено на устройстве.');
    await writer.flush();
    message('Готовлю PDF с решением…');
    const bytes = await exportAttachmentPdf(note.data, file, owner);
    if (scope !== owner) throw new Error('Аккаунт изменился. Отправка остановлена.');
    if (bytes.length > 20 * 1024 * 1024) throw new Error('PDF больше 20 МиБ — это лимит Фагов.');
    message('Отправляю решение в Фаги…');
    const result = await phagiRequest(bytes, { type: 'application/pdf', query: '?task=' + encodeURIComponent(note.data.phagi.taskId) + '&operation=' + crypto.randomUUID() });
    if (scope !== owner) return;
    const latest = items.find(item => item.id === note.id);
    if (latest && !latest.deleted) await save({ ...latest.data, phagi: { ...latest.data.phagi, sentAt: result.at } }, { item: latest });
    message('Решение отправлено в ДЗ «' + note.data.phagi.title + '».');
    if (current?.id === note.id) render();
  } catch (error) { report(error); }
  finally { sendingHomework.delete(note.id); control.disabled = false; }
}

function more(item) {
  choose('Действия', (dialog, close) => {
    dialog.append(button('Экспорт в PDF', () => { close(); void exportPdf(item); }),
      button('Экспорт в .polya', () => transfer.transfers(item.id)));
    if (item.data.kind !== 'folder') {
      dialog.append(button('Ссылки на эту заметку', () => showReferences(item)));
      if (item.data.attachments?.some(file => studentEdition || !file.pythonFile)) {
        dialog.append(button('Вложения', () => manageAttachments(item)));
      }
    }
    if (current?.id === item.id) dialog.append(button('Инструменты', () => { close(); utilities.open(); }), button('Поиск по заметкам', searchLibrary));
    const form = element('form');
    const title = element('input');
    title.value = item.data.title;
    title.required = true;
    title.maxLength = 150;
    const choices = destinations([item], visible());
    const destination = select(choices, Object.hasOwn(choices, item.data.parent) ? item.data.parent : '', 'Переместить в папку');
    const controls = element('div', undefined, 'dialog-actions');
    const submit = element('button', 'Сохранить', 'primary');
    submit.type = 'submit';
    controls.append(button('Закрыть', close), submit);
    const color = select(folderColors, item.data.color ?? 'violet', 'Цвет папки');
    form.append(labelled('Название', title), labelled('Переместить в папку', destination));
    if (item.data.kind === 'folder') form.append(labelled('Цвет папки', color));
    form.append(controls);
    form.onsubmit = async event => {
      event.preventDefault();
      if (!title.value.trim()) return;
      try {
        const latest = items.find(entry => entry.id === item.id && !entry.deleted);
        if (!latest) { close(); return; }
        const parent = destination.value || null;
        if (!Object.hasOwn(destinations([latest], visible()), parent || '')) {
          return message('Выбери папку вне этой ветки');
        }
        const data = { ...latest.data, title: title.value.trim(), parent };
        if (latest.data.kind === 'folder') data.color = color.value;
        await save(data, { item: latest });
        if (current?.id === latest.id) folder = parent;
        close(); render();
      } catch (error) { report(error); }
    };
    dialog.append(form);
    const selectedFile = current?.id === item.id ? current.data.kind === 'board' ? boardFileId : attachmentId : null;
    const file = item.data.attachments?.find(entry => entry.id === selectedFile);
    if (file) dialog.append(button('Отсоединить вложение', () => confirmAttachmentRemoval(item, file)));
    dialog.append(button('Сохранить для офлайн', () => saveOffline(item.id)), button('Метки', () => actions.tag(item)));
    dialog.append(button(item.data.favorite ? 'Убрать из избранного' : 'В избранное', () => {
      close(); void actions.favorite(item);
    }));
    if (item.data.resume?.target) {
      dialog.append(button('Открыть отмеченное место', () => { close(); open(item.id, { target: item.data.resume.target }); }));
    }
    if (current?.id === item.id) {
      dialog.append(button(studentEdition ? 'Отметить место' : 'Отметить место для другого устройства', async () => {
        try {
          const place = readingPlace({ root: $('content'), item: current, attachmentId, pdfPage, surfaces,
            cellPlace: pythonTabs.get(current.id)?.editor.selection() });
          await save({ ...current.data, resume: { ...place, at: Date.now() } });
          close();
          message('Место сохранено · ' + place.label);
          schedule(0);
        } catch (error) { report(error); }
      }));
    }
    dialog.append(button('В корзину', () => actions.trash(item)));
  });
}

// Keep the editor intact while a stylus stroke or an IME composition is live.
// A finishing edit is merged against its actual base by the storage layer.
function requestRefresh() {
  if (repeatRefresh) return;
  repeatRefresh = true;
  queueMicrotask(resumeRefresh);
}
function resumeRefresh() {
  if (!repeatRefresh || contacts.size || composing) return;
  repeatRefresh = false;
  void refreshRecords().catch(report);
}
$('content').addEventListener('pointerdown', event => contacts.add(event.pointerId), true);
for (const name of ['pointerup', 'pointercancel']) {
  window.addEventListener(name, event => { contacts.delete(event.pointerId); queueMicrotask(resumeRefresh); }, true);
}
$('content').addEventListener('compositionstart', () => { composing = true; });
$('content').addEventListener('compositionend', () => { composing = false; queueMicrotask(resumeRefresh); });
window.addEventListener('blur', () => { contacts.clear(); resumeRefresh(); });
window.addEventListener('notes-db-blocked', () => message('Закрой другие вкладки «Полей», чтобы обновить хранилище.'));
watchAccountChange(() => { void changeAccount().catch(report); });
watchLibraryChanges(({ library }) => { if (library === scope) requestRefresh(); });

let refreshQueue = Promise.resolve();
function refreshRecords(force = false) {
  const next = refreshQueue.then(() => readLibraryChanges(force));
  refreshQueue = next.catch(() => {});
  return next;
}

async function readLibraryChanges(force) {
  if (loadingLibrary) return;
  const generation = accountGeneration;
  const owner = scope;
  await writer.flush();
  const token = writer.revision;
  const old = new Map(items.map(item => [item.id, item]));
  const heads = await listHeads(owner);
  const changedHeads = heads.filter(head => {
    const cached = old.get(head.id);
    return !cached || head.operation !== cached.operation || head.revision !== cached.revision ||
      head.pending !== Boolean(cached.pending) || head.deleted !== Boolean(cached.deleted) || head.modified !== cached.modified;
  });
  if (!force && !changedHeads.length && old.size === heads.length) return;
  const updates = new Map();
  for (let index = 0; index < changedHeads.length; index += 32) {
    const batch = changedHeads.slice(index, index + 32);
    const records = await Promise.all(batch.map(head => read('items', owner, head.id)));
    for (const item of records) if (item) updates.set(item.id, item);
  }
  const updated = heads.map(head => updates.get(head.id) || old.get(head.id)).filter(Boolean);
  if (generation !== accountGeneration) return;
  if (token !== writer.revision || contacts.size || composing) { requestRefresh(); return; }
  const changed = force || items.length !== updated.length ||
    [...updates.values()].some(item => old.get(item.id)?.operation !== item.operation || old.get(item.id)?.modified !== item.modified);
  items = updated;
  const active = visible();
  const previous = current;
  const selected = active.find(item => item.id === previous?.id);
  if (folder && !active.some(item => item.id === folder)) folder = null;
  if (previous && !selected) { open(folder, { replace: true }); return; }
  if (!changed) { if (selected) current = selected; return; }
  if (selected) {
    current = selected;
    folder = effectiveParents(active).get(selected.id);
    if (selected.operation !== previous.operation) {
      if (isPythonNotebook(selected.data) && !attachmentId && pythonTabs.has(selected.id)) {
        back = []; forward = [];
        if (document.activeElement !== $('title')) $('title').value = selected.data.title;
        pythonTabs.get(selected.id).editor.refresh();
        renderLibrary(); renderTabs();
        return;
      }
      const field = document.activeElement;
      const wasDocument = field?.matches('.text-note textarea');
      const cursor = wasDocument ? [field.selectionStart, field.selectionEnd] : null;
      const scroll = [$('content').scrollLeft, $('content').scrollTop];
      back = []; forward = [];
      render();
      if (cursor) {
        const replacement = $('content').querySelector('.text-note textarea');
        replacement?.focus({ preventScroll: true });
        replacement?.setSelectionRange(...cursor);
      }
      $('content').scrollTo(...scroll);
      return;
    }
  }
  renderLibrary(); renderTabs();
  if (!current) welcome();
}

const syncKey = () => 'polya-last-sync:' + scope;
function saveOffline(rootId = null) {
  openOfflineLibrary({ scope, getScope: () => scope, records: visible(), rootId });
}

function syncCenter() {
  showSyncCenter({ state: () => ({ scope, records: items, accountLabel: accountLabel(), online: navigator.onLine,
    lastSync: Number(localStorage.getItem(syncKey())), error: syncError }), sync: runSync, account,
    backup: transfer.transfers, copyLocal: transfer.copyLocal, offline: () => saveOffline() });
}

function runSync() {
  if (syncRequest) return syncRequest;
  const owner = scope;
  syncRequest = (async () => {
    await writer.flush();
    if (!identity() || owner !== scope) return;
    if (!navigator.onLine) { $('sync').textContent = 'Офлайн · сохранено локально'; return; }
    $('sync').textContent = 'Синхронизация…';
    let sourceError;
    try { await syncPhagi(owner); } catch (error) { sourceError = error; }
    const result = await synchronize(owner);
    if (owner !== scope) return;
    await refreshRecords();
    if (owner !== scope) return;
    if (result.conflicts) message('Правки с двух устройств сохранены отдельными версиями.');
    if (result.error || sourceError) throw result.error || sourceError;
    syncError = '';
    localStorage.setItem(syncKey(), Date.now());
    $('sync').textContent = items.some(item => item.pending) ? 'Ожидают отправки' : 'Синхронизировано';
    $('sync').title = 'Состояние библиотеки на устройствах';
  })().catch(error => {
    if (scope !== owner) return;
    syncError = error.message;
    if (!failedWrite) $('sync').textContent = 'Сохранено локально · повторим';
    $('sync').title = syncError;
  }).finally(() => { syncRequest = null; if (owner !== scope) schedule(0); });
  return syncRequest;
}

async function changeAccount(initialId) {
  rememberCoursePosition();
  const generation = ++accountGeneration;
  const owner = libraryId();
  loadingLibrary = true;
  $('app').inert = true;
  $('dialog').close();
  $('dialog').replaceChildren();
  clearTimeout(syncTimer);
  scope = owner;
  items = [];
  current = folder = null;
  back = []; forward = [];
  for (const session of pythonTabs.values()) session.close();
  pythonTabs.clear();
  tabPositions.clear();
  tabIds = [];
  tabStamp = undefined;
  objectClipboard = undefined;
  selectionActions(null);
  contacts.clear();
  composing = false;
  resetPhagiSync();
  syncError = '';
  $('account').textContent = accountLabel();
  $('sync').textContent = 'Загрузка библиотеки…';
  $('sync').title = '';
  $('title').value = '';
  message('');
  render();
  try {
    // Pending writes keep their original owners, even after an external sign-out.
    await writer.flush().catch(() => {});
    if (generation !== accountGeneration) return;
    const loaded = await list('items', owner);
    if (generation !== accountGeneration) return;
    items = loaded;
    const savedTab = loadTabs();
    const active = initialId || savedTab;
    loadingLibrary = false;
    $('sync').textContent = failedWrite ? 'Ошибка сохранения · повторить' : identity() ? 'Сохранено локально' : 'Локальная библиотека';
    open(visible().some(item => item.id === active) ? active : null, { replace: true });
    schedule(0);
  } finally {
    if (generation === accountGeneration) {
      loadingLibrary = false;
      $('app').inert = false;
    }
  }
}

$('new-item').onclick = () => createDialog();
$('query').onclick = searchLibrary;
$('export-library').onclick = () => void exportPdf();
$('back-to-folder').onclick = () => open(folder);
$('more').onclick = () => { if (current) more(current); };
$('account').onclick = account;
$('sync').onclick = () => {
  if (failedWrite) void writer.flush().catch(report);
  else syncCenter();
};
$('show-library').onclick = () => {
  prefs.focusMode = false;
  remember();
  $('app').classList.add('library-open');
};
$('focus-mode').onclick = () => {
  prefs.focusMode = !prefs.focusMode;
  $('app').classList.remove('library-open');
  remember();
};
$('fullscreen').onclick = () => void setFullscreen(!fullscreen);
$('hide-library').onclick = () => $('app').classList.remove('library-open');
$('title').onchange = () => {
  if (!current) return;
  const title = $('title').value.trim();
  if (title) { mutate({ ...current.data, title }); renderLibrary(); renderTabs(); }
  else $('title').value = current.data.title;
};
$('title').onkeydown = event => { if (event.key === 'Enter' && !event.isComposing) event.target.blur(); };

function boardInsertion(data, surface, dropPoint) {
  const { x, y, zoom, width, height } = surface.camera();
  const boardWidth = Math.max(128, Math.min(boardFileWidth, width - 48 / zoom));
  let left = x - boardWidth / 2;
  let top = y - Math.min(100, height / 3);
  if (dropPoint) {
    const rect = surface.host.getBoundingClientRect();
    left = x - width / 2 + (dropPoint.clientX - rect.left) * width / rect.width;
    top = y - height / 2 + (dropPoint.clientY - rect.top) * height / rect.height;
  }
  const gap = 28;
  const nodeIds = new Set((data.mindNodes ?? []).map(node => node.id));
  const attachments = data.attachments ?? [];
  const boardFiles = boardFilesWithPositions(attachments.filter(file => !nodeIds.has(file.mindNodeId)));
  const positioned = new Map(boardFiles.map(file => [file.id, file]));
  const panels = new Map([...surface.host.querySelectorAll('.board-file')].map(panel => [panel.dataset.attachment, panel]));
  const spans = boardFiles.filter(file => {
    const panel = panels.get(file.id);
    // Blobs and their markup mount asynchronously. Reserve the width of a
    // pending file as well, even when two paste commands arrive together.
    return !panel?.querySelector('img')?.naturalWidth || panel.offsetTop + panel.offsetHeight + gap > top;
  }).map(file => [file.boardPosition.x, file.boardPosition.x + (file.boardWidth ?? boardFileWidth)]);
  spans.sort((a, b) => a[0] - b[0]);
  let index = 0;
  return {
    // Keep inferred positions of legacy attachments when adding a positioned file.
    attachments: attachments.map(file => positioned.get(file.id) ?? file),
    place(file) {
      while (index < spans.length && spans[index][0] < left + boardWidth + gap) {
        left = Math.max(left, spans[index++][1] + gap);
      }
      file.boardWidth = boardWidth;
      file.boardPosition = { x: left, y: top };
      left += boardWidth + gap;
    },
  };
}

function revealBoardInsertion(file, preserveDropPosition) {
  if (!file?.boardPosition || boardFileId !== file.id) return;
  const surface = surfaces.find(surface => surface.host.classList.contains('board'));
  if (!surface) return;
  const { x, y, zoom, width, height } = surface.camera();
  const { x: fileX, y: fileY } = file.boardPosition;
  const left = Math.min(fileX, x - width / 2);
  const right = fileX + file.boardWidth;
  const visibleRight = preserveDropPosition ? fileX : right;
  if (left === x - width / 2 && visibleRight <= x + width / 2 &&
      fileY >= y - height / 2 && fileY <= y + height / 2) return;
  // Keep the earlier part of the board in view when the new file is just
  // beyond its right edge. For a distant tile, use the usual attachment focus.
  const scale = Math.min(zoom, (width * zoom - 44) / (right - left));
  if (scale >= Math.max(.15, zoom * .4) && Math.abs(y - fileY) < height / 2) {
    surface.jump((left + right) / 2, y, scale);
  } else focusBoardFile = true;
}

async function insertFiles(files, target = current?.id, owner = scope, mindNodeId = activeMindNode(), dropPoint) {
  if (!target || current?.id !== target || scope !== owner || current.data.kind === 'folder') return;
  const board = current.data.kind === 'board';
  if (mindNodeId && !current.data.mindNodes?.some(node => node.id === mindNodeId)) return;
  const surface = board ? surfaces.find(surface => surface.host.classList.contains('board')) : undefined;
  const insertion = surface && !mindNodeId ? boardInsertion(current.data, surface, dropPoint) : undefined;
  const meta = [], stored = [], errors = [];
  for (const file of files) {
    try {
      const item = describeFile(file);
      if (mindNodeId) item.mindNodeId = mindNodeId;
      else insertion?.place(item);
      meta.push(item);
      stored.push({ library: owner, id: item.id, blob: file.slice(0, file.size, item.mime), remote: false });
    } catch (error) { errors.push(error.message); }
  }
  if (meta.length) {
    const attachments = [...(insertion?.attachments ?? current.data.attachments ?? []), ...meta];
    const expand = mindNodeId && meta.some(file => file.mime.startsWith('image/') || file.mime.startsWith('video/') || file.mime === 'application/pdf');
    const data = expand ? { ...current.data, mindNodes: current.data.mindNodes.map(node =>
      node.id === mindNodeId && node.height === 166 ? { ...node, height: 280 } : node) } : current.data;
    const selected = dropPoint ? meta[0] : meta.at(-1);
    if (insertion) boardFileId = selected.id;
    try {
      await mutate({ ...data, attachments }, true, stored);
      if (current?.id === target && scope === owner) {
        revealBoardInsertion(selected, Boolean(dropPoint));
        render();
      }
    } catch (error) { report(error); return; }
  }
  if (errors.length && current?.id === target && scope === owner) message(errors.join(' · '));
}

async function pasteMedia(control, mindNodeId = activeMindNode(), keyboard = false) {
  const target = current?.id, owner = scope, focused = document.activeElement;
  const text = focused?.matches('input:not([type="file"]), textarea, [contenteditable="true"]');
  if (!target || current.data.kind === 'folder' || $('dialog').open) {
    if (keyboard && text) pasteNativeText();
    return;
  }
  if (control) control.disabled = true;
  try {
    const files = await readClipboardFiles();
    if (current?.id !== target || scope !== owner) return;
    if (files.length) await insertFiles(files, target, owner, mindNodeId);
    else if (keyboard && text && focused === document.activeElement) pasteNativeText();
    else if (keyboard && objectClipboard) pasteObjects();
    else message('В буфере нет поддерживаемого изображения или файла');
  } catch (error) { report(error); }
  finally { if (control) control.disabled = false; }
}

$('file-picker').onchange = event => {
  const selection = fileSelection;
  fileSelection = null;
  const files = Array.from(event.target.files);
  event.target.value = '';
  if (selection) void insertFiles(files, selection.note, selection.owner, selection.id);
  else void insertFiles(files, current?.id, scope, null);
};
$('file-picker').addEventListener('cancel', () => { fileSelection = null; });

let fileDropHighlight;
function markFileDrop(target) {
  if (target === fileDropHighlight) return;
  fileDropHighlight?.classList.remove('file-drop-target');
  fileDropHighlight = target;
  fileDropHighlight?.classList.add('file-drop-target');
}

function isFileDrag(data) {
  return Array.from(data?.types ?? []).includes('Files') || Array.from(data?.items ?? []).some(item => item.kind === 'file');
}

function fileDropTarget(target) {
  if (!current || loadingLibrary || current.data.kind === 'folder' || $('dialog').open || !target.closest?.('#content')) return;
  return target.closest('.mind-node[data-mind-node]') ?? $('content');
}

for (const name of ['dragenter', 'dragover']) window.addEventListener(name, event => {
  if (!isFileDrag(event.dataTransfer)) return;
  event.preventDefault();
  const target = fileDropTarget(event.target);
  event.dataTransfer.dropEffect = target ? 'copy' : 'none';
  markFileDrop(target);
}, { capture: true });
window.addEventListener('dragleave', event => { if (!event.relatedTarget) markFileDrop(); }, { capture: true });
window.addEventListener('dragend', () => markFileDrop(), { capture: true });
window.addEventListener('drop', event => {
  markFileDrop();
  const files = clipboardFiles(event.dataTransfer);
  if (!files.length && !isFileDrag(event.dataTransfer)) return;
  event.preventDefault();
  const target = fileDropTarget(event.target);
  if (!target) {
    message('Открой заметку и перетащи файлы в область редактирования.');
    return;
  }
  if (!files.length) { message('Не удалось получить файлы для вложения.'); return; }
  const mindNodeId = target.dataset.mindNode ?? null;
  if (mindNodeId) mindSelection = { note: current.id, owner: scope, id: mindNodeId };
  const point = event.target.closest('.board') ? { clientX: event.clientX, clientY: event.clientY } : undefined;
  void insertFiles(files, current.id, scope, mindNodeId, point);
}, { capture: true });

$('content').addEventListener('contextmenu', event => {
  if (!current || $('dialog').open) return;
  const { clientX: x, clientY: y } = event;
  let hit = event.target.closest('[data-attachment]');
  if (!hit && event.target.closest('.board > .ink')) {
    const panels = [...$('content').querySelectorAll('.board-file')].reverse().filter(panel => {
      const rect = panel.getBoundingClientRect();
      return x >= rect.left && y >= rect.top && x <= rect.right && y <= rect.bottom;
    });
    hit = panels.find(panel => panel.classList.contains('board-file-active')) ?? panels[0];
  }
  const file = hit && current.data.attachments?.find(entry => entry.id === hit.dataset.attachment);
  if (!file) return;
  event.preventDefault(); event.stopPropagation();
  const note = current;
  selectionActions(null);
  selectionActions({ host: $('content'), x, top: y - 8, bottom: y + 8, actions: [
    ['Открыть вложение', () => { selectionActions(null); attachmentId = file.id; pdfPage = 1; render(); }],
    ['Удалить вложение', () => { selectionActions(null); confirmAttachmentRemoval(note, file); }],
  ] });
}, { capture: true });
$('content').addEventListener('contextmenu', event => {
  if (event.defaultPrevented || !current || current.data.kind === 'folder' || $('dialog').open ||
      event.target.closest('video, .mind-node')) return;
  const field = event.target.closest('input, textarea, [contenteditable="true"]');
  if (field && !(window.NotesMac && field.matches('.text-note textarea'))) return;
  event.preventDefault();
  selectionActions(null);
  const x = event.clientX, y = event.clientY;
  selectionActions({ host: $('content'), x, top: y - 8, bottom: y + 8,
    paste() { selectionActions(null); void pasteMedia(null, null); } });
  if (field) {
    const menu = $('selection-actions');
    menu.firstElementChild.textContent = 'Вставить файл';
    menu.append(button('Вставить текст', () => {
      selectionActions(null); field.focus({ preventScroll: true }); pasteNativeText();
    }));
  }
});
document.addEventListener('pointerdown', event => {
  const menu = $('selection-actions');
  if (['paste', 'actions'].includes(menu.dataset.mode) && !menu.contains(event.target)) selectionActions(null);
}, { capture: true });
window.addEventListener('polya:native-command', event => {
  if (event.detail === 'pasteMedia') void pasteMedia(null, activeMindNode(), true);
  if (event.detail === 'pasteObjects') pasteObjects();
});
window.addEventListener('paste', event => {
  if (!current || current.data.kind === 'folder' || $('dialog').open) return;
  const files = clipboardFiles(event.clipboardData);
  const input = event.target.closest?.('input:not([type="file"])');
  if (input && !activeMindNode()) return;
  if (!files.length) {
    if (objectClipboard && !event.target.closest?.('textarea, [contenteditable="true"]') && !event.clipboardData?.getData('text/plain')) {
      event.preventDefault(); pasteObjects();
    }
    return;
  }
  event.preventDefault();
  void insertFiles(files);
});
window.addEventListener('pagehide', rememberCoursePosition);
document.addEventListener('visibilitychange', () => { if (document.hidden) rememberCoursePosition(); });
window.addEventListener('popstate', () => open(location.hash.slice(6) || null, { replace: true }));
window.addEventListener('online', () => schedule(0));
window.addEventListener('offline', () => { if (identity() && !failedWrite) $('sync').textContent = 'Офлайн · сохранено локально'; });
window.addEventListener('focus', () => schedule(0));
window.addEventListener('keydown', event => {
  if (event.defaultPrevented) return;
  if (event.key === 'Escape' && !$('dialog').open && utilities.close()) { event.preventDefault(); return; }
  if (event.key === 'Escape' && fullscreen && !$('dialog').open && !document.fullscreenElement) {
    void setFullscreen(false);
    return;
  }
  if (event.key === 'Escape' && selectionHost && !$('selection-actions').hidden) {
    surfaces.find(surface => surface.host === selectionHost)?.deselect();
    selectionActions(null);
    return;
  }
  if (event.key === 'Escape' && prefs.focusMode && !$('dialog').open) {
    prefs.focusMode = false;
    remember();
  }
  if (!(event.metaKey || event.ctrlKey) || event.isComposing || event.altKey || $('dialog').open) return;
  if (event.code === 'KeyV' && event.ctrlKey && !event.metaKey && !event.shiftKey && window.NotesMac) {
    event.preventDefault(); void pasteMedia(null, activeMindNode(), true); return;
  }
  if (event.code === 'KeyK' && !event.shiftKey) { event.preventDefault(); searchLibrary(); }
  if (event.code === 'PageUp' || event.code === 'PageDown') {
    const index = tabIds.indexOf(current?.id);
    if (tabIds.length > 1) {
      event.preventDefault();
      open(tabIds[(Math.max(0, index) + (event.code === 'PageDown' ? 1 : tabIds.length - 1)) % tabIds.length]);
    }
  }
  const input = event.target.closest?.('input, textarea, [contenteditable="true"]');
  const editorInput = input?.matches('.formatted-field, .text-note textarea');
  if (current && (!input || editorInput) && event.code === 'KeyZ') {
    const canUndo = (event.shiftKey ? forward : back).length;
    if (canUndo) { event.preventDefault(); history(event.shiftKey); }
  }
  if (!current || (input && !editorInput)) return;
  if (!input && event.code === 'KeyV' && surfaces.length) {
    if (event.shiftKey && objectClipboard) { event.preventDefault(); pasteObjects(); }
    else if (window.NotesAndroid?.readClipboard) { event.preventDefault(); void pasteMedia({ disabled: false }); }
  }
  if (event.code === 'KeyY' && surfaces.length) { event.preventDefault(); addTextBlock(); }
  if ($('text-pt') && ['Equal', 'Minus', 'NumpadAdd', 'NumpadSubtract'].includes(event.code)) {
    event.preventDefault();
    const plus = ['Equal', 'NumpadAdd'].includes(event.code);
    setTextSize(Number($('text-pt').value) + (plus ? 1 : -1));
  }
  if (selectedText && ['KeyB', 'KeyI'].includes(event.code)) {
    event.preventDefault();
    const key = event.code === 'KeyB' ? 'bold' : 'italic';
    selectedText.edit({ [key]: !selectedText[key] });
  }
});

function penButtonSettings() {
  choose('Кнопка S Pen', (dialog, close) => {
    const draft = buttonSettings();
    penSettingsDraft = draft;
    penButton.reset();
    const table = element('div', undefined, 'pen-bindings');
    const fields = [];
    for (const [gesture, title, hint, choices] of [
      ['hold', 'Удержание', 'Временный инструмент, пока кнопка нажата', holdActions],
      ['tap', 'Одно нажатие', 'Отпусти кнопку рядом с экраном', pressActions],
      ['double', 'Два нажатия', 'Нажми и отпусти кнопку дважды', pressActions],
    ]) {
      const field = select(choices, draft[gesture], title);
      const row = element('label', undefined, 'pen-binding');
      const text = element('span');
      text.append(element('strong', title), element('small', hint, 'muted'));
      row.append(text, field);
      field.onchange = () => { draft[gesture] = field.value; penButton.reset(); };
      fields.push([gesture, field]);
      table.append(row);
    }
    const status = element('p', 'Поднеси перо к экрану и нажми кнопку для проверки', 'pen-test');
    status.id = 'pen-button-status';
    status.setAttribute('role', 'status');
    const signal = element('small', 'Сигнал Android · ожидаю нажатия', 'muted');
    signal.id = 'pen-button-signal';
    function finish() {
      if (penSettingsDraft !== draft) return;
      penSettingsDraft = undefined;
      penButton.reset();
      updateToolButtons();
    }
    const actions = element('div', undefined, 'dialog-actions');
    actions.append(button('Сбросить', () => {
      Object.assign(draft, defaultPenButton);
      for (const [gesture, field] of fields) field.value = draft[gesture];
      penButton.reset();
    }), button('Отмена', close), button('Применить', () => {
      prefs.penButton = { ...draft };
      if (gestureTool === 'lasso') surfaces.forEach(surface => surface.deselect());
      gestureTool = undefined;
      remember();
      finish();
      close();
    }, 'primary'));
    dialog.append(table, status, signal, actions);
    dialog.addEventListener('close', finish, { once: true });
    updateToolButtons();
  });
}

const showUpdates = nativeUpdates({ version: appVersion, student: studentEdition, message,
  async prepare() {
    document.activeElement?.blur();
    rememberCoursePosition();
    await writer.flush();
    return true;
  },
});

$('settings').onclick = () => choose('Настройки', (dialog, close, signal) => {
  const theme = select(themes, prefs.theme, 'Тема');
  theme.onchange = () => { prefs.theme = theme.value; applyTheme(); remember(); };
  const shapes = select({ on: 'Включено', off: 'Выключено' }, prefs.holdShapes ? 'on' : 'off', 'Фигуры при удержании');
  shapes.onchange = () => { prefs.holdShapes = shapes.value === 'on'; remember(); };
  dialog.append(labelled('Тема', theme), labelled('Фигуры при удержании', shapes), button('Цвет пера по теме', () => {
    prefs.autoColor = true; applyTheme(); remember();
  }), element('p', '⌘+/− меняет размер текста. ⌘Y добавляет текстовое поле. ⌘Z отменяет действие, ⇧⌘Z повторяет его. На других клавиатурах используй Ctrl.', 'muted'));
  dialog.append(button('Сочетания для текста', () => choose('Сочетания для текста', (keys, finish) => {
    const list = element('dl', undefined, 'format-shortcuts');
    const modifier = window.NotesMac ? '⌘' : 'Ctrl+';
    for (const [label, combo] of [
      ['Жирный', 'B'], ['Курсив', 'I'], ['Ссылка', 'U'], ['Подчёркнутый', 'Shift+U'],
      ['Зачёркнутый', 'Shift+X'], ['Моноширинный', 'Shift+K'], ['Скрытый текст', 'Shift+P'],
      ['Цитата', 'Shift+I'], ['Убрать форматирование', '\\'],
    ]) {
      const sequence = combo.startsWith('Shift+') ? 'Shift+' + modifier + combo.slice(6) : modifier + combo;
      list.append(element('dt', label), element('dd', sequence));
    }
    keys.append(list, button('Закрыть', finish));
  })));
  if (window.NotesAndroid) dialog.append(button('Кнопка S Pen', penButtonSettings));
  if (studentEdition) dialog.append(button('Импорт .polya', transfer.importFolder));
  dialog.append(button('Между устройствами', syncCenter));
  dialog.append(button('Резервная копия', () => transfer.transfers()), button('Инструменты', () => { close(); utilities.open(); }));
  showUpdates?.(dialog, signal);
  dialog.append(button('Закрыть', close));
});
darkMode.addEventListener('change', applyTheme);
applyTheme();

try {
  await changeAccount(location.hash.slice(6));
  if (studentEdition) {
    let incoming = Promise.resolve();
    window.notesOpenPackage = source => {
      incoming = incoming.then(async () => {
        const dialog = $('dialog');
        while (dialog.open) await new Promise(resolve => dialog.addEventListener('close', resolve, { once: true }));
        let file = source;
        if (!(file instanceof File)) {
          const url = new URL(source.url, location.href);
          if (url.protocol !== location.protocol || url.host !== location.host || url.username || url.password) {
            throw new Error('Вложение недоступно. Открой файл ещё раз.');
          }
          file = await incomingBackupFile(await fetch(url, { redirect: 'error' }), source.name);
        }
        return transfer.importPackage(file);
      }).catch(report);
      return incoming;
    };
    window.NotesAndroid?.incomingArchiveReady?.();
    window.NotesWindows?.incomingArchiveReady?.();
  }
  if (window.NotesMac) {
    window.notesInstallCourse = async file => {
      const owner = scope;
      let result = await transfer.installCourse(file);
      if (result.missing.length) throw new Error('В курсе есть недоступные вложения.');
      for (let attempt = 0; attempt < 12 && owner === scope; attempt++) {
        const { active, trash } = catalog(items);
        const home = active.find(row => row.id === result.homeId);
        if (home) {
          open(home.id);
          break;
        }
        const folder = trash.find(row => row.id === result.folderId || row.id === result.homeId);
        if (folder) {
          await actions.restore(folder);
          result = await transfer.installCourse(file);
        } else {
          await new Promise(resolve => setTimeout(resolve, 250));
          await refreshRecords(true);
        }
      }
      if (owner !== scope || current?.id !== result.homeId)
        throw new Error('Стартовая тетрадь курса недоступна. Добавлено ' + result.added +
          ', обновлено ' + result.updated + ', пропущено ' + result.skipped + '.');
      const totals = $('content').querySelector('.course-progress');
      return { added: result.added, updated: result.updated, skipped: result.skipped,
        library: scope === 'local' ? 'local' : 'account',
        progressRows: [...(totals?.querySelectorAll('progress') || [])].map(row => ({ total: row.max, done: row.value })) };
    };
  }
  setInterval(() => { if (!document.hidden) void runSync(); }, 15000);
  if (!studentEdition && 'serviceWorker' in navigator && !window.NotesAndroid && !window.NotesMac) {
    navigator.serviceWorker.register('./sw.js').catch(report);
  }
} catch (error) { report(error); }
