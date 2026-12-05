import { element, button } from './text.js';
import { handwritingLines, searchText } from './note-search.js';
import { effectiveParents } from './catalog.js';
import { isPythonNotebook } from './python-notebook.js';
import { select } from './ui.js';
import { studentEdition } from './config.js';

const kindNames = { folder: 'Папка', pages: 'Тетрадь', board: 'Доска', text: 'Конспект', python: 'Python-блокнот' };
const itemKind = data => isPythonNotebook(data) ? 'python' : data.kind;
const views = { home: 'Моя библиотека', recent: 'Недавние', favorites: 'Избранное', trash: 'Корзина' };
const viewIcons = { home: 'library', recent: 'clock', favorites: 'star', trash: 'trash' };
const titleOrder = new Intl.Collator('ru', { numeric: true, sensitivity: 'base' });
const dateFormat = new Intl.DateTimeFormat('ru', { day: 'numeric', month: 'short', year: 'numeric' });
const shortDate = new Intl.DateTimeFormat('ru', { day: 'numeric', month: 'short' });
function modifiedLabel(stamp) {
  const date = new Date(stamp);
  if (!Number.isFinite(date.getTime())) return '';
  if (date.getFullYear() === new Date().getFullYear()) return shortDate.format(date);
  return dateFormat.format(date);
}
const searchCache = new WeakMap();
const ns = 'http://www.w3.org/2000/svg';

function glyph(name) {
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  svg.classList.add('glyph');
  const use = document.createElementNS(ns, 'use');
  use.setAttribute('href', '#glyph-' + name);
  svg.append(use);
  return svg;
}

function labelledButton(icon, label, action, className, compact = false) {
  const control = button('', action, className);
  control.append(glyph(icon));
  if (compact) {
    control.title = label;
    control.setAttribute('aria-label', label);
  } else {
    control.append(element('span', label));
  }
  return control;
}

function selector(label, options, value, update) {
  const control = select(options, value, label);
  control.onchange = () => update(control.value);
  return control;
}

function foldersById(records) {
  return new Map(records.filter(item => item.data.kind === 'folder').map(item => [item.id, item]));
}

export function folderTrail(id, records, parents = effectiveParents(records)) {
  const folders = foldersById(records);
  const path = [];
  while (folders.has(id)) {
    const item = folders.get(id);
    path.push(item);
    id = parents.get(id);
  }
  return path.reverse();
}

function groupByParent(records, parents) {
  const groups = new Map();
  for (const item of records) {
    const parent = parents.get(item.id);
    if (!groups.has(parent)) groups.set(parent, []);
    groups.get(parent).push(item);
  }
  return groups;
}

function descendants(folder, groups) {
  const stack = [...(groups.get(folder) ?? [])], result = [], seen = new Set([folder]);
  while (stack.length) {
    const item = stack.pop();
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    result.push(item);
    if (item.data.kind === 'folder') {
      for (const child of groups.get(item.id) ?? []) stack.push(child);
    }
  }
  return result;
}

function tagsOf(data) {
  if (!Array.isArray(data.tags)) return [];
  return data.tags.filter(tag => typeof tag === 'string' && tag.trim());
}

function libraryTags(records) {
  const tags = new Map();
  for (const { data } of records) {
    const seen = new Set();
    for (const label of tagsOf(data)) {
      const key = searchText(label);
      if (seen.has(key)) continue;
      seen.add(key);
      const tag = tags.get(key) ?? { label, count: 0 };
      tag.count++;
      tags.set(key, tag);
    }
  }
  return [...tags.values()].sort((a, b) => titleOrder.compare(a.label, b.label));
}

