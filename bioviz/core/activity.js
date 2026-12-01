/* Platform usage: durable cumulative counters, no answer text, search text or codes.
   Separate streams keep concurrent tabs from overwriting one another. */
(function(){
'use strict';
const {$,$$,esc}=BV,P=BV.personal,A=window.BVAUTH;
const read=(key,fallback)=>{try{return JSON.parse(localStorage.getItem(key))||fallback}catch(e){return fallback}};
const random=()=>Array.from(crypto.getRandomValues(new Uint8Array(16)),n=>n.toString(16).padStart(2,'0')).join('');
let device=read('bv-usage-device',null);const stream=random();
try{if(!device){device=random();localStorage.setItem('bv-usage-device',JSON.stringify(device))}}catch(e){device=device||random()}
const QUEUE='bv-usage-active-outbox:',stateKey=QUEUE+stream,MINUTE=60000;
const state={};
let owner=P.owner,target=null,visit=null,busy=false,error='',authReady=false;
Promise.resolve(A.ready).then(()=>{authReady=true});
const day=()=>new Date().toISOString().slice(0,10);
const save=()=>{try{localStorage.setItem(stateKey,JSON.stringify(state))}catch(e){/* Usage must never block studying. */}};
const enabled=()=>authReady&&!BV.app.isAdmin();
const inForeground=()=>!document.hidden&&document.hasFocus();
function entry(bucket,item,date=day()){
 const key=date+'|'+item.key;
 if(!bucket.has(key))bucket.set(key,{...item,day:date,label:item.label.replace(/\s+/g,' ').slice(0,180),views:0,ms:0,pages:new Set()});
 const row=bucket.get(key);row.label=item.label.replace(/\s+/g,' ').slice(0,180);return row
}
function merge(from,to){for(const row of from.values()){
 const out=entry(to,row,row.day);out.views+=row.views;out.ms+=row.ms;for(const p of row.pages)out.pages.add(p)
}}
function commit(){for(const item of visit.accepted.values()){
 const {ms,pages,views,...info}=item,key=(owner||'guest')+'|'+item.day+'|'+item.key;
 const row=state[key]||(state[key]={...info,owner,stream,views:0,seconds:0,pages:[],rev:0});
 row.label=item.label;row.views+=views;row.seconds+=ms/1000;row.pages=[...new Set([...row.pages,...pages])].slice(0,1000);row.rev++;row.dirty=true;
 }visit.accepted.clear();save()
}
function routeInfo(){const r=BV.app.route;if(!r)return null;
 if(r.kind==='home')return{key:'page:course',kind:'page',section:'course',label:'Курс'};
 if(r.kind==='me')return{key:'page:profile',kind:'page',section:'profile',label:'Профиль'};
 if(r.kind==='lecture'){const sec=BV.$('.page:not([hidden]) .k-toc a.on'),id=sec?.dataset.to||r.sec||'intro';return{key:'lecture:'+r.L.id+':'+id,kind:'lecture',section:'course',label:'Лекция '+r.L.n+' · '+(sec?.textContent.trim()||r.L.title)}}
 if(r.x?.key==='labs'&&r.m?.view!=='edit'){return{key:'lab:'+(r.m?.id||'list'),kind:'page',section:'labs',label:r.m?.id?(BV.$('.lw-doc h1')?.textContent.trim()||'Лабораторная работа'):'Лаборатория'}}
 if(r.x?.key==='reading'){const m=r.m;
  if(m.view==='library')return{key:'page:reading',kind:'page',section:'reading',label:'Чтиво · библиотека'};
  if(m.view==='bank')return{key:'page:'+(m.mistakes?'mistakes':'practice'),kind:'page',section:'practice',label:m.mistakes?'Стопка ошибок':'Банк заданий'};
  if(m.view==='native')return{key:'topic:'+(m.topic||'resume'),kind:'topic',section:'reading',label:'Альбертс · '+(BV.$('#rd-topic-title')?.textContent.trim()||m.topic||'чтение')};
  return{key:'page:pdf:'+(m.id==='alberts'?'alberts':'local'),kind:'page',section:'reading',label:m.id==='alberts'?'Альбертс · оригинал PDF':'Личный PDF'}
 }
 return null
}
const bookInfo=id=>({key:'book:'+id,kind:'book',section:'reading',label:id==='alberts'?'Альбертс · Том 1':'Личный PDF'});
function observe(info){if(info&&info.key!==visit.lastSeenKey){
 visit.lastSeenKey=info.key;entry(visit.interval,info).views++
}}
function sample(now){
 if(!visit||!target)return;
 if(now-visit.lastAction>=2*MINUTE){reset();return}
 // An interval without a new action has no confirmed duration.
 if(now-visit.lastAction>MINUTE)return;
 observe(target);
 const elapsed=Math.max(0,now-visit.cursor);visit.cursor=now;
 if(elapsed)entry(visit.interval,target).ms+=elapsed;
 const pos=BV.learning.position(),previous=visit.reader;
 if(previous&&elapsed){previous.ms+=elapsed;entry(visit.interval,bookInfo(previous.id)).ms+=elapsed}
 if(previous&&(!pos||pos.id!==previous.id||pos.page!==previous.page)){
  if(previous.ms>=20000)entry(visit.interval,bookInfo(previous.id)).pages.add(previous.page);
  visit.reader=null
 }
 if(pos&&!visit.reader)visit.reader={...pos,ms:0};
}
function tick(){
 if(!enabled()||!inForeground()){reset();return}
 sample(Date.now());target=routeInfo();
}
function checkpoint(force=false){
 if(!visit?.qualified||!visit.accepted.size)return;
 if(force||visit.lastAction-visit.savedAt>=5000){commit();visit.savedAt=visit.lastAction}
}
function reset(){checkpoint(true);visit=null}
function route(){
 const info=routeInfo();
 if(target?.section!==info?.section)reset();
 target=info
}
function signal(event){
 if(!event.isTrusted||event.repeat||!enabled()||!inForeground())return;
 const now=Date.now();tick();if(!target)return;
 if(!visit||now-visit.lastAction>MINUTE){
  reset();visit={started:now,lastAction:now,cursor:now,lastSeenKey:null,interval:new Map(),accepted:new Map(),reader:null,
    qualified:false,savedAt:-Infinity};
  sample(now);return
 }
 merge(visit.interval,visit.accepted);visit.interval.clear();visit.lastAction=now;
 if(!visit.qualified&&now-visit.started>2*MINUTE)visit.qualified=true;
 checkpoint()
}
function action(id,label){
 if(!visit||!target||!inForeground()||Date.now()-visit.lastAction>MINUTE)return;
 const item={key:'action:'+target.section+':'+id,kind:'action',section:target.section,label};
 entry(visit.qualified?visit.accepted:visit.interval,item).views++;
 checkpoint()
}
const actions={toc:'Оглавление',search:'Поиск в книге',mark:'Закладка',marks:'Список закладок',settings:'Настройки чтения',original:'Оригинал PDF',verbatim:'Текст PDF',full:'Полный экран',answer:'Проверка теста',reveal:'Разбор задания','save-grade':'Самооценка','self-ok':'Закреплено','self-repeat':'К повторению',shuffle:'Перемешивание заданий',personal:'Личный код',tempo:'Темп чтения'};
BVHOST.root.addEventListener('click',e=>{const el=BV_ET(e),b=el.closest('[data-rd]');if(b&&actions[b.dataset.rd])action(b.dataset.rd,actions[b.dataset.rd]);if(el.closest('[data-personal-profile]'))action('personal','Личный код');if(el.closest('.kf-b,.kf-leg li,.kf-ctl button'))action('figure','Интерактивный рисунок');if(el.closest('.k-opt'))action('lecture-question','Вопрос в лекции');});
BVHOST.root.addEventListener('change',e=>{const el=BV_ET(e);if(el.matches('[data-upload]')&&el.files?.length)action('upload','Добавление PDF');if(el.matches('[data-bank-section],[data-bank-type],[data-bank-status]'))action('filter','Фильтры банка заданий')});
for(const name of ['pointerdown','click','keydown','wheel','touchmove','input','change'])addEventListener(name,signal,{passive:true,capture:true});
addEventListener('bv-before-route',()=>sample(Date.now()));addEventListener('bv-route',route);
document.addEventListener('visibilitychange',()=>{reset();if(document.hidden)flush()});
addEventListener('blur',reset);
addEventListener('pagehide',()=>{reset();flush()});
addEventListener('bv-auth-change',reset);
addEventListener('bv-personal-data',()=>{if(owner===P.owner)return;reset();owner=P.owner;route();flush()});
async function flush(){checkpoint(true);if(busy||!navigator.onLine||!enabled())return;busy=true;
 try{
  // Recover outboxes left by closed tabs and browser restarts as well as this tab.
  const queues=new Set([stateKey]);try{for(let i=0;i<localStorage.length;i++){const k=localStorage.key(i);if(k?.startsWith(QUEUE))queues.add(k)}}catch(e){}
  for(const queue of queues){let records=queue===stateKey?state:read(queue,{});
   for(const scope of [null,P.owner].filter((x,i,a)=>a.indexOf(x)===i)){
    const all=Object.entries(records).filter(([,r])=>r.dirty&&r.owner===scope);
    for(let i=0;i<all.length;i+=100){const batch=all.slice(i,i+100).map(([key,r])=>({key,rev:r.rev,item:{...r}}));
     await P.sendActivity(device,batch.map(x=>x.item),scope);
     records=queue===stateKey?state:read(queue,{});
     for(const x of batch)if(records[x.key]?.rev===x.rev)records[x.key].dirty=false;
     try{localStorage.setItem(queue,JSON.stringify(records))}catch(e){}
    }
   }
   const cutoff=new Date(Date.now()-89*864e5).toISOString().slice(0,10);for(const [key,r] of Object.entries(records))if(r.day<cutoff&&!r.dirty)delete records[key];
   try{localStorage.setItem(queue,JSON.stringify(records))}catch(e){}
  }error='';
 }catch(e){error='Неотправленная статистика сохранена на устройстве'}finally{busy=false}}

setInterval(tick,10000);setInterval(flush,30000);addEventListener('online',flush);

const sections={course:'Курс',labs:'Лаборатория',reading:'Чтиво',practice:'Банк заданий',profile:'Профиль'};
const duration=n=>n<60?Math.round(n)+' с':n<3600?Math.round(n/60)+' мин':(n/3600).toFixed(1)+' ч';
function dashboard(box){box.innerHTML=`<div class="acts"><label>Период <select data-period aria-label="Период статистики"><option value="7">7 дней</option><option value="30" selected>30 дней</option><option value="90">90 дней</option></select></label><button class="btn ghost" data-update>Обновить</button></div><p class="msg" data-usage-status role="status"></p><div data-usage></div>`;
 let version=0;
 async function draw(){const v=++version,s=$('[data-usage-status]',box),out=$('[data-usage]',box);s.textContent='Загружаю…';try{const data=await A.activityReport(Number($('[data-period]',box).value));if(v!==version||!box.isConnected)return;const rows=data.rows||[];
  s.textContent='Обновлено '+new Date().toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit'})+'. Данные поступают с открытых устройств примерно раз в 30 секунд.';
  if(!rows.length){out.innerHTML='<p class="msg">За этот период данных пока нет. Статистика появится после первых активных посещений дольше двух минут.</p>';return}
  const visits=rows.filter(r=>['page','topic','lecture'].includes(r.kind)),features=rows.filter(r=>r.kind==='action');
  const total=(list,k)=>list.reduce((s,r)=>s+Number(r[k]||0),0);
  function group(list,key){const map=new Map();for(const r of list){const k=key(r),a=map.get(k)||{label:r.label,views:0,seconds:0,pages:0};for(const n of ['views','seconds','pages'])a[n]+=Number(r[n]||0);map.set(k,a)}return [...map.entries()].sort((a,b)=>b[1].views-a[1].views||b[1].seconds-a[1].seconds)}
  function ranking(list,key){const entries=group(list,key);return entries.length?'<ol class="usage-list">'+entries.map(([k,r])=>'<li><span>'+esc(r.label)+'</span><b>'+r.views+'</b><small>'+(r.seconds?duration(r.seconds):'')+'</small></li>').join('')+'</ol>':'<p class="msg">Пока нет данных.</p>'}
  const visitors=[...new Set(rows.map(r=>r.visitor))];
  out.innerHTML=`<div class="stat"><div><b>${visitors.length}</b><span>посетителей</span></div><div><b>${total(visits,'views')}</b><span>открытий</span></div><div><b>${duration(total(visits,'seconds'))}</b><span>активное время</span></div></div>
  <div class="usage-grid"><section><h3>Разделы платформы</h3><p class="msg">Открытия · активное время</p>${ranking(visits.map(r=>({...r,label:sections[r.section]||r.section})),r=>r.section)}</section><section><h3>Чем пользуются</h3><p class="msg">Число использований</p>${ranking(features,r=>r.key)}</section></div>
  <details><summary>Что читают · лекции и микротемы</summary>${ranking(visits.filter(r=>['lecture','topic'].includes(r.kind)),r=>r.key)}</details>
  <h3>Активность посетителей</h3><p class="msg">Личный код объединяет устройства одного профиля. Указанный @username видит только руководитель. Гость определяется в пределах браузера.</p>
  <div class="usage-visitors">${visitors.map(id=>{const own=rows.filter(r=>r.visitor===id),v=own.filter(r=>['page','topic','lecture'].includes(r.kind)),b=own.filter(r=>r.kind==='book'),secs=total(b,'seconds'),pages=total(b,'pages'),latest=Math.max(...own.map(r=>Date.parse(r.last_at))),label=own.find(r=>r.telegram)?.telegram||((id.startsWith('p:')?'Профиль ':'Гость ')+id.slice(2,10).toUpperCase());
   return `<details class="usage-visitor"><summary><strong>${esc(label)}</strong><span>${total(v,'views')} открытий · ${duration(total(v,'seconds'))}</span></summary><p class="msg">Последняя активность: ${new Date(latest).toLocaleString('ru-RU')}<br>Чтение: ${duration(secs)} · ${pages} стр. с чтением · ${pages>=3&&secs>=60?(pages/(secs/3600)).toFixed(1)+' стр./ч':'темп: собираем данные'}</p><h4>Разделы</h4>${ranking(v.map(r=>({...r,label:sections[r.section]||r.section})),r=>r.section)}<h4>Чтение</h4>${ranking(v.filter(r=>['lecture','topic'].includes(r.kind)),r=>r.key)}<h4>Действия</h4>${ranking(own.filter(r=>r.kind==='action'),r=>r.key)}</details>`
  }).join('')}</div><p class="msg">Посещение учитывается после двух минут в одном разделе, если между действиями проходит не больше минуты. Две минуты без действий сбрасывают текущую попытку. Темп чтения считается по страницам на активный час.</p>`;
 }catch(e){if(v===version)s.textContent='Не удалось загрузить статистику. Проверь связь и повтори обновление.'}}
 $('[data-period]',box).onchange=draw;$('[data-update]',box).onclick=draw;draw()
}
BV.activity={dashboard,action,flush,tick,get pending(){return Object.values(state).filter(r=>r.dirty).length},get message(){return error}};
})();
