import { markdownShortcuts } from './text-format.js';

export function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

export function button(label, run, className) {
  const control = element('button', label, className);
  control.type = 'button';
  control.addEventListener('click', run);
  return control;
}

function math(formula, block) {
  const node = element(block ? 'div' : 'span', formula, 'formula');
  if (window.katex) window.katex.render(formula, node, { displayMode: block, throwOnError: false, trust: false });
  else node.title = 'Для отображения формулы нужна загруженная библиотека KaTeX';
  return node;
}

const inlineTokens = /\[\[(?<id>[a-f0-9-]{36})(?:\|(?<title>[^\]]+))?\]\]|`(?<code>[^`]+)`|\$(?<formula>[^$\n]+)\$|<u>(?<underline>.+?)<\/u>|~~(?<strike>.+?)~~|\|\|(?<spoiler>.+?)\|\||\*\*\*(?<both>.+?)\*\*\*|\*\*(?<bold>.+?)\*\*|\*(?<italic>[^*]+)\*|\[(?<label>[^\]]+)\]\((?<url>https?:\/\/[^)\s]+)\)/gi;

// Reuse the editor's link grammar when looking up references from other notes.
export function noteReferences(body = '') {
  const ids = new Set();
  let block = '';
  function collect(line, depth = 0) {
    if (depth >= 8) return;
    for (const { groups } of line.matchAll(inlineTokens)) {
      if (groups.id) ids.add(groups.id);
      const formatted = groups.both || groups.bold || groups.italic || groups.underline || groups.strike || groups.spoiler;
      if (formatted) collect(formatted, depth + 1);
    }
  }
  for (const line of body.split('\n')) {
    const trimmed = line.trim();
    if (block) {
      if (block === fence ? trimmed.startsWith(fence) : trimmed === block) block = '';
      continue;
    }
    if (trimmed.startsWith(fence) || trimmed === '$$') {
      block = trimmed === '$$' ? '$$' : fence;
      continue;
    }
    collect(line);
  }
  return ids;
}

function inline(target, text, openNote, depth = 0) {
  if (depth >= 8) { target.append(text); return; }
  let previous = 0;
  for (const match of text.matchAll(inlineTokens)) {
    target.append(text.slice(previous, match.index));
    const { id, title, code, formula, both, bold, italic, label, url, underline, strike, spoiler } = match.groups;
    if (id || url) {
      const link = element('a', id ? title || 'Заметка' : label);
      link.href = id ? '#note=' + id : url;
      if (id && openNote) link.onclick = event => { event.preventDefault(); openNote(id); };
      if (url) { link.target = '_blank'; link.rel = 'noopener noreferrer'; }
      target.append(link);
    } else if (formula) target.append(math(formula, false));
    else if (code) target.append(element('code', code));
    else {
      const wrapped = element(underline ? 'u' : strike ? 's' : spoiler ? 'span' : both || bold ? 'strong' : 'em');
      if (spoiler) {
        wrapped.className = 'polya-spoiler';
        wrapped.tabIndex = 0;
        wrapped.setAttribute('role', 'button');
        wrapped.setAttribute('aria-label', 'Показать скрытый текст');
        const reveal = () => {
          wrapped.classList.toggle('spoiler-revealed');
          wrapped.setAttribute('aria-label', wrapped.classList.contains('spoiler-revealed') ? 'Скрыть текст' : 'Показать скрытый текст');
        };
        wrapped.onclick = reveal;
        wrapped.onkeydown = event => {
          if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); reveal(); }
        };
      }
      const inner = both ? element('em') : wrapped;
      inline(inner, underline || strike || spoiler || both || bold || italic, openNote, depth + 1);
      if (both) wrapped.append(inner);
      target.append(wrapped);
    }
    previous = match.index + match[0].length;
  }
  target.append(text.slice(previous));
}

function cells(line) {
  let code = false, noteLink = false, cell = '';
  const result = [];
  let row = line.trim().replace(/^\|/, '');
  if (row.endsWith('|') && !row.endsWith('\\|')) row = row.slice(0, -1);
  for (let i = 0; i < row.length; i++) {
    if (row[i] === '\\' && row[i + 1] === '|') { cell += '|'; i++; }
    else if (row[i] === '`') { code = !code; cell += row[i]; }
    else if (!code && row.startsWith('[[', i)) { noteLink = true; cell += '[['; i++; }
    else if (!code && row.startsWith(']]', i)) { noteLink = false; cell += ']]'; i++; }
    else if (row[i] === '|' && !code && !noteLink) { result.push(cell.trim()); cell = ''; }
    else cell += row[i];
  }
  result.push(cell.trim());
  return result;
}

const fence = '```';
const bullet = /^\s*[-+*]\s+/;
const number = /^\s*(\d+)\.\s+/;
const task = /^\[([ xX])\]\s+/;