function indexText(data) {
  if (!searchCache.has(data)) {
    const words = [data.title, data.body, ...tagsOf(data)];
    if (isPythonNotebook(data)) for (const cell of data.cells) words.push(cell.source);
    const indexed = new Map((data.handwriting ?? []).map(line => [line.key, line.text]));
    for (const page of data.pages ?? []) {
      for (const text of page.texts ?? []) words.push(text.text);
      if (indexed.size) {
        for (const line of handwritingLines(page)) if (indexed.has(line.key)) words.push(indexed.get(line.key));
      }
    }
    for (const file of data.attachments ?? []) words.push(file.name);
    for (const bookmark of data.bookmarks ?? []) words.push(bookmark.label);
    searchCache.set(data, searchText(words.filter(Boolean).join('\n')));
  }
  return searchCache.get(data);
}

const byTitle = (a, b) => titleOrder.compare(a.data.title, b.data.title);
const byTime = (a, b) => (b.modified || 0) - (a.modified || 0) || byTitle(a, b);

function createTemplates(create) {
  const section = element('section', undefined, 'quick-create');
  section.append(element('h2', 'Создать'));
  const cards = element('div', undefined, 'template-grid');
  for (const [kind, details] of [
    ['pages', 'Страницы для письма'], ['board', 'Бесконечный холст'], ['text', 'Текст и формулы'], ['python', 'Код, данные и графики'],
  ]) {
    if (studentEdition && kind === 'python') continue;
    const card = button('', () => create(kind), 'template-card');
    card.dataset.kind = kind;
    card.setAttribute('aria-label', 'Создать · ' + kindNames[kind]);
    const preview = element('span', undefined, 'template-preview');
    preview.setAttribute('aria-hidden', 'true');
    const page = element('span', undefined, 'template-paper');
    page.append(element('i'), element('i'), element('i'));
    preview.append(page);
    const footer = element('span', undefined, 'template-label');
    const name = element('span');
    name.append(element('strong', kindNames[kind]), element('small', details));
    footer.append(name, glyph('plus'));
    card.append(preview, footer);
    cards.append(card);
  }
  section.append(cards);
  return section;
}

