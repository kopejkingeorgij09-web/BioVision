import { createSurface } from './ink.js';
import { button, element } from './text.js';
import { notebookViewport } from './viewports.js';
import { mountPdfBackground, openPdf, pdfPageSizes } from './pdf-pages.js';
import { choose, labelled, report, select } from './ui.js';

const pdfPaperWidth = 1000;

// Page placeholders keep native scrolling, the page outline and search targets
// available even when their drawing surfaces are outside the viewport.
export function mountNotebook({ root, parent = root, toolbar, key, getData, library, options, signal,
  mutate, attach, blank, render, viewerPdf, updatePage, initialPage, onPage }) {
  const pages = element('div', undefined, 'pages');
  parent.append(pages);
  const zoom = notebookViewport(root, pages, key, signal);
  const handles = new Map(), pdfs = new Map();
  function loadPdf(fileId) {
    if (viewerPdf) return Promise.resolve(viewerPdf);
    const file = getData().attachments?.find(entry => entry.id === fileId);
    if (!file) return Promise.reject(new Error('Вложение PDF недоступно.'));
    let cached = pdfs.get(fileId);
    if (!cached) {
      cached = openPdf(library, file, signal);
      pdfs.set(fileId, cached);
      cached.catch(() => pdfs.delete(fileId));
    }
    return cached;
  }
  function mount(paper) {
    const handle = handles.get(paper);
    if (!handle || handle.life || signal.aborted) return;
    const data = updatePage ? handle.data : getData().pages.find(entry => entry.id === paper.dataset.pageId);
    if (!data) return;
    const life = new AbortController();
    handle.life = life;
    if (data.pdf) mountPdfBackground(paper, root, loadPdf(data.pdf.fileId), data.pdf.page, life.signal);
    const surface = createSurface(paper, structuredClone(data), {
      ...options(), signal: life.signal, board: false,
      width: data.pdf ? pdfPaperWidth : data.paperSize?.width ?? 794,
      pinch: zoom.pinch,
      commit(next, history) {
        handle.data = next;
        if (updatePage) updatePage(next, history);
        else {
          const note = getData();
          mutate({ ...note, pages: note.pages.map(page => page.id === data.id ? next : page) }, history);
        }
      },
    });
    handle.detach = attach?.(surface);
  }
  function unmount(paper) {
    const handle = handles.get(paper);
    if (!handle?.life) return;
    handle.life.abort();
    handle.detach?.();
    handle.life = null;
    paper.replaceChildren();
  }
  function releaseIfIdle(paper) {
    if (handles.get(paper)?.outside && !paper.contains(document.activeElement) && !paper.matches(':active')) unmount(paper);
  }
  const observer = typeof IntersectionObserver === 'function' ? new IntersectionObserver(entries => {
    for (const { target, isIntersecting } of entries) {
      const handle = handles.get(target);
      if (!handle) continue;
      handle.outside = !isIntersecting;
      if (isIntersecting) mount(target);
      else releaseIfIdle(target);
    }
  }, { root, rootMargin: '100% 0px' }) : null;
  // A scroll can take the focused text field or a captured pen off screen.
  // Finish its interaction, then release the surface without a second scroll.
  for (const name of ['focusout', 'pointerup', 'pointercancel']) {
    pages.addEventListener(name, event => {
      const paper = event.target.closest('.page');
      if (handles.get(paper)?.outside) requestAnimationFrame(() => releaseIfIdle(paper));
    }, { signal });
  }
  signal.addEventListener('abort', () => {
    observer?.disconnect();
    for (const paper of handles.keys()) unmount(paper);
    handles.clear();
  }, { once: true });

  const sheetData = getData();
  const sheets = sheetData.pages.map((page, index) => {
    const wrapper = element('section', undefined, 'page-wrap');
    const label = element('div', undefined, 'page-label');
    const text = 'Страница ' + (index + 1);
    label.append(element('span', page.pdf && !viewerPdf ? text + ' · PDF ' + page.pdf.page : text));
    const paper = element('div', undefined, 'paper page ' + (page.pdf ? 'pdf-paper' : sheetData.paper));
    paper.dataset.pageId = page.id;
    paper.dataset.pageWidth = page.pdf ? pdfPaperWidth : page.paperSize?.width ?? 794;
    paper.setAttribute('aria-label', text);
    const size = page.pdf ?? page.paperSize;
    if (size) paper.style.aspectRatio = size.width + ' / ' + size.height;
    if (page.pdf) paper.dataset.pdfPage = page.pdf.page;
    handles.set(paper, { data: page });
    if (!viewerPdf) {
      const actions = element('div', undefined, 'page-actions');
      const insert = button('＋ Лист', () => addPage(page.id));
      insert.setAttribute('aria-label', 'Вставить лист после страницы ' + (index + 1));
      actions.append(insert);
      if (sheetData.pages.length > 1) actions.append(button('Удалить', () => {
        if (!confirm('Удалить страницу ' + (index + 1) + '?')) return;
        const note = getData();
        mutate({ ...note, pages: note.pages.filter(item => item.id !== page.id) });
        render();
        jumpTo(note.pages[index + 1]?.id ?? note.pages[index - 1]?.id);
      }));
      label.append(actions);
    }
    wrapper.append(label, paper);
    pages.append(wrapper);
    if (observer) observer.observe(paper);
    if (!index || !observer) mount(paper);
    return paper;
  });
  function jumpTo(id) {
    if (id == null) return;
    const paper = root.querySelector('[data-page-id="' + CSS.escape(id) + '"]');
    if (!paper) return;
    const rect = paper.parentElement.getBoundingClientRect();
    root.scrollTop += rect.top - root.getBoundingClientRect().top - 8;
  }
  function addPage(after = getData().pages.at(-1)?.id) {
    const note = getData();
    const page = blank();
    const index = note.pages.findIndex(item => item.id === after) + 1;
    mutate({ ...note, pages: [...note.pages.slice(0, index), page, ...note.pages.slice(index)] });
    render();
    jumpTo(page.id);
  }
  toolbar.append(...zoom.controls);
  if (!viewerPdf) {
    toolbar.append(button('＋ Страница', () => addPage()));
    pages.append(button('＋ Страница', () => addPage()));
  }
  function currentPage() {
    const y = root.getBoundingClientRect().top + Math.min(root.clientHeight / 3, 120);
    let lo = 0, hi = sheets.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (sheets[mid].getBoundingClientRect().bottom < y) lo = mid + 1;
      else hi = mid;
    }
    return Math.max(1, Math.min(sheets.length, lo + 1));
  }
  if (onPage) {
    const indicator = element('span', undefined, 'pdf-scroll-position');
    const prev = button('‹', () => goTo(currentPage() - 1));
    const next = button('›', () => goTo(currentPage() + 1));
    prev.setAttribute('aria-label', 'Предыдущая страница PDF');
    next.setAttribute('aria-label', 'Следующая страница PDF');
    toolbar.append(prev, indicator, next);
    function goTo(index) {
      jumpTo(sheets[index - 1]?.dataset.pageId);
      update();
    }
    let frame = 0;
    function update() {
      frame = 0;
      const index = currentPage();
      indicator.textContent = index + ' / ' + sheets.length;
      prev.disabled = index <= 1;
      next.disabled = index >= sheets.length;
      onPage(index);
    }
    root.addEventListener('scroll', () => { frame ||= requestAnimationFrame(update); }, { passive: true, signal });
    signal.addEventListener('abort', () => cancelAnimationFrame(frame), { once: true });
    if (initialPage > 1) goTo(Math.min(initialPage, sheets.length));
    else update();
  }
  return { mount };
}

