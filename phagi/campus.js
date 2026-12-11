'use strict';

function campusMenu(items,cur,kb){
  const main=['home','cal','tasks','bio'];
  const order=[...main,'theory','cards','forest','track','marks','sum','journal','people'];
  const list=order.map(id=>items.find(x=>x[0]===id)).filter(Boolean);
  const buttons=list.map((entry,i)=>campusNavItem(entry,i,cur,kb));
  return buttons.slice(0,4).join('')+`<div id="more-links">${buttons.slice(4).join('')}</div>
    <button id="more-toggle" aria-expanded="false" aria-controls="more-links" class="${main.includes(cur)?'':'selected'}">
      <span class="ni"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12h1m6.5 0h1m6.5 0h1" stroke-width="3"/></svg></span>
      <span class="nl">Ещё</span>
    </button>`;
}
function closeNavigation(){
  document.getElementById('nav').classList.remove('expanded');
  document.getElementById('more-toggle')?.setAttribute('aria-expanded','false');
}
document.addEventListener('click',e=>{
  if(e.target.closest('#more-toggle')){
    const open=document.getElementById('nav').classList.toggle('expanded');
    document.getElementById('more-toggle').setAttribute('aria-expanded',String(open));
    if(open)document.querySelector('#more-links button')?.focus({preventScroll:true});
  }else closeNavigation();
});
document.addEventListener('keydown',e=>{
  if(e.key==='Escape' && document.querySelector('#nav.expanded')){
    closeNavigation();
    document.getElementById('more-toggle')?.focus();
  }
});
function campusHeading(first,second,third,late){
  const teacher=T(), label=teacher?'':S.myLabel;
  const stats=teacher?
    [[first,'На проверку','journal'],[third,'Занятий за 7 дней','cal'],[second,'Активных заданий','tasks'],[S.people.length,'Учениц','people']]:
    [[first,'К сдаче','tasks'],[second,'К повторению','cards'],[third,'Ошибок','marks']];
  const lead=teacher
    ?(first?'В очереди на проверку '+first+' '+plural(first,'работа','работы','работ')+'.':'Все сданные работы проверены.')
    :(late?'Просрочено '+late+' '+plural(late,'задание','задания','заданий')+'.':first?'Загляни в задания, чтобы сверить сроки.':'Все задания сданы.');
  const quick=teacher?
    [['newtask','Новое задание','tasks'],['newevent','Событие','cal'],['sendpdf','Отправить PDF','file'],['newdeck','Колода','cards']]:
    [['go',first?'Мои задания':'Мои уроки',first?'tasks':'cal'],['go','Теория PDF','theory'],['go','Карточки','cards']];
  return `<section class="welcome"><div class="welcome-copy">
    <div class="campus-date">${esc(heroKick())}</div><h1>${heroGreet()}${label?', '+esc(label):''}!</h1>
    <p>${lead}</p></div>
    <div class="shortcuts">${quick.map(([act,title,id])=>`<button data-act="${act}" data-v="${id}"><svg viewBox="0 0 24 24" aria-hidden="true">${IC[id]}</svg>${title}</button>`).join('')}</div>
    </section>
    <div class="campus-stats">${stats.map(([n,title,id])=>`<button data-act="go" data-v="${id}"><b>${n}</b><span>${title}</span></button>`).join('')}</div>`;
}
function campusAtlas(){
  return `<section class="campus-atlas"><div class="campus-row"><h2>Атлас</h2><button class="back" data-act="go" data-v="bio">Все разделы →</button></div>
    <div class="sample-list">${['dna','micro','human','neuro'].map(Atlas.folderLink).join('')}</div>
    </section>`;
}
