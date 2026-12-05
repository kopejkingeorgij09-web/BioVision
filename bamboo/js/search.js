/* Зов леса: поиск по задачам, заметкам, книгам и тренировкам. */
(function(){
const {esc, icon} = B;
let q = '';

function hl(text, words){
  let s = esc(text);
  words.forEach(w => { if (w) s = s.replace(new RegExp('(' + w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')', 'gi'), '<mark>$1</mark>'); });
  return s;
}
/* кусок текста вокруг первого совпадения */
function snip(text, w){
  const t = String(text || ''), i = t.toLowerCase().indexOf(w);
  if (i < 0) return t.slice(0, 140);
  const a = Math.max(0, i - 50), b = Math.min(t.length, i + 90);
  return (a ? '…' : '') + t.slice(a, b) + (b < t.length ? '…' : '');
}
function taskResult(task, words = [], excerpt = ''){
  const project = task.proj && task.proj !== 'inbox' ? ' · ' + esc(B.projName(task.proj)) : '';
  const status = task.done ? 'сделано' : task.due ? B.rel(task.due) : 'без даты';
  return `<button type="button" class="sr" data-act="openTask" data-id="${esc(task.id)}"><b>${hl(task.title, words)}</b><span class="muted">${status}${project}${excerpt ? ' · ' + hl(excerpt, words) : ''}</span></button>`;
}
function undatedTasks(){
  const tasks = B.tasks().filter(task => !task.due)
    .sort((a, b) => Number(!!a.done) - Number(!!b.done) || B.compareTasks(a, b));
  return tasks.length ? `<details data-fold="undated-search"><summary>Задачи без даты <span class="muted">${tasks.length}</span></summary>
    <div class="sr-list">${tasks.map(task => taskResult(task)).join('')}</div></details>` : '';
}
function results(){
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return `<p class="muted">Задачи, заметки, книги, цитаты и тренировки.</p>${undatedTasks()}`;
  const has = text => { const t = String(text || '').toLowerCase(); return words.every(w => t.includes(w)); };
  const groups = [];
  const tasks = B.tasks().filter(t => has(t.title + ' ' + (t.notes || '') + ' ' + (t.subs || []).map(s => s.t).join(' '))).slice(0, 30);
  if (tasks.length) groups.push(['Задачи', 'list', tasks.map(t => taskResult(t, words, t.notes && has(t.notes) ? snip(t.notes, words[0]) : ''))]);
  const notes = [];
  for (const note of B.notesLibrary?.notes() || []){
    const text = note.type === 'text' ? B.notesLibrary.readText?.(note.id)?.text || '' : '';
    if (!has(note.title + ' ' + text)) continue;
    const summary = text && words.some(word => text.toLowerCase().includes(word)) ? hl(snip(text, words[0]), words) : '';
    notes.push(`<a class="sr" href="#/notes/${encodeURIComponent(note.id)}"><b>${hl(note.title, words)}</b>${summary ? `<span class="muted">${summary}</span>` : ''}</a>`);
    if (notes.length === 30) break;
  }
  if (notes.length) groups.push(['Заметки', 'note', notes]);
  const bk = [];
  B.books().forEach(b => {
    if (has(b.title + ' ' + (b.author || ''))) bk.push(`<button class="sr" data-act="bookOpen" data-id="${b.id}"><b>${hl(b.title, words)}</b><span class="muted">${hl(b.author || '', words)}</span></button>`);
    (b.notes || []).forEach(n => { if (has(n.t)) bk.push(`<button class="sr" data-act="bookOpen" data-id="${b.id}"><b>${esc(b.title)}</b><span class="muted">${n.k === 'q' ? 'цитата' : 'мысль'}: ${hl(snip(n.t, words[0]), words)}</span></button>`); });
  });
  if (bk.length) groups.push(['Книги', 'book', bk.slice(0, 30)]);
  const ws = B.workouts().filter(w => has(B.workoutText ? B.workoutText(w) : w.note)).slice(0, 20);
  if (ws.length) groups.push(['Тренировки', 'run', ws.map(w => `<a class="sr" href="#/sport/${encodeURIComponent(w.date)}"><b>${B.fmtW(w.date)}</b><span class="muted">${hl(snip(B.workoutText(w), words[0]), words)}</span></a>`)]);
  if (!groups.length) return '<p class="empty">Ничего не нашлось.</p>';
  return groups.map(([t, ic, rows]) => `<div class="sub-h">${t} <span class="muted">${rows.length}</span></div><div class="sr-list">${rows.join('')}</div>`).join('');
}

B.views.search = {
  title: 'Поиск',
  render(){
    return `<div class="page search-page">
      <header class="page-h"><div><div class="eyebrow">Поиск</div><h1>Найти что угодно</h1></div></header>
      <section class="card">
        <div class="add-line search-line">${icon('search')}<input id="sq" value="${esc(q)}" placeholder="Слово из задачи, заметки, цитаты…" data-in="sq" autocomplete="off" autofocus></div>
        <div id="sres">${results()}</div>
      </section>
    </div>`;
  },
  mount(){ const i = B.$('#sq'); if (i){ i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }
};
let st = 0;
B.inputs.sq = el => { q = el.value; clearTimeout(st); st = setTimeout(() => { const r = B.$('#sres'); if (r) r.innerHTML = results(); }, 120); };
})();
