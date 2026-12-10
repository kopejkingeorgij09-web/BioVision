/* Зов леса: ядро.
   Даты, хранилище с синхронизацией (Supabase через ../bioviz/x/cloud.js, коллекция 'bamboo'),
   расчёт опыта и уровня из записей пользователя и архива прежних начислений. */
(function(){
const B = window.B = {};

/* ---------- мелочи ---------- */
const pad = n => String(n).padStart(2, '0');
B.pad = pad;
B.esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
B.uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
B.clamp = (x, a, b) => Math.max(a, Math.min(b, x));
B.plural = (n, one, few, many) => {
  const a = Math.abs(n) % 100, b = a % 10;
  if (a > 10 && a < 20) return many;
  if (b === 1) return one;
  if (b > 1 && b < 5) return few;
  return many;
};
B.num = (x, d = 0) => Number(x).toLocaleString('ru-RU', {maximumFractionDigits: d, minimumFractionDigits: 0});

/* ---------- даты ---------- */
const LEGACY_DAY_SHIFT=4*3600e3, civilKey='bamboo-civil-day-from', civilPrefix='civilDay_';
let localCivilFrom=readLocal(civilKey);
if(!Number.isFinite(localCivilFrom) || localCivilFrom<=0){
  localCivilFrom=Date.now();
  rememberLocal(civilKey,localCivilFrom);
}
let civilFrom=localCivilFrom;
B.ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const legacyDayOf=ts=>B.ymd(new Date(ts-LEGACY_DAY_SHIFT));
B.dayOf = ts => ts<civilFrom ? legacyDayOf(ts) : B.ymd(new Date(Number(ts)));
B.today = () => B.ymd(new Date(Date.now()));
B.todayDateLabel=(date=B.today())=>date.slice(8)+'.'+date.slice(5,7)+'.'+date.slice(2,4);
B.parse = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d, 12); };
B.add = (s, k) => { const d = B.parse(s); d.setDate(d.getDate() + k); return B.ymd(d); };
B.diff = (a, b) => Math.round((B.parse(b) - B.parse(a)) / 864e5);   // b − a в днях
B.addMonth = (date, count) => {
  const current = B.parse(date), next = new Date(current.getFullYear(), current.getMonth() + count, 1, 12);
  const last = new Date(next.getFullYear(), next.getMonth() + 1, 0, 12).getDate();
  next.setDate(Math.min(current.getDate(), last));
  return B.ymd(next);
};
B.wd = s => (B.parse(s).getDay() + 6) % 7;                          // 0 = понедельник
B.weekStart = s => B.add(s, -B.wd(s));
B.MON = ['янв','фев','мар','апр','мая','июн','июл','авг','сен','окт','ноя','дек'];
B.MONG = ['января','февраля','марта','апреля','мая','июня','июля','августа','сентября','октября','ноября','декабря'];
B.MONF = ['Январь','Февраль','Март','Апрель','Май','Июнь','Июль','Август','Сентябрь','Октябрь','Ноябрь','Декабрь'];
B.WD = ['пн','вт','ср','чт','пт','сб','вс'];
B.WDF = ['понедельник','вторник','среда','четверг','пятница','суббота','воскресенье'];
B.fmt = s => { const d = B.parse(s); return `${d.getDate()} ${B.MONG[d.getMonth()]}`; };
B.fmtS = s => { const d = B.parse(s); return `${d.getDate()} ${B.MON[d.getMonth()]}`; };
B.fmtW = s => `${B.WD[B.wd(s)]}, ${B.fmtS(s)}`;
B.rel = s => {
  if (!s) return '';
  const k = B.diff(B.today(), s);
  if (k === 0) return 'сегодня';
  if (k === 1) return 'завтра';
  if (k === -1) return 'вчера';
  if (k > 1 && k < 7) return B.WDF[B.wd(s)];
  return B.fmtS(s);
};
B.hm = ts => { const d = new Date(ts); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
B.mins = m => m < 60 ? `${m} мин` : `${Math.floor(m / 60)} ч${m % 60 ? ' ' + (m % 60) + ' мин' : ''}`;

/* ---------- хранилище ----------
   Все записи лежат документами в одной коллекции: cfg, p_<id> проекты, t_<id> задачи, h_<id> привычки,
   d_<дата> день (план, привычки, чтение, разбор, мысли), b_<id> книги, w_<id> тренировки.
   Копия всегда есть в localStorage. Изменения помечаются «грязными» и уходят в облако, пока не дойдут. */
const LS_DOCS = 'bamboo-docs', LS_DIRTY = 'bamboo-dirty';
let docs = {}, dirty = {}, db = null, firstSnap = false, isReady = false;
B.ver = 0;
let calcVer = 0;
const affectsCalc = id => id === 'cfg' || id.startsWith('t_') || id.startsWith('h_') || id.startsWith('w_') || id.startsWith('d_') || id.startsWith('daynote_') || id.startsWith('study_alberts') || id.startsWith('legacyXp_') || !id.includes('_');
try { docs = JSON.parse(localStorage.getItem(LS_DOCS) || '{}') || {}; } catch (e) { docs = {}; }
try { dirty = JSON.parse(localStorage.getItem(LS_DIRTY) || '{}') || {}; } catch (e) { dirty = {}; }
let lsT;
function persistLocal(){
  try { localStorage.setItem(LS_DOCS, JSON.stringify(docs)); localStorage.setItem(LS_DIRTY, JSON.stringify(dirty)); B.lsFull=false; }
  catch(e){if(!B.lsFull&&B.toast)B.toast('Память браузера заполнена. Войди в облако или освободи место.',8000);B.lsFull=true;}
  return !B.lsFull;
}
B.persistLocal = persistLocal;
function lsSave(){clearTimeout(lsT);lsT=setTimeout(persistLocal,120);}
addEventListener('pagehide',persistLocal);
document.addEventListener('visibilitychange',()=>{if(document.hidden)persistLocal();});
B.lsSize = () => JSON.stringify(docs).length;
B.sync = {mode: 'local', text: 'Только на этом устройстве'};
let documentSync = B.sync;
function refreshSync(){
  B.sync = documentSync.mode === 'cloud' && Object.keys(dirty).length
    ? {mode:'pending',text:'Отправляю изменения в облако…'} : documentSync;
  B.emit('sync');
}
function setSync(mode, text){ documentSync = {mode, text}; refreshSync(); }

const subs = {};
B.on = (ev, fn) => { (subs[ev] = subs[ev] || []).push(fn); };
B.onReady = fn => { if (isReady) fn(); else B.on('ready', fn); };
B.emit = (ev, x) => (subs[ev] || []).forEach(f => { try { f(x); } catch (e) { console.error(e); } });
let raf = 0;
function changed(){ B.ver++; calcVer++; if (!raf) raf = requestAnimationFrame(() => { raf = 0; B.emit('change'); }); }
B.changed = changed;

B.get = id => docs[id];
B.list = prefix => { const out = []; for (const k in docs) if (k.startsWith(prefix)) out.push(docs[k]); return out; };
function civilMarkers(){
  return B.list(civilPrefix).map(row=>row?.at).filter(at=>Number.isFinite(at) && at>0);
}
function useCivilMarkers(){
  civilFrom=Math.min(localCivilFrom,...civilMarkers());
}
useCivilMarkers();
let currentDay=B.today(), dayTimer;
function refreshDayClock(){
  clearTimeout(dayTimer);
  const now=Date.now(), date=B.ymd(new Date(now)), boundary=new Date(now);
  boundary.setHours(24,0,0,0);
  dayTimer=setTimeout(refreshDayClock,Math.max(1,+boundary-now));
  if(date===currentDay)return;
  currentDay=date;
  B.emit('day-change',date);
}
addEventListener('focus',refreshDayClock);
addEventListener('zov-clock-resume',refreshDayClock);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)refreshDayClock();});
refreshDayClock();

