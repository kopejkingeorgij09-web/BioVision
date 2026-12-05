import { hasOwnPythonDraft } from './python-code.js';
import { button, element, noteReferences } from './text.js';

const empty = Object.freeze({ status: 'none', method: null, updatedAt: 0 });
const exercises = new Set(['code', 'choice', 'string', 'number', 'matching', 'fill-blanks', 'sorting', 'table']);
const timestamp = value => Number.isSafeInteger(value) && value > 0 ? value : 0;

export function progressOf(cell) {
  const mark = cell?.metadata?.polyaCourseProgress;
  if (mark?.status === 'draft') return { status: 'draft', method: null, updatedAt: timestamp(mark.updatedAt) };
  if (mark?.status === 'done' && ['manual', 'local'].includes(mark.method)) {
    return { status: 'done', method: mark.method, updatedAt: timestamp(mark.updatedAt) };
  }
  return empty;
}

export function withCourseProgress(cell, status, method = null, updatedAt = Date.now()) {
  const metadata = { ...cell.metadata };
  if (status === 'none') delete metadata.polyaCourseProgress;
  else if (status === 'draft' || (status === 'done' && ['manual', 'local'].includes(method))) {
    metadata.polyaCourseProgress = { status, method: status === 'done' ? method : null, updatedAt };
  } else throw new TypeError('Неизвестная учебная отметка.');
  return { ...cell, metadata };
}

function answered(value) {
  if (Array.isArray(value)) return value.some(answered);
  return typeof value === 'string' ? Boolean(value.trim()) : Number.isInteger(value);
}

export function taskProgress(cell, code) {
  const explicit = progressOf(cell);
  if (explicit.status !== 'none') return explicit;
  const spec = cell?.metadata?.polyaStepik;
  if (!spec) return empty;
  if (spec.type === 'code' && code && hasOwnPythonDraft(code.source, spec.template || '')) {
    const mark = code.metadata.polyaStepikPractice;
    if (mark?.source === code.source) {
      if (mark.status === 'passed') return { status: 'done', method: 'local', updatedAt: 0 };
      if (mark.status === 'self_reported') return { status: 'done', method: 'manual', updatedAt: 0 };
    }
    return { status: 'draft', method: null, updatedAt: 0 };
  }
  const personalCode = code && spec.type !== 'code' && code.metadata.polyaPracticeForStep === spec.stepId && hasOwnPythonDraft(code.source, '');
  return personalCode || answered(cell.metadata.polyaAnswer) ? { status: 'draft', method: null, updatedAt: 0 } : empty;
}

const meta = item => item?.data?.notebookMetadata || {};
const packaged = item => Boolean(item && !item.deleted && !item.data.trashedAt && item.data.polyaCourseRevision);
const isLesson = item => packaged(item) && Boolean(meta(item).polyaUnitId || meta(item).polyaUniversityWork);
const maps = new Set(['home', 'course', 'section', 'chemistry']);

function mapLinks(item, byId) {
  // The distributor's baseline contains this library's remapped note IDs even
  // if the student edits the visible table of contents.
  const first = item.data.cells?.[0];
  const source = first?.metadata.polyaCourseBaseline ?? first?.source ?? '';
  return [...noteReferences(source)].map(id => byId.get(id)).filter(packaged);
}

export function universityProgress(submit, cells) {
  const mark = progressOf(submit);
  if (mark.status !== 'none') return mark;
  const draft = cells.some(cell => {
    const m = cell.metadata;
    if (cell.cell_type !== 'code' || !(m.polyaUniversityPractice || m.tags?.some(t => ['exercise', 'student-work', 'ticket-result'].includes(t)))) return false;
    return typeof m.polyaCourseBaseline === 'string' && hasOwnPythonDraft(cell.source, m.polyaCourseBaseline);
  });
  return draft ? { status: 'draft', method: null, updatedAt: 0 } : empty;
}

