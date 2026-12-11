'use strict';

const Atlas=(()=>{
  const topics={
    dna:'ДНК и хроматин', rna:'РНК и синтез белка', cell:'Биология клетки', micro:'Микробиология',
    human:'Физиология человека', neuro:'Нервная система', nature:'Растения и экология', methods:'Методы биологии'
  };
  // Keep the large legacy engine lazy. Its module IDs are checked against bv.js in tests.
  const legacy={
    dna:{dna:'ДНК в 3D'},
    rna:{protsyn:'Биосинтез белка',protein:'Задачи на биосинтез',prot3d:'Белки в 3D'},
    cell:{tour:'Экскурсия по клетке',cell:'Органоиды',chem:'Биохимия клетки',osmos:'Осмос',membrane:'Мембрана и транспорт',mitosis:'Митоз',meiosis:'Мейоз',energy:'Энергетический обмен'},
    micro:{bact:'Бактерии и вирусы',prok:'Архитектура прокариот',lac:'Lac-оперон'},
    human:{heart:'Сердце и кровообращение',digest:'Пищеварение и энергия',breath:'Дыхание',kidney:'Выделение',muscle:'Мышечное сокращение',cardiac:'Сердечный цикл'},
    neuro:{nerve:'Нервная регуляция',impulse:'Нервный импульс'},
    nature:{photo:'Фотосинтез',c4:'C4 и CAM-фотосинтез',cycles:'Жизненные циклы',ptrans:'Транспорт воды в растении',food:'Пищевые цепи',evo:'Отбор, дрейф и закон Харди — Вайнберга'},
    methods:{micro:'Микроскоп',methods:'Методы биологии'}
  };
  const entries=[...(window.PhagiModels||[])];
  for(const [folder,items] of Object.entries(legacy))for(const [id,title] of Object.entries(items))entries.push({folder,id,title});
  const byId=new Map(entries.map(m=>[m.id,m]));
  const keys=Object.keys(topics);
  const fragment=()=>location.hash.slice(1);
  const current=()=>byId.get(fragment());
  const topic=()=>keys.find(k=>'topic-'+k===fragment());
  const mount=document.getElementById('atlas');
  let timer=0, step=0, query='', lastPage='', lastModel;
  const storage=name=>'ph-atlas:'+meId()+':'+name;
  function read(name,otherwise){
    try{return JSON.parse(localStorage.getItem(storage(name)))??otherwise}catch{return otherwise}
  }
  function save(name,value){
    try{localStorage.setItem(storage(name),JSON.stringify(value))}catch{}
  }
  const ids=name=>[...new Set([read(name,[])].flat().filter(id=>byId.has(id)))];
  function art(key){
    const i=keys.indexOf(key);
    return `<span aria-hidden="true" class="topic-art" style="--x:${i%4*100/3}%;--y:${i>3?100:0}%"></span>`;
  }
  const arrow='<svg class="topic-arrow" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M5 19 19 5M6 5h13v13"/></svg>';
  function folderLink(key){
    const count=entries.filter(m=>m.folder===key).length;
    return `<a class="topic-link" data-topic="${key}" href="?bio=viz#topic-${key}">${art(key)}<span class="topic-info"><b>${topics[key]}</b><small>${count} ${plural(count,'модель','модели','моделей')}</small></span>${arrow}</a>`;
  }
  const link=(key,title)=>`<a href="?bio=viz${key?'#'+key:''}">${esc(title)}</a>`;
  function crumbs(folder,model){
    return `<div class="atlas-trail">${link('','Все разделы')}${folder?' / '+(model?link('topic-'+folder,topics[folder]):topics[folder]):''}</div>`;
  }
  function favorite(m){
    const on=ids('favorites').includes(m.id);
    return `<button class="atlas-star" data-star="${m.id}" aria-pressed="${on}" aria-label="Избранное · ${esc(m.title)}" title="${on?'Убрать из избранного':'В избранное'}">
      <svg viewBox="0 0 24 24" fill="${on?'currentColor':'none'}" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" aria-hidden="true"><path d="M6 4q0-1 1-1h10q1 0 1 1v17l-6-4-6 4z"/></svg></button>`;
  }
  function cards(list){
    return `<div class="atlas-cards">${list.map(m=>`<article>
      <a href="?bio=viz#${m.id}"><div class="atlas-thumb">${m.draw?
        `<svg viewBox="0 0 600 340" aria-hidden="true">${m.draw(Math.min(2,m.steps.length-1))}</svg>`:art(m.folder)}</div>
        <span class="model-text"><small>${topics[m.folder]} · ${m.steps?m.steps.length+' '+plural(m.steps.length,'этап','этапа','этапов'):'Интерактив'}</small><b>${esc(m.title)}</b></span></a>
      ${favorite(m)}</article>`).join('')}</div>`;
  }
  const normalize=s=>s.toLowerCase().replaceAll('ё','е').replace(/[^а-яa-z0-9]+/g,' ').trim();
  function results(){
    const folder=topic(),fav=fragment()==='favorites',search=normalize(query);
    let list=entries;
    if(fav)list=ids('favorites').map(id=>byId.get(id));
    if(folder)list=list.filter(m=>m.folder===folder);
    if(search){
      const terms=search.split(' ');
      list=list.filter(m=>{
        const text=normalize([topics[m.folder],m.title,m.summary,...(m.steps||[]).flat()].join(' '));
        return terms.every(t=>text.includes(t));
      });
    }
    const box=document.getElementById('atlas-results');
    if(!search&&!folder&&!fav){
      const recent=ids('recent').slice(0,3).map(id=>byId.get(id));
      box.innerHTML=`<div class="atlas-folders">${keys.map(folderLink).join('')}</div>
        ${recent.length?'<h2>Недавно открыты</h2>'+cards(recent):''}`;
    }else{
      box.innerHTML=`<h2>${fav?'Избранное':topics[folder]||'Результаты'} <small>${list.length}</small></h2>
        ${list.length?cards(list):`<p class="muted">${search?'Совпадений нет. Попробуй другое название.':'Нажми на закладку в карточке модели, чтобы добавить её сюда.'}</p>`}`;
    }
  }
  function catalogue(){
    mount.innerHTML=`${topic()||fragment()==='favorites'?crumbs(topic()):''}
      <div class="atlas-search"><label><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/></svg>
        <input type="search" aria-label="Поиск по визуализациям" placeholder="${topic()?'Поиск в разделе':fragment()==='favorites'?'Поиск в избранном':'Поиск по '+entries.length+' моделям'}"  value="${esc(query)}"></label>
        ${fragment()==='favorites'?link('','Все модели'):link('favorites','Избранное')}</div>
      <div id="atlas-results"></div>`;
    const input=mount.querySelector('input');
    input.oninput=()=>{query=input.value;results()};
    results();
  }
  function stop(){
    clearInterval(timer);timer=0;
    const play=mount.querySelector('[data-play]');
    if(play)play.textContent='▶ Пуск';
  }
  function frame(m,next){
    step=next;
    const [title,note]=m.steps[step];
    const svg=mount.querySelector('.model-figure');
    svg.innerHTML=m.draw(step);
    svg.setAttribute('aria-label',m.title+' · '+title);
    mount.querySelector('.model-note').innerHTML=`<small>Этап ${step+1} из ${m.steps.length}</small><h3>${esc(title)}</h3><p>${esc(note)}</p>`;
    for(const button of mount.querySelectorAll('[data-step]'))button.setAttribute('aria-pressed',String(+button.dataset.step===step));
    mount.querySelector('[data-prev]').disabled=step===0;
    mount.querySelector('[data-next]').textContent=step===m.steps.length-1?'Сначала ↺':'Далее →';
    if(step===m.steps.length-1)stop();
    save('step:'+m.id,step);
  }
  function player(m){
    const src=/^https:\/\//.test(m.source)?`<a href="${esc(m.source)}" target="_blank" rel="noopener">Источник ↗</a>`:'';
    mount.insertAdjacentHTML('beforeend',`<div class="model-player">
      <div class="campus-row"><h2>${esc(m.title)}</h2><div class="model-actions"><button class="atlas-star" data-copy title="Скопировать ссылку" aria-label="Скопировать ссылку на модель"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="m9 15 6-6m-4-3 2-2a5 5 0 0 1 7 7l-2 2m-5 5-2 2a5 5 0 0 1-7-7l2-2"/></svg></button>${favorite(m)}</div></div>
      <p class="muted">${esc(m.summary)}</p>
      <div class="model-layout">
        <div class="model-stage"><div class="model-scroll"><svg class="model-figure" viewBox="0 0 600 340" role="img"></svg></div>
        <div class="model-tools"><button data-play>▶ Пуск</button><button data-zoom aria-pressed="false">Увеличить</button><button data-present aria-pressed="false">На весь экран</button>${src}</div></div>
        <div class="model-aside">
          <div class="model-steps">${m.steps.map(([t],i)=>`<button data-step="${i}" aria-label="${i+1}. ${esc(t)}">${i+1}</button>`).join('')}</div>
          <div class="model-note" aria-live="polite"></div>
          <div class="model-controls"><button data-prev class="btn ghost">← Назад</button><button data-next class="btn">Далее →</button></div>
        </div>
      </div></div>`);
    const saved=read('step:'+m.id,0);
    frame(m,Number.isInteger(saved)&&m.steps[saved]?saved:0);
  }
  function reset(){
    stop();lastPage='';query='';lastModel=null;mount.replaceChildren();
  }
  function show(tab){
    const key=tab+':'+fragment()+':'+meId();
    if(key===lastPage)return;
    const m=tab==='viz'&&current();
    if(!m&&!lastModel)query='';
    stop();lastPage=key;lastModel=m;
    mount.replaceChildren();
    if(tab!=='viz')return;
    if(!m)return catalogue();
    save('recent',[m.id,...ids('recent').filter(id=>id!==m.id)].slice(0,3));
    mount.innerHTML=crumbs(m.folder,true);
    if(m.draw)player(m);
  }
  mount.addEventListener('click',e=>{
    if(e.target.closest('.atlas-trail a'))query='';
    const button=e.target.closest('button');
    if(!button)return;
    const data=button.dataset,m=current();
    if(data.star){
      const list=ids('favorites'),id=data.star;
      save('favorites',list.includes(id)?list.filter(x=>x!==id):[id,...list]);
      if(fragment()==='favorites')results();
      else{const parent=button.parentNode;button.outerHTML=favorite(byId.get(id));parent.querySelector('[data-star]')?.focus({preventScroll:true})}
      return;
    }
    if(!m?.draw)return;
    if('present' in data)return bvFull(!document.body.classList.contains('bvfull'));
    if('copy' in data){
      const url=new URL('?bio=viz#'+m.id,location.href).href;
      const fallback=()=>window.prompt('Ссылка на модель',url);
      if(!navigator.clipboard)return fallback();
      return navigator.clipboard.writeText(url).then(()=>toast('Ссылка на модель скопирована'),fallback);
    }
    if('zoom' in data){
      const zoom=mount.querySelector('.model-scroll').classList.toggle('zoom');
      button.textContent=zoom?'Уменьшить':'Увеличить';button.setAttribute('aria-pressed',String(zoom));
      return;
    }
    if('play' in data){
      if(timer)return stop();
      if(step===m.steps.length-1)frame(m,0);
      button.textContent='Ⅱ Пауза';
      timer=setInterval(()=>frame(m,step+1),5500);
      return;
    }
    stop();
    if(data.step!==undefined)frame(m,+data.step);
    if('next' in data)frame(m,(step+1)%m.steps.length);
    if('prev' in data&&step)frame(m,step-1);
  });
  document.addEventListener('keydown',e=>{
    if(!lastModel?.draw||e.altKey||e.ctrlKey||e.metaKey||e.shiftKey||e.defaultPrevented||document.querySelector('dialog[open],#nav.expanded,#thmenu:not([hidden])'))return;
    if(e.key!=='ArrowLeft'&&e.key!=='ArrowRight')return;
    if(mount.querySelector('.model-scroll.zoom')||e.target.closest('input,textarea,select,[contenteditable]'))return;
    e.preventDefault();stop();
    frame(lastModel,Math.max(0,Math.min(lastModel.steps.length-1,step+(e.key==='ArrowRight'?1:-1))));
  });
  document.addEventListener('visibilitychange',()=>{if(document.hidden)stop()});
  return {current,folderLink,reset,show,entries};
})();
