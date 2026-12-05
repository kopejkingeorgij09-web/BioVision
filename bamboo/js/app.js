/* Зов леса: оболочка. Навигация, адреса #/раздел[/параметр], тема, вход по коду, настройки, перерисовка. */
(function(){
const {esc, icon} = B;
const NAV = [
  ['today', 'Сегодня', 'today'], ['notes', 'Заметки', 'note'], ['calendar', 'Календарь', 'cal'], ['board', 'Доска', 'board'], ['habits', 'Привычки', 'habit'], ['sport', 'Тренировки', 'run'], ['stats', 'Итоги', 'chart'],
  ['read', 'Чтение', 'book'],
  ['search', 'Поиск', 'search'], ['settings', 'Настройки', 'gear']
];
const FOOT = ['search', 'settings'];
const BOTTOM = ['today', 'notes', 'calendar', 'board', 'habits'];
const editing = 'input:not([type=checkbox]):not([type=radio]),textarea,select,[contenteditable=true]';

/* ---------- тема ---------- */
const LS_THEME = 'bamboo-theme';
function applyTheme(){
  let t = 'auto'; try { t = localStorage.getItem(LS_THEME) || 'auto'; } catch (e) {}
  if (t === 'sakura'){ t = 'light'; try { localStorage.setItem(LS_THEME, t); } catch (e) {} }
  if (t === 'auto') document.documentElement.removeAttribute('data-theme'); else document.documentElement.setAttribute('data-theme', t);
  const dark = t === 'dark' || t === 'night' || (t === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
  const m = document.querySelector('meta[name=theme-color]'); if (m) m.content = t === 'night' ? '#0B1A14' : t === 'day' ? '#EAF0E4' : dark ? '#151A14' : '#F4EFE4';
}
applyTheme();
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { applyTheme(); if (B.render) B.render(); });
const THEMES = [['light', 'Бумага', '#F4EFE4'], ['dark', 'Тёмная', '#1B211A'], ['night', 'Ночной лес', '#123024'], ['day', 'Лесной день', '#C9D9BE'], ['auto', 'Как в системе', '']];
const curTheme = () => { try { return localStorage.getItem(LS_THEME) || 'auto'; } catch (e) { return 'auto'; } };
const isDark = () => { const t = curTheme(); return t === 'dark' || t === 'night' || (t === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches); };
const setTheme = v => { try { localStorage.setItem(LS_THEME, v); } catch (e) {} applyTheme(); B.render(); };
B.acts.theme = el => { setTheme(el.dataset.v); B.$$('.swatches .sw').forEach(x => x.classList.toggle('on', x.dataset.v === el.dataset.v)); };
/* кнопка в шапке: по кругу Бумага → Тёмная → Ночной лес → Лесной день → как в системе */
B.acts.themeNext = () => {
  const i = THEMES.findIndex(x => x[0] === curTheme()), n = THEMES[(i + 1) % THEMES.length];
  setTheme(n[0]); B.toast(`Тема: ${n[1]}`, 1200);
};
const swatches = () => `<div class="swatches" role="group" aria-label="Тема">${THEMES.map(([k, l, c]) => `<button class="sw ${curTheme() === k ? 'on' : ''} ${k === 'auto' ? 'auto' : ''}" data-act="theme" data-v="${k}" title="${l}" aria-label="${l}" style="${c ? '--sw:' + c : ''}"></button>`).join('')}</div>`;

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
    if (['shad', 'plan', 'alberts'].includes(tab)) target = ['study', tab === 'plan' ? 'shad' : tab];
    else {
      const mode = tab === 'calendar' ? subtab : tab;
      target = ['calendar', ...(['day', 'week', 'month', 'year'].includes(mode) ? [mode] : [])];
    }
  } else if (['forest', 'bamboo'].includes(page)) target = ['board', 'focus', 'studio'];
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
  const room = same && key==='board/focus' && main.querySelector('.focus-room');
  if (room){
    B.focus.refresh(room);
    shell(r);
    return;
  }
  if (force !== true && same && r.v === 'notes' && view.refresh?.(r.arg)){
    shell(r);
    return;
  }
  const a = document.activeElement;
  if (force === true && a && main.contains(a)) a.blur();
  else if (a && main.contains(a) && a.matches(editing)) { pending = true; return; }
  pending = false;
  const openFolds = same ? new Set([...main.querySelectorAll('details[open][data-fold]')].map(el => el.dataset.fold)) : null;
  B.focus?.unmountGrove?.();
  B.calendarView?.unmount();
  B.views.board?.unmount();
  B.views.sport?.unmount();
  if (lastKey.startsWith('notes/')) B.views.notes?.unmount?.();
  try { main.innerHTML = view.render(r.arg); }
  catch (e) { console.error(e); main.innerHTML = `<div class="page"><section class="card"><h2>Что-то сломалось</h2><pre>${esc(e.stack || e)}</pre></section></div>`; }
  if (openFolds?.size) main.querySelectorAll('details[data-fold]').forEach(el => { if (openFolds.has(el.dataset.fold)) el.open = true; });
  if (view.mount) try { view.mount(r.arg); } catch (e) { console.error(e); }
  if (key === 'board/focus') B.focus?.mountGrove?.();
  if (same) scrollTo(0, y); else { scrollTo(0, 0); lastKey = key; }
  shell(r);
};
document.getElementById('main').addEventListener('focusout', () => setTimeout(() => {
  const a = document.activeElement, main = document.getElementById('main');
  if (pending && !(a && main.contains(a) && a.matches(editing))) B.render();
}, 0));
addEventListener('hashchange', () => { if (special()) return; if (B.sheetOpen()) B.closeSheet(); B.render(true); });
B.on('change', () => B.render());
B.on('sync', () => shell(route()));

