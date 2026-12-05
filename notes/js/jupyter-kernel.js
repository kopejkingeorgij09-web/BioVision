import { button, element } from './text.js';
import { choose, labelled } from './ui.js';

const stopped = () => new DOMException('Сеанс Jupyter закрыт', 'AbortError');
const quote = JSON.stringify;
const chunkSize = 192 * 1024;

// The token belongs only to this user-selected Jupyter server. Never use the
// application's account headers or include credentials in a saved notebook.
function serverAddress(address, token) {
  let url;
  try { url = new URL(address); } catch { throw new Error('Введи полный адрес сервера Jupyter'); }
  const local = ['localhost', '[::1]'].includes(url.hostname) || /^127\./.test(url.hostname) && /^\d+\.\d+\.\d+\.\d+$/.test(url.hostname);
  if (url.username || url.password || (url.protocol !== 'https:' && !(local && url.protocol === 'http:'))) {
    throw new Error('Используй HTTPS или HTTP на localhost');
  }
  const secret = token.trim() || url.searchParams.get('token') || '';
  url.pathname = url.pathname.replace(/\/(?:lab|tree|notebooks)(?:\/.*)?$/, '/').replace(/\/?$/, '/');
  url.hash = url.search = '';
  return { base: url, secret };
}

function serverApi({ base, secret }) {
  return async (path, { method = 'GET', body, keepalive = false, signal } = {}) => {
    const headers = {};
    if (secret) headers.Authorization = 'token ' + secret;
    if (body) headers['Content-Type'] = 'application/json';
    let response;
    try {
      response = await fetch(new URL(path, base), {
        method, headers, body: body && JSON.stringify(body), keepalive, mode: 'cors', redirect: 'error',
        credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', signal: signal || AbortSignal.timeout(45000),
      });
    } catch (error) {
      if (signal?.aborted) throw stopped();
      throw new Error('Сервер Jupyter недоступен. Проверь адрес, соединение и разрешённый origin.');
    }
    if (!response.ok) {
      if ([401, 403].includes(response.status)) throw new Error('Jupyter отклонил подключение. Проверь токен и разрешённый origin.');
      throw new Error('Сервер Jupyter вернул HTTP ' + response.status);
    }
    return response.status === 204 ? undefined : response.json();
  };
}

function wsMessage(data) {
  if (typeof data === 'string') return JSON.parse(data);
  // With the default protocol a binary message starts with big-endian offsets,
  // followed by a JSON header and optional buffers for widgets.
  const offsets = new DataView(data);
  const count = offsets.getUint32(0), start = offsets.getUint32(4);
  if (!count || start < (count + 1) * 4 || start > data.byteLength) throw new Error('Некорректный пакет Jupyter');
  const end = count > 1 ? offsets.getUint32(8) : data.byteLength;
  return JSON.parse(new TextDecoder().decode(new Uint8Array(data, start, end - start)));
}

function notebookOutput(type, content) {
  switch (type) {
    case 'stream': return { output_type: type, name: content.name, text: content.text };
    case 'error': return { output_type: type, ename: content.ename, evalue: content.evalue, traceback: content.traceback };
    case 'execute_result': return { output_type: type, execution_count: content.execution_count, data: content.data, metadata: content.metadata };
    case 'display_data': return { output_type: type, data: content.data, metadata: content.metadata };
  }
}

function fileName(name) {
  if (typeof name !== 'string' || !name || /[\\/\0]/.test(name) || name === '.' || name === '..') {
    throw new Error('Нужно имя файла без пути');
  }
  return name;
}

function toBase64(bytes) {
  let text = '';
  for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(text);
}

