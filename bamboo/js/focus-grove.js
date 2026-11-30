/* The grove is generated locally. Trees have individual branch geometry up close
   and switch to crossed foliage cards in the distance. All dimensions are metres. */
(function () {
  'use strict';
  const TAU = Math.PI * 2;
  const TILE = 256;
  const clamp = (x, low, high) => Math.min(high, Math.max(low, x));
  const height = (x, z) => 0.27 * Math.sin(x * 0.29 + z * 0.16) +
    0.19 * Math.cos(z * 0.31 - x * 0.12) + 0.10 * Math.sin(z * 0.75 + x * 0.12);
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
  function species(value) {
    if (['pine','сосна','cedar','larch'].includes(value)) return 'pine';
    if (['birch','берёза','береза','aspen'].includes(value)) return 'birch';
    if (['oak','дуб','maple','rowan','beech'].includes(value)) return 'oak';
    return 'spruce';
  }

  const scriptBase=document.currentScript?.src || document.baseURI;
  const assetRoot=new URL(scriptBase.includes('/js/focus-grove.js')?'../focus/scenes/':'focus/scenes/',scriptBase);
  const images=new Map();
  function asset(name){
    if(!images.has(name)) images.set(name,new Promise(resolve=>{
      const img=new Image();img.onload=()=>resolve(img);img.onerror=()=>resolve(null);
      img.src=new URL(name,assetRoot).href;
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
    foliageAtlas=canvas;
    return canvas;
  }

  const vertexShader = `
    attribute vec3 pos, normal, color, tex;
    uniform vec3 eye, rightAxis, upAxis, forwardAxis, lightCenter;
    uniform vec2 lens;
    uniform float lightRadius, shadowPass;
    varying vec3 world, norm, tint, uvMat;
    varying vec4 shadowCoord;
    const vec3 L=vec3(-.678,.535,-.504);
    const vec3 R=vec3(.596,0.,-.803);
    const vec3 U=vec3(.430,.844,.319);
    void main(){
      world=pos;norm=normal;tint=color;uvMat=tex;
      vec3 lp=pos-lightCenter;
      shadowCoord=vec4(dot(lp,R)/lightRadius,dot(lp,U)/lightRadius,-dot(lp,L)/(lightRadius*2.),1.);
      if(shadowPass>.5){gl_Position=shadowCoord;return;}
      vec3 d=pos-eye;float z=dot(d,forwardAxis);
      gl_Position=vec4(dot(d,rightAxis)*lens.x,dot(d,upAxis)*lens.y,1.00114*z-.24014,z);
    }`;
  const panoramaGLSL=`
    uniform sampler2D horizonTex;
    uniform float hasHorizon;
    vec3 horizon(vec3 d){
      float a=atan(d.x,d.z);
      // A mirrored panorama closes around the viewer without a seam.
      float u=1.-abs(mod(a/3.14159265+.45,2.)-1.);
      float v=clamp(.615-asin(clamp(d.y,-1.,1.))*.92,0.009,.982);
      return texture2D(horizonTex,vec2(u,v)).rgb;
    }`;
  const fragShader = `
    precision highp float;
    varying vec3 world,norm,tint,uvMat;
    varying vec4 shadowCoord;
    uniform vec3 eye;
    uniform sampler2D atlas,sm,soilTex;
    uniform float hasSoil;
    ${panoramaGLSL}
    uniform float shadowPass,hasShadow;
    const vec3 L=vec3(-.678,.535,-.504);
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
      if(mat>2.5 && hasHorizon>.5)discard;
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
      float dist=distance(world,eye), ambient=.60, sunlight=max(0.,dot(n,L));
      if(mat>0.5) sunlight=.30+.70*abs(dot(n,L));
      if(mat< -1.5){
        vec2 p=world.xz;
        float broad=noise(p*.50)*.62+noise(p*1.35)*.38;
        float detail=noise(p*9.)*.52+noise(p*33.)*.30+noise(p*74.)*.18;
        vec3 moss=mix(vec3(.27,.32,.17),vec3(.48,.49,.26),broad);
        vec3 litter=mix(vec3(.25,.20,.14),vec3(.46,.37,.23),detail);
        base=mix(litter,moss,smoothstep(.19,.67,broad))*(.73+.50*detail);
        if(hasSoil>.5) {
          vec3 fine=texture2D(soilTex,p*.42).rgb;
          vec3 wide=texture2D(soilTex,mat2(.68,.73,-.73,.68)*p*.17).rgb;
          base=mix(fine,wide,.22)*(.88+.22*broad);
        }
        sunlight=max(0.,dot(normalize(n+vec3(noise(p*3.)-.5,0.,noise(p*4.+.8)-.5)*.26),L));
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
      vec3 lit=base*(vec3(.75,.83,.84)*ambient + vec3(1.20,1.02,.71)*sunlight*(.17+.83*sh));
      float mist=1.-exp(-dist*.0105);
      lit=mix(lit,vec3(.64,.70,.63),mist*mist+.32*mist);
      if(hasHorizon>.5) {
        vec3 back=horizon(normalize(world-eye));
        float air=mat < -1.5?smoothstep(9.,29.,dist):smoothstep(17.,45.,dist)*.74;
        lit=mix(lit,back,air);
      }
      lit=mix(vec3(dot(lit,vec3(.25,.60,.15))),lit,.91);
      gl_FragColor=vec4(lit,alpha);
    }`;
  const skyVert=`attribute vec2 position;varying vec2 uv;void main(){uv=position;gl_Position=vec4(position,.999,1.);}`;
  const skyFrag=`
    precision mediump float;varying vec2 uv;uniform vec3 rightAxis,upAxis,forwardAxis;uniform vec2 lens;
    ${panoramaGLSL}
    void main(){
      vec3 d=normalize(forwardAxis+rightAxis*uv.x/lens.x+upAxis*uv.y/lens.y);
      if(hasHorizon>.5){gl_FragColor=vec4(horizon(d),1.);return;}
      float y=clamp(d.y,0.,1.);
      vec3 col=mix(vec3(.83,.84,.72),vec3(.36,.55,.67),pow(y,.44));
      float sun=max(0.,dot(d,normalize(vec3(-.678,.535,-.504))));
      col+=vec3(.29,.19,.08)*pow(sun,12.)+vec3(.40,.33,.20)*pow(sun,180.);
      float a=atan(d.x,d.z);
      float peaks=.053+.032*sin(a*9.)+.021*cos(a*18.)+.009*sin(a*39.);
      float ridge=.037+.018*sin(a*11.+2.)+.012*cos(a*28.);
      col=mix(col,vec3(.58,.66,.64),1.-smoothstep(peaks-.003,peaks+.002,d.y));
      col=mix(col,vec3(.45,.56,.53),1.-smoothstep(ridge-.002,ridge+.003,d.y));
      gl_FragColor=vec4(col,1.);
    }`;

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
  function tree(g,x,z,h,name,seed,full,withered,scenery=false) {
    const rnd=random(seed), floor=height(x,z)-.035;
    const y=floor;
    const spin=rnd()*TAU, birch=name==='birch', pine=name==='pine';
    const conifer=pine||name==='spruce';
    if(!full){
      const tile=withered?12:8+['spruce','pine','birch','oak'].indexOf(name);
      const width=(conifer?.97:1.09)*h;
      const tint=[.85+rnd()*.14,.87+rnd()*.12,.83+rnd()*.15];
      for(let j=0;j<2;j++){
        const a=spin+j*Math.PI/2;
        g.card([x,y,z],[0,h,0],[Math.cos(a)*width,0,Math.sin(a)*width],tile,tint,[.05,1,.12],scenery?3:1);
      }
      return;
    }
    const wood=withered?[.46,.39,.29]:birch?[.86,.86,.76]:pine?[.48,.34,.23]:[.35,.29,.21];
    const tint=[.90+rnd()*.12,.94+rnd()*.12,.87+rnd()*.12];
    if(conifer || withered){
      const leanX=(rnd()-.5)*h*.043,leanZ=(rnd()-.5)*h*.043;
      const trunk=t=>[x+leanX*t*t,y+h*t,z+leanZ*t*t];
      for(let j=0;j<4;j++)g.limb(trunk(j/4),trunk((j+1)/4),h*(.024*(1-j/4)+.001),h*(.024*(1-(j+1)/4)+.001),wood);
      const layers=withered?6:(pine?9:14), baseT=withered?.17:pine?.38:.10;
      if(!withered){
        const tip=trunk(.935);
        for(let j=0;j<3;j++){
          const a=spin+j*TAU/3;
          g.card(tip,[Math.cos(a)*h*.011,h*.068,Math.sin(a)*h*.011],[Math.sin(a)*h*.036,0,-Math.cos(a)*h*.036],pine?1:0,tint);
        }
      }
      for(let j=0;j<layers;j++){
        const f=j/layers, tier=baseT+f*(.99-baseT);
        const count=withered?3:(pine?7:8);
        for(let k=0;k<count;k++){
          if(!withered && rnd()<(j<3?.13:.045))continue;
          const a=spin+k/count*TAU+j*2.4+(rnd()-.5)*.58;
          const origin=trunk(tier+(rnd()-.5)*.034);
          const l=h*(.035+(pine?.31:.30)*Math.pow(1-f,.73))*(.80+rnd()*.33);
          const radial=[Math.cos(a),0,Math.sin(a)],side=[-radial[2],0,radial[0]];
          const lift=(pine?.14:-.16)+(rnd()-.5)*.33+.23*f;
          const d=add(times(radial,l),[0,l*lift,0]);
          if(withered || pine || j%3===0) {
            const joint=add(origin,add(times(radial,l*.55),[0,l*(lift-.15)*.54,0]));
            g.limb(origin,joint,h*(withered?.009:.0065)*(1-.6*f),h*.0034,wood,4);
            if(withered){g.limb(joint,add(origin,d),h*.0034,h*.0008,wood,4);continue;}
          }
          g.card(origin,d,add(times(side,l*(pine?.76:.85)),[0,l*(rnd()-.5)*.28,0]),pine?1:0,tint);
          for(const s of [-1,1]){
            const start=add(origin,times(d,.30));
            const skirt=add(times(d,.68),add(times(side,s*l*.22),[0,-l*(pine?.08:.25),0]));
            g.card(start,skirt,add(times(side,l*.44),[0,s*l*.25,0]),pine?1:0,tint);
          }
        }
      }
    } else {
      function branch(start,d,rad,depth) {
        const end=add(start,d);
        g.limb(start,end,rad,rad*(depth?.63:.27),wood,depth>2?7:4);
        if(depth) {
          const n=depth===3?3:2;
          for(let k=0;k<n;k++) {
            const a=spin+k*TAU/n+rnd()*2.2, len=length(d)*(.64+rnd()*.2);
            const next=unit(add(times(unit(d),.33),[Math.cos(a)*(.56+rnd()*.27),.42+rnd()*.61,Math.sin(a)*(.56+rnd()*.27)]));
            branch(end,times(next,len),rad*.58,depth-1);
          }
        }
        if(depth<2){
          const count=depth?4:6;
          for(let k=0;k<count;k++){
            const a=rnd()*TAU, sc=h*(birch?.22:.26)*(.74+rnd()*.42);
            const startLeaf=add(start,times(d,.35+rnd()*.67));
            const direction=unit([Math.sin(a)*.70,.58+rnd()*.55,Math.cos(a)*.70]);
            g.card(startLeaf,times(direction,sc),[Math.cos(a)*sc,.26*(rnd()-.5)*sc,-Math.sin(a)*sc],birch?2:3,tint);
          }
        }
      }
      branch([x,y,z],[(rnd()-.5)*h*.065,h*(birch?.35:.28),(rnd()-.5)*h*.055],h*(birch?.019:.035),3);
      if(birch) branch([x+.035*h,y,z-.012*h],[.09*h,.29*h,.035*h],h*.012,2);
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
    for(let z=-66;z<66;z+=2)for(let x=-66;x<66;x+=2) {
      const a=[x,height(x,z),z],b=[x+2,height(x+2,z),z],c=[x+2,height(x+2,z+2),z+2],d=[x,height(x,z+2),z+2];
      for(const points of [[a,c,b],[a,d,c]])g.tri(...points,unit(cross(difference(points[1],a),difference(points[2],a))),[1,1,1],-2);
    }
    // Forest margin beyond the planting meadow. Its tree line is scenery.
    for(let k=0;k<88;k++){
      const a=rnd()*TAU, r=30+rnd()*25;
      const x=r*Math.cos(a), z=r*Math.sin(a);
      tree(g,x,z,3.4+rnd()*4.5,rnd()>.25?'spruce':'birch',k+8767,false,false,true);
    }
    for(let k=0;k<1400;k++){
      const a=rnd()*TAU,r=Math.sqrt(rnd())*23, x=r*Math.cos(a),z=r*Math.sin(a), y=height(x,z)-.03;
      const meadow=Math.sin(x*.82+Math.cos(z*.61))*.5+Math.sin(z*1.47)*.5;
      if(meadow<-.23 && k%4)continue;
      const size=(.09+rnd()*.22)*(r>11?1.3:1);
      // Individual grass blades bend above the moss and root at different
      // points. Their shaded bases disappear naturally into the ground.
      for(let j=0;j<11;j++){
        const a=rnd()*TAU,w=size*(.031+rnd()*.023),h=size*(.38+rnd()*.74);
        const reach=size*(.18+rnd()*.75),lean=[Math.cos(a)*reach,0,Math.sin(a)*reach];
        const b=[x+(rnd()-.5)*size*.8,y+.018,z+(rnd()-.5)*size*.8];
        b[1]=height(b[0],b[2])-.025;
        const side=[-Math.sin(a)*w,0,Math.cos(a)*w], norm=[-.36*Math.cos(a),.79,-.36*Math.sin(a)];
        const mid=add(b,add(times(lean,.37),[0,h*.68,0])), tip=add(b,add(lean,[0,h,0]));
        const low=[.15,.20,.085],k=.77+rnd()*.38;
        const green=times([.29,.35,.15],k),light=times([.42,.45,.21],k);
        const from=difference(b,side),to=add(b,side),ml=difference(mid,times(side,.66)),mr=add(mid,times(side,.66));
        for(const [p,c] of [[from,low],[to,low],[mr,green],[from,low],[mr,green],[ml,green],[ml,green],[mr,green],[tip,light]])
          g.vertex(p,norm,c,0,0,0);
      }
    }
    for(let i=0;i<84;i++){
      const a=rnd()*TAU,r=.75+Math.sqrt(rnd())*21,x=Math.cos(a)*r,z=Math.sin(a)*r;
      const s=.07+Math.pow(rnd(),3)*.45,y=height(x,z)-.035, grey=.31+rnd()*.14;
      const rings=[],sides=9;
      for(let layer=0;layer<4;layer++){
        const lat=-.22+layer*.55, ring=[],squash=.51;
        for(let j=0;j<sides;j++){
          const a=j*TAU/sides+.16*layer, drift=.92+rnd()*.13;
          const dx=Math.cos(a)*Math.cos(lat)*drift,dz=Math.sin(a)*Math.cos(lat)*drift;
          const p=[x+dx*s,y+Math.sin(lat)*s*squash,z+dz*s*.73];
          const n=unit([dx,Math.sin(lat)/squash,dz/.73]);
          const moss=Math.max(0,Math.sin(lat))*(.30+.20*rnd());
          const c=[grey*(.96-moss*.13),grey*(1.+moss*.12),grey*(.89-moss*.16)];
          ring.push([p,n,c]);
        }rings.push(ring);
      }
      for(let layer=0;layer<3;layer++)for(let j=0;j<sides;j++){
        const k=(j+1)%sides,a=rings[layer],b=rings[layer+1];
        for(const v of [a[j],b[j],a[k],a[k],b[j],b[k]]) g.vertex(...v,0,0,0);
      }
      const top=[x,y+s*.52,z],c=[grey*.93,grey,grey*.78];
      for(let j=0;j<sides;j++){
        g.vertex(...rings[3][j],0,0,0);g.vertex(top,[0,1,0],c,0,0,0);g.vertex(...rings[3][(j+1)%sides],0,0,0);
      }
    }
    return new Float32Array(g.data);
  }
  let landscapeData;
  function plantsGeometry(model){
    const g=geometry(),plants=currentPlants(model);
    plants.forEach((p,index)=>{
      const [px,pz]=location(index,p.id);
      const x=px-model.anchor[0],z=pz-model.anchor[1];
      // Plots farther than the scene's horizon are represented when viewing a
      // shorter period, where their plot positions are relative to that period.
      if(Math.hypot(x,z)>92)return;
      tree(g,x,z,plantHeight(p),species(p.species),hash(p.id),Math.hypot(x,z)<12||p.active,Boolean(p.withered));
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
      const sLoc=loc(sky,vars+' horizonTex hasHorizon'), wLoc=loc(world,vars+' lightCenter lightRadius shadowPass atlas sm hasShadow horizonTex hasHorizon soilTex hasSoil');
      const attrs=['pos','normal','color','tex'].map(a=>gl.getAttribLocation(world,a));
      const skyPos=gl.getAttribLocation(sky,'position');
      const buffer=arr=>{
        const b=own(gl.createBuffer(),'deleteBuffer');gl.bindBuffer(gl.ARRAY_BUFFER,b);gl.bufferData(gl.ARRAY_BUFFER,arr,gl.STATIC_DRAW);
        return b;
      };
      const skyBuffer=buffer(new Float32Array([-1,-1,3,-1,-1,3]));
      if(!landscapeData)landscapeData=landscape();
      const landBuffer=buffer(landscapeData),plantBuffer=buffer(new Float32Array(0));
      let nPlants=0,shadowDirty=true,focusPoint=[0,0,0];
      const tex=own(gl.createTexture(),'deleteTexture');
      gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,tex);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,true);
      gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,makeAtlas());
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
      let disposed=false,hasHorizon=false,hasSoil=false;
      function photo(name,unit,isGround){
        const t=own(gl.createTexture(),'deleteTexture');
        gl.activeTexture(gl.TEXTURE0+unit);gl.bindTexture(gl.TEXTURE_2D,t);
        gl.texImage2D(gl.TEXTURE_2D,0,gl.RGB,1,1,0,gl.RGB,gl.UNSIGNED_BYTE,new Uint8Array([109,125,99]));
        gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,isGround?gl.REPEAT:gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,isGround?gl.REPEAT:gl.CLAMP_TO_EDGE);
        asset(name).then(img=>{
          if(disposed||!img||gl.isContextLost())return;
          let source=img;
          if(isGround) {
            // WebGL 1 needs power-of-two dimensions for a repeating mipmapped material.
            source=document.createElement('canvas');source.width=source.height=512;
            source.getContext('2d').drawImage(img,0,0,512,512);
          }
          gl.activeTexture(gl.TEXTURE0+unit);gl.bindTexture(gl.TEXTURE_2D,t);
          gl.texImage2D(gl.TEXTURE_2D,0,gl.RGB,gl.RGB,gl.UNSIGNED_BYTE,source);
          if(isGround) {
            gl.generateMipmap(gl.TEXTURE_2D);
            gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);hasSoil=true;
          }else hasHorizon=true;
          refresh();
        });
        return t;
      }
      const back=photo('grove-horizon.jpg',2,false), soil=photo('grove-ground.jpg',3,true);
      Promise.all([asset('grove-boughs.webp'),asset('grove-crowns.webp')]).then(([bough,crown])=>{
        if(disposed||gl.isContextLost())return;
        if(bough!==boughImage||crown!==crownImage){boughImage=bough;crownImage=crown;foliageAtlas=null;}
        gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,tex);
        gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,makeAtlas());
        gl.generateMipmap(gl.TEXTURE_2D);shadowDirty=true;refresh();
      });
      const depth=own(gl.createTexture(),'deleteTexture');
      gl.bindTexture(gl.TEXTURE_2D,depth);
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
      const bindHorizon=v=>{
        gl.activeTexture(gl.TEXTURE2);gl.bindTexture(gl.TEXTURE_2D,back);
        gl.uniform1i(v.horizonTex,2);gl.uniform1f(v.hasHorizon,hasHorizon?1:0);
      };
      const cam=(v,c)=>{
        const sin=Math.sin(c.angle), cos=Math.cos(c.angle), tilt=c.tilt;
        const forward=[-sin*Math.cos(tilt),-Math.sin(tilt),-cos*Math.cos(tilt)];
        const right=[cos,0,-sin], up=cross(right,forward);
        const target=[focusPoint[0],focusPoint[1],focusPoint[2]],eye=difference(target,times(forward,c.distance));
        gl.uniform3fv(v.eye,eye);gl.uniform3fv(v.rightAxis,right);gl.uniform3fv(v.upAxis,up);
        gl.uniform3fv(v.forwardAxis,forward);
        gl.uniform2f(v.lens,1.73*canvas.height/canvas.width,1.73);
      };
      function drawMesh(buf,count){
        if(!count)return;
        gl.bindBuffer(gl.ARRAY_BUFFER,buf);
        attrs.forEach((a,i)=>{gl.enableVertexAttribArray(a);gl.vertexAttribPointer(a,3,gl.FLOAT,false,48,i*12);});
        gl.drawArrays(gl.TRIANGLES,0,count);
      }
      function drawWorld(shadow){
        bindHorizon(wLoc);
        gl.activeTexture(gl.TEXTURE3);gl.bindTexture(gl.TEXTURE_2D,soil);
        gl.uniform1i(wLoc.soilTex,3);gl.uniform1f(wLoc.hasSoil,hasSoil?1:0);
        gl.uniform1f(wLoc.shadowPass,shadow?1:0);
        gl.uniform1f(wLoc.hasShadow,shadows&&!shadow?1:0);
        gl.uniform3fv(wLoc.lightCenter,focusPoint);
        gl.uniform1f(wLoc.lightRadius,13);
        gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,tex);gl.uniform1i(wLoc.atlas,0);
        gl.activeTexture(gl.TEXTURE1);gl.bindTexture(gl.TEXTURE_2D,shadow?tex:depth);gl.uniform1i(wLoc.sm,1);
        drawMesh(landBuffer,landscapeData.length/12);drawMesh(plantBuffer,nPlants);
        attrs.forEach(a=>gl.disableVertexAttribArray(a));
      }
      return {
        update(model){
          const plants=plantsGeometry(model);
          gl.bindBuffer(gl.ARRAY_BUFFER,plantBuffer);gl.bufferData(gl.ARRAY_BUFFER,plants,gl.STATIC_DRAW);
          nPlants=plants.length/12;shadowDirty=true;
          focusPoint=model.focusPoint;
        },
        draw(c){
          if(!canvas.width||!canvas.height||gl.isContextLost())return;
          gl.enable(gl.DEPTH_TEST);gl.depthMask(true);gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE);
          if(shadows&&shadowDirty){
            gl.bindFramebuffer(gl.FRAMEBUFFER,fb);gl.viewport(0,0,1024,1024);gl.clearColor(1,1,1,1);
            gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);gl.useProgram(world);drawWorld(true);shadowDirty=false;
            gl.bindFramebuffer(gl.FRAMEBUFFER,null);
          }
          gl.viewport(0,0,canvas.width,canvas.height);
          gl.clearColor(.72,.81,.78,1);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
          gl.disable(gl.DEPTH_TEST);gl.depthMask(false);gl.useProgram(sky);bindHorizon(sLoc);cam(sLoc,c);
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

  function rasterRenderer(canvas,refresh){
    const ctx=canvas.getContext('2d');
    let atlas=makeAtlas(), backdrop=null, soil=null, model, disposed=false;
    Promise.all([asset('grove-horizon.jpg'),asset('grove-ground.jpg'),asset('grove-boughs.webp'),asset('grove-crowns.webp')]).then(([h,g,b,c])=>{
      if(disposed)return;
      backdrop=h;soil=g;
      if(b!==boughImage||c!==crownImage){boughImage=b;crownImage=c;foliageAtlas=null;}
      atlas=makeAtlas();refresh();
    });
    return {
      update(m){model=m;},
      draw(c){
        const w=canvas.width,h=canvas.height;
        if(!w||!h||!ctx)return;
        const horizon=h*(.45+.2*(.21-c.tilt)), sky=ctx.createLinearGradient(0,0,0,horizon);
        sky.addColorStop(0,'#82a3ac');sky.addColorStop(.8,'#d2d9bd');sky.addColorStop(1,'#e2d7b1');
        ctx.fillStyle=sky;ctx.fillRect(0,0,w,horizon+1);
        const earth=ctx.createLinearGradient(0,horizon,0,h);
        earth.addColorStop(0,'#8f9972');earth.addColorStop(.49,'#728055');earth.addColorStop(1,'#576342');
        ctx.fillStyle=earth;ctx.fillRect(0,horizon,w,h-horizon);
        if(backdrop){
          const angle=.58+.35*Math.sin(c.angle-.8), slice=backdrop.width*.48;
          const sh=backdrop.height*.89;
          ctx.drawImage(backdrop,Math.min(backdrop.width-slice,Math.max(0,backdrop.width*angle-slice/2)),
            0,slice,sh,0,0,w,horizon+h*.18);
          const fade=ctx.createLinearGradient(0,horizon+h*.05,0,horizon+h*.18);
          fade.addColorStop(0,'rgba(115,126,80,0)');fade.addColorStop(1,'#798257');
          ctx.fillStyle=fade;ctx.fillRect(0,horizon+h*.05,w,h*.13+1);
        }
        if(soil){
          ctx.save();ctx.globalAlpha=.42;
          ctx.drawImage(soil,0,horizon+h*.18,w,h-horizon-h*.18);
          ctx.restore();
        }
        const rnd=random(23032), fields=[];
        for(let i=0;i<(backdrop?0:180);i++){
          const u=rnd(), y=horizon+u*u*h*.57, th=h*(.075+rnd()*.1)*(1+u);
          fields.push([8+(i%7===0?2:0),rnd()*w,y,th,.44+u*.48]);
          if(u>.3)fields.pop();
        }
        function billboard(tile,x,y,sh,alpha,ratio) {
          ctx.globalAlpha=alpha;ctx.drawImage(atlas,(tile%4)*TILE,Math.floor(tile/4)*TILE,TILE,TILE,x-sh*ratio/2,y-sh,sh*ratio,sh);
        }
        fields.sort((a,b)=>a[2]-b[2]).forEach(p=>billboard(...p,.82));
        ctx.globalAlpha=1;
        for(let i=0;i<370;i++){
          const u=rnd(),y=horizon+(h-horizon)*u, x=rnd()*w, s=h*(.006+u*u*.037);
          billboard(i%11?4:5,x,y,s,.75,1.4);
        }
        fields.length=0;
        currentPlants(model).forEach((p,i)=>{
          const [xx,zz]=location(i,p.id), x=xx-model.anchor[0], z=zz-model.anchor[1];
          const rx=Math.cos(c.angle)*x-Math.sin(c.angle)*z,rz=Math.sin(c.angle)*x+Math.cos(c.angle)*z;
          const depth=c.distance-rz;if(depth<.6)return;
          const scale=h*.85/depth;
          const tile=p.withered?12:8+['spruce','pine','birch','oak'].indexOf(species(p.species));
          fields.push([tile,w*.5+rx*scale,horizon+scale*(c.distance*.23+1.0),plantHeight(p)*scale,1,1]);
        });
        fields.sort((a,b)=>a[2]-b[2]).forEach(p=>{
          ctx.globalAlpha=.21;ctx.fillStyle='#202921';ctx.beginPath();
          ctx.ellipse(p[1]+p[3]*.10,p[2]-1,p[3]*.28,p[3]*.047,-.05,0,TAU);ctx.fill();
          billboard(...p);
        });
        ctx.globalAlpha=1;
      },
      destroy(){disposed=true;}
    };
  }

  function normalized(model) {
    const input=Array.isArray(model.plants)?model.plants:Array.isArray(model.trees)?model.trees:[];
    const toPlant=p=>Object.assign({},p,{size:p.size||p.scale||1});
    const plants=input.filter(Boolean).map(toPlant);
    const a=model.growing||model.active;
    let growing=a?toPlant(a):null;
    if(!plants.length&&!growing&&model.preview!==false)growing={id:'preview',species:model.selected||'spruce',progress:.40,size:1};
    const i=growing?plants.length:Math.max(0,plants.length-1);
    const target=growing||plants[i];
    const anchor=target?location(i,target.id):[0,0];
    // Keep terrain and distant scenery near the camera even in a multi-year grove.
    const focusHeight=target?plantHeight(Object.assign({},target,{active:!!growing})):1;
    return {plants,growing,anchor,focusPoint:[0,.76+Math.min(1.7,focusHeight*.27),0]};
  }
  function mount(container,initial={}){
    let model=normalized(initial), scene, canvas, frame=0, dead=false, lost=false;
    let signature='', observer;
    let moved=false;
    const c={angle:.26,tilt:.18,distance:8.2};
    function framePlot(m){
      if(moved)return;
      c.angle=m.plants.length>1?Math.atan2(m.anchor[0],m.anchor[1]):.26;
      c.distance=m.plants.length>1?11.7:m.plants.length?9.2:6.4;
    }
    framePlot(model);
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
      const dpr=Math.min(1.65,window.devicePixelRatio||1),w=Math.max(1,Math.round(r.width*dpr)),h=Math.max(1,Math.round(r.height*dpr));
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
          if(Math.min(was,now)>4)c.distance=clamp(c.distance*was/now,3.4,33);
        } else {
          c.angle-=(next[0]-p[0])*.008;
          c.tilt=clamp(c.tilt+(next[1]-p[1])*.005,.055,.92);
        }
        pointers.set(e.pointerId,next);schedule();
      };
      listen(canvas,'pointerdown',start);listen(canvas,'pointermove',move);
      for(const ev of ['pointerup','pointercancel','lostpointercapture'])listen(canvas,ev,e=>pointers.delete(e.pointerId));
      listen(canvas,'wheel',e=>{e.preventDefault();moved=true;c.distance=clamp(c.distance*Math.exp(clamp(e.deltaY,-180,180)*.0017),3.4,33);schedule();},{passive:false});
      listen(canvas,'keydown',e=>{
        if(e.key==='ArrowLeft')c.angle-=.16;
        else if(e.key==='ArrowRight')c.angle+=.16;
        else if(e.key==='ArrowUp')c.tilt=clamp(c.tilt+.07,.055,.92);
        else if(e.key==='ArrowDown')c.tilt=clamp(c.tilt-.07,.055,.92);
        else if(e.key==='+'||e.key==='=')c.distance=clamp(c.distance*.85,3.4,33);
        else if(e.key==='-')c.distance=clamp(c.distance/.85,3.4,33);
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
    if('ResizeObserver' in window){observer=new ResizeObserver(schedule);observer.observe(container);}
    else listen(window,'resize',schedule);
    return {
      update(next={}){
        if(dead)return;
        const m=normalized(next),s=key(m);
        if(s===signature)return;
        signature=s;model=m;framePlot(m);
        if(!lost)scene.update(model);
        schedule();
      },
      destroy(){
        if(dead)return;
        dead=true;observer?.disconnect();cancelAnimationFrame(frame);unsubscribe.forEach(f=>f());
        pointers.clear();scene.destroy(true);canvas.remove();
      }
    };
  }
  window.FocusGrove={mount};
})();