export function insertNotebookPdf({ root, getData, library, signal, mutate, blank, render, fileId }) {
  const files = (getData().attachments ?? []).filter(file => file.mime === 'application/pdf');
  if (!files.length) return;
  choose('Вставить PDF в тетрадь', (dialog, close, life) => {
    const file = select(Object.fromEntries(files.map(item => [item.id, item.name])), fileId ?? files[0].id, 'PDF');
    const places = Object.fromEntries(getData().pages.map((page, index) => [page.id, 'После страницы ' + (index + 1)]));
    const position = select({ '': 'В начало тетради', ...places }, '', 'Позиция');
    const actions = element('div', undefined, 'dialog-actions');
    const status = element('p', undefined, 'muted');
    const apply = button('Вставить страницы', async () => {
      if (apply.disabled) return;
      const selected = files.find(item => item.id === file.value);
      if (!selected) return;
      apply.disabled = true;
      status.textContent = 'Готовлю страницы…';
      const load = new AbortController();
      const cancel = () => load.abort();
      signal.addEventListener('abort', cancel, { once: true });
      life.addEventListener('abort', cancel, { once: true });
      try {
        const document = await openPdf(library, selected, load.signal);
        const sizes = await pdfPageSizes(document, { library, id: selected.id, signal: load.signal });
        if (signal.aborted || life.aborted) return;
        const note = getData();
        const latest = note.attachments?.find(item => item.id === selected.id);
        if (!latest) return;
        const index = note.pages.findIndex(page => page.id === position.value) + 1;
        const inserted = sizes.map(([width, height], i) => {
          const marks = latest.marks?.['page-' + (i + 1)];
          return { ...blank(), strokes: structuredClone(marks?.strokes ?? []), texts: structuredClone(marks?.texts ?? []),
            pdf: { fileId: selected.id, page: i + 1, width, height } };
        });
        await mutate({ ...note, pages: [...note.pages.slice(0, index), ...inserted, ...note.pages.slice(index)] });
        if (signal.aborted || life.aborted) return;
        close();
        render();
        const first = root.querySelector('[data-page-id="' + CSS.escape(inserted[0].id) + '"]');
        if (first) root.scrollTop += first.parentElement.getBoundingClientRect().top - root.getBoundingClientRect().top - 8;
      } catch (error) {
        if (!load.signal.aborted) { status.textContent = error.message; report(error); }
      } finally {
        cancel();
        signal.removeEventListener('abort', cancel);
        life.removeEventListener('abort', cancel);
        apply.disabled = false;
      }
    }, 'primary');
    actions.append(button('Отмена', close), apply);
    dialog.append(labelled('PDF', file), labelled('Позиция', position), status, actions);
  });
}