/* put(id, null) удаляет. quiet: не перерисовывать (для полей, куда сейчас печатают) */
/* ---------- отмена и повтор (Cmd+Z / Cmd+Shift+Z) ----------
   Каждая запись помнит, каким документ был до и после. Изменения, сделанные подряд за 0,8 с, отменяются одним шагом. */
const undoSt = [], redoSt = [];
let replaying = false, lastRec = 0, activeStep = null;
function record(key, before, after){
  if (replaying) return;
  const now = Date.now(), cl = v => v == null ? null : JSON.parse(JSON.stringify(v));
  let e = activeStep ? activeStep.entry : undoSt[undoSt.length - 1];
  if (!e || (!activeStep && now - lastRec > 800)){
    e = {items: {}};
    if (activeStep) activeStep.entry = e;
    undoSt.push(e);
    if (undoSt.length > 100) undoSt.shift();
  }
  if (!(key in e.items)) e.items[key] = {before: cl(before)};
  e.items[key].after = cl(after);
  lastRec = now; redoSt.length = 0;
}
B.historyStep = (fn, onStep) => {
  if (activeStep) return fn();
  activeStep = {};
  try { return fn(); }
  finally {
    const entry = activeStep.entry;
    activeStep = null;
    if (entry){
      lastRec = 0;
      onStep?.(() => undoEntry(entry));
    }
  }
};
function replay(e, which){
  replaying = true;
  try {
    for (const k in e.items){
      const v = e.items[k][which];
      B.put(k, v == null ? null : JSON.parse(JSON.stringify(v)));
    }
  } finally { replaying = false; }
}
function matchesHistory(a, b){
  if (a === b || a == null && b == null) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a).filter(k => Array.isArray(a) || a[k] !== undefined);
  return keys.length === Object.keys(b).length && keys.every(k => Object.hasOwn(b, k) && matchesHistory(a[k], b[k]));
}
function undoEntry(entry){
  const index = undoSt.indexOf(entry);
  if (index < 0) return false;
  const keys = Object.keys(entry.items);
  if (undoSt.slice(index + 1).some(step => keys.some(k => k in step.items))) return false;
  if (!keys.every(k => matchesHistory(docs[k],entry.items[k].after))) return false;
  undoSt.splice(index, 1);
  replay(entry, 'before');
  redoSt.push(entry);
  lastRec = 0;
  return true;
}
B.undo = () => { const e = undoSt.pop(); if (!e) return false; replay(e, 'before'); redoSt.push(e); lastRec = 0; return true; };
B.redo = () => { const e = redoSt.pop(); if (!e) return false; replay(e, 'after'); undoSt.push(e); lastRec = 0; return true; };
B.clearUndo = () => { undoSt.length = 0; redoSt.length = 0; };

let importing=false;
B.put = (id, data, quiet, journal = false) => {
  const before = docs[id];
  if(!journal && !replaying && !importing) B.mainTaskHistory?.onWrite(id,before,data);
  if (id !== 'cfg' && !journal) record(id, docs[id], data);
  if (data == null) delete docs[id];
  else { if (data._seed) delete data._seed; docs[id] = data; }
  dirty[id] = (dirty[id] || 0) + 1;
  if (!journal) B.boardData?.track(id, before, data);
  lsSave(); schedule(id);
  if (db && B.sync.mode === 'cloud') refreshSync();
  if (quiet){ B.ver++; if (affectsCalc(id)) calcVer++; } else changed();
};