/* ---------- каркас: боковая панель, нижнее меню, шапка ---------- */
function shell(r){
  if (r.v === 'study') r = {v: 'today'};
  document.body.classList.toggle('pl-wide', r.v === 'calendar' && !!B.plWide);
  const c = B.calc();
  const sections = NAV.filter(n => BOTTOM.includes(n[0]));
  const more = !BOTTOM.includes(r.v);
  const side = document.getElementById('side');
  side.innerHTML = `<a class="brand" href="#/today">${icon('tree')}<span><b>Зов леса</b><small>уровень ${c.level} · ${B.num(c.into)} / ${B.num(c.need)} XP</small></span></a>
    <nav>${sections.map(([k, l, ic]) => `<a class="nav-i ${r.v === k ? 'on' : ''}" href="#/${k}">${icon(ic)}<span>${l}</span></a>`).join('')}
      <button type="button" class="nav-i nav-more ${more && !FOOT.includes(r.v) ? 'on' : ''}" data-act="more" aria-haspopup="dialog">${icon('more')}<span>Ещё</span></button></nav>
    <div class="side-foot">
      ${swatches()}
      <div class="row">${FOOT.map(k => { const n = NAV.find(x => x[0] === k); return `<a class="nav-i sm ${r.v === k ? 'on' : ''}" href="#/${k}" title="${n[1]}">${icon(n[2])}<span>${n[1]}</span></a>`; }).join('')}</div>
      <span class="sync ${B.sync.mode}"><i></i>${esc(B.sync.text)}</span>
    </div>`;
  document.getElementById('bottom').innerHTML = sections.map(([k, l, ic]) => `<a class="bn ${r.v === k ? 'on' : ''}" href="#/${k}">${icon(ic)}<span>${l}</span></a>`).join('')
    + `<button class="bn ${more ? 'on' : ''}" data-act="more">${icon('more')}<span>${more ? (NAV.find(x => x[0] === r.v) || [0, 'Ещё'])[1] : 'Ещё'}</span></button>`;
  const tb = document.getElementById('topbar');
  tb.querySelector('.tb-lvl').innerHTML = `<b>${c.level}</b><small>ур.</small>`;
  tb.querySelector('.tb-sync').className = 'tb-sync sync ' + B.sync.mode;
  tb.querySelector('.tb-sync').title = B.sync.text;
  const th = tb.querySelector('.tb-theme'); if (th) th.innerHTML = icon(isDark() ? 'sun' : 'moon');
}
B.acts.more = () => B.sheet(`<h2>Разделы</h2><div class="more-grid">${NAV.filter(n => !BOTTOM.includes(n[0])).map(([k, l, ic]) => `<a class="more-i" href="#/${k}">${icon(ic)}<span>${l}</span></a>`).join('')}</div>
  <div class="sub-h">Тема</div>${swatches()}`);

