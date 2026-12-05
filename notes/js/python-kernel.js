// The host only serves immutable, allowlisted runtime assets to the isolated
// worker. Kernel messages have no API for application data or native actions.
const support = new URL('../python/', import.meta.url);
const bundled = () => document.documentElement.dataset.bundled === 'true';
const aborted = () => new DOMException('Выполнение остановлено. Переменные среды сброшены.', 'AbortError');

async function resource(url, signal) {
  const response = await fetch(url, { signal, credentials: 'omit' });
  if (!response.ok) throw new Error('Не удалось загрузить ' + url.pathname.split('/').pop() + ' (' + response.status + ')');
  return response;
}

export function createPythonKernel({ onStatus = () => {} } = {}) {
  let active, sequence = 0, disposed = false;
  const jobs = new Map();

  function stop(reason = aborted()) {
    const session = active;
    active = null;
    if (session) {
      session.abort.abort();
      session.reject(reason);
      session.frame.contentWindow?.postMessage({ type: 'stop' }, '*');
      session.port.close();
      session.frame.remove();
    }
    for (const job of jobs.values()) job.reject(reason);
    jobs.clear();
    onStatus('stopped');
  }

  function start() {
    if (disposed) throw aborted();
    if (active) return active.ready;
    const frame = document.createElement('iframe');
    frame.hidden = true;
    frame.setAttribute('sandbox', 'allow-scripts');
    frame.title = 'Изолированная среда Python';
    const abort = new AbortController();
    const { signal } = abort;
    const { port1: port, port2 } = new MessageChannel();
    let resolve, reject;
    const ready = new Promise((yes, no) => { resolve = yes; reject = no; });
    const session = { frame, port, abort, ready, reject };
    active = session;
    onStatus('starting');
    let assets;
    const fail = error => { if (active === session) stop(error); };

    async function readAsset(name) {
      const asset = assets?.get(name);
      if (!asset) throw new Error('Неизвестный ресурс Python');
      const bytes = await (await resource(asset.url, signal)).arrayBuffer();
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
      if (Array.from(digest, b => b.toString(16).padStart(2, '0')).join('') !== asset.hash) {
        throw new Error('Контрольная сумма файла Python не совпадает: ' + name);
      }
      return bytes;
    }

    async function sendAsset(name, assetId) {
      try {
        const bytes = await readAsset(name);
        if (!signal.aborted) port.postMessage({ type: 'asset', assetId, bytes }, [bytes]);
      } catch (error) {
        if (!signal.aborted) port.postMessage({ type: 'asset', assetId, error: error.message });
      }
    }

    port.onmessage = ({ data }) => {
      if (active !== session) return;
      if (data.type === 'asset-request') return void sendAsset(data.name, data.assetId);
      if (data.type === 'ready') { onStatus('ready'); resolve(session); return; }
      if (data.type === 'fatal') { fail(new Error(data.error)); return; }
      const job = jobs.get(data.id);
      if (!job) return;
      if (data.type === 'output') {
        job.outputs.push(data.output);
        job.onOutput?.(data.output);
      } else if (data.type === 'result') {
        jobs.delete(data.id);
        if (data.error) job.reject(new Error(data.error));
        else job.resolve(job.type === 'run' ? { ...data.value, outputs: job.outputs } : data.value);
        if (!jobs.size) onStatus('ready');
      }
    };
    window.addEventListener('message', event => {
      if (event.source === frame.contentWindow && event.data?.type === 'kernel-error') fail(new Error(event.data.message));
    }, { signal });

    async function mountFrame() {
      const relay = new URL('frame.html', support);
      if (window.NotesAndroid || window.NotesMac) frame.src = relay.href;
      else {
        // An opaque iframe navigation bypasses the app's service worker.
        // Fetch the fixed relay in the host, including from its offline cache,
        // then create an equally opaque document with the same embedded CSP.
        frame.srcdoc = await (await resource(relay, signal)).text();
      }
      signal.throwIfAborted();
      const loaded = new Promise((yes, no) => {
        frame.onload = yes;
        frame.onerror = () => no(new Error('Не удалось открыть среду Python.'));
        signal.addEventListener('abort', () => no(aborted()), { once: true });
      });
      document.body.append(frame);
      return loaded;
    }
    Promise.all([mountFrame(), resource(new URL('packages.json', support), signal).then(r => r.json()),
      resource(new URL('worker.js', support), signal).then(r => r.text())]).then(async ([, manifest, source]) => {
      if (signal.aborted) return;
      if (!frame.contentWindow) throw new Error('Не удалось открыть среду Python.');
      const cdn = new URL('https://cdn.jsdelivr.net/pyodide/v' + manifest.version + '/full/');
      const base = bundled() ? new URL('../vendor/python/', support) : cdn;
      assets = new Map(Object.entries(manifest.core).map(([name, hash]) => [name, { hash, url: new URL(name, base) }]));
      for (const [name, file] of Object.entries(manifest.packages)) {
        const remote = !bundled() && manifest.additional[name]?.url;
        assets.set(file.file, { hash: file.sha256, url: new URL(remote || file.file, base) });
      }
      // Some WebKit versions cannot importScripts(blob:null/...) from an
      // opaque worker. Launch it with the verified loader and glue together.
      const scripts = await Promise.all(['pyodide.js', 'pyodide.asm.js'].map(readAsset));
      if (signal.aborted) return;
      frame.contentWindow.postMessage({ type: 'start', scripts, source }, '*', [port2, ...scripts]);
      port.postMessage({ type: 'boot', cdn: cdn.href, names: [...assets.keys()], additional: manifest.additional });
    }).catch(fail);
    return ready;
  }

  async function call(type, args = {}, onOutput) {
    const session = await start();
    if (session !== active) throw aborted();
    const id = ++sequence;
    onStatus('busy');
    return new Promise((resolve, reject) => {
      jobs.set(id, { type, onOutput, outputs: [], resolve, reject });
      session.port.postMessage({ type: 'request', id, method: type, args });
    });
  }

  return {
    run: (code, { stdin = [], onOutput } = {}) => call('run', { code, stdin }, onOutput),
    interrupt: () => stop(), restart: () => stop(), dispose: () => { disposed = true; stop(); },
    listFiles: () => call('listFiles'),
    readFile: name => call('readFile', { name }),
    writeFile: (name, bytes) => call('writeFile', { name, bytes }),
    removeFile: name => call('removeFile', { name }), variables: () => call('variables'),
  };
}
