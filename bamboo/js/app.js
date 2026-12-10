/* Зов леса: оболочка. Навигация, адреса #/раздел[/параметр], вход по коду, настройки, перерисовка. */
(function(){
const {esc, icon} = B;
const NAV = [
  ['today',''], ['notes','Заметки'], ['calendar','Календарь'], ['board','Доска'],
  ['shad','ШАД']
];
const editing = 'input:not([type=checkbox]):not([type=radio]),textarea,select,[contenteditable=true]';

const desktop = window.ZovDesktop;
if (typeof desktop?.postMessage === 'function') {
  B.openLocalPDF = url => desktop.postMessage(JSON.stringify({op:'openLocalPDF',url}));
  document.addEventListener('click', event => {
    if (!event.isTrusted) return;
    const link = event.target.closest('a[download]');
    if (!link) return;
    const format = /^data:(application\/pdf|application\/octet-stream);base64,([A-Za-z0-9+/=]+)$/i.exec(link.getAttribute('href') || '');
    if (!format || (!/pdf$/i.test(format[1]) && !/\.pdf$/i.test(link.download))) return;
    event.preventDefault();
    desktop.postMessage(JSON.stringify({op:'openPDFAttachment',name:link.download,base64:format[2]}));
  },true);
}

/* ---------- маршрут ---------- */
/* ярлыки Android (долгое нажатие на иконку) и «Поделиться»: открывают быстрый ввод поверх «Сегодня» */
function capture(text){
  B.sheet(`<h2>Новая задача</h2>
    <textarea id="capText" rows="4" placeholder="Сдать лабу пт #физика !1" autofocus>${esc(text || '')}</textarea>
    <p class="hint">${B.quickHint}</p>
    <div class="row end"><button class="btn primary" data-act="capTask">${icon('plus')} Задача</button></div>`);
  setTimeout(() => { const t = B.$('#capText'); if (t){ t.focus(); t.setSelectionRange(t.value.length, t.value.length); } }, 120);
}
B.acts.capTask = () => { const v = B.$('#capText').value.trim(); if (!v) return; const tk = B.addQuick(v.split('\n')[0], {}); B.closeSheet(); if (tk) B.toast('Задача: ' + esc(tk.title)); };
function special(){
  const h = location.hash;
  if (h === '#/new'){ history.replaceState(null, '', '#/today'); B.render(true); capture(''); return true; }
  return false;
}
function shared(){
  const q = new URLSearchParams(location.search);
  if (!q.has('text') && !q.has('title') && !q.has('url')) return;
  const text = [q.get('title'), q.get('text'), q.get('url')].filter(Boolean).filter((x, i, a) => a.indexOf(x) === i).join('\n');
  history.replaceState(null, '', location.pathname + '#/today');
  B.render(true); capture(text);
}

function route(){
  let h = (location.hash || '#/today').replace(/^#\/?/, '').split('/');
  const [page, tab, subtab] = h;
  let target;
  if (page === 'tasks'){
    if (tab === 'shad') target = ['shad'];
    else if (['plan', 'alberts'].includes(tab)) target = ['today'];
    else {
      const mode = tab === 'calendar' ? subtab : tab;
      target = ['calendar', ...(['day', 'week', 'month', 'year'].includes(mode) ? [mode] : [])];
    }
  } else if (page === 'habits' || page === 'sport') target = ['today'];
  else if (page === 'stats') target = ['today', 'stats'];
  else if (page === 'read') target = ['notes'];
  else if (page === 'notes' && tab === 'testing' && !B.notesLibrary?.folder(tab) && !B.notesLibrary?.note(tab)) target = ['notes'];
  else if (page === 'study') target = [tab === 'shad' ? 'shad' : 'today'];
  else if (['forest', 'bamboo'].includes(page) || (page === 'board' && tab === 'focus')) target = ['board'];
  else if (['cal', 'journal', 'think'].includes(page)) target = [page === 'cal' ? 'calendar' : 'today'];
  if (target){
    h = target;
    history.replaceState(null, '', location.pathname + location.search + '#/' + h.join('/'));
  }
  const v = B.views[h[0]] ? h[0] : 'today';
  return {v, arg: h[1] ? decodeURIComponent(h[1]) : ''};
}
let lastKey = '', pending = false;
B.render = force => {
  if (force !== true && B.calendarView?.deferRender()) return;
  const main = document.getElementById('main');
  const r = route(), key = r.v + '/' + r.arg, same = key === lastKey, y = scrollY;
  const view = B.views[r.v];
  if (force !== true && same && r.v === 'notes' && view.refresh?.(r.arg)){
    shell(r);
    return;
  }
  if (!same && r.v === 'today' && lastKey.startsWith('today/') && view.navigate?.(r.arg)) {
    lastKey = key;
    shell(r);
    return;
  }
  const a = document.activeElement;
  if (force === true && a && main.contains(a)) a.blur();
  else if (a && main.contains(a) && a.matches(editing)) { pending = true; return; }
  pending = false;
  const openFolds = same ? new Set([...main.querySelectorAll('details[open][data-fold]')].map(el => el.dataset.fold)) : null;
  B.calendarView?.unmount();
  B.views.board?.unmount();
  if (lastKey.startsWith('notes/')) B.views.notes?.unmount?.();
  try { main.innerHTML = view.render(r.arg); }
  catch (e) { console.error(e); main.innerHTML = `<div class="page"><section class="card"><h2>Что-то сломалось</h2><pre>${esc(e.stack || e)}</pre></section></div>`; }
  if (openFolds?.size) main.querySelectorAll('details[data-fold]').forEach(el => { if (openFolds.has(el.dataset.fold)) el.open = true; });
  if (view.mount) try { view.mount(r.arg); } catch (e) { console.error(e); }
  if (same) scrollTo(0, y); else { scrollTo(0, 0); lastKey = key; }
  shell(r);
};
document.getElementById('main').addEventListener('focusout', () => setTimeout(() => {
  const a = document.activeElement, main = document.getElementById('main');
  if (pending && !(a && main.contains(a) && a.matches(editing))) B.render();
}, 0));
addEventListener('hashchange', () => {
  if (special()) return;
  if (B.sheetOpen()) B.closeSheet();
  const r = route();
  if (r.v !== 'today' || lastKey !== 'today/' + r.arg) B.render(true);
});
B.on('change', () => B.render());
B.on('sync', () => shell(route()));

/* ---------- верхняя строка разделов ---------- */
const nav = document.getElementById('app-tabs');
const navRow = document.getElementById('app-navigation');
const navButton = document.querySelector('.nav-toggle');
const syncLink = document.getElementById('app-sync');
nav.innerHTML = NAV.map(([key,label]) => `<a href="#/${key}">${label}</a>`).join('');
const navLinks = [...nav.querySelectorAll('a')];
const todayTab = navLinks.find(link => link.hash === '#/today');
const spokenDate = new Intl.DateTimeFormat('ru-RU',{dateStyle:'long'});
function updateTodayTab(date = B.today()) {
  if (!todayTab) return;
  const label = B.todayDateLabel(date);
  if (todayTab.textContent !== label) {
    todayTab.textContent = label;
    todayTab.setAttribute('aria-label','Сегодня, ' + spokenDate.format(B.parse(date)));
  }
}
updateTodayTab();
B.on('day-change',updateTodayTab);
const navTools = [...navRow.querySelectorAll('.nav-tool')];
const gear = syncLink.querySelector('[data-nav-gear]');
if (gear) gear.innerHTML = icon('gear');
let currentSection = '';
function revealNavItem() {
  const item = navLinks.find(link => link.hasAttribute('aria-current'));
  if (!item || navRow.hidden) return;
  if (item.offsetLeft < nav.scrollLeft) nav.scrollLeft = item.offsetLeft;
  else if (item.offsetLeft + item.offsetWidth > nav.scrollLeft + nav.clientWidth)
    nav.scrollLeft = item.offsetLeft + item.offsetWidth - nav.clientWidth;
}
B.acts.navToggle = () => {
  navRow.hidden = !navRow.hidden;
  const label = navRow.hidden ? 'Показать разделы' : 'Скрыть разделы';
  navButton.setAttribute('aria-expanded',String(!navRow.hidden));
  navButton.setAttribute('aria-label',label);
  navButton.title = label;
  if (!navRow.hidden) revealNavItem();
};
function shell(r) {
  updateTodayTab();
  document.body.classList.toggle('pl-wide', r.v === 'calendar' && !!B.plWide);
  if (r.v !== currentSection) {
    currentSection = r.v;
    for (const link of [...navLinks,...navTools]) {
      if (link.hash === '#/'+r.v) link.setAttribute('aria-current','page');
      else link.removeAttribute('aria-current');
    }
    revealNavItem();
  }
  syncLink.className = 'nav-tool nav-settings sync ' + B.sync.mode;
  syncLink.title = 'Настройки · ' + B.sync.text;
  syncLink.setAttribute('aria-description', 'Синхронизация · ' + B.sync.text);
}

/* ---------- настройки ---------- */
B.views.settings = {
  title: 'Настройки',
  render(){
    const me = window.BVAUTH && BVAUTH.me;
    const theme = window.ZovTheme?.current();
    return `<div class="page settings-page">
      <header class="page-h"><div><div class="eyebrow">Настройки</div><h1>не хуйня</h1></div><button type="button" class="btn ghost" data-act="settingsKeys">${icon('key')} Горячие клавиши</button></header>
      <div class="cols">
        <div class="col">
          <section class="card">
            <h2>${icon('cloud')}Синхронизация</h2>
            <p><span class="sync ${B.sync.mode}"><i></i>${esc(B.sync.text)}</span></p>
            ${B.cloud ? `<p class="muted">Вход выполнен: ${esc(me ? me.name : '')}. Все записи хранятся в облаке и одинаковы на телефоне и ноутбуке. Копия есть и на устройстве, без интернета всё работает и досылается потом.</p>
              <button class="btn ghost" data-act="logout">${icon('out')} Выйти на этом устройстве</button>`
            : `<p class="muted">Войди по коду учителя. Записи с этого устройства уйдут в облако.</p>
              <div class="add-line"><input id="code" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="T-XXXX-XXXX-XXXX-XXXX" data-enter="login"><button class="btn primary" data-act="login">${icon('key')} Войти</button></div>
              <p class="hint" id="loginMsg" aria-live="polite"></p>`}
          </section>
          ${B.androidReminders?.settings()||''}
          ${B.nativeUpdates?.settings()||''}
        </div>
        <div class="col">
          <section class="card">
            <h2>Оформление</h2>
            <div class="field">
              <label for="app-theme">Тема</label>
              <select id="app-theme" data-in="appTheme">
                <option value="light">Светлая</option>
                <option value="dark" ${theme==='dark'?'selected':''}>Чёрная</option>
                <option value="gray" ${theme==='gray'?'selected':''}>Серая</option>
              </select>
            </div>
          </section>
          <section class="card">
            <h2>${icon('copy')}Резервная копия</h2>
            <p class="muted">Копия всех записей, включая историю и заметки.</p>
            <div class="row"><button class="btn" data-act="export">Скачать копию</button><label class="btn ghost">Загрузить из файла<input type="file" accept="application/json,.json" data-in="import" hidden></label></div>
          </section>
          <section class="card">
            <h2>${icon('leaf')}На телефон</h2>
            <p class="muted">Открой сайт в Safari или Chrome и выбери «На экран Домой» (iPhone) или «Установить приложение» (Android). «не хуйня» откроется как отдельное приложение.</p>
          </section>
        </div>
      </div>
      ${B.keyboardGuide()}
    </div>`;
  }
};
B.inputs.appTheme = (el, event) => {
  if (event.type === 'change') window.ZovTheme?.set(el.value);
};
B.acts.login = async () => {
  const msg = B.$('#loginMsg'); msg.textContent = 'Проверяю…';
  try {
    const r = await BVAUTH.login(B.$('#code').value);
    if (r.role !== 'admin'){ BVAUTH.logout(); msg.textContent = 'Это код ученика. Нужен код учителя.'; return; }
    msg.textContent = 'Готово, подключаюсь к облаку…';
    location.reload();
  } catch (e) { msg.textContent = e.message; }
};
B.acts.logout = async () => {
  if (!(await B.confirm('Выйти на этом устройстве? Записи останутся в облаке, а здесь будут храниться только локально.', 'Выйти'))) return;
  B.acts.androidClearPrivate?.();
  BVAUTH.logout(); location.reload();
};
B.acts.export = async () => {
  const data = JSON.stringify(B.exportAll(), null, 1);
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([data], {type: 'application/json'}));
  a.download = `zov-lesa-${B.today()}.json`; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
};
B.inputs.import = async (el, e) => {
  if (e.type !== 'change' || !el.files[0]) return;
  try {
    const obj = JSON.parse(await el.files[0].text());
    if (!(await B.confirm(`Загрузить ${Object.keys(obj.docs || {}).length + Object.keys(obj.shadMarks || {}).length} записей из файла? Совпадающие записи заменятся.`, 'Загрузить'))) return;
    B.importAll(obj); B.toast('Копия загружена');
  } catch (err) { B.toast(esc(err.message)); }
};

/* ---------- старт ---------- */
B.onReady(() => {
  // один раз: привычки «по разбору до 01:00» (сон, карточки) становятся ручными, их старые серии обнуляются
  const cfg = B.get('cfg') || {};
  if (cfg.migManual){ B.clearUndo(); return; }
  const ids = B.list('h_').filter(h => h.auto === 'night').map(h => h.id);
  ids.forEach(id => { const h = B.get('h_' + id); const x = Object.assign({}, h); delete x.auto; B.put('h_' + id, x, true); });
  if (ids.length) B.dayDates().forEach(d => { const h = B.day(d).h; if (h && ids.some(id => id in h)) B.editDay(d, x => { ids.forEach(id => { delete x.h[id]; }); }, true); });
  B.setCfg({migManual: 1, migNight: 1});
  B.clearUndo();
});
B.render();
B.connect().then(() => {
  B.clearUndo();
  B.render(); if (!special()) shared();
});
if (location.hostname !== 'appassets.androidplatform.net' && 'serviceWorker' in navigator) addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
})();
