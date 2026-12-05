(() => {
  'use strict';

  const B = window.B;
  const blocks = new Set(['DIV', 'P', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'BLOCKQUOTE', 'PRE', 'LI']);
  const palettes = {yellow:'#ffe18a', green:'#b9e8a7', blue:'#b9dcff', pink:'#ffd0e1'};
  const inlineMarks = [['bold','strong'],['italic','em'],['underline','u'],['strike','s'],['highlight','mark']];
  const tools = [
    ['bold','Жирный','<strong>Ж</strong>'], ['italic','Курсив','<em>К</em>'], ['underline','Подчёркнутый','<u>П</u>'],
    ['strikeThrough','Зачёркнутый','<s>З</s>'], ['heading','Заголовок','Н'], ['link','Ссылка','Ссылка'],
    ['insertUnorderedList','Маркированный список','• Список'], ['insertOrderedList','Нумерованный список','1. Список'],
    ['checkbox','Чекбокс','☑'], ['quote','Цитата','❝'], ['code','Код','&lt;/&gt;']
  ];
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

  function appendMarked(container, node, marks, href) {
    if (href) {
      let anchor = container.lastChild;
      if (anchor?.nodeName !== 'A' || anchor.getAttribute('href') !== href) {
        anchor = container.ownerDocument.createElement('a');
        anchor.setAttribute('href', href);
        container.append(anchor);
      }
      container = anchor;
    }
    for (const [key, tag] of inlineMarks) {
      if (!marks[key]) continue;
      const color = key === 'highlight' ? marks[key] : undefined;
      let mark = container.lastElementChild;
      if (mark !== container.lastChild || mark?.localName !== tag || (color && mark.dataset.color !== color)) {
        mark = container.ownerDocument.createElement(tag);
        if (color) mark.dataset.color = color;
        container.append(mark);
      }
      container = mark;
    }
    container.append(node);
  }

  function colorName(value) {
    const color = value.toLowerCase().replace(/\s/g, '');
    return Object.keys(palettes).find(name => {
      const hex = palettes[name];
      const rgb = hex.slice(1).match(/../g).map(channel => parseInt(channel, 16)).join(',');
      return color === hex || color === `rgb(${rgb})` || color === `rgba(${rgb},1)`;
    });
  }

  function checkControl(doc, checked) {
    const box = doc.createElement('input');
    box.type = 'checkbox';
    box.dataset.noteCheck = '';
    box.contentEditable = 'false';
    box.setAttribute('aria-label', 'Отметить пункт');
    if (checked) box.defaultChecked = true;
    return box;
  }

  // WebViews emit different markup for formatting commands. Rebuild only the
  // supported elements, with fixed attributes and a small set of colors.
  function cleanBlocks(source, doc) {
    const result = doc.createElement('div');
    function collect(parent, out, tag, inherited, inheritedLink, depth, keepEmpty) {
      if (depth > 100) return;
      const start = out.childElementCount;
      const check = Array.from(parent.children).find(child => child.matches('input[type=checkbox][data-note-check]'));
      let block;
      function ensureBlock() {
        if (!block) {
          block = doc.createElement(tag);
          if (check && out.childElementCount === start) block.append(checkControl(doc, check.checked));
        }
        return block;
      }
      function append(node, marks, href) {
        appendMarked(ensureBlock(), node, marks, href);
      }
      function flush() {
        if (block) out.append(block);
        block = undefined;
      }
      function visit(node, marks, href, level) {
        if (level > 100) return;
        if (node.nodeType === 3) {
          // Blink and WebKit may use line-feed text nodes or BRs for a soft break.
          plain(node.data).split('\n').forEach((line, index) => {
            if (index) append(doc.createElement('br'), marks, href);
            if (line) append(doc.createTextNode(line), marks, href);
          });
          return;
        }
        if (node.nodeType !== 1 || node.namespaceURI !== htmlNamespace || discarded.has(node.tagName)) return;
        if (node.tagName === 'BR') {
          append(doc.createElement('br'), marks, href);
          return;
        }
        if (node.tagName === 'INPUT') return;
        marks = {...marks};
        const weight = node.style.fontWeight;
        const numericWeight = Number.parseInt(weight, 10);
        if (weight === 'normal' || numericWeight < 600) marks.bold = false;
        else if (node.matches('b,strong') || weight === 'bold' || numericWeight >= 600) marks.bold = true;
        if (node.matches('i,em') || /italic|oblique/.test(node.style.fontStyle)) marks.italic = true;
        if (node.style.fontStyle === 'normal') marks.italic = false;
        const decoration = node.style.textDecorationLine || node.style.textDecoration;
        if (node.matches('u') || decoration.includes('underline')) marks.underline = true;
        if (node.matches('s,strike,del') || decoration.includes('line-through')) marks.strike = true;
        if (decoration === 'none') marks.underline = marks.strike = false;
        if (node.matches('mark') && Object.hasOwn(palettes, node.dataset.color)) marks.highlight = node.dataset.color;
        if (node.style.backgroundColor) marks.highlight = colorName(node.style.backgroundColor);
        if (node.tagName === 'A') href = webAddress(node.getAttribute('href'));
        if (node.matches('ol,ul')) {
          flush();
          const list = doc.createElement(node.localName);
          for (const child of node.children) {
            if (child.tagName !== 'LI') continue;
            const item = doc.createElement('li');
            collect(child, item, 'p', marks, href, level + 1, true);
            list.append(item);
          }
          if (list.childElementCount) out.append(list);
        } else if (blocks.has(node.tagName)) {
          flush();
          const next = /^H[1-6]$/.test(node.tagName) ? 'h3' : node.matches('blockquote,pre') ? node.localName : 'p';
          collect(node, out, next, marks, href, level + 1, true);
        } else {
          for (const child of node.childNodes) visit(child, marks, href, level + 1);
        }
      }
      for (const child of parent.childNodes) visit(child, inherited, inheritedLink, depth);
      if ((keepEmpty || check) && out.childElementCount === start && !block) ensureBlock().append(doc.createElement('br'));
      flush();
    }
    collect(source, result, 'p', {}, '', 0, false);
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

  const bodyText = root => Array.from(root.children, block => block.matches('ol,ul')
    ? Array.from(block.children, bodyText).join('\n') : blockText(block)).join('\n');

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
    return {text, html: clean.querySelector('h3,strong,a,em,u,s,mark,ol,ul,blockquote,pre,input') ? clean.innerHTML : null};
  }

  function render(root, value) {
    root.classList.add('note-rich-content');
    root.replaceChildren(...loadBlocks(value, root.ownerDocument));
    for (const anchor of root.querySelectorAll('a[href]')) setLink(anchor, anchor.getAttribute('href'));
    for (const box of root.querySelectorAll('input[data-note-check]')) box.disabled = true;
  }

  function mount(root, onChange) {
    const doc = root.ownerDocument;
    root.classList.add('note-editor');
    root.innerHTML = `<div class="note-editor-toolbar" role="group" aria-label="Формат текста">
      ${tools.map(([command,label,face]) => `<button type="button" class="btn sm" data-note-tool="${command}" aria-label="${label}" title="${label}" ${command === 'link' ? 'aria-expanded' : 'aria-pressed'}="false">${face}</button>`).join('')}
      <label class="note-color" title="Выделение цветом"><span aria-hidden="true">Цвет</span><select data-note-color aria-label="Выделение цветом">
        <option value="">Выбрать цвет</option><option value="yellow">Жёлтый</option><option value="green">Зелёный</option>
        <option value="blue">Голубой</option><option value="pink">Розовый</option><option value="clear">Снять цвет</option>
      </select></label>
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
    <div class="note-editor-input note-rich-content" contenteditable="true" tabindex="0" role="textbox" aria-label="Текст записи" aria-multiline="true" data-placeholder="Напишите запись"></div>`;
    const input = root.querySelector('.note-editor-input');
    const toolbar = root.querySelector('.note-editor-toolbar');
    const toggles = toolbar.querySelectorAll('[aria-pressed]');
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
    const blockTags = {heading:'h3', quote:'blockquote', code:'pre'};
    function within(range, selector) {
      return range && ancestor(range.startContainer, selector) && ancestor(range.endContainer, selector);
    }
    function checkBlock(range) {
      return ancestor(range.startContainer, 'p,h3,blockquote,pre,li');
    }
    function refreshTools() {
      const range = currentRange();
      for (const control of toggles) {
        const tool = control.dataset.noteTool;
        const active = range && (blockTags[tool] ? within(range, blockTags[tool]) : tool === 'checkbox'
          ? checkBlock(range)?.querySelector(':scope > input[data-note-check]') : doc.queryCommandState(tool));
        control.setAttribute('aria-pressed', String(Boolean(active)));
      }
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
      if (blockTags[tool]) {
        const tag = blockTags[tool];
        doc.execCommand('formatBlock', false, within(range, tag) ? 'p' : tag);
      } else if (tool === 'checkbox') {
        let block = checkBlock(range);
        if (!block) {
          doc.execCommand('formatBlock', false, 'p');
          block = checkBlock(currentRange()) || input.firstElementChild;
        }
        if (block) {
          const existing = block.querySelector(':scope > input[data-note-check]');
          if (existing) existing.remove();
          else block.prepend(checkControl(doc, false));
        }
      } else doc.execCommand(tool);
      edited();
    });
    const colorControl = toolbar.querySelector('[data-note-color]');
    colorControl.addEventListener('focus', capture);
    colorControl.addEventListener('change', event => {
      const color = event.target.value;
      event.target.value = '';
      if (!color || composing) return;
      capture();
      restore();
      doc.execCommand('styleWithCSS', false, true);
      doc.execCommand('hiliteColor', false, palettes[color] || 'transparent');
      doc.execCommand('styleWithCSS', false, false);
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

  B.noteEditor = {mount, render};
})();
