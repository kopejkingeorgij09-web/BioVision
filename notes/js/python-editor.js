import { markdownShortcuts } from './text-format.js';
import { button, element, markdown } from './text.js';
import { createPythonKernel } from './python-kernel.js';
import { exportPythonSource, newPythonCell } from './python-notebook.js';
import { codeField, hasOwnPythonDraft } from './python-code.js';
import { progressOf, taskProgress, universityProgress, withCourseProgress } from './course-progress.js';
import { courseTurtle, turtlePanel } from './python-turtle.js';
import { renderOutputs } from './python-output.js';
import { exampleCommand, renderStepik, requiresSolutionPractice, stepikImages } from './python-stepik.js';

const types = { code: 'Код', markdown: 'Markdown', raw: 'Текст без разметки' };
const statusLabels = { idle: 'Готов к запуску', starting: 'Загрузка среды…', ready: 'Готов', busy: 'Вычисление…', stopped: 'Остановлен' };
const paths = {
  add: 'M12 5v14 M5 12h14', code: 'm8 7-5 5 5 5 m8-10 5 5-5 5 m-3-14-2 18',
  text: 'M3 6h13 M9.5 6v13 M14 11h8 M18 11v8', run: 'm7 4 13 8-13 8z',
  stop: 'M6 6h12v12H6z', restart: 'M4 4v6h6 M4.5 10a8 8 0 1 1 .5 5',
  folder: 'M3 7V5h7l3 3h8v11H3z', variable: 'm6 4-3 16 M21 4l-3 16 M2 10h8 M14 14h8',
  more: 'M5 12h.1 M12 12h.1 M19 12h.1', down: 'm6 9 6 6 6-6',
  file: 'M5 3h9l5 5v13H5z M14 3v5h5', close: 'm6 6 12 12 M18 6 6 18',
  kernel: 'M6 6h12v12H6z M9 2v4 M15 2v4 M9 18v4 M15 18v4 M2 9h4 M2 15h4 M18 9h4 M18 15h4',
  download: 'M12 3v12 m-5-5 5 5 5-5 M4 16v4h16v-4', save: 'M4 3h13l3 3v15H4z M8 3v7h8V3 M8 21v-7h8v7',
  remove: 'M3 6h18 M9 6V3h6v3 M6 6l1 15h10l1-15', edit: 'm4 16-1 5 5-1L20 8l-4-4z',
  upload: 'M12 16V3 m-5 5 5-5 5 5 M4 16v4h16v-4',
};
function icon(name) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg'), path = document.createElementNS(ns, 'path');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.classList.add('py-icon');
  path.setAttribute('d', paths[name]);
  if (name === 'more') path.setAttribute('stroke-width', '4');
  svg.append(path);
  return svg;
}

function tool(label, glyph, action, compact = false) {
  const result = button('', action, 'py-tool' + (compact ? ' py-compact' : ''));
  result.title = label;
  result.setAttribute('aria-label', label);
  result.append(icon(glyph));
  if (!compact) result.append(element('span', label));
  return result;
}

function dropdown(label, glyph, compact = true) {
  const root = element('details', undefined, 'py-dropdown');
  const heading = element('summary', undefined, 'py-tool' + (compact ? ' py-compact' : ''));
  heading.setAttribute('aria-label', label);
  heading.title = label;
  heading.append(icon(glyph));
  if (!compact) heading.append(element('span', label), icon('down'));
  const menu = element('div', undefined, 'py-menu');
  root.append(heading, menu);
  function add(label, fn) {
    const control = button(label, () => { root.open = false; fn(); });
    menu.append(control);
    return control;
  }
  return { root, heading, menu, add };
}

function sizeLabel(bytes) {
  if (!Number.isFinite(bytes)) return '';
  if (bytes < 1024) return bytes + ' Б';
  if (bytes < 1024 ** 2) return Math.ceil(bytes / 1024) + ' КБ';
  return (bytes / 1024 ** 2).toLocaleString('ru', { maximumFractionDigits: 1 }) + ' МБ';
}

