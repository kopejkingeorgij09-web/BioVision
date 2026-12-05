// Highlight the editable source as plain text. The transparent textarea above
// it remains the only input, including for composition and mobile selection.
import { element } from './text.js';

const keywords = new Set('False None True and as assert async await break case class continue def del elif else except finally for from global if import in is lambda match nonlocal not or pass raise return try while with yield'.split(' '));
const builtins = new Set('abs all any bin bool bytes callable chr complex dict dir divmod enumerate eval exec filter float format frozenset getattr globals hasattr hash help hex id input int isinstance issubclass iter len list locals map max min next object open ord pow print property range repr reversed round set slice sorted str sum super tuple type vars zip __name__'.split(' '));
const tokens = /#[^\n]*|(?:[rubf]{0,2})(?:"""[\s\S]*?(?:"""|$)|'''[\s\S]*?(?:'''|$)|"(?:\\.|[^"\\\n])*"?|'(?:\\.|[^'\\\n])*'?)|\b(?:0[xX][\da-fA-F_]+|0[bB][01_]+|\d[\d_]*(?:\.[\d_]*)?(?:[eE][+-]?[\d_]+)?)\b|[\p{L}_][\p{L}\p{N}_]*/giu;

export function hasOwnPythonDraft(source, starter = '') {
  function signature(value) {
    const parts = [];
    let cursor = 0;
    for (const match of value.matchAll(tokens)) {
      parts.push(value.slice(cursor, match.index).replace(/\s/g, ''));
      if (!match[0].startsWith('#')) parts.push(match[0]);
      cursor = match.index + match[0].length;
    }
    parts.push(value.slice(cursor).replace(/\s/g, ''));
    return parts.filter(Boolean).join('\0');
  }
  const code = signature(source);
  return Boolean(code && code !== 'pass' && code !== '...' && code !== signature(starter));
}

