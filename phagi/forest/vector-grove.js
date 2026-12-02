window.PhagiVectorGrove = (() => {
  'use strict';

  const NS = 'http://www.w3.org/2000/svg';
  const WIDTH = 1200;
  const HEIGHT = 720;
  const MIN_DISTANCE = 4;
  const DEFAULT_CAMERA = {angle:-2.67,tilt:.16,distance:11};
  const PLANT_H = 165;
  const clamp = (value,min,max) => Math.max(min,Math.min(max,value));
  const number = (value,fallback) => Number.isFinite(Number(value)) ? Number(value) : fallback;
  const rounded = value => Math.round(value*100)/100;
  let nextGrove=0;

  function random(seed) {
    return () => {
      seed=(Math.imul(seed,1664525)+1013904223)>>>0;
      return seed/4294967296;
    };
  }
  function svg(tag, attributes={}) {
    const node=document.createElementNS(NS,tag);
    for(const [name,value] of Object.entries(attributes))node.setAttribute(name,value);
    return node;
  }
  const paint = (prefix,id) => 'url(#'+prefix+'-'+id+')';

  function landscapeDefinitions(prefix) {
    const id = name => prefix+'-'+name;
    return `
      <linearGradient id="${id('sky')}" x1=".2" y1="0" x2=".68" y2="1">
        <stop stop-color="#6c7963"/><stop offset=".46" stop-color="#aea985"/><stop offset="1" stop-color="#7e8d70"/>
      </linearGradient>
      <radialGradient id="${id('sky-light')}" cx=".67" cy=".2" r=".72">
        <stop stop-color="#f8ddb0"/><stop offset=".45" stop-color="#d7bb84" stop-opacity=".65"/><stop offset="1" stop-color="#c1b68c" stop-opacity="0"/>
      </radialGradient>
      <linearGradient id="${id('far-green')}" x1="0" y1="0" x2=".85" y2="1">
        <stop stop-color="#78816a"/><stop offset=".65" stop-color="#889674"/><stop offset="1" stop-color="#9da684"/>
      </linearGradient>
      <linearGradient id="${id('field')}" x1=".36" y1=".1" x2=".6" y2=".97">
        <stop stop-color="#8e9b64"/><stop offset=".31" stop-color="#9ba654"/><stop offset=".62" stop-color="#758e42"/><stop offset="1" stop-color="#385632"/>
      </linearGradient>
      <radialGradient id="${id('glade-light')}" cx=".59" cy=".38" r=".67">
        <stop stop-color="#e4dc84" stop-opacity=".86"/><stop offset=".35" stop-color="#c2c86e" stop-opacity=".42"/><stop offset="1" stop-color="#9ca957" stop-opacity="0"/>
      </radialGradient>
      <radialGradient id="${id('mist')}">
        <stop stop-color="#ded4a5" stop-opacity=".68"/><stop offset=".53" stop-color="#c6c59c" stop-opacity=".3"/><stop offset="1" stop-color="#c0c6a9" stop-opacity="0"/>
      </radialGradient>
      <linearGradient id="${id('beam')}" x1=".85" y1="0" x2=".12" y2=".85">
        <stop stop-color="#ffebb4" stop-opacity="0"/><stop offset=".28" stop-color="#ffdf93" stop-opacity=".31"/><stop offset="1" stop-color="#f7e2a8" stop-opacity="0"/>
      </linearGradient>
      <linearGradient id="${id('shadow-edge')}">
        <stop stop-color="#142d25" stop-opacity=".74"/><stop offset=".22" stop-color="#142d25" stop-opacity=".26"/><stop offset=".53" stop-color="#142d25" stop-opacity="0"/>
        <stop offset=".76" stop-color="#1b3024" stop-opacity=".04"/><stop offset="1" stop-color="#152a23" stop-opacity=".51"/>
      </linearGradient>
      <linearGradient id="${id('shade-ground')}" x1="0" y1="0" x2="0" y2="1">
        <stop stop-color="#142c21" stop-opacity="0"/><stop offset=".48" stop-color="#142c21" stop-opacity=".03"/><stop offset="1" stop-color="#101e1b" stop-opacity=".52"/>
      </linearGradient>
      <linearGradient id="${id('cast-shadow')}" x1="1" y1="0" x2="0" y2="1">
        <stop stop-color="#162c23" stop-opacity=".5"/><stop offset=".46" stop-color="#294434" stop-opacity=".35"/><stop offset="1" stop-color="#2b4631" stop-opacity="0"/>
      </linearGradient>
      <radialGradient id="${id('contact-shadow')}">
        <stop stop-color="#172c21" stop-opacity=".64"/><stop offset="1" stop-color="#1e3a23" stop-opacity="0"/>
      </radialGradient>
      <path id="${id('silhouette-spruce')}" d="M-1 0-2-29-36-26-26-35-44-31-31-45-24-54-35-49-25-63-18-73-28-68-18-85-13-96-19-91-12-105-10-113-13-110-7-125-4-137-6-134 0-165 6-135 4-138 12-113 9-119 14-99 11-104 24-79 17-83 30-62 23-63 39-41 27-43 43-30 33-31 34-24 4-29 3 0Z"/>
      <path id="${id('silhouette-pine')}" d="M-2 0-4-46-9-67-18-76-11-76-5-69-7-92-31-93-45-105-60-104-52-116-69-120-61-135-45-143-33-141-29-153-6-162 9-162 16-168 36-159 39-152 62-147 66-134 59-125 50-125 58-112 44-103 29-104 17-92 6-94 4-76 6-57 2-38 2 0Z"/>
      <path id="${id('silhouette-birch')}" d="M-3 0-4-51-9-64-23-63-22-75-36-77-37-90-53-98-47-114-57-127-42-134-41-147-23-151-18-161-4-157 11-170 24-159 37-155 39-146 53-144 58-129 43-118 50-111 34-102 32-89 16-87 13-75 4-65 4-48 3 0Z"/>
    `;
  }

  function distantTrees(prefix) {
    const rand=random(72032);
    const layers=[
      {count:80,colors:['#687c69','#71836e','#7c8b73','#849079'],floor:386,height:105,opacity:.57},
      {count:57,colors:['#5c735c','#627760','#708268','#748571'],floor:416,height:142,opacity:.72},
      {count:44,colors:['#4f674e','#567057','#617658','#688261'],floor:446,height:170,opacity:.81}
    ];
    return layers.map((layer,index) => {
      const trees=[];
      for(let i=0;i<layer.count;i++){
        const spread=(i+rand())/layer.count;
        const edge=Math.pow(Math.abs(spread-.51)*2,1.3);
        const x=spread*1280-40;
        const y=layer.floor+edge*(28-index*8)+(rand()-.5)*31-31*Math.pow(spread,2);
        const size=(rand()*.65+.39+edge*.49)*layer.height/PLANT_H;
        const type=rand()<.11?'pine':rand()<.26?'birch':'spruce';
        const color=layer.colors[Math.floor(rand()*layer.colors.length)];
        trees.push(`<use href="#${prefix}-silhouette-${type}" transform="translate(${rounded(x)} ${rounded(y)}) scale(${rounded(size*(rand()*.43+.65))} ${rounded(size)})" fill="${color}"/>`);
      }
      return `<g opacity="${layer.opacity}">${trees.join('')}</g>`;
    }).join('');
  }

  function atmosphericProps() {
    // Tall silhouettes close the sides around the opening in the distance.
    return [
      [-.085,.76,1.17,'spruce','#213d32',.88], [.061,.65,1.04,'spruce','#2b4939',.82], [.125,.58,.87,'spruce','#334b37',.79],
      [.188,.60,.83,'birch','#536648',.75], [.225,.54,.73,'spruce','#49614a',.74], [.285,.525,.52,'birch','#607550',.70],
      [.305,.517,.61,'spruce','#586c4e',.67], [.352,.50,.44,'spruce','#708265',.71], [.404,.531,.31,'pine','#738765',.66],
      [.618,.506,.46,'spruce','#617e62',.56], [.655,.492,.63,'pine','#677754',.64], [.704,.483,.59,'spruce','#5e7258',.72],
      [.746,.525,.86,'pine','#637654',.72], [.800,.550,.91,'birch','#597751',.78], [.853,.56,.73,'spruce','#4e6d50',.76],
      [.889,.597,1.02,'spruce','#3a5943',.78], [.978,.616,1.10,'birch','#3f5b42',.90], [1.035,.668,1.21,'spruce','#304b39',.90]
    ];
  }

  function fieldDetail() {
    const rand=random(7729);
    const colors=['#405939','#6c813d','#88a358','#a0aa62','#c5c674','#c3bd68'];
    const strokes=colors.map(()=>[]);
    for(let i=0;i<1050;i++){
      const depth=Math.pow(rand(),.91),x=rand()*WIDTH,y=458+depth*280;
      const len=2+depth*depth*(2+rand()*12);
      const fix=(n)=>Math.round(n*10)/10;
      const where=Math.min(colors.length-1,Math.floor(rand()*colors.length));
      const direction=(rand()-.5)*len*.6;
      if(rand()<.43){
        strokes[where].push(`M${fix(x)} ${fix(y)}l${fix(direction)} ${fix(-len*.48)}l${fix(len*.25)} ${fix(len*.32)}`);
      } else {
        strokes[where].push(`M${fix(x)} ${fix(y)}q${fix(len*.48)} ${fix(-len*.11)} ${fix(len)} ${fix(-len*.06)}`);
      }
    }
    return strokes.map((line,i)=>`<path d="${line.join('')}" fill="none" stroke="${colors[i]}" stroke-width="${i===0?1.15:.8}" stroke-linecap="round" opacity="${i<3?.54:.49}"/>`).join('');
  }

  function fern(x,y,scale,flip) {
    const leaves=[];
    for(let i=0;i<8;i++){
      const t=i/8, xx=12*t+24*t*t, yy=-61*t+12*t*t;
      const width=(1-t)*23+4;
      leaves.push(`M${xx} ${yy}q${-width*.8} ${-width*.86} ${-width} ${-width*.48}q${width*.24} ${width*.55} ${width} ${width*.48}M${xx} ${yy}q${width*.25} ${-width*.86} ${width} ${-width*.66}q${-width*.34} ${width*.53} ${-width} ${width*.66}`);
    }
    return `<g transform="translate(${x} ${y}) scale(${flip?-scale:scale} ${scale})"><path d="M0 0Q7-36 37-52" stroke="#59734a" stroke-width="1.25" fill="none"/><path d="${leaves.join('')}" fill="#536f41"/></g>`;
  }

  function closePlants() {
    const rand=random(4194);
    let flowers='', stems='';
    for(let i=0;i<49;i++){
      const left=i<25;
      const x=left?rand()*247:WIDTH-247+rand()*247;
      const y=665+rand()*75;
      const stem=7+rand()*33, tip=x+(rand()-.5)*12;
      const put=(n)=>Math.round(n*10)/10;
      stems+=`M${put(x)} ${put(y)}Q${put(x-2)} ${put(y-stem*.6)} ${put(tip)} ${put(y-stem)}M${put(x)} ${put(y-4)}q-3 -8 -9 -10q2 8 9 10`;
      if(rand()<.42){
        const flower=3+rand()*2.2;
        flowers+=`<path d="M0 0q${-flower*1.1} ${-flower*1.3} ${-flower*1.7} 0q${flower*.8} ${flower*.55} ${flower*1.7} 0q${flower*.7} ${flower*.8} ${flower*1.47} 0q${-flower*.3} ${-flower*1.2} ${-flower*1.47} 0q${flower*.1} ${-flower*1.7} ${-flower*.8} ${-flower*1.4}q${-flower*.24} ${flower} ${flower*.8} ${flower*1.4}Z" transform="translate(${put(tip)} ${put(y-stem)})" fill="${rand()<.62?'#d6b660':'#aa9c51'}"/>`;
      }
    }
    return '<g opacity=".87"><path d="'+stems+'" fill="none" stroke="#82934b" stroke-width="1.1"/>'+flowers+'</g>'+
      [[15,715,1.4,false],[91,742,1.55,true],[148,734,1.08,false],[218,737,1.29,true],
       [1069,742,1.32,true],[1137,734,1.25,false],[1205,724,1.63,true]].map(data=>fern(...data)).join('');
  }

  function makeLandscape(prefix) {
    const fill = name => paint(prefix,name);
    return `
      <g data-layer="distance" pointer-events="none">
        <path d="M-120-120H1320V840H-120Z" fill="${fill('sky')}"/>
        <rect x="-100" width="1400" height="510" fill="${fill('sky-light')}"/>
        <path d="M-80 420V234C80 265 172 215 302 263S504 342 635 318 891 215 1030 258 1159 291 1270 237V430Z" fill="#758771" opacity=".42"/>
        <path d="M-75 451V279C68 277 152 307 269 294s217 34 313 47 189-26 289-37 207 12 390-73V450Z" fill="${fill('far-green')}" opacity=".79"/>
        ${distantTrees(prefix)}
        <ellipse cx="631" cy="369" rx="434" ry="115" fill="${fill('mist')}" opacity=".83"/>
      </g>
      <g data-layer="field" pointer-events="none">
        <path d="M-80 488C94 481 277 449 442 426c155-22 233-37 385-25 118 9 272-45 433-67V775H-80Z" fill="${fill('field')}"/>
        <path d="M-43 493c121-20 312-52 453-62 132-10 223-48 360-33 113 12 287-26 449-57v98c-156 0-208 23-364 22-115 0-213-8-351 15C418 491 251 549-43 541Z" fill="#a0aa62" opacity=".69"/>
        <path d="M-29 507c148-19 281-29 388-61 106-31 246-38 371-23 222 29 302-35 513-20v138c-171-19-279 29-456 23-180-5-252-34-401 0-166 37-286 37-415 14Z" fill="${fill('glade-light')}"/>
        <path d="M-50 531c165 44 259 36 378 1 124-37 226-55 373-52 175 4 282 33 530-22v44c-216 51-336 64-504 50-147-12-192-9-331 29-180 49-312 92-446 38Z" fill="#829749" opacity=".58"/>
        <path d="M-60 576c155 12 279 1 419-41 86-25 187-34 310-27 114 6 235 9 338-14 129-27 167-16 248-51v103c-170 40-234 85-426 55-158-26-236-16-400 22-145 34-290 63-489 83Z" fill="#759149" opacity=".67"/>
        <path d="M-52 661c128-33 246-18 413-65 146-41 229-35 381-10s317-8 499-63v224H-52Z" fill="#547847" opacity=".45"/>
        <path d="M-76 527c176 35 283-59 427-81 101-16 99-21 245-38-70 22-143 24-225 59-179 77-264 132-447 138Z" fill="#426343" opacity=".51"/>
        <path d="M1230 392c-127 15-198 55-299 78 135-22 199-24 299-44zM1220 490c-119 30-176 16-260 47 98-16 146 5 260-6zM-40 713c169-15 194-45 271-50-74 26-164 63-271 74z" fill="#b3bb67" opacity=".35"/>
        ${fieldDetail()}
        <ellipse cx="572" cy="415" rx="214" ry="29" fill="${fill('mist')}" opacity=".72"/>
      </g>
      <g data-layer="branches" pointer-events="none"></g>
      <g data-layer="light" pointer-events="none">
        <path d="M554-55H720L918 616l-40-5zM671-45h124l397 491-89 19zM596-37h45l-25 518-103 55z" fill="${fill('beam')}" opacity=".82"/>
        <path d="M595-14h68l173 728H734zM743-29h63l250 482-86 21zM504-24h70l27 550-74 26z" fill="${fill('beam')}" opacity=".42"/>
        <ellipse cx="680" cy="362" rx="550" ry="143" fill="${fill('mist')}" opacity=".38"/>
        <rect width="1200" height="720" fill="${fill('shadow-edge')}"/>
      </g>
      <g data-layer="foreground" pointer-events="none">
        <rect y="452" width="1200" height="268" fill="${fill('shade-ground')}"/>
        <path d="M-40 711q92-41 116-62 45 4 89 26l49 43H-40ZM1234 711q-57-31-77-56-60 8-94 23l-63 40h234Z" fill="#395145"/>
        <path d="M-14 706q54-16 90-52l47 11-40 12-38 38H-14ZM1206 708q-45-12-49-50l-50 11 31 16 26 30h43Z" fill="#778676" opacity=".65"/>
        <path d="M-16 721q54-29 91-53-13 30 18 51zM1205 720q-58-11-69-44-12 30-56 44Z" fill="#263e35" opacity=".75"/>
        ${closePlants()}
      </g>`;
  }

  function buildProps(container,prefix) {
    return atmosphericProps().map(([x,y,height,type,color,opacity],index)=>{
      const tree=svg('g',{opacity});
      tree.innerHTML=`<use href="#${prefix}-silhouette-${type}" fill="${color}"/>`;
      if(type==='birch'){
        tree.innerHTML+=`<path d="M-3 0q1-41-2-75t10-62M-3-50q-11-18-27-23M-3-71q19-15 33-27M-2-113q-16-19-24-18" fill="none" stroke="#a9a28a" stroke-width="2.8" stroke-linecap="round" opacity=".79"/>
          <path d="M-2-8l-1-8m0-7 1-3m-2-5v-6m1-8 1-6m-2-7-1-5m1-7 1-11m0-8v-4" fill="none" stroke="#4b5143" stroke-width="1.25" opacity=".77"/>`;
      } else if(type==='pine'){
        tree.innerHTML+=`<path d="M-1 0q2-36 0-58l-2-24 2-23M0-51q-3-12-13-19m14 4q12-9 23-26m-26 6q-18-6-29-24m32 3q18-20 27-27" fill="none" stroke="#97815b" opacity=".74" stroke-width="2.4" stroke-linecap="round"/>`;
      } else {
        const rand=random(991+index*17);
        const sprays=[];
        for(let i=0;i<30;i++){
          const y=-24-rand()*122, x=(rand()-.5)*(1+y/165)*75;
          const sign=x>=0?1:-1;
          sprays.push(`M${rounded(x)} ${rounded(y)}q${sign*4}-1 ${sign*7} ${rounded(3+rand()*2)}`);
        }
        tree.innerHTML+=`<path d="${sprays.join('')}" fill="none" stroke="#8f9e71" opacity=".43" stroke-width=".66"/>`;
      }
      container.append(tree);
      return {x,y,height,tree};
    });
  }

  function mount(host, initial={}, onZoom=()=>{}, options={}) {
    const prefix='ph-vg-'+ nextGrove++;
    const stage=svg('svg',{
      'data-renderer':'svg','data-forest-vector':'','role':'img','tabindex':'0',
      'aria-label':options.label||'Мой лес. Стрелки поворачивают камеру, плюс и минус меняют масштаб.'
    });
    stage.style.cssText='display:block;width:100%;height:100%;touch-action:none;outline-offset:-3px';
    const defs=svg('defs');
    defs.innerHTML=landscapeDefinitions(prefix)+(window.PhagiVectorTrees?.defs(prefix)||'');
    const art=svg('g',{'aria-hidden':'true','pointer-events':'none'});
    art.innerHTML=makeLandscape(prefix);
    const props=buildProps(art.querySelector('[data-layer="branches"]'),prefix);
    const distanceLayer=art.querySelector('[data-layer="distance"]');
    const foreground=art.querySelector('[data-layer="foreground"]');
    const fields=art.querySelector('[data-layer="field"]');
    // Ground, directional shadows, and selectable trees have separate painting order.
    const scenery=svg('g',{'aria-hidden':'true','pointer-events':'none'});
    scenery.append(art);
    const shadows=svg('g',{'aria-hidden':'true','pointer-events':'none'});
    const grove=svg('g',{'aria-hidden':'true'});
    stage.append(defs,scenery,shadows,grove);
    host.replaceChildren(stage);

    let width=0, height=0, pending=0, hoverFrame=0, hoverPoint;
    let plants=[], inputSignature='', dead=false, gesture=false, moved=Boolean(options.camera);
    const camera={...DEFAULT_CAMERA};
    if(options.camera){
      camera.angle=number(options.camera.angle,camera.angle);
      camera.tilt=clamp(number(options.camera.tilt,camera.tilt),.04,.74);
      camera.distance=number(options.camera.distance,camera.distance);
    }
    const objects=new Map();
    const pointers=new Map();
    const events=new AbortController();
    const listen=(target,type,listener,settings={})=>{
      target.addEventListener(type,listener,{...settings,signal:events.signal});
    };

    function radius() {
      return Math.max(12,...plants.map(p=>Math.hypot(p.x,p.z)));
    }

    function far() {
      return Math.max(42,radius()*2.9);
    }

    function getZoom() {
      return Math.round(100*Math.log(far()/camera.distance)/Math.log(far()/MIN_DISTANCE));
    }

    function setDistance(distance) {
      camera.distance=clamp(distance,MIN_DISTANCE,far());
      moved=true;
      onZoom(getZoom());
      schedule();
    }

    function lens() {
      return Math.min(height*.99,width*1.35);
    }

    function rotate(x,z) {
      const sin=Math.sin(camera.angle),cos=Math.cos(camera.angle);
      return [x*cos-z*sin,-x*sin-z*cos];
    }

    function frame() {
      if(moved||!width||!height)return;
      let distance=12+Math.max(0,Math.sqrt(plants.length)-2)*1.45;
      for(const plant of plants){
        const [lateral,forward]=rotate(plant.x,plant.z);
        distance=Math.max(distance,(Math.abs(lateral)+plant.size*1.6)*lens()/(width*.45)-forward*Math.cos(camera.tilt));
      }
      camera.distance=clamp(distance,MIN_DISTANCE,far());
    }

    function projection(plant) {
      const [lateral,forward]=rotate(plant.x,plant.z);
      const depth=camera.distance+forward*Math.cos(camera.tilt);
      if(depth<1.6)return null;
      const scale=lens()/depth;
      const altitude=(.36+camera.tilt*1.68)*forward;
      return {
        x:width*.51+lateral*scale,
        y:height*(.796+.13*(camera.tilt-.16))-altitude*scale,
        height:Math.max(14,3.15*scale*plant.size),
        depth
      };
    }

    function updateDimensions() {
      const rect=stage.getBoundingClientRect();
      if(width!==rect.width||height!==rect.height){
        width=rect.width;
        height=rect.height;
        if(!width||!height)return false;
        stage.setAttribute('viewBox',`0 0 ${width} ${height}`);
        art.setAttribute('transform',`scale(${width/WIDTH} ${height/HEIGHT})`);
        frame();
        onZoom(getZoom());
      }
      return width>0&&height>0;
    }

    function drawScenery() {
      const turn=Math.sin(camera.angle-DEFAULT_CAMERA.angle);
      const rise=camera.tilt-DEFAULT_CAMERA.tilt;
      distanceLayer.setAttribute('transform',`translate(${-turn*27} ${-rise*55})`);
      fields.setAttribute('transform',`translate(${-turn*11} ${-rise*17})`);
      foreground.setAttribute('transform',`translate(${-turn*21} ${rise*2})`);
      const treeHeight=Math.min(height,width*.67+height*.48);
      for(const {x,y,height:relative,tree} of props){
        const base=height*y-rise*36;
        const xShift=turn*(14+relative*35);
        const s=treeHeight*relative/PLANT_H;
        tree.setAttribute('transform',`translate(${(width*x-xShift)*WIDTH/width} ${base*HEIGHT/height}) scale(${s*WIDTH/width} ${s*HEIGHT/height})`);
      }
    }

    function plantObject(plant) {
      let object=objects.get(plant.id);
      if(!object){
        const tree=svg('g',{'data-forest-object':plant.id});
        const shadow=svg('g');
        shadow.innerHTML=`<path d="M-3-3C-18-2-43 5-66 16l-21 7 11 1c22-2 48-7 70-12L5 2Z" fill="${paint(prefix,'cast-shadow')}"/><ellipse cy="2" rx="18" ry="5.6" fill="${paint(prefix,'contact-shadow')}"/>`;
        object={tree,shadow};
        objects.set(plant.id,object);
      }
      if(object.species!==plant.species){
        const name=window.PhagiVectorTrees;
        object.tree.innerHTML=name ? name.use(plant.species,prefix)
          : `<use href="#${prefix}-silhouette-${['pine','birch'].includes(plant.species)?plant.species:'spruce'}" fill="#466648"/>`;
        object.species=plant.species;
      }
      return object;
    }

    function render() {
      pending=0;
      if(dead||!updateDimensions())return;
      drawScenery();
      const drawings=[];
      for(const plant of plants){
        const position=projection(plant);
        const object=plantObject(plant);
        if(!position||position.x+position.height*.55<0||position.x-position.height*.55>width||
           position.y<0||position.y-position.height>height){
          object.tree.remove();
          object.shadow.remove();
          continue;
        }
        drawings.push({position,object});
      }
      drawings.sort((a,b)=>b.position.depth-a.position.depth);
      for(const {position,object} of drawings){
        const size=position.height/PLANT_H;
        const translation=`translate(${rounded(position.x)} ${rounded(position.y)})`;
        object.tree.setAttribute('transform',`${translation} scale(${size})`);
        object.shadow.setAttribute('transform',`${translation} scale(${size})`);
        shadows.append(object.shadow);
        grove.append(object.tree);
      }
    }

    function schedule() {
      if(!dead&&!pending)pending=requestAnimationFrame(render);
    }

    function pick(event) {
      const target=document.elementFromPoint(event.clientX,event.clientY)?.closest('[data-forest-object]');
      return target&&grove.contains(target)?target.getAttribute('data-forest-object'):null;
    }

    function clearHover() {
      hoverPoint=null;
      cancelAnimationFrame(hoverFrame);
      hoverFrame=0;
      options.onPlantHover?.(null);
    }

    listen(stage,'pointerdown',event=>{
      if(event.button!==0)return;
      if(!pointers.size)gesture=false;
      pointers.set(event.pointerId,{x:event.clientX,y:event.clientY,startX:event.clientX,startY:event.clientY});
      if(pointers.size>1)gesture=true;
      clearHover();
      stage.setPointerCapture?.(event.pointerId);
    });

    listen(stage,'pointermove',event=>{
      const pointer=pointers.get(event.pointerId);
      if(!pointer){
        if(event.pointerType==='mouse'&&options.onPlantHover){
          hoverPoint=event;
          if(!hoverFrame)hoverFrame=requestAnimationFrame(()=>{
            hoverFrame=0;
            if(hoverPoint)options.onPlantHover(pick(hoverPoint),hoverPoint);
          });
        }
        return;
      }
      const {clientX:x,clientY:y}=event;
      if(!gesture&&Math.hypot(x-pointer.startX,y-pointer.startY)<6)return;
      gesture=true;
      moved=true;
      const other=[...pointers.entries()].find(([id])=>id!==event.pointerId)?.[1];
      if(other){
        const previous=Math.hypot(pointer.x-other.x,pointer.y-other.y);
        const current=Math.hypot(x-other.x,y-other.y);
        if(Math.min(previous,current)>4)setDistance(camera.distance*previous/current);
      }else{
        camera.angle-=(x-pointer.x)*.008;
        camera.tilt=clamp(camera.tilt+(y-pointer.y)*.004,.04,.74);
        schedule();
      }
      pointer.x=x;
      pointer.y=y;
    });

    listen(stage,'pointerleave',clearHover);
    listen(stage,'pointerup',event=>{
      if(!gesture&&pointers.has(event.pointerId)){
        const id=pick(event);
        if(id!=null)options.onPlantSelect?.(id,stage);
      }
      pointers.delete(event.pointerId);
    });
    for(const type of ['pointercancel','lostpointercapture'])listen(stage,type,event=>pointers.delete(event.pointerId));

    listen(stage,'wheel',event=>{
      event.preventDefault();
      clearHover();
      setDistance(camera.distance*Math.exp(clamp(event.deltaY,-180,180)*.0017));
    },{passive:false});

    listen(stage,'keydown',event=>{
      if(event.key==='ArrowLeft')camera.angle-=.16;
      else if(event.key==='ArrowRight')camera.angle+=.16;
      else if(event.key==='ArrowUp')camera.tilt=clamp(camera.tilt+.07,.04,.74);
      else if(event.key==='ArrowDown')camera.tilt=clamp(camera.tilt-.07,.04,.74);
      else if(event.key==='+'||event.key==='=')setDistance(camera.distance*.87);
      else if(event.key==='-')setDistance(camera.distance/.87);
      else return;
      event.preventDefault();
      moved=true;
      clearHover();
      schedule();
    });

    const observer='ResizeObserver' in window ? new ResizeObserver(schedule) : null;
    if(observer)observer.observe(host);
    else listen(window,'resize',schedule);

    function update(next={}) {
      if(dead)return;
      const nextPlants=(Array.isArray(next.plants)?next.plants:[]).filter(p=>p?.id!=null).map(plant=>({
        id:String(plant.id),
        species:plant.species,
        size:clamp(number(plant.size,1),.13,3),
        x:number(plant.x,0),
        z:number(plant.z,0)
      }));
      const signature=JSON.stringify(nextPlants);
      if(signature===inputSignature)return;
      inputSignature=signature;
      plants=nextPlants;
      const ids=new Set(plants.map(p=>p.id));
      for(const [id,object] of objects){
        if(ids.has(id))continue;
        object.tree.remove();
        object.shadow.remove();
        objects.delete(id);
      }
      frame();
      camera.distance=clamp(camera.distance,MIN_DISTANCE,far());
      onZoom(getZoom());
      schedule();
    }

    update(initial);
    return {
      update,
      setZoom(value) {
        if(!dead&&Number.isFinite(value))setDistance(far()*Math.pow(MIN_DISTANCE/far(),clamp(value,0,100)/100));
      },
      getCamera() { return moved?{...camera}:null; },
      project(id) {
        const plant=plants.find(item=>item.id===String(id));
        if(!plant||!updateDimensions())return null;
        const result=projection(plant);
        if(!result)return null;
        const rect=stage.getBoundingClientRect();
        const footX=rect.left+result.x,footY=rect.top+result.y;
        return {x:footX,y:footY-result.height*.63,footX,footY,height:result.height};
      },
      destroy() {
        if(dead)return;
        dead=true;
        clearHover();
        cancelAnimationFrame(pending);
        observer?.disconnect();
        events.abort();
        pointers.clear();
        stage.remove();
      }
    };
  }

  return {mount};
})();
