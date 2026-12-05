'use strict';
// No application API is exposed here. This worker executes in an opaque
// origin, including when Python imports the Pyodide JavaScript bridge.
(() => {
  let port, py, job, counter = 0, lastAsset = 0, command = Promise.resolve();
  const pending = new Map();
  const decoder = new TextDecoder();
  const home = '/home/pyodide';

  function asset(name) {
    const assetId = ++lastAsset;
    return new Promise((resolve, reject) => {
      pending.set(assetId, { resolve, reject });
      port.postMessage({ type: 'asset-request', name, assetId });
    });
  }

  function postOutput(output) {
    port.postMessage({ type: 'output', id: job.id, output });
  }

  function flush() {
    if (!job?.stream?.text) return;
    postOutput({ output_type: 'stream', ...job.stream });
    job.stream = null;
    job.sent = performance.now();
  }

  function write(name, bytes) {
    if (!job) return bytes.length;
    if (job.characters < 1_000_000) {
      const text = job.decoders[name].decode(bytes, { stream: true });
      const rest = 1_000_000 - job.characters;
      if (job.stream?.name !== name) { flush(); job.stream = { name, text: '' }; }
      job.stream.text += text.slice(0, rest);
      job.characters += text.length;
      if (job.characters >= 1_000_000) job.stream.text += '\n[Дальнейший текстовый вывод скрыт]\n';
      if (performance.now() - job.sent > 70) flush();
    }
    return bytes.length;
  }

  function publish(raw, final) {
    if (!job) return;
    flush();
    const data = JSON.parse(raw);
    if (typeof data['text/plain'] === 'string') data['text/plain'] = data['text/plain'].slice(0, 250000);
    const size = JSON.stringify(data).length;
    if (job.richBytes + size > 8_000_000 || job.displayCount >= 150) {
      if (!job.truncated) postOutput({ output_type: 'stream', name: 'stderr', text: 'Достигнут предел отображаемых результатов ячейки.\n' });
      job.truncated = true;
      return;
    }
    job.richBytes += size;
    job.displayCount++;
    postOutput(final ? { output_type: 'execute_result', data, metadata: {}, execution_count: counter }
                     : { output_type: 'display_data', data, metadata: {} });
  }

  const bootstrap = `
import base64, builtins, io, json, keyword, os, re, shlex, sys, traceback
from pyodide.code import eval_code_async
from polya_output import publish

def _display(value, final=False):
    if value is None:
        return
    if isinstance(value, type):
        publish(json.dumps({"text/plain": repr(value)}), final)
        return
    data = {"text/plain": repr(value)[:250000]}
    if "PIL.Image" in sys.modules and isinstance(value, sys.modules["PIL.Image"].Image):
        scratch = io.BytesIO()
        value.save(scratch, format="PNG")
        data["image/png"] = base64.b64encode(scratch.getvalue()).decode()
    elif type(value).__module__.startswith("matplotlib."):
        if not final:
            _figures()
        return
    elif hasattr(value, "_repr_png_"):
        png = value._repr_png_()
        if isinstance(png, bytes):
            data["image/png"] = base64.b64encode(png).decode()
    if hasattr(value, "_repr_html_"):
        html = value._repr_html_()
        if isinstance(html, str) and len(html) <= 250000:
            data["text/html"] = html
    publish(json.dumps(data), final)

def _figures(*args, **kwargs):
    plt = sys.modules.get("matplotlib.pyplot")
    if plt is None:
        return
    for number in list(plt.get_fignums()):
        fig = plt.figure(number)
        buf = io.BytesIO()
        try:
            fig.savefig(buf, format="png", dpi=100, bbox_inches="tight")
            publish(json.dumps({"image/png": base64.b64encode(buf.getvalue()).decode(), "text/plain":"График Matplotlib"}), False)
        finally:
            plt.close(fig)

def display(*values, **kwargs):
    for value in values:
        _display(value)

_user = {"__name__": "__main__", "__builtins__": builtins.__dict__, "display": display}

def _transform(source):
    # Token positions avoid rewriting apparent magic commands inside multiline strings.
    import tokenize
    lines = source.split("\\n")
    covered = set()
    try:
        for token in tokenize.generate_tokens(io.StringIO(source).readline):
            if token.type == tokenize.STRING:
                covered.update(range(token.start[0] + 1, token.end[0] + 1))
    except (tokenize.TokenError, IndentationError):
        pass
    for index, line in enumerate(lines):
        if index + 1 in covered:
            continue
        match = re.match(r"^(\\s*)[!%]pip\\s+install\\s+(.+)$", line)
        if match:
            packages = [p for p in shlex.split(match[2], comments=True) if p not in ("-q", "--quiet")]
            if any(name.startswith("-") for name in packages):
                raise ValueError("Для %pip укажи имена пакетов и при необходимости версии.")
            lines[index] = match[1] + "import micropip; await micropip.install(" + repr(packages) + ")"
    return "\\n".join(lines)

async def _execute(source, count):
    if "matplotlib" in sys.modules:
        import matplotlib.pyplot as plt
        plt.show = _figures
    if "IPython.display" in sys.modules:
        sys.modules["IPython.display"].display = display
    value = await eval_code_async(source, globals=_user, locals=_user, filename=f"<ячейка {count}>")
    if value is not None:
        _user["_"] = value
        _display(value, final=True)
    _figures()

def _variables():
    result = []
    for name, value in list(_user.items()):
        if name.startswith("_") or name == "display":
            continue
        try:
            import reprlib
            preview = reprlib.repr(value)
        except Exception:
            preview = "…"
        result.append({"name":name, "type":type(value).__name__, "value":preview})
    return json.dumps(result[:1000], ensure_ascii=False)
`;

  async function boot({ cdn, names, additional }) {
    const known = new Set(names);
    const originalFetch = self.fetch.bind(self);
    self.fetch = async (input, options) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const name = url?.startsWith(cdn) ? url.slice(cdn.length) : null;
      if (known.has(name)) {
        const bytes = await asset(name);
        return new Response(bytes, { headers: { 'Content-Type': name.endsWith('.wasm') ? 'application/wasm' : 'application/octet-stream' } });
      }
      return originalFetch(input, options);
    };
    const lock = JSON.parse(decoder.decode(await asset('pyodide-lock.json')));
    Object.assign(lock.packages, additional);
    py = await self.loadPyodide({ indexURL: cdn, packageBaseUrl: cdn, lockFileContents: lock,
      env: { MPLBACKEND: 'Agg' }, stdout() {}, stderr() {} });
    py.registerJsModule('polya_output', { publish });
    py.runPython(bootstrap);
    py.setStdout({ write: bytes => write('stdout', bytes) });
    py.setStderr({ write: bytes => write('stderr', bytes) });
    port.postMessage({ type: 'ready' });
  }

  function path(name) {
    if (typeof name !== 'string' || !name || name === '.' || name === '..' || /[\\/\0]/.test(name)) throw new Error('Недопустимое имя файла');
    return home + '/' + name;
  }

  async function run(id, { code, stdin }) {
    counter++;
    job = { id, sent: performance.now(), characters: 0, richBytes: 0, displayCount: 0,
      decoders: { stdout: new TextDecoder(), stderr: new TextDecoder() } };
    const lines = Array.isArray(stdin) ? [...stdin] : String(stdin ?? '').split('\n');
    py.setStdin({ stdin: () => lines.length ? String(lines.shift()) : undefined });
    py.globals.set('_cell_source', code);
    py.globals.set('_cell_count', counter);
    try {
      const transformed = py.runPython('_transform(_cell_source)');
      await py.loadPackagesFromImports(transformed, { messageCallback: () => {} });
      // Modules requested by an import are available here even before the
      // first statement runs, so pyplot.show and display() work in cell one.
      if (py.loadedPackages.matplotlib) py.runPython('import matplotlib.pyplot');
      if (py.loadedPackages.ipython) py.runPython('import IPython.display');
      py.globals.set('_cell_source', transformed);
      await py.runPythonAsync('await _execute(_cell_source, _cell_count)');
      return { ok: true, executionCount: counter };
    } catch (error) {
      flush();
      const lines = String(error.message || error).trim().split('\n');
      const firstCell = lines.findIndex(line => line.includes('File "<ячейка '));
      const trace = firstCell > 0 ? ['Traceback (most recent call last):', ...lines.slice(firstCell)] : lines;
      const detail = trace.at(-1) || String(error);
      const split = detail.indexOf(':');
      const ename = error.type || (split > 0 ? detail.slice(0, split) : detail);
      const evalue = ename === 'EOFError' ? 'Ввод закончился. Добавь строки для input() и запусти ячейку снова.' : detail.slice(split > 0 ? split + 1 : 0).trim();
      postOutput({ output_type: 'error', ename, evalue, traceback: trace.slice(-150).map(line => line.slice(0, 5000)) });
      return { ok: false, executionCount: counter };
    } finally {
      flush(); job = null;
    }
  }

  async function request({ id, method, args }) {
    let value;
    try {
      switch (method) {
        case 'run': value = await run(id, args); break;
        case 'variables': value = JSON.parse(py.runPython('_variables()')); break;
        case 'listFiles':
          value = py.FS.readdir(home).filter(name => name !== '.' && name !== '..').flatMap(name => {
            const stat = py.FS.lstat(path(name));
            return py.FS.isFile(stat.mode) ? [{ name, size: stat.size }] : [];
          }).sort((a, b) => a.name.localeCompare(b.name)); break;
        case 'readFile': value = py.FS.readFile(path(args.name)); break;
        case 'writeFile': py.FS.writeFile(path(args.name), new Uint8Array(args.bytes)); break;
        case 'removeFile': py.FS.unlink(path(args.name)); break;
        default: throw new Error('Неизвестная команда Python');
      }
      port.postMessage({ type: 'result', id, value }, method === 'readFile' ? [value.buffer] : []);
    } catch (error) {
      port.postMessage({ type: 'result', id, error: String(error.message || error) });
    }
  }

  self.onmessage = ({ data }) => {
    if (port || !data.port) return;
    port = data.port;
    port.onmessage = ({ data }) => {
      if (data.type === 'boot') {
        boot(data).catch(error => port.postMessage({ type: 'fatal', error: String(error.message || error) }));
      } else if (data.type === 'asset') {
        const task = pending.get(data.assetId);
        if (!task) return;
        pending.delete(data.assetId);
        if (data.error) task.reject(new Error(data.error)); else task.resolve(data.bytes);
      } else if (data.type === 'request') {
        command = command.then(() => request(data));
      }
    };
  };
})();
