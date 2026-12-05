const combinations = {
  KeyB: 'bold', KeyI: 'italic', KeyU: 'link',
  'Shift+KeyU': 'underline', 'Shift+KeyX': 'strikeThrough', 'Shift+KeyK': 'code',
  'Shift+KeyP': 'spoiler', 'Shift+KeyI': 'quote', Backslash: 'removeFormat',
};
const marks = { bold: ['**', '**'], italic: ['*', '*'], underline: ['<u>', '</u>'],
  strikeThrough: ['~~', '~~'], code: ['`', '`'], spoiler: ['||', '||'] };
const spoilerColor = 'rgb(109, 91, 116)';
const safeTags = new Set(['BR', 'DIV', 'P', 'BLOCKQUOTE', 'STRONG', 'EM', 'U', 'S', 'CODE']);
const semantic = { B: 'STRONG', I: 'EM', STRIKE: 'S', DEL: 'S' };

function actionFor(event) {
  if (event.isComposing || event.altKey || !(event.metaKey || event.ctrlKey)) return;
  return combinations[(event.shiftKey ? 'Shift+' : '') + event.code];
}

function secureLink(value) {
  try {
    const url = new URL(value.trim());
    if (['https:', 'http:'].includes(url.protocol)) return url.href;
  } catch { /* Leave the editor unchanged. */ }
}