const timers = {}, sending = {};
function schedule(id){ if (!db) return; clearTimeout(timers[id]); timers[id] = setTimeout(() => flush(id), 600); }
async function flush(id){
  if (!db || !dirty[id]) return;
  if (sending[id]) { schedule(id); return; }
  sending[id] = true;
  const v = dirty[id], data = docs[id];
  try {
    if (data == null) await db.doc('bamboo/' + id).delete();
    else await db.doc('bamboo/' + id).set(data);
    if (dirty[id] === v) delete dirty[id];
    lsSave();
    if (!Object.keys(dirty).length) setSync('cloud', 'Сохранено в облаке');
  } catch (e) {
    setSync('error', navigator.onLine ? 'Облако не ответило, копия на устройстве' : 'Нет интернета, копия на устройстве');
    clearTimeout(timers[id]); timers[id] = setTimeout(() => flush(id), 15000);
  } finally { sending[id] = false; }
}
function flushAll(){ Object.keys(dirty).forEach(flush); }
addEventListener('online', flushAll);

function onRemote(snap){
  const seen = new Set(); let ch = false;
  for (const d of snap.docs){
    seen.add(d.id);
    // нетронутая заготовка этого устройства уступает тому, что уже есть в облаке
    if (dirty[d.id] && !firstSnap && docs[d.id] && docs[d.id]._seed) delete dirty[d.id];
    if (dirty[d.id]) continue;
    const v = d.data();
    if (JSON.stringify(docs[d.id]) !== JSON.stringify(v)) { docs[d.id] = v; ch = true; }
  }
  for (const id of Object.keys(docs)) if (!seen.has(id) && !dirty[id]) { delete docs[id]; ch = true; }
  useCivilMarkers();
  if (!firstSnap){
    firstSnap=true;
    if (!docs.cfg) seed();
    if(!civilMarkers().length)B.put(civilPrefix+legacySource.id,{at:localCivilFrom},true,true);
    archiveWorkoutXp(true);
    flushAll();
    if (!isReady){ isReady = true; B.emit('ready'); }
  }
  setSync('cloud', Object.keys(dirty).length ? 'Отправляю в облако…' : 'Синхронизировано, видно на всех устройствах');
  if (ch){ lsSave(); changed(); }
  archiveLegacyXp();
}

/* ---------- заготовка при первом запуске ---------- */
function seed(){
  const t = B.today();
  const mk = (id, data) => { if (!docs[id]) { docs[id] = Object.assign({_seed: true}, data); dirty[id] = 1; } };
  mk('cfg', {start: t, readGoal: 30});
  mk('p_inbox', {id: 'inbox', name: 'Входящие', color: 'ink', order: 0});
  mk('p_uni', {id: 'uni', name: 'Вуз', color: 'blue', order: 1});
  mk('p_phys', {id: 'phys', name: 'Физика', parent: 'uni', color: 'blue', order: 2});
  mk('p_chem', {id: 'chem', name: 'Химия', parent: 'uni', color: 'teal', order: 3});
  mk('p_life', {id: 'life', name: 'Личное', color: 'amber', order: 5});
  mk('h_read', {id: 'read', name: 'Чтение', icon: 'book', kind: 'daily', auto: 'read', min: 30, order: 0, created: t});
  mk('h_sleep', {id: 'sleep', name: 'Сон до 00:00', icon: 'moon', kind: 'daily', order: 2, created: t});
  lsSave(); changed();
  if (db) flushAll();
}

/* Recover the old XP and viewing history once. Archive documents record
   evidence by topic so simultaneous upgrades can never count a topic twice. */
const legacyXpPrefix='legacyXp_', legacyLocalKey='bamboo-legacy-xp-source', legacyImportKey='bamboo-legacy-xp-import';
const legacyStageXP=[0,5,20,50,60];
function readLocal(key){
  try { return JSON.parse(localStorage.getItem(key) || 'null'); }
  catch { return null; }
}
function rememberLocal(key,value){
  try { localStorage.setItem(key,JSON.stringify(value)); } catch {}
}
function captureLegacy(){
  const saved=readLocal(legacyLocalKey);
  if(saved?.id && Number.isFinite(saved.at) && saved.marks && saved.pending)return saved;
  const stages=marks=>Object.fromEntries(Object.entries(marks || {}).filter(([,mark])=>mark)
    .map(([n,mark])=>[n,{s:mark.s,at:mark.at}]));
  const source={
    id:window.crypto?.randomUUID?.() || B.uid(),
    at:saved?.at || Date.now(),
    marks:stages(saved?.marks || readLocal('shad-track-progress')),
    pending:stages(saved?.pending || readLocal('bamboo-shad-pending'))
  };
  rememberLocal(legacyLocalKey,source);
  return source;
}
const legacySource=captureLegacy();
function byId(rows){
  return Object.fromEntries(rows.filter(row=>/^w[0-9]+$/.test(row.id)).map(row=>[Number(row.id.slice(1)),row.data]));
}
function knownAt(at,cutoff){
  return Number.isFinite(at) && at>0 && at<=cutoff;
}
function legacySnapshot(at,marks,bonuses={}){
  const entries={}, credits={};
  for(const [id,mark] of Object.entries(marks)){
    if(!/^[1-9]\d*$/.test(id) || !Number.isInteger(mark?.s) || mark.s<0 || mark.s>4)continue;
    const timestamp=+mark.at||0;
    if(timestamp && !knownAt(timestamp,at))continue;
    entries[id]={s:mark.s,at:timestamp};
  }
  for(const [id,bonus] of Object.entries(bonuses)){
    if(/^[1-9]\d*$/.test(id) && knownAt(+bonus?.at,at) && Number.isFinite(+bonus.b) && +bonus.b>0)
      credits[id]={b:+bonus.b,at:+bonus.at};
  }
  return {at,entries,credits};
}
let localLegacy=readLocal(legacyImportKey) ||
  legacySnapshot(legacySource.at,{...legacySource.marks,...legacySource.pending});
