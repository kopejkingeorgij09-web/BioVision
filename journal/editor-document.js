export const DETAILS_MAX_LENGTH = 10_000;
export const DETAILS_MAX_HTML_BYTES = 262_144;

const WEB_PROTOCOL = /^https?:\/\//i;
const BARE_DOMAIN = /^(?:[^\s/:?#.]+\.)+[^\s/:?#.]+(?::\d{1,5})?(?:[/?#]|$)/u;
const BLOCKS = new Set([
  'ADDRESS', 'ARTICLE', 'ASIDE', 'BLOCKQUOTE', 'DD', 'DIV', 'DL', 'DT', 'FIGCAPTION',
  'FIGURE', 'FOOTER', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'HEADER', 'LI', 'MAIN',
  'OL', 'P', 'PRE', 'SECTION', 'TABLE', 'TBODY', 'TD', 'TH', 'THEAD', 'TR', 'UL',
]);
const DROP = new Set([
  'AUDIO', 'BASE', 'BUTTON', 'CANVAS', 'EMBED', 'FRAME', 'FRAMESET', 'HEAD', 'IFRAME',
  'INPUT', 'LINK', 'MATH', 'META', 'NOSCRIPT', 'OBJECT', 'OPTION', 'SCRIPT', 'SELECT',
  'STYLE', 'SVG', 'TEMPLATE', 'TEXTAREA', 'VIDEO',
]);
const HTML_NAMESPACE = 'http://www.w3.org/1999/xhtml';

export function normalizeDetailUrl(value) {
  const input = String(value ?? '').trim();
  if (!input || /[\u0000-\u0020\u007f\\]/u.test(input)) return '';
  const explicit = WEB_PROTOCOL.test(input);
  if (!explicit && !BARE_DOMAIN.test(input)) return '';
  try {
    const url = new URL(explicit ? input : `https://${input}`);
    if (!url.hostname || url.username || url.password) return '';
    return url.href;
  } catch {
    return '';
  }
}

function ignored(element) {
  return element.namespaceURI !== HTML_NAMESPACE || DROP.has(element.tagName) ||
    element.hasAttribute('hidden') || element.hasAttribute('inert') ||
    element.getAttribute('aria-hidden') === 'true' || element.style.display === 'none' ||
    ['hidden', 'collapse'].includes(element.style.visibility) || element.style.opacity === '0';
}

function marksFor(element, inherited) {
  const { tagName, style } = element;
  const weight = Number.parseInt(style.fontWeight, 10);
  const bold = /^(bold|bolder)$/.test(style.fontWeight) || weight >= 600;
  const normalWeight = /^(normal|lighter)$/.test(style.fontWeight) || weight < 600;
  const italic = /^(italic|oblique)/.test(style.fontStyle);
  const marks = inherited.filter(mark =>
    !(mark.tag === 'strong' && normalWeight) && !(mark.tag === 'em' && style.fontStyle === 'normal'));
  if (!normalWeight && (bold || tagName === 'B' || tagName === 'STRONG') && !marks.some(mark => mark.tag === 'strong')) {
    marks.push({ tag: 'strong' });
  }
  if (style.fontStyle !== 'normal' && (italic || tagName === 'I' || tagName === 'EM') && !marks.some(mark => mark.tag === 'em')) {
    marks.push({ tag: 'em' });
  }
  if (tagName === 'A') {
    const href = element.getAttribute('href')?.trim() ?? '';
    const url = WEB_PROTOCOL.test(href) ? normalizeDetailUrl(href) : '';
    if (url && !marks.some(mark => mark.tag === 'a')) marks.push({ tag: 'a', url });
  }
  return marks;
}

function appendMarked(block, content, marks) {
  let destination = block;
  for (const { tag, url } of marks) {
    let node = destination.lastChild;
    if (node?.localName !== tag || (url && node.getAttribute('href') !== url)) {
      node = block.ownerDocument.createElement(tag);
      if (url) node.setAttribute('href', url);
      destination.append(node);
    }
    destination = node;
  }
  destination.append(content);
}

function asBlock(tagName, current) {
  if (current === 'blockquote' || tagName === 'BLOCKQUOTE') return 'blockquote';
  if (current === 'h4' || /^H[1-6]$/.test(tagName)) return 'h4';
  return 'p';
}

function rebuild(root) {
  const doc = root.ownerDocument;
  const result = doc.createElement('div');

  function collect(source, blockTag, marks, depth, keepEmpty = false) {
    let block;
    const start = result.childElementCount;
    function append(content, inlineMarks) {
      block ??= doc.createElement(blockTag);
      appendMarked(block, content, inlineMarks);
    }
    function flush() {
      if (block) result.append(block);
      block = null;
    }
    function visit(node, inlineMarks, level) {
      if (level > 128) return;
      if (node.nodeType === 3) {
        const value = node.data.replace(/\r\n?/g, '\n').replaceAll('\0', '');
        const layoutSpace = /^[\t\n\f ]+$/.test(value) &&
          (!block || (value.includes('\n') && blockTag !== 'blockquote'));
        if (value && !layoutSpace) append(value, inlineMarks);
        return;
      }
      if (node.nodeType !== 1 || ignored(node)) return;
      const { tagName } = node;
      if (tagName === 'BR') {
        append(doc.createElement('br'), inlineMarks);
        return;
      }
      const nextMarks = marksFor(node, inlineMarks);
      if (BLOCKS.has(tagName)) {
        flush();
        collect(node, asBlock(tagName, blockTag), nextMarks, level + 1, true);
        return;
      }
      for (const child of node.childNodes) visit(child, nextMarks, level + 1);
    }

    for (const node of source.childNodes) visit(node, marks, depth);
    flush();
    if (keepEmpty && result.childElementCount === start) {
      const empty = doc.createElement(blockTag);
      empty.append(doc.createElement('br'));
      result.append(empty);
    }
  }

  collect(root, 'p', [], 0);
  return result;
}

function plainBlock(block) {
  const parts = [];
  function visit(node) {
    if (node.nodeType === 3) parts.push(node.data);
    else if (node.nodeName === 'BR') parts.push('\n');
    else for (const child of node.childNodes) visit(child);
  }
  visit(block);
  const text = parts.join('');
  return text === '\n' ? '' : text;
}

function stripOuterBlankBlocks(container) {
  while (container.firstElementChild && !plainBlock(container.firstElementChild).trim()) {
    container.firstElementChild.remove();
  }
  while (container.lastElementChild && !plainBlock(container.lastElementChild).trim()) {
    container.lastElementChild.remove();
  }
}

function legacyDetails(plain, doc) {
  const text = String(plain ?? '').replace(/\r\n?/g, '\n');
  if (!text) return '';
  const paragraph = doc.createElement('p');
  for (const [index, line] of text.split('\n').entries()) {
    if (index) paragraph.append(doc.createElement('br'));
    paragraph.append(line);
  }
  return paragraph.outerHTML;
}

export function decodeDetails(plain, format) {
  if (format?.v === 1 && typeof format.html === 'string' &&
      format.html.length <= DETAILS_MAX_HTML_BYTES && new TextEncoder().encode(format.html).length <= DETAILS_MAX_HTML_BYTES) {
    const inert = document.createElement('template');
    inert.innerHTML = format.html;
    const safe = rebuild(inert.content);
    stripOuterBlankBlocks(safe);
    if (safe.childElementCount) return safe.innerHTML;
  }
  return legacyDetails(plain, document);
}

export function encodeDetails(editor) {
  const safe = rebuild(editor);
  stripOuterBlankBlocks(safe);
  const body = Array.from(safe.children, plainBlock).join('\n').trim();
  const formatted = body && safe.querySelector('a, blockquote, em, h4, strong');
  return { body, body_format: formatted ? { v: 1, html: safe.innerHTML } : null };
}
