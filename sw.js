// Service worker БиоВиза: установка как приложения и работа без интернета.
// Файлы с версией в адресе (?v=…) не меняются, поэтому берутся из кеша сразу: так быстрее на слабой связи.
// Остальное (картинки и дополнительные страницы) сначала из сети; если сеть молчит дольше 4 секунд или её нет, из кеша.
// Шрифты Google берутся из кеша и тихо обновляются. Облако (Supabase), 3D-модели и видео не кешируются.
// Список файлов для работы без интернета присылает страница (bioviz/core/offline.js).
const CACHE = 'bioviz-v3';
const FONTS = 'bioviz-fonts';
const SLOW = 4000;
const SCOPE = new URL(self.registration.scope);
const JOURNAL = new URL('journal/', SCOPE);

function isJournal(url) {
  return url.origin === JOURNAL.origin &&
    (url.pathname === JOURNAL.pathname.slice(0, -1) || url.pathname.startsWith(JOURNAL.pathname));
}

self.addEventListener('install', e => {
  self.skipWaiting();
  const shell = new Request(self.registration.scope, {cache:'reload'});
  e.waitUntil(caches.open(CACHE).then(cache => cache.add(shell)).catch(() => {}));
});
self.addEventListener('activate', e => {
  const removeLegacyJournal = caches.open(CACHE).then(async cache => {
    const files = await cache.keys();
    await Promise.all(files.filter(request => isJournal(new URL(request.url))).map(request => cache.delete(request)));
  }).catch(() => {});
  const removeOldCaches = caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('bioviz-') && k !== CACHE && k !== FONTS).map(k => caches.delete(k))));
  e.waitUntil(Promise.all([removeLegacyJournal, removeOldCaches]).then(() => self.clients.claim()));
});

const put = (name, req, res) => { if (res && (res.ok || res.type === 'opaque')) { const copy = res.clone(); caches.open(name).then(c => c.put(req, copy)).catch(() => {}); } return res; };

function cacheFirst(r) {
  return caches.match(r).then(m => m || fetch(r).then(res => res.type === 'basic' ? put(CACHE, r, res) : res));
}
function fonts(r) {
  return caches.open(FONTS).then(c => c.match(r).then(m => {
    const net = fetch(r).then(res => { if (res.ok || res.type === 'opaque') c.put(r, res.clone()); return res; }).catch(() => m || Response.error());
    return m || net;
  }));
}
function networkFirst(r) {
  const nav = r.mode === 'navigate';
  const cached = () => caches.match(r, {ignoreSearch: nav}).then(m => m || (nav ? caches.match('./') : undefined));
  return new Promise(done => {
    let settled = false;
    const finish = v => { if (!settled && v) { settled = true; done(v); } };
    const net = fetch(r).then(res => { if (res.ok && res.type === 'basic') put(CACHE, r, res); return res; });
    net.then(finish, () => cached().then(m => { if (m) finish(m); else { settled = true; done(Response.error()); } }));
    /* связь есть, но очень медленная: отдаём сохранённую копию, а свежая всё равно ляжет в кеш */
    setTimeout(() => { if (!settled) cached().then(finish); }, SLOW);
  });
}

// Revalidate the course on navigation. Keep the previous copy for slow or offline visits.
function navigation(e) {
  const key = new Request(self.registration.scope);
  const cached = caches.match(key).catch(() => undefined);
  const fallback = async () => (await cached)?.clone();
  const version = html => html.match(/const BV_VER='([^']+)'/)?.[1];
  const net = (async () => {
    const response = await fetch(e.request, {cache:'no-cache'});
    if (!response.ok) return (await fallback()) || response;
    const body = await response.clone().text();
    const ver = version(body);
    if (!ver) return (await fallback()) || response;
    const old = await cached;
    try {
      await (await caches.open(CACHE)).put(key, response.clone());
    } catch {
      return response;
    }
    if (old && version(await old.text()) !== ver) {
      for (const client of await self.clients.matchAll({type:'window'})) {
        client.postMessage({type:'bv-update', ver});
      }
    }
    return response;
  })().catch(async () => (await fallback()) || Response.error());
  e.waitUntil(net.then(() => {}));
  let timer;
  const slow = new Promise(resolve => {
    timer = setTimeout(async () => resolve((await fallback()) || net), SLOW);
  });
  return Promise.race([net, slow]).finally(() => clearTimeout(timer));
}

self.addEventListener('fetch', e => {
  const r = e.request;
  if (r.method !== 'GET' || r.headers.has('range')) return;
  const u = new URL(r.url);
  if (u.hostname === 'fonts.googleapis.com' || u.hostname === 'fonts.gstatic.com') { e.respondWith(fonts(r)); return; }
  if (u.origin !== SCOPE.origin || !u.pathname.startsWith(SCOPE.pathname)) return;
  if (isJournal(u)) {
    if (r.mode === 'navigate') e.respondWith(fetch(r, {cache:'no-cache'}));
    return;
  }
  if(r.mode==='navigate'&&(u.pathname===SCOPE.pathname||u.pathname===SCOPE.pathname+'index.html')){e.respondWith(navigation(e));return;}
  if (u.searchParams.has('v') && !u.searchParams.has('r')) { e.respondWith(cacheFirst(r)); return; }
  e.respondWith(networkFirst(r));
});