// These helpers live in the private kernel, separate from the server root and
// from every other notebook. Normal kernel shutdown removes its temporary files.
const bootstrap = `
import tempfile as _polya_tempfile, os as _polya_os, base64 as _polya_b64, reprlib as _polya_repr
from pathlib import Path as _PolyaPath
from IPython.display import JSON as _PolyaJSON
_polya_tmp = _polya_tempfile.TemporaryDirectory(prefix="polya-")
_polya_dir = _PolyaPath(_polya_tmp.name)
_polya_os.chdir(_polya_dir)
def _polya_file(name):
    path = _polya_dir / name
    if path.is_symlink() or not path.is_file():
        raise ValueError("Файл недоступен")
    return path
def _polya_read(name, offset, size):
    with _polya_file(name).open("rb") as stream:
        stream.seek(offset)
        return _polya_b64.b64encode(stream.read(size)).decode("ascii")
def _polya_append(name, block):
    with (_polya_dir / name).open("ab") as stream:
        stream.write(_polya_b64.b64decode(block, validate=True))
def _polya_vars():
    ns = get_ipython().user_ns
    hidden = get_ipython().user_ns_hidden
    return [{"name": k, "type": type(v).__name__, "value": _polya_repr.repr(v)[:200]} for k,v in tuple(ns.items()) if not k.startswith("_") and k not in hidden]
`;

