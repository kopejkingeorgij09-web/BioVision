(() => {
  'use strict';

  const B = window.B;
  const blocks = new Set(['DIV', 'P', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'BLOCKQUOTE', 'PRE', 'LI']);
  const discarded = new Set(['SCRIPT', 'STYLE', 'TEMPLATE', 'IFRAME', 'OBJECT', 'EMBED', 'TEXTAREA']);
  const htmlNamespace = 'http://www.w3.org/1999/xhtml';
  const plain = value => String(value ?? '').replace(/\r\n?/g, '\n');

  function webAddress(value) {
    const address = value?.trim() || '';
    if (!/^https?:\/\//i.test(address) || /[\u0000-\u0020\u007f\\]/u.test(address)) return '';
    try {
      const url = new URL(address);
      return url.hostname && !url.username && !url.password ? url.href : '';
    } catch { return ''; }
  }

  function setLink(anchor, url) {
    anchor.href = url;
    // The bundled WebViews hand main-frame HTTP(S) links to the system browser.
    if (!window.ZOV_BUNDLED && !window.ZovAndroid && !window.ZovDesktop) anchor.target = '_blank';
    anchor.rel = 'noopener noreferrer';
  }

  function appendMarked(container, node, bold, href) {
    if (href) {
      let anchor = container.lastChild;
      if (anchor?.nodeName !== 'A' || anchor.getAttribute('href') !== href) {
        anchor = container.ownerDocument.createElement('a');
        anchor.setAttribute('href', href);
        container.append(anchor);
      }
      container = anchor;
    }
    if (bold) {
      let strong = container.lastChild;
      if (strong?.nodeName !== 'STRONG') {
        strong = container.ownerDocument.createElement('strong');
        container.append(strong);
      }
      container = strong;
    }
    container.append(node);
  }

  // Rebuild into paragraphs, headings, bold, links and line breaks. Browser edit
  // commands can produce different block containers or marks in each WebView.
  function cleanBlocks(source, doc) {
    const result = doc.createElement('div');
    function collect(parent, tag, inheritedBold, inheritedLink, depth, keepEmpty) {
      const start = result.childElementCount;
      let block;
      function append(node, bold, href) {
        block ??= doc.createElement(tag);
        appendMarked(block, node, bold, href);
      }
      function flush() {
        if (block) result.append(block);
        block = undefined;
      }
      function visit(node, bold, href, level) {
        if (level > 100) return;
        if (node.nodeType === 3) {
          // Blink and WebKit may use line-feed text nodes or BRs for a soft break.
          plain(node.data).split('\n').forEach((line, index) => {
            if (index) append(doc.createElement('br'), bold, href);
            if (line) append(doc.createTextNode(line), bold, href);
          });
          return;
        }
        if (node.nodeType !== 1 || node.namespaceURI !== htmlNamespace || discarded.has(node.tagName)) return;
        if (node.tagName === 'BR') {
          append(doc.createElement('br'), bold, href);
          return;
        }
        const weight = node.style.fontWeight;
        const numericWeight = Number.parseInt(weight, 10);
        if (weight === 'normal' || numericWeight < 600) bold = false;
        else if (node.matches('b,strong') || weight === 'bold' || numericWeight >= 600) bold = true;
        if (node.tagName === 'A') href = webAddress(node.getAttribute('href'));
        if (blocks.has(node.tagName)) {
          flush();
          collect(node, /^H[1-6]$/.test(node.tagName) ? 'h3' : 'p', bold, href, level + 1, true);
        } else {
          for (const child of node.childNodes) visit(child, bold, href, level + 1);
        }
      }
      for (const child of parent.childNodes) visit(child, inheritedBold, inheritedLink, depth);
      flush();
      if (keepEmpty && result.childElementCount === start) {
        const empty = doc.createElement(tag);
        empty.append(doc.createElement('br'));
        result.append(empty);
      }
    }
    collect(source, 'p', false, '', 0, false);
    return result;
  }

  function blockText(block) {
    function read(node) {
      if (node.nodeType === 3) return node.data;
      if (node.nodeName === 'BR') return '\n';
      return Array.from(node.childNodes, read).join('');
    }
    const text = read(block);
    // Browsers need one extra line break at the end of a block for the caret.
    let tail = block.lastChild;
    while (tail?.lastChild) tail = tail.lastChild;
    return tail?.nodeName === 'BR' ? text.slice(0, -1) : text;
  }

  const bodyText = root => Array.from(root.children, blockText).join('\n');

  function plainBlocks(text, doc) {
    return plain(text).split('\n').map(line => {
      const block = doc.createElement('p');
      block.append(line || doc.createElement('br'));
      return block;
    });
  }

  function loadBlocks(value, doc) {
    const parts = value?.parts?.length ? value.parts : [value];
    return parts.flatMap((part, index) => {
      const text = plain(part?.text);
      let result;
      if (typeof part?.html === 'string') {
        const inert = doc.createElement('template');
        inert.innerHTML = part.html;
        const cleaned = cleanBlocks(inert.content, doc);
        if (cleaned.childElementCount && bodyText(cleaned) === text) result = [...cleaned.children];
      }
      const lines = result || plainBlocks(text, doc);
      return index ? [...plainBlocks('', doc), ...lines] : lines;
    });
  }

  function serialize(input) {
    const clean = cleanBlocks(input, input.ownerDocument);
    const text = bodyText(clean);
    return {text, html: text && clean.querySelector('h3,strong,a') ? clean.innerHTML : null};
  }

  function mount(root, onChange) {
    const doc = root.ownerDocument;
    root.classList.add('note-editor');
    root.innerHTML = `<div class="note-editor-toolbar" role="group" aria-label="Формат текста">
      <button type="button" class="btn sm" data-note-tool="bold" aria-pressed="false"><strong>Жирный</strong></button>
      <button type="button" class="btn sm" data-note-tool="heading" aria-pressed="false">Заголовок</button>
      <button type="button" class="btn sm" data-note-tool="link" aria-expanded="false">Ссылка</button>
    </div>
    <form class="note-editor-link-form" aria-label="Ссылка" hidden novalidate>
      <label class="field">Текст ссылки<input name="label" type="text" autocomplete="off"></label>
      <label class="field">Адрес ссылки<input name="url" type="url" placeholder="https://…" autocomplete="off"></label>
      <p class="note-editor-link-error" role="alert" hidden></p>
      <div class="note-editor-link-actions">
        <button type="submit" class="btn sm">Сохранить ссылку</button>
        <button type="button" class="btn sm" data-note-cancel>Отмена</button>
        <button type="button" class="btn sm" data-note-unlink hidden>Убрать ссылку</button>
        <a class="note-editor-link-open" hidden>Открыть ссылку</a>
      </div>
    </form>
    <div class="note-editor-input" contenteditable="true" tabindex="0" role="textbox" aria-label="Текст записи" aria-multiline="true" data-placeholder="Напишите запись"></div>`;
    const input = root.querySelector('.note-editor-input');
    const toolbar = root.querySelector('.note-editor-toolbar');
    const bold = toolbar.querySelector('[data-note-tool="bold"]');
    const heading = toolbar.querySelector('[data-note-tool="heading"]');
    const link = toolbar.querySelector('[data-note-tool="link"]');
    const form = root.querySelector('.note-editor-link-form');
    const error = form.querySelector('[role="alert"]');
    const external = form.querySelector('a');
    const unlink = form.querySelector('[data-note-unlink]');
    const fields = form.elements;
    let savedRange, draft, composing = false, previous;

    function contains(range) {
      return range && input.contains(range.startContainer) && input.contains(range.endContainer);
    }
    function currentRange() {
      const selection = doc.getSelection();
      const range = selection?.rangeCount ? selection.getRangeAt(0) : null;
      return contains(range) ? range : null;
    }
    function capture() {
      const range = currentRange();
      if (range) savedRange = range.cloneRange();
    }
    function restore(range = savedRange) {
      const current = doc.activeElement === input ? currentRange() : null;
      if (current && (!contains(range) || current.compareBoundaryPoints(Range.START_TO_START, range) === 0 &&
          current.compareBoundaryPoints(Range.END_TO_END, range) === 0)) return current;
      input.focus({preventScroll: true});
      const selection = doc.getSelection();
      if (!contains(range)) {
        range = doc.createRange();
        range.selectNodeContents(input.lastElementChild || input);
        range.collapse(false);
      }
      selection.removeAllRanges();
      selection.addRange(range);
      return range;
    }
    function ancestor(node, selector) {
      const element = node.nodeType === 1 ? node : node.parentElement;
      const found = element?.closest(selector);
      return found && input.contains(found) ? found : null;
    }
    function insideHeading(range) {
      return range && ancestor(range.startContainer, 'h3') && ancestor(range.endContainer, 'h3');
    }
    function refreshTools() {
      const range = currentRange();
      bold.setAttribute('aria-pressed', String(Boolean(range && doc.queryCommandState('bold'))));
      heading.setAttribute('aria-pressed', String(Boolean(insideHeading(range))));
    }
    function edited(force = false) {
      if (composing && !force) return;
      capture();
      refreshTools();
      const next = serialize(input);
      input.dataset.empty = String(!next.text.trim());
      if (next.text === previous?.text && next.html === previous?.html) return;
      previous = next;
      onChange(next);
    }

    function closeLink(refocus) {
      const range = draft?.range;
      draft = null;
      form.hidden = true;
      error.hidden = true;
      link.setAttribute('aria-expanded', 'false');
      if (refocus) restore(range);
    }
    function openLink(clicked = null) {
      if (draft && !clicked) { closeLink(true); return; }
      const range = restore().cloneRange();
      const a = ancestor(range.startContainer, 'a');
      const existing = clicked || (a && a === ancestor(range.endContainer, 'a') ? a : null);
      const label = existing?.textContent ?? range.toString().replace(/\s*\n\s*/g, ' ');
      const href = webAddress(existing?.getAttribute('href'));
      draft = {range, existing, label};
      fields.label.value = label;
      fields.url.value = href;
      unlink.hidden = !existing;
      external.hidden = !href;
      if (href) setLink(external, href);
      else external.removeAttribute('href');
      form.hidden = false;
      link.setAttribute('aria-expanded', 'true');
      if (!clicked) (label ? fields.url : fields.label).focus();
    }
    form.addEventListener('submit', event => {
      event.preventDefault();
      if (!draft) return;
      const {range, existing, label: oldLabel} = draft;
      const label = fields.label.value.trim();
      const url = webAddress(fields.url.value);
      if (!label || !url) {
        error.textContent = label ? 'Введите адрес, начинающийся с https:// или http://.' : 'Введите текст ссылки.';
        error.hidden = false;
        (label ? fields.url : fields.label).focus();
        return;
      }
      closeLink(false);
      if (existing && input.contains(existing)) range.selectNode(existing);
      restore(range);
      if (!range.collapsed && label === oldLabel) {
        doc.execCommand('createLink', false, url);
      } else {
        const anchor = doc.createElement('a');
        setLink(anchor, url);
        anchor.textContent = label;
        doc.execCommand('insertHTML', false, anchor.outerHTML);
      }
      const selection = doc.getSelection();
      if (selection?.rangeCount) selection.collapseToEnd();
      edited();
    });
    form.addEventListener('input', () => { error.hidden = true; });
    form.addEventListener('keydown', event => {
      if (event.key === 'Escape' && !event.isComposing) { event.preventDefault(); event.stopPropagation(); closeLink(true); }
    });
    form.querySelector('[data-note-cancel]').addEventListener('click', () => closeLink(true));
    unlink.addEventListener('click', () => {
      if (!draft?.existing || !input.contains(draft.existing)) return;
      const {range, existing} = draft;
      closeLink(false);
      range.selectNode(existing);
      restore(range);
      doc.execCommand('unlink');
      edited();
    });

    toolbar.addEventListener('pointerdown', capture);
    toolbar.addEventListener('mousedown', event => {
      if (event.target.closest('button')) event.preventDefault();
    });
    toolbar.addEventListener('click', event => {
      const tool = event.target.closest('[data-note-tool]')?.dataset.noteTool;
      if (!tool || composing) return;
      if (tool === 'link') { openLink(); return; }
      closeLink(false);
      const range = restore();
      if (tool === 'heading') doc.execCommand('formatBlock', false, insideHeading(range) ? 'p' : 'h3');
      else doc.execCommand('bold');
      edited();
    });
    function selectionChanged() {
      if (doc.activeElement !== input) return;
      capture();
      refreshTools();
    }
    doc.addEventListener('selectionchange', selectionChanged);
    input.addEventListener('focus', () => doc.execCommand('defaultParagraphSeparator', false, 'p'));
    input.addEventListener('input', event => {
      if (draft) closeLink(false);
      if (!event.isComposing) edited();
    });
    input.addEventListener('compositionstart', () => { composing = true; });
    input.addEventListener('compositionend', () => { composing = false; edited(); });
    input.addEventListener('paste', event => {
      event.preventDefault();
      const text = event.clipboardData?.getData('text/plain');
      if (text) doc.execCommand('insertText', false, text);
    });
    input.addEventListener('drop', event => event.preventDefault());
    input.addEventListener('keydown', event => {
      if (event.key === 'Escape' && draft && !event.isComposing) {
        event.preventDefault();
        event.stopPropagation();
        closeLink(false);
      }
      if ((event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && !event.isComposing && event.code === 'KeyK') {
        event.preventDefault();
        capture();
        openLink();
      }
    });
    input.addEventListener('click', event => {
      const anchor = event.target.closest('a');
      if (!anchor) {
        if (draft) closeLink(false);
        return;
      }
      event.preventDefault();
      if (currentRange()?.collapsed) {
        capture();
        openLink(anchor);
      }
    });

    function set(value) {
      closeLink(false);
      savedRange = null;
      composing = false;
      input.replaceChildren(...loadBlocks(value, doc));
      previous = serialize(input);
      input.dataset.empty = String(!previous.text.trim());
      refreshTools();
    }
    set();
    return {
      set,
      focus: () => input.focus({preventScroll: true}),
      flush: () => edited(true),
      isComposing: () => composing,
      destroy: () => doc.removeEventListener('selectionchange', selectionChanged)
    };
  }

  B.noteEditor = {mount};
})();
