import { decodeDetails, encodeDetails, normalizeDetailUrl } from "./editor-document.js?v=20261203-quote-lines";
import { finishQuoteAt, formatQuoteSelection, quoteSelectionIsQuoted } from "./quote-format.js?v=20261203-quote";

const BLOCK_FORMATS = { heading: "h4", quote: "blockquote" };
const MARK_FORMATS = ["bold", "italic"];
const PINNED_HIGHLIGHT = "journal-details-selection";

function ancestor(node, selector) {
  return (node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement)?.closest(selector);
}

function selectNode(node, whole = false) {
  const range = document.createRange();
  if (whole) range.selectNode(node);
  else range.selectNodeContents(node);
  return range;
}

function emptyLastQuoteLine(range, quote) {
  const tail = selectNode(quote);
  tail.setStart(range.startContainer, range.startOffset);
  if (tail.toString().trim()) return false;
  if (!quote.textContent.trim()) return true;

  const head = selectNode(quote);
  head.setEnd(range.endContainer, range.endOffset);
  const contents = document.createTreeWalker(head.cloneContents(), NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  let last;
  for (let node = contents.nextNode(); node; node = contents.nextNode()) {
    if (node.nodeName === "BR" || (node.nodeType === Node.TEXT_NODE && (node.data.trim() || node.data.includes("\n")))) {
      last = node;
    }
  }
  return last?.nodeName === "BR" || (last?.nodeType === Node.TEXT_NODE && /\n\s*$/.test(last.data));
}

function bookmark(range) {
  return {
    start: range.startContainer, startOffset: range.startOffset,
    end: range.endContainer, endOffset: range.endOffset,
  };
}

export class DetailsEditor {
  constructor({ input, toolbar, floating, template, entryDialog, linkDialog }) {
    this.input = input;
    this.toolbar = toolbar;
    this.floating = floating;
    this.trigger = entryDialog.querySelector("#entry-format-trigger");
    this.entryDialog = entryDialog;
    this.linkDialog = linkDialog;
    this.linkForm = linkDialog.querySelector("form");
    this.linkError = linkDialog.querySelector("[role='alert']");
    this.removeLink = linkDialog.querySelector("#detail-link-remove");
    this.range = null;
    this.linkDraft = null;
    this.locked = false;
    this.draggingTools = false;
    this.touchSelection = false;
    this.pinned = false;
    this.previousInputMode = null;
    this.pinnedMarks = null;
    this.quoteUndo = [];
    this.quoteRedo = [];
    this.frame = 0;
    this.floating.tabIndex = -1;
    for (const group of [toolbar, floating]) {
      group.append(template.content.cloneNode(true));
      group.addEventListener("pointerdown", () => {
        if (!this.pinned) this.capture();
        this.draggingTools = true;
      });
      // Keep the text selection on mouse clicks, but let a touchscreen pan the toolbar.
      group.addEventListener("mousedown", (event) => {
        if (event.target.closest("[data-format]")) event.preventDefault();
      });
      group.addEventListener("click", (event) => {
        const tool = event.target.closest("[data-format]");
        if (tool && tool.getAttribute("aria-disabled") !== "true") this.apply(tool.dataset.format);
        this.draggingTools = false;
        this.queuePosition();
      });
    }
    this.tools = [...toolbar.querySelectorAll("button"), ...floating.querySelectorAll("button")];
    this.trigger?.addEventListener("pointerdown", () => {
      this.capture();
      this.draggingTools = true;
    });
    this.trigger?.addEventListener("mousedown", (event) => event.preventDefault());
    this.trigger?.addEventListener("click", () => this.pinSelection());
    const endGesture = () => {
      if (!this.draggingTools) return;
      setTimeout(() => {
        this.draggingTools = false;
        this.queuePosition();
      }, 0);
    };
    document.addEventListener("pointerup", endGesture);
    document.addEventListener("pointercancel", endGesture);
    document.addEventListener("selectionchange", () => this.queuePosition());
    document.addEventListener("focusin", () => this.queuePosition());
    document.addEventListener("click", (event) => this.leaveOnOutsideClick(event), true);
    entryDialog.addEventListener("scroll", () => this.queuePosition(), { passive: true });
    input.addEventListener("scroll", () => this.queuePosition(), { passive: true });
    window.addEventListener("resize", () => this.queuePosition(), { passive: true });
    window.visualViewport?.addEventListener("resize", () => this.queuePosition(), { passive: true });
    window.visualViewport?.addEventListener("scroll", () => this.queuePosition(), { passive: true });

    input.addEventListener("pointerdown", (event) => {
      this.touchSelection = event.pointerType === "touch" || event.pointerType === "pen";
    });
    input.addEventListener("focus", () => {
      document.execCommand("defaultParagraphSeparator", false, "p");
      this.queuePosition();
    });
    input.addEventListener("input", (event) => {
      if (event.inputType !== "historyUndo" && event.inputType !== "historyRedo") this.quoteRedo.length = 0;
      this.edited();
    });
    input.addEventListener("beforeinput", (event) => {
      if (event.inputType === "insertParagraph") this.handleQuoteEnter(event);
      if (event.inputType === "historyUndo" || event.inputType === "historyRedo") {
        this.moveQuoteHistory(event, event.inputType === "historyRedo");
      }
    });
    input.addEventListener("paste", (event) => {
      event.preventDefault();
      if (!this.locked) document.execCommand("insertText", false, event.clipboardData?.getData("text/plain") ?? "");
    });
    input.addEventListener("drop", (event) => event.preventDefault());
    input.addEventListener("keydown", (event) => {
      if (this.handleHistoryKey(event)) return;
      if (event.key === "Enter" && !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey) {
        this.handleQuoteEnter(event);
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        this.capture();
        this.openLink();
      }
    });
    entryDialog.addEventListener("keydown", (event) => {
      if (this.pinned && this.floating.contains(event.target) && this.handleHistoryKey(event)) return;
      if (event.key !== "Escape" || (!this.pinned && floating.hidden && this.trigger?.hidden !== false)) return;
      event.preventDefault();
      this.unpinSelection();
      this.selection()?.collapseToEnd();
      this.hideSelectionTools();
    });
    entryDialog.addEventListener("close", () => {
      if (!entryDialog.open) {
        this.unpinSelection();
        this.range = null;
        this.draggingTools = false;
        this.hideSelectionTools();
      }
    });
    this.linkForm.addEventListener("submit", (event) => this.saveLink(event));
    this.removeLink.addEventListener("click", () => this.unlink());
    linkDialog.addEventListener("close", () => {
      const canceled = this.linkDraft;
      this.linkDraft = null;
      if (canceled && entryDialog.open && !this.locked) {
        if (this.pinned) {
          this.range = canceled.range;
          this.parkSelection();
        } else this.restore(canceled.range);
      }
      this.queuePosition();
    });
  }

  set(plain = "", formatted = null) {
    this.unpinSelection();
    this.touchSelection = false;
    this.input.innerHTML = decodeDetails(plain, formatted) || "<p><br></p>";
    this.range = null;
    this.linkDraft = null;
    this.quoteUndo.length = 0;
    this.quoteRedo.length = 0;
    this.hideSelectionTools();
    this.edited();
    this.refreshTools(null);
  }

  value() {
    return encodeDetails(this.input);
  }

  setLocked(locked) {
    this.locked = locked;
    this.input.contentEditable = String(!locked);
    this.input.setAttribute("aria-readonly", String(locked));
    for (const tool of this.tools) tool.disabled = locked;
    if (locked) {
      this.unpinSelection();
      this.hideSelectionTools();
    }
  }

  edited() {
    this.input.dataset.empty = String(!this.input.textContent.trim());
    this.capture();
    this.queuePosition();
  }

  selection() {
    const selection = document.getSelection();
    if (!selection?.rangeCount || !this.containsRange(selection.getRangeAt(0))) return null;
    return selection;
  }

  containsRange(range) {
    return range && this.input.contains(range.startContainer) && this.input.contains(range.endContainer);
  }

  capture() {
    const selection = this.selection();
    if (!selection) return null;
    this.range = selection.getRangeAt(0).cloneRange();
    return this.range;
  }

  restore(saved = this.range) {
    const hasSaved = this.containsRange(saved);
    const existing = document.activeElement === this.input ? this.selection() : null;
    if (existing && (!hasSaved || existing.getRangeAt(0).compareBoundaryPoints(Range.START_TO_START, saved) === 0 &&
        existing.getRangeAt(0).compareBoundaryPoints(Range.END_TO_END, saved) === 0)) {
      return existing.getRangeAt(0);
    }
    this.input.focus({ preventScroll: true });
    const selection = document.getSelection();
    const range = hasSaved ? saved : selectNode(this.input.lastElementChild ?? this.input);
    if (!hasSaved) range.collapse(false);
    selection.removeAllRanges();
    selection.addRange(range);
    return range;
  }

  useCompactTrigger() {
    const viewport = window.visualViewport;
    const keyboardLikely = viewport && viewport.scale <= 1.05 &&
      document.documentElement.clientHeight - viewport.height >= 96;
    return this.trigger && (this.touchSelection || matchMedia("(pointer: coarse)").matches || keyboardLikely);
  }

  hideSelectionTools() {
    if (this.trigger) this.trigger.hidden = true;
    this.floating.hidden = true;
  }

  pinSelection() {
    if (this.pinned || !this.entryDialog.open || this.locked ||
        !this.containsRange(this.range) || this.range.collapsed) return;
    this.pinned = true;
    this.previousInputMode = this.input.getAttribute("inputmode");
    this.input.setAttribute("inputmode", "none");
    this.trigger.setAttribute("aria-expanded", "true");
    this.pinnedMarks = this.markStates();
    this.draggingTools = false;
    this.parkSelection();
    this.positionTools();
    if (!this.floating.hidden) this.floating.focus({ preventScroll: true });
  }

  parkSelection() {
    if (document.activeElement === this.input) this.input.blur();
    if (globalThis.CSS?.highlights && typeof globalThis.Highlight === "function" && this.containsRange(this.range)) {
      this.selection()?.removeAllRanges();
      CSS.highlights.set(PINNED_HIGHLIGHT, new Highlight(this.range));
    }
  }

  unpinSelection() {
    if (!this.pinned) return;
    this.pinned = false;
    this.pinnedMarks = null;
    this.range = null;
    if (this.previousInputMode === null) this.input.removeAttribute("inputmode");
    else this.input.setAttribute("inputmode", this.previousInputMode);
    this.trigger.setAttribute("aria-expanded", "false");
    this.floating.dataset.mode = "desktop";
    globalThis.CSS?.highlights?.delete(PINNED_HIGHLIGHT);
  }

  leaveOnOutsideClick(event) {
    if (!this.pinned || this.floating.contains(event.target) || this.toolbar.contains(event.target) ||
        this.trigger?.contains(event.target) || this.linkDialog.contains(event.target)) return;
    this.unpinSelection();
    this.hideSelectionTools();
    if (this.input.contains(event.target) && document.activeElement === this.input) {
      // The tap may already have focused the editor while its input mode was still off.
      this.input.blur();
      this.input.focus({ preventScroll: true });
    }
    this.queuePosition();
  }

  withinBlock(range, tag) {
    return Boolean(range && ancestor(range.startContainer, tag) && ancestor(range.endContainer, tag));
  }

  markStates() {
    return { bold: document.queryCommandState("bold"), italic: document.queryCommandState("italic") };
  }

  changeQuote(range, tag = null) {
    const before = this.input.innerHTML;
    const prior = bookmark(range);
    let mutation;
    const remember = (replacement) => { mutation = replacement; };
    const next = tag ? formatQuoteSelection(this.input, range, tag, remember)
      : finishQuoteAt(this.input, range, remember);
    if (next && mutation) {
      this.quoteUndo.push({ before, after: this.input.innerHTML, prior, next: bookmark(next), mutation });
      if (this.quoteUndo.length > 24) this.quoteUndo.shift();
      this.quoteRedo.length = 0;
    }
    return next;
  }

  handleHistoryKey(event) {
    if ((!event.ctrlKey && !event.metaKey) || event.altKey || event.isComposing) return false;
    const key = event.key.toLowerCase();
    return (key === "z" || key === "y") && this.moveQuoteHistory(event, key === "y" || event.shiftKey);
  }

  moveQuoteHistory(event, redo) {
    if (!event.cancelable || event.defaultPrevented || this.locked) return false;
    const from = redo ? this.quoteRedo : this.quoteUndo;
    const to = redo ? this.quoteUndo : this.quoteRedo;
    const change = from.at(-1);
    if (!change || this.input.innerHTML !== (redo ? change.before : change.after)) return false;
    if (!change.mutation[redo ? "redo" : "undo"]()) return false;
    event.preventDefault();
    to.push(from.pop());
    const position = redo ? change.next : change.prior;
    if (this.input.contains(position.start) && this.input.contains(position.end)) {
      const range = document.createRange();
      range.setStart(position.start, position.startOffset);
      range.setEnd(position.end, position.endOffset);
      this.restore(range);
    } else {
      this.restore();
    }
    this.edited();
    if (this.pinned) this.finishPinnedEdit();
    return true;
  }

  handleQuoteEnter(event) {
    if (this.locked || event.isComposing || !event.cancelable || event.defaultPrevented) return;
    const range = this.selection()?.getRangeAt(0);
    if (!range?.collapsed) return;
    const quote = ancestor(range.startContainer, "blockquote");
    if (!quote || !this.input.contains(quote)) return;
    if (emptyLastQuoteLine(range, quote)) {
      const next = this.changeQuote(range);
      if (!next) return;
      this.restore(next);
    } else if (!document.execCommand("insertLineBreak")) {
      return;
    }
    event.preventDefault();
    this.edited();
  }

  refreshTools(range) {
    const marks = range ? this.pinnedMarks ?? this.markStates() : { bold: false, italic: false };
    const active = {
      heading: this.withinBlock(range, "h4"),
      quote: Boolean(range && quoteSelectionIsQuoted(this.input, range)),
      ...marks,
    };
    for (const tool of this.tools) {
      const format = tool.dataset.format;
      const finish = format === "quote" && active.quote && range.collapsed;
      if (format === "quote") {
        const label = tool.querySelector(".rich-tool-label");
        const title = finish ? "Завершить цитату" : "Цитата";
        if (label.textContent !== title) label.textContent = title;
      }
      if (finish) tool.removeAttribute("aria-pressed");
      else if (format !== "link") tool.setAttribute("aria-pressed", String(active[format]));
      if (format === "bold") {
        tool.setAttribute("aria-disabled", String(active.heading));
        if (active.heading) tool.setAttribute("aria-pressed", "true");
      }
    }
  }

  apply(format) {
    if (this.locked || !this.entryDialog.open) return;
    if (format === "link") {
      this.openLink();
      return;
    }
    const focused = document.activeElement;
    const range = this.restore();
    const block = BLOCK_FORMATS[format];
    const currentQuote = format === "quote" && quoteSelectionIsQuoted(this.input, range);
    const touchesQuote = !range.collapsed && format === "heading" &&
      [...this.input.querySelectorAll("blockquote")].some((quote) => range.intersectsNode(quote));
    if (format === "quote" && !range.collapsed) {
      const next = this.changeQuote(range, currentQuote ? "p" : "blockquote");
      if (next) this.restore(next);
    } else if (format === "quote" && currentQuote) {
      const next = this.changeQuote(range);
      if (next) this.restore(next);
    } else if (touchesQuote) {
      const next = this.changeQuote(range, "h4");
      if (next) this.restore(next);
    } else if (block) {
      document.execCommand("formatBlock", false, this.withinBlock(range, block) ? "p" : block);
    } else if (MARK_FORMATS.includes(format)) {
      document.execCommand(format, false);
    }
    this.edited();
    if (this.pinned) this.finishPinnedEdit(focused);
    this.refreshTools(this.range);
  }

  finishPinnedEdit(focused = this.floating) {
    if (!this.containsRange(this.range) || this.range.collapsed) {
      if (document.activeElement === this.input) this.input.blur();
      this.unpinSelection();
      this.hideSelectionTools();
      return;
    }
    this.pinnedMarks = this.markStates();
    this.parkSelection();
    if (!this.floating.hidden && (this.floating.contains(focused) || this.toolbar.contains(focused))) {
      focused.focus({ preventScroll: true });
    }
    this.queuePosition();
  }

  queuePosition() {
    if (!this.entryDialog.open || this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.positionTools();
    });
  }

  positionTools() {
    if (!this.entryDialog.open || this.locked || this.linkDialog.open) {
      this.hideSelectionTools();
      return;
    }

    const focused = document.activeElement;
    const onToolbar = this.floating.contains(focused) || this.toolbar.contains(focused) || this.trigger?.contains(focused);
    const range = !this.pinned && focused === this.input ? this.capture()
      : this.pinned || onToolbar || this.draggingTools ? this.range : null;
    this.refreshTools(range);
    if (!this.containsRange(range) || range.collapsed) {
      this.hideSelectionTools();
      return;
    }

    const viewport = window.visualViewport;
    const frame = this.entryDialog.getBoundingClientRect();
    const left = Math.max(frame.left, viewport?.offsetLeft || 0) + 8;
    const right = Math.min(frame.right, viewport ? viewport.offsetLeft + viewport.width : window.innerWidth) - 8;
    const top = Math.max(frame.top, viewport?.offsetTop || 0) + 8;
    const bottom = Math.min(frame.bottom, viewport ? viewport.offsetTop + viewport.height : window.innerHeight) - 8;
    const headerBottom = this.entryDialog.querySelector(".modal-header").getBoundingClientRect().bottom;
    const editorFrame = this.input.getBoundingClientRect();
    const selectionTop = Math.max(top, headerBottom, editorFrame.top);
    const selectionBottom = Math.min(bottom, editorFrame.bottom);
    const line = Array.from(range.getClientRects()).find((part) =>
      part.width > 0 && part.bottom > selectionTop && part.top < selectionBottom);
    if (!line || right <= left) {
      this.hideSelectionTools();
      return;
    }

    const compact = !this.pinned && this.useCompactTrigger();
    const tool = compact ? this.trigger : this.floating;
    const newPin = this.pinned && this.floating.dataset.mode !== "pinned";
    if (this.trigger) this.trigger.hidden = !compact;
    if (compact) this.floating.hidden = true;
    else this.floating.dataset.mode = this.pinned ? "pinned" : "desktop";
    const wasHidden = tool.hidden;
    tool.style.maxWidth = `${right - left}px`;
    tool.hidden = false;
    if (!compact && (newPin || (wasHidden && !this.pinned))) this.floating.firstElementChild.scrollLeft = 0;
    const width = tool.offsetWidth;
    const height = tool.offsetHeight;
    const centered = line.left + (line.width - width) / 2;
    const above = line.top - height - 8;
    const below = line.bottom + 8;
    let x = centered;
    let y = above >= top ? above : below + height <= bottom ? below : top;
    if (compact) {
      const after = line.right + 8;
      const before = line.left - width - 8;
      if (after + width <= right || before >= left) {
        x = after + width <= right ? after : before;
        y = line.top - (height - line.height) / 2;
      } else if (below + height <= bottom) y = below;
    }
    tool.style.left = `${Math.max(left, Math.min(x, right - width))}px`;
    tool.style.top = `${Math.max(top, Math.min(y, bottom - height))}px`;
  }

  openLink() {
    if (this.locked || this.linkDialog.open) return;
    const range = (this.pinned ? this.range : this.restore()).cloneRange();
    const anchorAtStart = ancestor(range.startContainer, "a");
    const anchorAtEnd = ancestor(range.endContainer, "a");
    const anchor = anchorAtStart && anchorAtStart === anchorAtEnd && this.input.contains(anchorAtStart)
      ? anchorAtStart : null;
    const label = (anchor?.textContent ?? range.toString()).trim().replace(/\s*\n\s*/g, " ");
    this.linkDraft = { range, anchor, label };
    this.linkForm.elements.label.value = label;
    this.linkForm.elements.url.value = anchor?.getAttribute("href") ?? "";
    this.linkDialog.querySelector("h2").textContent = anchor ? "Изменить ссылку" : "Добавить ссылку";
    this.removeLink.hidden = !anchor;
    this.linkError.hidden = true;
    this.hideSelectionTools();
    this.linkDialog.showModal();
    (label ? this.linkForm.elements.url : this.linkForm.elements.label).focus();
  }

  saveLink(event) {
    event.preventDefault();
    const draft = this.linkDraft;
    if (!draft) return;
    const fields = this.linkForm.elements;
    const label = fields.label.value.trim();
    const url = normalizeDetailUrl(fields.url.value);
    if (!label || !url) {
      this.linkError.textContent = label ? "Введите адрес сайта, например https://example.com." : "Введите текст ссылки.";
      this.linkError.hidden = false;
      (label ? fields.url : fields.label).focus();
      return;
    }
    this.linkDraft = null;
    this.linkDialog.close();
    const original = draft.anchor ? selectNode(draft.anchor, label !== draft.label) : draft.range;
    const range = this.restore(original);
    if (!range.collapsed && label === draft.label) {
      document.execCommand("createLink", false, url);
    } else {
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.textContent = label;
      document.execCommand("insertHTML", false, anchor.outerHTML);
    }
    this.selection()?.collapseToEnd();
    this.edited();
    if (this.pinned) this.finishPinnedEdit();
  }

  unlink() {
    const anchor = this.linkDraft?.anchor;
    if (!anchor || !this.input.contains(anchor)) return;
    this.linkDraft = null;
    this.linkDialog.close();
    this.restore(selectNode(anchor));
    document.execCommand("unlink", false);
    this.edited();
    if (this.pinned) this.finishPinnedEdit();
  }
}