let legacyReading=false, archiveMemoVersion=-1, archiveMemo;
function confirmedLegacy(){
  return B.list(legacyXpPrefix).filter(row=>Number.isFinite(row?.at) && row.entries && row.credits);
}
function readLegacy(){
  if(archiveMemoVersion===B.ver)return archiveMemo;
  const confirmed=confirmedLegacy(), copies=confirmed.length?confirmed:[localLegacy];
  const cutoff=Math.min(...copies.map(row=>row.at)), stages=new Map(), bonuses=new Map(), days={}, progress={};
  for(const copy of copies){
    for(const [id,mark] of Object.entries(copy.entries)){
      if(!mark || (mark.at!==0 && !knownAt(mark.at,cutoff)))continue;
      const previous=stages.get(id);
      if(!previous || mark.at>previous.at || (mark.at===previous.at && mark.s>previous.s))stages.set(id,mark);
    }
    for(const [id,bonus] of Object.entries(copy.credits)){
      if(!knownAt(bonus?.at,cutoff))continue;
      const previous=bonuses.get(id);
      if(!previous || bonus.at>previous.at || (bonus.at===previous.at && bonus.b>previous.b))bonuses.set(id,bonus);
    }
  }
  function add(timestamp,points){
    if(!knownAt(timestamp,cutoff) || !Number.isFinite(points) || points<=0)return;
    const day=B.dayOf(timestamp);
    days[day]=(days[day] || 0)+points;
  }
  for(const [id,mark] of stages){
    if(mark.s>=2)progress[id]={watched:true,homework:mark.s>=3};
    add(mark.at,legacyStageXP[mark.s]);
    const bonus=bonuses.get(id);
    if(mark.s>=3 && bonus)add(bonus.at,bonus.b);
  }
  archiveMemoVersion=B.ver;
  archiveMemo={days,progress};
  return archiveMemo;
}
B.legacyShadProgress=n=>readLegacy().progress[n];
async function archiveLegacyXp(){
  if(legacyReading || !db || !firstSnap || confirmedLegacy().length)return;
  legacyReading=true;
  try {
    const [stageRows,bonusRows]=await Promise.all([db.collection('shad').list(),db.collection('shadx').list()]);
    const {at,pending}=legacySource, marks={...localLegacy.entries,...legacySource.marks};
    const logs=B.list('shadlog_');
    for(const entry of logs){
      if(knownAt(entry?.at,at) && entry.at>+(marks[entry.n]?.at || 0))
        marks[entry.n]={s:entry.after,at:entry.at};
    }
    for(const [id,mark] of Object.entries(byId(stageRows))){
      if(knownAt(+mark?.at,at) || (!mark?.at && !marks[id] && mark?.s>=2))marks[id]=mark;
    }
    // A competing snapshot can arrive while these reads are in flight.
    // Unique document ids also protect two clients that save on the same tick.
    if(!confirmedLegacy().length){
      const snapshot=legacySnapshot(at,{...marks,...pending},byId(bonusRows));
      B.put(legacyXpPrefix+legacySource.id,snapshot,false,true);
    }
  } catch {
    // The local snapshot remains usable until the next successful connection.
  } finally { legacyReading=false; }
}
const isBundled = () => Boolean(window.ZOV_BUNDLED) || ['appassets.androidplatform.net', '127.0.0.1:49191'].includes(location.host);
/* лента с «Фагов» (коллекция 'phx', пишет сервер, см. supabase/migrations/20261104c_phagi_bamboo_bridge.sql):
   ev_<id> занятия (в «Зове леса» не показываются), dl_<id> сроки ДЗ, day_<дата> что было на Фагах за день */