export function mountPythonEditor({ root, getData, update, signal, openNote, importNotebook, exportNotebook, downloadFile, askLink,
  getFiles = () => [], readSavedFile, readStepikVideo, saveWorkspaceFile, removeWorkspaceFile, connectJupyter }) {
  const notebook = element('section', undefined, 'py-notebook');
  notebook.setAttribute('aria-label', 'Python-блокнот');
  const toolbar = element('div', undefined, 'py-toolbar');
  toolbar.setAttribute('role', 'toolbar');
  toolbar.setAttribute('aria-label', 'Команды Python-блокнота');
  const body = element('div', undefined, 'py-workspace');
  const stack = element('div', undefined, 'py-cell-stack');
  const list = element('div', undefined, 'py-cells');
  const panel = element('aside', undefined, 'py-panel');
  panel.hidden = true;
  const notice = element('div', undefined, 'py-notice');
  notice.setAttribute('role', 'status');
  notice.hidden = true;
  const status = element('span', undefined, 'py-kernel-status');
  const cards = new Map(), inputs = new Map(), editing = new Set(), collapsed = new Set(), hydrated = new Map();
  let selected = null, kernel, mode = 'local', phase = 'idle', activeRun, runSerial = 0, lastEdit, disposed = false;
  let drawer, loadedFiles = [], variables = [], panelSerial = 0, fileOperation = false, connecting = false;
  const images = stepikImages(getFiles, readSavedFile, readStepikVideo);
  let packageManifest, packageQuery = '';
  function tell(text) {
    notice.textContent = text;
    notice.hidden = !text;
  }
  function handle(error) {
    if (!disposed && error?.name !== 'AbortError') tell(error?.message || String(error));
  }
  function operate(fn) { return (...args) => { Promise.resolve().then(() => fn(...args)).catch(handle); }; }
  const cells = () => getData()?.cells ?? [];
  const getCell = id => cells().find(cell => cell.id === id);

  function persist(next, history = true) {
    if (disposed) return;
    Promise.resolve(update({ cells: next }, history)).catch(handle);
    refresh();
  }
  function changeCell(id, fn, history = true) {
    if (getCell(id)) persist(cells().map(cell => cell.id === id ? fn(cell) : cell), history);
  }
  const universityDirty = new Set();
  const universityNumber = () => /^М(0[1-9]|1[01])$/.exec(getData()?.notebookMetadata?.polyaUniversityWork)?.[1];
  const hasTag = (cell, tag) => cell?.cell_type === 'code' && Array.isArray(cell.metadata.tags) && cell.metadata.tags.includes(tag);
  const universitySubmit = () => universityNumber() && cells().find(cell => hasTag(cell, 'submit'));
  const gradedWork = cell => ['exercise', 'student-work', 'ticket-result'].some(tag => hasTag(cell, tag));
  const stepId = cell => cell?.metadata.polyaExamples?.stepId ?? cell?.metadata.polyaPracticeForStep;
  function stepOwner(cell) {
    const id = stepId(cell);
    return id == null ? null : cells().find(row => row.cell_type === 'markdown' && row.metadata.polyaStepik?.stepId === id);
  }
  function linkedCode(step) {
    return cells().find(cell => cell.cell_type === 'code' && stepId(cell) === step);
  }
  // Save the answer and its status in one undoable edit, including when they live on different cells.
  function saveWithProgress(cell, owner, status, method = null, history = true) {
    if (!owner) { changeCell(cell.id, () => cell, history); return; }
    const carrier = owner.id === cell.id ? cell : owner;
    const old = progressOf(carrier);
    const marked = old.status === status && old.method === method ? carrier : withCourseProgress(carrier, status, method);
    persist(cells().map(row => row.id === carrier.id ? marked : row.id === cell.id ? cell : row), history);
  }
  function saveCourseEdit(cell, history) {
    const spec = cell.metadata.polyaStepik;
    const owner = spec ? cell : stepOwner(cell);
    if (owner) {
      const code = spec ? linkedCode(spec.stepId) : cell;
      const fallback = taskProgress(withCourseProgress(owner, 'none'), code);
      saveWithProgress(cell, owner, fallback.status === 'none' ? 'none' : 'draft', null, history);
      return;
    }
    const submit = universitySubmit();
    if (submit && (gradedWork(cell) || cell.id === submit.id || cell.metadata.polyaUniversityPractice > 0)) {
      if (gradedWork(cell)) universityDirty.add(cell.id);
      saveWithProgress(cell, submit, 'draft', null, history);
    } else changeCell(cell.id, () => cell, history);
  }
  function conditionExamples(check) {
    if (!check?.outputCondition) return [];
    const published = check.publishedTests?.pairs;
    if (published?.length) return published;
    return check.outputCondition.randomStep ? check.samples || [] : [];
  }
  function automaticPractice(check) {
    if (conditionExamples(check).length) return true;
    return Boolean(check && !check.requiresStepikRuntime && check.publishedTests?.status !== 'non_literal'
      && (check.samples?.length || check.publishedTests?.local_check === true && check.publishedTests.pairs?.length));
  }
  function practiceStep(code) {
    const step = code.metadata.polyaExamples?.stepId;
    if (step == null) return null;
    return cells().find(item => item.cell_type === 'markdown' && item.metadata.polyaStepik?.stepId === step
      && requiresSolutionPractice(item.metadata.polyaStepik))?.metadata.polyaStepik;
  }
  function practiceStatus(code, spec) {
    if (!code || !spec || !hasOwnPythonDraft(code.source, spec.template || '')) return '';
    const mark = code.metadata.polyaStepikPractice;
    if (mark?.source === code.source && (mark.status === 'passed' || mark.status === 'self_reported')) return mark.status;
    return 'draft';
  }
  function withPractice(code, status) {
    const metadata = { ...code.metadata };
    if (status) metadata.polyaStepikPractice = { status, source: code.source };
    else delete metadata.polyaStepikPractice;
    return { ...code, metadata };
  }
  function practiceView(spec, code) {
    if (!requiresSolutionPractice(spec) || !code) return null;
    const status = practiceStatus(code, spec);
    const canConfirm = status === 'draft' && !automaticPractice(code.metadata.polyaExamples);
    return { status, canConfirm, confirm() {
      const current = getCell(code.id);
      if (!current || practiceStatus(current, practiceStep(current)) !== 'draft' || automaticPractice(current.metadata.polyaExamples)) return;
      saveWithProgress(withPractice(current, 'self_reported'), stepOwner(current), 'done', 'manual');
    } };
  }
  function selectCell(id) {
    if (selected === id) return;
    if (cards.has(selected)) cards.get(selected).node.classList.remove('py-selected');
    selected = id;
    cards.get(id)?.node.classList.add('py-selected');
  }
  function focusCell(id, cursor) {
    const cell = getCell(id);
    if (!cell) return;
    selectCell(id);
    if (cell.cell_type === 'markdown') editing.add(id);
    refresh();
    const card = cards.get(id), field = card?.field;
    field?.focus({ preventScroll: true });
    if (Number.isFinite(cursor)) field?.setSelectionRange(cursor, cursor);
    card?.node.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  function insert(type = 'code', after = selected) {
    const next = [...cells()], cell = newPythonCell(type);
    const index = next.findIndex(entry => entry.id === after);
    next.splice(index < 0 ? next.length : index + 1, 0, cell);
    selected = cell.id;
    if (type === 'markdown') editing.add(cell.id);
    persist(next);
    focusCell(cell.id, 0);
    return cell.id;
  }
  function move(id, offset) {
    const next = [...cells()], a = next.findIndex(cell => cell.id === id), b = a + offset;
    if (a < 0 || b < 0 || b >= next.length) return;
    [next[a], next[b]] = [next[b], next[a]];
    persist(next);
    cards.get(id).node.scrollIntoView({ block: 'nearest' });
  }
  function duplicate(id) {
    const next = [...cells()], i = next.findIndex(cell => cell.id === id);
    if (i < 0) return;
    const copy = { ...structuredClone(next[i]), id: newPythonCell().id };
    next.splice(i + 1, 0, copy);
    persist(next); focusCell(copy.id);
  }
  function remove(id) {
    const a = cells().findIndex(cell => cell.id === id);
    const next = cells().filter(cell => cell.id !== id);
    selected = next[Math.min(a, next.length - 1)]?.id ?? null;
    inputs.delete(id); editing.delete(id); collapsed.delete(id);
    persist(next);
    if (selected) cards.get(selected)?.node.focus();
  }
  function convert(id, type) {
    const cell = getCell(id);
    if (!cell || cell.cell_type === type) return;
    if (type === 'markdown') editing.add(id);
    changeCell(id, old => {
      const converted = { ...old, cell_type: type };
      if (type === 'code') { converted.outputs = []; converted.execution_count = null; delete converted.attachments; }
      else { delete converted.outputs; delete converted.execution_count; }
      return converted;
    });
    focusCell(id);
  }
  function setPhase(next) {
    phase = next;
    if (next === 'stopped') { loadedFiles = []; variables = []; hydrated.clear(); }
    controls();
  }
  function localKernel() { return createPythonKernel({ onStatus: state => { if (!disposed && mode === 'local') setPhase(state); } }); }
  function getKernel() { return kernel ??= localKernel(); }

  function controls() {
    const running = Boolean(activeRun);
    status.textContent = (mode === 'remote' ? 'Jupyter' : 'Python') + ' · ' + (statusLabels[phase] || phase);
    status.dataset.state = phase;
    startAll.disabled = running || connecting || fileOperation || !cells().some(cell => cell.cell_type === 'code');
    stop.disabled = !running;
    stop.hidden = !running;
    filesButton.setAttribute('aria-pressed', String(drawer === 'files'));
    varsButton.setAttribute('aria-pressed', String(drawer === 'variables'));
    for (const [id, card] of cards) {
      const runningHere = activeRun?.id === id;
      card.node.classList.toggle('py-executing', runningHere);
      card.run.disabled = (running && !runningHere || connecting || fileOperation) && card.kind === 'code';
      card.examples.disabled = card.authorTests.disabled = running || connecting || fileOperation;
      const title = card.kind === 'markdown' ? (editing.has(id) ? 'Показать разметку' : 'Редактировать Markdown')
        : card.kind === 'raw' ? 'Редактировать текст' : runningHere ? 'Прервать выполнение' : 'Выполнить ячейку';
      if (card.run.getAttribute('aria-label') !== title) {
        card.run.setAttribute('aria-label', title); card.run.title = title;
        card.run.replaceChildren(icon(card.kind !== 'code' ? 'edit' : runningHere ? 'stop' : 'run'));
      }
    }
  }

  function resetRuntime(clearKernel = false) {
    runSerial++;
    activeRun?.finishInput?.(null);
    activeRun = null; hydrated.clear(); variables = []; loadedFiles = [];
    if (clearKernel) { kernel?.dispose(); kernel = undefined; }
    phase = 'stopped'; panelSerial++; controls(); drawPanel();
  }
  function interrupt() {
    if (!activeRun) return;
    const { id, live, count } = activeRun;
    runSerial++; activeRun.finishInput?.(null); activeRun = null;
    Promise.resolve(kernel?.interrupt()).catch(handle);
    if (mode === 'local') { hydrated.clear(); variables = []; loadedFiles = []; phase = 'stopped'; }
    if (id && getCell(id)) changeCell(id, cell => ({ ...cell, execution_count: count, outputs: [...live,
      { output_type: 'error', ename: 'KeyboardInterrupt', evalue: 'Выполнение прервано', traceback: [] }] }));
    tell(mode === 'local' ? 'Выполнение прервано. При следующем запуске откроется новая среда Python.' : 'Выполнение прервано.');
    refresh(); drawPanel();
  }
  async function restart() {
    if (!kernel) return;
    const previous = kernel;
    resetRuntime();
    await previous.restart();
    if (!disposed && kernel === previous) tell('Среда перезапущена. Запусти нужные ячейки заново.');
  }
  async function selectServer() {
    if (!connectJupyter || connecting || activeRun || fileOperation) return;
    connecting = true; controls();
    let candidate;
    try {
      candidate = await connectJupyter({ signal, onStatus: state => { if (kernel === candidate && !disposed) setPhase(state); } });
      if (!candidate) return;
      if (disposed) { candidate.dispose(); return; }
      resetRuntime(true); kernel = candidate; mode = 'remote'; phase = 'ready';
      tell('Подключён Jupyter. При запуске файлы блокнота будут доступны на выбранном сервере.');
    } finally { connecting = false; if (!disposed) controls(); }
  }
  function selectLocal() {
    if (mode === 'local' || connecting || activeRun || fileOperation) return;
    resetRuntime(true); mode = 'local'; phase = 'idle'; tell(''); controls();
  }
  async function hydrate(target, token) {
    for (const file of getFiles()) {
      if (hydrated.get(file.name) === file.id) continue;
      if (disposed || kernel !== target || runSerial !== token) throw new DOMException('Отменено', 'AbortError');
      const bytes = await readSavedFile(file.id);
      if (disposed || kernel !== target || runSerial !== token) throw new DOMException('Отменено', 'AbortError');
      await target.writeFile(file.name, bytes);
      hydrated.set(file.name, file.id);
    }
  }
  function paintLive(run) {
    if (run.paint) return;
    run.paint = requestAnimationFrame(() => {
      run.paint = 0;
      if (activeRun !== run) return;
      const card = cards.get(run.id);
      if (card) showOutput(card, run.live);
    });
  }
  function streamOutput(run, output) {
    if (activeRun !== run || !output) return;
    const last = run.live.at(-1);
    if (last?.output_type === 'stream' && output.output_type === 'stream' && last.name === output.name) {
      last.text += output.text;
    } else run.live.push(structuredClone(output));
    paintLive(run);
  }
  function askInCell(run, prompt, { password = false, signal: inputSignal } = {}) {
    const card = cards.get(run.id);
    if (disposed || activeRun !== run || !card || inputSignal?.aborted) return Promise.resolve(null);
    run.finishInput?.(null);
    const form = element('form', undefined, 'py-live-input');
    const label = element('label');
    const text = prompt || (password ? 'Пароль для Python' : 'Ввод для Python');
    const field = element('input');
    field.type = password ? 'password' : 'text';
    field.autocomplete = 'off';
    field.spellcheck = false; field.autocapitalize = 'off';
    label.append(element('span', text), field);
    const submit = element('button', 'Отправить', 'primary'); submit.type = 'submit';
    form.append(label, submit);
    const response = new Promise(resolve => {
      function onAbort() { finish(null); }
      function finish(value) {
        if (run.finishInput !== finish) return;
        delete run.finishInput;
        inputSignal?.removeEventListener('abort', onAbort);
        field.value = ''; form.remove(); resolve(value);
      }
      run.finishInput = finish;
      inputSignal?.addEventListener('abort', onAbort, { once: true });
      form.append(button('Отмена', () => finish(null)));
      form.onsubmit = event => { event.preventDefault(); finish(field.value); };
    });
    card.node.append(form);
    if (notebook.isConnected) {
      selectCell(run.id); field.focus({ preventScroll: true });
      form.scrollIntoView({ block: 'nearest' });
    }
    return response;
  }
  async function execute(ids, advance = 'stay', testSet = '') {
    if (activeRun || connecting || fileOperation || disposed) return;
    tell('');
    const token = ++runSerial;
    const run = { id: null, live: [], count: null, paint: 0 };
    activeRun = run; controls();
    try {
      let target;
      for (const id of ids) {
        if (runSerial !== token || disposed) return;
        const cell = getCell(id);
        if (!cell) continue;
        if (cell.cell_type !== 'code') { editing.delete(id); refresh(); continue; }
        run.id = id; run.live = []; run.count = null; collapsed.delete(id);
        const card = cards.get(id);
        if (card) showOutput(card, []);
        controls();
        if (!target) {
          target = getKernel();
          await hydrate(target, token);
          if (runSerial !== token || disposed) return;
        }
        let source = cell.source;
        const university = universitySubmit();
        const isSubmission = university?.id === id;
        if (isSubmission && [...universityDirty].some(rowId => gradedWork(getCell(rowId)))) {
          tell('Сначала выполни изменённые рабочие ячейки, затем повтори сдачу практикума.');
          return;
        }
        if (testSet) {
          const check = cell.metadata.polyaExamples;
          const published = check?.publishedTests;
          const condition = testSet === 'published' && check?.outputCondition;
          if (!check || !condition && (check.requiresStepikRuntime || published?.status === 'non_literal')) return;
          if (testSet === 'published' && !condition && published?.local_check !== true) return;
          const pairs = condition ? conditionExamples(check) : testSet === 'published' ? published.pairs : check.samples;
          if (!Array.isArray(pairs) || !pairs.length) return;
          const owner = stepOwner(cell), latest = getCell(id);
          if (latest?.source === cell.source && owner && taskProgress(owner, latest).status === 'done') {
            const next = practiceStatus(latest, practiceStep(latest)) === 'passed' ? withPractice(latest, 'draft') : latest;
            saveWithProgress(next, owner, 'draft', null, false);
          }
          let setup = testSet === 'samples' ? check.publicSetup : undefined;
          if (condition) setup = condition.randomStep ? { random_step: condition.randomStep } : { output_condition: condition.rule };
          source = exampleCommand(source, pairs, setup);
        }
        const result = await target.run(source, {
          stdin: inputs.has(id) ? inputs.get(id).value.split(/\r?\n/) : [],
          onInput: (prompt, options) => askInCell(run, prompt, options),
          onOutput: output => streamOutput(run, output),
          onOutputsChanged: outputs => {
            if (activeRun !== run) return;
            run.live = structuredClone(outputs); paintLive(run);
          },
        });
        if (runSerial !== token || disposed) return;
        if (run.paint) { cancelAnimationFrame(run.paint); run.paint = 0; }
        run.id = null;
        const latest = getCell(id);
        if (!latest || latest.cell_type !== 'code') continue;
        const outputs = result.outputs ?? run.live;
        let next = { ...latest, outputs, execution_count: result.executionCount ?? null };
        let owner, completion;
        if (latest.source === cell.source) {
          owner = stepOwner(latest);
          if (testSet && owner && hasOwnPythonDraft(latest.source, owner.metadata.polyaStepik.template || '')) {
            const last = outputs.at(-1), plain = last?.data?.['text/plain'];
            const passed = result.ok && last?.output_type === 'execute_result' && (Array.isArray(plain) ? plain.join('') : plain) === 'True';
            completion = passed ? 'done' : 'draft';
            if (passed && practiceStatus(latest, practiceStep(latest)) === 'draft') next = withPractice(next, 'passed');
          } else if (isSubmission) {
            owner = latest;
            // Trust the standard submit entrypoint of this workbook and its original validator's result.
            const expected = 'from praktikum import submit\nsubmit("lesson_03_' + universityNumber() + '.json", globals())';
            const accepted = result.ok && latest.source.trim() === expected && ![...universityDirty].some(rowId => gradedWork(getCell(rowId)))
              && outputs.some(out => out.output_type === 'stream' && out.name === 'stdout'
                && /^(?:Вычислительная часть принята\.|Сдача по отметке ментора\.)$/m.test(Array.isArray(out.text) ? out.text.join('') : out.text));
            completion = accepted ? 'done' : 'draft';
          } else if (university && gradedWork(latest)) {
            if (result.ok) universityDirty.delete(id);
            else { universityDirty.add(id); owner = university; completion = 'draft'; }
          }
        }
        if (completion) saveWithProgress(next, owner, completion, completion === 'done' ? 'local' : null);
        else changeCell(id, () => next);
        if (!result.ok) {
          if (mode === 'local' && result.outputs?.some(output => output.output_type === 'error' && output.ename === 'EOFError')) {
            inputs.set(id, { open: true, value: inputs.get(id)?.value ?? '' });
            refresh();
            if (notebook.isConnected) cards.get(id)?.stdin.focus();
            tell('Добавь ответы для input() по одному на строку и выполни ячейку ещё раз.');
          } else if (ids.length > 1) {
            tell('Выполнение остановлено на ячейке ' + (cells().findIndex(cell => cell.id === id) + 1) + '.');
          }
          return;
        }
      }
      if (ids.length === 1 && advance !== 'stay') {
        const id = ids[0], index = cells().findIndex(cell => cell.id === id);
        if (index >= 0) {
          const next = cells()[index + 1];
          if (advance === 'insert' || !next) insert('code', id); else focusCell(next.id);
        }
      }
    } catch (error) {
      if (activeRun === run && error?.name !== 'AbortError') {
        if (run.id && getCell(run.id)) changeCell(run.id, cell => ({ ...cell, outputs: [...run.live, {
          output_type: 'error', ename: error.name || 'Python', evalue: error.message || String(error), traceback: [],
        }], execution_count: null }));
        handle(error);
      }
    } finally {
      run.finishInput?.(null);
      if (run.paint) cancelAnimationFrame(run.paint);
      if (activeRun === run) { activeRun = null; if (!disposed) { refresh(); if (drawer) void loadPanel().catch(handle); } }
    }
  }

  function showOutput(card, outputs) {
    const folded = collapsed.has(card.id);
    card.result.hidden = !outputs?.length;
    card.output.hidden = folded;
    card.fold.textContent = folded ? 'Показать вывод' : 'Вывод';
    card.fold.setAttribute('aria-expanded', String(!folded));
    if (outputs?.length && !folded) renderOutputs(card.output, outputs, openNote);
    else card.output.replaceChildren();
  }
  function names() {
    const words = new Set(variables.map(variable => variable.name));
    for (const cell of cells()) {
      if (cell.cell_type === 'code') {
        for (const match of cell.source.matchAll(/[\p{L}_][\p{L}\p{N}_]*/gu)) words.add(match[0]);
      }
    }
    return words;
  }
  function makeCard(cell) {
    const { id, cell_type: kind } = cell;
    const node = element('section', undefined, 'py-cell');
    node.tabIndex = -1; node.dataset.cellId = id; node.dataset.type = kind;
    node.addEventListener('focusin', () => selectCell(id));
    node.onpointerdown = () => selectCell(id);
    const top = element('header', undefined, 'py-cell-header');
    const run = tool('Действие с ячейкой', 'run', () => {
      selectCell(id);
      if (kind === 'markdown') {
        if (editing.has(id)) { editing.delete(id); refresh(); }
        else focusCell(id);
      } else if (kind === 'raw') focusCell(id);
      else if (activeRun?.id === id) interrupt();
      else void execute([id]);
    }, true);
    run.classList.add('py-run-cell');
    const count = element('span', undefined, 'py-exec-count');
    const scratch = !cell.metadata.polyaExamples && cell.metadata.polyaPracticeForStep != null || cell.metadata.polyaUniversityPractice > 0;
    const type = element('span', scratch && kind === 'code' ? 'Самостоятельная практика · Код' : types[kind], 'py-cell-type');
    const menu = dropdown('Действия с ячейкой', 'more');
    const typeField = element('select');
    typeField.setAttribute('aria-label', 'Тип ячейки');
    for (const [value, name] of Object.entries(types)) typeField.append(new Option(name, value));
    typeField.value = kind;
    typeField.onchange = () => { menu.root.open = false; convert(id, typeField.value); };
    menu.menu.append(typeField);
    const up = menu.add('Переместить выше', () => move(id, -1));
    const down = menu.add('Переместить ниже', () => move(id, 1));
    menu.add('Дублировать', () => duplicate(id));
    const playground = courseTurtle(cell);
    if (kind === 'code') {
      if (downloadFile && playground) {
        menu.add('Сохранить эту ячейку как .py', operate(() => {
          const current = getCell(id);
          if (current?.cell_type !== 'code') return;
          return downloadFile(new Blob([current.source], { type: 'text/x-python;charset=utf-8' }),
            'stepik-1983115-turtle-' + playground.index + '.py');
        }));
      }
      menu.add('Ввод для input()', () => {
        const input = inputs.get(id) ?? { value: '', open: false };
        input.open = !input.open; inputs.set(id, input); refresh();
        if (input.open) cards.get(id).stdin.focus();
      });
      menu.add('Очистить вывод', () => changeCell(id, old => ({ ...old, outputs: [], execution_count: null })));
    }
    const del = menu.add('Удалить ячейку', () => remove(id));
    del.classList.add('py-danger');
    const examples = button('Проверить примеры', () => void execute([id], 'stay', 'samples'), 'py-stepik-check');
    const authorTests = button('Проверить открытые тесты авторов', () => void execute([id], 'stay', 'published'));
    examples.hidden = authorTests.hidden = true;
    const runtimeNote = element('p', undefined, 'muted py-stepik-runtime');
    runtimeNote.hidden = true;
    top.append(run, count, type, menu.root);
    const inputBox = element('div', undefined, 'py-cell-body');
    const onChange = source => {
      const now = Date.now(), history = lastEdit?.id !== id || now - lastEdit.time > 900;
      lastEdit = { id, time: now };
      const old = getCell(id);
      if (old && source !== old.source) {
        const next = { ...old, source };
        const spec = old.cell_type === 'code' && practiceStep(old);
        saveCourseEdit(spec ? withPractice(next, hasOwnPythonDraft(source, spec.template || '') ? 'draft' : '') : next, history);
      }
    };
    let field, syntax;
    if (kind === 'code') {
      syntax = codeField({ onChange, run: advance => execute([id], advance), names, label: 'Код Python' });
      field = syntax.field; inputBox.append(syntax.root);
    } else {
      field = element('textarea', undefined, 'py-prose-input');
      field.setAttribute('aria-label', kind === 'markdown' ? 'Текст Markdown' : 'Исходный текст ячейки');
      field.spellcheck = kind === 'markdown'; field.oninput = () => onChange(field.value);
      field.onkeydown = event => {
        if (event.key !== 'Enter' || event.isComposing || !(event.ctrlKey || event.metaKey || event.altKey || event.shiftKey)) return;
        event.preventDefault(); event.stopPropagation();
        void execute([id], event.altKey ? 'insert' : event.shiftKey ? 'next' : 'stay');
      };
      inputBox.append(field);
    }
    if (kind === 'markdown') markdownShortcuts(field, askLink);
    const preview = element('div', undefined, 'py-markdown-preview');
    if (kind === 'markdown') {
      preview.title = 'Двойной щелчок для редактирования';
      preview.ondblclick = event => {
        if (!event.target.closest('.py-stepik')) focusCell(id);
      };
      inputBox.append(preview);
    }
    const stdinBox = element('label', undefined, 'py-stdin');
    const stdin = element('textarea');
    stdin.rows = 2; stdin.spellcheck = false;
    stdin.setAttribute('aria-label', 'Ввод для input()');
    stdin.placeholder = 'По одному ответу на строку';
    stdin.oninput = () => inputs.set(id, { open: true, value: stdin.value });
    stdinBox.append(element('span', 'Ввод для input()'), stdin);
    stdinBox.hidden = true;
    const result = element('div', undefined, 'py-result');
    const fold = button('Вывод', () => {
      if (collapsed.has(id)) collapsed.delete(id); else collapsed.add(id);
      showOutput(cards.get(id), activeRun?.id === id ? activeRun.live : getCell(id)?.outputs);
    }, 'py-fold');
    const output = element('div', undefined, 'py-output');
    result.hidden = true; result.append(fold, output);
    const checkActions = element('div', undefined, 'py-stepik-actions');
    checkActions.append(examples, authorTests);
    checkActions.hidden = true;
    node.append(top, inputBox, checkActions, runtimeNote, stdinBox, result);
    const progress = element('div', undefined, 'py-stepik-actions');
    const progressLabel = element('span', undefined, 'muted');
    const toggleProgress = button('', () => {
      const owner = getCell(id);
      if (!owner) return;
      const spec = owner.metadata.polyaStepik;
      const code = spec && linkedCode(spec.stepId);
      const current = spec ? taskProgress(owner, code) : universityProgress(owner, cells());
      if (current.status === 'done' && current.method === 'manual') {
        const cleared = withCourseProgress(owner, 'none');
        const fallback = (spec ? taskProgress(cleared, code) : universityProgress(cleared, cells())).status;
        saveWithProgress(owner, owner, fallback === 'none' ? 'none' : 'draft');
      } else saveWithProgress(owner, owner, 'done', 'manual');
    });
    progress.dataset.courseProgress = ''; progress.hidden = true;
    progress.append(progressLabel, toggleProgress); node.append(progress);
    const turtle = playground && !window.NotesAndroid ? turtlePanel(() => getCell(id)) : null;
    if (turtle) node.append(turtle.root);
    return { id, kind, node, progress, progressLabel, toggleProgress, turtle, run, count, field, syntax, preview, examples, authorTests, checkActions, runtimeNote, result, fold, output, stdinBox, stdin, menu, up, down, typeField, del };
  }
  function refresh() {
    if (disposed) return;
    const rows = cells();
    const submitId = universitySubmit()?.id;
    const stepCode = new Map();
    for (const row of rows) {
      const step = stepId(row);
      if (row.cell_type === 'code' && step != null && !stepCode.has(step)) stepCode.set(step, row);
    }
    if (!rows.some(cell => cell.id === selected)) selected = rows[0]?.id ?? null;
    const valid = new Set(rows.map(cell => cell.id));
    if (activeRun?.finishInput && getCell(activeRun.id)?.cell_type !== 'code') activeRun.finishInput(null);
    for (const [id, card] of cards) if (!valid.has(id)) {
      card.turtle?.stop(); card.node.remove(); cards.delete(id); inputs.delete(id); editing.delete(id); collapsed.delete(id);
    }
    rows.forEach((cell, i) => {
      let card = cards.get(cell.id);
      if (!card || card.kind !== cell.cell_type) {
        card?.turtle?.stop(); card?.node.remove();
        card = makeCard(cell); cards.set(cell.id, card);
      }
      const at = list.children[i];
      if (card.node !== at) {
        const focused = card.node.contains(document.activeElement) ? document.activeElement : null;
        if (card.node.isConnected) card.turtle?.stop();
        list.insertBefore(card.node, at ?? null);
        focused?.focus({ preventScroll: true });
      }
      card.node.classList.toggle('py-selected', cell.id === selected);
      card.node.setAttribute('aria-label', 'Ячейка ' + (i + 1) + ' · ' + types[cell.cell_type]);
      card.up.disabled = i === 0; card.down.disabled = i === rows.length - 1;
      card.del.disabled = card.typeField.disabled = activeRun?.id === cell.id;
      card.count.textContent = cell.cell_type === 'code' ? '[' + (activeRun?.id === cell.id ? '∗' : cell.execution_count ?? ' ') + ']' : '';
      if (card.syntax) card.syntax.set(cell.source);
      else {
        if (card.field.value !== cell.source) {
          const selection = [card.field.selectionStart, card.field.selectionEnd];
          card.field.value = cell.source; card.field.setSelectionRange(...selection);
        }
        card.field.rows = Math.max(2, Math.min(28, cell.source.split('\n').length + 1));
        const preview = cell.cell_type === 'markdown' && !editing.has(cell.id);
        card.field.hidden = preview; card.preview.hidden = !preview;
        if (preview) {
          const spec = cell.metadata.polyaStepik;
          const sourceKey = card.lastStepik === spec ? card.stepikKey : typeof spec?.html === 'string' ? JSON.stringify(spec) : null;
          card.lastStepik = spec;
          const answerKey = JSON.stringify(cell.metadata.polyaAnswer);
          const code = stepCode.get(spec?.stepId);
          const practice = practiceView(spec, code);
          const practiceKey = practice ? code.id + '/' + practice.status + '/' + practice.canConfirm : '';
          if (card.lastSource !== cell.source || card.stepikKey !== sourceKey || card.answerKey !== answerKey || card.practiceKey !== practiceKey) {
            const save = answer => {
              card.answerKey = JSON.stringify(answer);
              const old = getCell(cell.id);
              if (old) saveCourseEdit({ ...old, metadata: { ...old.metadata, polyaAnswer: answer } });
            };
            const contents = sourceKey ? renderStepik(spec, cell.metadata.polyaAnswer, save, images, practice, cell.metadata.polyaEarlierDrafts)
              : cell.source ? markdown(cell.source, openNote) : button('Написать текст', () => focusCell(cell.id));
            card.preview.replaceChildren(contents);
            card.lastSource = cell.source; card.stepikKey = sourceKey; card.answerKey = answerKey; card.practiceKey = practiceKey;
          }
        }
      }
      const spec = cell.metadata.polyaStepik;
      const type = spec?.type || spec?.widget?.type;
      const task = cell.cell_type === 'markdown' && spec && type && !['text', 'video'].includes(type);
      const university = cell.id === submitId;
      card.progress.hidden = !task && !university;
      if (task || university) {
        const code = stepCode.get(spec?.stepId);
        const mark = task ? taskProgress(cell, code) : universityProgress(cell, rows);
        const labels = { none: 'Не начато', draft: 'Черновик', local: 'Пройдена локальная проверка', manual: 'Выполнено по моей отметке' };
        card.progressLabel.textContent = (university ? 'Практикум в Полях · ' : 'В Полях · ') + labels[mark.status === 'done' ? mark.method : mark.status];
        const allowed = university || type !== 'code' || !automaticPractice(code?.metadata.polyaExamples);
        card.toggleProgress.hidden = !allowed || mark.status === 'done' && mark.method === 'local';
        card.toggleProgress.textContent = mark.status === 'done' ? 'Снять мою отметку' : 'Отметить выполненным';
      }
      if (cell.cell_type === 'code') {
        const check = cell.metadata.polyaExamples;
        const published = check?.publishedTests;
        const nonLiteral = published?.status === 'non_literal';
        const automatic = check && !check.requiresStepikRuntime && !nonLiteral;
        card.examples.hidden = !automatic || !Array.isArray(check.samples) || !check.samples.length;
        const condition = check?.outputCondition;
        card.authorTests.textContent = condition ? 'Проверить по условию' : 'Проверить открытые тесты авторов';
        card.authorTests.hidden = condition ? !conditionExamples(check).length : !(automatic && published?.local_check === true && published.pairs?.length);
        card.checkActions.hidden = card.examples.hidden && card.authorTests.hidden;
        const reason = condition?.description || check?.runtimeReason || (nonLiteral ? published.reason || 'Условие допускает разные правильные ответы.' : '')
          || (check?.requiresStepikRuntime ? 'Для этих примеров нужна серверная обвязка задания. Проверить программу можно по ссылке на исходный шаг Stepik.' : '');
        card.runtimeNote.hidden = !reason;
        if (card.runtimeNote.textContent !== reason) card.runtimeNote.textContent = reason;
        const data = inputs.get(cell.id);
        card.stdinBox.hidden = !data?.open;
        if (card.stdin.value !== (data?.value || '')) card.stdin.value = data?.value || '';
        if (activeRun?.id !== cell.id && card.lastOutputs !== cell.outputs) {
          card.lastOutputs = cell.outputs; showOutput(card, cell.outputs);
        }
      }
    });
    if (drawer === 'files' && !fileOperation) drawPanel();
    controls();
  }

  async function loadPanel() {
    drawPanel();
    if (drawer === 'packages') {
      if (!packageManifest) {
        const response = await fetch(new URL('../python/packages.json', import.meta.url), { signal });
        if (!response.ok) throw new Error('Не удалось открыть список пакетов');
        packageManifest = await response.json();
        if (!disposed && drawer === 'packages') drawPanel();
      }
      return;
    }
    if (!drawer || !kernel || activeRun || phase === 'stopped' || fileOperation) return;
    const token = ++panelSerial, desired = drawer;
    const value = desired === 'files' ? await kernel.listFiles() : await kernel.variables();
    if (disposed || token !== panelSerial || drawer !== desired) return;
    if (desired === 'files') loadedFiles = value; else variables = value;
    drawPanel();
  }
  async function fileAction(fn) {
    if (fileOperation || activeRun || disposed) return;
    fileOperation = true; controls(); drawPanel();
    try { await fn(); }
    finally {
      fileOperation = false;
      if (!disposed) { controls(); await loadPanel(); }
    }
  }
  function safeName(name) { return name.trim().replace(/[/\\:*?"<>|\u0000-\u001f]/g, '_') || 'Файл'; }
  const uploadPicker = element('input');
  uploadPicker.type = 'file'; uploadPicker.multiple = true; uploadPicker.hidden = true;
  uploadPicker.onchange = operate(async () => {
    const chosen = [...uploadPicker.files];
    uploadPicker.value = '';
    await fileAction(async () => {
      for (const file of chosen) {
        if (disposed) return;
        const bytes = new Uint8Array(await file.arrayBuffer());
        if (disposed) return;
        await saveWorkspaceFile(file.name, bytes);
        if (disposed) return;
        if (kernel && phase !== 'stopped') {
          await kernel.writeFile(file.name, bytes);
          const saved = getFiles().find(saved => saved.name === file.name);
          if (saved) hydrated.set(file.name, saved.id);
        }
      }
    });
  });
  function drawPanel() {
    if (disposed) return;
    panel.hidden = !drawer;
    body.classList.toggle('py-panel-open', Boolean(drawer));
    if (!drawer) return;
    const title = { files: 'Файлы', variables: 'Переменные', packages: 'Библиотеки' }[drawer];
    panel.setAttribute('aria-label', title);
    const top = element('div', undefined, 'py-panel-top');
    top.append(element('h2', title), tool('Закрыть панель', 'close', () => togglePanel(null), true));
    const content = element('div', undefined, 'py-panel-body');
    if (drawer === 'files') {
      const upload = tool('Загрузить файл', 'upload', () => uploadPicker.click());
      upload.disabled = Boolean(activeRun || fileOperation || !saveWorkspaceFile);
      content.append(upload);
      const saved = new Map(getFiles().map(file => [file.name, file])), live = new Map(loadedFiles.map(file => [file.name, file]));
      const names = [...new Set([...saved.keys(), ...live.keys()])].sort((a, b) => a.localeCompare(b, 'ru', { numeric: true }));
      if (!names.length) content.append(element('p', 'Загрузи данные, чтобы открыть их по имени в Python.', 'muted'));
      for (const name of names) {
        const record = saved.get(name), session = live.get(name);
        const row = element('div', undefined, 'py-file');
        const info = element('div', undefined, 'py-file-info');
        const title = element('strong', name);
        title.title = name;
        info.append(title, element('small', [sizeLabel(session?.size ?? record?.size), record ? 'в блокноте' : 'в среде'].filter(Boolean).join(' · ')));
        row.append(info);
        const data = () => session && kernel ? kernel.readFile(name) : readSavedFile(record.id);
        if (session && saveWorkspaceFile) row.append(tool('Сохранить в блокнот · ' + name, 'save', operate(() => fileAction(async () => {
          const bytes = await data(); if (disposed) return;
          await saveWorkspaceFile(name, bytes);
          const entry = getFiles().find(file => file.name === name);
          if (entry) hydrated.set(name, entry.id);
        })), true));
        row.append(tool('Скачать · ' + name, 'download', operate(() => fileAction(async () => {
          const bytes = await data();
          if (!disposed) await downloadFile(new Blob([bytes]), safeName(name));
        })), true), tool('Удалить файл · ' + name, 'remove', operate(() => fileAction(async () => {
          if (!window.confirm('Удалить файл «' + name + '» из блокнота и среды?')) return;
          if (session && kernel) await kernel.removeFile(name);
          if (record && !disposed) await removeWorkspaceFile(record.id);
          hydrated.delete(name);
        })), true));
        for (const control of row.querySelectorAll('button')) control.disabled = Boolean(activeRun || fileOperation);
        content.append(row);
      }
    } else if (drawer === 'packages') {
      if (!packageManifest) content.append(element('p', 'Читаю список пакетов…', 'muted'));
      else {
        const entries = Object.entries(packageManifest.packages);
        content.append(element('p', 'Локальный Python ' + packageManifest.python + ' · пакетов в сборке: ' + entries.length));
        const example = element('pre', 'import numpy as np\nimport pandas as pd\nimport matplotlib.pyplot as plt\n\n%pip install seaborn', 'py-package-example');
        const search = element('input'); search.type = 'search'; search.placeholder = 'Найти библиотеку';
        search.value = packageQuery; search.setAttribute('aria-label', 'Найти библиотеку');
        const matches = element('div', undefined, 'py-packages');
        function showMatches() {
          const query = search.value.trim().toLowerCase();
          const filtered = entries.filter(([name]) => name.includes(query));
          matches.replaceChildren(...filtered.map(([name, data]) => {
            const row = element('div');
            const version = data.file.split('-')[1]?.replace(/\.zip$/, '') ?? '';
            row.append(element('code', name), element('small', version));
            return row;
          }));
          if (!filtered.length) matches.append(element('p', 'Совпадений нет'));
        }
        search.oninput = () => { packageQuery = search.value; showMatches(); };
        showMatches(); content.append(example, search, matches);
      }
    } else {
      if (!variables.length) content.append(element('p', 'После выполнения ячейки здесь появятся переменные Python.', 'muted'));
      for (const item of variables) {
        const row = element('div', undefined, 'py-variable');
        row.append(element('code', item.name), element('small', item.type), element('pre', String(item.value)));
        content.append(row);
      }
    }
    panel.replaceChildren(top, content);
  }
  function togglePanel(next) {
    panelSerial++;
    drawer = drawer === next ? null : next;
    controls(); void loadPanel().catch(handle);
  }

  const addCode = tool('Код', 'add', () => insert('code'));
  const addText = tool('Текст', 'add', () => insert('markdown'));
  addCode.title = 'Добавить ячейку Python'; addText.title = 'Добавить ячейку Markdown';
  const startAll = tool('Запустить всё', 'run', () => execute(cells().map(cell => cell.id)));
  startAll.classList.add('py-run-all');
  const stop = tool('Остановить', 'stop', interrupt);
  const filesButton = tool('Файлы', 'folder', () => togglePanel('files'));
  const varsButton = tool('Переменные', 'variable', () => togglePanel('variables'));
  const options = dropdown('Меню блокнота', 'more');
  const runFrom = options.add('Запустить с этой ячейки', () => execute(cells().slice(Math.max(0, cells().findIndex(cell => cell.id === selected))).map(cell => cell.id)));
  const runTo = options.add('Запустить до этой ячейки', () => execute(cells().slice(0, cells().findIndex(cell => cell.id === selected) + 1).map(cell => cell.id)));
  options.add('Очистить весь вывод', () => {
    if (!activeRun) persist(cells().map(cell => cell.cell_type === 'code' ? { ...cell, outputs: [], execution_count: null } : cell));
  });
  options.menu.append(element('hr'));
  if (importNotebook) options.add('Открыть .ipynb…', operate(importNotebook));
  if (exportNotebook) options.add('Скачать .ipynb', operate(exportNotebook));
  if (downloadFile) options.add('Скачать код .py', operate(() => downloadFile(new Blob([exportPythonSource(getData())],
    { type: 'text/x-python;charset=utf-8' }), safeName(getData().title) + '.py')));
  const runtime = dropdown('Среда выполнения', 'kernel');
  const local = runtime.add('На устройстве', selectLocal);
  const remote = connectJupyter ? runtime.add('Сервер Jupyter…', operate(selectServer)) : null;
  runtime.add('Библиотеки', () => togglePanel('packages'));
  runtime.menu.append(element('hr'));
  const reset = runtime.add('Перезапустить среду', operate(restart));
  runtime.heading.append(status, icon('down'));
  runtime.heading.classList.remove('py-compact');
  runtime.root.classList.add('py-runtime');
  runtime.root.ontoggle = () => {
    if (!runtime.root.open) return;
    local.disabled = mode === 'local' || Boolean(activeRun || connecting || fileOperation);
    if (remote) remote.disabled = Boolean(activeRun || connecting || fileOperation);
    reset.disabled = !kernel || connecting || fileOperation;
  };
  options.root.ontoggle = () => { runFrom.disabled = runTo.disabled = Boolean(activeRun || !cells().length); };
  const divider = () => element('i', undefined, 'py-toolbar-divider');
  toolbar.append(addCode, addText, divider(), startAll, stop, divider(), filesButton, varsButton, options.root, runtime.root);
  const footer = element('div', undefined, 'py-insert-end');
  footer.append(tool('Добавить код', 'code', () => insert('code', cells().at(-1)?.id)),
    tool('Добавить текст', 'text', () => insert('markdown', cells().at(-1)?.id)));
  stack.append(list, footer);
  body.append(stack, panel);
  notebook.append(toolbar, notice, body, uploadPicker);
  root.append(notebook);
  notebook.addEventListener('toggle', event => {
    if (!event.target.matches('details[open]')) return;
    const menu = event.target.querySelector('.py-menu');
    if (!menu) return;
    menu.style.transform = '';
    const box = menu.getBoundingClientRect(), host = notebook.getBoundingClientRect();
    const delta = Math.min(0, host.right - box.right - 4) + Math.max(0, host.left - box.left + 4);
    if (delta) menu.style.transform = 'translateX(' + delta + 'px)';
  }, { capture: true, signal });
  document.addEventListener('pointerdown', event => {
    for (const detail of notebook.querySelectorAll('details.py-dropdown[open]')) if (!detail.contains(event.target)) detail.open = false;
  }, { signal });
  notebook.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      const menu = event.target.closest('details[open]');
      if (menu) { menu.open = false; menu.querySelector('summary').focus(); event.stopPropagation(); }
    }
  }, { signal });
  function dispose() {
    if (disposed) return;
    disposed = true; runSerial++; panelSerial++;
    for (const card of cards.values()) card.turtle?.stop();
    activeRun?.finishInput?.(null);
    if (activeRun?.paint) cancelAnimationFrame(activeRun.paint);
    activeRun = null;
    kernel?.dispose(); images.close();
    cards.clear(); inputs.clear(); notebook.remove();
  }
  signal.addEventListener('abort', dispose, { once: true });
  refresh();
  return { refresh, focusCell, selection: () => selected ? { cell: selected, cursor: cards.get(selected)?.field.selectionStart ?? 0 } : null, dispose };
}
