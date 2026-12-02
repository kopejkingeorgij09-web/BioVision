/* Keep the selected occurrence independent of calendar cells replaced by snapshots. */
let calendarDrag=null, calendarPick=null, calendarRelease=null, calendarSaving=false;
const calendarMoveSource='.calendar-manage [data-calendar-move]';
const calendarMoveDate='.calendar-manage [data-calendar-date]';
const calendarMoveAllowed=()=>S.view==='cal'&&canManageCalendar()&&!$('#dlg').open;

function calendarMoveAttrs(o){
  if(!canManageCalendar()||!['ev','due'].includes(o.type))return '';
  const item=o.type==='due'?deadlineMoveItem(o.task):eventMoveItem(o.ev,o.key,o.date);
  return `data-calendar-move="${item.type}" data-move-id="${esc(item.id)}" data-move-key="${item.key||''}" data-move-day="${item.from}" data-move-title="${esc(item.title)}"`;
}
const deadlineMoveItem=task=>({type:'due',id:tColl(task)+'/'+task.id,title:calendarDeadlineTitle(task),from:task.due});
const eventMoveItem=(ev,key,day)=>({type:'ev',id:ev.id,title:ev.title,key,from:day});
function calendarMoveItem(el){
  const {calendarMove:type,moveId:id,moveDay:from,moveKey:key,moveTitle:title}=el.dataset;
  return {type,id,from,key,title};
}

function setCalendarPick(pick){calendarPick=pick;paintCalendarMove()}
function paintCalendarMove(){
  const root=$('#main .calendar-manage');
  if(!root){calendarPick=null;endCalendarDrag();return}
  const moving=calendarDrag?.active, chosen=calendarPick?.item;
  const source=moving?calendarDrag.item:chosen;
  const bar=root.querySelector('.calendar-move-bar');
  root.querySelector('[data-act="calmove"]').setAttribute('aria-pressed',String(!!calendarPick));
  root.classList.toggle('calendar-picking-date',!!chosen);
  const instructions=calendarSaving?'Сохраняю новую дату…':chosen?`Выберите новую дату для «${chosen.title}».`:'Выберите событие или срок ДЗ.';
  if(bar.firstElementChild.textContent!==instructions)bar.firstElementChild.textContent=instructions;
  bar.hidden=!calendarPick;
  bar.lastElementChild.disabled=calendarSaving;
  for(const entry of root.querySelectorAll('[data-calendar-move]')){
    entry.classList.toggle('calendar-drag-source',!!source&&entry.dataset.moveId===source.id&&entry.dataset.moveDay===source.from&&entry.dataset.moveKey===(source.key||''));
  }
  for(const cell of root.querySelectorAll('[data-calendar-date]')){
    cell.classList.toggle('calendar-drop-target',!!moving&&cell.dataset.calendarDate===calendarDrag.to);
  }
  document.body.classList.toggle('calendar-dragging',!!moving);
  const preview=root.querySelector('.calendar-drag-preview');
  preview.hidden=!moving;
  if(moving){preview.textContent=source.title;placeCalendarPreview(preview,calendarDrag.point)}
}
function placeCalendarPreview(preview,point){
  const left=Math.max(6,Math.min(point.x+14,window.innerWidth-226));
  const top=Math.max(6,Math.min(point.y+14,window.innerHeight-62));
  preview.style.transform=`translate(${left}px, ${top}px)`;
}
function calendarMoveError(err){
  if(/changed|изменил(ось|ся)/i.test(err?.message||''))return 'Дата уже изменилась. Выберите событие заново.';
  if(err?.code==='unavailable')return 'Не удалось сохранить перенос. Проверьте соединение и попробуйте ещё раз.';
  return err?.message||'Не удалось сохранить перенос. Попробуйте ещё раз.';
}
async function saveCalendarMove(item,to){
  if(!canManageCalendar()||calendarSaving||!to||item.from===to)return false;
  calendarSaving=true;paintCalendarMove();
  try{
    if(item.type==='due')await S.db.moveCalendarDeadline(item.id,item.from,to);
    else await S.db.moveCalendarEvent(item.id,item.key,item.from,to);
    toast((item.type==='due'?'Срок ДЗ перенесён на ':'Событие перенесено на ')+fmtDay(to));
    return true;
  }finally{
    calendarSaving=false;paintCalendarMove();
  }
}
async function pickCalendarDestination(item,to){
  if(calendarSaving)return;
  if(item.from===to){setCalendarPick(null);return}
  try{if(await saveCalendarMove(item,to))setCalendarPick(null)}catch(err){
    if(S.view==='cal')setCalendarPick(/changed|изменил(ось|ся)/i.test(err?.message||'')?{}:{item});
    toast(calendarMoveError(err));
  }
}
function openCalendarMove(item,back=closeDlg){
  openDlg(`<h2>${item.type==='due'?'Перенести срок ДЗ':'Перенести событие'}</h2><p>${esc(item.title)}</p>
    <label>Новая дата<input type="date" name="day" value="${item.from}"></label><p class="err" role="alert"></p>
    <div class="actions"><button class="btn ghost" data-dact="cancel">Назад</button><button class="btn" data-dact="save">Перенести</button></div>`,{
    cancel:back,
    save:async()=>{
      const field=$('#dlgbox [name="day"]'),to=field.value;
      if(!to)return dlgErr('Выберите дату');
      try{await saveCalendarMove(item,to)}catch(err){return dlgErr(calendarMoveError(err))}
      if(field.isConnected&&$('#dlg').open){
        if(S.view==='cal'){S.calDay=to;S.calMonth=null}
        back();
      }
    }
  });
}
const openEventMove=(ev,key,day)=>openCalendarMove(eventMoveItem(ev,key,day),()=>openOcc('ev',ev.id,key));
const calendarDateAt=(x,y)=>document.elementFromPoint(x,y)?.closest(calendarMoveDate)?.dataset.calendarDate;

