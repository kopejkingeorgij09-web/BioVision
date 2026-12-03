const BLOCK_TAGS = new Set(["p", "div", "h4", "blockquote"]);
const QUOTE_TARGETS = new Set(["p", "h4", "blockquote"]);

function outerNode(editor, node) {
  while (node && node.parentNode !== editor) node = node.parentNode;
  return node;
}

function boundary(editor, node, offset, end = false) {
  if (node !== editor) {
    const root = outerNode(editor, node);
    return root ? { root, node, offset } : null;
  }
  const root = editor.childNodes[end ? offset - 1 : offset];
  if (!root) return null;
  const length = root.nodeType === Node.TEXT_NODE ? root.length : root.childNodes.length;
  return { root, node: root, offset: end ? length : 0 };
}

function matchingNode(root, copy, original) {
  const trail = [];
  for (let node = original; node !== root; node = node.parentNode) {
    trail.push(Array.prototype.indexOf.call(node.parentNode.childNodes, node));
  }
  for (let index = trail.length - 1; index >= 0; index -= 1) copy = copy.childNodes[trail[index]];
  return copy;
}

function segment(root, start = null, end = null) {
  const doc = root.ownerDocument;
  const fragment = doc.createDocumentFragment();
  if (root.nodeType === Node.TEXT_NODE) {
    fragment.append(root.data.slice(start?.offset ?? 0, end?.offset ?? root.length));
    return fragment;
  }
  const copy = root.cloneNode(true);
  // Resolve both endpoints before cropping so partial inline wrappers survive.
  const first = start && matchingNode(root, copy, start.node);
  const last = end && matchingNode(root, copy, end.node);
  if (end) {
    const tail = doc.createRange();
    tail.selectNodeContents(copy);
    tail.setStart(last, end.offset);
    tail.deleteContents();
  }
  if (start) {
    const head = doc.createRange();
    head.selectNodeContents(copy);
    head.setEnd(first, start.offset);
    head.deleteContents();
  }
  if (BLOCK_TAGS.has(root.localName)) fragment.append(...copy.childNodes);
  else fragment.append(copy);
  return fragment;
}

function edgeContent(fragment, first) {
  const walker = fragment.ownerDocument.createTreeWalker(fragment, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  let edge;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.nodeName !== "BR" && (node.nodeType !== Node.TEXT_NODE || !node.data.length)) continue;
    if (first) return node;
    edge = node;
  }
  return edge;
}

function trimBreak(fragment, first) {
  const edge = edgeContent(fragment, first);
  if (edge?.nodeName === "BR") {
    edge.remove();
    return true;
  }
  if (edge?.nodeType !== Node.TEXT_NODE) return false;
  const trimmed = edge.data.replace(first ? /^\r?\n/ : /\r?\n$/, "");
  if (trimmed === edge.data) return false;
  if (trimmed) edge.data = trimmed;
  else edge.remove();
  return true;
}

function makeBlock(root, content, tag = BLOCK_TAGS.has(root.localName) ? root.localName : "p") {
  const doc = root.ownerDocument;
  const element = doc.createElement(tag);
  if (BLOCK_TAGS.has(root.localName)) {
    element.style.fontWeight = root.style.fontWeight;
    element.style.fontStyle = root.style.fontStyle;
  }
  content.normalize();
  for (const mark of [...content.querySelectorAll("a,b,em,i,span,strong")].reverse()) {
    if (!mark.hasChildNodes()) mark.remove();
  }
  if (edgeContent(content, true)) element.append(content);
  else element.append(doc.createElement("br"));
  return element;
}

function swapBlocks(editor, current, replacement) {
  if (current[0].parentNode !== editor || replacement.some(node => node.parentNode)) return false;
  if (current.some((node, index) => index > 0 && current[index - 1].nextSibling !== node)) return false;
  const fragment = editor.ownerDocument.createDocumentFragment();
  for (const node of replacement) fragment.append(node);
  editor.insertBefore(fragment, current[0]);
  for (const node of current) node.remove();
  return true;
}

function replaceBlocks(editor, first, last, output, onReplace) {
  const original = [];
  const inserted = Array.from(output.childNodes);
  const end = last.nextSibling;
  for (let node = first; node !== end; node = node.nextSibling) original.push(node);
  editor.insertBefore(output, first);
  for (const node of original) node.remove();
  onReplace?.({
    undo: () => swapBlocks(editor, inserted, original),
    redo: () => swapBlocks(editor, original, inserted),
  });
}

