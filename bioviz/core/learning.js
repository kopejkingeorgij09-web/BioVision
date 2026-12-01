/* Reading telemetry, personal profile UI and criterion-based self assessment. */
(function(){
'use strict';
const {$,$$,esc}=BV,S=BV.personal.store,root=BVHOST.root;
let device;try{device=localStorage.getItem('bv-reading-device');if(!device){device=crypto.randomUUID();localStorage.setItem('bv-reading-device',device)}}catch(e){device=crypto.randomUUID()}
const keys=prefix=>BV.personal.keys(prefix);
const day=(d=new Date())=>d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
let provider=()=>null,current=null,activity=Date.now(),lastTick=Date.now();
for(const event of ['pointerdown','keydown','scroll','touchstart'])addEventListener(event,()=>activity=Date.now(),{passive:true,capture:true});
function complete(){if(current&&current.dwell>=20){const d=S.get(current.key,{seconds:0,pages:[]});if(!d.pages.includes(current.page)){d.pages.push(current.page);S.set(current.key,d)}}}
function tick(){try{measure()}catch(e){/* store reports a failed durable write */}}
function measure(){const now=Date.now(),elapsed=Math.min(15,(now-lastTick)/1000);lastTick=now;const r=provider();if(!r){complete();current=null;return}if(document.hidden||now-activity>90000){current=null;return}
 const date=day(),key='reading:day:'+r.id+':'+date+':'+device;
 if(current&&(current.id!==r.id||current.page!==r.page)){complete();current=null}
 if(!current)current={id:r.id,page:r.page,dwell:0,key};current.dwell+=elapsed;
 const d=S.get(key,{seconds:0,pages:[]});d.seconds+=elapsed;S.set(key,d);
}
setInterval(tick,10000);addEventListener('visibilitychange',tick);addEventListener('bv-before-route',tick);
function forecast(id,total){const days=new Set(),pages=new Set(),firstRead=new Map();let seconds=0,first=null;const cutoff=day(new Date(Date.now()-13*86400000));
 for(const k of keys('reading:day:'+id+':')){const d=S.get(k,null);if(!d)continue;const date=k.slice(('reading:day:'+id+':').length).slice(0,10);for(const p of d.pages||[]){pages.add(p);if(!firstRead.has(p)||date<firstRead.get(p))firstRead.set(p,date);}if(date>=cutoff){seconds+=d.seconds||0;if(d.seconds>=30)days.add(date);if(!first||date<first)first=date}}
 if(id==='alberts'){
  const mark=S.get('reading:zov:alberts',null);
  for(let p=18;p<=Math.min(mark?.current||0,total);p++)pages.add(p);
  for(const r of Array.isArray(mark?.records)?mark.records:[]){
   for(let p=Math.max(18,r.from);p<=Math.min(total,r.to);p++)if(!firstRead.has(p)||r.date<firstRead.get(p))firstRead.set(p,r.date);
  }
 }
 const span=first?Math.min(14,Math.max(1,Math.floor((Date.parse(day())-Date.parse(first))/86400000)+1)):0;
 // Rate uses newly completed pages in the same calendar window, with duplicates removed.
 const recent=new Set([...firstRead].filter(([,date])=>date>=cutoff).map(([p])=>p));
 const pace=seconds>0?recent.size/(seconds/3600):0,perDay=span?recent.size/span:0,remaining=Math.max(0,total-pages.size);
 return {pages:pages.size,seconds,pace,days:recent.size>=3&&seconds>=60&&perDay>0?Math.ceil(remaining/perDay):null,frequency:span?Math.round(days.size/span*7):0,provisional:days.size<3};
}
function summary(id,total){const f=forecast(id,total);return f.days==null?'Темп: собираем данные':f.days===0?'Книга прочитана':(f.provisional?'Примерно ':'До конца ≈ ')+f.days+' дн.'}
function dialogStyles(){
 if(root.querySelector('[data-reading-style]'))return;
 const css=document.createElement('link');css.rel='stylesheet';css.href='bioviz/core/reading.css?v='+BV_VER;css.dataset.readingStyle='';root.append(css)
}
function dialog(title,html){dialogStyles();const currentDialog=root.querySelector('[data-learning-dialog]');if(currentDialog?.open)currentDialog.close();const d=document.createElement('dialog');d.className='rd-dialog';d.setAttribute('data-learning-dialog','');d.innerHTML='<div class="rd-dialog-head"><h2>'+esc(title)+'</h2><button class="btn ghost" data-close>Закрыть</button></div><div class="rd-dialog-body">'+html+'</div>';root.append(d);$('[data-close]',d).onclick=()=>d.close();d.onclose=()=>d.remove();d.showModal();return d}
function describe(v){if(v==null)return 'Удалено';if(Array.isArray(v))return v.map(m=>typeof m==='string'?m:m.title||'Страница '+m.page).join(' · ');if(typeof v!=='object')return String(v);return [v.title,v.draft,v.s?'Раздел '+v.s:'',Number.isInteger(v.chosen)?'Вариант '+(v.chosen+1):'',v.page?'Страница '+v.page:'',v.grade?'Балл: '+v.grade.total+' / '+v.grade.max:'',typeof v.ok==='boolean'?(v.ok?'Закреплено':'К повторению'):'',v.seconds?'Чтение: '+Math.round(v.seconds/60)+' мин':'',v.size?'Текст: '+v.size+' px':''].filter(Boolean).join('\n')||'Сохранённая версия'}
function telegramDetails(connected, value=''){
 if(BV.app.isAdmin())return '';
 return `<details class="rd-telegram" data-telegram${value?' open':''}><summary>Telegram</summary>
   <label>Имя в Telegram<input type="text" data-handle placeholder="@username" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="33" value="${esc(value)}"></label>
   <p class="rd-sub">По желанию. Имя увидит только руководитель.</p>
   ${connected?'<button type="button" class="btn ghost" data-save-telegram>Сохранить</button><p class="rd-status" data-telegram-status role="status"></p>':''}</details>`
}
function profile(telegramDraft='',telegramError=''){
 const P=BV.personal,connected=P.connected;
 const d=dialog('Личный код',connected
  ?`<p data-sync-status></p><div class="rd-tools"><button class="btn" data-sync>Синхронизировать</button><button class="btn ghost" data-copy-code>Скопировать код</button><button class="btn ghost" data-logout>Выйти</button></div>${telegramDetails(true,telegramDraft)}<div data-conflicts></div>`
  :`<form data-connect><label>Код<input type="password" autocomplete="off" minlength="12" maxlength="128" required data-code></label><div class="rd-tools"><button type="button" class="btn ghost" data-generate>Придумать за меня</button></div>
    ${BV_APP_LABS?'':'<label><input type="checkbox" data-import checked> Перенести прогресс с этого устройства</label>'}
    ${telegramDetails(false)}<div class="rd-tools"><button class="btn" name="action" value="login">Войти</button><button class="btn ghost" name="action" value="create">Создать код</button></div><p class="rd-status" data-status role="status"></p></form><p class="rd-sub">Один код для всех своих устройств. От 12 символов. Сохрани его: восстановления по почте нет.</p>`);
 if(connected){
  const paint=()=>{if(!d.isConnected||!d.open)return;$('[data-sync-status]',d).textContent=P.message+(P.pending?' · ожидают отправки: '+P.pending:'');$('[data-conflicts]',d).innerHTML=P.conflicts.map(c=>'<div class="rd-card"><b>Две версии записи</b><p>'+esc(c.key.startsWith('reading:answer:')?'Ответ к заданию':c.key.startsWith('reading:progress:')?'Место чтения':c.key.startsWith('reading:marks:')?'Закладки':c.key.startsWith('reading:course:')?'Прогресс лекции':'Личная запись')+'</p><details><summary>Сравнить</summary><p>На устройстве</p><pre>'+esc(describe(c.local))+'</pre><p>В облаке</p><pre>'+esc(describe(c.remote))+'</pre></details><div class="rd-tools"><button class="btn" data-local="'+esc(c.id)+'">Версия устройства</button><button class="btn ghost" data-remote="'+esc(c.id)+'">Версия облака</button></div></div>').join('');for(const b of $$('[data-local],[data-remote]',d))b.onclick=()=>{P.resolve(b.dataset.local||b.dataset.remote,!!b.dataset.local);paint()}};
  paint();$('[data-copy-code]',d).onclick=async()=>BV.toast(await P.copyCode()?'Код скопирован':'Не удалось скопировать код');
  $('[data-sync]',d).onclick=async()=>{await P.sync();paint()};
  $('[data-logout]',d).onclick=()=>{try{P.logout();d.close();BV.app.refresh()}catch(e){BV.toast(e.message)}};
  addEventListener('bv-personal-status',paint);d.addEventListener('close',()=>removeEventListener('bv-personal-status',paint),{once:true});
  const details=$('[data-telegram]',d);
  if(details){
   const input=$('[data-handle]',details),button=$('[data-save-telegram]',details),status=$('[data-telegram-status]',details);
   if(telegramError)status.textContent=telegramError;
   let loaded=!!telegramDraft;
   details.ontoggle=async()=>{if(!details.open||loaded)return;button.disabled=true;input.disabled=true;
    try{input.value=await P.telegram()||'';loaded=true}catch(e){status.textContent='Не удалось загрузить Telegram.'}
    finally{button.disabled=false;input.disabled=false}};
   button.onclick=async()=>{button.disabled=true;
    try{input.value=await P.telegram(input.value)||'';status.textContent=input.value?'Telegram сохранён.':'Telegram удалён.'}
    catch(e){status.textContent=e.message}finally{button.disabled=false}};
  }
  return
 }
 $('[data-generate]',d).onclick=()=>{const bytes=crypto.getRandomValues(new Uint8Array(12)),input=$('[data-code]',d);input.type='text';input.value=Array.from(bytes,x=>x.toString(16).padStart(2,'0')).join('')};
 $('[data-connect]',d).onsubmit=async e=>{
  e.preventDefault();const buttons=$$('button',d),handle=$('[data-handle]',d)?.value.trim()||'';
  if(handle&&!/^@[A-Za-z0-9_]{1,32}$/.test(handle)){$('[data-status]',d).textContent='Введи имя в формате @username.';$('[data-handle]',d).focus();return}
  buttons.forEach(b=>b.disabled=true);
  try{
   await P.connect($('[data-code]',d).value,e.submitter?.value==='create',!!$('[data-import]',d)?.checked);
   let failed='';if(handle){try{await P.telegram(handle)}catch(err){failed=err.message}}
   d.close();BV.app.refresh();if(failed)profile(handle,failed)
  }catch(err){$('[data-status]',d).textContent=err.message}finally{buttons.forEach(b=>b.disabled=false)}
 }
}

function tempo(id,total){const f=forecast(id,total);dialog('Темп чтения','<p>'+esc(summary(id,total))+'</p><p>'+Math.round(f.seconds/60)+' мин · '+f.pages+' стр. · '+(f.pace?f.pace.toFixed(1)+' стр./ч':'темп ещё не определён')+'</p><p>'+f.frequency+' дней чтения в неделю</p><p class="rd-sub">Оценка по последним 14 дням с учётом дней без чтения. Страница учитывается после перехода с неё, если ты читал её не менее 20 секунд. Фоновая вкладка и длительный простой не учитываются. Перечитывание не увеличивает число прочитанных страниц. '+(f.provisional?'Пока наблюдений мало — прогноз предварительный.':'Прогноз меняется вместе с привычкой чтения.')+'</p>')}
const rubric=[['Ответ по существу','Ответ соответствует разбору и охватывает все части вопроса.'],['Механизм','Объяснены причинные связи, а не только назван результат.'],['Обоснование','Приведены нужные аргументы, расчёты или условия вывода.']];
function gradeHTML(q,old){const scores=old?.scoreDraft||old?.grade?.scores||[],criteria=q.rubric||rubric;return '<details class="rd-grade"><summary>Самооценка'+(old?.grade?' · '+old.grade.total+' / 6'+(old.assessmentPending?' · ответ изменён':''):'')+'</summary><p class="rd-sub">0 — нет · 1 — частично · 2 — полностью</p>'+criteria.map((r,i)=>'<label>'+esc(r[0])+'<small>'+esc(r[1])+'</small><select data-score="'+i+'" aria-label="'+esc(r[0])+'">'+[0,1,2].map(n=>'<option value="'+n+'"'+(n===(scores[i]||0)?' selected':'')+'>'+n+'</option>').join('')+'</select></label>').join('')+'<div class="rd-tools"><button class="btn ghost" data-rd="save-grade">Сохранить балл</button><span data-grade-total>'+(old?.grade?old.grade.total+' / 6':'')+'</span></div></details>'}
BV.learning={keys,dialogStyles,profile,tempo,summary,forecast,gradeHTML,position:()=>provider(),reader(fn){provider=fn},tick};
})();
