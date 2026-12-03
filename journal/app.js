import { JournalData, MEDIA_MAX_BYTES, MEDIA_MAX_COUNT, mediaType } from "./data.js?v=20261203-owner";
import { journalConfig } from "./config.js";
import { decodeDetails, DETAILS_MAX_LENGTH, DETAILS_MAX_HTML_BYTES, normalizeDetailUrl } from "./editor-document.js?v=20261203-quote-lines";
import { DetailsEditor } from "./details-editor.js?v=20261203-quote-lines";
import { mountCalendar } from "./calendar.js?v=20261203-mobile";

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const get = (id) => document.getElementById(id);
const icon = (id) => `<svg class="icon" aria-hidden="true"><use href="#i-${id}"/></svg>`;
const text = (value) => String(value ?? "").replace(/[&<>"']/g, (character) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
})[character]);
const app = get("app");
const access = get("access");
const screen = get("screen");
const accessForm = get("access-form");
const entryForm = get("entry-form");
const entryDialog = get("entry-dialog");
const mediaDialog = get("media-dialog");
const actionDialog = get("action-dialog");
const detailsEditor = new DetailsEditor({
  input: get("entry-details"),
  toolbar: get("details-toolbar"),
  floating: get("details-selection-tools"),
  template: get("details-tools"),
  entryDialog,
  linkDialog: get("detail-link-dialog"),
});