export function quoteSelectionIsQuoted(editor, range) {
  const start = boundary(editor, range.startContainer, range.startOffset);
  if (range.collapsed) return start?.root.localName === "blockquote";
  const end = boundary(editor, range.endContainer, range.endOffset, true);
  if (!start || !end) return false;

  let hasQuote = false;
  const after = end.root.nextSibling;
  for (let root = start.root; root !== after; root = root.nextSibling) {
    const selected = segment(root, root === start.root ? start : null, root === end.root ? end : null);
    if (!edgeContent(selected, true)) continue;
    if (root.localName !== "blockquote") return false;
    hasQuote = true;
  }
  return hasQuote;
}

export function formatQuoteSelection(editor, range, targetTag, onReplace) {
  if (range.collapsed || !QUOTE_TARGETS.has(targetTag)) return null;
  const start = boundary(editor, range.startContainer, range.startOffset);
  const end = boundary(editor, range.endContainer, range.endOffset, true);
  if (!start || !end) return null;

  const output = editor.ownerDocument.createDocumentFragment();
  let firstPoint;
  let lastPoint;
  let changed = false;
  function remember(firstNode, firstOffset, lastNode, lastOffset) {
    firstPoint ??= [firstNode, firstOffset];
    lastPoint = [lastNode, lastOffset];
  }
  const after = end.root.nextSibling;
  for (let root = start.root; root !== after; root = root.nextSibling) {
    const atStart = root === start.root;
    const atEnd = root === end.root;
    const selected = segment(root, atStart ? start : null, atEnd ? end : null);
    const hasSelection = Boolean(edgeContent(selected, true));
    if (!hasSelection && (atStart || atEnd)) {
      output.append(root.cloneNode(true));
      continue;
    }
    if (root.localName === targetTag) {
      const copy = root.cloneNode(true);
      remember(atStart ? matchingNode(root, copy, start.node) : copy, atStart ? start.offset : 0,
        atEnd ? matchingNode(root, copy, end.node) : copy, atEnd ? end.offset : copy.childNodes.length);
      output.append(copy);
      continue;
    }

    if (atStart) {
      const prefix = segment(root, null, start);
      if (edgeContent(prefix, true)) {
        if (!trimBreak(prefix, false)) trimBreak(selected, true);
        if (edgeContent(prefix, true)) output.append(makeBlock(root, prefix));
      }
    }
    const suffix = atEnd ? segment(root, end) : null;
    if (suffix && edgeContent(suffix, true)) {
      if (!trimBreak(selected, false)) trimBreak(suffix, true);
    }
    const block = makeBlock(root, selected, targetTag);
    remember(block, 0, block, block.childNodes.length);
    changed = true;
    output.append(block);
    if (suffix && edgeContent(suffix, true)) output.append(makeBlock(root, suffix));
  }
  if (!firstPoint) return null;
  if (!changed) return range.cloneRange();

  replaceBlocks(editor, start.root, end.root, output, onReplace);
  const updated = editor.ownerDocument.createRange();
  updated.setStart(...firstPoint);
  updated.setEnd(...lastPoint);
  return updated;
}

export function finishQuoteAt(editor, range, onReplace) {
  if (!range.collapsed) return null;
  const cursor = boundary(editor, range.startContainer, range.startOffset);
  if (cursor?.root.localName !== "blockquote") return null;

  const output = editor.ownerDocument.createDocumentFragment();
  const prefix = segment(cursor.root, null, cursor);
  const suffix = segment(cursor.root, cursor);
  if (!trimBreak(prefix, false)) trimBreak(suffix, true);
  if (/^\r?\n$/.test(suffix.textContent) && !suffix.querySelector("br")) suffix.replaceChildren();
  if (edgeContent(prefix, true)) output.append(makeBlock(cursor.root, prefix));
  const paragraph = makeBlock(cursor.root, suffix, "p");
  output.append(paragraph);
  replaceBlocks(editor, cursor.root, cursor.root, output, onReplace);

  const caret = editor.ownerDocument.createRange();
  caret.setStart(paragraph, 0);
  caret.collapse(true);
  return caret;
}
