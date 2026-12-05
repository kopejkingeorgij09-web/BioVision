import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import test from 'node:test';

const { parseHTML } = createRequire(import.meta.url)('linkedom');
const { document, window } = parseHTML('<html><body></body></html>');
globalThis.document = document;
globalThis.window = window;
globalThis.BroadcastChannel = class { addEventListener() {} };
globalThis.devicePixelRatio = 2;
const { markdown, noteReferences, textEditor } = await import('../js/text.js');
const { handwritingLines, searchText, recognizeInk } = await import('../js/note-search.js');
const { mountPdfPages } = await import('../js/pdf-pages.js');
const { pageText, rasterViewport } = await import('../js/pdf-runtime.js');

test('Markdown task toggles persist in source without rewriting adjacent lines', () => {
  const saved = [];
  const editor = textEditor('# Конспект\n- [ ] Прочитать\n- [x] Повторить', value => saved.push(value));
  editor.toggle();
  const checks = editor.root.querySelectorAll('input[type="checkbox"]');
  assert.equal(checks.length, 2);
  assert.equal(checks[1].checked, true);
  checks[0].checked = true;
  checks[0].onchange();
  assert.equal(saved[0], '# Конспект\n- [x] Прочитать\n- [x] Повторить');
  editor.toggle();
  assert.equal(editor.field.value, saved[0]);
});

test('Markdown keeps literal table separators, code blocks, safe text and internal links', () => {
  const tick = String.fromCharCode(96), fence = tick.repeat(3), saved = [];
  const result = markdown('| Текст | Код |\n| --- | --- |\n| до\\|после | ' + tick + 'a|b' + tick +
    ' |\n' + fence + '\n<script>alert(1)</script>\n' + fence + '\n[[ffffffff-ffff-ffff-ffff-ffffffffffff|Запись]]', id => saved.push(id));
  assert.deepEqual(Array.from(result.querySelectorAll('td'), cell => cell.textContent), ['до|после', 'a|b']);
  assert.equal(result.querySelector('script'), null);
  assert.equal(result.querySelector('pre').textContent, '<script>alert(1)</script>');
  result.querySelector('a').onclick({ preventDefault() {} });
  assert.deepEqual(saved, ['ffffffff-ffff-ffff-ffff-ffffffffffff']);
});

test('handwriting search keeps existing keys, immutable cache and terminal pen times', () => {
  const long = Array.from({ length: 520 }, (_, i) => [10 + i / 5, 20 + Math.sin(i / 20) * 6, .5, 1000 + i]);
  const strokes = [{ id: 'a', tool: 'pen', points: long }, { id: 'b', tool: 'pen', points: [[120, 14, .5, 1800], [140, 26, .5, 1900]] }];
  const page = { id: 'p', strokes };
  const lines = handwritingLines(page);
  assert.equal(lines[0].key, 'a:520/b:2');
  assert.equal(handwritingLines(page), lines);
  assert.equal(lines[0].strokes[0].at(-1)[2], 1519);
  assert.ok(lines[0].strokes[0].length <= 251);
  const changed = { ...page, strokes: [...strokes.slice(1)] };
  assert.equal(handwritingLines(changed)[0].key, 'b:2');
  assert.equal(searchText('ЁЖ\u00adИК  １'), 'ежик 1');
});

test('recognition cancellation discards delayed callbacks and a later request still completes', async () => {
  const calls = [], controller = new AbortController();
  window.NotesAndroid = { recognizeIndexed(id) { calls.push(id); } };
  const old = recognizeInk([], 'ru', 30, 20, controller.signal);
  controller.abort();
  await assert.rejects(old, { name: 'AbortError' });
  window.notesIndexedInkResult(calls[0], 'устарело', '');
  const latest = recognizeInk([], 'ru');
  window.notesIndexedInkResult(String(calls[1]), '  запись  ', '');
  assert.equal(await latest, 'запись');
});

test('PDF text rejoins same-word fragments, line hyphenation and real word gaps', () => {
  const token = (str, x, y, width, hasEOL = false) => ({ str, width, height: 10, hasEOL, transform: [1, 0, 0, 1, x, y] });
  const tokens = [token('Кон', 0, 10, 15), token('спект', 15, 10, 25), token('рас-', 55, 10, 20, true), token('чёта', 0, 22, 20)];
  assert.equal(pageText(tokens), 'Конспект расчёта');
});