B.phx = {ev: {}, dl: {}, day: {}};
B.PHAGI = !isBundled() && /^https?:$/.test(location.protocol) ? '../phagi/' : 'https://kopejkingeorgij09-web.github.io/BioVision/phagi/';
B.phagiLink = params => B.PHAGI + '?' + new URLSearchParams({...params, from:'forest', back:location.hash || '#/today'});
B.phagiTask = (id,day) => B.phagiLink({task:id, role:'student', ...(day?{backDay:day}:{})});
function onPhx(snap){
  const m = {ev: {}, dl: {}, day: {}};
  snap.docs.forEach(d => { const i = d.id.indexOf('_'), k = d.id.slice(0, i), id = d.id.slice(i + 1); if (m[k]) m[k][id] = Object.assign({id}, d.data() || {}); });
  if (JSON.stringify(m) !== JSON.stringify(B.phx)){ B.phx = m; changed(); }
}
/* сроки ДЗ с Фагов на день. Занятия (ev_) в планер не берём: они часто меняются, их держат только на Фагах (просьба Георгия 4.11.2026) */
B.phagiPlanDate = x => {
  const plan=B.get('phplan_'+x.id);
  return plan?.original===x.due && plan?.due ? plan.due : x.due;
};
B.phxOn = date => {
  const out = [];
  for (const id in B.phx.dl){
    const x=B.phx.dl[id];
    if(!x.shad && B.phagiPlanDate(x)===date)out.push({k:'dl',id,t:x.title,done:!!x.done,checked:!!x.checked});
  }
  return out;
};
B.phxDay = date => B.phx.day[date] || null;
/* ---------- подключение ---------- */
let connecting = false;
B.connect = async (retry = false) => {
  if (db || connecting) return;
  connecting = true;
  const me = window.BVAUTH ? await (retry ? BVAUTH.restore() : BVAUTH.ready) : null;
  if (me && me.role === 'admin' && window.claude){
    try { db = await window.claude.use('db'); } catch (e) { db = null; }
  }
  connecting = false;
  B.cloud = !!db;
  if (db){
    setSync('cloud', 'Синхронизирую…');
    db.collection('bamboo').onSnapshot(onRemote, () => setSync('error', navigator.onLine ? 'Облако не ответило, копия на устройстве' : 'Нет интернета, копия на устройстве'));
    db.collection('phx').onSnapshot(onPhx, () => {});
  } else {
    if (!docs.cfg) seed();
    archiveWorkoutXp(false);
    let had = ''; try { had = localStorage.getItem('bv_code') || ''; } catch (e) {}
    setSync(had ? 'error' : 'local', had ? 'Нет связи с облаком, записи пока только здесь' : 'Только на этом устройстве · войди кодом для синхронизации');
    if (!isReady){ isReady = true; B.emit('ready'); }
    changed();
  }
};
let lastRefresh = 0;
function refreshCloud(){
  if (Date.now() - lastRefresh < 1800) return;
  lastRefresh = Date.now();
  if (db){ archiveLegacyXp(); dispatchEvent(new Event('bv-cloud-write')); }
  else if (localStorage.getItem('bv_code')) B.connect(true);
}
addEventListener('online', refreshCloud);
document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshCloud(); });

B.exportAll = () => ({
  app:'bamboo',at:new Date().toISOString(),docs:{...docs},version:2,civilDayFrom:civilFrom,
  ...(localWorkoutXp && !docs[workoutXpKey]?{workoutXpPending:localWorkoutXp}:{}),
  ...(confirmedLegacy().length?{}:{legacyXpPending:localLegacy})
});
B.importAll = obj => {
  if (!obj || obj.app !== 'bamboo' || !obj.docs || typeof obj.docs !== 'object' || Array.isArray(obj.docs)) throw new Error('Это не резервная копия «Зова леса»');
  const marks=Object.entries(obj.shadMarks || {});
  if(marks.some(([n,v])=>!/^[1-9]\d*$/.test(n) || !v || !Number.isInteger(v.s) || v.s<0 || v.s>4))
    throw new Error('Некорректные архивные отметки');
  if(!confirmedLegacy().length){
    const imported=obj.legacyXpPending;
    if(Number.isFinite(imported?.at) && imported.entries && imported.credits){
      localLegacy=imported;
      rememberLocal(legacyImportKey,localLegacy);
    }else if(marks.length){
      const at=Math.min(Date.parse(obj.at)||legacySource.at,legacySource.at);
      localLegacy=legacySnapshot(at,Object.fromEntries(marks));
      rememberLocal(legacyImportKey,localLegacy);
    }
  }
  importing=true;
  try {
    for (const id of Object.keys(obj.docs)){
      if (id === '__proto__' || id === 'constructor' || id === 'prototype') continue;
      const val = obj.docs[id];
      if (val !== null && typeof val !== 'object') continue;
      B.put(id, val, true);
    }
  } finally { importing=false; }
  if(Number.isFinite(obj.civilDayFrom) && obj.civilDayFrom>0){
    localCivilFrom=Math.min(localCivilFrom,obj.civilDayFrom);
    rememberLocal(civilKey,localCivilFrom);
  }
  useCivilMarkers();
  if(!docs[workoutXpKey] && obj.workoutXpPending?.days){
    localWorkoutXp=obj.workoutXpPending;
    rememberLocal(workoutXpLocalKey,localWorkoutXp);
  }
  if(db && firstSnap)archiveWorkoutXp(true);
  else archiveWorkoutXp(false);
  B.clearUndo();
  changed();
};