function sanitizedHtml(html) {
  const source = document.createElement('template');
  source.innerHTML = html;
  const output = document.createElement('div');
  function copy(parent, node) {
    if (node.nodeType === 3) { parent.append(node.data); return; }
    if (node.nodeType !== 1 || ['SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'TEMPLATE'].includes(node.tagName)) return;
    const tag = semantic[node.tagName] ?? node.tagName;
    const url = tag === 'A' && secureLink(node.getAttribute('href') ?? '');
    const decorations = node.style?.textDecorationLine || node.style?.textDecoration || '';
    const formats = [];
    if (url) formats.push('A');
    if (safeTags.has(tag)) formats.push(tag);
    if (/bold|[6-9]00/.test(node.style?.fontWeight)) formats.push('STRONG');
    if (node.style?.fontStyle === 'italic') formats.push('EM');
    if (decorations.includes('underline')) formats.push('U');
    if (decorations.includes('line-through')) formats.push('S');
    if ((node.style?.fontFamily || node.getAttribute('face')) === 'monospace') formats.push('CODE');
    if (node.classList.contains('polya-spoiler') || node.style?.backgroundColor === spoilerColor) formats.push('SPAN');
    for (const format of new Set(formats)) {
      const next = document.createElement(format);
      if (format === 'SPAN') next.className = 'polya-spoiler';
      if (format === 'A') { next.href = url; next.target = '_blank'; next.rel = 'noopener noreferrer'; }
      parent.append(next);
      parent = next;
    }
    for (const child of node.childNodes) copy(parent, child);
  }
  for (const child of source.content.childNodes) copy(output, child);
  return output.innerHTML;
}

export function paintFormatted(field, record) {
  if (typeof record.rich === 'string') {
    field.innerHTML = sanitizedHtml(record.rich);
    const plain = value => String(value ?? '').replace(/\s+/g, '');
    if (plain(field.textContent) === plain(record.text)) return;
  }
  field.textContent = record.text ?? '';
}

function linkForSelection(askLink, apply) {
  if (askLink) askLink(value => {
    const url = secureLink(value);
    if (url) queueMicrotask(() => apply(url));
    return Boolean(url);
  });
}

// Keep plain text for search, older Polya clients and existing export paths.
export function richField(field, record, update, askLink) {
  field.setAttribute('contenteditable', 'true');
  field.setAttribute('role', 'textbox');
  field.setAttribute('aria-multiline', 'true');
  field.classList.add('formatted-field');
  paintFormatted(field, record);
  // Restore the editable markup WebKit and Chromium use for these commands.
  for (const code of field.querySelectorAll('code')) {
    const mono = document.createElement('font');
    mono.setAttribute('face', 'monospace');
    mono.append(...code.childNodes);
    code.replaceWith(mono);
  }
  for (const spoiler of field.querySelectorAll('.polya-spoiler')) {
    spoiler.classList.remove('polya-spoiler');
    spoiler.style.backgroundColor = spoilerColor;
  }
  let formatting = false, previous;
  function changed() {
    const text = field.innerText ?? field.textContent ?? '';
    const html = sanitizedHtml(field.innerHTML);
    const rich = /<(?:strong|em|u|s|code|a|blockquote|span)\b/i.test(html) ? html : null;
    const stamp = JSON.stringify([text, rich]);
    if (stamp === previous) return;
    previous = stamp;
    update({ text, rich }, formatting);
  }
  field.addEventListener('input', () => { if (!formatting) changed(); });
  function commands(...changes) {
    formatting = true;
    try {
      for (const [name, value = null] of changes) document.execCommand(name, false, value);
      for (const link of field.querySelectorAll('a')) {
        link.target = '_blank'; link.rel = 'noopener noreferrer';
      }
      changed();
    } finally { formatting = false; }
  }
  const command = (name, value) => commands([name, value]);
  field.addEventListener('keydown', event => {
    const action = actionFor(event);
    if (!action) return;
    event.preventDefault();
    const selection = window.getSelection();
    const anchor = selection?.anchorNode;
    if (action === 'link') {
      if (!selection?.rangeCount || !field.contains(anchor)) return;
      const range = selection.getRangeAt(0).cloneRange();
      linkForSelection(askLink, url => {
        if (!field.isConnected || !field.contains(range.commonAncestorContainer)) return;
        field.focus(); selection.removeAllRanges(); selection.addRange(range);
        if (range.collapsed) {
          const link = document.createElement('a');
          link.href = url;
          link.textContent = url;
          command('insertHTML', link.outerHTML);
        } else command('createLink', url);
      });
    } else if (action === 'code') {
      const current = document.queryCommandValue('fontName').replace(/["']/g, '').toLowerCase();
      command('fontName', current === 'monospace' ? 'sans-serif' : 'monospace');
    } else if (action === 'spoiler') {
      command('hiliteColor', document.queryCommandValue('backColor') === spoilerColor ? 'transparent' : spoilerColor);
    } else if (action === 'quote') {
      command('formatBlock', document.queryCommandValue('formatBlock').toLowerCase() === 'blockquote' ? 'div' : 'blockquote');
    } else if (action === 'removeFormat') {
      const cleanup = [['removeFormat'], ['unlink']];
      if (document.queryCommandValue('backColor') === spoilerColor) cleanup.push(['hiliteColor', 'transparent']);
      if (document.queryCommandValue('formatBlock').toLowerCase() === 'blockquote') cleanup.push(['formatBlock', 'div']);
      commands(...cleanup);
    } else command(action);
  });
  field.addEventListener('paste', event => {
    const clipboard = event.clipboardData;
    if (!clipboard || clipboard.files.length || Array.from(clipboard.items ?? []).some(item => item.kind === 'file')) return;
    const text = clipboard.getData('text/plain');
    if (!text && !clipboard.getData('text/html')) return;
    event.preventDefault();
    if (text) document.execCommand('insertText', false, text);
  });
  field.addEventListener('drop', event => event.preventDefault());
  field.addEventListener('click', event => {
    const link = event.target.closest('a');
    if (link) {
      if (!event.metaKey && !event.ctrlKey) event.preventDefault();
    } else {
      const spoiler = event.target.closest('.polya-spoiler, [style*="109, 91, 116"]');
      if (spoiler && !field.matches(':focus')) spoiler.classList.toggle('spoiler-revealed');
    }
  });
}

function toggleText(field, [left, right]) {
  const { selectionStart: start, selectionEnd: end, value } = field;
  if (value.slice(start - left.length, start) === left && value.slice(end, end + right.length) === right) {
    const selected = value.slice(start, end);
    field.setRangeText(selected, start - left.length, end + right.length);
    field.setSelectionRange(start - left.length, end - left.length);
    return;
  }
  if (end > start && value.slice(start, start + left.length) === left && value.slice(end - right.length, end) === right) {
    const selected = value.slice(start + left.length, end - right.length);
    field.setRangeText(selected, start, end, 'select');
    return;
  }
  field.setRangeText(left + value.slice(start, end) + right, start, end);
  field.setSelectionRange(start + left.length, end + left.length);
}

export function markdownShortcuts(field, askLink) {
  field.addEventListener('keydown', event => {
    const action = actionFor(event);
    if (!action) return;
    event.preventDefault();
    const changed = () => field.dispatchEvent(new Event('input'));
    const { selectionStart: start, selectionEnd: end, value } = field;
    if (action === 'link') {
      linkForSelection(askLink, url => {
        if (!field.isConnected || field.value !== value) return;
        field.focus();
        const label = value.slice(start, end).replace(/\]/g, '') || url;
        field.setRangeText('[' + label + '](' + url.replace(/\)/g, '%29') + ')', start, end, 'end');
        changed();
      });
      return;
    }
    if (marks[action]) toggleText(field, marks[action]);
    else if (action === 'quote') {
      const from = value.lastIndexOf('\n', start - 1) + 1;
      const after = value.indexOf('\n', end);
      const to = after < 0 ? value.length : after;
      const lines = value.slice(from, to).split('\n');
      const quoted = lines.every(line => line.startsWith('> '));
      field.setRangeText(lines.map(line => quoted ? line.slice(2) : '> ' + line).join('\n'), from, to, 'select');
    } else {
      if (start === end) return;
      let from = start, to = end;
      for (let depth = 0; depth < 8; depth++) {
        const surrounding = Object.values(marks).find(([left, right]) =>
          from >= left.length && value.slice(from - left.length, from) === left && value.slice(to, to + right.length) === right);
        if (!surrounding) break;
        from -= surrounding[0].length;
        to += surrounding[1].length;
      }
      let plain = value.slice(from, to);
      for (let depth = 0; depth < 8; depth++) {
        const reduced = plain.replace(/^> /gm, '')
          .replace(/<u>(.*?)<\/u>|\*\*\*(.*?)\*\*\*|\*\*(.*?)\*\*|\*(.*?)\*|~~(.*?)~~|\|\|(.*?)\|\||\x60([^\x60]*?)\x60|\[([^\]]+)\]\(https?:\/\/[^)]+\)/gi,
            (_, ...groups) => groups.slice(0, 8).find(group => group !== undefined) ?? '');
        if (reduced === plain) break;
        plain = reduced;
      }
      field.setRangeText(plain, from, to, 'select');
    }
    changed();
  });
}
