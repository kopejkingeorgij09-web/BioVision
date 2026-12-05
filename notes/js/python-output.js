import { element, markdown } from './text.js';

const joined = value => Array.isArray(value) ? value.join('') : typeof value === 'string' ? value : '';
const ansi = /\u001b\[[\d;?]*[ -\/]*[@-~]/g;
const plain = value => joined(value).replace(ansi, '');

// Jupyter's rich HTML may contain arbitrary scripts or embedded frames. Copy
// only static table and text nodes out of an inert template. No attributes,
// foreign elements, resource URLs, styles or event handlers are transferred.
function tableOutput(html) {
  if (!/<table[\s>]/i.test(html) || html.length > 2000000) return null;
  const template = document.createElement('template');
  template.innerHTML = html;
  const table = template.content.querySelector('table');
  if (!table) return null;
  const result = element('table');
  let count = 0;
  for (const row of table.rows) {
    if (count >= 10000) break;
    const line = element('tr');
    for (const cell of row.cells) {
      if (count++ >= 10000) break;
      line.append(element(cell.tagName === 'TH' ? 'th' : 'td', cell.textContent));
    }
    result.append(line);
  }
  return result;
}

function display(data, openNote) {
  if (!data || typeof data !== 'object') return null;
  for (const type of ['image/png', 'image/jpeg', 'image/webp', 'image/gif']) {
    const bytes = joined(data[type]);
    if (!bytes) continue;
    const img = element('img');
    img.alt = plain(data['text/plain']) || 'Изображение из Python';
    img.loading = 'lazy';
    img.src = 'data:' + type + ';base64,' + bytes;
    return img;
  }
  const svg = joined(data['image/svg+xml']);
  if (svg) {
    // SVG rendered as a standalone image has no DOM scripting context.
    const img = element('img');
    img.alt = plain(data['text/plain']) || 'График Python';
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
    return img;
  }
  const html = joined(data['text/html']);
  if (html) {
    const table = tableOutput(html);
    if (table) return table;
  }
  if (data['text/markdown']) return markdown(joined(data['text/markdown']), openNote);
  const math = joined(data['text/latex']);
  if (math && window.katex) {
    const block = element('div', math, 'formula');
    window.katex.render(math.replace(/^\$\$?|\$\$?$/g, ''), block, { throwOnError: false, trust: false });
    return block;
  }
  const text = plain(data['text/plain']);
  if (text || Object.hasOwn(data, 'text/plain')) return element('pre', text);
  if (Object.hasOwn(data, 'application/json')) return element('pre', JSON.stringify(data['application/json'], null, 2));
  if (html) return element('pre', html);
  return element('span', 'Сохранён вывод в формате ' + Object.keys(data).join(', '), 'muted');
}

export function outputNode(output, openNote) {
  if (!output || typeof output !== 'object') return null;
  if (output.output_type === 'error') {
    const text = Array.isArray(output.traceback) ? output.traceback.map(plain).join('\n') : '';
    return element('pre', text || [output.ename, output.evalue].filter(Boolean).join(': '), 'py-error-text');
  }
  if (output.output_type === 'stream') return element('pre', plain(output.text), output.name === 'stderr' ? 'py-stderr' : 'py-stdout');
  if (output.output_type === 'display_data' || output.output_type === 'execute_result') return display(output.data, openNote);
  return null;
}

export function renderOutputs(host, outputs, openNote) {
  const fragment = document.createDocumentFragment();
  for (const output of outputs || []) {
    const node = outputNode(output, openNote);
    if (node) fragment.append(node);
  }
  host.replaceChildren(fragment);
}