/* ---------- модель ---------- */
B.cfg = () => Object.assign({start: B.today(), readGoal: 30}, docs.cfg || {});
B.setCfg = patch => B.put('cfg', Object.assign({}, docs.cfg || {}, patch));
B.projects = () => B.list('p_').filter(p => !p.arch).sort((a, b) => (a.order || 0) - (b.order || 0));
B.proj = id => docs['p_' + id];
B.projName = id => { const p = B.proj(id); if (!p) return ''; const par = p.parent && B.proj(p.parent); return par ? par.name + ' · ' + p.name : p.name; };
B.allPlannerTasks = () => B.list('t_').filter(t => !t.deleted);
B.tasks = () => B.allPlannerTasks().filter(t => !t.calendarEntry);   // удалённые из планов прошлых дней остаются скрытыми, чтобы итоги дней не менялись
B.task = id => docs['t_' + id];
B.saveTask = (t, quiet) => {
  const previous=B.task(t.id), reminder=t.remind;
  if(t.calendarEntry && previous?.calendarEntry && t.calendarEntry===previous.calendarEntry && (t.due!==previous.due || t.time!==previous.time || t.est!==previous.est)){
    const entry={...t.calendarEntry};
    if(!t.due){
      if(entry.start)entry.undatedSlot={start:entry.start,end:entry.end};
      entry.start=entry.end='';entry.unscheduled=true;
    }else{
      const saved=entry.start?entry:entry.undatedSlot, start=t.due+(t.time?'T'+t.time:'');
      entry.start=start;
      entry.end=t.time?B.calData.at(t.due,B.calData.minuteOf(start)+(t.est||30)):B.add(t.due,saved && saved.start.length===10?Math.max(1,B.diff(saved.start,saved.end)):1);
      delete entry.undatedSlot;delete entry.unscheduled;
    }
    t={...t,calendarEntry:entry};
  }
  if (t.repPristine && previous){ t = {...t}; delete t.repPristine; }
  // Hold the reminder at the same local time and day offset while a task has no scheduled date.
  if (previous?.due && !t.due && typeof reminder?.at==='string' && reminder.at){
    const days=B.diff(previous.due,reminder.at.slice(0,10)), clock=reminder.at.slice(11);
    if (Number.isFinite(days) && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(clock))
      t={...t,remind:{...reminder,at:'',parked:{days,clock}}};
  } else if (!previous?.due && t.due && !reminder?.at && Number.isInteger(reminder?.parked?.days)){
    const {parked,...rest}=reminder;
    t={...t,remind:{...rest,at:B.add(t.due,parked.days)+'T'+parked.clock}};
  }
  B.put('t_' + t.id, t, quiet);
  if (quiet) B.androidReminders?.queue();
};
B.day = date => docs['d_' + date] || {};
B.dayDates = () => Object.keys(docs).filter(k => k.startsWith('d_')).map(k => k.slice(2)).sort();
B.datesWith = id => Object.keys(docs).filter(k => k.startsWith('d_') && (docs[k].top || []).includes(id)).map(k => k.slice(2));
B.saveDay = (date, d, quiet) => B.put('d_' + date, d, quiet);
B.editDay = (date, fn, quiet) => { const d = JSON.parse(JSON.stringify(B.day(date))); fn(d); B.saveDay(date, d, quiet); };
// Each editing session writes its own local-first document. Store the exact revisions
// it replaces so two devices working offline can both keep their text after reconnecting.
let noteIndexVersion = -1, noteIndex;
function noteRevisions(prefix){
  if (noteIndexVersion !== B.ver){
    noteIndex = {};
    for (const category of ['daynote_', 'testnote_']){
      const byDay = noteIndex[category] = new Map();
      for (const note of B.list(category)){
        if (typeof note?.date !== 'string' || typeof note.id !== 'string' || typeof note.text !== 'string') continue;
        if (!byDay.has(note.date)) byDay.set(note.date, []);
        byDay.get(note.date).push(note);
      }
    }
    noteIndexVersion = B.ver;
  }
  return noteIndex[prefix];
}
const noteHead = note => note.id + '/' + note.revision;
function currentNote(edits){
  const replaced = new Set(edits.flatMap(n => n.replaces || []));
  const heads = edits.filter(n => !replaced.has(noteHead(n))).sort((a,b) => a.id.localeCompare(b.id));
  const written = heads.filter(n => n.text.trim());
  const variants = new Map();
  for (const {text, html} of written){
    const part = typeof html === 'string' && html ? {text, html} : {text};
    variants.set(JSON.stringify(part), part);
  }
  const parts = [...variants.values()];
  const note = {text:parts.length ? parts.map(part => part.text).join('\n\n') : heads[0]?.text || '',
    first:written.length ? Math.min(...written.map(n => n.first)) : 0,
    heads:heads.map(noteHead), versions:parts.length};
  if (parts.length === 1 && parts[0].html) note.html = parts[0].html;
  if (parts.length > 1 && parts.some(part => part.html)) note.parts = parts;
  return note;
}
B.dailyNote = date => {
  const edits = noteRevisions('daynote_').get(date);
  if (edits) return currentNote(edits);
  const day = B.day(date);
  return {text:day.notebook || '', first:day.notebookFirst || day.notebookAt || 0, heads:[], versions:1};
};
const noteDate = date => date >= '1900-01-01' && date <= '2199-12-31' && B.ymd(B.parse(date)) === date;
let dailyDatesVersion = -1, dailyDates;
B.dailyNoteDates = () => {
  if (dailyDatesVersion !== B.ver){
    const dates = new Set([...B.dayDates(), ...noteRevisions('daynote_').keys()]);
    dailyDates = [...dates].filter(date => noteDate(date) && B.dailyNote(date).text.trim()).sort().reverse();
    dailyDatesVersion = B.ver;
  }
  return dailyDates.slice();
};
B.testNote = date => currentNote(noteRevisions('testnote_').get(date) || []);
B.testNoteDates = () => [...noteRevisions('testnote_')]
  .filter(([date, edits]) => noteDate(date) && currentNote(edits).text.trim())
  .map(([date]) => date).sort().reverse();