function highlighted(code) {
  const fragment = document.createDocumentFragment();
  let previous = 0;
  if (code.length <= 100000) {
    for (const match of code.matchAll(tokens)) {
      const text = match[0];
      let kind;
      if (keywords.has(text)) kind = 'keyword';
      else if (builtins.has(text)) kind = 'builtin';
      else if (text[0] === '#') kind = 'comment';
      else if (/^[rubf]{0,2}["']/i.test(text)) kind = 'string';
      else if (/^\d/.test(text)) kind = 'number';
      if (!kind) continue;
      fragment.append(code.slice(previous, match.index), element('span', text, 'py-' + kind));
      previous = match.index + text.length;
    }
  }
  fragment.append(code.slice(previous) + '\n');
  return fragment;
}

export function codeField({ onChange, run, names, label }) {
  const wrap = element('div', undefined, 'py-source');
  const gutter = element('pre', '', 'py-line-numbers');
  const pane = element('div', undefined, 'py-source-pane');
  const mirror = element('pre', '', 'py-code-color');
  const field = element('textarea', undefined, 'py-code-input');
  for (const visual of [gutter, mirror]) visual.setAttribute('aria-hidden', 'true');
  field.setAttribute('aria-label', label);
  field.wrap = 'off';
  field.spellcheck = false;
  field.autocapitalize = 'off';
  field.setAttribute('autocorrect', 'off');
  field.setAttribute('autocomplete', 'off');
  const completions = element('div', undefined, 'py-completions');
  completions.hidden = true;
  completions.setAttribute('role', 'listbox');
  completions.setAttribute('aria-label', 'Подсказки Python');
  const listId = 'py-hints-' + crypto.randomUUID();
  completions.id = listId;
  field.setAttribute('aria-controls', listId);
  pane.append(mirror, field, completions);
  wrap.append(gutter, pane);
  let currentLines = 0, choices = [], position = 0, from = 0;
  function paint() {
    const lines = field.value.split('\n').length;
    if (currentLines !== lines) {
      currentLines = lines;
      gutter.textContent = Array.from({ length: Math.min(lines, 20000) }, (_, i) => i + 1).join('\n');
      field.rows = Math.min(28, Math.max(2, lines));
    }
    mirror.replaceChildren(highlighted(field.value));
    mirror.scrollTop = gutter.scrollTop = field.scrollTop;
    mirror.scrollLeft = field.scrollLeft;
  }
  function hideHints() {
    completions.hidden = true;
    field.removeAttribute('aria-activedescendant');
    choices = [];
  }
  function edit(value, start, end, selection = 'end') {
    field.setRangeText(value, start, end, selection);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  }
  function accept(index) {
    if (!choices[index]) return;
    edit(choices[index], from, field.selectionStart);
    field.focus();
  }
  function drawHints() {
    completions.replaceChildren();
    choices.forEach((word, i) => {
      const entry = element('button', word);
      entry.type = 'button';
      entry.id = listId + '-' + i;
      entry.tabIndex = -1;
      entry.setAttribute('role', 'option');
      entry.setAttribute('aria-selected', String(i === position));
      entry.onpointerdown = event => event.preventDefault();
      entry.onclick = () => accept(i);
      completions.append(entry);
    });
    completions.hidden = !choices.length;
    if (choices.length) field.setAttribute('aria-activedescendant', listId + '-' + position);
  }
  function suggest() {
    const prefix = field.value.slice(0, field.selectionStart).match(/[\p{L}\p{N}_]+$/u)?.[0] ?? '';
    from = field.selectionStart - prefix.length;
    choices = [...new Set([...names(), ...keywords, ...builtins])].filter(name => name.startsWith(prefix) && name !== prefix)
      .sort((a, b) => a.localeCompare(b)).slice(0, 12);
    position = 0;
    drawHints();
  }
  function indent(dedent, comment = false) {
    const start = field.selectionStart, end = field.selectionEnd;
    if (end === start && !dedent && !comment) {
      const column = start - field.value.lastIndexOf('\n', start - 1) - 1;
      edit(' '.repeat(4 - column % 4), start, end);
      return;
    }
    const first = start === 0 ? 0 : field.value.lastIndexOf('\n', start - 1) + 1;
    const last = end > start && field.value[end - 1] === '\n' ? end - 1 : end;
    const lastBreak = field.value.indexOf('\n', last);
    const after = lastBreak < 0 ? field.value.length : lastBreak;
    const lines = field.value.slice(first, after).split('\n');
    const uncomment = comment && lines.every(line => !line.trim() || /^\s*#/.test(line));
    const changed = lines.map(line => comment ? uncomment ? line.replace(/^(\s*)# ?/, '$1') : line.replace(/^(\s*)/, '$1# ')
      : dedent ? line.replace(/^( {1,4}|\t)/, '') : '    ' + line);
    edit(changed.join('\n'), first, after, 'select');
    if (end === start) {
      const caret = Math.max(first, start + changed[0].length - lines[0].length);
      field.setSelectionRange(caret, caret);
    }
  }
  field.oninput = () => { hideHints(); paint(); onChange(field.value); };
  field.onscroll = () => { mirror.scrollTop = gutter.scrollTop = field.scrollTop; mirror.scrollLeft = field.scrollLeft; };
  field.onblur = hideHints;
  field.onkeydown = event => {
    if (event.isComposing) return;
    const mod = event.metaKey || event.ctrlKey;
    if (mod && event.code === 'Space') {
      event.preventDefault(); event.stopPropagation(); suggest(); return;
    }
    if (!completions.hidden) {
      if (['Enter', 'Tab', 'ArrowUp', 'ArrowDown', 'Escape'].includes(event.key)) {
        event.preventDefault(); event.stopPropagation();
        if (['Enter', 'Tab'].includes(event.key)) accept(position);
        else if (event.key === 'Escape') hideHints();
        else { position = (position + (event.key === 'ArrowDown' ? 1 : -1) + choices.length) % choices.length; drawHints(); }
        return;
      }
      hideHints();
    }
    if (event.key === 'Enter' && (mod || event.shiftKey || event.altKey)) {
      event.preventDefault(); event.stopPropagation();
      run(event.altKey ? 'insert' : event.shiftKey ? 'next' : 'stay'); return;
    }
    if (event.key === 'Tab' && !mod && !event.altKey) {
      event.preventDefault(); indent(event.shiftKey); return;
    }
    if (mod && event.code === 'Slash') {
      event.preventDefault(); event.stopPropagation(); indent(false, true); return;
    }
    if (event.key === 'Enter' && !mod) {
      const line = field.value.slice(0, field.selectionStart).split('\n').at(-1);
      const spaces = (line.match(/^[ \t]*/)?.[0] || '') + (/:\s*(?:#.*)?$/.test(line) ? '    ' : '');
      if (spaces) { event.preventDefault(); edit('\n' + spaces, field.selectionStart, field.selectionEnd); }
    }
  };
  return {
    root: wrap, field,
    set(value) {
      if (currentLines && field.value === value) return;
      const caret = [field.selectionStart, field.selectionEnd], scroll = [field.scrollTop, field.scrollLeft];
      field.value = value;
      field.setSelectionRange(...caret);
      [field.scrollTop, field.scrollLeft] = scroll;
      paint();
    },
    suggest,
  };
}
