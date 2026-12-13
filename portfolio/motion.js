/* Three continuous scenes. All clocks are relative to visible, playing time. */
(() => {
const $=s=>document.querySelector(s)
const stage=$('header'),canvas=$('canvas'),ctx=canvas.getContext('2d')
if(!ctx)return
const {PI,sin,cos,min,max,sqrt,abs,pow}=Math,tau=2*PI
const clip=t=>max(0,min(1,t)),ease=t=>clip(t)**2*(3-2*clip(t))
const red='#ff471c',white='#fff3d4',black='#070e1c',blue='#4777a6'
let w,h,dpr,mobile,X,Y,R,stars=[],seed=177
function random(){seed=(1664525*seed+1013904223)>>>0;return seed/4294967296}
for(let j=0;j<244;j++)stars.push([random(),random(),random(),random()])
function ellipse(x,y,rx,ry,c,a=0){
 ctx.fillStyle=c;ctx.beginPath();ctx.ellipse(x,y,rx,ry,a,0,tau);ctx.fill()
}
function dot(x,y,r,c){ellipse(x,y,r,r,c)}
function shape(d,color){ctx.fillStyle=color;ctx.fill(new Path2D(d))}
function stroke(d,color,width){
 ctx.strokeStyle=color;ctx.lineWidth=width;ctx.stroke(new Path2D(d))
}
function sparkle(x,y,r,color){
 ctx.save();ctx.translate(x,y);ctx.scale(r,r)
 shape('M0 -1Q.08 -.08 .85 0Q.08 .08 0 1Q-.08 .08 -.85 0Q-.08 -.08 0 -1',color)
 ctx.restore()
}
// Separate articulated fore- and hindwings, drawn once at high resolution.
function paintWing(lower){
 const layer=document.createElement('canvas');layer.width=720;layer.height=1320
 const c=layer.getContext('2d');c.scale(6,6);c.translate(4,110)
 function p(d,col){c.fillStyle=col;c.fill(new Path2D(d))}
 function e(x,y,a,b,angle,col){c.fillStyle=col;c.beginPath();c.ellipse(x,y,a,b,angle,0,tau);c.fill()}
 if(lower){
   p('M2 -4 Q75 -14 86 8 Q90 23 76 31 Q75 50 61 51 Q54 73 38 63 C18 85 1 43 2 -4Z',black)
   for(let j=0;j<7;j++){
     let a=.13+j*.207,L=65-j*2
     e(cos(a)*L*.59+2,sin(a)*L*.59,L*.47,3.8,a,j%2?white:red)
   }
   for(let j=0;j<17;j++){
     let a=.13+j*.08
     e(4+cos(a)*(76-13*a),sin(a)*(64-5*a),2,3,a,j%3?white:red)
   }
   for(const [r,col] of [[22,black],[18,red],[16,white],[14,black],[12,blue],[9,black],[6,red]])e(39,35,r,r,0,col)
   p('M39 26 Q40 34 47 35Q40 36 39 44Q38 36 31 35Q38 34 39 26',white)
 }else{
   p('M1 0 C8 -38 55 -88 97 -92 Q112 -94 106 -64 Q102 -43 90 -34 Q91 -23 80 -19 Q80 -7 67 -5 C43 4 25 4 1 0Z',black)
   const tips=[[34,-48],[54,-65],[73,-72],[84,-65],[83,-48],[76,-33],[68,-20],[59,-10]]
   tips.forEach(([x,y],j)=>{
     let a=Math.atan2(y,x),nx=-sin(a),ny=cos(a),width=[3,5,7,9,10,9,7,4][j]
     p('M3 -2 Q'+(x*.79-nx*width)+' '+(y*.79-ny*width)+' '+(x-nx*width*.5)+' '+(y-ny*width*.5)+' Q'+(x*1.12)+' '+(y*1.12)+' '+(x+nx*width*.5)+' '+(y+ny*width*.5)+' Q'+(x*.75+nx*width)+' '+(y*.75+ny*width)+' 3 -2',j%3===1?red:white)
   })
   for(let j=0;j<13;j++){
    const a=j/12,x=67+32*sin(a*2.85),y=-74+63*a
    e(x,y,2.4,3.4,.75,j%3===1?red:white)
   }
   for(let j=0;j<8;j++)e(42+j*7,-63-j*3.1,2.7,1.3,-.48,j%2?white:red)
 }
 return layer
}
const top=paintWing(false),lower=paintWing(true)
function butterfly(x,y,size,roll,flap,bank=0){
 ctx.save();ctx.translate(x,y);ctx.rotate(roll);ctx.scale(size/110,size/110)
 for(const side of [-1,1]){
   ctx.save();ctx.scale(side,1)
   const turn=flap+bank*side
   ctx.transform(max(.09,cos(turn)),sin(turn)*.23,0,1-sin(turn)*.10,0,0)
   ctx.save();ctx.rotate(.06*sin(flap*2));ctx.drawImage(lower,-4,-110,120,220);ctx.restore()
   ctx.drawImage(top,-4,-110,120,220)
   stroke('M1 -10 Q4 -30 16 -40',black,1.1);dot(16,-40,1.5,black)
   ctx.restore()
 }
 ellipse(0,7,3.6,31,black);dot(0,-18,4,black)
 for(let j=0;j<9;j++)ellipse(0,2+3.6*j,1.4,.65,j%2?white:red)
 ctx.restore()
}
// A closed tube with a moving frame. The fragment shader reflects an abstract studio sky.
function chrome(){
 const off=document.createElement('canvas')
 const gl=off.getContext('webgl',{alpha:true,antialias:true,premultipliedAlpha:true})
 if(!gl)return null
 const pr=gl.createProgram()
 function shader(type,source){
  const s=gl.createShader(type);gl.shaderSource(s,source);gl.compileShader(s)
  if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(s))
  gl.attachShader(pr,s)
 }
 shader(gl.VERTEX_SHADER,`
 attribute vec2 uv; uniform float time; uniform float twist;
 varying vec3 normal;varying vec3 position; varying vec2 coord;
 mat2 rot(float a){return mat2(cos(a),sin(a),-sin(a),cos(a));}
 vec3 path(float t){
  float k=twist;
  vec3 p=vec3(sin(t)+2.*sin(2.*t),cos(t)-2.*cos(2.*t),-1.18*sin(3.*t))*.244;
  p=mix(vec3(.605*sin(t),.605*cos(t),0.),p,k);
  p.yz=rot((.6+sin(time*1.5)*.8)*k)*p.yz;
  p.xz=rot(time*.81*k)*p.xz;
  p.xy=rot(time*.67)*p.xy;
  return p;
 }
 void main(){
  float t=uv.x;
  vec3 p=path(t),v=normalize(path(t+.002)-path(t-.002));
  vec3 b=normalize(cross(v,vec3(.01,.08,1.))),n=cross(v,b);
  normal=b*cos(uv.y)+n*sin(uv.y);
  position=p+normal*(.175+.022*cos(t*3.+time));
  coord=uv;
  gl_Position=vec4(position.xy,-position.z*.55,1.-.14*position.z);
 }`)
 shader(gl.FRAGMENT_SHADER,`
 precision highp float;
 varying vec3 normal; varying vec3 position; varying vec2 coord;uniform float time;
 float band(float a,float b,float x){return smoothstep(a-.018,a+.018,x)-smoothstep(b-.018,b+.018,x);}
 void main(){
  vec3 n=normalize(normal),v=normalize(vec3(0.,0.,4.)-position);
  vec3 r=reflect(-v,n);
  float h=r.y+.22*sin(r.x*4.+time*1.6)+.14*r.z;
  vec3 ink=vec3(.024,.043,.09),silver=vec3(.57,.71,.88),ivory=vec3(1.,.98,.9),fire=vec3(1.,.20,.045);
  vec3 c=mix(ink,silver,smoothstep(-.4,.85,h));
  c=mix(c,ivory,band(.42,.78,h));c=mix(c,ink,band(.8,1.17,h));
  c+=vec3(.92,.9,.87)*band(-.65,-.45,h);
  c=mix(c,silver,band(-.85,-.68,h));
  c=mix(c,fire,band(.08,.27,h)*.97);
  c=mix(c,fire,band(-.4,-.23,h)*.9);
  c+=pow(max(dot(r,normalize(vec3(-.6,.6,.35))),0.),14.);
  c=mix(c,ivory,pow(1.-abs(dot(n,v)),4.)*.88);
  c+=vec3(.75,.35,.17)*pow(max(0.,1.-abs(h+.06)),19.);
  c*=.81+position.z*.24;
  gl_FragColor=vec4(c,1.);
 }`)
 gl.linkProgram(pr)
 if(!gl.getProgramParameter(pr,gl.LINK_STATUS))return null
 gl.useProgram(pr);gl.enable(gl.DEPTH_TEST)
 const vertices=[],segments=260,sides=40
 for(let i=0;i<segments;i++)for(let j=0;j<=sides;j++){
  const a=i/segments*tau,b=(i+1)/segments*tau,v=j/sides*tau
  vertices.push(a,v,b,v)
 }
 gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer())
 gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(vertices),gl.STATIC_DRAW)
 const loc=gl.getAttribLocation(pr,'uv'),t=gl.getUniformLocation(pr,'time'),f=gl.getUniformLocation(pr,'twist')
 gl.enableVertexAttribArray(loc);gl.vertexAttribPointer(loc,2,gl.FLOAT,false,0,0)
 return (time,twist,r)=>{
  let res=min(1000,Math.ceil(r*dpr*2))
  if(off.width!==res){off.width=off.height=res;gl.viewport(0,0,res,res)}
  gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT)
  gl.uniform1f(t,time);gl.uniform1f(f,twist)
  gl.drawArrays(gl.TRIANGLE_STRIP,0,vertices.length/2)
  ctx.drawImage(off,-r,-r,r*2,r*2)
 }
}
let renderMetal
function init(){try{renderMetal=chrome()}catch{renderMetal=null}}
function orbits(t){
 ctx.save();ctx.translate(X,Y)
 const q=t-10,form=ease(q/.75)*(1-ease((q-4.1)/1.15))
 for(let i=0;i<3;i++){
  const a=i*.34-.42+sin(q*.6)*.18,rx=R*(1.55+i*.19),ry=R*(.47+i*.18)
  ctx.save();ctx.rotate(a);ctx.beginPath();ctx.ellipse(0,0,rx,ry,0,0,tau)
  ctx.strokeStyle='#d9e3ff55';ctx.lineWidth=.85;ctx.stroke()
  let b=q*(1-i*.20)+2.35*i,x=rx*cos(b),y=ry*sin(b)
  dot(x,y,R*.036,i===1?white:red);sparkle(x,y,R*(.085+.04*sin(t*4+i)),white)
  ctx.restore()
 }
 const radius=R*1.18
 if(renderMetal)renderMetal(q,form,radius)
 else{
  ctx.rotate(q*.62)
  for(let i=0;i<520;i++){
   let t=i/520*tau,b=R*(.72+.24*sin(t*3)*form)
   dot(b*cos(t),b*sin(t),R*.18,[red,white,blue,white][Math.floor(i/26)%4])
  }
 }
 ctx.restore()
}
const length=17,chapters=[0,5.6,10.15,length]
const buttons=[...document.querySelectorAll('.controls button:not(.play)')]
const play=$('.play'),reduced=matchMedia('(prefers-reduced-motion: reduce)')
let time=0,playing=!reduced.matches,inside=true,last=0,frame=0
function paint(t){
 ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,w,h)
 const entry=ease((t-4.85)/1.5),leave=ease((t-15.35)/1.65)
 const targetX=mobile?w*.52:w*.73,targetY=h*(mobile?.305:.51)
 const flight=t<10?1-entry:leave
 X=targetX+flight*R*(.39*sin(t/17*tau*3+.4)-.21*cos(4*t/17*tau))
 Y=targetY+flight*R*(.23*sin(5*t/17*tau)+.19*cos(2*t/17*tau))
 if(t<6.4||t>15.3){
  for(let i=0;i<64;i++){
   const [u,v,s,k]=stars[i],a=t/17*tau
   const x=(u+.039*cos(a+11*v))*w,y=(v+.055*sin(a*2+9*k))*h*(mobile?.58:1)
   ctx.globalAlpha=.35+.33*sin(4*a+u*30)
   ellipse(x,y,.5+2*s,1+3*s,k>.45?'#ffcd79':red,a*3+i)
  }
  ctx.globalAlpha=1
  for(let i=0;i<7;i++){
   const b=(t/17+.11*i+.24)%1
   const x=w*b,y=h*(.24+.09*sin(i*1.77+t/17*tau)+(mobile?.03:.08))
   const rise=sin(t/17*tau*23+i)*5
   ctx.save();ctx.translate(x,y);ctx.scale(.45+.34*sin(i*73)**2,.66)
   stroke('M-12 '+rise+'Q-6 -4 0 2Q6 -4 12 '+rise,black,1.9);ctx.restore()
  }
 }
 if(entry>0){
  const reach=Math.hypot(w,h),aperture=entry*(1-leave)
  if(aperture<1){
   dot(X,Y,reach*aperture*1.13,white);dot(X,Y,reach*aperture*1.07,red)
  }
  ctx.save();ctx.beginPath();ctx.arc(X,Y,reach*aperture,0,tau);ctx.clip()
  const sky=ctx.createRadialGradient(X,Y,0,X,Y,R*2.7)
  sky.addColorStop(0,'#1c2a43');sky.addColorStop(.63,'#0a1121');sky.addColorStop(1,'#060b15')
  ctx.fillStyle=sky;ctx.fillRect(0,0,w,h)
  for(const [u,v,s,k] of stars){
   ctx.globalAlpha=.55+.4*sin(11*k+t*1.6)
   let x=w*u+8*sin(k+t*.6),y=h*v+11*cos(t*.81+k)
   if(s>.95)sparkle(x,y,3+k*6,k>.55?red:white)
   else dot(x,y,.4+s,s>.4?white:'#99cdfb')
  }
  ctx.globalAlpha=1
  if(t>9.9){
   ctx.globalAlpha=ease((t-9.9)/.75)
   orbits(t)
   ctx.globalAlpha=1
   if(t>14.45)dot(X,Y,R*.505*ease((t-14.45)/1.04),red)
  }
  ctx.restore()
 }
 if(t<10.45||t>16.1){
   const q=t>16?0:ease((t-5.15)/1.6),push=t>16?0:ease((t-8.8)/1.65)
   const size=R*(.29+q*.73+push*2.35+.095*sin(t/17*tau*4+.55))
   let roll=.24*sin(t/17*tau*4)-.19+q*.18+push*1.63
   const flap=(.5+.5*sin(t/17*tau*32))*(1.12-.73*q)+.045
   if(t>5.05&&t<10.45){
    for(let i=5;i>0;i--){
      ctx.globalAlpha=q*(.36-.04*i)*(1-push)
      butterfly(X,Y,size*(1+.25*i),roll-i*.09*sin(t*2),flap*.7+.25*sin(t*4-i))
    }
   }
   ctx.globalAlpha=t>16.1?ease((t-16.1)/.9):1-ease((t-9.45)/.96)
   butterfly(X,Y,size,roll,flap,.15*sin(t/17*tau*7))
   ctx.globalAlpha=1
 }
 buttons.forEach((b,i)=>{
   b.firstElementChild.style.transform='scaleX('+clip((t-chapters[i])/(chapters[i+1]-chapters[i]))+')'
   b.setAttribute('aria-pressed',String(t>=chapters[i]&&t<chapters[i+1]))
 })
}
function resize(){
 w=stage.clientWidth;h=stage.clientHeight;mobile=w<=680;R=min(w*(mobile?.39:.234),h*.39)
 dpr=min(devicePixelRatio||1,1.85,Math.sqrt(2950000/(w*h)))
 canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr);paint(time)
}
function tick(now){
 if(!last||now-last>=1000/65){
  if(last)time=(time+min(.09,(now-last)/1000))%length
  last=now;paint(time)
 }
 frame=requestAnimationFrame(tick)
}
function sync(){
 cancelAnimationFrame(frame);last=0
 play.setAttribute('aria-label',playing?'Приостановить анимацию':'Запустить анимацию')
 play.querySelector('path').setAttribute('d',playing?'M6 4h4v16H6zM14 4h4v16h-4z':'M6 3l15 9-15 9z')
 if(playing&&inside&&!document.hidden)frame=requestAnimationFrame(tick)
}
play.onclick=()=>{playing=!playing;sync()}
buttons.forEach((b,i)=>b.onclick=()=>{time=[0,6.65,11.3][i];paint(time);sync()})
document.addEventListener('visibilitychange',sync)
reduced.addEventListener?.('change',()=>{playing=!reduced.matches;sync()})
resize();$('.film').hidden=false;sync()
if('IntersectionObserver' in window)new IntersectionObserver(([e])=>{inside=e.isIntersecting;sync()}).observe(stage)
if('ResizeObserver' in window)new ResizeObserver(resize).observe(stage)
else window.addEventListener('resize',resize)
if('requestIdleCallback' in window)requestIdleCallback(init,{timeout:2500})
else setTimeout(init,650)
})()