/* ---------- настройки ---------- */
B.views.settings = {
  title: 'Настройки',
  render(){
    const cfg = B.cfg(), me = window.BVAUTH && BVAUTH.me;
    let theme = 'auto'; try { theme = localStorage.getItem(LS_THEME) || 'auto'; } catch (e) {}
    return `<div class="page settings-page">
      <header class="page-h"><div><div class="eyebrow">Настройки</div><h1>Зов леса</h1></div><button type="button" class="btn ghost" data-act="settingsKeys">${icon('key')} Горячие клавиши</button></header>
      <div class="cols">
        <div class="col">
          <section class="card">
            <h2>${icon('cloud')}Синхронизация</h2>
            <p><span class="sync ${B.sync.mode}"><i></i>${esc(B.sync.text)}</span></p>
            ${B.cloud ? `<p class="muted">Вход выполнен: ${esc(me ? me.name : '')}. Все записи хранятся в облаке и одинаковы на телефоне и ноутбуке. Копия есть и на устройстве, без интернета всё работает и досылается потом.</p>
              <button class="btn ghost" data-act="logout">${icon('out')} Выйти на этом устройстве</button>`
            : `<p class="muted">Войди тем же кодом учителя, что и в трекере ШАДа. Записи с этого устройства уйдут в облако.</p>
              <div class="add-line"><input id="code" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="T-XXXX-XXXX-XXXX-XXXX" data-enter="login"><button class="btn primary" data-act="login">${icon('key')} Войти</button></div>
              <p class="hint" id="loginMsg" aria-live="polite"></p>`}
          </section>
          ${B.androidReminders?.settings()||''}
          ${B.nativeUpdates?.settings()||''}
          <section class="card">
            <h2>${icon('sun')}Тема</h2>
            <div class="toggle wide themes">${THEMES.map(([k, l]) => `<button class="${theme === k ? 'on' : ''}" data-act="theme" data-v="${k}">${l}</button>`).join('')}</div>
            <p class="hint">Быстро сменить тему можно кнопкой ${isDark() ? 'с солнцем' : 'с луной'} в шапке на телефоне или кружками внизу боковой панели на компьютере.</p>
          </section>
          <section class="card">
            <h2>${icon('star')}Цели</h2>
            <div class="ed-grid">
              <label>Чтение, мин в день<input type="number" min="5" max="600" value="${cfg.readGoal}" data-in="cfgNum" data-k="readGoal"></label>
              <label>Тренировок в неделю<input type="number" min="1" max="14" value="${cfg.sportGoal}" data-in="cfgNum" data-k="sportGoal"></label>
            </div>
            <p class="hint">Цель по минутам относится к обычному чтению. «Молбио» отмечается по продвижению в Альбертсе. Отсчёт опыта идёт с ${B.fmt(cfg.start)}.</p>
          </section>
        </div>
        <div class="col">
          <section class="card">
            <h2>${icon('copy')}Резервная копия</h2>
            <p class="muted">Задачи, доска дел, привычки, книги, тренировки, стадии и назначенные даты ШАД.</p>
            <div class="row"><button class="btn" data-act="export">Скачать копию</button><label class="btn ghost">Загрузить из файла<input type="file" accept="application/json,.json" data-in="import" hidden></label></div>
          </section>
          <section class="card">
            <h2>${icon('chart')}ШАД</h2>
            <p class="muted">Вебы и ДЗ берутся из плана трекера ШАДа${B.shad.plan.length ? ` (${B.shad.plan.length} вебов)` : ''}, отметки общие: поставил стадию здесь, она видна и там.</p>
            <a class="btn ghost" href="../shad/">Открыть трекер ШАДа</a>
          </section>
          <section class="card">
            <h2>${icon('leaf')}На телефон</h2>
            <p class="muted">Открой сайт в Safari или Chrome и выбери «На экран Домой» (iPhone) или «Установить приложение» (Android). Зов леса откроется как отдельное приложение.</p>
          </section>
        </div>
      </div>
      ${B.keyboardGuide()}
    </div>`;
  }
};
B.inputs.cfgNum = (el, e) => {
  if (e.type !== 'change') return;
  const v = +el.value; if (!v) return;
  B.setCfg({[el.dataset.k]: v});
  if (el.dataset.k === 'readGoal'){ const h = B.get('h_read'); if (h && h.auto === 'read') B.put('h_read', Object.assign({}, h, {min: v})); }
  if (el.dataset.k === 'sportGoal'){ const h = B.get('h_sport'); if (h) B.put('h_sport', Object.assign({}, h, {target: v})); }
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
    if (!(await B.confirm(`Загрузить ${Object.keys(obj.docs || {}).length} записей и ${Object.keys(obj.shadMarks || {}).length} отметок ШАД из файла? Совпадающие записи заменятся.`, 'Загрузить'))) return;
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
/* новый день наступает в 4 утра: перерисовать, если вкладка висела открытой */
let lastDay = B.today();
setInterval(() => { if (B.today() !== lastDay){ lastDay = B.today(); B.render(); } }, 60000);
})();
