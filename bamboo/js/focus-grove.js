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
    const daylit=smooth(-.11,.22,sun[1]), direct=smooth(0,.13,sun[1]);
    const twilight=(1-smooth(.02,.45,sun[1]))*smooth(-.23,-.025,sun[1]);
    const mix=(a,b,t)=>a.map((n,i)=>n+(b[i]-n)*t);
    const fog=mix(mix([.14,.20,.31],[.73,.80,.83],daylit),[.97,.70,.46],twilight*.72);
    const zenith=mix([.026,.050,.115],[.23,.48,.72],daylit);
    const ambient=mix([.21,.28,.40],[.60,.66,.68],daylit);
    const beam=times(mix([1.13,.70,.36],[1.04,.98,.79],smooth(.04,.5,sun[1])),direct);
    return {sun,light:sun,fog,zenith,ambient,beam,daylit,twilight,direct};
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
  const legacyRoot=new URL('../../phagi/forest/art/',scriptBase);
  const textureRevision=new URL(scriptBase).searchParams.get('v') || '1';
  const images=new Map();
  function asset(name,root=assetRoot){
    const url=new URL(name,root);
    if(root===assetRoot)url.searchParams.set('v',textureRevision);
    if(!images.has(url.href)) images.set(url.href,new Promise(resolve=>{
      const img=new Image();img.onload=()=>resolve(img);img.onerror=()=>resolve(null);
      img.src=url.href;
    }));
    return images.get(url.href);
  }
  const legacyTypes=['spruce','pine','birch','oak','rowan','flowers'];
  let legacyTexture;
  function legacyAtlas(){
    return legacyTexture ||= Promise.all(legacyTypes.map(type=>asset(type+'.webp',legacyRoot))).then(pictures=>{
      const atlas=document.createElement('canvas');atlas.width=atlas.height=TILE*4;
      const brush=atlas.getContext('2d');
      pictures.forEach((img,i)=>{
        if(!img)return;
        const scale=(TILE-4)/Math.max(img.height,img.width),w=img.width*scale,h=img.height*scale;
        brush.drawImage(img,(i%4+.5)*TILE-w*.5,(Math.floor(i/4)+1)*TILE-h-2,w,h);
      });
      return atlas;
    });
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
    uniform sampler2D atlas,legacyTex,sm,soilTex,ridgeTex;
    uniform vec4 pickColor;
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
    float visibilityAt(vec2 p,float receiver){
      vec4 sampleDepth=texture2D(sm,p);
      float caster=dot(sampleDepth.rgb,vec3(1.,1./255.,1./65025.));
      // The clear texel is an unobstructed ray, even for distant receivers beyond the light volume.
      return mix(1.,step(receiver,caster),sampleDepth.a);
    }
    void main(){
      float mat=uvMat.z;

      vec3 base=tint; float alpha=1.;
      if(mat>.5){
        vec4 leaf=mat>1.5 ? texture2D(legacyTex,uvMat.xy) : texture2D(atlas,uvMat.xy);
        if(leaf.a < (shadowPass>.5 ? .47 : .20)) discard;
        base*=leaf.rgb/max(.02,leaf.a);
        alpha=smoothstep(.17,.67,leaf.a);
      }
      if(pickColor.a>.5){
        if(alpha<.26)discard;
        gl_FragColor=pickColor;return;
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
      if(hasShadow>.5 && st.z>0. && all(lessThan(abs(shadowCoord.xy),vec2(.998)))){
        float grazing=1.-abs(dot(n,lightDir));
        float d=st.z-(.009+.035*grazing)/(2.*lightExtent.z);
        vec2 e=vec2(.61,.29)/1024.;
        vec2 r=vec2(-e.y,e.x);
        sh=.25*(visibilityAt(st.xy+e,d)+visibilityAt(st.xy-e,d)+visibilityAt(st.xy+r,d)+visibilityAt(st.xy-r,d));
      }
      vec3 lit=base*(ambientColor+beam*sunlight*sh);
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
  function legacyPlant(g,p,x,z){
    const type=legacyTypes.indexOf(p.legacyType);
    if(type<0)return false;
    const h=plantHeight(p),base=[x,height(x,z)-.02,z],spin=random(hash(p.id))()*TAU;
    for(let i=0;i<3;i++){
      const a=spin+i*Math.PI/3;
      g.card(base,[0,h,0],[Math.cos(a)*h,0,Math.sin(a)*h],type,[1.12,1.12,1.12],undefined,2);
    }
    return true;
  }
  function sprout(g,x,z,h,seed){
    const foot=[x,height(x,z),z],tip=add(foot,[0,h*.59,0]);
    g.limb(foot,tip,h*.061,h*.028,[.47,.53,.21]);
    const a=random(seed)()*TAU;
    for(const dir of [-1,1]){
      const root=add(tip,[0,dir*h*.035,0]),reach=[Math.cos(a)*dir*h*.42,h*.32,Math.sin(a)*dir*h*.42];
      const side=[-Math.sin(a)*h*.34,h*.09,Math.cos(a)*h*.34];
      for(const lift of [0,.16])g.card(root,reach,add(side,[0,h*lift,0]),2,[1.18,1.35,.86]);
    }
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
  function plantPosition(p,index){
    return Number.isFinite(p.x)&&Number.isFinite(p.z)?[p.x,p.z]:location(index,p.id);
  }
  function plantKey(p){return [p.id,p.species,p.size,!!p.withered,p.x,p.z,p.legacyType];}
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
    const grassVertexCount=g.data.length/12;
    for(let i=0;i<125;i++){
      const [cx,cz]=meadowCover(rnd,25), hue=i%7;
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
    return {ridges:new Float32Array(ranges.data),terrain:new Float32Array(terrain.data),indices:new Uint16Array(indices),cover:new Float32Array(g.data),grassVertexCount};
  }
  let landscapeData;
  function plantsGeometry(plants,start=0,ranges){
    const g=geometry();
    plants.forEach((p,offset)=>{
      const index=start+offset,[x,z]=plantPosition(p,index),r=Math.hypot(x,z);
      const first=g.data.length/12,h=plantHeight(p),id=species(p.species),seed=hash(p.id);
      if(!legacyPlant(g,p,x,z)){
        if(p.species==='sprout')sprout(g,x,z,h,seed);
        else if(r>22&&!p.active&&!(p.x!=null&&id==='fir'))distantTree(g,p,x,z);
        else tree(g,x,z,h,id,seed,r<9||p.active,Boolean(p.withered));
      }
      ranges?.push({id:p.id,start:first,count:g.data.length/12-first,x,z,h});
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
  function renderer(canvas,refresh,interactive){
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
      const sLoc=loc(sky,vars+lightVars+' vapor cloudDetail hasCloudDetail'), wLoc=loc(world,vars+lightVars+' lightRight lightUp lightCenter lightExtent mountainScale shadowPass atlas legacyTex sm hasShadow soilTex hasSoil ridgeTex hasRidge pickColor');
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
      const meadowBounds=casterBounds(landscapeData.cover,landscapeData.grassVertexCount);
      let matureBounds=meadowBounds,bounds=meadowBounds;
      let plantRanges=[],nPlants=0,nSapling=0,mountainScale=1,storedPlots='',shadowDirty=true,focusPoint=[0,1.3,0],lightKey='',lightState;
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
      let legacy,prepareLegacy;
      if(interactive){
        legacy=own(gl.createTexture(),'deleteTexture');
        gl.activeTexture(gl.TEXTURE6);gl.bindTexture(gl.TEXTURE_2D,legacy);
        gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,1,1,0,gl.RGBA,gl.UNSIGNED_BYTE,new Uint8Array([0,0,0,0]));
        prepareLegacy=()=>{
          legacyAtlas().then(source=>{
            if(disposed||gl.isContextLost())return;
            gl.activeTexture(gl.TEXTURE6);gl.bindTexture(gl.TEXTURE_2D,legacy);
            gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,source);
            gl.generateMipmap(gl.TEXTURE_2D);shadowDirty=true;refresh();
          });
        };
      }
      const fb=own(gl.createFramebuffer(),'deleteFramebuffer');
      const rb=own(gl.createRenderbuffer(),'deleteRenderbuffer');
      gl.bindFramebuffer(gl.FRAMEBUFFER,fb);gl.bindRenderbuffer(gl.RENDERBUFFER,rb);
      gl.renderbufferStorage(gl.RENDERBUFFER,gl.DEPTH_COMPONENT16,1024,1024);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER,gl.DEPTH_ATTACHMENT,gl.RENDERBUFFER,rb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,depth,0);
      const shadows=gl.checkFramebufferStatus(gl.FRAMEBUFFER)===gl.FRAMEBUFFER_COMPLETE;
      let pickBuffer, pickingPixel, legacyStarted=false;
      if(interactive){
        pickBuffer=own(gl.createFramebuffer(),'deleteFramebuffer');
        const color=own(gl.createRenderbuffer(),'deleteRenderbuffer');
        const pickDepth=own(gl.createRenderbuffer(),'deleteRenderbuffer');
        gl.bindFramebuffer(gl.FRAMEBUFFER,pickBuffer);
        gl.bindRenderbuffer(gl.RENDERBUFFER,color);
        gl.renderbufferStorage(gl.RENDERBUFFER,gl.RGBA4,1,1);
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.RENDERBUFFER,color);
        gl.bindRenderbuffer(gl.RENDERBUFFER,pickDepth);
        gl.renderbufferStorage(gl.RENDERBUFFER,gl.DEPTH_COMPONENT16,1,1);
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER,gl.DEPTH_ATTACHMENT,gl.RENDERBUFFER,pickDepth);
        if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)pickBuffer=null;
        pickingPixel=new Uint8Array(4);
      }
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
      function drawMesh(buf,count,index,start=0){
        if(!count)return;
        gl.bindBuffer(gl.ARRAY_BUFFER,buf);
        attrs.forEach((a,i)=>{gl.enableVertexAttribArray(a);gl.vertexAttribPointer(a,3,gl.FLOAT,false,48,i*12);});
        if(index){gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,index);gl.drawElements(gl.TRIANGLES,count,gl.UNSIGNED_SHORT,0);}
        else gl.drawArrays(gl.TRIANGLES,start,count);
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
        gl.uniform1f(wLoc.hasShadow,shadows&&!shadow&&lightState.direct>0?1:0);
        // Bound the light's view by the vegetation, independently of camera tilt and zoom.
        const radius=Math.sqrt(bounds.radiusSquared)+.8,halfHeight=(bounds.top-bounds.bottom)*.5+.25;
        const vertical=Math.abs(dir[1]),horizontal=Math.hypot(dir[0],dir[2]);
        gl.uniform3f(wLoc.lightCenter,0,(bounds.top+bounds.bottom)*.5,0);
        gl.uniform3f(wLoc.lightExtent,radius,radius*vertical+halfHeight*horizontal,radius*horizontal+halfHeight*vertical);
        gl.uniform1f(wLoc.mountainScale,mountainScale);
        gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,tex);gl.uniform1i(wLoc.atlas,0);
        gl.activeTexture(gl.TEXTURE1);gl.bindTexture(gl.TEXTURE_2D,shadow?tex:depth);gl.uniform1i(wLoc.sm,1);
        if(legacy){gl.activeTexture(gl.TEXTURE6);gl.bindTexture(gl.TEXTURE_2D,legacy);}
        gl.uniform1i(wLoc.legacyTex,legacy?6:0);
        if(!shadow){
          drawMesh(ridgeBuffer,landscapeData.ridges.length/12);
          drawMesh(landBuffer,landscapeData.indices.length,landIndex);
        }
        drawMesh(coverBuffer,shadow?landscapeData.grassVertexCount:landscapeData.cover.length/12);
        drawMesh(plantBuffer,nPlants);drawMesh(saplingBuffer,nSapling);
        attrs.forEach(a=>gl.disableVertexAttribArray(a));
      }
      return {
        update(model){
          const plots=JSON.stringify(model.plants.map(plantKey));
          if(plots!==storedPlots){
            storedPlots=plots;
            mountainScale=Math.max(1,(2.86*Math.sqrt(model.plants.length)+100)/180);
            if(prepareLegacy&&!legacyStarted&&model.plants.some(p=>p.legacyType)){
              legacyStarted=true;prepareLegacy();
            }
            plantRanges=[];
            const plants=plantsGeometry(model.plants,0,interactive?plantRanges:null);
            gl.bindBuffer(gl.ARRAY_BUFFER,plantBuffer);gl.bufferData(gl.ARRAY_BUFFER,plants,gl.STATIC_DRAW);
            nPlants=plants.length/12;
            matureBounds=casterBounds(plants,nPlants,meadowBounds);
          }
          const growing=model.growing?[Object.assign({},model.growing,{active:true})]:[];
          const sapling=plantsGeometry(growing,model.plants.length);
          gl.bindBuffer(gl.ARRAY_BUFFER,saplingBuffer);gl.bufferData(gl.ARRAY_BUFFER,sapling,gl.DYNAMIC_DRAW);
          nSapling=sapling.length/12;shadowDirty=true;
          bounds=casterBounds(sapling,nSapling,matureBounds);
          focusPoint=model.focusPoint;
        },
        draw(c){
          if(!canvas.width||!canvas.height||gl.isContextLost())return;
          const now=new Date(c.time??Date.now()), point=c.location, stamp=Math.floor(now.getTime()/60000)+':'+point.latitude+':'+point.longitude;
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
        pick(c,x,y){
          if(!pickBuffer||!nPlants||gl.isContextLost())return;
          gl.bindFramebuffer(gl.FRAMEBUFFER,pickBuffer);
          // Shift the full viewport so the chosen screen pixel maps to this 1 × 1 target.
          gl.viewport(-x,y+1-canvas.height,canvas.width,canvas.height);
          gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
          gl.disable(gl.DITHER);gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE);gl.enable(gl.DEPTH_TEST);
          gl.useProgram(world);cam(wLoc,c);gl.uniform1f(wLoc.shadowPass,0);
          gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,tex);
          if(legacy){gl.activeTexture(gl.TEXTURE6);gl.bindTexture(gl.TEXTURE_2D,legacy);}
          gl.uniform4f(wLoc.pickColor,0,0,0,1);
          drawMesh(landBuffer,landscapeData.indices.length,landIndex);
          drawMesh(coverBuffer,landscapeData.cover.length/12);
          const candidates=[];
          const sin=Math.sin(c.angle),cos=Math.cos(c.angle),tilt=c.tilt;
          const forward=[-sin*Math.cos(tilt),-Math.sin(tilt),-cos*Math.cos(tilt)];
          const right=[cos,0,-sin],up=cross(right,forward);
          const eye=difference(focusPoint,times(forward,c.distance)),lens=canvas.height*.865;
          const ray=add(forward,add(times(right,(x+.5-canvas.width*.5)/lens),times(up,(canvas.height*.5-y-.5)/lens)));
          for(const range of plantRanges){
            const toCenter=difference([range.x,height(range.x,range.z)+range.h*.5,range.z],eye);
            if(length(cross(toCenter,ray))/length(ray)>range.h*1.04)continue;
            candidates.push(range.id);
            const id=candidates.length;
            gl.uniform4f(wLoc.pickColor,(id&15)/15,((id>>4)&15)/15,((id>>8)&15)/15,1);
            drawMesh(plantBuffer,range.count,null,range.start);
          }
          gl.readPixels(0,0,1,1,gl.RGBA,gl.UNSIGNED_BYTE,pickingPixel);
          attrs.forEach(a=>gl.disableVertexAttribArray(a));
          gl.uniform4f(wLoc.pickColor,0,0,0,0);gl.enable(gl.DITHER);
          gl.bindFramebuffer(gl.FRAMEBUFFER,null);
          const [red,green,blue]=pickingPixel;
          return candidates[Math.round(red/17)+16*Math.round(green/17)+256*Math.round(blue/17)-1];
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
  }

  // Interpolate light and perspective-correct ground coordinates across shared edges.
  // Canvas gradients per face cannot filter a soil texture consistently at grazing angles.
  function rasterSoil(target,a,b,c,levels){
    const width=target.width,height=target.height,pixels=target.data;
    const dx1=b[0]-a[0],dy1=b[1]-a[1],dx2=c[0]-a[0],dy2=c[1]-a[1];
    const det=dx1*dy2-dy1*dx2;
    if(Math.abs(det)<.001)return;
    const x0=Math.max(0,Math.ceil(Math.min(a[0],b[0],c[0])-.5)),x1=Math.min(width-1,Math.floor(Math.max(a[0],b[0],c[0])-.5));
    const y0=Math.max(0,Math.ceil(Math.min(a[1],b[1],c[1])-.5)),y1=Math.min(height-1,Math.floor(Math.max(a[1],b[1],c[1])-.5));
    const du=dy2/det,dv=-dy1/det;
    for(let y=y0;y<=y1;y++){
      const dy=y+.5-a[1],dx=x0+.5-a[0];
      let u=dx*du-dy*dx2/det,v=dx*dv+dy*dx1/det;
      for(let x=x0;x<=x1;x++,u+=du,v+=dv){
        const t=1-u-v;if(Math.min(t,u,v)<-.000001)continue;
        let grain=1;
        if(levels.length){
          const depth=1/(t*a[2]+u*b[2]+v*c[2]);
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
        pixels[index+3]=255;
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
  function rasterRenderer(canvas,refresh,interactive){
    const ctx=canvas.getContext('2d');
    let model,disposed=false,sprays=makeAtlas(),ridgePixels,legacy,legacyStarted=false,objects=[];
    const pickLayer=interactive?document.createElement('canvas'):null;
    if(pickLayer)pickLayer.width=pickLayer.height=1;
    const brushPick=pickLayer?.getContext('2d',{willReadFrequently:true});
    const horizon=document.createElement('canvas'), horizonContext=horizon.getContext('2d');
    asset('grove-ridges.webp').then(img=>{
      if(disposed||!img)return;
      const map=document.createElement('canvas');map.width=img.width;map.height=img.height;
      const brush=map.getContext('2d');brush.drawImage(img,0,0);
      ridgePixels=brush.getImageData(0,0,map.width,map.height);refresh();
    });
    Promise.all([asset('grove-boughs.webp'),asset('grove-crowns.webp')]).then(([b,c])=>{
      if(disposed||!b)return;
      if(b!==boughImage||c!==crownImage){boughImage=b;crownImage=c;foliageAtlas=null;}
      sprays=makeAtlas();refresh();
    });
    const soilLayer=document.createElement('canvas'), soilContext=soilLayer.getContext('2d');
    const soilLevels=[];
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
        terrain.push({tri,center});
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
      model=next;shadowKey='';vegetation=cover.slice();
      let id;
      const mesh={
        card(p,d,side,tile,_color,_normal,material){
          vegetation.push([p,add(p,d),add(p,side),material===2?tile+16:tile,id]);
        },
        limb(p,tip,width){vegetation.push([p,tip,width,-1,id]);}
      };
      if(interactive&&!legacyStarted&&model.plants.some(p=>p.legacyType)){
        legacyStarted=true;
        legacyAtlas().then(source=>{if(!disposed){legacy=source;shadowKey='';refresh();}});
      }
      currentPlants(model).forEach((p,i)=>{
        id=p.id;
        const [x,z]=plantPosition(p,i);
        if(legacyPlant(mesh,p,x,z))return;
        if(p.species==='sprout'){sprout(mesh,x,z,plantHeight(p),hash(p.id));return;}
        if(Math.hypot(x,z)>22&&!p.active&&!(p.x!=null&&p.species==='fir')){distantTree(mesh,p,x,z);return;}
        const y=height(x,z),H=plantHeight(p),[family,width,base]=varieties[species(p.species)];
        vegetation.push([[x,y,z],[x,y+H,z],H*.034,-1,id]);
        if(p.withered)return;
        const randomTree=random(hash(p.id)),conifer=family==='pine'||family==='spruce';
        const tile=['spruce','pine','birch','oak'].indexOf(family),tiers=conifer?8:6;
        for(let j=0;j<tiers;j++)for(let k=0;k<6;k++){
          const f=j/tiers,angle=k*TAU/6+j*2.39+randomTree()*.63;
          const crown=conifer?(1-f)**.68:Math.sin((.12+.80*f)*Math.PI)**.62;
          const l=H*width*(.24+.88*crown)*(.89+randomTree()*.22);
          const d=[Math.cos(angle)*l,(conifer?.04:.36)*l,Math.sin(angle)*l];
          const side=[-Math.sin(angle)*l*.97,(randomTree()-.5)*l*.75,Math.cos(angle)*l*.97];
          mesh.card([x,y+H*(base+(1-base)*f),z],d,side,tile);
        }
      });
    }
    function trunk(brush,a,b,width,color){
      brush.setTransform(1,0,0,1,0,0);brush.lineWidth=width;brush.strokeStyle=color;
      brush.beginPath();brush.moveTo(a[0],a[1]);brush.lineTo(b[0],b[1]);brush.stroke();
    }
    function spray(brush,a,b,r,tile){
      const texture=tile>=16?legacy:sprays;
      if(texture)paintSpray(brush,texture,a,b,r,tile%16);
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
          footprints.push([ground(p),ground(tip),tile===-1?edge:ground(edge),tile]);
        }
      }
      if(shadowLayer.width!==w||shadowLayer.height!==h){shadowLayer.width=w;shadowLayer.height=h;}
      mask.clearRect(0,0,w,h);
      for(const [p,tip,edge,tile] of footprints){
        const a=project(p),b=project(tip);
        if(Math.min(a[2],b[2])<.24)continue;
        if(tile===-1)trunk(mask,a,b,Math.max(.15,edge*lens/a[2]),'#000');
        else {
          const r=project(edge);
          if(r[2]>=.24)spray(mask,a,b,r,tile);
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
        const minute=Math.floor((c.time??Date.now())/60000),sun=sunlight(new Date(minute*60000),c.location), ca=Math.cos(c.angle),sa=Math.sin(c.angle);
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
        if(ridgePixels){
          const radius=ridgeRadius*Math.max(1,(2.86*Math.sqrt(model.plants.length)+100)/180);
          drawDistantHills(ctx,horizon,horizonContext,ridgePixels,w,h,lens,eye,fwd,right,up,radius,sun);
        }
        const scale=Math.min(1,Math.sqrt(1000000/(w*h))),iw=Math.round(w*scale),ih=Math.round(h*scale);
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
          const point=[sx*iw/w,sy*ih/h,1/depth,soilX/depth,soilZ/depth,...color];
          projected.set(p,point);return point;
        }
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
          faces.push([depth,clipped]);
        }
        faces.sort((a,b)=>b[0]-a[0]);
        for(const [,corners] of faces){
          const p=corners.map(ground);
          for(let k=2;k<p.length;k++)rasterSoil(soilFrame,p[0],p[k-1],p[k],soilLevels);
        }
        soilContext.putImageData(soilFrame,0,0);ctx.drawImage(soilLayer,0,0,w,h);
        paintShadows(sun,project,lens,w,h);
        objects=[];
        for(const [p,tip,edge,tile,id] of vegetation){
          const a=project(p),b=project(tip);
          if(Math.min(a[2],b[2])<.24 || a[0]<-w*.2 || a[0]>w*1.2 || a[1]<-h*.2 || a[1]>h*1.4)continue;
          if(tile===-1){objects.push([a[2]+.01,a,b,clamp(edge*lens/a[2],.7,30),tile,id]);continue;}
          const r=project(edge);
          if(r[2]>=.24)objects.push([a[2],a,b,r,tile,id]);
        }
        objects.sort((a,b)=>b[0]-a[0]);
        for(const [,a,b,r,tile] of objects){
          if(tile===-1){
            trunk(ctx,a,b,r,rgb([.42,.34,.25].map((v,i)=>v*(sun.ambient[i]+sun.beam[i]*.42))));continue;
          }
          spray(ctx,a,b,r,tile);
        }
        ctx.setTransform(1,0,0,1,0,0);
        if(sun.daylit<.9){ctx.fillStyle='rgba(15,29,53,'+(.34*(1-sun.daylit))+')';ctx.fillRect(0,0,w,h);}
      },
      pick(c,x,y){
        if(!brushPick)return;
        const shift=p=>[p[0]-x,p[1]-y];
        // Canvas 2D paints back to front. Test the nearest visible texture fragments first.
        for(let i=objects.length-1;i>=0;i--){
          const [,a,b,r,tile,id]=objects[i],dx=tile===-1?r*.5:Math.abs(r[0]-a[0])*.5;
          const dy=tile===-1?r*.5:Math.abs(r[1]-a[1])*.5;
          if(x<Math.min(a[0],b[0])-dx||x>Math.max(a[0],b[0])+dx||
             y<Math.min(a[1],b[1])-dy||y>Math.max(a[1],b[1])+dy)continue;
          brushPick.setTransform(1,0,0,1,0,0);brushPick.clearRect(0,0,1,1);
          if(tile===-1)trunk(brushPick,shift(a),shift(b),r,'#fff');
          else spray(brushPick,shift(a),shift(b),shift(r),tile);
          if(brushPick.getImageData(0,0,1,1).data[3]>=64)return id;
        }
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
    return {plants,growing,totalTrees:Math.max(plants.length,Number(model.totalTrees)||0),anchor:[0,0],focusPoint:[0,1.35,0],location};
  }
  let rememberedCamera;
  function mount(container,initial={},onZoom=()=>{},options={}){
    const interactive=Boolean(options.onPlantHover||options.onPlantSelect);
    let model=normalized(initial), scene, canvas, frame=0, dead=false, lost=false;
    let signature='',observer,hoverFrame=0,hoverPoint=null,gesture=false;
    let moved=false;
    const c={angle:-2.67,tilt:.10,distance:11.2,location:model.location,time:options.time};
    const near=3.6;
    const far=()=>Math.max(45,Math.sqrt(model.totalTrees)*5.2);
    function getZoom(){return Math.round(100*Math.log(far()/c.distance)/Math.log(far()/near));}
    function setDistance(distance){
      c.distance=clamp(distance,near,far());moved=true;onZoom(getZoom());schedule();
    }
    function framePlot(m){
      if(moved)return;
      c.distance=clamp(9.4+Math.sqrt(m.plants.length)*2.65,9.4,1400);
      c.tilt=m.plants.length>1?.17+.19*smooth(22,400,m.plants.length):.085;
    }
    framePlot(model);
    const initialCamera=options.camera||(options.remember===false?null:rememberedCamera);
    if(initialCamera){Object.assign(c,initialCamera);c.distance=clamp(c.distance,near,far());moved=true;}
    onZoom(getZoom());
    const pointers=new Map(), unsubscribe=[];
    const listen=(el,event,fn,opts)=>{
      el.addEventListener(event,fn,opts);unsubscribe.push(()=>el.removeEventListener(event,fn,opts));
    };
    const freshCanvas=()=>{
      const el=document.createElement('canvas');el.tabIndex=0;el.setAttribute('role','img');
      el.setAttribute('aria-label',options.label||'Лес фокуса. Вращение стрелками, масштаб клавишами плюс и минус.');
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
    function pick(point){
      const r=canvas.getBoundingClientRect();
      if(lost||!r.width||!r.height||point.clientX<r.left||point.clientX>=r.right||
         point.clientY<r.top||point.clientY>=r.bottom)return;
      const x=Math.floor((point.clientX-r.left)*canvas.width/r.width);
      const y=Math.floor((point.clientY-r.top)*canvas.height/r.height);
      return scene.pick?.(c,x,y);
    }
    function clearHover(){
      hoverPoint=null;
      if(hoverFrame)cancelAnimationFrame(hoverFrame);
      hoverFrame=0;
      options.onPlantHover?.(null);
    }
    function setScene(){
      canvas=freshCanvas();container.replaceChildren(canvas);
      try{scene=renderer(canvas,schedule,interactive);canvas.dataset.renderer='webgl';}
      catch(_){
        const next=freshCanvas();canvas.replaceWith(next);canvas=next;
        scene=rasterRenderer(canvas,schedule,interactive);canvas.dataset.renderer='canvas2d';
      }
      scene.update(model);
      listen(canvas,'webglcontextlost',e=>{e.preventDefault();lost=true;});
      listen(canvas,'webglcontextrestored',()=>{
        if(dead)return;lost=false;scene.destroy();scene=renderer(canvas,schedule,interactive);scene.update(model);schedule();
      });
      const start=e=>{
        if(e.button!==0)return;
        if(!pointers.size)gesture=false;
        pointers.set(e.pointerId,[e.clientX,e.clientY,e.clientX,e.clientY]);
        if(pointers.size>1)gesture=true;
        clearHover();
        canvas.setPointerCapture?.(e.pointerId);
      };
      const move=e=>{
        const p=pointers.get(e.pointerId);
        if(!p){
          if(e.pointerType==='mouse'&&options.onPlantHover){
            hoverPoint=e;
            if(!hoverFrame)hoverFrame=requestAnimationFrame(()=>{
              hoverFrame=0;if(hoverPoint)options.onPlantHover(pick(hoverPoint),hoverPoint);
            });
          }
          return;
        }
        const next=[e.clientX,e.clientY,p[2],p[3]];
        if(!gesture&&interactive&&Math.hypot(e.clientX-p[2],e.clientY-p[3])<6)return;
        gesture=true;moved=true;
        const others=[...pointers.entries()].filter(([id])=>id!==e.pointerId);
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
      listen(canvas,'pointerleave',clearHover);
      listen(canvas,'pointerup',e=>{
        if(!gesture&&pointers.has(e.pointerId)&&options.onPlantSelect){
          const id=pick(e);if(id!=null)options.onPlantSelect(id,canvas);
        }
        pointers.delete(e.pointerId);
      });
      for(const ev of ['pointercancel','lostpointercapture'])listen(canvas,ev,e=>pointers.delete(e.pointerId));
      listen(canvas,'wheel',e=>{e.preventDefault();clearHover();moved=true;setDistance(c.distance*Math.exp(clamp(e.deltaY,-180,180)*.0017));schedule();},{passive:false});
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
      return JSON.stringify([m.totalTrees,m.plants.map(plantKey),
        m.growing&&[...plantKey(m.growing),Math.floor((m.growing.progress||0)*100)]]);
    }
    signature=key(model);setScene();schedule();
    const clock=c.time==null?setInterval(()=>{if(!document.hidden)schedule();},60000):null;
    listen(document,'visibilitychange',()=>{if(!document.hidden)schedule();});
    if('ResizeObserver' in window){observer=new ResizeObserver(schedule);observer.observe(container);}
    else listen(window,'resize',schedule);
    return {
      getZoom,
      getCamera(){return moved?{angle:c.angle,tilt:c.tilt,distance:c.distance}:null;},
      project(id){
        const index=model.plants.findIndex(p=>p.id===id);
        if(index<0)return null;
        const p=model.plants[index],[x,z]=plantPosition(p,index),y=height(x,z),h=plantHeight(p);
        const sa=Math.sin(c.angle),ca=Math.cos(c.angle);
        const forward=[-sa*Math.cos(c.tilt),-Math.sin(c.tilt),-ca*Math.cos(c.tilt)];
        const right=[ca,0,-sa],up=cross(right,forward);
        const eye=difference(model.focusPoint,times(forward,c.distance)),r=canvas.getBoundingClientRect();
        const d=difference([x,y+h*.63,z],eye),dot=(a,b)=>a.reduce((n,value,i)=>n+value*b[i],0),depth=dot(d,forward);
        if(depth<.24)return null;
        return {x:r.left+r.width*.5+dot(d,right)*r.height*.865/depth,
          y:r.top+r.height*.5-dot(d,up)*r.height*.865/depth,height:h*r.height*.865/depth};
      },
      setZoom(value){
        if(!dead && Number.isFinite(value))setDistance(far()*Math.pow(near/far(),clamp(value,0,100)/100));
      },
      update(next={}){
        if(dead)return;
        const m=normalized(next),s=key(m);
        if(m.location.latitude!==c.location.latitude||m.location.longitude!==c.location.longitude){c.location=m.location;schedule();}
        if(s===signature)return;
        signature=s;model=m;framePlot(m);c.distance=clamp(c.distance,near,far());onZoom(getZoom());
        if(!lost)scene.update(model);
        schedule();
      },
      destroy(){
        if(dead)return;
        dead=true;clearHover();if(moved&&options.remember!==false)rememberedCamera={angle:c.angle,tilt:c.tilt,distance:c.distance};
        clearInterval(clock);observer?.disconnect();cancelAnimationFrame(frame);unsubscribe.forEach(f=>f());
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
  window.FocusGrove={mount,sunlight,widgetTree};
})();