function writeNote(prefix, date, edit, value){
  // An ID belongs to one open editor only. Revising it keeps one cloud write per
  // typing burst while preserving forks created against an earlier revision.
  const docPrefix = prefix + date + '_';
  const previous = edit.id && B.get(docPrefix + edit.id);
  const prior = previous || edit.base;
  const text = typeof value === 'string' ? value : value.text;
  const nonempty = !!text.trim();
  const html = nonempty && typeof value.html === 'string' && value.html ? value.html : undefined;
  if (prefix === 'testnote_' && !edit.id && !prior.heads.length && !nonempty) return;
  if (text === prior.text && (typeof value === 'string' || (html === prior.html && !prior.parts))) return previous ? noteHead(previous) : undefined;
  if (!edit.id) edit.id = window.crypto?.randomUUID?.() || B.uid();
  const first = prior.text.trim() ? prior.first : Date.now();
  const revision = {id:edit.id, date, replaces:edit.base.heads, revision:(previous?.revision || 0) + 1, text, first};
  if (html) revision.html = html;
  B.put(docPrefix + edit.id, revision, true);
  return noteHead(revision);
}
B.writeDailyNote = (date, edit, value) => {
  const head = writeNote('daynote_', date, edit, value);
  const text = typeof value === 'string' ? value : value.text;
  if (head && (text.trim() || edit.base.text.trim())) B.emit('daily-note-saved');
  return head;
};
B.writeTestNote = (date, edit, value) => writeNote('testnote_', date, edit, value);
B.toggleHabitMark = (id, date) => {
  const on = !B.day(date).h?.[id];
  B.editDay(date, d => {
    d.h = {...d.h};
    if (on) d.h[id] = 1;
    else delete d.h[id];
  });
  return on;
};
B.habits = () => B.list('h_').filter(h => !h.arch).sort((a, b) => (a.order || 0) - (b.order || 0));
B.habitPins = () => {
  const ids = B.get('habitPins')?.ids;
  return Array.isArray(ids) ? [...new Set(ids)].filter(id => {
    const h = B.get('h_' + id);
    return h && !h.arch;
  }).slice(0, 2) : [];
};
B.trackerHabits = () => {
  const pins = B.habitPins(), habits = B.habits();
  return pins.map(id => B.get('h_' + id)).concat(habits.filter(h => !pins.includes(h.id)));
};

B.books = () => B.list('b_');
B.workouts = () => B.list('w_').sort((a, b) => (b.date + (b.at || 0)).localeCompare(a.date + (a.at || 0)));
B.readMin = date => (B.day(date).read || []).reduce((a, r) => a + (r.min || 0), 0);

B.newTask = o => Object.assign({id: B.uid(), title: '', proj: 'inbox', pri: 4, due: '', time: '', est: 0,
  done: false, status: 'todo', big: false, subs: [], notes: '', created: Date.now(), postpones: []}, o);
B.setDone = (t, v) => {
  t = Object.assign({}, t, {done: v, status: v ? 'done' : (t.status === 'done' ? 'todo' : t.status), doneAt: v ? Date.now() : null});
  B.saveTask(t);
  return t;
};
B.nextStep = t => (t.subs || []).find(s => !s.done);

/* ---------- опыт, уровни, серии ----------
   Опыт дают только дела и привычки: задача +5 (важная или с короной +8), подзадача +4,
   привычка +10 (минимальная версия +5; чтение и тренировка тоже привычки и считаются здесь же).
   Чтение и разбор отражаются в своих разделах и сериях. */
B.XP = {task: 5, taskP1: 8, sub: 4, habit: 10};
B.need = L => 100 + 25 * L;           // опыта от уровня L до L+1