function lessonEntries(item) {
  const data = item.data;
  if (meta(item).polyaUniversityWork) {
    const submit = data.cells.find(c => c.metadata.tags?.includes('submit'));
    if (!submit) return [];
    const mark = universityProgress(submit, data.cells);
    return [{ item, cell: submit, firstCell: data.cells[0], title: data.title, mark }];
  }
  const code = new Map();
  for (const cell of data.cells) {
    const key = cell.metadata.polyaExamples?.stepId ?? cell.metadata.polyaPracticeForStep;
    if (key != null && !code.has(key)) code.set(key, cell);
  }
  const seen = new Set(), entries = [];
  for (const cell of data.cells) {
    const spec = cell.metadata.polyaStepik;
    if (!spec || seen.has(spec.stepId)) continue;
    seen.add(spec.stepId);
    const title = data.title + ' · шаг ' + spec.position;
    entries.push({ item, cell, title, mark: exercises.has(spec.type) ? taskProgress(cell, code.get(spec.stepId)) : null });
  }
  return entries;
}

export function courseRoute(current, records) {
  const kind = meta(current).polyaMap;
  if (!packaged(current) || !maps.has(kind)) return null;
  const byId = new Map(records.map(row => [row.id, row]));
  // Traverse only the distributor's navigation links and folder boundaries.
  // This also keeps individually imported notebooks and second course copies independent.
  const near = current.data.parent;
  const parent = byId.get(near)?.data.parent;
  const routeFolder = kind === 'home' ? near : kind === 'section' ? byId.get(parent)?.data.parent : parent;
  if (!routeFolder) return null;
  const home = kind === 'home' ? current : records.find(row => packaged(row) && row.data.parent === routeFolder && meta(row).polyaMap === 'home');
  if (!home) return null;
  const stages = [];
  for (const map of mapLinks(home, byId)) {
    const type = meta(map).polyaMap;
    if (!['course', 'chemistry'].includes(type)) continue;
    const folder = byId.get(map.data.parent);
    if (folder?.data.parent !== routeFolder) continue;
    if (kind !== 'home' && type !== 'course' && current.id !== map.id) continue;
    if (kind !== 'home' && kind !== 'section' && current.id !== map.id) continue;
    const books = [];
    if (type === 'chemistry') {
      for (const unit of mapLinks(map, byId)) {
        if (unit.data.parent === folder.id && meta(unit).polyaUniversityWork) books.push(unit);
      }
    } else {
      for (const section of mapLinks(map, byId)) {
        if (meta(section).polyaMap !== 'section' || byId.get(section.data.parent)?.data.parent !== folder.id) continue;
        if (kind === 'section' && current.id !== section.id) continue;
        for (const unit of mapLinks(section, byId)) {
          if (unit.data.parent === section.data.parent && meta(unit).polyaUnitId) books.push(unit);
        }
      }
    }
    if (!books.length) continue;
    const entries = books.flatMap(lessonEntries);
    stages.push({ title: folder.data.title, books, entries });
  }
  return { home, stages, kind };
}

export function courseTotals(entries) {
  const result = { total: 0, done: 0, draft: 0, local: 0, manual: 0 };
  for (const { mark } of entries) {
    if (!mark) continue;
    result.total++;
    if (mark.status === 'done') { result.done++; result[mark.method]++; }
    else if (mark.status === 'draft') result.draft++;
  }
  return result;
}

const key = scope => 'polya-course-reading:' + scope;
function readPlaces(scope) {
  try {
    const data = JSON.parse(localStorage.getItem(key(scope)));
    return data && typeof data === 'object' && !Array.isArray(data) ? data : {};
  }
  catch { return {}; }
}

export function savedCourseCell(scope, item) {
  if (!isLesson(item)) return null;
  const cell = readPlaces(scope)[item.id]?.cell;
  return cell && item.data.cells.some(c => c.id === cell) ? cell : null;
}

