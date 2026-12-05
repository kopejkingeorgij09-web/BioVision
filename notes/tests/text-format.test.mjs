import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import test from 'node:test';
import { mergeNote } from '../js/merge.js';
import { markdown, noteReferences } from '../js/text.js';
import { paintFormatted } from '../js/text-format.js';

const { parseHTML } = createRequire(import.meta.url)('linkedom');

test('formatting supports nested styles and still finds internal notes', () => {
  const { window, document } = parseHTML('<html></html>');
  globalThis.window = window;
  globalThis.document = document;
  const id = 'fd6d1bc5-8def-4f4a-9c71-87119cbeecfa';
  const text = '<u>***Модель***</u> **[[' + id + '|Ссылка]]** ~~исправлено~~ ||ответ||';
  const preview = markdown(text);
  assert.equal(preview.querySelector('u strong em').textContent, 'Модель');
  assert.equal(preview.querySelector('s').textContent, 'исправлено');
  assert.equal(preview.querySelector('.polya-spoiler').textContent, 'ответ');
  assert.deepEqual([...noteReferences(text)], [id]);
});

test('saved rich text ignores unsafe markup and stale formatting', () => {
  const { document } = parseHTML('<html></html>');
  globalThis.document = document;
  const field = document.createElement('div');
  paintFormatted(field, { text: 'тест конец', rich:
    '<b onclick="run()">тест</b> <a href="javascript:run()">конец</a><script>run()</script>' });
  assert.equal(field.innerHTML, '<strong>тест</strong> конец');
  paintFormatted(field, { text: 'правка', rich: '<b>старая версия</b>' });
  assert.equal(field.innerHTML, 'правка');
});

test('simultaneous formatting and plain edits never display stale text', () => {
  const before = { mindNodes: [{ id: 'one', text: 'Текст', x: 0 }] };
  const formatted = { mindNodes: [{ id: 'one', text: 'Текст', rich: '<strong>Текст</strong>', x: 0 }] };
  const edited = { mindNodes: [{ id: 'one', text: 'Новый текст', x: 20 }] };
  const result = mergeNote(before, edited, formatted);
  assert.equal(result.conflict, true);
  assert.deepEqual(result.data, edited);
  const moved = { mindNodes: [{ id: 'one', text: 'Текст', x: 20 }] };
  const combined = mergeNote(before, moved, formatted);
  assert.equal(combined.conflict, false);
  assert.equal(combined.data.mindNodes[0].rich, '<strong>Текст</strong>');
  assert.equal(combined.data.mindNodes[0].x, 20);
});