B.levelOf = total => {
  let L = 1, rem = total;
  while (rem >= B.need(L)) { rem -= B.need(L); L++; }
  const frac = rem / B.need(L);
  return {L, rem, frac};
};
/* сколько всего опыта нужно, чтобы дойти до уровня L */
B.xpForLevel = L => { let xp = 0; for (let k = 1; k < L; k++) xp += B.need(k); return xp; };
/* 1 — привычка выполнена, 0.5 — минимальная версия (держит серию, половина опыта), 0 — нет */
B.habitVal = (h, date) => {
  if (h.auto === 'molbio' && date >= (h.molbioSince || '2026-11-16')) return B.alberts?.pagesOn(date) > 0 ? 1 : 0;
  if (h.auto === 'molbio') h = Object.assign({},h,{auto:'read'});
  if (h.auto === 'read'){
    const m = B.readMin(date);
    if (m >= (h.min || 30)) return 1;
    return h.mini && m >= (h.miniMin || 10) ? 0.5 : 0;
  }
  if (h.auto === 'sport') return sportSet().has(date) ? 1 : 0;
  const d = B.day(date), v = d.h && d.h[h.id];
  // карточки на «Фагах»: от h.min (по умолчанию 10) повторённых за день отмечается сама, ручная отметка тоже считается
  if (h.auto === 'cards' && !v){ const x = B.phxDay(date); return x && (x.cards || 0) >= (h.min || 10) ? 1 : 0; }
  return v ? (v === 0.5 ? 0.5 : 1) : 0;
};
B.habitDone = (h, date) => B.habitVal(h, date) > 0;
let sportMemo = null, sportVer = -1;
function sportSet(){ if (sportVer !== calcVer){ sportMemo = new Set(B.list('w_').map(w => w.date)); sportVer = calcVer; } return sportMemo; }
const workoutXpKey='historicalWorkoutXp', workoutXpLocalKey='bamboo-workout-xp-local';
let localWorkoutXp=readLocal(workoutXpLocalKey);
function archiveWorkoutXp(confirmed){
  if(docs[workoutXpKey] || (!confirmed && localWorkoutXp))return;
  const start=B.cfg().start, cutoff=legacyDayOf(civilFrom-1);
  const habits=B.list('h_').filter(h=>h.auto==='sport');
  const worked=[...new Set(B.list('w_').map(row=>row?.date))].filter(date=>date>=start && date<=cutoff).sort();
  const days={}, weekly=new Map();
  for(const date of worked){
    for(const habit of habits){
      if((habit.created && date<habit.created) || (habit.arch && habit.archAt && date>=habit.archAt))continue;
      if(habit.kind==='weekly'){
        const key=habit.id+'_'+B.weekStart(date), count=(weekly.get(key)||0)+1;
        weekly.set(key,count);
        if(count>(habit.target||3))continue;
      }
      days[date]=(days[date]||0)+B.XP.habit;
    }
  }
  const archive=Object.keys(days).length?{days}:localWorkoutXp;
  if(!archive)return;
  if(confirmed)B.put(workoutXpKey,archive,true,true);
  else {
    localWorkoutXp=archive;
    rememberLocal(workoutXpLocalKey,archive);
  }
}
B.hasReview = (d, note = {text:d.notebook}) => !!((note.text || '').trim() || (d.review && ((d.review.done || '').trim() || (d.review.why || '').trim())));
/* Разбор относится к дню его первой записи. */
B.reviewDone = (date, note = B.dailyNote(date)) => {
  const d = B.day(date), r = d.review || {};
  if (!B.hasReview(d, note)) return false;
  const first = note.text.trim() ? note.first : r.first || r.at;
  return !(first && B.dayOf(first) > date);
};
/* серия дней подряд, где test(date) верно; сегодняшний пропуск серию пока не рвёт */
B.streakOf = (test, from) => {
  const t = B.today(); from = from || B.cfg().start;
  let cur = 0, d = test(t) ? t : B.add(t, -1);
  while (d >= from && test(d)){ cur++; d = B.add(d, -1); }
  let best = 0, run = 0;
  for (let x = from; x <= t; x = B.add(x, 1)){ if (test(x)){ run++; best = Math.max(best, run); } else if (x < t) run = 0; }
  return {cur, best};
};
let memo = null, memoKey = '';
B.calc = () => {
  const today = B.today();
  const key = calcVer + '|' + today;
  if (memo && memoKey === key) return memo;
  const cfg = B.cfg(), start = cfg.start || today;
  const tasks = B.allPlannerTasks(), habits = B.list('h_');   // и архивные: опыт до дня архивации остаётся
  const doneBy = {}, subBy = {}, postBy = {};
  const push = (o, k, v) => (o[k] = o[k] || []).push(v);
  tasks.forEach(t => {
    if (t.done && t.doneAt) push(doneBy, B.dayOf(t.doneAt), t);
    (t.subs || []).forEach(s => { if (s.done && s.doneAt) push(subBy, B.dayOf(s.doneAt), s); });
    (t.postpones || []).forEach(p => push(postBy, B.dayOf(p.at), p));
  });
  // сданное ДЗ с «Фагов» — как сделанная задача (+5); ДЗ к вебам ШАДа не считаются здесь, их опыт идёт через стадию веба
  const phBy = {};
  for (const id in B.phx.dl){ const x = B.phx.dl[id]; if (x.done && x.doneAt && !x.shad) push(phBy, x.doneAt, x); }
  const archived=readLegacy().days, workoutXp=(docs[workoutXpKey] || localWorkoutXp)?.days;

  const days = {}, weekHab = {};
  let total = 0, xpAll = 0;
  const N = Math.max(0, B.diff(start, today));
  for (let i = 0; i <= N; i++){
    const date = B.add(start, i), d = B.day(date), ws = B.weekStart(date);
    const p = {};
    const top = (d.top || []).map(B.task).filter(t => t && (!t.deleted || date < today));
    const crownSet = new Set(top.map(t => t.id));
    const dn = doneBy[date] || [];
    if (dn.length) p.tasks = dn.reduce((a, t) => a + (t.pri === 1 || crownSet.has(t.id) ? B.XP.taskP1 : B.XP.task), 0);
    if (subBy[date]) p.subs = subBy[date].length * B.XP.sub;
    if (phBy[date]) p.tasks = (p.tasks || 0) + phBy[date].length * B.XP.task;
    if (archived[date]) p.legacy=archived[date];
    let hab = 0;
    habits.forEach(h => {
      if(workoutXp && h.auto==='sport')return;
      if (h.created && date < h.created) return;
      if (h.arch && h.archAt && date >= h.archAt) return;
      const hv = B.habitVal(h, date);
      if (!hv) return;
      if (h.kind === 'weekly'){
        const k = h.id + ws; weekHab[k] = (weekHab[k] || 0) + 1;
        if (weekHab[k] > (h.target || 3)) return;
      }
      hab += hv;
    });
    const habitXp=Math.round(hab*B.XP.habit)+(workoutXp?.[date]||0);
    if(habitXp)p.habits=habitXp;
    const rm = (d.read || []).reduce((a, r) => a + (r.min || 0), 0);
    const note = B.dailyNote(date), rvOk = B.reviewDone(date, note);

    let xp = 0; for (const k in p) xp += p[k];
    // день: разбор есть — «good»; что-то сделано без разбора — «some»; пусто — «empty»
    const active = dn.length || habitXp || rm || subBy[date] || phBy[date];
    const result = date >= today ? 'open' : rvOk ? 'good' : active ? 'some' : 'empty';
    xpAll += Math.max(0, xp);
    total = Math.max(0, total + xp);
    days[date] = {xp, p, result, total, done: dn.length, review: rvOk, reviewText: B.hasReview(d, note)};
  }
  const {L, rem, frac} = B.levelOf(total);
  const doneDay = date => !!(days[date] && days[date].done);
  const rv = B.streakOf(date => !!(days[date] && days[date].review), start);
  const tk = B.streakOf(doneDay, start);
  const reviews = Object.values(days).filter(x => x.review).length, empty = Object.values(days).filter(x => x.result === 'empty').length;
  memo = {days, total, level: L, into: rem, need: B.need(L), frac, xpAll, start, today,
    live: rv.cur, best: rv.best, review: rv, tasks: tk, reviews, empty};
  memoKey = key;
  return memo;
};

})();
