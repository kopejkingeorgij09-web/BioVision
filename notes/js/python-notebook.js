// Store Jupyter cells under a text-note subtype understood by older cloud servers.
// Notebook metadata and MIME bundles travel as data. Only the editor renders them.
const types = new Set(['code', 'markdown', 'raw']);
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const isCellId = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(value);
const isStringList = value => Array.isArray(value) && value.every(entry => typeof entry === 'string');
const isMultiline = value => typeof value === 'string' || isStringList(value);
const isCount = value => value === null || Number.isSafeInteger(value) && value >= 0;
const joined = value => Array.isArray(value) ? value.join('') : value;

export const isPythonNotebook = data => data?.kind === 'text' && data.format === 'python';

export function newPythonCell(type = 'code', source = '') {
  if (!types.has(type) || typeof source !== 'string') throw new Error('Неверный тип или текст ячейки');
  const cell = { id: crypto.randomUUID(), cell_type: type, source, metadata: {} };
  if (type === 'code') Object.assign(cell, { outputs: [], execution_count: null });
  return cell;
}

export function newPythonNotebook() {
  return {
    kind: 'text', format: 'python', body: '', cells: [newPythonCell()], nbformatMinor: 5,
    notebookMetadata: {
      kernelspec: { display_name: 'Python 3', language: 'python', name: 'python3' },
      language_info: { name: 'python' },
    },
  };
}

function validBundle(bundle) {
  return isObject(bundle) && Object.entries(bundle).every(([type, value]) =>
    /^application\/(.*\+)?json$/.test(type) || isMultiline(value));
}

function validOutput(output) {
  if (!isObject(output)) return false;
  switch (output.output_type) {
    case 'stream': return typeof output.name === 'string' && isMultiline(output.text);
    case 'error': return typeof output.ename === 'string' && typeof output.evalue === 'string' && isStringList(output.traceback);
    case 'execute_result':
      if (!isCount(output.execution_count)) return false;
      // Both rich output types use the same MIME bundle and metadata.
    case 'display_data': return validBundle(output.data) && isObject(output.metadata);
    default: return false;
  }
}

function validCell(cell) {
  if (!isObject(cell) || !types.has(cell.cell_type) || !isObject(cell.metadata) || !isMultiline(cell.source)) return false;
  if (cell.cell_type === 'code') {
    return Array.isArray(cell.outputs) && cell.outputs.every(validOutput) && isCount(cell.execution_count);
  }
  return cell.attachments === undefined ||
    isObject(cell.attachments) && Object.values(cell.attachments).every(validBundle);
}

export function validPythonNotebook(data) {
  if (!isPythonNotebook(data) || !isObject(data.notebookMetadata) || !Number.isSafeInteger(data.nbformatMinor) ||
      data.nbformatMinor < 5 || !Array.isArray(data.cells)) return false;
  const ids = new Set();
  return data.cells.every(cell => {
    if (!validCell(cell) || !isCellId(cell.id) || ids.has(cell.id) || typeof cell.source !== 'string') return false;
    ids.add(cell.id);
    return true;
  });
}

export function importIpynb(input) {
  let notebook = input;
  if (typeof input === 'string') {
    try { notebook = JSON.parse(input.replace(/^\uFEFF/, '')); }
    catch { throw new Error('Не удалось прочитать JSON файла .ipynb'); }
  }
  if (!isObject(notebook) || notebook.nbformat !== 4) throw new Error('Нужен блокнот Jupyter в формате .ipynb версии 4');
  if (!isObject(notebook.metadata) || !Number.isSafeInteger(notebook.nbformat_minor) ||
      notebook.nbformat_minor < 0 || !Array.isArray(notebook.cells)) throw new Error('Повреждена структура блокнота Jupyter');
  const ids = new Set();
  const cells = notebook.cells.map((inputCell, index) => {
    if (!validCell(inputCell)) throw new Error('Не удалось прочитать ячейку ' + (index + 1) + ' из файла .ipynb');
    const cell = structuredClone(inputCell);
    // Notebooks before v4.5 have no standard cell id. Colab commonly records
    // the id in cell metadata. Preserve valid ids for cross-device merges.
    let id = isCellId(cell.id) ? cell.id : cell.metadata.id;
    if (!isCellId(id) || ids.has(id)) id = crypto.randomUUID();
    ids.add(id);
    cell.id = id;
    cell.source = joined(cell.source);
    return cell;
  });
  return {
    kind: 'text', format: 'python', body: '', cells,
    notebookMetadata: structuredClone(notebook.metadata), nbformatMinor: Math.max(5, notebook.nbformat_minor),
  };
}

export async function readIpynbFile(file) {
  if (file.size > 50 * 1024 * 1024) throw new Error('Блокнот больше 50 МиБ');
  let source;
  try { source = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()); }
  catch { throw new Error('Не удалось прочитать файл блокнота в кодировке UTF-8'); }
  return importIpynb(source);
}

export function exportIpynb(data) {
  if (!validPythonNotebook(data)) throw new Error('Не удалось сохранить ячейки в формате .ipynb');
  const notebook = { nbformat: 4, nbformat_minor: data.nbformatMinor, metadata: data.notebookMetadata, cells: data.cells };
  return JSON.stringify(notebook, null, 1) + '\n';
}

export function exportPythonSource(data) {
  return data.cells.map(cell => {
    if (cell.cell_type === 'code') return '# %%\n' + cell.source;
    const comments = cell.source.split(/\r?\n/).map(line => line ? '# ' + line : '#').join('\n');
    return '# %% [' + cell.cell_type + ']\n' + comments;
  }).join('\n\n') + '\n';
}