const data = new JournalData(journalConfig);
const state = {
  userId: null,
  group: null,
  mode: "join",
  view: "journal",
  date: localDay(),
  filter: "all",
  entries: [],
  attachmentById: new Map(),
  attachmentsByEntry: new Map(),
  completedDays: new Set(),
  fingerprint: "",
  syncedAt: 0,
  draft: null,
  creationCode: "",
  freshCodes: null,
  busyEntry: false,
  loaded: false,
  loadError: "",
  stop: null,
  live: false,
};
let toastTimer;
let refreshTimer;
let refreshInFlight = false;
let refreshPending = false;
let activeGroupVersion = 0;
let activeCalendar = null;
const LIVE_REFRESH_INTERVAL = 48000;
const dayHeading = new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "long" });
const weekday = new Intl.DateTimeFormat("ru-RU", { weekday: "long" });
const fullDay = new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "long", year: "numeric" });
const clock = new Intl.DateTimeFormat("ru-RU", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

function localDay(value = new Date()) {
  const date = value instanceof Date ? value : new Date(value);
  return [String(date.getFullYear()).padStart(4, "0"),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0")].join("-");
}

function dayAtNoon(day) {
  const [year, month, dayOfMonth] = day.split("-").map(Number);
  const date = new Date();
  date.setFullYear(year, month - 1, dayOfMonth);
  date.setHours(12, 0, 0, 0);
  return date;
}

function inputTime(value) {
  const date = new Date(value);
  return `${localDay(date)}T${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

function readEntryTime(value, original) {
  if (!value) return null;
  if (original && inputTime(original) === value) return new Date(original);
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) || inputTime(date) !== value ? new Date(NaN) : date;
}

function makeCode(length = 20) {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  return Array.from(crypto.getRandomValues(new Uint8Array(length)), (byte) => alphabet[byte & 31])
    .join("").match(/.{1,4}/g).join("-");
}

function setNotice(element, message) {
  if (!element) return;
  element.textContent = message;
  element.hidden = !message;
}

function notify(message) {
  const toast = actionDialog.open ? get("action-feedback") : get("toast");
  setNotice(toast, message);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => setNotice(toast, ""), 4200);
}

function showError(element, error, fallback) {
  setNotice(element, error?.message || fallback);
}

function accessError(message = "", field = null) {
  for (const input of $$("[aria-invalid]", accessForm)) input.removeAttribute("aria-invalid");
  setNotice(get("access-error"), message);
  if (field) {
    field.setAttribute("aria-invalid", "true");
    field.focus();
  }
}

function normalizedCode(value, minimum) {
  const code = value.normalize("NFKC").replace(/[\u200B-\u200F\u2060\uFEFF]/gu, "").trim()
    .replace(/^Код\s+(?:владельца|приглашения|запуска)\s*:\s*/iu, "")
    .replace(/[\s\p{Dash_Punctuation}\u2212]/gu, "");
  return /^[A-Za-z0-9]+$/.test(code) && code.length >= minimum && code.length <= 64
    ? code.toUpperCase() : null;
}

function showCodeInput(visible) {
  get("access-code").type = visible ? "text" : "password";
  const toggle = get("toggle-access-code");
  toggle.textContent = visible ? "Скрыть" : "Показать";
  toggle.setAttribute("aria-label", visible ? "Скрыть код" : "Показать код");
}

function setAccessMode(mode) {
  state.mode = mode;
  const creating = mode === "create";
  const recovering = mode === "recover";
  const hasSetup = creating && Boolean(journalConfig.accessFunction);
  get("access-title").textContent = creating ? "Создать журнал" : recovering ? "Войти как владелец" : "Войти в журнал";
  get("access-intro").textContent = creating
    ? "Укажите название журнала и своё имя."
    : recovering
      ? "Введите своё имя и код владельца, сохранённый при создании журнала."
      : "Введите своё имя и код приглашения или код владельца.";
  get("group-name-field").hidden = !creating;
  accessForm.elements.groupName.required = creating;
  get("access-code-label").textContent = recovering ? "Код владельца" : creating ? "Код приглашения" : "Код доступа";
  showCodeInput(creating);
  get("generate-code").hidden = !creating;
  get("toggle-access-code").hidden = creating;
  get("setup-code-field").hidden = !hasSetup;
  const recoveryPreview = get("recovery-preview");
  recoveryPreview.hidden = !creating;
  recoveryPreview.open = false;
  if (creating) {
    state.creationCode ||= makeCode(32);
    get("recovery-preview-value").textContent = state.creationCode;
  } else {
    get("recovery-preview-value").textContent = "";
  }
  accessForm.elements.setupCode.required = hasSetup;
  get("code-hint").textContent = creating
    ? "Придумайте код для участников или нажмите «Случайный». Минимум 16 латинских букв и цифр."
    : "";
  get("access-submit").textContent = creating ? "Создать журнал" : "Войти";
  for (const button of $$("[data-mode]", access)) button.hidden = button.dataset.mode === mode;
  accessForm.elements.code.value = "";
  accessForm.elements.setupCode.value = "";
  accessError();
}

function showAccess(focus = false) {
  app.hidden = true;
  access.hidden = false;
  get("startup").hidden = true;
  $(".skip-link").hidden = true;
  const ownerLink = new URLSearchParams(location.search).get("owner") === "1";
  setAccessMode(ownerLink ? "recover" : "join");
  if (focus) get("access-title").focus();
}

async function start() {
  setAccessMode("join");
  try {
    const { userId, memberships } = await data.initialize();
    state.userId = userId;
    if (memberships.length) {
      openGroup(memberships[0]);
      return;
    }
    showAccess();
  } catch (error) {
    showAccess();
    showError(get("access-error"), error, "Не удалось подключиться. Обновите страницу и попробуйте снова.");
  }
}

function openGroup(group) {
  const version = ++activeGroupVersion;
  state.stop?.();
  state.group = group;
  state.loaded = false;
  state.live = false;
  state.loadError = "";
  state.fingerprint = "";
  state.syncedAt = 0;
  state.entries = [];
  indexAttachments([]);
  state.completedDays.clear();
  access.hidden = true;
  app.hidden = false;
  get("startup").hidden = true;
  $(".skip-link").hidden = false;
  $$("[data-group-name]").forEach((item) => { item.textContent = group.group_name; });
  $$("[data-member-name]").forEach((item) => { item.textContent = group.member_name; });
  $$("[data-role]").forEach((item) => { item.textContent = group.role === "owner" ? "Владелец" : "Участник"; });
  $$("[data-initials]").forEach((item) => {
    item.textContent = group.member_name.split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase();
  });
  document.title = `${group.group_name} · Журнал`;
  route();
  updateSync();
  state.stop = data.subscribe(group.group_id, () => {
    if (version === activeGroupVersion) queueRefresh();
  }, (status) => {
    if (version !== activeGroupVersion) return;
    state.live = status === "SUBSCRIBED";
    updateSync();
    queueRefresh();
  });
  queueRefresh();
  purgeMedia(group.group_id);
}

function purgeMedia(groupId) {
  void data.purgeDeletedMedia(groupId).catch(() => {});
}

function updateSync() {
  const online = navigator.onLine;
  const indicator = get("sync-status");
  const synced = state.loaded && !state.loadError && online;
  indicator.dataset.state = synced ? state.live ? "live" : "ready" : "idle";
  const status = !online ? "Нет сети" : state.loadError ? "Нет связи"
    : !state.loaded ? "Подключение…" : state.live ? "Синхронизировано" : "Связь есть";
  const label = get("sync-text");
  if (label.textContent !== status) label.textContent = status;
}

function queueRefresh() {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(refresh, 90);
}

async function refresh() {
  if (!state.group || !navigator.onLine) return;
  if (refreshInFlight) {
    refreshPending = true;
    return;
  }
  refreshInFlight = true;
  const version = activeGroupVersion;
  try {
    const result = await data.list(state.group.group_id);
    if (version !== activeGroupVersion) return;
    const entries = result.entries.filter((entry) => !entry.deleted_at);
    const attachments = result.attachments.filter((item) => !item.deleted_at);
    const fingerprint = dataFingerprint(entries, attachments);
    const changed = !state.loaded || state.loadError || state.fingerprint !== fingerprint;
    if (changed) {
      state.entries = entries;
      state.fingerprint = fingerprint;
      indexAttachments(attachments);
      state.completedDays = new Set(entries
        .filter((entry) => entry.status === "done" && entry.completed_at)
        .map((entry) => localDay(entry.completed_at)));
      activeCalendar?.updateCompletedDays(state.completedDays);
    }
    state.loaded = true;
    state.loadError = "";
    state.syncedAt = performance.now();
    if (changed && state.view !== "settings") paint();
  } catch (error) {
    if (version !== activeGroupVersion) return;
    const wasFailed = state.loadError;
    state.loadError = error.message || "Не удалось загрузить записи.";
    if (!wasFailed && state.view !== "settings") paint();
  } finally {
    refreshInFlight = false;
    updateSync();
    if (refreshPending) {
      refreshPending = false;
      queueRefresh();
    }
  }
}

function dataFingerprint(entries, attachments) {
  return `${entries.map((entry) => `${entry.id}:${entry.updated_at}`).join("|")}:${attachments.map((item) => item.id).join("|")}`;
}

function indexAttachments(attachments) {
  state.attachmentById = new Map(attachments.map((item) => [item.id, item]));
  const grouped = new Map();
  for (const item of attachments) {
    if (!grouped.has(item.entry_id)) grouped.set(item.entry_id, []);
    grouped.get(item.entry_id).push(item);
  }
  state.attachmentsByEntry = grouped;
}

function route() {
  if (!state.group) return;
  const name = location.hash.slice(1);
  const old = state.view;
  state.view = ["journal", "completed", "settings"].includes(name) ? name : "journal";
  $$("[data-view]").forEach((link) => {
    if (link.dataset.view === state.view) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  });
  paint();
  if (old !== state.view) {
    window.scrollTo(0, 0);
    $("#page-title")?.focus({ preventScroll: true });
  }
}

function pageHeading(title, description, button = "") {
  return `<div class="page-heading"><div><h1 id="page-title" tabindex="-1">${title}</h1>
    <p class="muted">${description}</p></div>${button}</div>`;
}

function newButton() {
  return `<button class="button primary" type="button" data-action="new">${icon("plus")} Новая запись</button>`;
}

function paint() {
  const active = document.activeElement;
  const activeAction = screen.contains(active) && active.dataset.action;
  const id = active?.dataset?.id;
  const filter = active?.dataset?.filter;
  if (state.view === "journal") paintJournal();
  else if (state.view === "completed") paintCompleted();
  else paintSettings();
  if (activeAction) {
    const next = $$("[data-action]", screen).find((element) =>
      element.dataset.action === activeAction && element.dataset.id === id && element.dataset.filter === filter
    );
    (next || $("#page-title"))?.focus({ preventScroll: true });
  } else if (active?.id === "page-title") {
    $("#page-title")?.focus({ preventScroll: true });
  }
  loadThumbnails();
}

function paintJournal() {
  const displayDay = dayAtNoon(state.date);
  const today = state.date === localDay();
  const dayEntries = state.entries.filter((entry) =>
    (entry.scheduled_at && localDay(entry.scheduled_at) === state.date) || (entry.completed_at && localDay(entry.completed_at) === state.date)
  );
  const planned = dayEntries.filter((entry) => entry.status === "planned").length;
  const done = dayEntries.length - planned;
  const shown = dayEntries.filter((entry) => state.filter === "all" || entry.status === state.filter);
  shown.sort((a, b) => dayEntryTime(a).localeCompare(dayEntryTime(b)));
  screen.innerHTML = pageHeading("Журнал", "Планы и результаты работы группы по дням.", newButton()) +
    `<section class="day-panel" aria-label="Выбранный день">
      <div class="date-toolbar">
        <div class="date-copy"><p class="eyebrow">${today ? "Сегодня" : weekday.format(displayDay)}</p>
          <h2 class="date-title">${dayHeading.format(displayDay)} <span>${displayDay.getFullYear()}</span></h2></div>
        <div class="date-nav">
          <button type="button" class="button secondary icon-button" data-action="previous" aria-label="Предыдущий день">${icon("left")}</button>
          <button type="button" class="button secondary icon-button" data-action="calendar" aria-label="Выбрать дату">${icon("calendar")}</button>
          <button type="button" class="button secondary icon-button" data-action="next" aria-label="Следующий день">${icon("right")}</button>
          ${today ? "" : '<button type="button" class="button secondary today-button" data-action="today">Сегодня</button>'}
        </div>
      </div>
      <div class="view-tabs" role="group" aria-label="Показать записи">
        ${tab("all", "Все", dayEntries.length)}
        ${tab("planned", "В планах", planned)}
        ${tab("done", "Выполнено", done)}
      </div>
    </section>
    ${listWarnings()}
    ${state.loaded ? shown.length ? entryList(shown) : emptyJournal() : ""}`;
}

function tab(filter, label, count) {
  return `<button type="button" class="view-tab" data-action="filter" data-filter="${filter}" aria-pressed="${state.filter === filter}">${label}<span class="count">${count}</span></button>`;
}

function dayEntryTime(entry) {
  const completedOnSelected = entry.completed_at && localDay(entry.completed_at) === state.date;
  return completedOnSelected ? entry.completed_at : entry.scheduled_at;
}

function paintCompleted() {
  const completed = state.entries.filter((entry) => entry.status === "done" && entry.completed_at)
    .sort((a, b) => b.completed_at.localeCompare(a.completed_at));
  const groups = groupByDay(completed);
  const content = completed.length
    ? Array.from(groups, ([day, entries]) => `<section class="archive-group"><h2 class="section-heading">${fullDay.format(dayAtNoon(day))}</h2>${entryList(entries, true)}</section>`).join("")
    : emptyState("checks", "Пока нет выполненных записей", "Отметьте дело выполненным, и здесь появится история работы группы.");
  screen.innerHTML = pageHeading("Выполнено", "История работы группы с датой, временем и вложениями.") +
    listWarnings() + (state.loaded ? content : "");
}

function groupByDay(entries) {
  const groups = new Map();
  for (const entry of entries) {
    const day = localDay(entry.completed_at);
    if (!groups.has(day)) groups.set(day, []);
    groups.get(day).push(entry);
  }
  return groups;
}

function listWarnings() {
  if (state.loadError) return `<div class="inline-notice" role="status">${text(state.loadError)}
    <button class="button secondary" type="button" data-action="retry">Повторить</button></div>`;
  if (!state.loaded) return navigator.onLine
    ? '<div class="inline-notice" role="status">Загружаем записи…</div>'
    : '<div class="inline-notice" role="status">Подключитесь к интернету, чтобы загрузить записи.</div>';
  return "";
}

function emptyJournal() {
  if (state.filter === "done") {
    return emptyState("checks", "За этот день ещё ничего не отмечено", "Выполненные дела появятся здесь после отметки.");
  }
  return emptyState("book", state.filter === "planned" ? "На этот день ничего не запланировано" : "На этот день записей нет",
    "Добавьте план или запишите, что уже сделали.");
}

function emptyState(glyph, title, description) {
  return `<div class="empty-state"><span class="empty-icon">${icon(glyph)}</span><h2>${title}</h2>
    <p class="muted">${description}</p></div>`;
}

function entryList(entries, archive = false) {
  return `<div class="entry-list">${entries.map((entry) => entryCard(entry, archive)).join("")}</div>`;
}

function mayEdit(entry) {
  return state.group.role === "owner" || entry.author_id === state.userId;
}

function entryCard(entry, archive) {
  const done = entry.status === "done";
  const when = done ? entry.completed_at : entry.scheduled_at;
  const date = new Date(when);
  const shownDay = done && !archive && localDay(date) !== state.date;
  const whenLabel = `${shownDay ? `${dayHeading.format(date)}, ` : ""}${clock.format(date)}`;
  const attachments = state.attachmentsByEntry.get(entry.id) ?? [];
  const id = text(entry.id);
  const details = entry.body ? decodeDetails(entry.body, entry.body_format) : "";
  return `<article class="entry-card">
    <header class="entry-heading${details ? " has-details" : ""}">
      <div class="entry-top">
        <div class="entry-meta">
          <span class="badge ${done ? "done" : "planned"}">${icon(done ? "checks" : "clock")}${done ? "Выполнено" : "В планах"}</span>
          <time datetime="${text(when)}">${whenLabel}</time>
        </div>
        ${mayEdit(entry) ? `<button type="button" class="button ghost icon-button" data-action="edit" data-id="${id}" aria-label="Редактировать: ${text(entry.title)}">${icon("edit")}</button>` : ""}
      </div>
      <h3 class="entry-title">${text(entry.title)}</h3>
    </header>
    ${details ? `<div class="entry-body rich-text">${details}</div>` : ""}
    ${attachments.length ? `<div class="media-grid">${attachments.map(mediaTile).join("")}</div>` : ""}
    <div class="entry-footer"><span class="muted">${text(entry.author_name)}</span>
      ${!done && mayEdit(entry) ? `<button type="button" class="button secondary" data-action="complete" data-id="${id}">${icon("checks")} Отметить выполненным</button>` : ""}
    </div>
  </article>`;
}

function mediaTile(attachment) {
  const video = attachment.mime_type.startsWith("video/");
  const name = text(attachment.name);
  return `<button type="button" class="media-tile ${video ? "video-tile" : "photo-tile"}" data-action="media" data-id="${text(attachment.id)}"
      aria-label="${video ? "Смотреть видео" : "Открыть фото"}: ${name}">
    ${video ? "" : '<img alt="" decoding="async" hidden>'}
    <span class="media-overlay">${icon(video ? "play" : "photo")}<span>${video ? "Видео" : "Фото"}</span></span>
    <span class="media-name">${name}</span>
  </button>`;
}

const photoObserver = "IntersectionObserver" in window
  ? new IntersectionObserver((observed) => {
    for (const { target, isIntersecting } of observed) {
      if (!isIntersecting) continue;
      photoObserver.unobserve(target);
      showThumbnail(target);
    }
  }, { rootMargin: "200px" })
  : null;

function loadThumbnails() {
  photoObserver?.disconnect();
  $$(".photo-tile", screen).forEach((tile) => photoObserver ? photoObserver.observe(tile) : showThumbnail(tile));
}

async function showThumbnail(tile) {
  const image = $("img", tile);
  const item = state.attachmentById.get(tile.dataset.id);
  if (!item) return;
  try {
    const url = await data.signUrl(item.path);
    if (!tile.isConnected) return;
    image.addEventListener("load", () => { image.hidden = false; tile.classList.add("has-preview"); }, { once: true });
    image.src = url;
  } catch {
    // The full-size viewer can retry the request when opened.
  }
}

function paintSettings() {
  const owner = state.group.role === "owner";
  screen.innerHTML = pageHeading("Доступ", "Участие в журнале и приглашения.") +
    `<section class="settings-panel">
      <div class="settings-section-head"><span class="empty-icon">${icon("book")}</span><div>
        <h2>${text(state.group.group_name)}</h2>
        <p class="muted">${text(state.group.member_name)} · ${owner ? "Владелец" : "Участник"}</p>
      </div></div>
      <div class="settings-actions"><button type="button" class="button secondary" data-action="share">${icon("link")} Скопировать ссылку</button>
        ${owner ? `<button type="button" class="button secondary" data-action="rotate">${icon("key")} Сменить код приглашения</button>
          <button type="button" class="button secondary" data-action="rotate-owner">Обновить код владельца</button>` : ""}
        ${owner && state.freshCodes ? `<button type="button" class="button secondary" data-action="codes">${state.freshCodes.invite ? "Показать коды" : "Показать код владельца"}</button>` : ""}
        <button type="button" class="button ghost" data-action="logout">Выйти</button></div>
      ${owner ? '<p class="muted">Участнику нужны ссылка и код приглашения. Держите код владельца у себя.</p>' : ""}
    </section>`;
}

function openAction(title, body, buttons) {
  activeCalendar = null;
  get("action-title").textContent = title;
  setNotice(get("action-feedback"), "");
  get("action-body").innerHTML = body;
  get("action-footer").replaceChildren(...buttons.map(({ label, run, primary = false }) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `button ${primary ? "primary" : "secondary"}`;
    button.textContent = label;
    button.addEventListener("click", run);
    return button;
  }));
  actionDialog.showModal();
}

function cancelAction() {
  actionDialog.close();
}

function showDetailDestination(href) {
  const url = normalizeDetailUrl(href);
  if (!url) return;
  openAction("Адрес ссылки", `<div class="link-preview"><p class="link-preview-url">${text(url)}</p></div>`,
    [{ label: "Закрыть", run: cancelAction }]);
  const link = document.createElement("a");
  link.className = "button primary";
  link.href = url;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.textContent = "Перейти по ссылке";
  get("action-footer").append(link);
}

async function copy(value, success) {
  try {
    await navigator.clipboard.writeText(value);
    notify(success);
  } catch {
    const area = document.createElement("textarea");
    area.value = value;
    area.className = "visually-hidden";
    ($$("dialog[open]").at(-1) || document.body).append(area);
    area.select();
    try {
      notify(document.execCommand("copy") ? success : "Скопируйте значение вручную.");
    } finally {
      area.remove();
    }
  }
}

function journalLink() {
  return new URL("./", location.href).href;
}

function codeRow(label, id) {
  return `<div class="code-row"><div><p class="muted">${label}</p><code class="code-value" id="${id}"></code></div>
    <button class="button secondary icon-button" data-copy-id="${id}" type="button" aria-label="Скопировать ${label.toLowerCase()}">${icon("copy")}</button></div>`;
}

function showCodes({ invite, recovery }, title) {
  const share = invite
    ? [{ label: "Скопировать приглашение", run: () => copy(`${journalLink()}\nКод приглашения: ${invite}`, "Приглашение скопировано.") }]
    : [];
  openAction(title,
    `${invite ? `<p class="muted">Отправьте участникам ссылку на журнал и код приглашения.</p>
       ${codeRow("Код приглашения", "invite-value")}` : ""}
     ${recovery ? `${codeRow("Код владельца", "recovery-value")}
       <p class="muted">Сохраните код владельца. Он нужен для входа с другого устройства или после выхода.</p>` : ""}`,
    [...share, { label: "Готово", run: cancelAction, primary: true }]);
  if (invite) get("invite-value").textContent = invite;
  if (recovery) get("recovery-value").textContent = recovery;
  for (const button of $$("[data-copy-id]", actionDialog)) {
    button.addEventListener("click", () => copy(get(button.dataset.copyId).textContent, "Код скопирован."));
  }
}

function openCalendar() {
  openAction("Выбрать дату", '<div id="journal-calendar"></div>', []);
  activeCalendar = mountCalendar(get("journal-calendar"), {
    selectedDay: state.date,
    today: localDay(),
    completedDays: state.completedDays,
    onSelect: (day) => {
      setDay(day);
      actionDialog.close();
      $("[data-action='calendar']", screen)?.focus();
    },
  });
}

function setDay(day) {
  state.date = day;
  paint();
}

function moveDay(offset) {
  const date = dayAtNoon(state.date);
  date.setDate(date.getDate() + offset);
  setDay(localDay(date));
}

function rotateCode() {
  openAction("Сменить код приглашения",
    `<label class="field"><span>Новый код</span><input id="new-code" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="90" autofocus required></label>
    <p class="muted">Старый код перестанет открывать новые сеансы. Участники, которые уже вошли, сохранят доступ на своих устройствах.</p>
    <p id="action-error" class="form-error" role="alert" hidden></p>`,
    [{ label: "Отмена", run: cancelAction }, { label: "Сменить код", run: applyCode, primary: true }]);
  get("new-code").value = makeCode();
  get("new-code").addEventListener("keydown", (event) => {
    if (event.key === "Enter") applyCode();
  });
}

async function applyCode() {
  const input = get("new-code");
  if (input.disabled || !input.reportValidity()) return;
  const code = input.value.trim();
  input.disabled = true;
  $(".primary", actionDialog).disabled = true;
  try {
    await data.rotate(state.group.group_id, code);
    actionDialog.close();
    state.freshCodes = { invite: code, recovery: state.freshCodes?.recovery };
    paintSettings();
    showCodes(state.freshCodes, "Код приглашения обновлён");
  } catch (error) {
    showError(get("action-error"), error, "Не удалось сменить код.");
  } finally {
    input.disabled = false;
    const button = $(".primary", actionDialog);
    if (button) button.disabled = false;
  }
}

function rotateOwnerCode() {
  const code = makeCode(32);
  openAction("Обновить код владельца?",
    `<p class="muted">Для следующих входов с нового устройства будет действовать новый код владельца. Сохраните его у себя.</p>
     <p id="action-error" class="form-error" role="alert" hidden></p>`,
    [{ label: "Отмена", run: cancelAction }, {
      label: "Создать новый код", run: () => applyOwnerCode(code), primary: true,
    }]);
}

async function applyOwnerCode(code) {
  const button = $(".primary", actionDialog);
  if (button.disabled) return;
  const version = activeGroupVersion;
  button.disabled = true;
  try {
    await data.rotateRecovery(state.group.group_id, code);
    if (version !== activeGroupVersion) return;
    state.freshCodes = { ...state.freshCodes, recovery: code };
    actionDialog.close();
    paintSettings();
    showCodes({ recovery: code }, "Код владельца обновлён");
  } catch (error) {
    if (version === activeGroupVersion) showError(get("action-error"), error, "Не удалось обновить код владельца.");
  } finally {
    button.disabled = false;
  }
}

function logout() {
  openAction("Выйти из журнала",
    `<p class="muted">Для следующего входа понадобится код ${state.group.role === "owner" ? "владельца или приглашения" : "приглашения"}.</p>
    <p id="action-error" class="form-error" role="alert" hidden></p>`,
    [{ label: "Отмена", run: cancelAction }, { label: "Выйти", run: finishLogout, primary: true }]);
}

async function finishLogout() {
  const button = $(".primary", actionDialog);
  if (button.disabled) return;
  button.disabled = true;
  try {
    await data.signOut();
    if (state.group) leaveGroup();
  } catch (error) {
    showError(get("action-error"), error, "Не удалось выйти из журнала.");
  } finally {
    button.disabled = false;
  }
}

function leaveGroup() {
  ++activeGroupVersion;
  state.stop?.();
  state.stop = null;
  state.group = null;
  state.userId = null;
  state.date = localDay();
  state.filter = "all";
  state.entries = [];
  indexAttachments([]);
  state.completedDays.clear();
  state.draft = null;
  state.creationCode = "";
  state.freshCodes = null;
  for (const dialog of $$("dialog[open]")) dialog.close();
  entryForm.reset();
  detailsEditor.set();
  screen.replaceChildren();
  history.replaceState(null, "", journalLink());
  document.title = "Журнал группы";
  accessForm.reset();
  showAccess(true);
}

function openEntry(entry = null, complete = false) {
  const newTime = new Date();
  const defaultDate = dayAtNoon(state.date);
  defaultDate.setHours(newTime.getHours(), newTime.getMinutes());
  entryForm.reset();
  state.draft = {
    id: entry?.id ?? crypto.randomUUID(),
    entry,
    defaultScheduled: inputTime(defaultDate),
    existing: entry ? state.attachmentsByEntry.get(entry.id) ?? [] : [],
    removed: [],
    files: [],
  };
  get("entry-dialog-title").textContent = complete ? "Отметить выполненным" : entry ? "Редактировать запись" : "Новая запись";
  get("save-entry").textContent = complete ? "Отметить выполненным" : "Сохранить";
  get("delete-entry").hidden = !entry || complete;
  entryForm.elements.title.value = entry?.title ?? "";
  detailsEditor.set(entry?.body, entry?.body_format);
  entryForm.elements.scheduledAt.value = entry ? (entry.scheduled_at ? inputTime(entry.scheduled_at) : "") : state.draft.defaultScheduled;
  entryForm.elements.status.value = complete ? "done" : entry?.status ?? "planned";
  entryForm.elements.completedAt.value = entry?.completed_at ? inputTime(entry.completed_at) : "";
  updateCompletedField();
  renderDraftFiles();
  setNotice(get("entry-error"), "");
  setNotice(get("entry-progress"), "");
  entryDialog.showModal();
  if (complete) entryForm.elements.completedAt.focus();
}

function updateCompletedField() {
  const done = entryForm.elements.status.value === "done";
  const { scheduledAt, completedAt: completed } = entryForm.elements;
  get("completed-field").hidden = !done;
  completed.required = done;
  scheduledAt.required = !done;
  get("scheduled-label").textContent = done ? "Дата плана, если была" : "Дата и время плана";
  if (!state.draft.entry) {
    if (done && scheduledAt.value === state.draft.defaultScheduled) scheduledAt.value = "";
    if (!done && !scheduledAt.value) scheduledAt.value = state.draft.defaultScheduled;
  }
  if (done && !completed.value) {
    completed.value = state.draft.entry ? inputTime(new Date()) : state.draft.defaultScheduled;
  }
}

function renderDraftFiles() {
  const { existing, files, removed } = state.draft;
  const kept = existing.filter((item) => !removed.includes(item));
  get("attachment-list").innerHTML = [...kept, ...files].map((item) =>
    `<li class="attachment-row file-row">${icon((item.mime_type ?? item.type ?? "").startsWith("video/") ? "play" : "photo")}
      <span class="file-name">${text(item.name)}</span><button type="button" class="button ghost icon-button"
      data-remove-file="${text(item.id)}" aria-label="Убрать вложение: ${text(item.name)}">${icon("close")}</button></li>`
  ).join("");
}

function addFiles(event) {
  const { existing, files, removed } = state.draft;
  let rejected = false;
  const duplicates = new Set(files.map(({ file }) => [file.name, file.size, file.lastModified].join("|")));
  for (const file of event.target.files) {
    const fingerprint = [file.name, file.size, file.lastModified].join("|");
    if (duplicates.has(fingerprint)) continue;
    if (!mediaType(file) || !file.size || file.size > MEDIA_MAX_BYTES || keptCount() >= MEDIA_MAX_COUNT) {
      rejected = true;
      continue;
    }
    duplicates.add(fingerprint);
    files.push({ id: crypto.randomUUID(), file, name: file.name, type: mediaType(file) });
  }
  function keptCount() {
    return existing.length - removed.length + files.length;
  }
  event.target.value = "";
  renderDraftFiles();
  setNotice(get("entry-error"), rejected ? "Некоторые файлы не добавлены. Поддерживаются фото и видео до 50 МБ, максимум 12 файлов на запись." : "");
}

function removeFile(id) {
  const draft = state.draft;
  const attached = draft.existing.find((item) => item.id === id);
  if (attached) draft.removed.push(attached);
  else draft.files = draft.files.filter((item) => item.id !== id);
  renderDraftFiles();
  get("attachment-input").focus();
}

function setEntryBusy(busy) {
  state.busyEntry = busy;
  $$("button,input,textarea,select", entryForm).forEach((field) => { field.disabled = busy; });
  detailsEditor.setLocked(busy);
}

async function saveEntry(event) {
  event.preventDefault();
  if (state.busyEntry) return;
  const form = entryForm.elements;
  const title = form.title.value.trim();
  if (!title) {
    setNotice(get("entry-error"), "Укажите название.");
    form.title.focus();
    return;
  }
  const scheduled = readEntryTime(form.scheduledAt.value, state.draft.entry?.scheduled_at);
  const completed = form.status.value === "done"
    ? readEntryTime(form.completedAt.value, state.draft.entry?.completed_at) : null;
  if ((scheduled && Number.isNaN(scheduled.valueOf())) || (completed && Number.isNaN(completed.valueOf()))) {
    setNotice(get("entry-error"), "Проверьте дату и время.");
    return;
  }
  const details = detailsEditor.value();
  if (Array.from(details.body).length > DETAILS_MAX_LENGTH ||
      (details.body_format && new TextEncoder().encode(details.body_format.html).length > DETAILS_MAX_HTML_BYTES)) {
    setNotice(get("entry-error"), "Сократите подробности или упростите их оформление. Максимум 10 000 символов.");
    get("entry-details").focus();
    return;
  }
  const draft = state.draft;
  const version = activeGroupVersion;
  const values = {
    id: draft.id,
    title,
    ...details,
    status: form.status.value,
    scheduled_at: scheduled?.toISOString() ?? null,
    completed_at: completed?.toISOString() ?? null,
    updated_at: draft.entry?.updated_at ?? null,
  };
  setNotice(get("entry-error"), "");
  setEntryBusy(true);
  setNotice(get("entry-progress"), "Сохраняем запись…");
  try {
    await data.save(state.group.group_id, values, {
      newFiles: draft.files.map((item) => item.file),
      removedAttachments: draft.removed,
      onProgress: ({ completed, total }) => {
        if (total && completed < total) setNotice(get("entry-progress"), `Загрузка вложений: ${completed} из ${total}…`);
        else setNotice(get("entry-progress"), "Сохраняем запись…");
      },
    });
    if (version !== activeGroupVersion) return;
    if (draft.removed.length) purgeMedia(state.group.group_id);
    entryDialog.close();
    if (state.view === "journal" && !draft.entry) {
      state.filter = "all";
      const chosenDay = localDay(completed ?? scheduled);
      if (!scheduled || !completed || localDay(scheduled) !== state.date) state.date = chosenDay;
    } else if (state.view === "journal" && state.filter !== "all" && state.filter !== values.status) {
      state.filter = values.status;
    }
    await refresh();
    if (state.view !== "settings") paint();
    notify(draft.entry ? "Запись обновлена." : "Запись добавлена.");
  } catch (error) {
    showError(get("entry-error"), error, "Не удалось сохранить запись.");
    if (error.code === "journal_conflict" || error.code === "journal_save_uncertain") queueRefresh();
  } finally {
    setEntryBusy(false);
    setNotice(get("entry-progress"), "");
  }
}

function confirmDelete() {
  if (!state.draft?.entry || state.busyEntry) return;
  openAction("Удалить запись?",
    '<p class="muted">Запись и её вложения исчезнут из журнала у всех участников.</p><p id="action-error" class="form-error" role="alert" hidden></p>',
    [{ label: "Отмена", run: cancelAction }, { label: "Удалить", run: deleteEntry, primary: true }]);
}

async function deleteEntry() {
  const button = $(".primary", actionDialog);
  if (button.disabled) return;
  const entry = state.draft.entry;
  const version = activeGroupVersion;
  button.disabled = true;
  setEntryBusy(true);
  try {
    await data.remove(state.group.group_id, entry);
    if (version !== activeGroupVersion) return;
    purgeMedia(state.group.group_id);
    actionDialog.close();
    entryDialog.close();
    await refresh();
    notify("Запись удалена.");
  } catch (error) {
    showError(get("action-error"), error, "Не удалось удалить запись.");
    if (error.code === "journal_conflict" || error.code === "journal_save_uncertain") queueRefresh();
  } finally {
    button.disabled = false;
    setEntryBusy(false);
  }
}

async function openMedia(item) {
  get("media-title").textContent = item.name;
  const content = get("media-content");
  content.replaceChildren();
  mediaDialog.dataset.itemId = item.id;
  mediaDialog.showModal();
  await renderMedia(item, false);
}

async function renderMedia(item, refreshUrl) {
  const content = get("media-content");
  const isCurrent = () => mediaDialog.open && mediaDialog.dataset.itemId === item.id;
  const loading = document.createElement("p");
  loading.className = "muted";
  loading.setAttribute("role", "status");
  loading.textContent = "Открываем вложение…";
  content.replaceChildren(loading);
  try {
    const url = await data.signUrl(item.path, { refresh: refreshUrl });
    if (!isCurrent()) return;
    const video = item.mime_type.startsWith("video/");
    const media = document.createElement(video ? "video" : "img");
    if (video) {
      media.controls = true;
      media.playsInline = true;
      media.preload = "metadata";
    } else {
      media.alt = item.name;
    }
    media.addEventListener("error", () => {
      if (!isCurrent()) return;
      if (!refreshUrl) {
        void renderMedia(item, true);
        return;
      }
      const message = document.createElement("p");
      message.className = "muted";
      message.textContent = "Браузер не смог показать этот файл. Его можно открыть отдельно.";
      media.replaceWith(message);
    }, { once: true });
    const link = document.createElement("a");
    link.className = "button secondary";
    link.href = url;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.textContent = "Открыть файл отдельно";
    media.src = url;
    content.replaceChildren(media, link);
  } catch (error) {
    if (!isCurrent()) return;
    loading.textContent = error.message || "Не удалось открыть вложение.";
    const retry = document.createElement("button");
    retry.className = "button secondary";
    retry.type = "button";
    retry.textContent = "Повторить";
    retry.addEventListener("click", () => renderMedia(item, true));
    content.append(retry);
  }
}

const actions = {
  new: () => openEntry(),
  edit: ({ id }) => { const entry = state.entries.find((row) => row.id === id); if (entry) openEntry(entry); },
  complete: ({ id }) => { const entry = state.entries.find((row) => row.id === id); if (entry) openEntry(entry, true); },
  media: ({ id }) => { const item = state.attachmentById.get(id); if (item) void openMedia(item); },
  previous: () => moveDay(-1),
  next: () => moveDay(1),
  today: () => setDay(localDay()),
  calendar: openCalendar,
  filter: ({ filter }) => { state.filter = filter; paint(); },
  retry: queueRefresh,
  share: () => copy(journalLink(), "Ссылка скопирована."),
  rotate: rotateCode,
  "rotate-owner": rotateOwnerCode,
  codes: () => showCodes(state.freshCodes, "Коды доступа"),
  logout,
};

function previewEntryLink(event) {
  const link = event.target.closest(".entry-body a");
  if (!link) return false;
  event.preventDefault();
  showDetailDestination(link.getAttribute("href"));
  return true;
}

screen.addEventListener("click", (event) => {
  if (previewEntryLink(event)) return;
  const button = event.target.closest("[data-action]");
  if (button) actions[button.dataset.action]?.(button.dataset);
});
screen.addEventListener("auxclick", (event) => {
  if (event.button === 1) previewEntryLink(event);
});
access.addEventListener("click", (event) => {
  const button = event.target.closest("[data-mode]");
  if (!button || get("access-submit").disabled) return;
  setAccessMode(button.dataset.mode);
  get("access-title").focus();
});
get("generate-code").addEventListener("click", () => {
  if (get("access-code").hasAttribute("aria-invalid")) accessError();
  get("access-code").value = makeCode();
  get("access-code").focus();
});
get("toggle-access-code").addEventListener("click", () => {
  showCodeInput(get("access-code").type === "password");
});
get("copy-recovery-preview").addEventListener("click", () => copy(state.creationCode, "Код владельца скопирован."));
accessForm.addEventListener("input", (event) => {
  if (event.target.hasAttribute("aria-invalid")) accessError();
});
accessForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const values = Object.fromEntries(new FormData(accessForm));
  const mode = state.mode;
  const inputs = accessForm.elements;
  if (mode === "create" && !values.groupName.trim()) {
    accessError("Введите название журнала.", inputs.groupName);
    return;
  }
  if (!values.memberName.trim()) {
    accessError("Введите своё имя.", inputs.memberName);
    return;
  }
  const setupCode = inputs.setupCode.required ? normalizedCode(values.setupCode, 24) : null;
  if (inputs.setupCode.required && !setupCode) {
    accessError("Вставьте одноразовый код запуска целиком в поле «Одноразовый код запуска».", inputs.setupCode);
    return;
  }
  const code = normalizedCode(values.code, mode === "recover" ? 24 : 16);
  if (!code) {
    const hint = mode === "create" ? "Введите код приглашения или нажмите «Случайный»."
      : mode === "recover" ? "Проверьте, что ввели код владельца целиком." : "Проверьте, что ввели код доступа целиком.";
    accessError(hint, inputs.code);
    return;
  }
  if (setupCode && code === setupCode) {
    accessError("Для приглашения придумайте отдельный код или нажмите «Случайный».", inputs.code);
    return;
  }
  const recoveryCode = mode === "create" ? state.creationCode : undefined;
  const fields = $$("button,input", access);
  fields.forEach((element) => { element.disabled = true; });
  const button = get("access-submit");
  const originalLabel = button.textContent;
  button.textContent = mode === "create" ? "Создаём журнал…" : "Входим…";
  accessError();
  let codeError = null;
  try {
    const group = await data.access(mode, {
      groupName: values.groupName.trim(),
      memberName: values.memberName.trim(),
      code,
      setupCode,
      recoveryCode,
    }, { recoverOnUnknown: true });
    state.userId = group.user_id;
    accessForm.reset();
    get("recovery-preview-value").textContent = "";
    if (mode === "create") {
      const invite = values.code.trim();
      state.freshCodes = { invite: /^[A-Za-z0-9-]+$/.test(invite) ? invite : code, recovery: recoveryCode };
      state.creationCode = "";
    }
    openGroup(group);
    $("#page-title")?.focus({ preventScroll: true });
    if (mode === "create") showCodes(state.freshCodes, "Журнал создан");
  } catch (error) {
    if (mode === "create" && error.code === "journal_invalid_setup") {
      codeError = ["Код запуска не подошёл. Сверьте его с кодом, который получили для первого запуска.", inputs.setupCode];
    } else if (mode === "recover" && ["access_denied", "journal_code_unknown"].includes(error.code)) {
      codeError = ["Код владельца не подошёл. Используйте код с экрана «Журнал создан» или обновите его на устройстве, где у вас уже есть права владельца.", inputs.code];
    } else {
      showError(get("access-error"), error, "Не удалось открыть журнал.");
    }
    if (mode === "create" && !["journal_invalid_setup", "journal_invalid_code", "journal_code_taken", "invalid_input", "rate_limited"].includes(error.code)) {
      get("recovery-preview").open = true;
    }
  } finally {
    button.textContent = originalLabel;
    fields.forEach((element) => { element.disabled = false; });
  }
  if (codeError) accessError(...codeError);
});

document.addEventListener("click", (event) => {
  const closeButton = event.target.closest("[data-close]");
  if (closeButton) {
    const dialog = get(closeButton.dataset.close);
    if (!dialog.querySelector(".primary:disabled")) dialog.close();
  }
  const removeButton = event.target.closest("[data-remove-file]");
  if (removeButton) removeFile(removeButton.dataset.removeFile);
});
$(".skip-link").addEventListener("click", (event) => {
  event.preventDefault();
  get("main").focus();
  get("main").scrollIntoView();
});
entryForm.elements.status.addEventListener("change", updateCompletedField);
entryForm.addEventListener("submit", saveEntry);
get("attachment-input").addEventListener("change", addFiles);
get("delete-entry").addEventListener("click", confirmDelete);
entryDialog.addEventListener("cancel", (event) => { if (state.busyEntry) event.preventDefault(); });
mediaDialog.addEventListener("close", () => { if (!mediaDialog.open) get("media-content").replaceChildren(); });
actionDialog.addEventListener("cancel", (event) => {
  if (actionDialog.querySelector(".primary:disabled")) event.preventDefault();
});
actionDialog.addEventListener("close", () => {
  if (!actionDialog.open) {
    activeCalendar = null;
    get("action-body").replaceChildren();
    get("action-footer").replaceChildren();
  }
});
window.addEventListener("hashchange", route);
window.addEventListener("online", () => { updateSync(); queueRefresh(); });
window.addEventListener("offline", () => { updateSync(); if (!state.loaded && state.group) paint(); });
document.addEventListener("visibilitychange", () => { if (!document.hidden) queueRefresh(); });
setInterval(() => {
  if (document.hidden || !state.group || !navigator.onLine) return;
  if (!state.live || state.loadError || performance.now() - state.syncedAt >= LIVE_REFRESH_INTERVAL) queueRefresh();
}, 12000);
data.onSignOut(() => { if (state.group) leaveGroup(); });

start();