test('raster caps apply to both axes of long and panoramic pages', () => {
  for (const [w, h] of [[100, 300000], [300000, 100], [1280, 1800]]) {
    const page = { getViewport: ({ scale }) => ({ width: w * scale, height: h * scale }) };
    const { width, height } = rasterViewport(page, 9000);
    assert.ok(width <= 8192.001 && height <= 8192.001 && width * height <= 8000000.01);
  }
});

test('PDFs share two render slots, release offscreen canvases, reuse exact layout on reopen', async () => {
  const observers = [], pending = [];
  let pagesRead = 0, active = 0, peak = 0;
  globalThis.IntersectionObserver = class {
    nodes = [];
    constructor(update) { this.update = update; observers.push(this); }
    observe(node) { this.nodes.push(node); }
    disconnect() {}
    display(indices) { this.update(this.nodes.map((target, i) => ({ target, isIntersecting: indices.includes(i) }))); }
  };
  const tick = () => new Promise(resolve => setTimeout(resolve, 0));
  const pdf = { numPages: 32, async getPage(number) {
    pagesRead++;
    return {
      getViewport({ scale }) { return { width: 600 * scale, height: (number === 2 ? 600 : 900) * scale }; },
      render() {
        active++; peak = Math.max(active, peak);
        let end;
        const promise = new Promise(resolve => { end = resolve; }).finally(() => { active--; });
        pending.push(end);
        return { promise, cancel: end };
      },
      cleanup() {},
    };
  } };
  const host = document.createElement('div');
  const controller = new AbortController();
  const options = { library: 'lib', host, signal: controller.signal, boardView: () => ({ zoom: 1 }) };
  const panels = [document.createElement('section'), document.createElement('section')];
  await Promise.all(panels.map((panel, i) => mountPdfPages(panel, pdf, { id: 'file-' + i }, options)));
  assert.equal(pagesRead, 64);
  assert.equal(panels[0].querySelectorAll('canvas').length, 0);
  observers.forEach(observer => observer.display([0, 1, 2, 3]));
  await tick();
  assert.equal(active, 2);
  for (let i = 0; i < 4; i++) { pending.splice(0).forEach(end => end()); await tick(); }
  assert.equal(peak, 2);
  assert.equal(panels[0].querySelectorAll('canvas').length, 4);
  const old = panels[0].querySelector('canvas');
  observers[0].display([1]);
  assert.equal(old.width, 0); assert.equal(old.height, 0);
  assert.equal(panels[0].querySelectorAll('canvas').length, 1);
  const reads = pagesRead;
  const reopened = document.createElement('section');
  await mountPdfPages(reopened, pdf, { id: 'file-0' }, options);
  assert.equal(reopened.children[1].style.aspectRatio, '600 / 600');
  assert.equal(pagesRead, reads);
  observers[2].display([4, 5, 6]); await tick();
  controller.abort(); await tick();
  assert.equal(active, 0);
  assert.equal(panels[0].querySelectorAll('canvas').length, 0);
  assert.equal(reopened.querySelectorAll('canvas').length, 0);
});

test('backlinks agree with rendered note links inside a table and skip code and math', () => {
  const id = '11111111-1111-4111-8111-111111111111', other = '22222222-2222-4222-8222-222222222222';
  const link = '[[' + id + '|Тема]]', literal = '[[' + other + '|Пример]]';
  const tick = String.fromCharCode(96), fence = tick.repeat(3);
  const body = ['| Название | Дата |', '| --- | --- |', '| ' + link + ' | 01.09 |',
    tick + literal + tick, '$' + literal + '$', fence, literal, fence, '$$', literal, '$$'].join('\n');
  const view = markdown(body);
  assert.deepEqual([...noteReferences(body)], [id]);
  assert.equal(view.querySelectorAll('td').length, 2);
  assert.equal(view.querySelectorAll('a').length, 1);
  assert.equal(view.querySelector('td a').getAttribute('href'), '#note=' + id);
});