export function rememberCourseReading(scope, item, host, selection) {
  if (!isLesson(item)) return;
  const bounds = host.getBoundingClientRect();
  if (!bounds.height || !bounds.width) return;
  const top = Math.max(bounds.top, host.querySelector('.py-toolbar')?.getBoundingClientRect().bottom || 0);
  const visible = node => { const r = node.getBoundingClientRect(); return r.bottom > top + 5 && r.top < bounds.bottom; };
  const cards = [...host.querySelectorAll('[data-cell-id]')];
  const selected = cards.find(node => node.dataset.cellId === selection?.cell);
  const byId = new Map(item.data.cells.map(c => [c.id, c]));
  const content = cards.filter(node => byId.has(node.dataset.cellId) && !byId.get(node.dataset.cellId).metadata.polyaNavigation);
  // A footer link may have focus while the student is leaving the last step.
  let node = selected && content.includes(selected) && visible(selected) ? selected : content.find(visible);
  if (!node && selected && visible(selected) && byId.get(selected.dataset.cellId)?.metadata.polyaNavigation) node = content.at(-1);
  const cell = byId.get(node?.dataset.cellId);
  if (!cell) return;
  const places = readPlaces(scope);
  places[item.id] = { cell: cell.id, at: Date.now() };
  try { localStorage.setItem(key(scope), JSON.stringify(places)); } catch { /* The saved course marks still work. */ }
}

export function continueAt(entries, places) {
  if (!entries.length) return null;
  const locations = new Map();
  let last = null, latest = -1;
  function candidate(index, at, readCell) {
    if (at > latest) { last = { index, readCell }; latest = at; }
  }
  entries.forEach((entry, index) => {
    if (!locations.has(entry.item)) locations.set(entry.item, new Map());
    locations.get(entry.item).set(entry.cell.id, index);
    if (entry.mark?.status === 'done' || entry.mark?.status === 'draft') candidate(index, entry.mark.updatedAt, null);
  });
  for (const [item, indices] of locations) {
    const resume = item.data.resume;
    for (const place of [places[item.id], resume?.target?.cell && { cell: resume.target.cell, at: resume.at }]) {
      if (!place || !timestamp(place.at)) continue;
      const pos = item.data.cells.findIndex(cell => cell.id === place.cell);
      if (pos < 0) continue;
      let index = indices.get(place.cell);
      if (index === undefined) {
        const previous = item.data.cells.slice(0, pos + 1).reverse().find(c => indices.has(c.id));
        index = previous ? indices.get(previous.id) : indices.values().next().value;
      }
      candidate(index, place.at, place.cell);
    }
  }
  if (!last) return entries[0].firstCell ? { ...entries[0], cell: entries[0].firstCell } : entries[0];
  const entry = entries[last.index];
  if (entry.mark?.status === 'done') {
    // When the whole stage is finished, keep the final location available for review.
    const next = entries.slice(last.index + 1).concat(entries.slice(0, last.index)).find(e => e.mark && e.mark.status !== 'done');
    if (next) return next.firstCell ? { ...next, cell: next.firstCell } : next;
  }
  return last.readCell ? { ...entry, cell: { id: last.readCell } } : entry;
}

function totalsRow(title, entries) {
  const totals = courseTotals(entries);
  const row = element('div', undefined, 'course-progress-row');
  const label = element('strong', title);
  const meter = element('progress');
  meter.max = Math.max(1, totals.total); meter.value = totals.done;
  meter.setAttribute('aria-label', title);
  row.append(label, meter, element('span', 'Выполнено ' + totals.done + ' из ' + totals.total + ' · в работе ' + totals.draft));
  return row;
}

export function courseProgressPanel(current, records, scope, follow) {
  const route = courseRoute(current, records);
  if (!route?.stages.length) return null;
  const all = route.stages.flatMap(stage => stage.entries);
  if (!all.length) return null;
  const panel = element('section', undefined, 'course-progress');
  panel.setAttribute('aria-label', 'Мой прогресс');
  panel.append(element('h2', 'Мой прогресс'));
  panel.append(totalsRow(route.kind === 'home' ? 'Весь маршрут' : route.kind === 'section' ? 'Этот раздел' : 'Этот этап', all));
  if (route.kind === 'home') for (const stage of route.stages) panel.append(totalsRow(stage.title, stage.entries));
  const totals = courseTotals(all);
  if (totals.done) panel.append(element('small', 'По локальной проверке — ' + totals.local + ' · отмечено вручную — ' + totals.manual));
  const destination = continueAt(all, readPlaces(scope));
  if (destination) {
    const next = element('div', undefined, 'course-progress-next');
    next.append(button('Продолжить', () => follow(destination.item.id, destination.cell.id), 'primary'), element('span', destination.title));
    panel.append(next);
  }
  return panel;
}
