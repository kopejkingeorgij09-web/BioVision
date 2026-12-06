// Service worker: нужен, чтобы сайт можно было установить как приложение.
// Версионированные ресурсы (?v=...) отдаются сразу из кеша для быстрого старта; HTML и JSON идут сначала в сеть (no-cache мимо кеша GitHub Pages).
// Запросы к другим доменам (Supabase, шрифты) не трогаем.
const CACHE = 'zov-lesa-v35';
// The first visit can precede worker activation. Save the same shell and forest
// assets the installed app will request on its first offline launch.
async function cacheShell(){
  const cache = await caches.open(CACHE);
  const index = await fetch('./', {cache:'reload'});
  if (!index.ok) throw Error('Не удалось загрузить оболочку');
  const html = await index.clone().text();
  const assets = Array.from(html.matchAll(/(?:src|href)="([^"]+\.(?:js|css)\?v=[^"]+)"/g), m => m[1]);
  const grove = new URL(assets.find(path => path.startsWith('js/focus-grove.js?')), self.registration.scope);
  const scenery = ['grove-ground.jpg','grove-seedbed.webp','grove-boughs.webp','grove-crowns.webp','grove-ridges.webp','grove-clouds.webp','grove-organs.svg','grove-stone.webp','grove-stone-normal.webp'];
  await cache.addAll([...assets, ...scenery.map(name => 'focus/scenes/' + name + grove.search)]);
  await cache.put('./', index);
}
self.addEventListener('install', e => {
  e.waitUntil(cacheShell().then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => (k.startsWith('bamboo-') || k.startsWith('zov-lesa-')) && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const r = e.request;
  if (r.method !== 'GET') return;
  const u = new URL(r.url);
  const sharedCloud = new URL('../bioviz/x/cloud.js', self.registration.scope).pathname;
  if (u.origin !== location.origin || (!u.pathname.startsWith(new URL(self.registration.scope).pathname) && u.pathname !== sharedCloud)) return;
  const versioned = u.searchParams.has('v') && !u.pathname.endsWith('.json') && r.mode !== 'navigate';
  const net = () => fetch(r, {cache: 'no-cache'}).then(res => {
    if (res.ok && res.type === 'basic') { const copy = res.clone(); caches.open(CACHE).then(c => c.put(r, copy)); }
    return res;
  });
  if (versioned){
    e.respondWith(caches.match(r).then(hit => hit || net()).catch(() => Response.error()));
    return;
  }
  e.respondWith(net().catch(() => caches.match(r, {ignoreSearch: r.mode === 'navigate'}).then(m => m || (r.mode === 'navigate' ? caches.match('./') : undefined)).then(m => m || Response.error())));
});
