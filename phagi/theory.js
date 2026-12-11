'use strict';
// Use the existing material/recipient model. Include PDFs previously attached to lessons.
function theoryEntries(){
  const entries=[], seen=new Set();
  function add(files,title,stamp,subject,task){
    for(const f of files||[]){
      if(!safeId(f?.id)||seen.has(f.id)||!(f.type==='application/pdf'||/\.pdf$/i.test(f.name)))continue;
      entries.push({f,title,stamp,subject,task});seen.add(f.id);
    }
  }
  for(const t of myTasks())if(t.kind==='material')add(t.files,t.title,t.createdAt,t.subject,t);
  for(const ev of visEvents()){
    add(ev.files,ev.title,ev.date,ev.subject);
    for(const [key,files] of Object.entries(ev.ofiles||{}))add(files,ev.title,occurrenceDay(ev,key),ev.subject);
  }
  return entries.sort((a,b)=>(b.stamp||'').localeCompare(a.stamp||''));
}
function recentTheory(){
  const item=theoryEntries().find(x=>x.task);
  if(!item)return '';
  return `<button class="recent-pdf" data-act="open" data-id="${esc(item.task.id)}"><span class="pdf-tag">PDF</span>
    <span class="grow"><small>Последний материал</small><b>${esc(item.title)}</b></span><span aria-hidden="true">→</span></button>`;
}

function materialLink(url){
  let u;
  try{u=new URL(url,location.href)}catch{return esc(url)}
  const model=u.origin===location.origin&&u.pathname===location.pathname&&u.searchParams.get('bio')==='viz'&&Atlas.entries.find(m=>m.id===u.hash.slice(1));
  if(model)return `<button class="btn ghost" data-act="atlasmodel" data-id="${model.id}">Атлас · ${esc(model.title)} →</button>`;
  return `<a href="${esc(url)}" target="_blank" rel="noopener">${esc(url)}</a>`;
}