function endCalendarDrag(){
  const drag=calendarDrag;
  if(!drag)return;
  calendarDrag=null;
  if(drag.pointer!=null&&drag.capture.hasPointerCapture?.(drag.pointer))drag.capture.releasePointerCapture(drag.pointer);
  document.body.classList.remove('calendar-dragging');
  return drag;
}
function startCalendarDrag(e){
  const secondary=e.button===2||(e.button===0&&e.ctrlKey);
  const primary=e.button===0&&!e.ctrlKey&&!e.metaKey&&!e.shiftKey&&!e.altKey;
  if(primary&&!calendarDrag)calendarRelease=null;
  if((!secondary&&!primary)||calendarSaving||!calendarMoveAllowed()||e.pointerType==='touch')return;
  if(primary&&calendarDrag?.contextMenu){fallbackCalendarDrag();return}
  if(calendarDrag)return;
  const entry=e.target.closest(calendarMoveSource);
  if(!entry)return;
  const item=calendarMoveItem(entry), chosen=calendarPick?.item;
  if(primary&&chosen&&(chosen.id!==item.id||chosen.from!==item.from||chosen.key!==item.key))return;
  calendarRelease=null;
  const capture=$('#main');
  calendarDrag={item,x:e.clientX,y:e.clientY,button:e.button,pointer:e.pointerId,capture,secondary};
  // Keep the original target of a stationary primary click. Capture it only after movement.
  if(secondary){e.preventDefault();captureCalendarPointer(calendarDrag);setCalendarPick(null)}
}
function captureCalendarPointer(drag){
  if(drag.pointer!=null)try{drag.capture.setPointerCapture(drag.pointer)}catch{}
}
const calendarDragMoved=(drag,e)=>Math.hypot(e.clientX-drag.x,e.clientY-drag.y)>=5;
function moveCalendarDrag(e){
  const drag=calendarDrag;
  if(!drag||(e.pointerId!=null&&e.pointerId!==drag.pointer))return;
  if(!calendarMoveAllowed()){endCalendarDrag();paintCalendarMove();return}
  if(!drag.active&&!calendarDragMoved(drag,e))return;
  e.preventDefault();
  drag.point={x:e.clientX,y:e.clientY};
  const to=calendarDateAt(e.clientX,e.clientY);
  const target=to===drag.item.from?null:to;
  if(drag.active&&drag.to===target){
    placeCalendarPreview($('#main .calendar-drag-preview'),drag.point);
    return;
  }
  if(!drag.active)captureCalendarPointer(drag);
  drag.active=true;
  drag.to=target;
  calendarPick=null;
  paintCalendarMove();
}
function finishCalendarDrag(e){
  const drag=calendarDrag;
  if(!drag||(e.pointerId!=null?e.pointerId!==drag.pointer:e.button!==drag.button))return;
  endCalendarDrag();
  const moved=drag.active||calendarDragMoved(drag,e);
  if(!moved&&!drag.secondary)return;
  e.preventDefault();
  calendarRelease={x:e.clientX,y:e.clientY,expires:performance.now()+500,suppressClick:drag.button===0};
  if(!calendarMoveAllowed()){paintCalendarMove();return}
  if(!moved){setCalendarPick({item:drag.item});return}
  const to=calendarDateAt(e.clientX,e.clientY);
  setCalendarPick(null);
  if(to&&to!==drag.item.from)pickCalendarDestination(drag.item,to);
}
function fallbackCalendarDrag(e){
  if(e?.pointerId!=null&&e.pointerId!==calendarDrag?.pointer)return;
  const drag=endCalendarDrag();
  if(!drag)return;
  if((drag.secondary||drag.active)&&calendarMoveAllowed())setCalendarPick({item:drag.item});
  else paintCalendarMove();
}
function recentCalendarRelease(e){
  return calendarRelease&&calendarRelease.expires>=performance.now()&&Math.hypot(calendarRelease.x-e.clientX,calendarRelease.y-e.clientY)<4;
}

