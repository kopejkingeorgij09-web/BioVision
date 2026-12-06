/* The meadow, terrain, branches and shadows share a single fixed world coordinate system. */
(function () {
  'use strict';
  const TAU = Math.PI * 2;
  const TILE = 256,atlasRows=8;
  const clamp = (x, low, high) => Math.min(high, Math.max(low, x));
  const smooth = (a,b,x) => {const t=clamp((x-a)/(b-a),0,1);return t*t*(3-2*t);};
  function landNoise(x,z){
    const ix=Math.floor(x), iz=Math.floor(z), fx=smooth(0,1,x-ix), fz=smooth(0,1,z-iz);
    function sample(a,b){
      let n=Math.imul(a,1597334677)^Math.imul(b,3812015801);
      n=Math.imul(n^(n>>>16),2246822519);
      return ((n^(n>>>13))>>>0)/4294967295;
    }
    const a=sample(ix,iz),b=sample(ix+1,iz),c=sample(ix,iz+1),d=sample(ix+1,iz+1);
    return (a+(b-a)*fx)*(1-fz)+(c+(d-c)*fx)*fz;
  }
  function height(x,z){
    const r=Math.hypot(x,z);
    const meadow=(landNoise(x*.065+3,z*.065+7)-.5)*.54+(landNoise(x*.20,z*.20)-.5)*.075;
    const east=.82*x+.57*z,north=.82*z-.57*x;
    const foothills=smooth(18,115,r)*(landNoise(east*.018,north*.015)*3.2+
      smooth(75,310,r)*(3+23*landNoise(east*.006+5,north*.006+9)));
    return meadow+foothills;
  }
  // A distant cylinder carries the measured photographic skyline. The transparent sky
  // and hills use one continuous projection, independent of the meadow camera.
  const ridgeSegments=256, ridgeRadius=840, ridgeTop=.29, ridgeSpan=.337, ridgeAngle=-.62;
  function ridgePoint(u,v){
    const a=u*TAU+ridgeAngle;
    return [ridgeRadius*Math.cos(a),ridgeRadius*(ridgeTop-ridgeSpan*v),ridgeRadius*Math.sin(a)];
  }
  function meadowCover(rnd,scale){
    // Layered radial samples fall off gradually beyond the central meadow.
    const a=rnd()*TAU,r=scale*Math.sqrt(rnd())*(.55+1.55*rnd()**2);
    return [r*Math.cos(a),r*Math.sin(a)];
  }
  const moscow=Object.freeze({latitude:55.7558,longitude:37.6173});
  const rad=Math.PI/180;
  // US Naval Observatory, "Computing Approximate Solar Coordinates". Input is an
  // instant, independent of the operating system's time zone. East is +X, north is -Z.
  function solarDirection(date,point=moscow){
    const days=date.getTime()/86400000-10957.5;
    const anomaly=(357.529+.98560028*days)*rad;
    const mean=280.459+.98564736*days;
    const lon=(mean+1.915*Math.sin(anomaly)+.020*Math.sin(2*anomaly))*rad;
    const obliquity=(23.439-.00000036*days)*rad;
    const ra=Math.atan2(Math.cos(obliquity)*Math.sin(lon),Math.cos(lon));
    const decl=Math.asin(Math.sin(obliquity)*Math.sin(lon));
    const utcDegrees=(date.getTime()%86400000)/240000;
    const hourAngle=(utcDegrees+mean+point.longitude-180)*rad-ra;
    const phi=point.latitude*rad, north=Math.cos(decl)*Math.cos(hourAngle);
    return [-Math.cos(decl)*Math.sin(hourAngle),Math.sin(phi)*Math.sin(decl)+Math.cos(phi)*north,
      Math.sin(phi)*north-Math.cos(phi)*Math.sin(decl)];
  }
  function solarDay(date=new Date()){
    const moscowOffset=3*3600000,dayStart=Math.floor((date.getTime()+moscowOffset)/86400000)*86400000-moscowOffset;
    // The upper limb appears at a geometric centre elevation of -0.833° (standard refraction).
    const threshold=Math.sin(-.833*rad);
    function crossing(rising){
      let lo=dayStart+(rising?0:12)*3600000,hi=lo+12*3600000;
      for(let i=0;i<17;i++){
        const mid=(lo+hi)/2;
        if((solarDirection(new Date(mid))[1]<threshold)===rising)lo=mid;
        else hi=mid;
      }
      return new Date((lo+hi)/2);
    }
    return {sunrise:crossing(true),sunset:crossing(false)};
  }
  function sunlight(date,point=moscow){
    const sun=solarDirection(date,point);
    const daylit=smooth(-.11,.22,sun[1]), direct=smooth(0,.13,sun[1]);
    const twilight=(1-smooth(.018,.27,sun[1]))*smooth(-.16,-.028,sun[1]);
    const mix=(a,b,t)=>a.map((n,i)=>n+(b[i]-n)*t);
    const fog=mix(mix([.14,.20,.31],[.73,.80,.83],daylit),[.97,.70,.46],twilight*.72);
    const zenith=mix([.026,.050,.115],[.23,.48,.72],daylit);
    const ambient=mix([.21,.28,.40],[.60,.66,.68],daylit);
    const beam=times(mix([1.13,.70,.36],[1.04,.98,.79],smooth(.04,.5,sun[1])),direct);
    const elevation=Math.asin(sun[1])/rad;
    // Refraction raises the visible disc near the horizon. The geometric ray is
    // retained for shadow projection, which ceases once the centre sets.
    const low=Math.max(-1,elevation);
    const refraction=elevation<85?1.02/Math.tan((low+10.3/(low+5.11))*rad)/60:0;
    const apparent=(elevation+refraction)*rad;
    const horizontal=Math.cos(apparent)/Math.max(1e-8,Math.cos(elevation*rad));
    const disk=[sun[0]*horizontal,Math.sin(apparent),sun[2]*horizontal];
    return {sun,disk,light:sun,fog,zenith,ambient,beam,daylit,twilight,direct};
  }
  const unit = v => {const norm=Math.hypot(...v)||1;return v.map(x=>x/norm);};
  const cross = (a,b) => [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]];
  const add = (a,b) => a.map((x,i) => x + b[i]);
  const difference = (a,b) => a.map((x,i) => x - b[i]);
  const times = (v,k) => v.map(x => x*k);
  function hash(value) {
    let n = 2166136261;
    for (const char of String(value)) n = Math.imul(n ^ char.charCodeAt(0),16777619);
    return n >>> 0;
  }
  function random(seed) {
    let n = seed >>> 0;
    return () => { n = (Math.imul(n,1664525) + 1013904223) >>> 0; return n / 4294967296; };
  }
  // shape, crown width/height, lower live branches, characteristic foliage tint.
  const varieties={
    spruce:['spruce',.27,.09,[.84,1.00,.86]], fir:['spruce',.31,.07,[.78,1.03,1.01]],
    pine:['pine',.36,.41,[1.03,1.03,.86]], cedar:['pine',.40,.26,[.80,1.02,.92]],
    larch:['pine',.27,.18,[1.11,1.20,.74]], birch:['birch',.28,.34,[1.00,1.07,.88]],
    aspen:['birch',.22,.39,[.90,1.04,.96]], alder:['oak',.29,.29,[.86,1.00,.87]],
    oak:['oak',.42,.24,[.97,.98,.82]], maple:['oak',.35,.27,[1.18,1.02,.76]],
    beech:['oak',.34,.34,[1.09,.98,.81]], linden:['oak',.32,.27,[1.10,1.12,.85]],
    willow:['birch',.41,.21,[.88,1.08,.88]], rowan:['birch',.27,.29,[.98,1.04,.82]]
  };
  function species(value){
    const id=({сосна:'pine',берёза:'birch',береза:'birch',дуб:'oak'})[value]||value;
    return Object.hasOwn(varieties,id)?id:'spruce';
  }
  const scriptBase=document.currentScript?.src || document.baseURI;
  const assetRoot=new URL(scriptBase.includes('/js/focus-grove.js')?'../focus/scenes/':'focus/scenes/',scriptBase);
  const textureRevision=new URL(scriptBase).searchParams.get('v') || '1';
  const images=new Map();
  function asset(name){
    if(!images.has(name)) images.set(name,new Promise(resolve=>{
      const img=new Image();img.onload=()=>resolve(img);img.onerror=()=>resolve(null);
      const url=new URL(name,assetRoot);url.searchParams.set('v',textureRevision);
      img.src=url.href;
    }));
    return images.get(name);
  }
  let foliageAtlas, boughImage, crownImage, organImage;
  function makeAtlas() {
    if (foliageAtlas) return foliageAtlas;
    const canvas = document.createElement('canvas');
    canvas.width = TILE*4; canvas.height = TILE*atlasRows;
    const ctx = canvas.getContext('2d');
    const rnd = random(0xb85f30);
    const ink = (p,q,color,w) => {
      ctx.strokeStyle=color; ctx.lineWidth=w; ctx.beginPath();
      ctx.moveTo(...p); ctx.lineTo(...q); ctx.stroke();
    };
    const leaves = (x,y,r,angle,color,slim) => {
      ctx.save(); ctx.translate(x,y); ctx.rotate(angle); ctx.fillStyle=color;
      ctx.beginPath(); ctx.moveTo(0,-r); ctx.quadraticCurveTo(r*slim,-r*.15,0,r);
      ctx.quadraticCurveTo(-r*slim,r*.17,0,-r); ctx.fill(); ctx.restore();
    };
    function tile(i,fn) {
      ctx.save(); ctx.translate((i%4)*TILE,Math.floor(i/4)*TILE);
      ctx.beginPath(); ctx.rect(1,1,TILE-2,TILE-2); ctx.clip(); fn(); ctx.restore();
    }
    function needles(pine) {
      const palette=pine?['#416356','#54745c','#718762','#93a278','#627f6c']:
        ['#31574b','#466951','#557a5d','#809673','#6d896a'];
      ink([126,250],[130,11],'#645943',3);
      for(let j=0;j<24;j++) {
        const t=j/24, sy=244-t*218, x=127+Math.sin(t*4)*3;
        for(const side of [-1,1]) {
          const spread=(12+Math.pow(1-t,.7)*83)*(.83+rnd()*.29);
          const dy=18+26*(1-t)+rnd()*8;
          const end=[x+spread*side,sy-dy];
          ink([x,sy],end,'#625e43',1.9);
          for(let k=1;k<=14;k++) {
            const f=k/14, ox=x+spread*side*f, oy=sy-dy*f;
            const twig=9+(1-f)*11;
            for(let m=0;m<5;m++) {
              const ex=ox+side*(4+rnd()*twig), ey=oy-(3+rnd()*twig)*(m%2?1:-.3);
              ink([ox,oy],[ex,ey],palette[Math.floor(rnd()*palette.length)],pine?1.45:2.1);
            }
          }
        }
      }
    }
    tile(0,()=>needles(false)); tile(1,()=>needles(true));
    function leafSpray(birch) {
      const palette=birch?['#697d46','#819650','#a2af62','#526d42','#a7ac64']:
        ['#425b3b','#597544','#738848','#899655','#506e42'];
      const branch=(x,y,angle,dist,depth)=>{
        const e=[x+Math.sin(angle)*dist,y-Math.cos(angle)*dist];
        ink([x,y],e,depth>1?'#6d6548':'#7e7d52',depth+0.45);
        if(depth) {
          for(const s of [-1,1]) branch(e[0],e[1],angle+s*(.26+rnd()*.64),dist*(.62+rnd()*.18),depth-1);
          if(depth===2) branch(e[0],e[1],angle,dist*.78,depth-1);
        }
        if(depth<2) for(let k=0;k<14;k++) {
          const f=rnd(), lx=x+(e[0]-x)*f+(rnd()-.5)*22, ly=y+(e[1]-y)*f+(rnd()-.5)*18;
          leaves(lx,ly,4+rnd()*(birch?5:7),angle+(rnd()-.5)*2.5,palette[Math.floor(rnd()*palette.length)],birch?.95:1.04);
        }
      };
      branch(126,247,-.04,56,4);
      branch(134,233,.42,51,3); branch(118,226,-.57,49,3);
    }
    tile(2,()=>leafSpray(true)); tile(3,()=>leafSpray(false));
    if(boughImage) for(let i=0;i<4;i++) tile(i,()=>{
      const w=boughImage.width/2, h=boughImage.height/2;
      ctx.clearRect(0,0,TILE,TILE);
      ctx.drawImage(boughImage,(i%2)*w,Math.floor(i/2)*h,w,h,1,1,TILE-2,TILE-2);
    });
    tile(4,()=>{
      for(let k=0;k<85;k++){
        const x=55+rnd()*144, y=235+rnd()*16, lean=(rnd()-.5)*76;
        const h=20+Math.pow(rnd(),1.1)*174;
        ctx.fillStyle=['#607347','#79915a','#91a360','#a4ab6c','#71824d'][k%5];
        ctx.beginPath();ctx.moveTo(x-1.8,y);ctx.quadraticCurveTo(x+lean*.32,y-h*.63,x+lean,y-h);
        ctx.quadraticCurveTo(x+lean*.28,y-h*.60,x+1.9,y);ctx.fill();
      }
    });
    tile(5,()=>{
      for(let k=0;k<20;k++){
        const x=65+rnd()*126,h=40+rnd()*135, dx=(rnd()-.5)*60;
        ink([x,250],[x+dx,250-h],'#70865b',2);
        for(let j=0;j<5;j++) {
          const t=.2+j*.12; leaves(x+dx*t+(j%2?5:-5),250-h*t,8,.7*(j%2?1:-1),'#82925e',.72);
        }
        for(let j=0;j<6;j++){
          const a=TAU*j/6; leaves(x+dx+Math.sin(a)*3.5,250-h+Math.cos(a)*3.5,3.5,-a,'#eddfb3',.95);
        }
      }
    });
    // A flower head and its stem occupy separate planes so they keep their shape from above and the side.
    tile(6,()=>{
      ctx.translate(128,128);
      const flower=random(911);
      for(let j=0;j<13;j++){
        ctx.save();ctx.rotate(j*TAU/13+.04*flower());
        const end=83+18*flower(),width=12+5*flower();
        const petal=ctx.createLinearGradient(0,-14,0,-end);
        petal.addColorStop(0,'#afa76b');petal.addColorStop(.48,'#eee9cf');petal.addColorStop(1,'#fbf7ed');
        ctx.fillStyle=petal;ctx.beginPath();ctx.moveTo(-3,-11);
        ctx.bezierCurveTo(-width,-end*.62,-width,-end*.96,-4,-end);
        ctx.quadraticCurveTo(2,-end+6,6,-end+1);ctx.bezierCurveTo(width+4,-end+1,width,-end*.58,3,-11);ctx.fill();
        ink([0,-23],[-3,-end*.86],'rgba(185,173,148,.52)',1.6);ctx.restore();
      }
      ctx.fillStyle='#a2843b';ctx.beginPath();ctx.arc(0,0,21,0,TAU);ctx.fill();
      for(let j=0;j<100;j++){
        const a=j*2.399963,r=19*Math.sqrt(j/100);
        ctx.fillStyle=j%3?'#d8b650':'#eacb75';ctx.beginPath();ctx.arc(r*Math.cos(a),r*Math.sin(a),1.2+flower(),0,TAU);ctx.fill();
      }
    });
    tile(28,()=>{
      ctx.strokeStyle='#849256';ctx.lineWidth=5;ctx.beginPath();ctx.moveTo(126,253);ctx.quadraticCurveTo(137,106,128,0);ctx.stroke();
      for(let j=0;j<5;j++){
        const side=j%2?1:-1,y=205-j*29;
        ctx.save();ctx.translate(131,y);ctx.rotate(side*.87);
        const len=38-j*4;leaves(0,-len/2,len/2,0,'#82934b',.46);
        ink([0,0],[0,-len*.9],'#a2ad6c',1.2);ctx.restore();
      }
    });
    // Compact whole-tree images use the same foliage as near-field geometry.
    for(const [idx,name] of ['spruce','pine','birch','oak','snag'].entries()) tile(8+idx,()=>{
      const conifer=idx<2, white=idx===2;
      function sprite(src,x,y,w,h,angle,flip,shade) {
        ctx.save();ctx.translate(x,y);ctx.rotate(angle);ctx.scale(flip,1);
        ctx.globalAlpha=shade;
        ctx.drawImage(canvas,(src%4)*TILE,Math.floor(src/4)*TILE,TILE,TILE,-w*.5,-h,w,h);
        ctx.restore();
      }
      function limb(x,y,angle,h,depth,w) {
        const X=x+Math.sin(angle)*h,Y=y-Math.cos(angle)*h;
        ink([x,y],[X,Y],white?'#acafa1':'#73644b',w);
        if(depth){
          limb(X,Y,angle-(.3+rnd()*.46),h*.72,depth-1,w*.63);
          limb(X,Y,angle+(.3+rnd()*.46),h*.76,depth-1,w*.65);
        }
        if(depth<2 && name!=='snag') sprite(idx,X,Y,44,49,angle+(rnd()-.5)*.9,1,1);
      }
      if(conifer) {
        const bare=idx===1?.40:.10;
        ink([129,252],[128,12],idx===1?'#8a6b4e':'#776b53',4.5);
        for(let i=0;i<38;i++) {
          const f=i/38,y=247-(bare+f*(1-bare))*232;
          for(const side of [-1,1]) {
            const l=(8+Math.pow(1-f,.77)*(idx===1?79:71))*(.73+rnd()*.3);
            sprite(idx,128+(rnd()-.5)*7,y,l*.66,l,side*(1.5+(1-f)*.46-rnd()*.26),side,1);
          }
        }
      } else {
        limb(128,251,0,white?64:49,4,white?5:8);
        if(white) limb(131,246,.10,57,4,4);
      }
    });
    if(crownImage) for(let i=0;i<4;i++) tile(8+i,()=>{
      const w=crownImage.width/2,h=crownImage.height/2;
      ctx.clearRect(0,0,TILE,TILE);
      ctx.drawImage(crownImage,(i%2)*w,Math.floor(i/2)*h,w,h,1,1,TILE-2,TILE-2);
    });
    // From above an upright cutout loses its surface area. A real top cap, made
    // of radial boughs, gives the distant crown continuous coverage at every pitch.
    for(const [family,cap] of [7,13,14,15].entries())tile(cap,()=>{
      const count=family<2?39:45;
      for(let j=0;j<count;j++){
        const a=j*2.399963, r=Math.sqrt(1-j/count), ox=128+Math.cos(a)*r*43,oy=128+Math.sin(a)*r*43;
        const l=(family<2?87:78)*(.62+.38*r)*(.80+rnd()*.29);
        ctx.save();ctx.translate(ox,oy);ctx.rotate(a+Math.PI/2);
        ctx.drawImage(canvas,family*TILE,0,TILE,TILE,-l*.45,0,l*.9,l);ctx.restore();
      }
    });
    for(const i of [0,1,2,3,4,5,6,7,8,9,10,11,13])tile(16+i,()=>{
      if(organImage){
        const w=organImage.width/4,h=organImage.height/4;
        ctx.drawImage(organImage,i%4*w,Math.floor(i/4)*h,w,h,1,1,TILE-2,TILE-2);
      } else leaves(TILE/2,TILE/2,TILE*.47,0,i===8?'#ad9668':'#83a352',i===0?.17:.9);
    });
    foliageAtlas=canvas;
    return canvas;
  }

  const vertexShader = `
    attribute vec3 pos, normal, color, tex;
    uniform vec3 eye, rightAxis, upAxis, forwardAxis, lightCenter;
    uniform vec2 lens;
    uniform vec3 lightExtent;
    uniform float shadowPass, mountainScale;
    varying vec3 world, norm, tint, uvMat;
    varying vec4 shadowCoord;
    uniform vec3 lightDir,lightRight,lightUp;
    void main(){
      world=tex.z< -2.5 && tex.z> -3.5?pos*mountainScale:pos;norm=normal;tint=color;uvMat=tex;
      vec3 lp=world-lightCenter;
      shadowCoord=vec4(vec3(dot(lp,lightRight),dot(lp,lightUp),-dot(lp,lightDir))/lightExtent,1.);
      if(shadowPass>.5){gl_Position=shadowCoord;return;}
      vec3 d=world-eye;float z=dot(d,forwardAxis);
      gl_Position=vec4(dot(d,rightAxis)*lens.x,dot(d,upAxis)*lens.y,1.00004*z-.360007,z);
    }`;
  const atmosphere=`
    uniform vec3 sun,lightDir,fogColor,zenith,ambientColor,beam;
    uniform float daylit,twilight;
  `;
  const fragShader = `
    precision highp float;
    varying vec3 world,norm,tint,uvMat;
    varying vec4 shadowCoord;
    uniform vec3 eye,lightExtent;
    uniform sampler2D atlas,sm,soilTex,bedTex,ridgeTex,stoneTex,stoneNormal;
    uniform float hasRidge,mountainScale,meadowCover;uniform vec3 seedBed;
    uniform float hasSoil,shadowPass,hasShadow;
    ${atmosphere}
    float valueHash(vec2 p) {
      vec3 q=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973));q+=dot(q,q.yzx+33.33);
      return fract((q.x+q.y)*q.z);
    }
    float noise(vec2 p){
      vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
      return mix(mix(valueHash(i),valueHash(i+vec2(1.,0.)),f.x),
                 mix(valueHash(i+vec2(0.,1.)),valueHash(i+1.),f.x),f.y);
    }
    float visibilityAt(vec2 p,float receiver){
      vec4 sampleDepth=texture2D(sm,p);
      float caster=dot(sampleDepth.rgb,vec3(1.,1./255.,1./65025.));
      // The clear texel is an unobstructed ray, even for distant receivers beyond the light volume.
      return mix(1.,step(receiver,caster),sampleDepth.a);
    }
    void main(){
      float mat=uvMat.z;

      float bed=0.;
      if(seedBed.z>0.){
        float rel=distance(world.xz,seedBed.xy)/seedBed.z;
        if(rel<1.3)bed=1.-smoothstep(.75,1.22,rel+.20*noise(world.xz*10.));
        if(meadowCover>.5 && mat>=0. && bed>.18)discard;
      }
      vec3 base=tint; float alpha=1.;
      if(mat>.5){
        vec4 leaf=texture2D(atlas,uvMat.xy);
        if(leaf.a < (shadowPass>.5 ? .47 : .20)) discard;
        base*=leaf.rgb/max(.02,leaf.a);
        alpha=smoothstep(.17,.67,leaf.a);
      }
      if(shadowPass>.5) {
        float d=gl_FragCoord.z; vec3 enc=fract(d*vec3(1.,255.,65025.));
        enc-=enc.yzz*vec3(1./255.,1./255.,0.); gl_FragColor=vec4(enc,1.);return;
      }
      vec3 n=normalize(norm);
      float dist=distance(world,eye), sunlight=max(0.,dot(n,lightDir));
      if(mat>0.5){
        sunlight=.21+.63*abs(dot(n,lightDir));
        float grey=dot(base,vec3(.27,.53,.20));
        base=mix(vec3(grey),base,.71)*vec3(.80,.86,.90);
      }
      if(mat< -3.5){
        // Project the rock scan in world space. Every stone keeps the same mineral
        // grain size across its top and sides, independent of its shape and zoom.
        vec3 weights=pow(abs(n),vec3(5.));
        weights/=dot(weights,vec3(1.));
        vec3 p=world*1.45;
        vec2 side=p.zy,top=p.xz,front=p.xy;
        vec3 albedo=texture2D(stoneTex,side).rgb*weights.x+
          texture2D(stoneTex,top).rgb*weights.y+texture2D(stoneTex,front).rgb*weights.z;
        vec2 sx=texture2D(stoneNormal,side).rg*2.-1.;
        vec2 sy=texture2D(stoneNormal,top).rg*2.-1.;
        vec2 sz=texture2D(stoneNormal,front).rg*2.-1.;
        vec3 relief=vec3(0.,sx.y,sx.x)*weights.x+vec3(sy.x,0.,sy.y)*weights.y+vec3(sz.x,sz.y,0.)*weights.z;
        n=normalize(n+.72*(relief-n*dot(n,relief)));
        sunlight=max(0.,dot(n,lightDir));
        base*=albedo;
      }else if(mat< -2.5){
        vec4 photo=texture2D(ridgeTex,uvMat.xy);
        if(hasRidge<.5 || photo.a<.05) discard;
        alpha=smoothstep(.04,.97,photo.a);
        base=photo.rgb/max(photo.a,.01)*1.06+.018;
        // The photograph contains the relief's diffuse modelling. Lighting cylinder
        // normals would introduce a fictitious set of vertical faces on the hills.
        sunlight=.24+.28*daylit;
      }else if(mat< -1.5){
        vec2 p=world.xz;
        float broad=noise(p*.15+.76)*.56+noise(p*.56)*.30+noise(p*1.7)*.14;
        vec3 meadow=mix(vec3(.27,.33,.23),vec3(.56,.54,.35),broad);
        base=meadow;
        if(hasSoil>.5) {
          vec2 bend=vec2(noise(p*.13),noise(p*.13+vec2(12.,7.)))-.5;
          vec3 fine=texture2D(soilTex,p*.46+bend*.84).rgb;
          vec3 wide=texture2D(soilTex,mat2(.68,.73,-.73,.68)*p*.24-bend*.61).rgb;
          vec3 soil=mix(wide,fine,.37+.34*noise(p*.34));
          float grey=dot(soil,vec3(.26,.58,.16));
          base=soil*vec3(.83,.82,.78)+meadow*(.24+.32*grey);
          if(dist<4.){
            vec3 blades=texture2D(soilTex,p*1.8+bend*.07).rgb;
            base=mix(base,blades*vec3(.94,1.03,.90),.75*(1.-smoothstep(.7,4.,dist)));
          }
        }
        float patch=noise(p*.055+vec2(4.,8.));
        base=mix(vec3(dot(base,vec3(.28,.55,.17))),base,.57);
        base*=mix(vec3(.85,.96,.85),vec3(.99,1.04,.87),patch);
        base=mix(base,vec3(.28,.39,.245),smoothstep(.26,.65,patch)*.27);
        if(bed>0.){
          vec3 earth=texture2D(bedTex,p*1.7).rgb;
          float contact=mix(.77,1.,smoothstep(.01,.06,distance(p,seedBed.xy)));
          base=mix(base,earth*vec3(1.04,.94,.84)*contact,bed);
        }
        vec3 bump=vec3(noise(p*2.7)-.5,0.,noise(p*2.7+.83)-.5)*(.12*(1.-smoothstep(10.,46.,dist)));
        sunlight=max(0.,dot(normalize(n+bump),lightDir));
      } else if(mat>.25 && mat<.5){
        float rib=1.-smoothstep(.04,.32,abs(uvMat.x));
        base*=.88+.16*rib+.10*uvMat.y;
        sunlight=.23+.54*abs(dot(n,lightDir));
      } else if(mat< -.5){
        float streak=noise(vec2(world.x*71.+world.z*43.,world.y*5.));
        float scar=noise(vec2(world.y*46.,world.x*14.+world.z*13.));
        base*=.74+.30*streak;
        if(tint.r>.78) base*=mix(.32,1.,smoothstep(.11,.32,scar));
      }
      float sh=1.;
      vec3 st=shadowCoord.xyz*.5+.5;
      if(hasShadow>.5 && st.z>0. && all(lessThan(abs(shadowCoord.xy),vec2(.998)))){
        float grazing=1.-abs(dot(normalize(norm),lightDir));
        float bias=.009+.035*grazing;
        // An oblique rock face can cross a shadow texel in depth. Bias in
        // world units using the texel footprint and the underlying geometry.
        if(mat< -3.5)bias+=min(.14,2.*lightExtent.x/1024.*grazing/max(.24,1.-grazing));
        float d=st.z-bias/(2.*lightExtent.z);
        vec2 e=vec2(.61,.29)/1024.;
        vec2 r=vec2(-e.y,e.x);
        sh=.25*(visibilityAt(st.xy+e,d)+visibilityAt(st.xy-e,d)+visibilityAt(st.xy+r,d)+visibilityAt(st.xy-r,d));
      }
      vec3 lit=base*(ambientColor+beam*sunlight*sh);
      float air=1.-exp(-dist*(mat< -2.5?.00056:.0020));
      lit=mix(lit,fogColor,air*air*(2.-air));
      // Blend the far soil into exactly the panorama pixel behind it. An opacity
      // fade on the depth-writing terrain would expose adjacent triangles.
      if(mat< -1.5 && mat> -2.5 && hasRidge>.5 && dist>40.*mountainScale){
        vec3 ray=(world-eye)/dist;
        float radius=840.*mountainScale, horiz=dot(ray.xz,ray.xz);
        float b=dot(eye.xz,ray.xz),c=dot(eye.xz,eye.xz)-radius*radius;
        float t=(sqrt(max(0.,b*b-horiz*c))-b)/max(.001,horiz);
        vec3 hit=eye+ray*t;
        float v=(.29-hit.y/radius)/.337;
        if(t>0. && v>0. && v<1.){
          float u=(atan(hit.z,hit.x)+.62)/6.2831853;
          vec4 photo=texture2D(ridgeTex,vec2(u,v));
          vec3 ridge=(photo.rgb/max(photo.a,.01)*1.06+.018)*(ambientColor+beam*(.24+.28*daylit));
          float mist=1.-exp(-t*.00056);
          ridge=mix(ridge,fogColor,mist*mist*(2.-mist));
          float blend=smoothstep(40.,165.,dist/mountainScale)*smoothstep(.06,.62,photo.a);
          lit=mix(lit,ridge,blend*smoothstep(0.,.04,min(v,1.-v)));
        }
      }
      gl_FragColor=vec4(lit,alpha);
    }`;
  const skyVert=`attribute vec2 position;varying vec2 uv;void main(){uv=position;gl_Position=vec4(position,.999,1.);}`;
  const skyFrag=`
    precision highp float;varying vec2 uv;uniform vec3 rightAxis,upAxis,forwardAxis;uniform vec2 lens;
    uniform sampler2D vapor,cloudDetail;uniform float hasCloudDetail;
    ${atmosphere}
    void main(){
      vec3 d=normalize(forwardAxis+rightAxis*uv.x/lens.x+upAxis*uv.y/lens.y);
      float y=max(0.,d.y);
      vec3 col=mix(fogColor,zenith,pow(y,.48));
      float halo=clamp(dot(d,sun),0.,1.);
      col+=vec3(.38,.25,.13)*pow(halo,12.)*(.25+.75*twilight)*daylit;
      if(d.y>-.025){
        vec2 p=d.xz/(y+.095)*.104+vec2(.26,.44);
        float wide=texture2D(vapor,p).r;
        float wisps=texture2D(vapor,p*3.13+vec2(.19,.27)).r;
        float cloud=smoothstep(.43,.69,wide*.81+wisps*.19)*smoothstep(-.018,.1,y);
        vec2 angles=vec2(atan(d.z,d.x)/6.2831853+.64,1.-asin(y)/1.57079633);
        vec2 vap=texture2D(cloudDetail,angles).rg;
        cloud=mix(cloud,vap.r*smoothstep(-.02,.08,y),hasCloudDetail);
        vec3 cloudLit=mix(vec3(.12,.17,.27),vec3(.96,.97,.97),daylit);
        cloudLit=mix(cloudLit,vec3(1.,.74,.51),twilight*.6);
        col=mix(col,cloudLit*mix(.82+.24*wisps,.60+.50*vap.g,hasCloudDetail),cloud*.92);
        col+=vec3(1.,.81,.49)*smoothstep(.999984,.999993,halo)*smoothstep(-.015,-.006,sun.y)*(1.-.86*cloud);
        // Faint stars are fixed directions on the sky, independent of the canvas size and orbit.
        vec2 cell=vec2(atan(d.x,d.z)*181.,asin(clamp(d.y,-1.,1.))*181.);
        float star=texture2D(vapor,(floor(cell)+.5)/256.).g;
        float dotStar=1.-smoothstep(.055,.20,length(fract(cell)-.5));
        col+=vec3(.60,.71,.88)*smoothstep(.991,1.,star)*dotStar*(1.-daylit)*(1.-cloud);
      }
      gl_FragColor=vec4(col,1.);
    }`;

  // A seamless cloud-density texture is shared across views and sampled in sky coordinates.
  let vaporMap;
  function cloudMap(){
    if(vaporMap)return vaporMap;
    const n=256, data=new Uint8Array(n*n*4),rnd=random(59913);
    const layers=[4,8,16,32,64,128].map(scale=>({scale,values:Float32Array.from({length:scale*scale},rnd)}));
    for(let y=0;y<n;y++)for(let x=0;x<n;x++){
      let total=0,amp=.52;
      for(const {scale,values} of layers){
        const px=x*scale/n,py=y*scale/n,ix=Math.floor(px),iy=Math.floor(py),fx=smooth(0,1,px-ix),fy=smooth(0,1,py-iy);
        const value=(i,j)=>values[(j%scale)*scale+i%scale];
        const a=value(ix,iy)*(1-fx)+value(ix+1,iy)*fx;
        const b=value(ix,iy+1)*(1-fx)+value(ix+1,iy+1)*fx;
        total+=(a*(1-fy)+b*fy)*amp;amp*=.49;
      }
      const i=(y*n+x)*4;data[i]=clamp((total-.5)*1.39+.5,0,1)*255;data[i+1]=rnd()*255;data[i+3]=255;
    }
    vaporMap=data;return data;
  }

  // Per-vertex layout: world position, normal, colour, (atlas U,V, material).
  function geometry() {
    const data=[];
    function vertex(p,n,c,u,v,m) {data.push(...p,...n,...c,u,v,m);}
    function tri(a,b,c,n,tint,mat) {for(const p of [a,b,c])vertex(p,n,tint,0,0,mat);}
    function card(base,along,across,tile,color,nOverride,material=1) {
      const left=difference(base,times(across,.5)), right=add(base,times(across,.5));
      const corners=[left,right,add(right,along),add(left,along)];
      const n=nOverride || unit(cross(across,along));
      const u=(tile%4)/4, v=Math.floor(tile/4)/atlasRows, inset=.002;
      const uv=[[u+inset,v+1/atlasRows-inset],[u+.25-inset,v+1/atlasRows-inset],[u+.25-inset,v+inset],[u+inset,v+inset]];
      for(const i of [0,1,2,0,2,3])vertex(corners[i],n,color,...uv[i],material);
    }
    function limb(a,b,r1,r2,color,sides=6) {
      const axis=unit(difference(b,a)), lateral=unit(cross(axis,Math.abs(axis[1])>.95?[1,0,0]:[0,1,0]));
      const ortho=cross(axis,lateral);
      function at(i){
        const angle=i/sides*TAU;
        const n=add(times(lateral,Math.cos(angle)),times(ortho,Math.sin(angle)));
        return [add(a,times(n,r1)),add(b,times(n,r2)),n];
      }
      let prev=at(0);
      for(let j=1;j<=sides;j++){
        const cur=at(j);
        for(const [p,n] of [[prev[0],prev[2]],[cur[0],cur[2]],[cur[1],cur[2]],[prev[0],prev[2]],[cur[1],cur[2]],[prev[1],prev[2]]])
          vertex(p,n,color,0,0,-1);
        prev=cur;
      }
    }
    return {data,vertex,tri,card,limb};
  }
  function tree(g,x,z,h,name,seed,full,withered,maturity=1) {
    const rnd=random(seed), y=height(x,z)-.024, spin=rnd()*TAU;
    const [family,width,crownBase,hue]=varieties[name];
    const birch=family==='birch', pine=family==='pine', conifer=pine||family==='spruce';
    const wood=withered?[.55,.48,.38]:name==='birch'?[.86,.86,.76]:name==='aspen'?[.69,.74,.64]:
      pine?[.54,.37,.24]:[.39,.32,.23];
    const tint=times(hue,.94+rnd()*.14);
    const lean=(withered?.12:(conifer?.034:.065)+.088*(1-maturity))*h;
    const bend=(.4+rnd()*.6)*lean,phase=rnd()*TAU;
    const trunk=t=>[x+bend*(Math.cos(spin)*t*t+.43*Math.sin(t*4)*t),
      y+h*t,z+bend*(Math.sin(spin)*t*t+.31*Math.sin(t*3+phase)*t)];
    if(withered){
      // Interrupted plantings leave saplings with a broken leader and a few
      // surviving fine twigs. Each stub keeps its own bend and fracture height.
      const radius=h*(.012+rnd()*.007),levels=5,top=.79+.18*rnd();
      for(let j=0;j<levels;j++){
        const t=j/levels,u=(j+1)/levels;
        g.limb(trunk(t*top),trunk(u*top),radius*(1-.91*t),radius*(1-.91*u),wood,5);
      }
      for(let j=0;j<8;j++){
        const level=.19+.62*(j+rnd())/8, a=spin+j*2.4+rnd()*.46;
        const start=trunk(level),reach=h*(1-.54*level)*(.12+.20*rnd());
        const radial=[Math.cos(a),0,Math.sin(a)],side=[-radial[2],0,radial[0]];
        const elbow=add(start,add(times(radial,.52*reach),[0,reach*(.16+.30*rnd()),0]));
        const end=add(elbow,add(times(radial,.45*reach),[0,reach*(.36+.52*rnd()),0]));
        g.limb(start,elbow,radius*.45,radius*.24,wood,4);
        g.limb(elbow,end,radius*.24,radius*.06,wood,4);
        if(rnd()>.30)g.limb(elbow,add(elbow,add(times(side,reach*(rnd()-.5)),[0,reach*.49,0])),radius*.19,radius*.04,wood,3);
      }
      return;
    }
    if(conifer){
      const base=.065+(crownBase-.065)*maturity;
      const radius=h*(.011+.013*maturity),layers=full?(pine?11:14):(pine?7:9);
      for(let j=0;j<5;j++)g.limb(trunk(j/5),trunk((j+1)/5),radius*(1.03-j/5),radius*(1.03-(j+1)/5),wood);
      // Current-year needles spiral up the exposed leader of a young conifer.
      const leaderAge=1-smooth(.42,.92,maturity);
      if(leaderAge>0)for(let j=0;j<27;j++){
        const f=j/27,a=spin+j*2.39996,l=h*(.052-.029*f)*leaderAge;
        g.card(trunk(.67+.31*f),[Math.cos(a)*l,l*(.23+f),Math.sin(a)*l],
          [-Math.sin(a)*l*.94,l*.18,Math.cos(a)*l*.94],16,[1.08,1.12,.94]);
      }
      for(let j=0;j<3;j++){
        const a=spin+j*TAU/3;
        g.card(trunk(.90),[Math.cos(a)*h*.012,h*.102,Math.sin(a)*h*.012],
          [Math.sin(a)*h*.044,0,-Math.cos(a)*h*.044],pine?1:0,tint);
      }
      for(let j=0;j<layers;j++){
        const whorls=3+(layers-3)*maturity;
        const f=Math.min(.985,j/whorls),tier=base+f*(.975-base),count=full?(pine?7:8):5;
        const extension=clamp(whorls-j,0,1)*(.73+.27*maturity);
        for(let k=0;k<count;k++){
          if(rnd()<(j<3?.13:.045))continue;
          const a=spin+k/count*TAU+j*2.4+(rnd()-.5)*.64;
          const origin=trunk(tier+(rnd()-.5)*.030);
          const l=h*(.027+width*Math.pow(1-f,name==='fir'?.99:pine?.65:.82))*(.76+rnd()*.42)*extension;
          const radial=[Math.cos(a),0,Math.sin(a)],side=[-radial[2],0,radial[0]];
          const lift=(name==='fir'?.12:name==='larch'?-.27:pine?.31:-.25)+(rnd()-.5)*.36+.30*f;
          const sideways=(rnd()-.5)*l*.22, droop=(.76+.42*rnd())*(pine?.13:.36);
          if(l<h*.005)continue;
          const elbow=add(origin,add(times(radial,l*.48),[0,l*(lift-.19)*.48,0]));
          const d=add(times(radial,l*.54),add(times(side,sideways),[0,l*(lift+.27)*.54,0]));
          if(full||pine)g.limb(origin,elbow,h*.008*extension*(1-.65*f),h*.0032*extension,wood,4);
          g.card(origin,difference(elbow,origin),times(side,l*.44),pine?1:0,times(tint,.81));
          g.card(elbow,d,add(times(side,l*.63),[0,sideways,0]),pine?1:0,tint);
          if(leaderAge>0){
            const along=add(times(d,1.13),[0,l*.23,0]);
            const size=l*(.71+.14*f)*leaderAge;
            g.card(elbow,along,add(times(side,size),[0,size*.31,0]),29,tint);
            g.card(elbow,along,[0,size*.89,0],29,tint);
          }
          if(full)for(const s of [-1,1]){
            const skirt=add(times(d,.68),add(times(side,s*l*.26),[0,-l*droop,0]));
            g.card(elbow,skirt,add(times(side,l*.47),[0,s*l*.22,0]),pine?1:0,tint);
          }
        }
      }
      return;
    }
    const tile=birch?2:3, radius=h*(.010+(birch?.012:.022)*maturity);
    const base=.14+(crownBase-.14)*maturity;
    const bendier=name==='willow'||name==='birch',tipHeight=birch?.96:.84;
    for(let j=0;j<6;j++){
      const t=j/6,u=(j+1)/6;
      g.limb(trunk(tipHeight*t),trunk(tipHeight*u),radius*(1.06-t),radius*(1.06-u),wood,j<3?7:5);
    }
    function sprays(p,dir,size,count){
      const axis=Math.atan2(dir[2],dir[0]);
      for(let i=0;i<count;i++){
        const a=axis+i*2.40+(rnd()-.5)*.78, l=size*(.79+.30*rnd());
        const lift=(bendier?-.50:.16)+.98*rnd(),roll=(rnd()-.5)*.78;
        const d=unit([Math.cos(a),lift,Math.sin(a)]);
        const shade=.80+.18*rnd()+.11*(p[1]-y)/h;
        if(size>h*.003){
          const broad=smooth(.10,.48,maturity);
          if(broad>0)g.card(p,times(d,l*broad),[-Math.sin(a)*l*.86*broad,roll*l*broad,Math.cos(a)*l*.86*broad],tile,times(tint,shade));
          if(broad<1){
            const leaf=l*(1-broad);
            g.card(p,times(d,leaf),[-Math.sin(a)*leaf*.76,roll*leaf,Math.cos(a)*leaf*.76],organTile[name],times(tint,shade));
          }
        }
      }
    }
    // The leader leafs out first. Lateral buds open successively along it.
    for(let j=0;j<3;j++){
      const a=spin+j*2.40;
      sprays(trunk(tipHeight*(.87+j*.065)),[Math.cos(a),1,Math.sin(a)],h*(.06+.095*maturity),3);
    }
    function bough(start,d,r,depth,age){
      const l=Math.hypot(...d),side=unit([-d[2],0,d[0]]);
      const elbow=add(start,add(times(d,.49),add(times(side,(rnd()-.5)*l*.18),[0,-l*.075,0])));
      const end=add(start,d);
      if(r>0 && l>h*.0001){
        g.limb(start,elbow,r,r*.69,wood,depth>1?6:4);
        g.limb(elbow,end,r*.69,r*.38,wood,4);
      }
      if(depth){
        const count=depth===2?3:2,axis=Math.atan2(d[2],d[0]);
        for(let k=0;k<count;k++){
          const turn=(k%2?1:-1)*(.40+.76*rnd()),a=axis+turn;
          const lift=(name==='willow'&&depth===1?-.85:birch?.28:.37)+.64*rnd();
          const next=unit(add(times(unit(d),.30),[Math.cos(a),lift,Math.sin(a)]));
          const branchLength=l*(.57+.25*rnd())*(.60+.40*age);
          bough(k===0?elbow:end,times(next,branchLength),r*.52,depth-1,age);
        }
      }
      if(depth<2)sprays(end,d,Math.min(l*1.46,h*.22),full?5:3);
    }
    const count=full?10:7;
    for(let j=0;j<count;j++){
      const stems=3+(count-3)*maturity,f=Math.min(1,j/Math.max(1,stems-1)),a=spin+j*2.39996+(rnd()-.5)*.55;
      const t=base+(tipHeight-base)*f*.92;
      const age=clamp(stems-j,0,1)*(.40+.60*maturity);
      const reach=h*width*(.36+.43*Math.sin((.22+.71*f)*Math.PI))*(.81+.30*rnd())*age;
      const lift=h*(birch?.20:.14)*(1-.62*f)*age;
      bough(trunk(t),[Math.cos(a)*reach,lift,Math.sin(a)*reach],radius*.56*(1-.63*f)*age,full?2:1,age);
    }
  }

  function distantTree(g,p,x,z){
    const h=plantHeight(p),floor=height(x,z)-.024, id=species(p.species),[family,width,,hue]=varieties[id];
    const kind=['spruce','pine','birch','oak'].indexOf(family), spin=random(hash(p.id))()*TAU;
    const breadth=h*width*(kind<2?2.45:2.9),base=[x,floor,z],tint=times(hue,.84);
    const tile=p.withered?12:8+kind;
    for(let j=0;j<3;j++){
      const a=spin+j*Math.PI/3;
      g.card(base,[0,h,0],[Math.cos(a)*breadth,0,Math.sin(a)*breadth],tile,tint,[.1,1,.1]);
    }
    if(!p.withered){
      const size=breadth*(kind<2?.83:.91), top=floor+h*(kind<2?.65:.82);
      const side=[Math.cos(spin)*size,0,Math.sin(spin)*size],along=[-Math.sin(spin)*size,h*.039,Math.cos(spin)*size];
      g.card(difference([x,top,z],times(along,.5)),along,side,[7,13,14,15][kind],tint,[0,1,0]);
    }
  }

  function location(index,id){
    if(!index)return [0,0];
    const r=2.85*Math.sqrt(index), a=index*2.399963+Math.PI*0.65;
    const rnd=random(hash(id));
    return [r*Math.cos(a)+(rnd()-.5)*.6,r*Math.sin(a)+(rnd()-.5)*.6];
  }
  function currentPlants(model) {
    const plants=Array.isArray(model.plants)?model.plants:[];
    return model.growing?plants.concat([Object.assign({},model.growing,{active:true})]):plants;
  }
  // In the software renderer, project the vegetation along the sunlight vector onto the terrain.
  function shadowGroundPoint(p,sun){
    const floor=height(p[0],p[2]);
    if(p[1]<=floor)return [p[0],floor,p[2]];
    const along=t=>difference(p,times(sun,t));
    const above=t=>{const [x,y,z]=along(t);return y>height(x,z);};
    // The meadow elevation is bounded below by -1 m. Bracket the ground hit
    // so even very oblique winter light follows the terrain under the canopy.
    const limit=(p[1]+1)/sun[1];
    let near=0,far=Math.min(limit,Math.max(.05,(p[1]-floor)/Math.max(.15,sun[1])*.7));
    while(far<limit&&above(far)){near=far;far=Math.min(limit,far*1.6);}
    for(let i=0;i<7;i++){
      const mid=(near+far)*.5;
      if(above(mid))near=mid;else far=mid;
    }
    const [x,,z]=along((near+far)*.5);
    return [x,height(x,z),z];
  }
  function paintSpray(ctx,img,a,b,r,tile){
    const dx=r[0]-a[0],dy=r[1]-a[1];
    ctx.setTransform(dx/TILE,dy/TILE,(a[0]-b[0])/TILE,(a[1]-b[1])/TILE,b[0]-dx*.5,b[1]-dy*.5);
    ctx.drawImage(img,tile%4*TILE,Math.floor(tile/4)*TILE,TILE,TILE,0,0,TILE,TILE);
  }
  function casterBounds(vertices,count,base={radiusSquared:0,bottom:0,top:0}){
    let {radiusSquared,bottom,top}=base;
    for(let i=0;i<count*12;i+=12){
      const x=vertices[i],y=vertices[i+1],z=vertices[i+2];
      radiusSquared=Math.max(radiusSquared,x*x+z*z);
      bottom=Math.min(bottom,y);top=Math.max(top,y);
    }
    return {radiusSquared,bottom,top};
  }
  const stages=[
    [0,'seed','Семя'],[.06,'germination','Прорастание'],[.20,'seedling','Сеянец'],
    [.42,'sapling','Подрост'],[.73,'young','Молодое дерево'],[1,'mature','Взрослое дерево']
  ];
  function growthStage(progress){
    let stage=stages[0];
    for(const entry of stages){if((Number(progress)||0)<entry[0])break;stage=entry;}
    return {id:stage[1],label:stage[2]};
  }
  function plantHeight(p){
    const size=clamp(Number(p.size)||1,.26,2.6);
    const progress=clamp(Number(p.progress)||0,0,1);
    return (p.withered?2.4:3.45)*size*(p.active?.025+.975*smooth(.065,1,progress):1);
  }
  function plantingBed(model){
    const p=model.growing;
    if(!p)return [0,0,0];
    const [x,z]=location(model.plants.length,p.id);
    return [x,z,.225*(1-smooth(.38,.74,p.progress||0))];
  }
  const organTile={oak:18,birch:19,maple:20,willow:21,linden:22,rowan:23,alder:26,aspen:26,beech:26};
  // Germination follows USDA Woody Plant Seed Manual ch. 1: in oak the
  // cotyledons stay in the acorn. In epigeal species the shoot lifts them.
  function germinating(g,base,h,species,seed,progress){
    const rnd=random(seed),spin=rnd()*TAU, oak=species==='oak',conifer=!organTile[species];
    const radial=a=>[Math.cos(a),0,Math.sin(a)],axis=radial(spin),side=radial(spin+Math.PI/2);
    const rise=smooth(.075,.24,progress),swell=smooth(.02,.12,progress);
    const seedLength=(oak?.108:conifer?.062:.052)*(1+.15*swell);
    const stem=times([.42,.58,.21],1-.40*smooth(.28,.60,progress));
    const seedKeep=1-smooth(.21,.42,progress);
    const seedBase=add(base,add(times(axis,-seedLength*.34),[0,seedLength*(oak?.23:.14)-.009,0]));
    if(seedKeep>0){
      // The fruit lies across the forest floor. Its near end splits and the
      // radicle turns into the soil before the shoot straightens.
      const start=add(seedBase,[0,-(1-seedKeep)*seedLength*.65,0]);
      const point=t=>add(start,add(times(axis,(t-.5)*seedLength),[0,.13*t*seedLength,0]));
      const radii=oak?[.03,.24,.34,.32,.23,.02]:[.02,.18,.27,.23,.13,.015];
      const shell=oak?[.49,.29,.12]:[.39,.27,.15];
      for(let j=0;j<5;j++)g.limb(point(j/5),point((j+1)/5),radii[j]*seedLength,radii[j+1]*seedLength,
        j===0&&oak?[.38,.28,.18]:shell,8);
      if(!oak&&(conifer||species==='maple'||species==='birch'||species==='willow'||species==='aspen')){
        const wing=species==='willow'||species==='aspen'?25:24;
        g.card(point(.13),add(times(axis,-seedLength*1.65),[0,.025*seedKeep,0]),add(times(side,seedLength*.8),[0,-.012,0]),wing,[1,.98,.90]);
      }
      if(progress>.06){
        const exit=point(.94),k=smooth(.06,.135,progress);
        const bend=add(exit,add(times(axis,.033*k),[0,.012*k,0]));
        g.limb(exit,bend,.006*k,.004*k,[.78,.69,.48],5);
        g.limb(bend,add(bend,[0,-.047*k,0]),.004*k,.0006,[.79,.69,.47],4);
      }
    }
    if(rise<=0)return;
    const juvenile=1-smooth(.36,.53,progress);
    const shootH=h*rise;
    const stemPoint=t=>add(base,add(times(axis,((1-rise)*.052+.095*shootH)*Math.sin(t*2.65)*rise),
      add(times(side,shootH*.064*(t*t-.57*Math.sin(t*4))),[0,shootH*t,0])));
    if(progress<.42){
      for(let j=0;j<4;j++)g.limb(stemPoint(j/4),stemPoint((j+1)/4),(.002+h*.009)*(1-j*.15),(.002+h*.009)*(.85-j*.15),stem,6);
    }
    const leaf=(p,angle,length,width,lift,tile,tint)=>{
      if(length<.001)return;
      const along=times(unit(add(radial(angle),[0,lift,0])),length);
      const across=add(times(radial(angle+Math.PI/2),width),[0,width*.19*Math.sin(angle),0]);
      g.card(p,along,across,tile,tint);
    };
    // A star of narrow conifer cotyledons, or two seed leaves in epigeal
    // broadleaves. The first true foliage emerges from the bud between them.
    if(!oak){
      const n=conifer?5+(seed%3):2,unfold=smooth(.11,.25,progress);
      const length=(conifer?.101:.085)*unfold*(1-smooth(.32,.54,progress));
      for(let i=0;i<n;i++)leaf(stemPoint(1-.38*smooth(.20,.42,progress)),spin+i*TAU/n,length,
        length*(conifer?1:.67),1.55-1.27*unfold,conifer?16:species==='linden'?20:17,[1.02,1.08,.91]);
    }
    const tile=conifer?16:organTile[species],count=conifer?47:9;
    const emerged=smooth(.16,.44,progress)*count;
    for(let j=0;j<Math.ceil(emerged);j++){
      const f=j/Math.max(1,emerged),extension=Math.min(1,emerged-j)*juvenile;
      const len=(conifer?.10:.13)*(1+.34*f)*extension;
      const node=.28+.71*f;
      const a=spin+j*(species==='maple'?Math.PI:2.39996)+(species==='maple'?Math.floor(j/2)*.57:0);
      leaf(stemPoint(node),a,len,len*(conifer?.95:species==='willow'?.46:.77),.10+.57*f,tile,[1.10+.07*f,1.14,.94]);
    }
    const bud=Math.min(shootH*.19,.028+shootH*.045)*juvenile;
    for(let j=0;j<3;j++)leaf(stemPoint(.98),spin+j*TAU/3,bud,bud*.82,2.1,27,[.94,1.02,.85]);

  }
  function buildPlant(g,p,i,fullDetail,featured){
    const [x,z]=location(i,p.id),h=plantHeight(p),id=species(p.species),seed=hash(p.id);
    const progress=p.active?clamp(Number(p.progress)||0,0,1):1;
    const distance=Math.hypot(x,z);
    if(distance>22&&!featured&&progress===1){distantTree(g,p,x,z);return;}
    if(!p.withered && progress<.53)germinating(g,[x,height(x,z),z],h,id,seed,progress);
    if(!p.withered && progress<.42)return;
    tree(g,x,z,h,id,seed,fullDetail&&(distance<9||featured),Boolean(p.withered),smooth(.42,.99,progress));
  }

  // Weathered fieldstones have unequal axes, chipped shoulders and a buried base.
  function addBoulder(g,x,z,size,rnd){
    const rotation=rnd()*TAU, width=.58+.39*rnd(), thickness=.44+.44*rnd(), tilt=(rnd()-.5)*.34;
    const offset=rnd()*13, y=height(x,z)-size*(.08+.16*rnd()), corner=.66+.30*rnd();
    const cos=Math.cos(rotation),sin=Math.sin(rotation);
    const signedPower=v=>Math.sign(v)*Math.pow(Math.abs(v),corner);
    const grey=.77+rnd()*.37, tint=[grey*(.93+.08*rnd()),grey,grey*(.94+.10*rnd())];
    const sides=size>.33?18:11, steps=size>.33?8:5;
    function point(angle,lat){
      const u=Math.cos(angle)*Math.cos(lat),v=Math.sin(angle)*Math.cos(lat),w=Math.sin(lat);
      const rough=.86+.27*landNoise(u*2.4+w+offset,v*2.4-w*.6)+.10*landNoise(u*5-w,v*5+offset);
      const dx=(signedPower(u)*rough+.11*w)*size,dz=signedPower(v)*rough*size*width;
      return [x+dx*cos-dz*sin,y+size*(signedPower(w)*rough*thickness+u*tilt),z+dx*sin+dz*cos];
    }
    const rings=[];
    for(let k=0;k<steps;k++){
      const lat=-.50+(Math.PI/2+.50)*k/steps, ring=[];
      for(let j=0;j<sides;j++){
        const angle=TAU*j/sides;
        const tangent=difference(point(angle+.014,lat),point(angle-.014,lat));
        const up=difference(point(angle,lat+.014),point(angle,lat-.014));
        const contact=.72+.28*smooth(-.06,.65,Math.sin(lat));
        ring.push([point(angle,lat),unit(cross(up,tangent)),times(tint,contact)]);
      }
      if(k)for(let j=0;j<sides;j++){
        const prev=rings[k-1], next=(j+1)%sides;
        for(const vertex of [prev[j],ring[j],prev[next],prev[next],ring[j],ring[next]])g.vertex(...vertex,0,0,-4);
      }
      rings.push(ring);
    }
    const rim=rings[steps-1],top=point(0,Math.PI/2);
    for(let j=0;j<sides;j++){
      g.vertex(...rim[j],0,0,-4);g.vertex(top,[0,1,0],tint,0,0,-4);g.vertex(...rim[(j+1)%sides],0,0,-4);
    }
  }
  function landscape(){
    const g=geometry(), rnd=random(473641);
    // A continuous grid widens gradually outside the meadow; all camera angles see the same surface.
    const positive=[0];
    for(let pos=0;pos<1700;){pos+=pos<30?1.2:pos<80?2.4:pos<220?5:pos<580?18:60;positive.push(pos);}
    const grid=positive.slice(1).reverse().map(v=>-v).concat(positive);
    const terrain=geometry(), indices=[];
    grid.forEach(z=>grid.forEach(x=>{
      const delta=Math.hypot(x,z)>72?2:.4;
      const n=unit([height(x-delta,z)-height(x+delta,z),2*delta,height(x,z-delta)-height(x,z+delta)]);
      terrain.vertex([x,height(x,z),z],n,[1,1,1],0,0,-2);
    }));
    for(let iz=0;iz+1<grid.length;iz++)for(let ix=0;ix+1<grid.length;ix++){
      const a=iz*grid.length+ix,b=a+1,d=a+grid.length,c=d+1;
      indices.push(a,c,b,a,d,c);
    }
    const ranges=geometry();
    for(let i=0;i<ridgeSegments;i++){
      const a=i/ridgeSegments,b=(i+1)/ridgeSegments;
      for(const [u,v] of [[a,0],[a,1],[b,1],[a,0],[b,1],[b,0]]){
        ranges.vertex(ridgePoint(u,v),[0,1,0],[1,1,1],u,v,-3);
      }
    }
    // Ground cover, granite and meadow flowers can precede the first session; every tree comes from the ledger.
    for(let k=0;k<1960;k++){
      const [x,z]=meadowCover(rnd,24), y=height(x,z)-.03;
      const moisture=landNoise(.20*x+8,.20*z)*.57+landNoise(.083*x,.083*z+4)*.43;
      if(moisture<.39 && rnd()>.29)continue;
      const size=(.13+rnd()*.33)*(.85+.42*moisture);
      // Individual grass blades bend above the moss and root at different
      // points. Their shaded bases disappear naturally into the ground.
      for(let j=0;j<11;j++){
        const a=rnd()*TAU,w=size*(.006+.009*rnd()),h=size*(.32+.59*rnd());
        const reach=size*(.15+.62*rnd()),lean=[Math.cos(a)*reach,0,Math.sin(a)*reach];
        const b=[x+(rnd()-.5)*size*.8,y+.018,z+(rnd()-.5)*size*.8];
        b[1]=height(b[0],b[2])-.012;
        const shade=.82+rnd()*.28;
        if(j>=7)continue;
        const side=[-Math.sin(a)*w,0,Math.cos(a)*w],normal=[-.48*Math.cos(a),.73,-.48*Math.sin(a)];
        // Two bent segments and a tapered tip. The rib follows the blade as it curves towards the ground.
        let left=difference(b,side),right=add(b,side),color=times([.30,.38,.17],shade),level=0;
        for(const t of [.39,.74,1.]){
          const center=add(b,add(times(lean,t*t),[0,h*(1.6*t-.66*t*t),0]));
          const edge=times(side,1-t*t),l=difference(center,edge),r=add(center,edge);
          const upper=times([.32+.21*t,.42+.18*t,.19+.12*t],shade);
          g.vertex(left,normal,color,-1,level,.4);g.vertex(right,normal,color,1,level,.4);g.vertex(r,normal,upper,t===1?0:1,t,.4);
          if(t<1){g.vertex(left,normal,color,-1,level,.4);g.vertex(r,normal,upper,1,t,.4);g.vertex(l,normal,upper,-1,t,.4);}
          left=l;right=r;color=upper;level=t;
        }
      }
    }
    // Fine, bent meadow grass fills the gaps between close three-dimensional blades.
    for(let i=0;i<5600;i++){
      const [x,z]=meadowCover(rnd,35);
      const patch=landNoise(.20*x,.20*z);
      if(patch<.38 && rnd()>.23)continue;
      const h=.18+.24*patch+.15*rnd(), base=[x,height(x,z)-.04,z],spin=rnd()*TAU;
      const moss=[.72,.79,.60];
      for(let j=0;j<3;j++){
        const a=spin+j*Math.PI/3,l=h*(1.55+.58*rnd());
        g.card(base,[Math.cos(a+.9)*h*.33,h,Math.sin(a+.9)*h*.33],[Math.cos(a)*l,0,Math.sin(a)*l],4,moss,[.2,.95,.16]);
      }
    }
    for(let i=0;i<84;i++){
      const angle=rnd()*TAU, distance=.75+Math.sqrt(rnd())*21;
      const x=Math.cos(angle)*distance,z=Math.sin(angle)*distance;
      addBoulder(g,x,z,.09+Math.pow(rnd(),4)*.68,rnd);
    }
    const casterVertexCount=g.data.length/12;
    for(let i=0;i<125;i++){
      const [cx,cz]=meadowCover(rnd,25), hue=i%7;
      const blossom=hue<4?[.94,.90,.70]:hue<6?[.91,.73,.32]:[.68,.64,.85];
      for(let j=0;j<3+rnd()*5;j++){
        const x=cx+(rnd()-.5)*1.3,z=cz+(rnd()-.5)*1.3,y=height(x,z), h=.16+rnd()*.22;
        const top=[x+.022,y+h,z-.012],a=x*8.37+z*6.43;
        const breadth=.035+.014*Math.abs(Math.sin(a));
        const stemSide=[Math.cos(a)*.085,0,Math.sin(a)*.085];
        g.card([x,y,z],difference(top,[x,y,z]),stemSide,28,[.87,.97,.74],[0,1,0]);
        const across=[Math.cos(a)*breadth,0,Math.sin(a)*breadth];
        const along=[-Math.sin(a)*breadth,breadth*.28*Math.sin(a*1.8),Math.cos(a)*breadth];
        g.card(difference(top,times(along,.5)),along,across,6,blossom,[0,1,0]);
      }
    }
    return {ridges:new Float32Array(ranges.data),terrain:new Float32Array(terrain.data),indices:new Uint16Array(indices),cover:new Float32Array(g.data),casterVertexCount};
  }
  let landscapeData;
  function plantsGeometry(plants,start=0){
    const g=geometry();
    plants.forEach((p,offset)=>buildPlant(g,p,start+offset,true,offset===plants.length-1));
    return new Float32Array(g.data);
  }
  function shaderProgram(gl,vs,fs){
    const pr=gl.createProgram(), shaders=[];
    try {
      for(const [type,source] of [[gl.VERTEX_SHADER,vs],[gl.FRAGMENT_SHADER,fs]]){
        const sh=gl.createShader(type);shaders.push(sh);
        gl.shaderSource(sh,source);gl.compileShader(sh);
        if(!gl.getShaderParameter(sh,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(sh));
        gl.attachShader(pr,sh);
      }
      gl.linkProgram(pr);
      if(!gl.getProgramParameter(pr,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(pr));
      return pr;
    } catch(error){gl.deleteProgram(pr);throw error;}
    finally {shaders.forEach(sh=>gl.deleteShader(sh));}
  }
  function renderer(canvas,refresh){
    const gl=canvas.getContext('webgl',{alpha:false,antialias:true,powerPreference:'low-power',preserveDrawingBuffer:false});
    if(!gl)throw Error('WebGL unavailable');
    const dispose=[];
    function own(item,deleter){dispose.push(()=>gl[deleter](item));return item;}
    try {
      const world=own(shaderProgram(gl,vertexShader,fragShader),'deleteProgram');
      const sky=own(shaderProgram(gl,skyVert,skyFrag),'deleteProgram');
      const loc=(p,names)=>Object.fromEntries(names.split(' ').map(n=>[n,gl.getUniformLocation(p,n)]));
      const vars='eye rightAxis upAxis forwardAxis lens';
      const lightVars=' sun lightDir fogColor zenith ambientColor beam daylit twilight';
      const sLoc=loc(sky,vars+lightVars+' vapor cloudDetail hasCloudDetail'), wLoc=loc(world,vars+lightVars+' lightRight lightUp lightCenter lightExtent mountainScale seedBed meadowCover shadowPass atlas sm hasShadow soilTex bedTex hasSoil ridgeTex hasRidge stoneTex stoneNormal');
      const attrs=['pos','normal','color','tex'].map(a=>gl.getAttribLocation(world,a));
      const skyPos=gl.getAttribLocation(sky,'position');
      const buffer=arr=>{
        const b=own(gl.createBuffer(),'deleteBuffer');gl.bindBuffer(gl.ARRAY_BUFFER,b);gl.bufferData(gl.ARRAY_BUFFER,arr,gl.STATIC_DRAW);
        return b;
      };
      const skyBuffer=buffer(new Float32Array([-1,-1,3,-1,-1,3]));
      if(!landscapeData)landscapeData=landscape();
      const ridgeBuffer=buffer(landscapeData.ridges),landBuffer=buffer(landscapeData.terrain),coverBuffer=buffer(landscapeData.cover),plantBuffer=buffer(new Float32Array(0)),saplingBuffer=buffer(new Float32Array(0));
      const landIndex=own(gl.createBuffer(),'deleteBuffer');
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,landIndex);gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,landscapeData.indices,gl.STATIC_DRAW);
      const meadowBounds=casterBounds(landscapeData.cover,landscapeData.casterVertexCount);
      let matureBounds=meadowBounds,bounds=meadowBounds;
      let nPlants=0,nSapling=0,mountainScale=1,storedPlots='',seedBed=[0,0,0],shadowDirty=true,focusPoint=[0,1.3,0],lightKey='',lightState;
      const aniso=gl.getExtension('EXT_texture_filter_anisotropic')||gl.getExtension('WEBKIT_EXT_texture_filter_anisotropic');
      function improveFilter(){
        if(aniso)gl.texParameterf(gl.TEXTURE_2D,aniso.TEXTURE_MAX_ANISOTROPY_EXT,Math.min(8,gl.getParameter(aniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
      }
      const tex=own(gl.createTexture(),'deleteTexture');
      gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,tex);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,true);
      gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,makeAtlas());
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
      improveFilter();
      let disposed=false,hasSoil=false,hasRidge=false,hasCloudDetail=false;
      const cloudDetail=own(gl.createTexture(),'deleteTexture');
      gl.activeTexture(gl.TEXTURE5);gl.bindTexture(gl.TEXTURE_2D,cloudDetail);
      gl.texImage2D(gl.TEXTURE_2D,0,gl.RGB,1,1,0,gl.RGB,gl.UNSIGNED_BYTE,new Uint8Array([0,128,0]));
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
      asset('grove-clouds.webp').then(img=>{
        if(disposed||!img||gl.isContextLost())return;
        gl.activeTexture(gl.TEXTURE5);gl.bindTexture(gl.TEXTURE_2D,cloudDetail);
        gl.texImage2D(gl.TEXTURE_2D,0,gl.RGB,gl.RGB,gl.UNSIGNED_BYTE,img);
        // Longitude jumps by one turn at atan's branch cut. Implicit mip selection
        // reads the coarsest level along that entire column. The smooth density
        // map needs only bilinear filtering; wrapping now samples adjacent clouds.
        gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.REPEAT);
        gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
        hasCloudDetail=true;refresh();
      });
      const ridgeTexture=own(gl.createTexture(),'deleteTexture');
      gl.activeTexture(gl.TEXTURE4);gl.bindTexture(gl.TEXTURE_2D,ridgeTexture);
      gl.texImage2D(gl.TEXTURE_2D,0,gl.RGB,1,1,0,gl.RGB,gl.UNSIGNED_BYTE,new Uint8Array([95,103,92]));
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
      asset('grove-ridges.webp').then(img=>{
        if(disposed||!img||gl.isContextLost())return;
        gl.activeTexture(gl.TEXTURE4);gl.bindTexture(gl.TEXTURE_2D,ridgeTexture);
        // POT dimensions support trilinear filtering and a seamless longitude wrap on WebGL 1.
        const max=gl.getParameter(gl.MAX_TEXTURE_SIZE);
        let source=img;
        if(img.width>max){
          source=document.createElement('canvas');source.width=max;source.height=img.height*max/img.width;
          source.getContext('2d').drawImage(img,0,0,source.width,source.height);
        }
        gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,source);
        gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.REPEAT);
        gl.generateMipmap(gl.TEXTURE_2D);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
        hasRidge=true;refresh();
      });
      // Complete one-pixel textures keep shading defined while loading or offline.
      function surfaceMap(slot,name,initial){
        const texture=own(gl.createTexture(),'deleteTexture');
        gl.activeTexture(slot);
        gl.bindTexture(gl.TEXTURE_2D,texture);
        gl.texImage2D(gl.TEXTURE_2D,0,gl.RGB,1,1,0,gl.RGB,gl.UNSIGNED_BYTE,new Uint8Array(initial));
        gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
        asset(name).then(img=>{
          if(disposed||!img||gl.isContextLost())return;
          gl.activeTexture(slot);
          gl.bindTexture(gl.TEXTURE_2D,texture);
          gl.texImage2D(gl.TEXTURE_2D,0,gl.RGB,gl.RGB,gl.UNSIGNED_BYTE,img);
          gl.generateMipmap(gl.TEXTURE_2D);
          gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
          improveFilter();
          refresh();
        });
        return texture;
      }
      const seedbedMap=surfaceMap(gl.TEXTURE2,'grove-seedbed.webp',[85,65,47]);
      surfaceMap(gl.TEXTURE6,'grove-stone.webp',[128,122,111]);
      surfaceMap(gl.TEXTURE7,'grove-stone-normal.webp',[128,128,255]);
      const clouds=own(gl.createTexture(),'deleteTexture');
      gl.activeTexture(gl.TEXTURE2);gl.bindTexture(gl.TEXTURE_2D,clouds);
      gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,256,256,0,gl.RGBA,gl.UNSIGNED_BYTE,cloudMap());
      gl.generateMipmap(gl.TEXTURE_2D);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
      const soil=own(gl.createTexture(),'deleteTexture');
      gl.activeTexture(gl.TEXTURE3);gl.bindTexture(gl.TEXTURE_2D,soil);
      gl.texImage2D(gl.TEXTURE_2D,0,gl.RGB,1,1,0,gl.RGB,gl.UNSIGNED_BYTE,new Uint8Array([109,125,99]));
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
      asset('grove-ground.jpg').then(img=>{
        if(disposed||!img||gl.isContextLost())return;
        const source=document.createElement('canvas');source.width=source.height=1024;
        source.getContext('2d').drawImage(img,0,0,1024,1024);
        gl.activeTexture(gl.TEXTURE3);gl.bindTexture(gl.TEXTURE_2D,soil);
        gl.texImage2D(gl.TEXTURE_2D,0,gl.RGB,gl.RGB,gl.UNSIGNED_BYTE,source);
        gl.generateMipmap(gl.TEXTURE_2D);
        gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
        improveFilter();hasSoil=true;refresh();
      });
      Promise.all([asset('grove-boughs.webp'),asset('grove-crowns.webp'),asset('grove-organs.svg')]).then(([bough,crown,organ])=>{
        if(disposed||gl.isContextLost())return;
        if(bough!==boughImage||crown!==crownImage||organ!==organImage){boughImage=bough;crownImage=crown;organImage=organ;foliageAtlas=null;}
        gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,tex);
        gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,makeAtlas());
        gl.generateMipmap(gl.TEXTURE_2D);shadowDirty=true;refresh();
      });
      const depth=own(gl.createTexture(),'deleteTexture');
      gl.activeTexture(gl.TEXTURE1);gl.bindTexture(gl.TEXTURE_2D,depth);
      gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,1024,1024,0,gl.RGBA,gl.UNSIGNED_BYTE,null);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
      const fb=own(gl.createFramebuffer(),'deleteFramebuffer');
      const rb=own(gl.createRenderbuffer(),'deleteRenderbuffer');
      gl.bindFramebuffer(gl.FRAMEBUFFER,fb);gl.bindRenderbuffer(gl.RENDERBUFFER,rb);
      gl.renderbufferStorage(gl.RENDERBUFFER,gl.DEPTH_COMPONENT16,1024,1024);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER,gl.DEPTH_ATTACHMENT,gl.RENDERBUFFER,rb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,depth,0);
      const shadows=gl.checkFramebufferStatus(gl.FRAMEBUFFER)===gl.FRAMEBUFFER_COMPLETE;
      gl.bindFramebuffer(gl.FRAMEBUFFER,null);
      function paintLight(v){
        const {light,fog,zenith,ambient,beam,daylit,twilight}=lightState;
        gl.uniform3fv(v.sun,lightState.disk);gl.uniform3fv(v.lightDir,light);gl.uniform3fv(v.fogColor,fog);
        gl.uniform3fv(v.zenith,zenith);gl.uniform3fv(v.ambientColor,ambient);gl.uniform3fv(v.beam,beam);
        gl.uniform1f(v.daylit,daylit);gl.uniform1f(v.twilight,twilight);
      }
      const cam=(v,c)=>{
        const sin=Math.sin(c.angle), cos=Math.cos(c.angle), tilt=c.tilt;
        const forward=[-sin*Math.cos(tilt),-Math.sin(tilt),-cos*Math.cos(tilt)];
        const right=[cos,0,-sin], up=cross(right,forward);
        const target=[focusPoint[0],focusPoint[1],focusPoint[2]],eye=difference(target,times(forward,c.distance));
        gl.uniform3fv(v.eye,eye);gl.uniform3fv(v.rightAxis,right);gl.uniform3fv(v.upAxis,up);
        gl.uniform3fv(v.forwardAxis,forward);
        gl.uniform2f(v.lens,1.73*canvas.height/canvas.width,1.73);
      };
      function drawMesh(buf,count,index){
        if(!count)return;
        gl.bindBuffer(gl.ARRAY_BUFFER,buf);
        attrs.forEach((a,i)=>{gl.enableVertexAttribArray(a);gl.vertexAttribPointer(a,3,gl.FLOAT,false,48,i*12);});
        if(index){gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,index);gl.drawElements(gl.TRIANGLES,count,gl.UNSIGNED_SHORT,0);}
        else gl.drawArrays(gl.TRIANGLES,0,count);
      }
      function drawWorld(shadow){
        paintLight(wLoc);
        gl.uniform1i(wLoc.stoneTex,6);gl.uniform1i(wLoc.stoneNormal,7);
        const dir=lightState.light, lightRight=unit(cross(Math.abs(dir[1])>.98?[0,0,1]:[0,1,0],dir));
        gl.uniform3fv(wLoc.lightRight,lightRight);gl.uniform3fv(wLoc.lightUp,cross(dir,lightRight));
        gl.activeTexture(gl.TEXTURE4);gl.bindTexture(gl.TEXTURE_2D,ridgeTexture);
        gl.uniform1i(wLoc.ridgeTex,4);gl.uniform1f(wLoc.hasRidge,hasRidge?1:0);
        gl.activeTexture(gl.TEXTURE3);gl.bindTexture(gl.TEXTURE_2D,soil);
        gl.activeTexture(gl.TEXTURE2);gl.bindTexture(gl.TEXTURE_2D,seedbedMap);gl.uniform1i(wLoc.bedTex,2);
        gl.uniform1i(wLoc.soilTex,3);gl.uniform1f(wLoc.hasSoil,hasSoil?1:0);
        gl.uniform1f(wLoc.shadowPass,shadow?1:0);
        gl.uniform1f(wLoc.hasShadow,shadows&&!shadow&&lightState.direct>0?1:0);
        // Bound the light's view by the vegetation, independently of camera tilt and zoom.
        const radius=Math.sqrt(bounds.radiusSquared)+.8,halfHeight=(bounds.top-bounds.bottom)*.5+.25;
        const vertical=Math.abs(dir[1]),horizontal=Math.hypot(dir[0],dir[2]);
        gl.uniform3f(wLoc.lightCenter,0,(bounds.top+bounds.bottom)*.5,0);
        gl.uniform3f(wLoc.lightExtent,radius,radius*vertical+halfHeight*horizontal,radius*horizontal+halfHeight*vertical);
        gl.uniform1f(wLoc.mountainScale,mountainScale);
        gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,tex);gl.uniform1i(wLoc.atlas,0);
        gl.activeTexture(gl.TEXTURE1);gl.bindTexture(gl.TEXTURE_2D,shadow?tex:depth);gl.uniform1i(wLoc.sm,1);
        gl.uniform3fv(wLoc.seedBed,seedBed);gl.uniform1f(wLoc.meadowCover,0);
        if(!shadow){
          drawMesh(ridgeBuffer,landscapeData.ridges.length/12);
          drawMesh(landBuffer,landscapeData.indices.length,landIndex);
        }
        gl.uniform1f(wLoc.meadowCover,1);
        drawMesh(coverBuffer,shadow?landscapeData.casterVertexCount:landscapeData.cover.length/12);
        gl.uniform1f(wLoc.meadowCover,0);
        drawMesh(plantBuffer,nPlants);drawMesh(saplingBuffer,nSapling);
        attrs.forEach(a=>gl.disableVertexAttribArray(a));
      }
      return {
        maxDimension:gl.getParameter(gl.MAX_RENDERBUFFER_SIZE),
        update(model){
          const plots=JSON.stringify(model.plants.map(p=>[p.id,p.species,p.size,!!p.withered]));
          if(plots!==storedPlots){
            storedPlots=plots;
            mountainScale=Math.max(1,(2.86*Math.sqrt(model.plants.length)+100)/180);
            const plants=plantsGeometry(model.plants);
            gl.bindBuffer(gl.ARRAY_BUFFER,plantBuffer);gl.bufferData(gl.ARRAY_BUFFER,plants,gl.STATIC_DRAW);
            nPlants=plants.length/12;
            matureBounds=casterBounds(plants,nPlants,meadowBounds);
          }
          const growing=model.growing?[Object.assign({},model.growing,{active:true})]:[];
          seedBed=plantingBed(model);
          const sapling=plantsGeometry(growing,model.plants.length);
          gl.bindBuffer(gl.ARRAY_BUFFER,saplingBuffer);gl.bufferData(gl.ARRAY_BUFFER,sapling,gl.DYNAMIC_DRAW);
          nSapling=sapling.length/12;shadowDirty=true;
          bounds=casterBounds(sapling,nSapling,matureBounds);
          focusPoint=model.focusPoint;
        },
        draw(c){
          if(!canvas.width||!canvas.height||gl.isContextLost())return;
          const now=new Date(), point=c.location, stamp=Math.floor(now.getTime()/60000)+':'+point.latitude+':'+point.longitude;
          if(stamp!==lightKey){lightKey=stamp;lightState=sunlight(now,point);shadowDirty=true;}
          gl.enable(gl.DEPTH_TEST);gl.depthMask(true);gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE);
          if(shadows&&shadowDirty&&lightState.direct>0){
            gl.disable(gl.DITHER);
            gl.bindFramebuffer(gl.FRAMEBUFFER,fb);gl.viewport(0,0,1024,1024);gl.clearColor(0,0,0,0);
            gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);gl.useProgram(world);drawWorld(true);shadowDirty=false;
            gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.enable(gl.DITHER);
          }
          gl.viewport(0,0,canvas.width,canvas.height);
          gl.clearColor(.72,.81,.78,1);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
          gl.disable(gl.DEPTH_TEST);gl.depthMask(false);gl.useProgram(sky);paintLight(sLoc);cam(sLoc,c);
          gl.activeTexture(gl.TEXTURE2);gl.bindTexture(gl.TEXTURE_2D,clouds);gl.uniform1i(sLoc.vapor,2);
          gl.activeTexture(gl.TEXTURE5);gl.bindTexture(gl.TEXTURE_2D,cloudDetail);
          gl.uniform1i(sLoc.cloudDetail,5);gl.uniform1f(sLoc.hasCloudDetail,hasCloudDetail?1:0);
          gl.bindBuffer(gl.ARRAY_BUFFER,skyBuffer);gl.enableVertexAttribArray(skyPos);
          gl.vertexAttribPointer(skyPos,2,gl.FLOAT,false,0,0);gl.drawArrays(gl.TRIANGLES,0,3);gl.disableVertexAttribArray(skyPos);
          gl.enable(gl.DEPTH_TEST);gl.depthMask(true);gl.useProgram(world);cam(wLoc,c);gl.enable(gl.SAMPLE_ALPHA_TO_COVERAGE);drawWorld(false);
        },
        destroy(release=false){
          disposed=true;dispose.reverse().forEach(f=>f());
          if(release&&!gl.isContextLost())gl.getExtension('WEBGL_lose_context')?.loseContext();
        }
      };
    } catch(error){dispose.reverse().forEach(f=>f());throw error;}
  }

  // Inverse-project the photographic ring into one surface. Sampling every screen pixel
  // once avoids seams from Canvas antialiasing adjoining triangle clip paths.
  function drawDistantHills(ctx,layer,brush,photo,w,h,lens,eye,forward,right,up,radius,sun){
    const tilt=Math.asin(-forward[1]),near=Math.max(radius*.5,radius-Math.hypot(eye[0],eye[2]));
    const top=(radius*ridgeTop-eye[1])/near,bottom=(radius*(ridgeTop-ridgeSpan)-eye[1])/near;
    const edge=(q,side)=>h*.5-lens*Math.tan(tilt+Math.atan(q*side));
    // The projected rim bends upward at the sides of a wide perspective view.
    const side=1+Math.hypot(w*.5/lens,1),y0=Math.max(0,Math.floor(edge(Math.max(0,top),side))-2);
    const y1=tilt+Math.atan(Math.max(0,top)*side)>=Math.PI/2 ? h : Math.min(h,Math.ceil(edge(Math.min(0,bottom),side))+2);
    if(y0>=y1 || tilt>Math.PI/2-.01)return;
    const iw=Math.min(w,Math.max(768,Math.ceil(w/2))),ih=Math.max(1,Math.ceil((y1-y0)*iw/w));
    if(layer.width!==iw||layer.height!==ih){layer.width=iw;layer.height=ih;}
    const out=brush.createImageData(iw,ih),to=out.data,src=photo.data,pw=photo.width,ph=photo.height;
    const mist=(1-Math.exp(-radius*.00056))**2*(1+Math.exp(-radius*.00056));
    const light=sun.ambient.map((v,k)=>(v+sun.beam[k]*(.24+.28*sun.daylit))*(1-mist)*1.06);
    const haze=sun.fog.map(v=>255*(v*mist+.015));
    const c=eye[0]*eye[0]+eye[2]*eye[2]-radius*radius;
    for(let y=0;y<ih;y++){
      const py=(h*.5-y0-(y+.5)*(y1-y0)/ih)/lens;
      const lx=forward[0]+up[0]*py,ly=forward[1]+up[1]*py,lz=forward[2]+up[2]*py;
      for(let x=0;x<iw;x++){
        const px=((x+.5)*w/iw-w*.5)/lens,dx=lx+right[0]*px,dz=lz+right[2]*px;
        const a=dx*dx+dz*dz,b=eye[0]*dx+eye[2]*dz,disc=b*b-a*c;
        if(disc<=0 || a<1e-8)continue;
        const distance=(Math.sqrt(disc)-b)/a,sy=(ridgeTop-(eye[1]+distance*ly)/radius)/ridgeSpan*ph-.5;
        if(distance<=0 || sy<0 || sy>=ph-1)continue;
        const angle=Math.atan2(eye[2]+distance*dz,eye[0]+distance*dx)-ridgeAngle;
        const sx=((angle/TAU+2)%1)*pw-.5,ix=Math.floor(sx),iy=Math.floor(sy);
        const left=(ix+pw)%pw,rightPixel=(left+1)%pw,fx=sx-ix,fy=sy-iy;
        const p=(iy*pw+left)*4,q=(iy*pw+rightPixel)*4,row=pw*4,idx=(y*iw+x)*4;
        for(let k=0;k<4;k++){
          const t=src[p+k]+fx*(src[q+k]-src[p+k]),u=src[p+row+k]+fx*(src[q+row+k]-src[p+row+k]);
          const value=t+(u-t)*fy;to[idx+k]=k===3?value:value*light[k]+haze[k];
        }
      }
    }
    brush.putImageData(out,0,0);ctx.drawImage(layer,0,y0,w,y1-y0);
    return {out,y0,y1};
  }

  // Interpolate light and perspective-correct ground coordinates across shared edges.
  // Canvas gradients per face cannot filter a soil texture consistently at grazing angles.
  function rasterSoil(target,a,b,c,levels,ridge,bed){
    const width=target.width,height=target.height,pixels=target.data;
    const dx1=b[0]-a[0],dy1=b[1]-a[1],dx2=c[0]-a[0],dy2=c[1]-a[1];
    const det=dx1*dy2-dy1*dx2;
    if(Math.abs(det)<.001)return;
    const x0=Math.max(0,Math.ceil(Math.min(a[0],b[0],c[0])-.5)),x1=Math.min(width-1,Math.floor(Math.max(a[0],b[0],c[0])-.5));
    const y0=Math.max(0,Math.ceil(Math.min(a[1],b[1],c[1])-.5)),y1=Math.min(height-1,Math.floor(Math.max(a[1],b[1],c[1])-.5));
    const du=dy2/det,dv=-dy1/det;
    const margin=bed?.radius*1.25;
    const nearBed=bed && Math.min(a[8],b[8],c[8])<bed.x+margin && Math.max(a[8],b[8],c[8])>bed.x-margin &&
      Math.min(a[9],b[9],c[9])<bed.z+margin && Math.max(a[9],b[9],c[9])>bed.z-margin;
    for(let y=y0;y<=y1;y++){
      const dy=y+.5-a[1],dx=x0+.5-a[0];
      const ry=ridge?Math.floor((y+.5-ridge.y0)*ridge.out.height/(ridge.y1-ridge.y0)):-1;
      const ridgeRow=ridge&&ry>=0&&ry<ridge.out.height?ry*ridge.out.width:-1;
      let u=dx*du-dy*dx2/det,v=dx*dv+dy*dx1/det;
      for(let x=x0;x<=x1;x++,u+=du,v+=dv){
        const t=1-u-v;if(Math.min(t,u,v)<-.000001)continue;
        let grain=1;
        const depth=1/(t*a[2]+u*b[2]+v*c[2]);
        if(levels.length){
          // Select a prefiltered tile from continuous camera depth, so there is no per-face LOD boundary.
          const lod=clamp(Math.log2(Math.max(1,depth*.075)),0,levels.length-1);
          const level=Math.floor(lod), px=(t*a[3]+u*b[3]+v*c[3])*depth,pz=(t*a[4]+u*b[4]+v*c[4])*depth;
          const px2=.51*px-.58*pz+3.1,pz2=.58*px+.51*pz-7.3;
          grain=.55*soilSample(levels[level],px,pz)+.45*soilSample(levels[level],px2,pz2);
          if(level+1<levels.length){
            const coarse=.55*soilSample(levels[level+1],px,pz)+.45*soilSample(levels[level+1],px2,pz2);
            grain+=(coarse-grain)*(lod-level);
          }
        }
        const index=(y*width+x)*4;
        for(let k=0;k<3;k++)pixels[index+k]=(a[5+k]*t+b[5+k]*u+c[5+k]*v)*grain;
        if(nearBed){
          const wx=(a[8]*a[2]*t+b[8]*b[2]*u+c[8]*c[2]*v)*depth;
          const wz=(a[9]*a[2]*t+b[9]*b[2]*u+c[9]*c[2]*v)*depth;
          const rel=((wx-bed.x)**2+(wz-bed.z)**2)/(bed.radius*bed.radius);
          if(rel<1.55){
            const xx=Math.floor(wx*1.7*512)&511,zz=Math.floor(wz*1.7*512)&511;
            const texel=(zz*512+xx)*4, opacity=1-smooth(.53,1.54,rel+.22*(bed.photo[texel]/255-.5));
            for(let k=0;k<3;k++)pixels[index+k]+=(bed.photo[texel+k]*bed.light[k]-pixels[index+k])*opacity;
          }
        }
        pixels[index+3]=255;
        if(ridgeRow>=0 && depth>40*ridge.scale){
          const rx=Math.floor((x+.5)*ridge.out.width/width);
          pixels[index+3]-=ridge.out.data[(ridgeRow+rx)*4+3]*smooth(40,165,depth/ridge.scale);
        }
      }
    }
  }
  function soilSample(level,x,z){
    const {size,tone}=level, fx=(x*.408+z*.135)*size,fz=(z*.408-x*.135)*size;
    const ix=Math.floor(fx),iz=Math.floor(fz),mx=size-1,l=ix&mx,r=(ix+1)&mx;
    const top=(iz&mx)*size,bottom=((iz+1)&mx)*size,s=fx-ix,t=fz-iz;
    const a=tone[top+l]+s*(tone[top+r]-tone[top+l]), b=tone[bottom+l]+s*(tone[bottom+r]-tone[bottom+l]);
    return a+(b-a)*t;
  }

  // Perspective fallback with the same world positions, camera and sunlight.
  function rasterRenderer(canvas,refresh){
    const ctx=canvas.getContext('2d');
    let model,disposed=false,sprays=makeAtlas(),ridgePixels;
    const horizon=document.createElement('canvas'), horizonContext=horizon.getContext('2d');
    asset('grove-ridges.webp').then(img=>{
      if(disposed||!img)return;
      const map=document.createElement('canvas');map.width=img.width;map.height=img.height;
      const brush=map.getContext('2d');brush.drawImage(img,0,0);
      ridgePixels=brush.getImageData(0,0,map.width,map.height);refresh();
    });
    Promise.all([asset('grove-boughs.webp'),asset('grove-organs.svg')]).then(([b,organ])=>{
      if(disposed)return;
      if(b!==boughImage||organ!==organImage){boughImage=b;organImage=organ;foliageAtlas=null;}
      sprays=makeAtlas();refresh();
    });
    const soilLayer=document.createElement('canvas'), soilContext=soilLayer.getContext('2d');
    const soilLevels=[];
    let seedbedPhoto;
    asset('grove-seedbed.webp').then(photo=>{
      if(disposed||!photo)return;
      const tile=document.createElement('canvas');tile.width=tile.height=512;
      const brush=tile.getContext('2d');brush.drawImage(photo,0,0,512,512);
      seedbedPhoto=brush.getImageData(0,0,512,512).data;refresh();
    });
    asset('grove-ground.jpg').then(photo=>{
      if(disposed||!photo)return;
      const tile=document.createElement('canvas'), brush=tile.getContext('2d',{willReadFrequently:true});
      for(let size=256;size>=1;size/=2){
        tile.width=tile.height=size;brush.drawImage(photo,0,0,size,size);
        const source=brush.getImageData(0,0,size,size).data,tone=new Float32Array(size*size);
        let mean=0;
        for(let i=0;i<tone.length;i++){tone[i]=source[i*4]*.29+source[i*4+1]*.55+source[i*4+2]*.16;mean+=tone[i];}
        mean/=tone.length;
        for(let i=0;i<tone.length;i++)tone[i]=1+.75*(tone[i]/mean-1);
        soilLevels.push({size,tone});
      }
      refresh();
    });
    const terrain=[], grasses=[], rnd=random(23032), grid=[0];
    for(let d=0;d<560;){d+=d<17?2:d<60?5:d<310?12:30;grid.push(d);}
    const steps=grid.slice(1).reverse().map(v=>-v).concat(grid);
    const points=steps.map(z=>steps.map(x=>[x,height(x,z),z]));
    for(let iz=0;iz+1<steps.length;iz++)for(let ix=0;ix+1<steps.length;ix++){
      const a=points[iz][ix],b=points[iz][ix+1],c=points[iz+1][ix+1],d=points[iz+1][ix];
      for(const tri of [[a,c,b],[a,d,c]]){
        const center=times(add(add(tri[0],tri[1]),tri[2]),1/3);
        const radius=Math.max(...tri.map(p=>Math.hypot(p[0]-center[0],p[1]-center[1],p[2]-center[2])));
        terrain.push({tri,center,radius});
      }
    }
    for(let i=0;i<1150;i++){
      const [x,z]=meadowCover(rnd,25);
      grasses.push({p:[x,height(x,z),z],h:.15+rnd()*.23,spin:rnd()*TAU,tile:i%12===0?5:4});
    }
    const cover=grasses.map(({p,h,spin,tile})=>[
      p,add(p,[.06,h,.04]),add(p,[h*Math.cos(spin)*.87,0,h*Math.sin(spin)*.87]),tile
    ]);
    const shadowLayer=document.createElement('canvas'), mask=shadowLayer.getContext('2d');
    let vegetation=[],shadowKey='',footprints=[];
    function rebuildPlants(next){
      model=next;shadowKey='';
      const [bx,bz,r]=plantingBed(model);
      vegetation=r?cover.filter(([p])=>Math.hypot(p[0]-bx,p[2]-bz)>r*1.22):cover.slice();
      function card(p,d,side,tile){vegetation.push([p,add(p,d),add(p,side),tile]);}
      const mesh={card,limb:(a,b,r1,r2,color)=>vegetation.push([a,b,(r1+r2),-1,color])};
      const plants=currentPlants(model);
      plants.forEach((p,i)=>buildPlant(mesh,p,i,false,i===plants.length-1));
    }
    function trunk(brush,a,b,width,color){
      brush.setTransform(1,0,0,1,0,0);brush.lineWidth=width;brush.strokeStyle=color;
      brush.beginPath();brush.moveTo(a[0],a[1]);brush.lineTo(b[0],b[1]);brush.stroke();
    }
    function paintShadows(sun,project,lens,w,h){
      const strength=sun.beam[1]*Math.max(0,sun.sun[1]);
      if(strength<1/255)return;
      const key=sun.sun.join('/');
      if(key!==shadowKey){
        shadowKey=key;footprints=[];
        const ground=p=>shadowGroundPoint(p,sun.sun);
        for(const [p,tip,edge,tile] of vegetation){
          if(tile===5)continue; // Meadow flowers are decorative.
          if(tile===-1){footprints.push([ground(p),ground(tip),edge]);continue;}
          // Project the corners in world space before perspective division.
          // A screen-space parallelogram can stretch past the horizon at low sun.
          const along=difference(tip,p),across=difference(edge,p);
          const points=[[0,0],[.19,-.40],[.62,-.43],[1,0],[.64,.39],[.23,.43]]
            .map(([u,v])=>ground(add(p,add(times(along,u),times(across,v)))));
          footprints.push([points,tile]);
        }
      }
      if(shadowLayer.width!==w||shadowLayer.height!==h){shadowLayer.width=w;shadowLayer.height=h;}
      mask.setTransform(1,0,0,1,0,0);mask.clearRect(0,0,w,h);mask.fillStyle='#000';
      for(const footprint of footprints){
        if(footprint.length===3){
          const [start,end,width]=footprint,a=project(start),b=project(end);
          if(Math.min(a[2],b[2])>=.24)trunk(mask,a,b,Math.max(.15,width*lens/a[2]),'#000');
        }else{
          const [points,tile]=footprint,outline=points.map(project);
          if(outline.some(q=>q[2]<.24))continue;
          mask.globalAlpha=tile===4?.25:.80;
          mask.beginPath();mask.moveTo(outline[0][0],outline[0][1]);
          for(let j=1;j<outline.length;j++)mask.lineTo(outline[j][0],outline[j][1]);
          mask.closePath();mask.fill();mask.globalAlpha=1;
        }
      }
      mask.setTransform(1,0,0,1,0,0);mask.globalCompositeOperation='source-in';
      mask.fillStyle='#000';mask.fillRect(0,0,w,h);mask.globalCompositeOperation='source-over';
      ctx.globalAlpha=strength/(sun.ambient[1]+strength);
      ctx.drawImage(shadowLayer,0,0);ctx.globalAlpha=1;
    }
    const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
    const rgb=c=>'rgb('+c.map(v=>Math.round(clamp(v,0,1)*255)).join(',')+')';
    return {
      update:rebuildPlants,
      draw(c){
        const w=canvas.width,h=canvas.height;if(!w||!h||!ctx)return;
        const minute=Math.floor(Date.now()/60000),sun=sunlight(new Date(minute*60000),c.location), ca=Math.cos(c.angle),sa=Math.sin(c.angle);
        const fwd=[-sa*Math.cos(c.tilt),-Math.sin(c.tilt),-ca*Math.cos(c.tilt)],right=[ca,0,-sa],up=cross(right,fwd);
        const eye=difference(model.focusPoint,times(fwd,c.distance)), lens=h*.865;
        const project=p=>{const d=difference(p,eye),z=dot(d,fwd);return [w*.5+dot(d,right)*lens/z,h*.5-dot(d,up)*lens/z,z];};
        const sky=ctx.createLinearGradient(0,0,0,Math.max(h*.4,h*(.65-c.tilt*.46)));
        sky.addColorStop(0,rgb(sun.zenith));sky.addColorStop(1,rgb(sun.fog));
        ctx.fillStyle=sky;ctx.fillRect(0,0,w,h);
        const disk=project(add(eye,times(sun.disk,500)));
        if(disk[2]>0 && sun.disk[1]>-.0047){
          const glow=ctx.createRadialGradient(disk[0],disk[1],0,disk[0],disk[1],h*.047);
          glow.addColorStop(0,'rgba(255,235,174,.47)');glow.addColorStop(.12,'rgba(255,216,151,.18)');glow.addColorStop(1,'rgba(255,207,130,0)');
          ctx.fillStyle=glow;ctx.fillRect(0,0,w,h);
          ctx.fillStyle='#fff4d5';ctx.beginPath();ctx.arc(disk[0],disk[1],lens*.00465,0,TAU);ctx.fill();
        }
        const ridgeScale=Math.max(1,(2.86*Math.sqrt(model.plants.length)+100)/180);
        let ridge;
        if(ridgePixels){
          const radius=ridgeRadius*ridgeScale;
          ridge=drawDistantHills(ctx,horizon,horizonContext,ridgePixels,w,h,lens,eye,fwd,right,up,radius,sun);
        }
        const scale=Math.min(1,Math.sqrt(1000000/(w*h))),iw=Math.round(w*scale),ih=Math.round(h*scale);
        if(ridge){ridge.y0*=ih/h;ridge.y1*=ih/h;ridge.scale=ridgeScale;}
        if(soilLayer.width!==iw||soilLayer.height!==ih){soilLayer.width=iw;soilLayer.height=ih;}
        const soilFrame=soilContext.createImageData(iw,ih), projected=new Map(), faces=[];
        function ground(p){
          if(projected.has(p))return projected.get(p);
          const [sx,sy,depth]=project(p),x=p[0],z=p[2],d=.8;
          const n=unit([height(x-d,z)-height(x+d,z),2*d,height(x,z-d)-height(x,z+d)]);
          const moisture=.68*landNoise(x*.064+2,z*.064+7)+.32*landNoise(x*.20,z*.20);
          const base=[.43-.12*moisture,.43+.025*moisture,.265-.045*moisture];
          const direct=Math.max(0,dot(n,sun.light)),mist=(1-Math.exp(-depth*.0015))**2;
          const color=base.map((v,k)=>255*(v*(sun.ambient[k]+sun.beam[k]*direct)*(1-mist)+sun.fog[k]*mist));
          const soilX=x+2.6*(landNoise(x*.13,z*.13)-.5),soilZ=z+2.6*(landNoise(x*.13+5,z*.13+8)-.5);
          const point=[sx*iw/w,sy*ih/h,1/depth,soilX/depth,soilZ/depth,...color,x,z];
          projected.set(p,point);return point;
        }
        for(const t of terrain){
          const depth=dot(difference(t.center,eye),fwd);
          // The close lens can look across a triangle whose centre is behind the camera.
          if(depth+t.radius<.24)continue;
          let clipped=[];
          for(let j=0;j<3;j++){
            const a=t.tri[j],b=t.tri[(j+1)%3], da=dot(difference(a,eye),fwd),db=dot(difference(b,eye),fwd);
            if(da>=.24)clipped.push(a);
            if((da<.24)!==(db<.24))clipped.push(add(a,times(difference(b,a),(.24-da)/(db-da))));
          }
          if(clipped.length<3)continue;
          const p=clipped.map(project);
          if(p.every(t=>t[0]<-2)||p.every(t=>t[0]>w+2)||p.every(t=>t[1]<-2)||p.every(t=>t[1]>h+2))continue;
          faces.push([depth,clipped]);
        }
        const [bx,bz,r]=plantingBed(model);
        const bed=r && seedbedPhoto?{x:bx,z:bz,radius:r,photo:seedbedPhoto,
          light:sun.ambient.map((v,k)=>(v+sun.beam[k]*Math.max(0,sun.light[1]))*[1.04,.94,.84][k])}:null;
        faces.sort((a,b)=>b[0]-a[0]);
        for(const [,corners] of faces){
          const p=corners.map(ground);
          for(let k=2;k<p.length;k++)rasterSoil(soilFrame,p[0],p[k-1],p[k],soilLevels,ridge,bed);
        }
        soilContext.putImageData(soilFrame,0,0);ctx.drawImage(soilLayer,0,0,w,h);
        if(r && !bed){
          const center=project([bx,height(bx,bz),bz]);
          if(center[2]>.24){
            const size=r*lens/center[2];
            ctx.save();ctx.translate(center[0],center[1]);ctx.scale(1,Math.max(.14,-fwd[1]));
            const soil=ctx.createRadialGradient(0,0,size*.55,0,0,size*1.22);
            soil.addColorStop(0,'rgba(79,59,37,.82)');soil.addColorStop(1,'rgba(79,59,37,0)');
            ctx.fillStyle=soil;ctx.fillRect(-size*1.22,-size*1.22,size*2.44,size*2.44);ctx.restore();
          }
        }
        paintShadows(sun,project,lens,w,h);
        const objects=[];
        for(const [p,tip,edge,tile,wood] of vegetation){
          const a=project(p),b=project(tip);
          if(Math.min(a[2],b[2])<.24 || a[0]<-w*.2 || a[0]>w*1.2 || a[1]<-h*.2 || a[1]>h*1.4)continue;
          if(tile===-1){objects.push([a[2]+.01,a,b,clamp(edge*lens/a[2],.35,30),tile,wood]);continue;}
          const r=project(edge);
          if(r[2]>=.24)objects.push([a[2],a,b,r,tile]);
        }
        objects.sort((a,b)=>b[0]-a[0]);
        for(const [,a,b,r,tile,wood] of objects){
          if(tile===-1){
            trunk(ctx,a,b,r,rgb(wood.map((v,i)=>v*(sun.ambient[i]+sun.beam[i]*.42))));continue;
          }
          paintSpray(ctx,sprays,a,b,r,tile);
        }
        ctx.setTransform(1,0,0,1,0,0);
        if(sun.daylit<.9){ctx.fillStyle='rgba(15,29,53,'+(.34*(1-sun.daylit))+')';ctx.fillRect(0,0,w,h);}
      },
      destroy(){disposed=true;}
    };
  }
  function normalized(model,previousSubject) {
    const input=Array.isArray(model.plants)?model.plants:Array.isArray(model.trees)?model.trees:[];
    const toPlant=p=>Object.assign({},p,{size:p.size||p.scale||1});
    const plants=input.filter(Boolean).map(toPlant);
    const a=model.growing||model.active, growing=a?toPlant(a):null;
    const loc=model.location, valid=loc&&Number.isFinite(loc.latitude)&&Number.isFinite(loc.longitude)&&Math.abs(loc.latitude)<=90&&Math.abs(loc.longitude)<=180;
    // Keep the newly grown tree under the camera when the timer moves it into history.
    const index=growing?plants.length:previousSubject?plants.findIndex(p=>p.id===previousSubject&&!p.withered):-1;
    const subject=growing?{...growing,active:true}:plants[index];
    const subjectHeight=subject?plantHeight(subject):0;
    const focusPoint=subject?plantPosition(index,subject.id):[0,1.35,0];
    if(subject)focusPoint[1]+=subjectHeight*.46;
    return {plants,growing,totalTrees:Math.max(plants.length,Number(model.totalTrees)||0),
      anchor:[0,0],focusPoint,subjectHeight,subjectId:subject?.id,location:valid?loc:moscow};
  }
  let meadowCamera, plantingCamera;
  function mount(container,initial={},onZoom=()=>{}){
    let model=normalized(initial), scene, canvas, frame=0, dead=false, lost=false;
    let signature='', observer, settling=0;
    let moved=false;
    const c={angle:-2.67,tilt:.10,distance:11.2,location:model.location};
    const near=()=>model.subjectId ? .54 : 3.6;
    const far=()=>Math.max(45,Math.sqrt(model.totalTrees)*5.2);
    function getZoom(){return Math.round(100*Math.log(far()/c.distance)/Math.log(far()/near()));}
    function setDistance(distance){
      c.distance=clamp(distance,near(),far());moved=true;onZoom(getZoom());schedule();
    }
    function rememberCamera(m){
      if(!moved)return;
      const pose={angle:c.angle,tilt:c.tilt,distance:c.distance};
      if(m.subjectId)plantingCamera={id:m.subjectId,pose};
      else meadowCamera=pose;
    }
    function restoreCamera(m){
      const saved=m.subjectId?(plantingCamera?.id===m.subjectId?plantingCamera.pose:null):meadowCamera;
      moved=!!saved;
      if(saved)Object.assign(c,saved);
    }
    function framePlot(m){
      if(moved)return;
      if(m.subjectId){
        c.distance=Math.max(.64,m.subjectHeight*2.35);
        c.tilt=.20+.43*(1-smooth(.16,.94,m.growing?.progress??1));
      }else{
        c.distance=clamp(9.4+Math.sqrt(m.plants.length)*2.65,9.4,1400);
        c.tilt=m.plants.length>1?.17+.19*smooth(22,400,m.plants.length):.085;
      }
    }
    restoreCamera(model);
    framePlot(model);
    onZoom(getZoom());
    const pointers=new Map(), unsubscribe=[];
    const listen=(el,event,fn,opts)=>{
      el.addEventListener(event,fn,opts);unsubscribe.push(()=>el.removeEventListener(event,fn,opts));
    };
    const freshCanvas=()=>{
      const el=document.createElement('canvas');el.tabIndex=0;el.setAttribute('role','img');
      el.setAttribute('aria-label','Лес фокуса. Вращение стрелками, масштаб клавишами плюс и минус.');
      el.style.cssText='display:block;width:100%;height:100%;touch-action:none;outline-offset:-3px';
      return el;
    };
    function draw(){
      frame=0;if(dead||lost)return;
      const r=canvas.getBoundingClientRect();if(!r.width||!r.height)return;
      // Spend the full pixel budget on a settled view. While orbiting or
      // pinching, keep fill rate bounded; the final frame regains native detail.
      const budget=canvas.dataset.renderer==='canvas2d'?1000000
        :pointers.size||settling?1800000:window.matchMedia('(pointer: coarse)').matches?3100000:3840*2160;
      const limit=scene.maxDimension||4096;
      const dpr=Math.min(3,window.devicePixelRatio||1,Math.sqrt(budget/(r.width*r.height)),limit/Math.max(r.width,r.height));
      const w=Math.max(1,Math.round(r.width*dpr)),h=Math.max(1,Math.round(r.height*dpr));
      if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h;}
      scene.draw(c);
    }
    function schedule(){if(!dead&&!frame)frame=requestAnimationFrame(draw);}
    function setScene(){
      canvas=freshCanvas();container.replaceChildren(canvas);
      try{scene=renderer(canvas,schedule);canvas.dataset.renderer='webgl';}
      catch(_){
        const next=freshCanvas();canvas.replaceWith(next);canvas=next;
        scene=rasterRenderer(canvas,schedule);canvas.dataset.renderer='canvas2d';
      }
      scene.update(model);
      listen(canvas,'webglcontextlost',e=>{e.preventDefault();lost=true;});
      listen(canvas,'webglcontextrestored',()=>{
        if(dead)return;lost=false;scene.destroy();scene=renderer(canvas,schedule);scene.update(model);schedule();
      });
      const start=e=>{
        if(e.button!==0)return;
        pointers.set(e.pointerId,[e.clientX,e.clientY]);
        canvas.setPointerCapture?.(e.pointerId);
      };
      const move=e=>{
        const p=pointers.get(e.pointerId);if(!p)return; moved=true;
        const next=[e.clientX,e.clientY], others=[...pointers.entries()].filter(([id])=>id!==e.pointerId);
        if(others.length){
          const q=others[0][1], was=Math.hypot(p[0]-q[0],p[1]-q[1]),now=Math.hypot(next[0]-q[0],next[1]-q[1]);
          if(Math.min(was,now)>4)setDistance(c.distance*was/now);
        } else {
          c.angle-=(next[0]-p[0])*.008;
          c.tilt=clamp(c.tilt+(next[1]-p[1])*.005,.045,Math.PI/2-.012);
        }
        pointers.set(e.pointerId,next);schedule();
      };
      listen(canvas,'pointerdown',start);listen(canvas,'pointermove',move);
      for(const ev of ['pointerup','pointercancel','lostpointercapture'])listen(canvas,ev,e=>{if(pointers.delete(e.pointerId))schedule();});
      listen(canvas,'wheel',e=>{
        e.preventDefault();clearTimeout(settling);
        settling=setTimeout(()=>{settling=0;schedule();},150);
        setDistance(c.distance*Math.exp(clamp(e.deltaY,-180,180)*.0017));
      },{passive:false});
      listen(canvas,'keydown',e=>{
        if(e.key==='ArrowLeft')c.angle-=.16;
        else if(e.key==='ArrowRight')c.angle+=.16;
        else if(e.key==='ArrowUp')c.tilt=clamp(c.tilt+.07,.045,Math.PI/2-.012);
        else if(e.key==='ArrowDown')c.tilt=clamp(c.tilt-.07,.045,Math.PI/2-.012);
        else if(e.key==='+'||e.key==='=')setDistance(c.distance*.85);
        else if(e.key==='-')setDistance(c.distance/.85);
        else return;
        e.preventDefault();moved=true;schedule();
      });
    }
    // Re-render on interactions and meaningful growth only. The timer remains
    // quiet when left running for hours and there is no automatic camera motion.
    function key(m){
      return JSON.stringify([m.totalTrees,m.plants.map(p=>[p.id,p.species,p.size,!!p.withered]),
        m.growing&&[m.growing.id,m.growing.species,m.growing.size,Math.floor((m.growing.progress||0)*100)]]);
    }
    signature=key(model);setScene();schedule();
    const clock=setInterval(()=>{if(!document.hidden)schedule();},60000);
    listen(document,'visibilitychange',()=>{if(!document.hidden)schedule();});
    if('ResizeObserver' in window){observer=new ResizeObserver(schedule);observer.observe(container);}
    else listen(window,'resize',schedule);
    return {
      getZoom,
      setZoom(value){
        if(!dead && Number.isFinite(value))setDistance(far()*Math.pow(near()/far(),clamp(value,0,100)/100));
      },
      update(next={}){
        if(dead)return;
        const m=normalized(next,model.subjectId),s=key(m);
        if(m.location.latitude!==c.location.latitude||m.location.longitude!==c.location.longitude){c.location=m.location;schedule();}
        if(s===signature)return;
        if(m.subjectId!==model.subjectId){rememberCamera(model);restoreCamera(m);}
        signature=s;model=m;framePlot(m);c.distance=clamp(c.distance,near(),far());onZoom(getZoom());
        if(!lost)scene.update(model);
        schedule();
      },
      destroy(){
        if(dead)return;
        dead=true;rememberCamera(model);
        clearInterval(clock);clearTimeout(settling);observer?.disconnect();cancelAnimationFrame(frame);unsubscribe.forEach(f=>f());
        pointers.clear();scene.destroy(true);canvas.remove();
      }
    };
  }
  // Keep the Android panoramic widget in the same world coordinates as the meadow.
  function widgetTree(tree,index){
    const [x,z]=location(index,tree.id);
    return [x,z,height(x,z),tree.withered?'withered':tree.species,tree.scale,hash(tree.id)&1]
      .map(value=>typeof value==='number'?Math.round(value*100)/100:value);
  }
  function plantPosition(index,id){const [x,z]=location(index,id);return [x,height(x,z),z];}
  window.FocusGrove={mount,sunlight,solarDay,moscow,growthStage,plantPosition,widgetTree};
})();