function theoryHTML(){
  const items=theoryEntries();
  return `<div class="study-view theory"><header class="study-head"><h1>Теория PDF</h1>
    ${T()?'<button class="btn" data-act="sendpdf">Отправить PDF</button>':''}</header>
    ${items.length?`<input type="search" id="pdf-search" aria-label="Поиск по теории" placeholder="Поиск по теме или имени файла" value="${esc(val('pdf-search'))}">
    <div class="pdf-list">${items.map(({f,title,stamp,subject,task})=>`<article class="pdf-row">
      <a href="#pdf-${f.id}" data-fid="${f.id}" data-fn="${esc(f.name)}" data-ft="application/pdf">
      <span class="pdf-tag">PDF</span><span><b>${esc(title)}</b><small>${esc(f.name)} · ${esc(SUBJ[subject]?.n||'Материал')}${stamp?' · '+fmtDay(stamp.slice(0,10)):''}</small></span></a>
      ${task?`<button class="btn ghost sm" data-act="open" data-id="${esc(task.id)}">Материал</button>`:''}</article>`).join('')}</div>
      <p class="muted" id="pdf-empty" hidden>Ничего не найдено. Проверь название или сократи запрос.</p>`:
    `<section class="sheet empty-pdf"><span class="pdf-tag">PDF</span><h2>Теория к занятиям</h2><p class="muted">${T()?'Прикрепи PDF и выбери, кому отправить. Срок и оценка не нужны.':'Здесь появятся PDF из материалов и занятий, которые пришлёт преподаватель.'}</p></section>`}
  </div>`;
}
function filterTheory(){
  const input=document.getElementById('pdf-search');
  if(!input)return;
  const term=input.value.trim().toLowerCase();
  const rows=document.querySelectorAll('.pdf-row');
  for(const row of rows)row.hidden=!row.textContent.toLowerCase().includes(term);
  document.getElementById('pdf-empty').hidden=Array.from(rows).some(row=>!row.hidden);
}
document.addEventListener('input',e=>{if(e.target.id==='pdf-search')filterTheory()});
function sendTheory(uid){
  if(!T()||!S.assets)return toast('Загрузка материалов сейчас недоступна.');
  const ref=S.db.collection('tasks').doc();
  const models=[...Atlas.entries].sort((a,b)=>a.title.localeCompare(b.title,'ru'));
  const uploaded=new Map();
  openDlg(`<h2>Отправить теорию</h2>
    <label class="pdf-drop">Выбери PDF или перетащи сюда<span>До 20 МБ на файл</span><input type="file" id="theory-files" multiple accept=".pdf,application/pdf"></label>
    <div id="pdf-names"></div>
    <label>Тема<input maxlength="140" name="title" placeholder="Например, регуляция транскрипции"></label>
    <label>Предмет<select name="subject">${subjOptions('bio')}</select></label>
    <label>Визуализация к теме<select name="model"><option value="">Без визуализации</option>${models.map(m=>`<option value="${m.id}">${esc(m.title)}</option>`).join('')}</select></label>
    <label>Комментарий<textarea name="body" placeholder="Какие страницы прочитать к занятию"></textarea></label>
    ${toBox(new Set(uid?[uid]:[]),'Кому отправить',true)}
    <p class="err" role="alert"></p>
    <div class="actions"><button class="btn ghost" data-dact="cancel">Отмена</button><button class="btn" data-dact="publish">Отправить PDF</button></div>`,{
    cancel:closeDlg,
    publish:async button=>{
      const to=fvAll('to'), title=fv('title').trim(), files=Array.from(input.files);
      if(!files.length)return dlgErr('Выбери PDF.');
      if(!title)return dlgErr('Укажи тему.');
      if(!to.length)return dlgErr('Выбери получателей.');
      const data={title,to,subject:fv('subject'),body:fv('body').trim(),kind:'material',due:'',max:null,links:[],files:[]};
      const model=models.find(m=>m.id===fv('model'));
      if(model)data.links.push(new URL('?bio=viz#'+model.id,location.href).href);
      const dialog=$('#dlg'), controls=[...dialog.querySelectorAll('input,textarea,select,button')];
      const prevent=e=>e.preventDefault();
      dialog.addEventListener('cancel',prevent);
      dialog.addEventListener('click',blockClose,true);
      function blockClose(e){if(e.target===dialog)e.stopImmediatePropagation()}
      controls.forEach(el=>el.disabled=true);
      dlgErr('');
      try{
        for(const file of files){
          if(!/\.pdf$/i.test(file.name)||!/^%PDF-/.test(await file.slice(0,5).text()))return dlgErr('Можно отправить только PDF. Проверь файл «'+file.name+'».');
          S.assets.validate(file,'application/pdf');
        }
        for(const file of files){
          button.textContent='Загрузка '+(data.files.length+1)+' из '+files.length;
          if(!uploaded.has(file))uploaded.set(file,{id:S.assets.newId(),done:false});
          const entry=uploaded.get(file);
          if(!entry.done){await S.assets.upload(file,{id:entry.id,type:'application/pdf'});entry.done=true}
          data.files.push({id:entry.id,name:file.name,type:'application/pdf'});
        }
        button.textContent='Отправляю…';
        data.updatedAt=data.createdAt=now();
        await ref.set(data);
        closeDlg();S.view='theory';delete S.fv['pdf-search'];window.scrollTo(0,0);
        toast('Теория отправлена. Получателей — '+to.length);
      }catch(error){
        dlgErr(error.code==='too_large'?'Один из файлов больше 20 МБ.':'Ошибка отправки. Проверь подключение и повтори попытку.');
      }finally{
        dialog.removeEventListener('cancel',prevent);dialog.removeEventListener('click',blockClose,true);
        controls.forEach(el=>el.disabled=false);button.textContent='Отправить PDF';
      }
    }
  });
  const input=$('#theory-files');
  input.onchange=()=>{
    const title=$('#dlgbox [name=title]');
    if(!title.value && input.files.length)title.value=input.files[0].name.replace(/\.pdf$/i,'').slice(0,140);
    $('#pdf-names').textContent=Array.from(input.files,f=>f.name).join(' · ');
    dlgErr('');
  };
}
