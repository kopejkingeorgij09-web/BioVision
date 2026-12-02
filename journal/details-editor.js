import { decodeDetails, encodeDetails, normalizeDetailUrl } from "./editor-document.js?v=20261202-details";

const BLOCK_FORMATS = { heading: "h4", quote: "blockquote" };
const MARK_FORMATS = ["bold", "italic"];

function ancestor(node, selector) {
  return (node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement)?.closest(selector);
}

function selectNode(node, whole = false) {
  const range = document.createRange();
  if (whole) range.selectNode(node);
  else range.selectNodeContents(node);
  return range;
}

export class DetailsEditor {
  constructor({ input, toolbar, floating, template, entryDialog, linkDialog }) {
    this.input = input;
    this.toolbar = toolbar;
    this.floating = floating;
    this.entryDialog = entryDialog;
    this.linkDialog = linkDialog;
    this.linkForm = linkDialog.querySelector("form");
    this.linkError = linkDialog.querySelector("[role='alert']");
    this.removeLink = linkDialog.querySelector("#detail-link-remove");
    this.range = null;
    this.linkDraft = null;
    this.locked = false;
    this.draggingTools = false;
    this.frame = 0;
    for (const group of [toolbar, floating]) {
      group.append(template.content.cloneNode(true));
      group.addEventListener("pointerdown", () => {
        this.capture();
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
    entryDialog.addEventListener("scroll", () => this.queuePosition(), { passive: true });
    input.addEventListener("scroll", () => this.queuePosition(), { passive: true });
    window.addEventListener("resize", () => this.queuePosition(), { passive: true });
    window.visualViewport?.addEventListener("resize", () => this.queuePosition(), { passive: true });
    window.visualViewport?.addEventListener("scroll", () => this.queuePosition(), { passive: true });

    input.addEventListener("focus", () => {
      document.execCommand("defaultParagraphSeparator", false, "p");
      this.queuePosition();
    });
    input.addEventListener("input", () => this.edited());
    input.addEventListener("paste", (event) => {
      event.preventDefault();
      if (!this.locked) document.execCommand("insertText", false, event.clipboardData?.getData("text/plain") ?? "");
    });
    input.addEventListener("drop", (event) => event.preventDefault());
    input.addEventListener("keydown", (event) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        this.capture();
        this.openLink();
      }
    });
    entryDialog.addEventListener("keydown", (event) => {
      if (event.key !== "Escape" || floating.hidden) return;
      event.preventDefault();
      this.selection()?.collapseToEnd();
      floating.hidden = true;
    });
    entryDialog.addEventListener("close", () => {
      if (!entryDialog.open) {
        this.range = null;
        this.draggingTools = false;
        floating.hidden = true;
      }
    });
    this.linkForm.addEventListener("submit", (event) => this.saveLink(event));
    this.removeLink.addEventListener("click", () => this.unlink());
    linkDialog.addEventListener("close", () => {
      const canceled = this.linkDraft;
      this.linkDraft = null;
      if (canceled && entryDialog.open && !this.locked) this.restore(canceled.range);
      this.queuePosition();
    });
  }

  set(plain = "", formatted = null) {
    this.input.innerHTML = decodeDetails(plain, formatted) || "<p><br></p>";
    this.range = null;
    this.linkDraft = null;
    this.floating.hidden = true;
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
    if (locked) this.floating.hidden = true;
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

  withinBlock(range, tag) {
    return Boolean(range && ancestor(range.startContainer, tag) && ancestor(range.endContainer, tag));
  }

  refreshTools(range) {
    const active = {
      heading: this.withinBlock(range, "h4"),
      quote: this.withinBlock(range, "blockquote"),
      bold: Boolean(range && document.queryCommandState("bold")),
      italic: Boolean(range && document.queryCommandState("italic")),
    };
    for (const tool of this.tools) {
      const format = tool.dataset.format;
      if (format !== "link") tool.setAttribute("aria-pressed", String(active[format]));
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
    const range = this.restore();
    const block = BLOCK_FORMATS[format];
    if (block) {
      document.execCommand("formatBlock", false, this.withinBlock(range, block) ? "p" : block);
    } else if (MARK_FORMATS.includes(format)) {
      document.execCommand(format, false);
    }
    this.edited();
    this.refreshTools(this.range);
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
      this.floating.hidden = true;
      return;
    }

    const focused = document.activeElement;
    const onToolbar = this.floating.contains(focused) || this.toolbar.contains(focused);
    const range = focused === this.input ? this.capture()
      : onToolbar || this.draggingTools ? this.range : null;
    this.refreshTools(range);
    if (!this.containsRange(range) || range.collapsed) {
      this.floating.hidden = true;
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
      this.floating.hidden = true;
      return;
    }

    const wasHidden = this.floating.hidden;
    this.floating.style.maxWidth = `${right - left}px`;
    this.floating.hidden = false;
    if (wasHidden) this.floating.firstElementChild.scrollLeft = 0;
    const { width, height } = this.floating.getBoundingClientRect();
    const centered = line.left + (line.width - width) / 2;
    const above = line.top - height - 8;
    const below = line.bottom + 8;
    const y = above >= top ? above : below + height <= bottom ? below : top;
    this.floating.style.left = `${Math.max(left, Math.min(centered, right - width))}px`;
    this.floating.style.top = `${y}px`;
  }

  openLink() {
    if (this.locked || this.linkDialog.open) return;
    const range = this.restore().cloneRange();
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
    this.floating.hidden = true;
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
  }

  unlink() {
    const anchor = this.linkDraft?.anchor;
    if (!anchor || !this.input.contains(anchor)) return;
    this.linkDraft = null;
    this.linkDialog.close();
    this.restore(selectNode(anchor));
    document.execCommand("unlink", false);
    this.edited();
  }
}
