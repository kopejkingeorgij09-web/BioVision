const scope = new URL(self.registration.scope);
const shellPrefix = 'polya-shell:' + scope.pathname + ':';
const shell = shellPrefix + '1.1.2-19';
const assets = 'biovision-notes-assets-v1';
const modules = [
  'account', 'app', 'backup', 'board', 'board-map', 'catalog', 'course-progress', 'course-update', 'clipboard', 'cloud', 'config',
  'ink', 'ink-eraser', 'ink-geometry', 'ink-layer', 'library', 'library-actions', 'local', 'media', 'mind-map',
  'merge', 'note-search', 'notebook', 'offline-library', 'pdf-export', 'pdf-pages', 'pdf-runtime',
  'pen-button', 'phagi', 'phagi-policy', 'reading-place', 'search-dialog', 'sync-center', 'text', 'text-format',
  'python-code', 'python-editor', 'python-files', 'python-kernel', 'python-notebook', 'python-output', 'python-stepik', 'python-turtle', 'python-workspace', 'jupyter-kernel',
  'transfer', 'ui', 'update', 'utilities', 'viewports', 'write-queue',
];
const shellFiles = [
  './python-editor.css', './python/worker.js', './python/frame.html', './python/turtle/frame.html', './python/packages.json',
  './index.html', './style.css', './icon.svg', './manifest.webmanifest', './js/vendor/pdf-lib.js',
  ...modules.map(name => './js/' + name + '.js'),
];
const bundled = false; // Replaced by bundle-web.sh for the standalone distribution.
const bundledFiles = []; // Expanded from the packaged vendor directories.
if (bundled) shellFiles.push(...bundledFiles, './vendor/katex/katex.min.js', './vendor/katex/katex.min.css',
  './vendor/pdfjs/legacy/build/pdf.mjs', './vendor/pdfjs/legacy/build/pdf.worker.mjs');
const known = new Set(shellFiles.map(file => new URL(file, scope).href));
const vendor = /^https:\/\/cdn\.jsdelivr\.net\/npm\/(?:katex@0\.19\.1|pdfjs-dist@6\.5\.438)\//;

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(shell);
    await cache.addAll([...known].map(url => new Request(url, { cache: 'reload' })));
    // Activate with the next launch. Tabs writing with an older IndexedDB
    // schema can finish their work before the new client starts migration.
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith(shellPrefix) && key !== shell) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});

async function cached(request, cacheName) {
  const cache = await caches.open(cacheName);
  const found = await cache.match(request);
  if (found) return found;
  const response = await fetch(request);
  if (response.ok) await cache.put(request, response.clone()).catch(() => {});
  return response;
}

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (request.mode === 'navigate' && url.origin === scope.origin &&
      [scope.pathname, scope.pathname + 'index.html'].includes(url.pathname)) {
    event.respondWith(caches.open(shell).then(cache => cache.match(new URL('index.html', scope))).then(page => page || fetch(request)));
  } else if (known.has(url.href)) {
    event.respondWith(cached(request, shell));
  } else if (vendor.test(url.href) || /^https:\/\/cdn\.jsdelivr\.net\/pyodide\/v[\d.]+\/full\//.test(url.href) ||
      url.origin === 'https://files.pythonhosted.org' && url.pathname.endsWith('.whl') && !url.search ||
      bundled && url.href.startsWith(new URL('vendor/', scope).href)) {
    event.respondWith(cached(request, assets));
  }
});