export async function openJupyter({ address, token = '', kernelName = '', onStatus = () => {}, onInput, signal } = {}) {
  const target = serverAddress(address, token);
  const api = serverApi(target);
  const specs = await api('api/kernelspecs', { signal });
  const python = Object.keys(specs.kernelspecs || {}).filter(key => /^python$/i.test(specs.kernelspecs[key].spec?.language ?? ''));
  const name = kernelName.trim() || (python.includes(specs.default) ? specs.default : python[0]);
  if (!python.includes(name)) throw new Error('На сервере не найдено выбранное ядро Python. Доступны: ' + (python.join(', ') || '—'));
  if (signal?.aborted) throw stopped();
  // Complete this one request even if the dialog closes so we can DELETE the
  // newly allocated kernel by id. Cancellation otherwise orphans a live process.
  const kernel = await api('api/kernels', { method: 'POST', body: { name } });
  if (typeof kernel.id !== 'string' || !kernel.id) throw new Error('Jupyter не сообщил идентификатор ядра');
  const path = 'api/kernels/' + encodeURIComponent(kernel.id), session = crypto.randomUUID();
  let socket, closed = false, closePromise, connecting, queue = Promise.resolve(), generation = 0;
  const pending = new Map();
  const endpoint = new URL(path + '/channels', target.base);
  endpoint.protocol = endpoint.protocol === 'https:' ? 'wss:' : 'ws:';
  endpoint.searchParams.set('session_id', session);
  if (target.secret) endpoint.searchParams.set('token', target.secret);

  function header(type) {
    return { msg_id: crypto.randomUUID(), session, username: 'polya', date: new Date().toISOString(), msg_type: type, version: '5.3' };
  }
  function rejectJobs(error) {
    for (const request of pending.values()) {
      request.input?.abort();
      request.reject(error);
    }
    pending.clear();
  }
  function send(channel, head, content, parent_header = {}) {
    if (socket?.readyState !== WebSocket.OPEN) throw new Error('Соединение с ядром Jupyter закрыто');
    socket.send(JSON.stringify({ channel, header: head, parent_header, metadata: {}, content, buffers: [] }));
  }
  async function answer(job, msg, id) {
    if (job.input) return;
    const dialog = new AbortController();
    job.input = dialog;
    const prompt = String(msg.content.prompt || '');
    let value = job.stdin.shift();
    try {
      if (value === undefined && job.onInput) {
        value = await job.onInput(prompt, { password: msg.content.password === true, signal: dialog.signal });
      }
      if (dialog.signal.aborted || pending.get(id) !== job) return;
      if (typeof value === 'string') {
        send('stdin', header('input_reply'), { value }, msg.header);
        return;
      }
      job.inputError = job.onInput ? 'Ввод отменён.' : 'Добавь строку для input() в поле ввода ячейки и запусти её снова.';
    } catch {
      if (dialog.signal.aborted || pending.get(id) !== job) return;
      job.inputError = 'Не удалось прочитать ввод.';
    } finally {
      if (job.input === dialog) job.input = null;
    }
    try { await api(path + '/interrupt', { method: 'POST' }); }
    catch (error) { pending.delete(id); job.reject(error); }
  }
  function message(event) {
    let msg;
    try { msg = wsMessage(event.data); }
    catch { return; }
    const id = msg.parent_header?.msg_id, job = pending.get(id);
    if (!job) return;
    const type = msg.header.msg_type, content = msg.content;
    if (type === 'input_request') { void answer(job, msg, id); return; }
    if (type === 'execute_reply') job.reply = content;
    if (type === 'status' && content.execution_state === 'idle') job.idle = true;
    if (type === 'clear_output') {
      job.clear = content.wait;
      if (!job.clear) { job.outputs.length = 0; job.displays.clear(); job.onOutputsChanged?.([]); }
    } else if (type === 'update_display_data') {
      const indexes = job.displays.get(content.transient?.display_id) || [];
      for (const index of indexes) Object.assign(job.outputs[index], { data: content.data, metadata: content.metadata });
      if (indexes.length) job.onOutputsChanged?.(job.outputs);
    } else {
      const output = notebookOutput(type, content);
      if (output) {
        if (job.clear) { job.clear = false; job.outputs.length = 0; job.displays.clear(); job.onOutputsChanged?.([]); }
        const displayId = content.transient?.display_id;
        if (displayId) {
          if (!job.displays.has(displayId)) job.displays.set(displayId, []);
          job.displays.get(displayId).push(job.outputs.length);
        }
        job.outputs.push(output);
        job.onOutput?.(output);
      }
    }
    if (job.idle && job.reply) {
      pending.delete(id);
      job.input?.abort();
      if (job.inputError) {
        const output = { output_type: 'error', ename: 'EOFError', evalue: job.inputError, traceback: [] };
        job.outputs.push(output);
        job.onOutput?.(output);
      }
      job.resolve({ ok: job.reply.status === 'ok' && !job.inputError, executionCount: job.reply.execution_count,
        outputs: job.outputs, expressions: job.reply.user_expressions });
    }
  }
  function connect() {
    if (closed) throw stopped();
    if (socket?.readyState === WebSocket.OPEN) return Promise.resolve();
    if (connecting) return connecting;
    onStatus('starting');
    const ws = new WebSocket(endpoint);
    ws.binaryType = 'arraybuffer';
    socket = ws;
    connecting = new Promise((resolve, reject) => {
      const timer = setTimeout(() => { ws.close(); reject(new Error('Сервер не открыл WebSocket за 30 секунд')); }, 30000);
      ws.onopen = () => { clearTimeout(timer); resolve(); };
      ws.onmessage = message;
      ws.onclose = () => {
        clearTimeout(timer);
        const error = new Error('Соединение с ядром Jupyter прервано');
        reject(error);
        if (socket !== ws) return;
        socket = undefined;
        rejectJobs(error); onStatus('stopped');
      };
      ws.onerror = () => { clearTimeout(timer); reject(new Error('Не удалось открыть WebSocket сервера Jupyter')); };
    }).finally(() => { connecting = undefined; });
    return connecting;
  }
  async function execute(code, { stdin = [], onOutput, onOutputsChanged, onInput: requestInput = onInput, expression, silent = false } = {}) {
    if (closed) throw stopped();
    await connect();
    const head = header('execute_request');
    const lineInput = Array.isArray(stdin) ? [...stdin] : stdin ? String(stdin).split(/\r?\n/) : [];
    return new Promise((resolve, reject) => {
      pending.set(head.msg_id, { stdin: lineInput, resolve, reject, onOutput, onOutputsChanged, onInput: requestInput,
        outputs: [], displays: new Map() });
      try {
        send('shell', head, { code, silent, store_history: !silent, allow_stdin: !silent, stop_on_error: false,
          user_expressions: expression ? { polya: '_PolyaJSON(data={"value": ' + expression + '})' } : {} });
      } catch (error) { pending.delete(head.msg_id); reject(error); }
    });
  }
  async function command(code, expression) {
    const result = await execute(code, { expression, silent: true });
    if (!result.ok) throw new Error(result.outputs.find(output => output.output_type === 'error')?.evalue || 'Ядро Jupyter не выполнило команду');
    if (!expression) return;
    const item = result.expressions?.polya;
    if (item?.status !== 'ok') throw new Error(item?.evalue || 'Ядро не вернуло данные');
    return item.data['application/json'].value;
  }
  function ordered(work) {
    const epoch = generation;
    const result = queue.then(async () => {
      if (closed || epoch !== generation) throw stopped();
      onStatus('busy');
      try { return await work(); }
      finally { if (!closed && epoch === generation) onStatus(socket?.readyState === WebSocket.OPEN ? 'ready' : 'stopped'); }
    });
    queue = result.catch(() => {});
    return result;
  }
  function disconnect() {
    if (closed) return closePromise;
    closed = true; generation++;
    signal?.removeEventListener('abort', abort);
    window.removeEventListener('pagehide', abort);
    socket?.close(); rejectJobs(stopped()); onStatus('stopped');
    closePromise = api(path, { method: 'DELETE', keepalive: true });
    closePromise.catch(() => {});
    return closePromise;
  }
  function abort() { void disconnect(); }
  window.addEventListener('pagehide', abort);
  signal?.addEventListener('abort', abort, { once: true });
  try {
    if (signal?.aborted) throw stopped();
    // A newly started Python kernel can take time to publish its first status.
    // Run setup without history, before accepting a single notebook cell.
    let timer;
    try {
      await Promise.race([command(bootstrap), new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('Ядро Python не ответило за 60 секунд')), 60000);
      })]);
    } finally { clearTimeout(timer); }
    if (closed) throw stopped();
    onStatus('ready');
  } catch (error) { await disconnect().catch(() => {}); throw error; }

  return {
    run: (code, options) => ordered(() => execute(code, options)),
    interrupt: () => {
      for (const job of pending.values()) job.input?.abort();
      return api(path + '/interrupt', { method: 'POST' });
    },
    restart: () => {
      generation++;
      rejectJobs(stopped());
      return ordered(async () => {
        const old = socket; socket = undefined; old?.close();
        await api(path + '/restart', { method: 'POST' });
        await command(bootstrap);
      });
    },
    dispose: disconnect,
    variables: () => ordered(() => command('', '_polya_vars()')),
    listFiles: () => ordered(() => command('', 'sorted([{"name": p.name, "size": p.stat().st_size} for p in _polya_dir.iterdir() if p.is_file() and not p.is_symlink()],key=lambda f:f["name"])')),
    removeFile: name => ordered(() => command('_polya_file(' + quote(fileName(name)) + ').unlink()')),
    writeFile: (name, input) => ordered(async () => {
      fileName(name);
      const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
      const part = '.upload-' + crypto.randomUUID();
      await command('(_polya_dir / ' + quote(part) + ').touch(exist_ok=False)');
      try {
        for (let i = 0; i < bytes.length; i += chunkSize) {
          await command('_polya_append(' + quote(part) + ', ' + quote(toBase64(bytes.subarray(i, i + chunkSize))) + ')');
        }
        await command('(_polya_dir / ' + quote(part) + ').replace(_polya_dir / ' + quote(name) + ')');
      } catch (error) {
        if (!closed) await command('(_polya_dir / ' + quote(part) + ').unlink(missing_ok=True)').catch(() => {});
        throw error;
      }
    }),
    readFile: name => ordered(async () => {
      const quoted = quote(fileName(name));
      const size = await command('', '_polya_file(' + quoted + ').stat().st_size');
      const bytes = new Uint8Array(size);
      for (let i = 0; i < size; i += chunkSize) {
        const encoded = await command('', '_polya_read(' + quoted + ', ' + i + ', ' + chunkSize + ')');
        const part = Uint8Array.from(atob(encoded), c => c.charCodeAt(0));
        if (part.length !== Math.min(chunkSize, size - i)) throw new Error('Размер файла изменился во время чтения');
        bytes.set(part, i);
      }
      return bytes;
    }),
  };
}