function bindCalendarMove(){
  document.addEventListener('pointerdown',startCalendarDrag,true);
  document.addEventListener('pointermove',moveCalendarDrag,true);
  document.addEventListener('pointerup',finishCalendarDrag,true);
  document.addEventListener('pointercancel',fallbackCalendarDrag,true);
  document.addEventListener('lostpointercapture',fallbackCalendarDrag,true);
  // A desktop host can emit the mouse events without their PointerEvent counterparts.
  document.addEventListener('mousedown',startCalendarDrag,true);
  document.addEventListener('mousemove',moveCalendarDrag,true);
  document.addEventListener('mouseup',finishCalendarDrag,true);
  window.addEventListener('blur',fallbackCalendarDrag);
  document.addEventListener('dragstart',e=>{
    if(calendarMoveAllowed()&&e.target.closest(calendarMoveSource))e.preventDefault();
  },true);
  document.addEventListener('contextmenu',e=>{
    if(!calendarMoveAllowed())return;
    if(recentCalendarRelease(e)){e.preventDefault();return}
    const entry=e.target.closest(calendarMoveSource);
    if(!entry&&!calendarDrag)return;
    e.preventDefault();
    if(calendarSaving)return;
    if(calendarDrag){calendarDrag.contextMenu=true;calendarDrag.secondary=true;return}
    setCalendarPick({item:calendarMoveItem(entry)});
  },true);
  document.addEventListener('click',e=>{
    if(!calendarMoveAllowed())return;
    const entry=e.target.closest(calendarMoveSource);
    const day=e.target.closest(calendarMoveDate)?.dataset.calendarDate;
    if((e.ctrlKey&&entry)||(calendarRelease?.suppressClick&&recentCalendarRelease(e)&&e.detail)){e.preventDefault();e.stopImmediatePropagation();return}
    if(!calendarPick)return;
    const item=calendarPick.item;
    if(!(item?day:entry))return;
    e.preventDefault();e.stopImmediatePropagation();
    if(item){endCalendarDrag();pickCalendarDestination(item,day)}
    else setCalendarPick({item:calendarMoveItem(entry)});
  },true);
  document.addEventListener('keydown',e=>{
    if(e.key!=='Escape'||(!calendarDrag&&!calendarPick)||!calendarMoveAllowed())return;
    e.preventDefault();e.stopImmediatePropagation();
    endCalendarDrag();setCalendarPick(null);
  },true);
}
