/* Личная библиотека: папки, текст, карты и заметки для разгрузки. */
(() => {
  'use strict';
  const {esc, icon, notesLibrary: library} = B;
  const kinds = {
    text:{name:'Текстовая заметка', icon:'note'},
    map:{name:'Доска', icon:'board'},
    unload:{name:'Разгрузить префронтальную кору', icon:'steps'}
  };
  let mounted;
  const listScroll = new Map();
  let foldersScroll = 0;
  const url = id => '#/notes' + (id ? '/' + encodeURIComponent(id) : '');
  const go = id => { location.hash = url(id); };
  const kindLabel = type => kinds[type]?.name || '';
  const dayLabel = new Intl.DateTimeFormat('ru-RU', {day:'numeric', month:'long', year:'numeric'});

  function folderList(folders, active) {
    return folders.map(folder => `<a class="notes-folder${folder.id === active ? ' is-active' : ''}" href="${url(folder.id)}" title="${esc(folder.name)}"${folder.id === active ? ' aria-current="page"' : ''}>${icon('book')}<span>${esc(folder.name)}</span></a>`).join('');
  }

  const excerpt = text => String(text ?? '').trim().slice(0, 180).replace(/\s+/gu, ' ');

  function noteRows(notes, active) {
    const texts = library.textPreviews(notes.filter(note => note.type === 'text').map(note => note.id));
    return notes.map(note => `<a class="notes-row" data-note-id="${esc(note.id)}" href="${url(note.id)}"${note.id === active ? ' aria-current="page"' : ''}>
      <span class="notes-type-icon">${icon(kinds[note.type]?.icon || 'note')}</span>
      <span><b>${esc(note.title)}</b><small>${esc(excerpt(texts.get(note.id)) || kindLabel(note.type))}</small></span>${icon('right')}
    </a>`).join('');
  }

  function dailyRows(folder) {
    if (folder?.id !== library.dayFolderId) return '';
    return B.dailyNoteDates().map(date => `<button type="button" class="notes-row" data-act="dayNotes" data-d="${date}" aria-haspopup="dialog">
      <span class="notes-type-icon">${icon('cal')}</span><span><b>${dayLabel.format(B.parse(date))}</b><small>${esc(excerpt(B.dailyNote(date).text))}</small></span>${icon('right')}
    </button>`).join('');
  }

  function folderPage(folder, recovered, active) {
    const notes = library.notes(folder?.id ?? null);
    const rows = dailyRows(folder) + noteRows(notes, active);
    const title = recovered ? 'Без папки' : folder.name;
    return `<section class="notes-folder-content" aria-labelledby="notes-folder-title">
      <div class="notes-folder-header">
        <h2 id="notes-folder-title" title="${esc(title)}">${esc(title)}</h2>
        ${folder ? `<div class="notes-actions">
          <button type="button" class="icon-btn" data-act="notesNewNote" data-id="${esc(folder.id)}" aria-label="Новая заметка" title="Новая заметка">${icon('plus')}</button>
          <button type="button" class="icon-btn" data-act="notesFolderActions" data-id="${esc(folder.id)}" aria-label="Действия папки">${icon('dots')}</button>
        </div>` : ''}
      </div>
      ${rows ? `<div class="notes-rows">${rows}</div>` : '<p class="empty notes-empty">Здесь пока нет заметок.</p>'}
    </section>`;
  }

  const folderKey = (arg, note) => note ? note.folderId || 'unfiled' : arg;

  function libraryPage(arg, note) {
    const folders = library.folders(), unfiled = library.notes(null);
    const key = folderKey(arg, note), folder = library.folder(key);
    const opened = folder || key === 'unfiled';
    const panel = folder ? folderPage(folder, false, note?.id) : key === 'unfiled' ? folderPage(null, true, note?.id) : '';
    return `<div class="page notes-page${note ? ' is-document' : ''}">
      <header class="page-h"><h1>Заметки</h1>
        <button type="button" class="btn${folders.length ? '' : ' primary'}" data-act="notesNewFolder">${icon('plus')} Новая папка</button>
      </header>
      <div class="notes-library${opened ? ' has-folder' : ''}">
        <aside class="notes-sidebar" aria-label="Папки">${folderList(folders, key)}${unfiled.length ? `<a class="notes-folder${key === 'unfiled' ? ' is-active' : ''}" href="${url('unfiled')}"${key === 'unfiled' ? ' aria-current="page"' : ''}>${icon('out')}<span>Без папки</span></a>` : ''}</aside>
        <div class="notes-library-main">
          ${opened ? `<a class="notes-mobile-back" href="${url()}">${icon('left')} Все папки</a>` : ''}
          ${panel || `<section class="notes-start">${icon('book')}<p>${folders.length ? 'Выбери папку' : 'Создай папку для своих заметок'}</p></section>`}
        </div>
        ${note ? notePage(note) : opened ? '<div class="notes-editor-empty"><p>Выбери заметку</p></div>' : ''}
      </div>
    </div>`;
  }

  function storePanes() {
    const sidebar = B.$('.notes-sidebar'), list = B.$('.notes-library-main .notes-rows');
    if (sidebar?.clientHeight) foldersScroll = sidebar.scrollTop;
    if (list?.clientHeight) listScroll.set(mounted.key, list.scrollTop);
  }

  function restorePanes(key) {
    const sidebar = B.$('.notes-sidebar'), list = B.$('.notes-library-main .notes-rows');
    if (sidebar) sidebar.scrollTop = foldersScroll;
    if (list) list.scrollTop = listScroll.get(key) || 0;
  }

  function refreshPanes(arg, note) {
    const next = document.createElement('template');
    next.innerHTML = libraryPage(arg, note);
    storePanes();
    for (const selector of ['.notes-sidebar', '.notes-library-main']) {
      const current = B.$(selector), updated = next.content.querySelector(selector);
      if (!current || current.isEqualNode(updated)) continue;
      const link = current.contains(document.activeElement) && document.activeElement.getAttribute('href');
      current.replaceWith(updated);
      if (link) Array.from(updated.querySelectorAll('a')).find(anchor => anchor.getAttribute('href') === link)?.focus({preventScroll:true});
    }
    restorePanes(mounted.key);
  }

  function notePage(note) {
    const folder = library.folder(note.folderId);
    const back = folder ? url(folder.id) : url('unfiled');
    return `<article class="notes-document notes-type-${esc(note.type)}">
      <header class="notes-document-header">
        <a class="notes-back" href="${back}">${icon('left')}<span>${esc(folder?.name || 'Без папки')}</span></a>
        <h1 id="notes-document-title">${esc(note.title)}</h1>
        <button type="button" class="icon-btn" aria-label="Действия заметки" data-act="notesActions" data-id="${esc(note.id)}">${icon('dots')}</button>
        <small aria-live="polite" class="notes-document-status">${esc(B.sync.text)}</small>
      </header>
      ${note.type === 'unload' ? `<div class="notes-unload-intro"><p>Выпиши дела, которые держишь в голове. Затем назначь каждому дату или удали его.</p>
        <button type="button" class="btn primary" data-act="notesAddDump" data-id="${esc(note.id)}">${icon('plus')} Добавить пункт</button></div>` : ''}
      <div id="notes-document-body" class="notes-document-body" aria-labelledby="notes-document-title"></div>
    </article>`;
  }

  function noteStatus(text) {
    const status = B.$('.notes-document-status');
    if (status && status.textContent !== text) status.textContent = text;
  }

  function textController(root, note) {
    const host = document.createElement('div');
    const reload = document.createElement('button');
    reload.className = 'btn sm notes-reload';
    reload.type = 'button';
    reload.textContent = 'Открыть изменения';
    reload.hidden = true;
    root.replaceChildren(reload, host);
    let edit, head;
    const editor = B.noteEditor.mount(host, value => {
      head = library.writeText(note.id, edit, value) || head;
      refresh();
    });
    function load(base) {
      edit = {base};
      head = null;
      editor.set(base);
    }
    function refresh() {
      const state = library.readText(note.id);
      if (!state) return;
      const preview = B.$(`[data-note-id="${note.id}"] small`);
      const summary = excerpt(state.text) || kindLabel(note.type);
      if (preview && preview.textContent !== summary) preview.textContent = summary;
      if (!edit.id && !editor.isComposing() && JSON.stringify(state) !== JSON.stringify(edit.base)) load(state);
      reload.hidden = !head || (state.heads.length === 1 && state.heads[0] === head);
      noteStatus(!reload.hidden ? 'Есть изменения с другого устройства.' : state.versions > 1
        ? 'Сохранены версии с разных устройств.' : B.lsFull ? 'Память устройства заполнена' : B.sync.text);
    }
    reload.addEventListener('click', () => {
      editor.flush();
      load(library.readText(note.id));
      refresh();
      editor.focus();
    });
    load(library.readText(note.id));
    refresh();
    return {refresh, destroy() { editor.flush(); editor.destroy(); }};
  }

  function richSheet(title, value, submit) {
    let current = value, editor;
    B.sheet(`<section class="notes-edit-sheet"><h2>${esc(title)}</h2><div class="notes-sheet-editor"></div>
      <div class="notes-actions"><button type="button" class="btn" data-act="closeSheet">Отмена</button>
      <button type="button" id="notes-rich-save" class="btn primary">Готово</button></div></section>`, () => editor?.destroy());
    editor = B.noteEditor.mount(B.$('.notes-sheet-editor'), next => { current = next; });
    editor.set(value);
    B.$('#notes-rich-save').addEventListener('click', () => {
      editor.flush();
      if (submit(current) !== false) B.closeSheet();
    });
    if (matchMedia('(pointer:fine)').matches) editor.focus();
  }

  function mapController(root, note) {
    const map = B.noteMap.mount(root, {
      ...library.readMap(note.id), editable:true,
      defaultTouchEdit:matchMedia('(pointer:coarse) and (max-width: 699px)').matches,
      renderContent: B.noteEditor.render,
      onChange: patch => library.updateMap(note.id, patch),
      onEdit: id => {
        const node = library.readMap(note.id).nodes.find(item => item.id === id);
        if (!node) return;
        richSheet('Текст блока', node, value => {
          const current = library.readMap(note.id).nodes.find(item => item.id === id);
          if (!current) return false;
          library.updateMap(note.id, {nodes:[{...current, ...value}]});
          map.refresh(library.readMap(note.id));
        });
      }
    });
    return {refresh() { map.refresh(library.readMap(note.id)); }, destroy:map.destroy};
  }

  function dumpController(root, note) {
    let lastItems;
    function refresh() {
      const items = library.dumpItems(note.id);
      const state = JSON.stringify(items);
      if (state === lastItems) return;
      lastItems = state;
      root.innerHTML = items.length ? items.map(item => `<article class="notes-dump-item card" data-item="${esc(item.id)}">
        <div class="notes-dump-text"></div>
        <div class="notes-dump-actions">
          <button type="button" class="btn primary" data-act="notesScheduleDump" data-id="${esc(note.id)}" data-item="${esc(item.id)}">${icon('cal')} Запланировать</button>
          <button type="button" class="icon-btn" data-act="notesEditDump" data-id="${esc(note.id)}" data-item="${esc(item.id)}" aria-label="Редактировать пункт">${icon('pen')}</button>
          <button type="button" class="icon-btn" data-act="notesRemoveDump" data-id="${esc(note.id)}" data-item="${esc(item.id)}" aria-label="Удалить пункт">${icon('trash')}</button>
        </div>
      </article>`).join('') : '<p class="empty notes-empty">Пока нет пунктов для разбора.</p>';
      root.querySelectorAll('.notes-dump-text').forEach((el, index) => B.noteEditor.render(el, items[index]));
    }
    refresh();
    return {refresh, destroy() {}};
  }

  function refreshDocument(note, controller) {
    if (!controller) return;
    controller.refresh();
    if (note.type !== 'text') noteStatus(B.lsFull ? 'Память устройства заполнена' : B.sync.text);
  }

  B.views.notes = {
    title:'Заметки',
    render(arg) { return libraryPage(arg, library.note(arg)); },
    mount(arg) {
      const note = library.note(arg), root = B.$('#notes-document-body');
      const controller = note && root ? ({text:textController, map:mapController, unload:dumpController})[note.type](root, note) : null;
      mounted = {arg, key:folderKey(arg, note), note, controller};
      restorePanes(mounted.key);
    },
    refresh(arg) {
      if (!mounted || arg !== mounted.arg) return false;
      const current = library.note(arg);
      if (current?.title !== mounted.note?.title || current?.folderId !== mounted.note?.folderId) return false;
      if (!current) return false;
      refreshPanes(arg, current);
      refreshDocument(current, mounted.controller);
      return true;
    },
    unmount() {
      if (!mounted) return;
      storePanes();
      const {controller} = mounted;
      mounted = null;
      controller?.destroy();
      if (controller) B.persistLocal();
    }
  };
  const refresh = () => { if (mounted?.note) refreshDocument(mounted.note, mounted.controller); };
  B.on('sync', refresh);

  function nameSheet(heading, label, initial, submit, extra = '') {
    B.sheet(`<form id="notes-name-form" class="notes-dialog">
      <h2>${esc(heading)}</h2>${extra}<label class="field">${esc(label)}<input name="title" type="text" maxlength="120" value="${esc(initial)}" required autofocus></label>
      <div class="notes-actions"><button type="button" class="btn" data-act="closeSheet">Отмена</button>
      <button type="submit" class="btn primary">Сохранить</button></div>
    </form>`);
    B.$('#notes-name-form').addEventListener('submit', event => {
      event.preventDefault();
      const form = event.currentTarget, input = form.elements.title;
      const name = input.value.trim();
      if (!name) {
        B.toast('Введите название');
        input.focus();
        return;
      }
      const result = submit(name, form);
      if (result === false) return;
      B.closeSheet();
      if (typeof result === 'string') go(result);
    });
  }

  B.acts.notesNewFolder = () => nameSheet('Новая папка', 'Название папки', '', name => {
    const folder = library.createFolder(name);
    if (!folder) return false;
    return folder.id;
  });
  B.acts.notesFolderActions = el => {
    const folder = library.folder(el.dataset.id);
    if (!folder) return;
    const id = esc(folder.id);
    B.sheet(`<div class="notes-dialog"><h2>${esc(folder.name)}</h2><div class="notes-choice-list">
      <button type="button" class="btn" data-act="notesRenameFolder" data-id="${id}">Переименовать</button>
      ${library.folderHasEntries(folder.id) ? '' : `<button type="button" class="btn danger ghost" data-act="notesRemoveFolder" data-id="${id}">Удалить пустую папку</button>`}
    </div></div>`);
  };
  B.acts.notesRenameFolder = el => {
    const folder = library.folder(el.dataset.id);
    if (folder) nameSheet('Переименовать папку', 'Название папки', folder.name, name => !!library.renameFolder(folder.id, name));
  };
  B.acts.notesRemoveFolder = el => {
    if (!library.removeFolder(el.dataset.id)) return;
    B.closeSheet();
    go();
  };
  B.acts.notesNewNote = el => {
    const folder = library.folder(el.dataset.id);
    if (!folder) return;
    B.sheet(`<div class="notes-dialog"><h2>Создать в папке</h2><div class="notes-rows">
      ${['text','map'].map(type => `<button type="button" class="notes-row" data-act="notesNoteKind" data-folder="${esc(folder.id)}" data-type="${type}">
        <span class="notes-type-icon">${icon(kinds[type].icon)}</span><b>${kindLabel(type)}</b>${icon('right')}
      </button>`).join('')}
    </div></div>`);
  };
  B.acts.notesNoteKind = el => {
    const {folder:folderId, type} = el.dataset;
    if (!['text','map'].includes(type) || !library.folder(folderId)) return;
    nameSheet(kindLabel(type), 'Название', '', title => library.createNote({title, type, folderId})?.id || false);
  };
  B.acts.notesActions = el => {
    const note = library.note(el.dataset.id);
    if (!note) return;
    const id = esc(note.id);
    B.sheet(`<div class="notes-dialog"><h2>${esc(note.title)}</h2><div class="notes-choice-list">
      <button type="button" class="btn" data-act="notesRename" data-id="${id}">Переименовать</button>
      <button type="button" class="btn" data-act="notesMove" data-id="${id}">Переместить</button>
      <button type="button" class="btn danger ghost" data-act="notesRemove" data-id="${id}">Удалить заметку</button>
    </div></div>`);
  };
  B.acts.notesRename = el => {
    const note = library.note(el.dataset.id);
    if (note) nameSheet('Переименовать заметку', 'Название заметки', note.title, title => !!library.renameNote(note.id, title));
  };
  B.acts.notesMove = el => {
    const note = library.note(el.dataset.id);
    if (!note) return;
    const targets = library.folders().filter(folder => folder.id !== note.folderId);
    B.sheet(`<div class="notes-dialog"><h2>Переместить заметку</h2><div class="notes-choice-list">
      ${targets.length ? targets.map(folder => `<button type="button" class="btn" data-act="notesMoveTo" data-id="${esc(note.id)}" data-folder="${esc(folder.id)}">${icon('book')} ${esc(folder.name)}</button>`).join('') : '<p class="empty">Сначала создай ещё одну папку.</p>'}
    </div></div>`);
  };
  B.acts.notesMoveTo = el => { if (library.moveNote(el.dataset.id, el.dataset.folder)) B.closeSheet(); };
  B.acts.notesRemove = async el => {
    const note = library.note(el.dataset.id);
    if (!note || !await B.confirm(`Удалить заметку «${esc(note.title)}»?`, 'Удалить', true)) return;
    if (!library.removeNote(note.id)) return;
    B.closeSheet();
    go(note.folderId || 'unfiled');
  };
  B.acts.notesAddDump = el => {
    const id = el.dataset.id;
    richSheet('Новое дело', {text:''}, value => {
      if (!value.text.trim()) { B.toast('Опиши дело'); return false; }
      if (library.addDumpItem(id, value)) { refresh(); return true; }
      return false;
    });
  };
  B.acts.notesEditDump = el => {
    const {id, item} = el.dataset;
    const base = library.dumpItem(id, item);
    if (!base) return;
    const edit = {base};
    richSheet('Редактировать дело', base, value => {
      if (!value.text.trim()) { B.toast('Опиши дело'); return false; }
      library.writeDumpItem(id, item, edit, value);
      refresh();
    });
  };
  B.acts.notesRemoveDump = el => {
    if (library.removeDumpItem(el.dataset.id, el.dataset.item)) refresh();
  };
  B.acts.notesScheduleDump = el => {
    const {id, item} = el.dataset;
    if (!library.dumpItem(id, item)) return;
    B.sheet(`<form id="notes-schedule-form" class="notes-dialog"><h2>Когда займёшься?</h2>
      <div class="notes-schedule-fields"><label class="field">Дата<input name="date" type="date" value="${B.today()}" required></label>
      <label class="field">Время, если нужно<input name="time" type="time"></label></div>
      <div class="notes-actions"><button type="button" class="btn" data-act="closeSheet">Отмена</button><button type="submit" class="btn primary">Запланировать</button></div>
    </form>`);
    B.$('#notes-schedule-form').addEventListener('submit', event => {
      event.preventDefault();
      const {date, time} = event.currentTarget.elements;
      const task = library.scheduleDumpItem(id, item, date.value, time.value);
      if (!task) { B.toast('Проверь дату или открой список заново'); return; }
      B.closeSheet();
      refresh();
      B.toast('Дело в календаре на ' + esc(B.fmtW(task.due)));
    });
  };
})();