function inputDialog(prompt, { password, signal }) {
  if (signal.aborted) return Promise.resolve(null);
  return new Promise(resolve => {
    choose('Ввод для Python', (dialog, close, closed) => {
      const form = element('form'), field = element('input');
      field.type = password ? 'password' : 'text';
      field.autocomplete = 'off'; field.spellcheck = false;
      const label = prompt || (password ? 'Введите пароль' : 'Введите строку');
      const submit = element('button', 'Отправить', 'primary');
      submit.type = 'submit';
      form.append(labelled(label, field), submit, button('Отмена', close));
      form.onsubmit = event => {
        event.preventDefault();
        const value = field.value;
        field.value = '';
        resolve(value); close();
      };
      signal.addEventListener('abort', close, { once: true, signal: closed });
      closed.addEventListener('abort', () => { field.value = ''; resolve(null); }, { once: true });
      dialog.append(form);
    });
  });
}

export function connectJupyter({ onStatus, signal } = {}) {
  if (signal?.aborted) return Promise.resolve(null);
  return new Promise(resolve => {
    choose('Подключить сервер Jupyter', (dialog, close, closed) => {
      const form = element('form'), address = element('input'), token = element('input'), name = element('input');
      address.type = 'url'; address.required = true; address.placeholder = 'https://jupyter.example.org/';
      address.autocomplete = 'off'; token.type = 'password'; token.autocomplete = 'off';
      name.placeholder = 'Python по умолчанию';
      const info = element('p', 'Запускаемые ячейки и файлы блокнота будут переданы на выбранный сервер. Токен хранится в памяти до закрытия среды.');
      const details = element('details'), tip = element('code');
      tip.textContent = 'jupyter server --no-browser --ServerApp.allow_origin=' + quote(location.origin);
      details.append(element('summary', 'Как запустить свой сервер'), element('p', 'Установи jupyter-server и ipykernel в своё окружение Python. Запусти сервер и скопируй его адрес с токеном.'), tip);
      const error = element('p'); error.setAttribute('role', 'status');
      const submit = element('button', 'Подключить', 'primary'); submit.type = 'submit';
      const controller = new AbortController();
      let delivered = false;
      const cancel = () => {
        token.value = address.value = '';
        if (!delivered) { controller.abort(); resolve(null); }
      };
      closed.addEventListener('abort', cancel, { once: true });
      signal?.addEventListener('abort', close, { once: true, signal: closed });
      form.append(info, labelled('Адрес Jupyter Server', address), labelled('Токен доступа', token),
        labelled('Имя ядра', name), details, error, submit, button('Отмена', close));
      dialog.append(form);
      form.onsubmit = async event => {
        event.preventDefault();
        if (submit.disabled) return;
        submit.disabled = true; error.textContent = 'Подключение…';
        try {
          const kernel = await openJupyter({ address: address.value.trim(), token: token.value, kernelName: name.value,
            onStatus, onInput: inputDialog, signal: controller.signal });
          if (closed.aborted || signal?.aborted) { await kernel.dispose(); return; }
          delivered = true; token.value = address.value = ''; resolve(kernel); close();
        } catch (reason) { if (!closed.aborted) error.textContent = reason.message; }
        finally { submit.disabled = false; }
      };
    });
  });
}
