import { choose, labelled, report, select } from './ui.js';
import { button, element } from './text.js';
import { handwritingLines, recognizeInk, searchText } from './note-search.js';
import { isPythonNotebook } from './python-notebook.js';
import { pdfSearchPages } from './media.js';

export function openSearchDialog(options, initial = '') {
  const { scope, visible, getItem, save, open, prefs, remember } = options;
  choose('Поиск по заметкам', (dialog, close, signal) => {
    const owner = scope();
    const field = element('input');
    field.type = 'search'; field.placeholder = 'Слово или фраза'; field.setAttribute('aria-label', 'Запрос');
    const state = element('p', 'Поиск по печатному тексту, PDF и распознанной рукописи.', 'muted');
    const indexState = element('p', '', 'muted');
    const results = element('div', undefined, 'search-results');
    const indexControls = element('div', undefined, 'search-index');
    const language = select({ ru: 'Русский', en: 'English' }, prefs.inkLanguage ?? 'ru', 'Язык распознавания');
    language.onchange = () => { prefs.inkLanguage = language.value; remember(); };
    let generation = 0, debounce, pdfsInFlight;
    signal.addEventListener('abort', () => { clearTimeout(debounce); pdfsInFlight?.abort(); }, { once: true });
    let returnQuery;
    const records = () => visible().filter(item => item.data.kind !== 'folder');
    const openSearch = () => scope() === owner && field.isConnected && dialog.open;

    function result(item, text, source, target = {}, entry) {
      const query = searchText(field.value);
      const start = searchText(text).indexOf(query);
      if (start < 0 || results.childElementCount >= 100) return;
      const row = element('div', undefined, 'search-result');
      const jump = button('', () => { close(); open(item.id, { target: { ...target, query } }); });
      const snippet = text.slice(Math.max(0, start - 28), Math.min(text.length, start + query.length + 70));
      jump.append(element('strong', item.data.title + ' · ' + source), element('small', snippet, 'muted'));
      row.append(jump);
      if (entry) row.append(button('Исправить', () => {
        returnQuery = field.value;
        choose('Исправить распознанный текст', (dialog, closeCorrection) => {
          const form = element('form'), edit = element('input'), submit = element('button', 'Сохранить', 'primary');
          edit.value = entry.text; submit.type = 'submit';
          form.append(labelled('Текст рукописи', edit), submit, button('Отмена', () => { closeCorrection(); openSearchDialog(options, returnQuery); }));
          form.onsubmit = async event => {
            event.preventDefault();
            if (scope() !== owner) return;
            const latest = getItem(item.id);
            if (!latest) return;
            try {
              await save({ ...latest.data, handwriting: (latest.data.handwriting ?? []).map(line =>
                line.key === entry.key ? { ...line, text: edit.value.trim(), corrected: true } : line) }, { item: latest });
              closeCorrection(); openSearchDialog(options, returnQuery);
            } catch (error) { report(error); }
          };
          dialog.append(form);
        });
      }));
      results.append(row);
    }

    async function search() {
      if (!openSearch()) return;
      pdfsInFlight?.abort();
      const searchRun = new AbortController();
      pdfsInFlight = searchRun;
      const mine = ++generation, query = searchText(field.value);
      results.replaceChildren();
      if (!query) { state.textContent = 'Введи слово или фразу.'; return; }
      const list = records(), pdfs = [];
      for (const item of list) {
        const { data } = item;
        result(item, data.title, 'Название');
        if (isPythonNotebook(data)) {
          for (const [index, cell] of data.cells.entries()) result(item, cell.source, 'Ячейка ' + (index + 1), { cell: cell.id });
        }
        if (data.body) result(item, data.body, 'Текст', { text: true });
        for (const [i, page] of (data.pages ?? []).entries()) {
          const source = data.kind === 'board' ? 'Доска' : 'Страница ' + (i + 1);
          for (const text of page.texts ?? []) result(item, text.text, source, { page: page.id, x: text.x, y: text.y, field: text.id });
          const valid = (data.handwriting ?? []).filter(entry => entry.page === page.id);
          if (valid.length) {
            const lines = new Map(handwritingLines(page).map(line => [line.key, line]));
            for (const entry of valid) {
              const line = lines.get(entry.key);
              if (line) result(item, entry.text, source + ' · рукопись', { page: line.page, x: line.x, y: line.y }, entry);
            }
          }
        }
        for (const bookmark of data.bookmarks ?? []) result(item, bookmark.label, 'Закладка', bookmark);
        for (const file of data.attachments ?? []) {
          result(item, file.name, 'Вложение', { file: file.id });
          if (file.mime === 'application/pdf') pdfs.push([item, file]);
        }
      }
      const live = () => mine === generation && openSearch();
      let unavailable = 0, scans = 0;
      if (pdfs.length) state.textContent = 'Ищу в текстовом слое PDF…';
      for (let i = 0; i < pdfs.length && live(); i += 3) {
        await Promise.all(pdfs.slice(i, i + 3).map(async ([item, file]) => {
          try {
            const pages = await pdfSearchPages(owner, file.id, { signal: searchRun.signal, file });
            if (!live()) return;
            if (!pages.some(Boolean)) scans++;
            pages.forEach((text, index) => result(item, text, file.name + ' · стр. ' + (index + 1), { file: file.id, pdfPage: index + 1 }));
          } catch { unavailable++; }
        }));
      }
      if (live()) state.textContent = (results.childElementCount ? 'Найдено: ' + results.childElementCount : 'Ничего не найдено') +
        (scans ? ' · PDF без текстового слоя: ' + scans : '') + (unavailable ? ' · Недоступно PDF: ' + unavailable : '');
    }

    const index = button('Распознать рукопись', async () => {
      const lang = language.value;
      index.disabled = language.disabled = true;
      let completed = 0, processed = 0;
      const work = records().filter(item => item.data.pages?.some(page => page.strokes?.length));
      try {
        for (const item of work) {
          if (!openSearch()) break;
          const saved = new Map((item.data.handwriting ?? []).map(entry => [entry.key, entry]));
          const entries = [];
          const lines = item.data.pages.flatMap(handwritingLines);
          for (const { strokes, width, height, ...line } of lines) {
            if (!openSearch()) break;
            const existing = saved.get(line.key);
            if (existing?.corrected || existing?.language === lang) entries.push(existing);
            else {
              indexState.textContent = item.data.title + ' · распознаю строку ' + (entries.length + 1) + ' из ' + lines.length;
              const text = await recognizeInk(strokes, lang, width, height, signal);
              entries.push({ ...line, text, language: lang });
              processed++;
            }
          }
          const latest = getItem(item.id);
          if (!openSearch()) break;
          if (latest?.operation === item.operation && JSON.stringify(entries) !== JSON.stringify(item.data.handwriting ?? [])) {
            await save({ ...latest.data, handwriting: entries }, { item: latest });
          }
          completed++;
        }
        indexState.textContent = 'Заметок проверено: ' + completed + ' · Новых строк: ' + processed;
        if (openSearch()) void search();
      } catch (error) { indexState.textContent = error.message; }
      finally { index.disabled = language.disabled = false; }
    });
    if (window.NotesAndroid?.recognizeIndexed) indexControls.append(language, index);
    else indexState.textContent = 'Рукопись для поиска можно распознать в приложении на Android.';
    field.oninput = () => { generation++; pdfsInFlight?.abort(); clearTimeout(debounce); debounce = setTimeout(search, 180); };
    dialog.append(field, state, indexControls, indexState, results, button('Закрыть', close));
    field.value = initial;
    if (initial) queueMicrotask(search);
    field.focus();
  });
}
