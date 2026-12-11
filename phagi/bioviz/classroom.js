'use strict';
// The platform owns history. A model's fragment is usable in a lesson or a bookmark.
const BVS={st:0,on:false,tab:'',previousView:'home',pending:null};
const bioSections=['viz','quiz','library','replication','repair','microbiology'];
function bvUrl(tab,fragment=''){
  const u=new URL(location.href);
  for(const key of ['task','review','lesson','occ','role','date','shadHw','mark','bio'])u.searchParams.delete(key);
  if(tab)u.searchParams.set('bio',tab);
  u.hash=fragment;
  return u;
}
function bvRoute(){
  const tab=new URL(location.href).searchParams.get('bio');
  return bioSections.includes(tab)?tab:'';
}
function bvOpen(tab,fragment=''){
  if(!bioSections.includes(tab))return;
  if(!BVS.on)history.replaceState({...history.state,phagiView:S.view},'');
  const u=bvUrl(tab,fragment);
  if(u.href!==location.href)history.pushState(null,'',u);
  S.view='bio';bvSync();render();window.scrollTo(0,0);
}
function bvSync(){
  const room=document.getElementById('bv-room'),host=document.getElementById('bvhost');
  const on=S.view==='bio' && ['teacher','student'].includes(S.mode) && (T()||S.joined);
  room.hidden=!on;document.body.classList.toggle('bvon',on);
  if(!on){
    if(BVS.on){
      Atlas.reset();bvFull(false);
      if(bvRoute())history.pushState({phagiView:S.view},'',bvUrl(''));
      if(window.BVHOST){BVHOST.on=false;if(BVS.st===2)BV.pause()}
      BVS.tab='';BVS.pending=null;BVS.want=null;
    }
    BVS.on=false;
    if(S.view!=='bio')BVS.previousView=S.view;
    return;
  }
  let tab=bvRoute(),command=BVS.want;
  BVS.want=null;
  if(!tab||command){
    if(!BVS.on)history.replaceState({...history.state,phagiView:BVS.previousView},'');
    tab=command&&command!=='viz'?'quiz':'viz';
    const u=bvUrl(tab);
    if(u.href!==location.href)history.pushState(null,'',u);
  }else if(!['viz','quiz'].includes(tab)){
    const old={replication:'g-fork',repair:'topic-dna',microbiology:'topic-micro'};
    history.replaceState(null,'',bvUrl('viz',old[tab]||''));tab='viz';
  }
  const model=tab==='viz'&&Atlas.current();
  const work=tab==='quiz'||!!(model&&!model.draw);
  const changed=tab!==BVS.tab||BVS.model!==model?.id;
  if(changed&&document.body.classList.contains('bvfull'))bvFull(false);
  BVS.on=true;BVS.tab=tab;BVS.model=model?.id;
  document.getElementById('bv-work').hidden=!work;host.hidden=!work;
  for(const a of room.querySelectorAll('[data-bio]')){
    if(a.dataset.bio===tab)a.setAttribute('aria-current','page');
    else a.removeAttribute('aria-current');
  }
  Atlas.show(tab);
  if(!work){
    BVS.pending=null;
    if(window.BVHOST?.on){BVHOST.on=false;if(BVS.st===2)BV.pause();bvFull(false)}
    return;
  }
  if(command||changed)BVS.pending=command||tab;
  const waking=window.BVHOST&&!BVHOST.on;
  if(window.BVHOST)BVHOST.on=true;
  if(BVS.st===2&&BVS.pending){
    const before=host.shadowRoot.querySelector('.module:not([hidden])');
    bvWant();
    if(waking&&before&&!before.hidden)BV.resume();
  }else if(!BVS.st)bvLoad();
}
document.addEventListener('click',e=>{
  const a=e.target.closest('#bv-room a[href],.campus-atlas a[href]');
  if(!a||e.defaultPrevented||e.button!==0||e.metaKey||e.ctrlKey||e.shiftKey||e.altKey)return;
  const u=new URL(a.href),tab=u.searchParams.get('bio');
  if(u.origin!==location.origin||u.pathname!==location.pathname||!bioSections.includes(tab))return;
  e.preventDefault();bvOpen(tab,u.hash);
});
window.addEventListener('popstate',e=>{
  if(!['teacher','student'].includes(S.mode))return;
  if(bvRoute())S.view='bio';
  else if(BVS.on)S.view=e.state?.phagiView||BVS.previousView||'home';
  else return;
  BVS.want=null;bvSync();render();
});
function bvModelTools(root){
  const style=document.createElement('link');
  style.rel='stylesheet';style.href='bioviz/classroom-models.css?v=1';
  const bar=document.createElement('div');bar.className='classroom-tools';
  const label=document.createElement('label'), select=document.createElement('select');
  label.append('Модель',select);
  let group=select;
  for(const node of root.querySelectorAll('.side .nav-group,.side [data-go]')){
    if(node.classList.contains('nav-group')){
      group=document.createElement('optgroup');group.label=node.textContent.trim();select.append(group);
    }else if(node.dataset.go!=='quiz'){
      const option=new Option(node.childNodes[0].textContent.trim(),node.dataset.go);group.append(option);
    }
  }
  select.onchange=()=>{bvOpen('viz',select.value==='replication'?'g-fork':select.value);};
  const voice=root.getElementById('voiceGlobal');
  const full=document.createElement('button');
  full.type='button';full.className='btn ghost';full.dataset.classroomFull='';
  full.textContent='На весь экран';full.setAttribute('aria-pressed','false');
  full.onclick=()=>bvFull(!document.body.classList.contains('bvfull'));
  bar.append(label);
  if(voice)bar.append(voice);
  bar.append(full);
  root.querySelector('main').prepend(bar);root.append(style);
  const sync=()=>{
    const active=root.querySelector('.module:not([hidden])');
    if(!active)return;
    const id=active.id.slice(2);label.hidden=id==='quiz';select.value=id;
    if(BVS.on && BVS.tab==='viz' && id==='quiz')bvOpen('quiz');
    else if(BVS.on && BVHOST.on && id!=='quiz' && id!=='replication' && id!==BVS.model)bvOpen('viz',id);
  };
  const watch=new MutationObserver(sync);
  for(const mod of root.querySelectorAll('.module'))watch.observe(mod,{attributes:true,attributeFilter:['hidden']});
  sync();
}
