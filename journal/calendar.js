const locale = "ru-RU";
const monthHeading = new Intl.DateTimeFormat(locale, { month: "long", year: "numeric", timeZone: "UTC" });
const monthName = new Intl.DateTimeFormat(locale, { month: "long", timeZone: "UTC" });
const dateLabel = new Intl.DateTimeFormat(locale, { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const weekdays = [
  ["Пн", "Понедельник"], ["Вт", "Вторник"], ["Ср", "Среда"], ["Чт", "Четверг"],
  ["Пт", "Пятница"], ["Сб", "Суббота"], ["Вс", "Воскресенье"],
];
const dayOffsets = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
let calendarId = 0;

// UTC date arithmetic keeps calendar dates independent of daylight-saving changes.
function calendarDate(year, month, day = 1) {
  const date = new Date(0);
  date.setUTCFullYear(year, month, day);
  return date;
}

function dayKey(date) {
  return [String(date.getUTCFullYear()).padStart(4, "0"), String(date.getUTCMonth() + 1).padStart(2, "0"),
    String(date.getUTCDate()).padStart(2, "0")].join("-");
}

function parseDay(day) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const [year, month, date] = day.split("-").map(Number);
  const value = calendarDate(year, month - 1, date);
  return year > 0 && dayKey(value) === day ? value : null;
}

function changeMonth(date, offset) {
  const month = calendarDate(date.getUTCFullYear(), date.getUTCMonth() + offset);
  const year = month.getUTCFullYear();
  const index = month.getUTCMonth();
  const lastDay = calendarDate(year, index + 1, 0).getUTCDate();
  return calendarDate(year, index, Math.min(date.getUTCDate(), lastDay));
}

function mondayIndex(date) {
  return (date.getUTCDay() + 6) % 7;
}

function capitalize(label) {
  return label[0].toLocaleUpperCase(locale) + label.slice(1);
}

export function mountCalendar(container, { selectedDay, today, completedDays = [], onSelect }) {
  const now = new Date();
  const todayDate = parseDay(today) ?? calendarDate(now.getFullYear(), now.getMonth(), now.getDate());
  const todayKey = dayKey(todayDate);
  let activeDate = parseDay(selectedDay) ?? todayDate;
  const selection = dayKey(activeDate);
  let completed = new Set(completedDays);
  const id = `journal-calendar-${++calendarId}`;

  const root = document.createElement("section");
  root.className = "journal-calendar";
  root.setAttribute("aria-label", "Календарь журнала");
  root.innerHTML = `<div class="journal-calendar-toolbar">
    <button class="button secondary icon-button" type="button" data-month-step="-1" aria-label="Предыдущий месяц">
      <svg class="icon" aria-hidden="true"><use href="#i-left"/></svg>
    </button>
    <button class="button ghost journal-calendar-month" type="button" aria-expanded="false" aria-controls="${id}-jump">
      <span id="${id}-heading" aria-live="polite" aria-atomic="true"></span>
      <svg class="icon" aria-hidden="true" viewBox="0 0 24 24"><path d="m7 10 5 5 5-5"/></svg>
    </button>
    <button class="button secondary icon-button" type="button" data-month-step="1" aria-label="Следующий месяц">
      <svg class="icon" aria-hidden="true"><use href="#i-right"/></svg>
    </button>
  </div>
  <form class="journal-calendar-jump" id="${id}-jump" hidden>
    <label class="field"><span id="${id}-month-label">Месяц</span><select name="month" aria-labelledby="${id}-month-label"></select></label>
    <label class="field"><span>Год</span><input name="year" type="number" min="1" max="9999" inputmode="numeric" required></label>
    <button class="button secondary" type="submit">Перейти</button>
  </form>
  <table class="journal-calendar-grid" role="grid" aria-labelledby="${id}-heading">
    <thead><tr>${weekdays.map(([short, full]) => `<th scope="col" aria-label="${full}">${short}</th>`).join("")}</tr></thead>
    <tbody></tbody>
  </table>
  <p class="journal-calendar-legend"><span aria-hidden="true"></span> Есть выполненные записи</p>`;
  container.replaceChildren(root);

  const previous = root.querySelector('[data-month-step="-1"]');
  const next = root.querySelector('[data-month-step="1"]');
  const monthButton = root.querySelector(".journal-calendar-month");
  const label = root.querySelector(`#${id}-heading`);
  const jump = root.querySelector("form");
  const { month, year } = jump.elements;
  const grid = root.querySelector("table");
  const rows = root.querySelector("tbody");
  for (let index = 0; index < 12; index += 1) {
    const option = document.createElement("option");
    option.value = String(index);
    option.textContent = capitalize(monthName.format(calendarDate(2000, index)));
    month.append(option);
  }

  function setCompletion(button) {
    const isComplete = completed.has(button.dataset.day);
    button.toggleAttribute("data-completed", isComplete);
    button.setAttribute("aria-label", button.dataset.dateLabel + (isComplete ? ", есть выполненные записи" : ""));
  }

  function setJumpOpen(open) {
    jump.hidden = !open;
    monthButton.setAttribute("aria-expanded", String(open));
    if (open) {
      month.value = String(activeDate.getUTCMonth());
      year.value = String(activeDate.getUTCFullYear());
      month.focus();
    }
  }

  function renderMonth() {
    const visibleYear = activeDate.getUTCFullYear();
    const visibleMonth = activeDate.getUTCMonth();
    const offset = mondayIndex(calendarDate(visibleYear, visibleMonth));
    const days = calendarDate(visibleYear, visibleMonth + 1, 0).getUTCDate();
    const caption = capitalize(monthHeading.format(activeDate));
    if (label.textContent !== caption) label.textContent = caption;
    monthButton.setAttribute("aria-label", `Выбрать месяц и год. ${caption}`);
    previous.disabled = visibleYear === 1 && visibleMonth === 0;
    next.disabled = visibleYear === 9999 && visibleMonth === 11;

    rows.replaceChildren();
    for (let week = 0; week < 6; week += 1) {
      const row = rows.insertRow();
      for (let column = 0; column < 7; column += 1) {
        const cell = row.insertCell();
        const day = week * 7 + column - offset + 1;
        if (day < 1 || day > days) {
          cell.setAttribute("aria-disabled", "true");
          continue;
        }
        const date = calendarDate(visibleYear, visibleMonth, day);
        const key = dayKey(date);
        const button = document.createElement("button");
        button.type = "button";
        button.className = "journal-calendar-day";
        button.dataset.day = key;
        button.dataset.dateLabel = dateLabel.format(date);
        button.textContent = String(day);
        button.tabIndex = day === activeDate.getUTCDate() ? 0 : -1;
        if (key === todayKey) button.setAttribute("aria-current", "date");
        cell.setAttribute("aria-selected", String(key === selection));
        setCompletion(button);
        cell.append(button);
      }
    }
  }

  function focusDay() {
    rows.querySelector('[tabindex="0"]')?.focus();
  }

  function setDate(date, focus) {
    if (date.getUTCFullYear() < 1 || date.getUTCFullYear() > 9999) return;
    const changesMonth = date.getUTCFullYear() !== activeDate.getUTCFullYear() || date.getUTCMonth() !== activeDate.getUTCMonth();
    activeDate = date;
    if (changesMonth) {
      setJumpOpen(false);
      renderMonth();
    } else {
      const old = rows.querySelector('[tabindex="0"]');
      if (old) old.tabIndex = -1;
      rows.querySelector(`[data-day="${dayKey(date)}"]`).tabIndex = 0;
    }
    if (focus) focusDay();
  }

  previous.addEventListener("click", () => setDate(changeMonth(activeDate, -1), false));
  next.addEventListener("click", () => setDate(changeMonth(activeDate, 1), false));
  monthButton.addEventListener("click", () => setJumpOpen(jump.hidden));
  jump.addEventListener("submit", (event) => {
    event.preventDefault();
    const offset = (Number(year.value) - activeDate.getUTCFullYear()) * 12 + Number(month.value) - activeDate.getUTCMonth();
    setJumpOpen(false);
    setDate(changeMonth(activeDate, offset), true);
  });
  root.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !jump.hidden) {
      event.preventDefault();
      setJumpOpen(false);
      monthButton.focus();
    }
  });
  grid.addEventListener("click", (event) => {
    const day = event.target.closest("[data-day]")?.dataset.day;
    if (day) onSelect(day);
  });
  grid.addEventListener("keydown", (event) => {
    if (!event.target.matches("[data-day]") || event.altKey || event.ctrlKey || event.metaKey) return;
    const date = parseDay(event.target.dataset.day);
    if (event.key === "PageUp" || event.key === "PageDown") {
      event.preventDefault();
      setDate(changeMonth(date, (event.key === "PageUp" ? -1 : 1) * (event.shiftKey ? 12 : 1)), true);
      return;
    }
    const offset = event.key === "Home" ? -mondayIndex(date)
      : event.key === "End" ? 6 - mondayIndex(date)
      : dayOffsets[event.key];
    if (offset === undefined) return;
    event.preventDefault();
    setDate(calendarDate(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + offset), true);
  });

  renderMonth();
  focusDay();
  return {
    focus: focusDay,
    updateCompletedDays(days) {
      completed = new Set(days);
      rows.querySelectorAll("[data-day]").forEach(setCompletion);
    },
  };
}
