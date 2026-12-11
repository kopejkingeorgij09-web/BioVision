// Service worker: нужен, чтобы сайт можно было установить как приложение.
// Стратегия «сначала сеть»: всегда свежая версия, кеш только на случай отсутствия интернета.
// Запросы к другим доменам (Supabase, шрифты) не трогаем.
const CACHE = 'phagi-v52-atlas';
const SHELL = [
  './', './phage-mascot.js?v=2', './phage-mascot.css?v=2', './companion.js?v=5', './companion.css?v=5',
  './cloud.js?v=21', './calendar-move.js?v=3', './academic.css?v=3', './learning-lab.css?v=2', './month-calendar.css?v=5', './tracker.css?v=1', './cards-study.webp',
  './art/mark.svg', './art/phage.webp', './art/topics.webp', './art/manrope-cyrillic-wght-normal.woff2', './art/manrope-latin-wght-normal.woff2',
  './campus.js?v=1', './campus.css?v=1', './theory.js?v=1',
  './bioviz/classroom.js?v=3', './bioviz/atlas.css?v=1', './bioviz/atlas.js?v=1',
  './bioviz/genome.js?v=1', './bioviz/cell.js?v=1', './bioviz/physiology.js?v=1', './bioviz/classroom-models.css?v=1',
  './lesson-workspace.js?v=4', './prepare-lesson.js?v=3', './lesson-files.js?v=2',
  './lesson-workspace.css?v=1', './forest/progress.js?v=2', './forest/vector-trees.js?v=1', './forest/vector-grove.js?v=1',
  './forest/scene.js?v=3', './forest/forest.css?v=3'
];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('phagi-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
// Старые версии того же файла из кеша убираем, иначе он растёт с каждым обновлением.
// Убираем только после того, как новая версия скачана и легла в кеш, поэтому без сети остаётся последняя рабочая.
function prune(c, u) {
  if (!u.search) return;
  return c.keys().then(ks => Promise.all(ks.filter(k => { const x = new URL(k.url); return x.pathname === u.pathname && x.search !== u.search; }).map(k => c.delete(k)))).catch(() => {});
}
self.addEventListener('fetch', e => {
  const r = e.request;
  if (r.method !== 'GET') return;
  const u = new URL(r.url);
  if (u.origin !== location.origin || !u.pathname.startsWith(new URL(self.registration.scope).pathname)) return;
  // страницу всегда сверяем с сервером (у GitHub Pages кеш браузера на 10 минут), скрипты и картинки берутся как обычно
  const go = r.mode === 'navigate' ? fetch(r.url, {cache: 'no-cache', credentials: 'same-origin'}) : fetch(r);
  e.respondWith(go.then(res => {
    if (res.ok && res.type === 'basic') { const copy = res.clone(); caches.open(CACHE).then(c => c.put(r, copy).then(() => prune(c, u))); }
    return res;
  }).catch(() => caches.match(r, {ignoreSearch: r.mode === 'navigate'}).then(m => m || (r.mode === 'navigate' ? caches.match('./') : undefined)).then(m => m || Response.error())));
});
