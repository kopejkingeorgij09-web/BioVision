/* The meadow, terrain, branches and shadows share a single fixed world coordinate system. */
(function () {
  'use strict';
  const TAU = Math.PI * 2;
  const TILE = 256;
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
    const foothills=smooth(16,90,r)*(landNoise(x*.022,z*.022)*4+landNoise(x*.063+4,z*.063)*.6);
    return meadow+foothills;
  }
  // Surveyed outline of the distant basalt escarpment. Angles in quarter-degrees;
  // source and licence are listed under media credits. This relief is fixed in world space.
  const crest=Uint8Array.from(atob('QkE/Pjw7OTg3Nzg4ODk5OTg4NzY1NDQ0NDQzNDQzNDU2NjY2NjY1NTQ0MzM0NDQ1NTU0MzQ0NTc5Ojk6Ojo7PDw8PDw8PDo6NzY4Ojo7OTY0MzIxMjIxMC4tLCsrKysqKysrLC4uLi0tLS0sLCsqKSkpKSkpKSkpKSkqKissLS0uLi4uLy8tLi8wMTEyMzM0NDQ1NTY2NjU0NTY2Nzg3NjY2NTQ0NDMzNDQ0NDQ0NTc3ODk6Ozs8Ozs7Ozo6OTk4Nzg4ODg5Ojs7Ojk4NjU0MzIxMC8vLy4uLSwsKysqKSgnJiYmJiYmJiUlJCQkJCQkIyIhIB8dGxoYGBgWFBMSEhISEhMUFhgYGBobHR8gISIjJCQkJCQkJSUmJiYmJiYmJygpKisrLCwtLi4vLy8wMTIzNDU2ODk6Ozs6OTg4ODg3ODk5Ojo7Ozs7PDs7Ojk4Nzc1NDQ0NDQ0MzM0NDQ1NjY2Nzg3NjY1NDU2NjY1NTQ0NDMzMjExMC8uLS8vLi4uLi0tLCsqKikpKSkpKSkpKSkpKissLC0tLS0uLi4sKysrKisrKyssLS4wMTIyMTIzNDY5Ozo6ODY3Ojo8PDw8PDw8Ozo6Ojk6OTc1NDQzNDU1NTQ0NDMzNDQ1NTY2NjY2NjU0MzQ0MzQ0NDQ0NTY3ODg5OTk4ODg3Nzg5Ozw+P0E='),ch=>ch.charCodeAt(0));
  function ridgePoint(i,t){
    const u=i/crest.length,a=u*TAU+1.6;
    const foot=210+22*Math.cos(4*a), summit=1130+101*Math.sin(3*a)+58*Math.cos(7*a);
    const r=foot+(summit-foot)*t;
    const rise=Math.tan((1.6+.58*crest[i%crest.length]/4)*Math.PI/180)*summit;
    const px=Math.cos(a),pz=Math.sin(a);
    const y=height(foot*px,foot*pz)-.28+rise*(.53*t+.47*t*t);
    return [r*px,y,r*pz];
  }
  // UV belongs to a position on the relief, including when it is seen from above.
  function ridgeV(p){
    const elevation=Math.atan2(p[1],Math.hypot(p[0],p[2]))*180/Math.PI;
    const sourceRow=(.5-(elevation-1.6)/(.58*180))*2048;
    return clamp((sourceRow-770)/285,0,1);
  }
  // NOAA General Solar Position Calculations; longitude is east-positive, -Z is north.
  function sunlight(date,point){
    const year=date.getUTCFullYear(), first=Date.UTC(year,0,1), next=Date.UTC(year+1,0,1);
    const day=(date.getTime()-first)/86400000, phase=TAU*(day-.5)/((next-first)/86400000);
    const sin=Math.sin,cos=Math.cos,rad=Math.PI/180;
    const eq=229.18*(.000075+.001868*cos(phase)-.032077*sin(phase)-.014615*cos(2*phase)-.040849*sin(2*phase));
    const decl=.006918-.399912*cos(phase)+.070257*sin(phase)-.006758*cos(2*phase)+.000907*sin(2*phase)-.002697*cos(3*phase)+.00148*sin(3*phase);
    const phi=point.latitude*rad;
    const ha=((date.getUTCHours()*60+date.getUTCMinutes()+date.getUTCSeconds()/60+eq+4*point.longitude)/4-180)*rad;
    const sun=[-cos(decl)*sin(ha),sin(phi)*sin(decl)+cos(phi)*cos(decl)*cos(ha),sin(phi)*cos(decl)*cos(ha)-cos(phi)*sin(decl)];
    const daylit=smooth(-.11,.22,sun[1]), direct=smooth(-.035,.13,sun[1]);
    const twilight=(1-smooth(.02,.45,sun[1]))*smooth(-.23,-.025,sun[1]);
    const mix=(a,b,t)=>a.map((n,i)=>n+(b[i]-n)*t);
    const fog=mix(mix([.14,.20,.31],[.73,.80,.83],daylit),[.97,.70,.46],twilight*.72);
    const zenith=mix([.026,.050,.115],[.23,.48,.72],daylit);
    const ambient=mix([.21,.28,.40],[.60,.66,.68],daylit);
    const beam=mix([.13,.14,.19],mix([1.13,.70,.36],[1.04,.98,.79],smooth(.04,.5,sun[1])),direct);
    const light=direct>.01?unit([sun[0],Math.max(.055,sun[1]),sun[2]]):unit([.43,.68,-.58]);
    return {sun,light,fog,zenith,ambient,beam,daylit,twilight};
  }
  const length = v => Math.hypot(...v) || 1;
  const unit = v => v.map(x => x / length(v));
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
  let foliageAtlas, boughImage, crownImage;
  function makeAtlas() {
    if (foliageAtlas) return foliageAtlas;
    const canvas = document.createElement('canvas');
    canvas.width = TILE*4; canvas.height = TILE*4;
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
    foliageAtlas=canvas;
    return canvas;
  }

  const vertexShader = `
    attribute vec3 pos, normal, color, tex;
    uniform vec3 eye, rightAxis, upAxis, forwardAxis, lightCenter;
    uniform vec2 lens;
    uniform float lightRadius, shadowPass, mountainScale;
    varying vec3 world, norm, tint, uvMat;
    varying vec4 shadowCoord;
    uniform vec3 lightDir,lightRight,lightUp;
    void main(){
      world=tex.z< -2.5 && tex.z> -3.5?pos*mountainScale:pos;norm=normal;tint=color;uvMat=tex;
      vec3 lp=world-lightCenter;
      shadowCoord=vec4(dot(lp,lightRight)/lightRadius,dot(lp,lightUp)/lightRadius,-dot(lp,lightDir)/(lightRadius*2.),1.);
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
    uniform vec3 eye;
    uniform sampler2D atlas,sm,soilTex,ridgeTex;
    uniform float hasRidge;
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
    float depthAt(vec2 p){vec4 d=texture2D(sm,p);return dot(d.rgb,vec3(1.,1./255.,1./65025.));}
    void main(){
      float mat=uvMat.z;

      vec3 base=tint; float alpha=1.;
      if(mat>.5){
        vec4 leaf=texture2D(atlas,uvMat.xy);
        if(leaf.a < .20) discard;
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
        float grain=noise(world.xz*32.+world.y*.9);
        float strata=noise(world.xz*6.8+vec2(world.y*13.,world.y*16.));
        base*=.69+.25*grain+.23*strata;
        base=mix(base,vec3(.50,.52,.45),smoothstep(.65,.82,strata)*.31);
      }else if(mat< -2.5){
        vec3 rock=texture2D(ridgeTex,uvMat.xy).rgb;
        base=mix(vec3(.32,.36,.33),rock*1.08+.035,hasRidge);
        base=mix(base,vec3(.29,.34,.25),smoothstep(.72,1.,uvMat.y)*.65);
        sunlight=.30+.37*max(0.,dot(n,lightDir));
      }else if(mat< -1.5){
        vec2 p=world.xz;
        float broad=noise(p*.15+.76)*.56+noise(p*.56)*.30+noise(p*1.7)*.14;
        vec3 meadow=mix(vec3(.27,.33,.23),vec3(.56,.54,.35),broad);
        base=meadow;
        if(hasSoil>.5) {
          vec3 fine=texture2D(soilTex,p*.46).rgb;
          vec3 wide=texture2D(soilTex,mat2(.68,.73,-.73,.68)*p*.24).rgb;
          vec3 soil=mix(wide,fine,.37+.34*noise(p*.34));
          float grey=dot(soil,vec3(.26,.58,.16));
          base=soil*vec3(.83,.82,.78)+meadow*(.24+.32*grey);
        }
        float patch=noise(p*.055+vec2(4.,8.));
        base=mix(vec3(dot(base,vec3(.28,.55,.17))),base,.57);
        base*=mix(vec3(.85,.96,.85),vec3(.99,1.04,.87),patch);
        base=mix(base,vec3(.28,.39,.245),smoothstep(.26,.65,patch)*.27);
        vec3 bump=vec3(noise(p*2.7)-.5,0.,noise(p*2.7+.83)-.5)*(.12*(1.-smoothstep(10.,46.,dist)));
        sunlight=max(0.,dot(normalize(n+bump),lightDir));
      } else if(mat< -.5){
        float streak=noise(vec2(world.x*71.+world.z*43.,world.y*5.));
        float scar=noise(vec2(world.y*46.,world.x*14.+world.z*13.));
        base*=.74+.30*streak;
        if(tint.r>.78) base*=mix(.32,1.,smoothstep(.11,.32,scar));
      }
      float sh=1.;
      vec3 st=shadowCoord.xyz*.5+.5;
      if(hasShadow>.5 && max(abs(shadowCoord.x),abs(shadowCoord.y))<.994){
        float d=st.z-.00155;
        vec2 e=vec2(.00091,.00043);
        sh=.25*(step(d,depthAt(st.xy+e))+step(d,depthAt(st.xy-e))+step(d,depthAt(st.xy+vec2(-e.y,e.x)))+step(d,depthAt(st.xy+vec2(e.y,-e.x))));
      }
      sh=mix(sh,1.,smoothstep(.85,.99,max(abs(shadowCoord.x),abs(shadowCoord.y))));
      vec3 lit=base*(ambientColor+beam*sunlight*(.13+.87*sh));
      float air=1.-exp(-dist*(mat< -2.5?.00056:.0020));
      lit=mix(lit,fogColor,air*air*(2.-air));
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
        vec2 angles=vec2(fract(atan(d.z,d.x)/6.2831853+.64),1.-asin(y)/1.57079633);
        vec2 vap=texture2D(cloudDetail,angles).rg;
        cloud=mix(cloud,vap.r*smoothstep(-.02,.08,y),hasCloudDetail);
        vec3 cloudLit=mix(vec3(.12,.17,.27),vec3(.96,.97,.97),daylit);
        cloudLit=mix(cloudLit,vec3(1.,.74,.51),twilight*.6);
        col=mix(col,cloudLit*mix(.82+.24*wisps,.60+.50*vap.g,hasCloudDetail),cloud*.92);
        col+=vec3(1.,.81,.49)*smoothstep(.99960,.99992,halo)*(1.-.86*cloud);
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
      const u=(tile%4)/4, v=Math.floor(tile/4)/4, inset=.002;
      const uv=[[u+inset,v+.25-inset],[u+.25-inset,v+.25-inset],[u+.25-inset,v+inset],[u+inset,v+inset]];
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
  function tree(g,x,z,h,name,seed,full,withered) {
    const rnd=random(seed), y=height(x,z)-.024;
    const spin=rnd()*TAU, [family,width,crownBase,hue]=varieties[name];
    const birch=family==='birch', pine=family==='pine', conifer=pine||family==='spruce';
    const wood=withered?[.46,.39,.29]:name==='birch'?[.86,.86,.76]:name==='aspen'?[.69,.74,.64]:
      pine?[.50,.34,.23]:[.35,.29,.21];
    const tint=times(hue,.91+rnd()*.15);
    if(conifer || withered){
      const leanX=(rnd()-.5)*h*.043,leanZ=(rnd()-.5)*h*.043;
      const trunk=t=>[x+leanX*t*t,y+h*t,z+leanZ*t*t];
      for(let j=0;j<4;j++)g.limb(trunk(j/4),trunk((j+1)/4),h*(.024*(1-j/4)+.001),h*(.024*(1-(j+1)/4)+.001),wood);
      const layers=withered?6:full?(pine?10:13):(pine?6:8), baseT=withered?.17:crownBase;
      if(!withered){
        const tip=trunk(.935);
        for(let j=0;j<3;j++){
          const a=spin+j*TAU/3;
          g.card(tip,[Math.cos(a)*h*.011,h*.068,Math.sin(a)*h*.011],[Math.sin(a)*h*.036,0,-Math.cos(a)*h*.036],pine?1:0,tint);
        }
      }
      for(let j=0;j<layers;j++){
        const f=j/layers, tier=baseT+f*(.99-baseT);
        const count=withered?3:full?(pine?7:8):5;
        for(let k=0;k<count;k++){
          if(!withered && rnd()<(j<3?.13:.045))continue;
          const a=spin+k/count*TAU+j*2.4+(rnd()-.5)*.58;
          const origin=trunk(tier+(rnd()-.5)*.034);
          const l=h*(.045+width*Math.pow(1-f,name==='fir'?.99:pine?.64:.78))*(.80+rnd()*.33);
          const radial=[Math.cos(a),0,Math.sin(a)],side=[-radial[2],0,radial[0]];
          const lift=(name==='fir'?.08:name==='larch'?-.22:pine?.19:-.20)+(rnd()-.5)*.33+.23*f;
          const d=add(times(radial,l),[0,l*lift,0]);
          if(withered || (full && (pine || j%3===0))) {
            const joint=add(origin,add(times(radial,l*.55),[0,l*(lift-.15)*.54,0]));
            g.limb(origin,joint,h*(withered?.009:.0065)*(1-.6*f),h*.0034,wood,4);
            if(withered){g.limb(joint,add(origin,d),h*.0034,h*.0008,wood,4);continue;}
          }
          g.card(origin,d,add(times(side,l*(pine?.76:.85)),[0,l*(rnd()-.5)*.28,0]),pine?1:0,tint);
          if(full)for(const s of [-1,1]){
            const start=add(origin,times(d,.30));
            const skirt=add(times(d,.68),add(times(side,s*l*.22),[0,-l*(pine?.08:.25),0]));
            g.card(start,skirt,add(times(side,l*.44),[0,s*l*.25,0]),pine?1:0,tint);
          }
        }
      }
    } else {
      const crownTile=birch?2:3;
      function leavesAt(p,reach,level){
        const leaves=full?10:7;
        for(let j=0;j<leaves;j++){
          const a=j*TAU/leaves+spin+rnd()*.85;
          const leafBase=add(p,[Math.cos(a)*h*.014,0,Math.sin(a)*h*.014]);
          const droop=name==='willow'?-.78:name==='birch'?-.27:.03;
          const l=reach*(.67+rnd()*.48),d=unit([Math.cos(a),droop+1.35*(rnd()-.22)+level*.23,Math.sin(a)]);
          const roll=(rnd()-.5)*.84,across=[-Math.sin(a)*l*.97,roll*l,Math.cos(a)*l*.97];
          const shade=.69+.24*rnd()+.15*level;
          g.card(leafBase,times(d,l),across,crownTile,times(tint,shade));
        }
      }
      function branch(start,d,rad,depth){
        const end=add(start,d);
        g.limb(start,end,rad,rad*(depth?.61:.24),wood,depth>1?6:4);
        if(depth){
          const n=depth===3?4:depth===2?3:2;
          for(let k=0;k<n;k++){
            const a=spin+k*TAU/n+rnd()*1.7;
            const len=length(d)*(.66+rnd()*.19);
            const outward=.61+(width-.27)*2.8;
            const next=unit(add(times(unit(d),.55),[Math.cos(a)*outward,.42+rnd()*.51,Math.sin(a)*outward]));
            branch(end,times(next,len),rad*.57,depth-1);
          }
        }
        if(depth<2)leavesAt(end,h*(.18+width*.29),(end[1]-y)/h);
      }
      const root=[x,y,z], fork=add(root,[(rnd()-.5)*h*.048,h*crownBase,(rnd()-.5)*h*.05]);
      g.limb(root,fork,h*(birch?.021:.033),h*(birch?.014:.022),wood,7);
      g.limb(fork,add(fork,[0,h*.22,0]),h*(birch?.014:.022),h*.007,wood,6);
      const n=full?6:5;
      for(let j=0;j<n;j++){
        const a=spin+j*TAU/n+rnd()*.54, level=j/n;
        const outward=width*h*(.41+.36*(1-level)),lift=h*(.21+.17*level);
        branch(add(fork,[0,h*level*.17,0]),[Math.cos(a)*outward,lift,Math.sin(a)*outward],h*.015,full?2:1);
      }
      if(name==='birch'||name==='rowan'){
        const offset=[x+.03*h,y,z-.012*h];
        branch(offset,[.095*h,.32*h,.04*h],h*.014,full?2:1);
      }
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
  function plantHeight(p){
    const size=clamp(Number(p.size)||1,.26,2.6);
    return (p.withered?2.4:3.45)*size*(p.active?.13+.87*clamp(Number(p.progress)||0,0,1):1);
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
    const ranges=geometry(), bands=14;
    for(let i=0;i<crest.length;i++)for(let j=0;j<bands;j++){
      const a=ridgePoint(i,j/bands),b=ridgePoint(i+1,j/bands),c=ridgePoint(i+1,(j+1)/bands),d=ridgePoint(i,(j+1)/bands);
      const n=unit(cross(difference(d,a),difference(b,a)));if(n[1]<0)n.forEach((v,k)=>n[k]=-v);
      for(const [p,ix] of [[a,i],[d,i],[c,i+1],[a,i],[c,i+1],[b,i+1]]){
        ranges.vertex(p,n,[1,1,1],ix/crest.length,ridgeV(p),-3);
      }
    }
    // Ground cover, granite and meadow flowers can precede the first session; every tree comes from the ledger.
    for(let k=0;k<1960;k++){
      const a=rnd()*TAU,r=Math.sqrt(rnd())*24, x=r*Math.cos(a),z=r*Math.sin(a), y=height(x,z)-.03;
      const meadow=Math.sin(x*.82+Math.cos(z*.61))*.5+Math.sin(z*1.47)*.5;
      if(meadow<-.23 && k%4)continue;
      const size=(.13+rnd()*.34)*(r>11?1.3:1);
      // Individual grass blades bend above the moss and root at different
      // points. Their shaded bases disappear naturally into the ground.
      for(let j=0;j<11;j++){
        const a=rnd()*TAU,w=size*(.015+rnd()*.017),h=size*(.38+rnd()*.74);
        const reach=size*(.18+rnd()*.75),lean=[Math.cos(a)*reach,0,Math.sin(a)*reach];
        const b=[x+(rnd()-.5)*size*.8,y+.018,z+(rnd()-.5)*size*.8];
        b[1]=height(b[0],b[2])-.025;
        const side=[-Math.sin(a)*w,0,Math.cos(a)*w], norm=[-.36*Math.cos(a),.79,-.36*Math.sin(a)];
        const mid=add(b,add(times(lean,.37),[0,h*.68,0])), tip=add(b,add(lean,[0,h,0]));
        const low=[.20,.27,.11],k=.77+rnd()*.38;
        const green=times([.32,.42,.18],k),light=times([.55,.59,.30],k);
        const from=difference(b,side),to=add(b,side),ml=difference(mid,times(side,.66)),mr=add(mid,times(side,.66));
        for(const [p,c] of [[from,low],[to,low],[mr,green],[from,low],[mr,green],[ml,green],[ml,green],[mr,green],[tip,light]])
          g.vertex(p,norm,c,0,0,0);
      }
    }
    // Fine, bent meadow grass fills the gaps between close three-dimensional blades.
    for(let i=0;i<5600;i++){
      const angle=rnd()*TAU, r=Math.sqrt(rnd())*35;
      const x=Math.cos(angle)*r,z=Math.sin(angle)*r;
      const patch=landNoise(.20*x,.20*z);
      if(patch<.38 && rnd()>.23)continue;
      const h=.18+.24*patch+.15*rnd(), base=[x,height(x,z)-.04,z],spin=rnd()*TAU;
      const moss=[.72,.79,.60];
      for(let j=0;j<3;j++){
        const a=spin+j*Math.PI/3,l=h*(1.55+.58*rnd());
        g.card(base,[Math.cos(a+.9)*h*.33,h,Math.sin(a+.9)*h*.33],[Math.cos(a)*l,0,Math.sin(a)*l],4,moss,[.2,.95,.16]);
      }
    }
    for(let i=0;i<125;i++){
      const cx=(rnd()-.5)*42,cz=(rnd()-.5)*42, hue=i%7;
      const blossom=hue<4?[.94,.90,.70]:hue<6?[.91,.73,.32]:[.68,.64,.85];
      for(let j=0;j<3+rnd()*5;j++){
        const x=cx+(rnd()-.5)*1.3,z=cz+(rnd()-.5)*1.3,y=height(x,z), h=.16+rnd()*.22;
        const top=[x+.035,y+h,z-.02];
        g.card([x,y,z],difference(top,[x,y,z]),[.010,0,.002],4,[.70,.81,.39],[0,1,0]);
        for(let k=0;k<5;k++){
          const a=k*TAU/5,dx=Math.cos(a)*.045,dz=Math.sin(a)*.045;
          g.tri(top,[top[0]+dx-dz*.42,top[1]+.016,top[2]+dz+dx*.42],
            [top[0]+dx+dz*.42,top[1]+.014,top[2]+dz-dx*.42],[0,1,0],blossom,0);
        }
      }
    }
    for(let i=0;i<84;i++){
      const a=rnd()*TAU,r=.75+Math.sqrt(rnd())*21,x=Math.cos(a)*r,z=Math.sin(a)*r;
      const s=.09+Math.pow(rnd(),4)*.68,y=height(x,z)-.035, grey=.31+rnd()*.14;
      const rings=[],sides=9;
      for(let layer=0;layer<4;layer++){
        const lat=-.22+layer*.55, ring=[],squash=.51;
        for(let j=0;j<sides;j++){
          const a=j*TAU/sides+.08*layer, drift=.84+rnd()*.25;
          const dx=Math.cos(a)*Math.cos(lat)*drift,dz=Math.sin(a)*Math.cos(lat)*drift;
          const p=[x+dx*s,y+(Math.sin(lat)*squash+dx*.13)*s,z+dz*s*.73];
          const n=unit([dx,Math.sin(lat)/squash,dz/.73]);
          const moss=Math.max(0,Math.sin(lat))*(.30+.20*rnd());
          const c=[grey*(.96-moss*.13),grey*(1.+moss*.12),grey*(.89-moss*.16)];
          ring.push([p,n,c]);
        }rings.push(ring);
      }
      for(let layer=0;layer<3;layer++)for(let j=0;j<sides;j++){
        const k=(j+1)%sides,a=rings[layer],b=rings[layer+1];
        for(const v of [a[j],b[j],a[k],a[k],b[j],b[k]]) g.vertex(...v,0,0,-4);
      }
      const top=[x,y+s*.52,z],c=[grey*.93,grey,grey*.78];
      for(let j=0;j<sides;j++){
        g.vertex(...rings[3][j],0,0,-4);g.vertex(top,[0,1,0],c,0,0,-4);g.vertex(...rings[3][(j+1)%sides],0,0,-4);
      }
    }
    return {ridges:new Float32Array(ranges.data),terrain:new Float32Array(terrain.data),indices:new Uint16Array(indices),cover:new Float32Array(g.data)};
  }
  let landscapeData;
  function plantsGeometry(plants,start=0){
    const g=geometry();
    plants.forEach((p,offset)=>{
      const index=start+offset,[x,z]=location(index,p.id),r=Math.hypot(x,z);
      if(r>22 && !p.active){distantTree(g,p,x,z);return;}
      tree(g,x,z,plantHeight(p),species(p.species),hash(p.id),r<9||p.active,Boolean(p.withered));
    });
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
      const sLoc=loc(sky,vars+lightVars+' vapor cloudDetail hasCloudDetail'), wLoc=loc(world,vars+lightVars+' lightRight lightUp lightCenter lightRadius mountainScale shadowPass atlas sm hasShadow soilTex hasSoil ridgeTex hasRidge');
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
      let nPlants=0,nSapling=0,mountainScale=1,storedPlots='',shadowDirty=true,focusPoint=[0,1.3,0],lightKey='',lightState;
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
        gl.generateMipmap(gl.TEXTURE_2D);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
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
        gl.texImage2D(gl.TEXTURE_2D,0,gl.RGB,gl.RGB,gl.UNSIGNED_BYTE,img);hasRidge=true;refresh();
      });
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
      Promise.all([asset('grove-boughs.webp'),asset('grove-crowns.webp')]).then(([bough,crown])=>{
        if(disposed||gl.isContextLost())return;
        if(bough!==boughImage||crown!==crownImage){boughImage=bough;crownImage=crown;foliageAtlas=null;}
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
        const {sun,light,fog,zenith,ambient,beam,daylit,twilight}=lightState;
        gl.uniform3fv(v.sun,sun);gl.uniform3fv(v.lightDir,light);gl.uniform3fv(v.fogColor,fog);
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
        const dir=lightState.light, lightRight=unit(cross(Math.abs(dir[1])>.98?[0,0,1]:[0,1,0],dir));
        gl.uniform3fv(wLoc.lightRight,lightRight);gl.uniform3fv(wLoc.lightUp,cross(dir,lightRight));
        gl.activeTexture(gl.TEXTURE4);gl.bindTexture(gl.TEXTURE_2D,ridgeTexture);
        gl.uniform1i(wLoc.ridgeTex,4);gl.uniform1f(wLoc.hasRidge,hasRidge?1:0);
        gl.activeTexture(gl.TEXTURE3);gl.bindTexture(gl.TEXTURE_2D,soil);
        gl.uniform1i(wLoc.soilTex,3);gl.uniform1f(wLoc.hasSoil,hasSoil?1:0);
        gl.uniform1f(wLoc.shadowPass,shadow?1:0);
        gl.uniform1f(wLoc.hasShadow,shadows&&!shadow?1:0);
        gl.uniform3fv(wLoc.lightCenter,focusPoint);
        gl.uniform1f(wLoc.lightRadius,13);gl.uniform1f(wLoc.mountainScale,mountainScale);
        gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,tex);gl.uniform1i(wLoc.atlas,0);
        gl.activeTexture(gl.TEXTURE1);gl.bindTexture(gl.TEXTURE_2D,shadow?tex:depth);gl.uniform1i(wLoc.sm,1);
        if(!shadow)drawMesh(ridgeBuffer,landscapeData.ridges.length/12);
        drawMesh(landBuffer,landscapeData.indices.length,landIndex);
        drawMesh(coverBuffer,landscapeData.cover.length/12);drawMesh(plantBuffer,nPlants);drawMesh(saplingBuffer,nSapling);
        attrs.forEach(a=>gl.disableVertexAttribArray(a));
      }
      return {
        update(model){
          const plots=JSON.stringify(model.plants.map(p=>[p.id,p.species,p.size,!!p.withered]));
          if(plots!==storedPlots){
            storedPlots=plots;
            mountainScale=Math.max(1,(2.86*Math.sqrt(model.plants.length)+100)/180);
            const plants=plantsGeometry(model.plants);
            gl.bindBuffer(gl.ARRAY_BUFFER,plantBuffer);gl.bufferData(gl.ARRAY_BUFFER,plants,gl.STATIC_DRAW);
            nPlants=plants.length/12;
          }
          const growing=model.growing?[Object.assign({},model.growing,{active:true})]:[];
          const sapling=plantsGeometry(growing,model.plants.length);
          gl.bindBuffer(gl.ARRAY_BUFFER,saplingBuffer);gl.bufferData(gl.ARRAY_BUFFER,sapling,gl.DYNAMIC_DRAW);
          nSapling=sapling.length/12;shadowDirty=true;
          focusPoint=model.focusPoint;
        },
        draw(c){
          if(!canvas.width||!canvas.height||gl.isContextLost())return;
          const now=new Date(), point=c.location, stamp=Math.floor(now.getTime()/60000)+':'+point.latitude+':'+point.longitude;
          if(stamp!==lightKey){lightKey=stamp;lightState=sunlight(now,point);shadowDirty=true;}
          gl.enable(gl.DEPTH_TEST);gl.depthMask(true);gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE);
          if(shadows&&shadowDirty){
            gl.bindFramebuffer(gl.FRAMEBUFFER,fb);gl.viewport(0,0,1024,1024);gl.clearColor(1,1,1,1);
            gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);gl.useProgram(world);drawWorld(true);shadowDirty=false;
            gl.bindFramebuffer(gl.FRAMEBUFFER,null);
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

  // A perspective software renderer for devices that decline a WebGL context. It uses
  // the same world positions, camera and sun; there is no screen-space landscape photograph.
  function rasterRenderer(canvas,refresh){
    const ctx=canvas.getContext('2d');
    let model,disposed=false,sprays=makeAtlas(),ridgePhoto;
    asset('grove-ridges.webp').then(img=>{if(!disposed&&img){ridgePhoto=img;refresh();}});
    asset('grove-boughs.webp').then(b=>{
      if(disposed||!b)return;
      if(b!==boughImage){boughImage=b;foliageAtlas=null;}
      sprays=makeAtlas();refresh();
    });
    const terrain=[], grasses=[], rnd=random(23032), grid=[0];
    for(let d=0;d<560;){d+=d<17?2:d<60?5:d<310?12:30;grid.push(d);}
    const steps=grid.slice(1).reverse().map(v=>-v).concat(grid);
    const points=steps.map(z=>steps.map(x=>[x,height(x,z),z]));
    const ridges=[];
    for(let i=0;i<crest.length;i+=4)for(let band=0;band<3;band++){
      const u1=i/crest.length,u2=(i+4)/crest.length;
      const a=ridgePoint(i,band/3),b=ridgePoint(i+4,band/3),c=ridgePoint(i+4,(band+1)/3),d=ridgePoint(i,(band+1)/3);
      const lower=p=>Math.min(.999-band*.003,ridgeV(p)),upper=p=>Math.min(.996-band*.003,ridgeV(p));
      ridges.push([[a,b,c],[[u1,lower(a)],[u2,lower(b)],[u2,upper(c)]]],[[a,c,d],[[u1,lower(a)],[u2,upper(c)],[u1,upper(d)]]]);
    }
    for(let iz=0;iz+1<steps.length;iz++)for(let ix=0;ix+1<steps.length;ix++){
      const a=points[iz][ix],b=points[iz][ix+1],c=points[iz+1][ix+1],d=points[iz+1][ix];
      for(const tri of [[a,c,b],[a,d,c]]){
        const center=times(add(add(tri[0],tri[1]),tri[2]),1/3);
        const rock=smooth(58,190,Math.hypot(center[0],center[2]));
        const speck=landNoise(center[0]*.1,center[2]*.1);
        const base=[.32+.14*speck,.40+.12*speck,.20+.10*speck+rock*.22];
        terrain.push({tri,center,normal:unit(cross(difference(tri[1],tri[0]),difference(tri[2],tri[0]))),base});
      }
    }
    for(let i=0;i<1150;i++){
      const a=rnd()*TAU,r=Math.sqrt(rnd())*25,x=Math.cos(a)*r,z=Math.sin(a)*r;
      grasses.push({p:[x,height(x,z),z],h:.15+rnd()*.23,spin:rnd()*TAU,tile:i%12===0?5:4});
    }
    const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
    const rgb=c=>'rgb('+c.map(v=>Math.round(clamp(v,0,1)*255)).join(',')+')';
    return {
      update(m){model=m;},
      draw(c){
        const w=canvas.width,h=canvas.height;if(!w||!h||!ctx)return;
        const sun=sunlight(new Date(),c.location), ca=Math.cos(c.angle),sa=Math.sin(c.angle);
        const fwd=[-sa*Math.cos(c.tilt),-Math.sin(c.tilt),-ca*Math.cos(c.tilt)],right=[ca,0,-sa],up=cross(right,fwd);
        const eye=difference(model.focusPoint,times(fwd,c.distance)), lens=h*.865;
        const project=p=>{const d=difference(p,eye),z=dot(d,fwd);return [w*.5+dot(d,right)*lens/z,h*.5-dot(d,up)*lens/z,z];};
        const sky=ctx.createLinearGradient(0,0,0,Math.max(h*.4,h*(.65-c.tilt*.46)));
        sky.addColorStop(0,rgb(sun.zenith));sky.addColorStop(1,rgb(sun.fog));
        ctx.fillStyle=sky;ctx.fillRect(0,0,w,h);
        const disk=project(add(eye,times(sun.sun,500)));
        if(disk[2]>0 && sun.sun[1]>-.025){
          const glow=ctx.createRadialGradient(disk[0],disk[1],0,disk[0],disk[1],h*.17);
          glow.addColorStop(0,'rgba(255,235,174,.85)');glow.addColorStop(.12,'rgba(255,216,151,.37)');glow.addColorStop(1,'rgba(255,207,130,0)');
          ctx.fillStyle=glow;ctx.fillRect(0,0,w,h);
        }
        const faces=[];
        for(const t of terrain){
          const depth=dot(difference(t.center,eye),fwd);if(depth<-.4)continue;
          let clipped=[];
          for(let j=0;j<3;j++){
            const a=t.tri[j],b=t.tri[(j+1)%3], da=dot(difference(a,eye),fwd),db=dot(difference(b,eye),fwd);
            if(da>=.24)clipped.push(a);
            if((da<.24)!==(db<.24))clipped.push(add(a,times(difference(b,a),(.24-da)/(db-da))));
          }
          if(clipped.length<3)continue;
          const p=clipped.map(project);
          if(p.every(t=>t[0]<-2)||p.every(t=>t[0]>w+2)||p.every(t=>t[1]<-2)||p.every(t=>t[1]>h+2))continue;
          faces.push([depth,t,p]);
        }
        const rim=Math.max(1,(2.86*Math.sqrt(model.plants.length)+100)/180);
        for(const [tri,uv] of ridges){
          const p=tri.map(t=>project(times(t,rim)));
          if(p.some(t=>t[2]<.24)||p.every(t=>t[0]<0)||p.every(t=>t[0]>w)||p.every(t=>t[1]>h)||p.every(t=>t[1]<0))continue;
          faces.push([(p[0][2]+p[1][2]+p[2][2])/3,{ridge:true,uv},p]);
        }
        faces.sort((a,b)=>b[0]-a[0]);
        ctx.lineWidth=.85;
        for(const [z,t,p] of faces){
          if(t.ridge){
            const x=(p[0][0]+p[1][0]+p[2][0])/3,y=(p[0][1]+p[1][1]+p[2][1])/3;
            const cover=p.map(([px,py])=>{const f=1.2/(Math.hypot(px-x,py-y)||1);return [px+(px-x)*f,py+(py-y)*f];});
            ctx.save();ctx.beginPath();ctx.moveTo(...cover[0]);ctx.lineTo(...cover[1]);ctx.lineTo(...cover[2]);ctx.closePath();ctx.clip();
            ctx.fillStyle=rgb(sun.fog);ctx.fillRect(0,0,w,h);
            if(ridgePhoto){
              const [[a,b],[c,d],[e,f]]=t.uv.map(([u,v])=>[u*ridgePhoto.width,v*ridgePhoto.height]);
              const det=(c-a)*(f-b)-(e-a)*(d-b);
              if(Math.abs(det)<.00001){ctx.restore();continue;}
              const x1=p[1][0]-p[0][0],x2=p[2][0]-p[0][0],y1=p[1][1]-p[0][1],y2=p[2][1]-p[0][1];
              const xx=(x1*(f-b)-x2*(d-b))/det,xy=(-x1*(e-a)+x2*(c-a))/det;
              const yx=(y1*(f-b)-y2*(d-b))/det,yy=(-y1*(e-a)+y2*(c-a))/det;
              ctx.setTransform(xx,yx,xy,yy,p[0][0]-xx*a-xy*b,p[0][1]-yx*a-yy*b);
              ctx.globalAlpha=.35+.52*sun.daylit;ctx.drawImage(ridgePhoto,0,0);
            }
            ctx.restore();continue;
          }
          const direct=Math.max(0,dot(t.normal,sun.light)),mist=(1-Math.exp(-z*.004))**1.5;
          const color=t.base.map((v,i)=>v*(sun.ambient[i]+sun.beam[i]*direct)*(1-mist)+sun.fog[i]*mist);
          ctx.fillStyle=ctx.strokeStyle=rgb(color);ctx.beginPath();ctx.moveTo(p[0][0],p[0][1]);
          for(const corner of p.slice(1))ctx.lineTo(corner[0],corner[1]);
          ctx.closePath();ctx.fill();ctx.stroke();
        }
        const objects=[];
        function spray(p,d,side,tile){
          const a=project(p),b=project(add(p,d)),r=project(add(p,side));
          if(Math.min(a[2],b[2],r[2])<.24 || a[0]<-w*.2 || a[0]>w*1.2 || a[1]<-h*.2 || a[1]>h*1.4)return;
          objects.push([a[2],a,b,r,tile]);
        }
        for(const {p,h,spin,tile} of grasses)
          spray(p,[.06,h,.04],[h*Math.cos(spin)*.87,0,h*Math.sin(spin)*.87],tile);
        currentPlants(model).forEach((p,i)=>{
          const [x,z]=location(i,p.id),y=height(x,z),H=plantHeight(p),[family,width,base]=varieties[species(p.species)];
          const randomTree=random(hash(p.id)),conifer=family==='pine'||family==='spruce';
          const a=project([x,y,z]),tip=project([x,y+H,z]);if(Math.max(a[2],tip[2])<.24)return;
          const thickness=clamp(H*.034*lens/Math.max(.24,a[2]),.7,30);
          objects.push([a[2]+.01,a,tip,thickness,-1]);
          if(p.withered)return;
          const tile=['spruce','pine','birch','oak'].indexOf(family);
          const tiers=conifer?8:6;
          for(let j=0;j<tiers;j++)for(let k=0;k<6;k++){
            const f=j/tiers,angle=k*TAU/6+j*2.39+randomTree()*.63;
            const crown=conifer?(1-f)**.68:Math.sin((.12+.80*f)*Math.PI)**.62;
            const l=H*width*(.24+.88*crown)*(.89+randomTree()*.22);
            const d=[Math.cos(angle)*l,(conifer?.04:.36)*l,Math.sin(angle)*l];
            const side=[-Math.sin(angle)*l*.97,(randomTree()-.5)*l*.75,Math.cos(angle)*l*.97];
            spray([x,y+H*(base+(1-base)*f),z],d,side,tile);
          }
        });
        objects.sort((a,b)=>b[0]-a[0]);
        for(const [,a,b,r,tile] of objects){
          if(tile===-1){
            ctx.setTransform(1,0,0,1,0,0);ctx.lineWidth=r;ctx.strokeStyle=rgb([.42,.34,.25].map((v,i)=>v*(sun.ambient[i]+sun.beam[i]*.42)));
            ctx.beginPath();ctx.moveTo(a[0],a[1]);ctx.lineTo(b[0],b[1]);ctx.stroke();continue;
          }
          const dx=r[0]-a[0],dy=r[1]-a[1];
          ctx.setTransform(dx/TILE,dy/TILE,(a[0]-b[0])/TILE,(a[1]-b[1])/TILE,b[0]-dx*.5,b[1]-dy*.5);
          ctx.drawImage(sprays,tile%4*TILE,Math.floor(tile/4)*TILE,TILE,TILE,0,0,TILE,TILE);
        }
        ctx.setTransform(1,0,0,1,0,0);
        if(sun.daylit<.9){ctx.fillStyle='rgba(15,29,53,'+(.34*(1-sun.daylit))+')';ctx.fillRect(0,0,w,h);}
      },
      destroy(){disposed=true;}
    };
  }
  function normalized(model) {
    const input=Array.isArray(model.plants)?model.plants:Array.isArray(model.trees)?model.trees:[];
    const toPlant=p=>Object.assign({},p,{size:p.size||p.scale||1});
    const plants=input.filter(Boolean).map(toPlant);
    const a=model.growing||model.active, growing=a?toPlant(a):null;
    const loc=model.location, valid=loc&&Number.isFinite(loc.latitude)&&Number.isFinite(loc.longitude)&&Math.abs(loc.latitude)<=90&&Math.abs(loc.longitude)<=180;
    const location=valid?loc:{latitude:55.7558,longitude:37.6173};
    // Keep the pivot in world space when a timer ticks, sync adds a tree, or the sun moves.
    return {plants,growing,anchor:[0,0],focusPoint:[0,1.35,0],location};
  }
  let rememberedCamera;
  function mount(container,initial={}){
    let model=normalized(initial), scene, canvas, frame=0, dead=false, lost=false;
    let signature='', observer;
    let moved=false;
    const c={angle:-2.67,tilt:.10,distance:11.2,location:model.location};
    function framePlot(m){
      if(moved)return;
      c.distance=clamp(9.4+Math.sqrt(m.plants.length)*2.65,9.4,1400);
      c.tilt=m.plants.length>1?.17+.19*smooth(22,400,m.plants.length):.085;
    }
    framePlot(model);
    if(rememberedCamera){Object.assign(c,rememberedCamera);moved=true;}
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
      const dpr=Math.min(2.75,window.devicePixelRatio||1,Math.sqrt(5400000/(r.width*r.height))),w=Math.max(1,Math.round(r.width*dpr)),h=Math.max(1,Math.round(r.height*dpr));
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
          if(Math.min(was,now)>4)c.distance=clamp(c.distance*was/now,3.6,Math.max(45,Math.sqrt(model.plants.length)*5.2));
        } else {
          c.angle-=(next[0]-p[0])*.008;
          c.tilt=clamp(c.tilt+(next[1]-p[1])*.005,.045,Math.PI/2-.012);
        }
        pointers.set(e.pointerId,next);schedule();
      };
      listen(canvas,'pointerdown',start);listen(canvas,'pointermove',move);
      for(const ev of ['pointerup','pointercancel','lostpointercapture'])listen(canvas,ev,e=>pointers.delete(e.pointerId));
      listen(canvas,'wheel',e=>{e.preventDefault();moved=true;c.distance=clamp(c.distance*Math.exp(clamp(e.deltaY,-180,180)*.0017),3.6,Math.max(45,Math.sqrt(model.plants.length)*5.2));schedule();},{passive:false});
      listen(canvas,'keydown',e=>{
        if(e.key==='ArrowLeft')c.angle-=.16;
        else if(e.key==='ArrowRight')c.angle+=.16;
        else if(e.key==='ArrowUp')c.tilt=clamp(c.tilt+.07,.045,Math.PI/2-.012);
        else if(e.key==='ArrowDown')c.tilt=clamp(c.tilt-.07,.045,Math.PI/2-.012);
        else if(e.key==='+'||e.key==='=')c.distance=clamp(c.distance*.85,3.6,Math.max(45,Math.sqrt(model.plants.length)*5.2));
        else if(e.key==='-')c.distance=clamp(c.distance/.85,3.6,Math.max(45,Math.sqrt(model.plants.length)*5.2));
        else return;
        e.preventDefault();moved=true;schedule();
      });
    }
    // Re-render on interactions and meaningful growth only. The timer remains
    // quiet when left running for hours and there is no automatic camera motion.
    function key(m){
      return JSON.stringify([m.plants.map(p=>[p.id,p.species,p.size,!!p.withered]),
        m.growing&&[m.growing.id,m.growing.species,m.growing.size,Math.floor((m.growing.progress||0)*100)]]);
    }
    signature=key(model);setScene();schedule();
    const clock=setInterval(()=>{if(!document.hidden)schedule();},60000);
    listen(document,'visibilitychange',()=>{if(!document.hidden)schedule();});
    if('ResizeObserver' in window){observer=new ResizeObserver(schedule);observer.observe(container);}
    else listen(window,'resize',schedule);
    return {
      update(next={}){
        if(dead)return;
        const m=normalized(next),s=key(m);
        if(m.location.latitude!==c.location.latitude||m.location.longitude!==c.location.longitude){c.location=m.location;schedule();}
        if(s===signature)return;
        signature=s;model=m;framePlot(m);
        if(!lost)scene.update(model);
        schedule();
      },
      destroy(){
        if(dead)return;
        dead=true;if(moved)rememberedCamera={angle:c.angle,tilt:c.tilt,distance:c.distance};
        clearInterval(clock);observer?.disconnect();cancelAnimationFrame(frame);unsubscribe.forEach(f=>f());
        pointers.clear();scene.destroy(true);canvas.remove();
      }
    };
  }
  window.FocusGrove={mount,sunlight};
})();