export function createLibraryView({ content, tree, getState, open, create, more, favorite, restore, move, trash, tag, resume, backup, importFolder, remember }) {
  let view = 'home', query = '', type = '', activeTag = '', owner, previousFolder;
  let selecting = false;
  const selected = new Set();
  function endSelection() {
    selecting = false;
    selected.clear();
  }
  function state() {
    const data = getState();
    if (data.current) endSelection();
    if (owner !== data.scope || data.folder !== previousFolder) {
      view = 'home';
      endSelection();
      query = type = activeTag = '';
    }
    owner = data.scope;
    previousFolder = data.folder;
    return data;
  }

  function navigate(next, id = null, label = '') {
    view = next;
    activeTag = label;
    endSelection();
    query = type = '';
    // open() renders synchronously; a virtual view lives at the root of the library.
    previousFolder = id;
    open(id);
  }

  if (window.NotesMac) {
    const commands = {
      home: () => navigate('home'), recent: () => navigate('recent'), favorites: () => navigate('favorites'),
      newNote: () => create('pages'), newFolder: () => create('folder'), newPython: () => create('python'), search: () => document.getElementById('query').click(),
      sync: () => document.getElementById('sync').click(), backup, settings: () => document.getElementById('settings').click(),
      pasteObjects: () => document.getElementById('paste-objects')?.click(),
    };
    window.addEventListener('polya:native-command', event => {
      const command = event.detail;
      const dialog = document.querySelector('dialog[open]');
      if (command === 'undo' || command === 'redo') {
        const textField = document.activeElement?.matches('input, textarea, [contenteditable="true"]');
        const documentField = document.activeElement?.matches('.formatted-field, .text-note textarea');
        const history = document.getElementById(command);
        if (!dialog && (!textField || documentField) && history && !history.disabled) history.click();
        else if (textField) document.execCommand(command);
      } else if (!dialog && Object.hasOwn(commands, command)) {
        commands[command]();
      }
    });
  }
  document.getElementById('backup-library')?.addEventListener('click', () => backup());
  const drawer = document.getElementById('app');
  function dismissDrawer() {
    drawer.classList.remove('library-open');
    updateDrawer();
    sidebarButton.focus();
  }
  const sidebarButton = document.getElementById('show-library');
  sidebarButton.setAttribute('aria-controls', 'library');
  const mobile = matchMedia('(max-width: 720px)');
  function updateDrawer() {
    const opened = mobile.matches && drawer.classList.contains('library-open');
    sidebarButton.setAttribute('aria-expanded', String(opened));
    document.getElementById('workspace').inert = opened;
    if (opened) document.getElementById('hide-library').focus();
  }
  new MutationObserver(updateDrawer).observe(drawer, { attributes: true, attributeFilter: ['class'] });
  mobile.addEventListener('change', updateDrawer);
  document.getElementById('drawer-backdrop').onclick = dismissDrawer;
  window.addEventListener('keydown', event => {
    if (event.key === 'Escape' && drawer.classList.contains('library-open') && !document.querySelector('dialog[open]')) {
      dismissDrawer();
    }
  });

  function sidebar() {
    const { records, trashed = [], current, folder } = state();
    const nav = document.createDocumentFragment();
    function link(icon, title, action, active, count) {
      const row = labelledButton(icon, title, action, 'library-link');
      if (active) row.setAttribute('aria-current', 'page');
      if (count) row.append(element('small', String(count), 'nav-count'));
      return row;
    }
    for (const [mode, title] of Object.entries(views)) {
      const count = mode === 'trash' ? trashed.length : mode === 'favorites' ? records.filter(item => item.data.favorite).length : 0;
      nav.append(link(viewIcons[mode], title, () => navigate(mode), !current && !folder && mode === view, count));
    }
    const header = element('div', undefined, 'folder-nav-header');
    header.append(element('span', 'Папки'), labelledButton('plus', 'Создать папку', () => create('folder'), 'icon-button', true));
    nav.append(header);
    const parents = effectiveParents(records);
    const path = new Set(folderTrail(folder, records, parents).map(item => item.id));
    const grouped = groupByParent(records.filter(item => item.data.kind === 'folder'), parents);
    function addFolders(parent, depth) {
      for (const item of [...(grouped.get(parent) ?? [])].sort(byTitle)) {
        const row = link('folder', item.data.title, () => navigate('home', item.id), !current && folder === item.id);
        row.classList.add('folder-link');
        row.dataset.color = item.data.color || 'violet';
        row.style.setProperty('--depth', Math.min(depth, 6));
        row.title = item.data.title;
        nav.append(row);
        if (path.delete(item.id)) addFolders(item.id, depth + 1);
      }
    }
    addFolders(null, 0);
    if (!grouped.get(null)?.length) nav.append(element('p', 'Папок пока нет', 'nav-empty'));
    const tags = libraryTags(records);
    if (tags.length) {
      nav.append(element('div', 'Метки', 'tag-nav-header'));
      for (const { label, count } of tags) {
        const active = !current && view === 'tag' && searchText(label) === searchText(activeTag);
        const tagged = link('tag', label, () => navigate('tag', null, label), active, count);
        tagged.title = 'Метка · ' + label;
        nav.append(tagged);
      }
    }
    tree.replaceChildren(nav);
  }

  function workspace() {
    const { records, trashed = [], folder, prefs } = state();
    const parents = effectiveParents(records);
    const groups = groupByParent(records, parents), path = folderTrail(folder, records, parents);
    const parentTitles = new Map(records.filter(item => item.data.kind === 'folder').map(item => [item.id, item.data.title]));
    const here = path.at(-1);
    const section = element('section', undefined, 'library-view');
    const header = element('header', undefined, 'library-title');
    if (here) {
      const trail = element('nav', undefined, 'library-path');
      trail.setAttribute('aria-label', 'Путь к папке');
      trail.append(button('Моя библиотека', () => navigate('home')));
      for (const item of path.slice(0, -1)) trail.append(glyph('chevron'), button(item.data.title, () => navigate('home', item.id)));
      section.append(trail);
    }
    const heading = element('h1', here?.data.title ?? (view === 'tag' ? activeTag : views[view]));
    if (view === 'tag') {
      const mark = glyph('tag');
      mark.classList.add('tag-title-icon');
      header.append(mark);
    }
    header.append(heading);
    if (importFolder && view === 'home' && !here) header.append(button('Импорт .polya', importFolder));
    if (here) header.append(labelledButton('more', 'Действия с папкой', () => more(here), 'icon-button', true));
    section.append(header);
    if (view === 'home' && !here) {
      const last = records.filter(item => Number.isFinite(item.data.resume?.at) && item.data.kind !== 'folder')
        .sort((a, b) => b.data.resume.at - a.data.resume.at)[0];
      if (last) {
        const next = button('', () => resume(last), 'resume-card');
        const copy = element('span');
        copy.append(element('small', 'Продолжить'), element('strong', last.data.title));
        const location = [last.data.resume.label, modifiedLabel(last.data.resume.at)].filter(Boolean).join(' · ');
        next.append(glyph('sheets'), copy, element('span', location, 'resume-meta'), glyph('chevron'));
        section.append(next);
      }
    }
    if (view === 'home') section.append(createTemplates(create));

    const collection = element('section', undefined, 'collection');
    const titleRow = element('div', undefined, 'collection-head');
    titleRow.append(element('h2', view === 'home' ? 'Содержимое' : view === 'recent' ? 'Последние изменения' : 'Объекты'));
    const actions = element('div', undefined, 'collection-actions');
    const selectButton = button('', () => {
      selecting = !selecting;
      selected.clear();
      draw();
    }, 'subtle-button');
    if (view !== 'trash') actions.append(selectButton);
    if (view === 'home') actions.append(labelledButton('folder-add', 'Новая папка', () => create('folder'), 'subtle-button'));
    titleRow.append(actions);
    collection.append(titleRow);
    const searchRow = element('div', undefined, 'collection-controls');
    const pageSize = 60;
    let shown = pageSize;
    const searchLabel = element('label', undefined, 'library-search');
    const field = element('input');
    field.type = 'search';
    field.value = query;
    field.placeholder = here ? 'Поиск в папке' : 'Найти в библиотеке';
    field.setAttribute('aria-label', 'Поиск в текущем разделе');
    searchLabel.append(glyph('search'), field);
    const filters = { '': 'Все типы', ...kindNames };
    if (studentEdition) delete filters.python;
    const filter = selector('Тип объекта', filters, type, value => { type = value; shown = pageSize; draw(); });
    const sort = selector('Сортировка', { modified: 'По изменению', title: 'По названию' }, view === 'recent' ? 'modified' : prefs.librarySort || 'modified', value => {
      shown = pageSize;
      prefs.librarySort = value;
      remember();
      draw();
    });
    const sortControl = element('label', undefined, 'sort-control');
    sortControl.append(glyph('sort'), sort);
    const layout = element('div', undefined, 'layout-toggle');
    layout.setAttribute('role', 'group');
    layout.setAttribute('aria-label', 'Вид библиотеки');
    for (const [mode, label] of [['grid', 'Плитки'], ['list', 'Список']]) {
      const control = labelledButton(mode, label, () => {
        prefs.libraryLayout = mode;
        remember();
        draw();
      }, '', true);
      control.dataset.mode = mode;
      layout.append(control);
    }
    searchRow.append(searchLabel, filter);
    if (view !== 'recent') searchRow.append(sortControl);
    searchRow.append(layout);
    collection.append(searchRow);
    const output = element('div', undefined, 'collection-results');
    collection.append(output);
    section.append(collection);
    const selectionBar = element('div', undefined, 'bulk-actions');
    searchRow.after(selectionBar);
    function updateSelection(entries) {
      selectButton.textContent = selecting ? 'Отмена' : 'Выбрать';
      selectButton.setAttribute('aria-pressed', String(selecting));
      selectButton.disabled = !selecting && !entries.length;
      selectionBar.hidden = !selecting;
      if (!selecting) return;
      const chosen = entries.filter(item => selected.has(item.id));
      const all = !!entries.length && chosen.length === entries.length;
      const toggleAll = button(all ? 'Снять выбор' : 'Выбрать все', () => {
        selected.clear();
        if (!all) entries.forEach(item => selected.add(item.id));
        draw();
      });
      const moveButton = labelledButton('move', 'Переместить', () => move(chosen), 'subtle-button');
      const trashButton = labelledButton('trash', 'В корзину', () => trash(chosen), 'subtle-button');
      const tagButton = labelledButton('tag', 'Метки', () => tag(chosen), 'subtle-button');
      moveButton.disabled = tagButton.disabled = trashButton.disabled = !chosen.length;
      selectionBar.replaceChildren(element('strong', 'Выбрано: ' + chosen.length), toggleAll, tagButton, moveButton, trashButton);
    }

    function draw() {
      let entries;
      const needle = searchText(query);
      if (view === 'trash') entries = trashed;
      else if (view === 'tag') {
        const key = searchText(activeTag);
        entries = records.filter(item => tagsOf(item.data).some(tag => searchText(tag) === key));
      } else if (view === 'favorites') entries = records.filter(item => item.data.favorite);
      else if (view === 'recent') entries = records.filter(item => item.data.kind !== 'folder');
      else if (needle) entries = here ? descendants(here.id, groups) : records;
      else entries = groups.get(here?.id ?? null) ?? [];
      entries = entries.filter(item => (!type || type === itemKind(item.data)) && (!needle || indexText(item.data).includes(needle)));
      entries.sort(sort.value === 'title' ? byTitle : byTime);
      if (view === 'recent') entries = entries.slice(0, 30);
      const ids = new Set(entries.map(item => item.id));
      for (const id of selected) if (!ids.has(id)) selected.delete(id);
      updateSelection(entries);
      const list = prefs.libraryLayout === 'list';
      for (const control of layout.children) control.setAttribute('aria-pressed', String(control.dataset.mode === (list ? 'list' : 'grid')));
      const fragment = document.createDocumentFragment();
      if (!entries.length) {
        const empty = element('div', undefined, 'library-empty');
        const filtered = Boolean(needle || type);
        const message = filtered ? 'Совпадений нет' : {
          home: here ? 'Папка пока пуста' : 'Библиотека пока пуста',
          tag: 'Объектов с этой меткой пока нет', recent: 'Недавних заметок пока нет', favorites: 'Избранное пока пусто', trash: 'Корзина пуста',
        }[view];
        empty.append(glyph(filtered ? 'search' : here ? 'folder' : viewIcons[view] ?? 'tag'), element('strong', message));
        if (filtered) empty.append(button('Сбросить поиск и фильтр', () => {
          query = type = field.value = filter.value = '';
          draw(); field.focus();
        }, 'subtle-button'));
        else if (view === 'favorites') empty.append(element('span', 'Отметьте звёздочкой нужные заметки и папки.'));
        else if (view === 'home') empty.append(element('span', 'Выберите формат выше, чтобы начать.'));
        fragment.append(empty);
      } else {
        const cards = element('div', undefined, 'library-items' + (list ? ' library-list' : ''));
        const showParents = view !== 'home' || Boolean(needle);
        const appendCards = (from, to) => {
          const batch = document.createDocumentFragment();
          for (const item of entries.slice(from, to)) {
            const parent = showParents ? parentTitles.get(parents.get(item.id)) : null;
            batch.append(card(item, groups, parent, () => updateSelection(entries)));
          }
          cards.append(batch);
        };
        appendCards(0, shown);
        fragment.append(cards);
        if (shown < entries.length) {
          const more = button('', () => {
            const next = Math.min(entries.length, shown + pageSize);
            appendCards(shown, next);
            const firstNew = cards.children[shown];
            shown = next;
            if (shown === entries.length) more.remove();
            else more.textContent = 'Показать ещё · осталось ' + (entries.length - shown);
            firstNew?.querySelector('input, button')?.focus({ preventScroll: true });
          }, 'subtle-button');
          more.textContent = 'Показать ещё · осталось ' + (entries.length - shown);
          fragment.append(more);
        }
      }
      output.replaceChildren(fragment);
    }
    field.oninput = () => { query = field.value; shown = pageSize; draw(); };
    draw();
    const previous = content.querySelector('.library-view');
    const oldSearch = previous?.querySelector('input[type="search"]');
    const caret = oldSearch && oldSearch === document.activeElement
      ? [oldSearch.selectionStart, oldSearch.selectionEnd] : null;
    if (previous) previous.replaceWith(section);
    else content.append(section);
    if (caret) {
      field.focus({ preventScroll: true });
      field.setSelectionRange(...caret);
    }
  }

  function card(item, groups, parentTitle, selectionChanged) {
    const { data } = item;
    const kind = itemKind(data), trash = view === 'trash';
    const card = element('article', undefined, 'library-card');
    let pick;
    if (selecting) {
      pick = element('label', undefined, 'library-card-open select-card');
      const check = element('input');
      check.type = 'checkbox';
      check.checked = selected.has(item.id);
      check.setAttribute('aria-label', 'Выбрать «' + data.title + '»');
      check.onchange = () => {
        if (check.checked) selected.add(item.id);
        else selected.delete(item.id);
        selectionChanged();
      };
      pick.append(check);
    } else if (trash) pick = element('div', undefined, 'library-card-open');
    else pick = button('', () => {
      if (kind === 'folder') navigate('home', item.id);
      else open(item.id);
    }, 'library-card-open');
    if (!trash && !selecting) pick.setAttribute('aria-label', data.title);
    const badge = element('span', undefined, 'item-badge');
    badge.dataset.kind = kind;
    if (kind === 'folder') badge.dataset.color = data.color || 'violet';
    badge.append(glyph(kindNames[kind] ? kind : 'pages'));
    const info = element('span', undefined, 'library-item-text');
    const label = element('strong', data.title);
    label.title = data.title;
    const meta = [kindNames[kind] ?? 'Заметка'];
    if (kind === 'folder' && !trash) meta.push('Объектов: ' + (groups.get(item.id)?.length ?? 0));
    else if (Number.isFinite(item.modified) && item.modified > 0) meta.push(modifiedLabel(item.modified));
    info.append(label, element('small', meta.join(' · ')));
    if (!trash && parentTitle) {
      const parent = element('small', undefined, 'card-parent');
      parent.append(glyph('folder'), element('span', parentTitle));
      parent.title = 'Папка · ' + parentTitle;
      info.append(parent);
    }
    pick.append(badge, info);
    card.append(pick);
    const labels = tagsOf(data);
    if (!selecting && !trash && labels.length) {
      const tags = element('div', undefined, 'card-tags');
      for (const label of labels.slice(0, 2)) {
        const chip = button(label, () => navigate('tag', null, label), 'tag-chip');
        chip.setAttribute('aria-label', 'Все объекты с меткой «' + label + '»');
        chip.title = label;
        tags.append(chip);
      }
      if (labels.length > 2) {
        const extra = button('+' + (labels.length - 2), () => tag([item]), 'tag-chip tag-extra');
        extra.title = labels.slice(2).join(', ');
        extra.setAttribute('aria-label', 'Все метки «' + data.title + '»');
        tags.append(extra);
      }
      card.append(tags);
    }
    if (selecting) return card;
    const actions = element('div', undefined, 'card-actions');
    if (trash) actions.append(labelledButton('restore', 'Восстановить «' + data.title + '»', () => restore(item), 'icon-button', true));
    else {
      const star = labelledButton('star', (data.favorite ? 'Убрать из избранного' : 'В избранное') + ' · ' + data.title, () => favorite(item), 'icon-button card-favorite', true);
      star.setAttribute('aria-pressed', String(!!data.favorite));
      actions.append(star, labelledButton('more', 'Действия с «' + data.title + '»', () => more(item), 'icon-button library-card-menu', true));
    }
    card.append(actions);
    return card;
  }

  return { sidebar, workspace };
}