export function markdown(source, openNote, changeTask) {
  const preview = element('article', undefined, 'markdown');
  const lines = String(source ?? '').split(/\r?\n/);
  let i = 0;
  function row(input, tag) {
    const tr = element('tr');
    for (const value of cells(input)) {
      const cell = element(tag);
      inline(cell, value, openNote); tr.append(cell);
    }
    return tr;
  }
  function until(end) {
    const body = [];
    while (i < lines.length && !end(lines[i])) body.push(lines[i++]);
    if (i < lines.length) i++;
    return body.join('\n');
  }
  while (i < lines.length) {
    const lineIndex = i, line = lines[i++], trimmed = line.trim();
    if (!trimmed) continue;
    if (trimmed.startsWith(fence)) {
      const block = element('pre');
      block.append(element('code', until(text => text.trim().startsWith(fence))));
      preview.append(block); continue;
    }
    if (trimmed === '$$') {
      preview.append(math(until(text => text.trim() === '$$'), true)); continue;
    }
    if (line.includes('|') && lines[i]?.includes('-') && cells(lines[i]).every(cell => /^:?-{3,}:?$/.test(cell))) {
      const table = element('table'), head = element('thead'), body = element('tbody');
      head.append(row(line, 'th')); i++;
      while (i < lines.length && (lines[i].trimStart().startsWith('|') || cells(lines[i]).length > 1)) {
        body.append(row(lines[i++], 'td'));
      }
      table.append(head, body); preview.append(table); continue;
    }
    const marker = bullet.test(line) ? bullet : number.test(line) ? number : null;
    if (marker) {
      const list = element(marker === number ? 'ol' : 'ul');
      if (marker === number) list.start = Number(line.match(number)[1]);
      i = lineIndex;
      while (i < lines.length && marker.test(lines[i])) {
        const index = i++, body = lines[index].replace(marker, ''), check = task.exec(body);
        const li = element('li');
        if (check) {
          const label = element('label'), input = element('input');
          input.type = 'checkbox'; input.checked = check[1] !== ' ';
          input.disabled = !changeTask;
          input.onchange = () => changeTask?.(index, input.checked);
          label.append(input); inline(label, body.slice(check[0].length), openNote); li.append(label);
        } else inline(li, body, openNote);
        list.append(li);
      }
      preview.append(list); continue;
    }
    const heading = /^(#{1,6})\s+(.+)$/.exec(line), quote = line.startsWith('> ');
    const block = element(heading ? 'h' + heading[1].length : quote ? 'blockquote' : 'p');
    inline(block, heading ? heading[2] : quote ? line.slice(2) : line, openNote);
    preview.append(block);
  }
  return preview;
}

export function textEditor(body, update, openNote, askLink) {
  const root = element('div', undefined, 'text-note'), field = element('textarea');
  field.value = body ?? '';
  field.placeholder = 'Начни конспект. # — заголовок, - — список, $…$ — формула.';
  field.setAttribute('aria-label', 'Текст конспекта');
  root.append(field);
  let preview;
  function changeTask(index, checked) {
    const lines = field.value.split('\n');
    lines[index] = lines[index].replace(/^(\s*(?:[-+*]|\d+\.)\s+\[)[ xX](\])/, (_, left, right) => left + (checked ? 'x' : ' ') + right);
    field.value = lines.join('\n');
    update(field.value);
  }
  function renderPreview() {
    const node = markdown(field.value, openNote, changeTask);
    if (preview) preview.replaceWith(node); else root.append(node);
    preview = node;
  }
  field.addEventListener('input', () => { update(field.value); if (field.hidden) renderPreview(); });
  function insert(before, after = '', fallback = '') {
    const { selectionStart, selectionEnd, value } = field;
    const selected = value.slice(selectionStart, selectionEnd) || fallback;
    field.setRangeText(before + selected + after, selectionStart, selectionEnd, 'end');
    if (!field.hidden) field.focus();
    if (selected) field.setSelectionRange(selectionStart + before.length, selectionStart + before.length + selected.length);
    field.dispatchEvent(new Event('input'));
  }
  field.addEventListener('keydown', event => {
    if (event.isComposing) return;
    if (event.key === 'Tab' && !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey) {
      event.preventDefault(); insert('  '); return;
    }
    if (!(event.metaKey || event.ctrlKey) || event.altKey) return;
    const formats = { Digit1: ['# ', '', 'Заголовок'], KeyL: ['- ', '', 'Пункт'] };
    const format = formats[event.code];
    if (!format || event.code === 'KeyL' && !event.shiftKey) return;
    event.preventDefault(); insert(...format);
  });
  markdownShortcuts(field, askLink);
  return {
    root, field, insert,
    toggle() {
      field.hidden = !field.hidden;
      if (field.hidden) renderPreview();
      else { preview?.remove(); preview = null; field.focus(); }
      return field.hidden;
    },
  };
}
