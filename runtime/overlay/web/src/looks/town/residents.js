// Copied from Ether Hollow by scripts/town_body.py. Do not edit: run `sync` again.
// The crew's own bodies: how each of them starts out in the new town, modelled after the pictures they use for themselves.
// `new Crew('cade')`. Same bones and height as everybody else, so seats, doors, handshakes, riding, moves and clothes all fit.
// Everyone here can change into something else in the passport and come back to this ("go back to my own look").
// m.tag says what a part is (body, legs, skirt, feet, head, glasses, brows, mouth), so that it steps aside for clothes: see dress() in wear.js.
// A part's k is its outline; below 0 it glows; 10 and more is a glowing outline in the colour of `line`.
import * as THREE from 'three';
import {PEOPLE} from './crew.js';
import {TOOLS,SHAPES as X,PAINT,GARMENTS} from './wear.js';
import {surf,tube,flat,disc,mix,ss,lerp} from './looks.js';
const PI=Math.PI,H=PI/2,INK='#1B1424',WHITE='#FFFFFF',V=(x,y,z)=>new THREE.Vector3(x,y,z),{shade}=TOOLS,rnd=i=>{const v=Math.sin(i*127.1+9.7)*43758.5453;return v-Math.floor(v)},pw=(v,p)=>Math.sign(v)*Math.abs(v)**p;
export const RESIDENTS=['tripp','gion','cade','gray','wren','algen','gano','neva','mila','millie'];

// ---------- tools ----------
// a head: half width, half height, half depth, middle, how square, and how wide it is from chin (-1) to crown (1)
function headShape({A,B,C,cy,p=2.8,w=()=>1,d=()=>1}){
  const at=(th,ph,t=0)=>{const c=Math.cos(ph),x=Math.sin(th)*c,y=Math.sin(ph),z=Math.cos(th)*c,r=(Math.abs(x/A)**p+Math.abs(y/B)**p+Math.abs(z/C)**p)**(-1/p),q=y*r/B;return V(x*(r*w(q)+t),cy+y*(r+t),z*(r*d(q)+t))};
  const front=(x,y)=>{const q=Math.max(-.98,Math.min(.98,(y-cy)/B)),k=1-Math.abs(x/A/w(q))**p-Math.abs(q)**p;return C*d(q)*Math.max(.04,k)**(1/p)};
  return{at,front,cy,B}}
// clothes and cloaks follow the hips at the top and both legs further down
const robeW=(x,y)=>{const l=ss(-.13,.13,x),h=ss(.44,.57,y);if(y>.4)return[['hips',h],['thighL',l*(1-h)],['thighR',(1-l)*(1-h)]];const k=ss(.37,.23,y);return[['thighL',l*(1-k)],['thighR',(1-l)*(1-k)],['shinL',l*k],['shinR',(1-l)*k]]};
let headShape_=headShape;
function kit(m){const{SH,square}=m,reg=c=>{if(typeof c==='string'&&!SH[c])SH[c]='#'+shade(new THREE.Color(c)).getHexString();return c},W=c=>typeof c==='function'?(...a)=>reg(c(...a)):reg(c);let K=null;
  const k={m,reg,
   put:(g,on,c,q={})=>m.add(g,on,q.x||0,q.y||0,q.z||0,W(c),{r:q.r,s:q.s,k:q.k??1,w:q.w}),
   head(o,c,q={}){K=k.K=headShape_(o);k.put(surf((u,v)=>K.at((u-.5)*2*PI,(v-.5)*PI),q.nu||32,q.nv||24),'head',c,q);return K},
   face:o=>K=k.K=headShape_(o),
   ball:(on,r,x,y,z,c,s,q={})=>k.put(square(new THREE.SphereGeometry(r,q.n||12,q.m||9),'all',q.p||3.2),on,c,{x,y,z,s,...q}),
   cyl:(on,r,l,x,y,z,c,q={})=>k.put(square(new THREE.CylinderGeometry(q.r1||r,r,l,q.n||14,1),'side',q.p||5),on,c,{x,y,z,...q}),
   ring:(on,R,t,x,y,z,c,q={})=>k.put(square(new THREE.TorusGeometry(R,t,q.m||6,q.n||20),'ring',5),on,c,{x,y,z,r:[H,0,0],...q}),
   hoop:(on,R,t,x,y,z,c,q={})=>k.put(new THREE.TorusGeometry(R,t,q.m||5,q.n||14,q.arc||2*PI),on,c,{x,y,z,...q}),
   box:(on,w,h,d,x,y,z,c,q={})=>k.put(new THREE.BoxGeometry(w,h,d),on,c,{x,y,z,k:.4,...q}),
   cone:(on,r,h,x,y,z,c,q={})=>k.put(new THREE.ConeGeometry(r,h,q.n||6),on,c,{x,y,z,...q}),
   lathe:(on,pts,y,c,q={})=>k.put(square(new THREE.LatheGeometry(pts.map(p=>new THREE.Vector2(...p)),q.n||24),'side',q.p||4.5),on,c,{y,s:[1.06,1,.84],...q}),
   cut:(on,pts,x,y,z,c,q={})=>k.put(flat(pts,q.d||.016),on,c,{x,y,z,k:.3,...q}),
   strand:(on,pts,rs,c,q={})=>{const g=tube(pts,rs,q);let i=0;k.put(g,on,typeof c==='function'?()=>c(g.f[i++]):c,{k:q.k??.7,w:q.w})},
   // laid on the face, following its curve: a filled shape, given anticlockwise around its middle
   patch(on,pts,x,y,c,q={}){const s=q.s||1,P=pts.map(p=>[x+p[0]*s,y+p[1]]);if(s<0)P.reverse();const R=q.rings||3,n=P.length,L=[],I=[],mx=P.reduce((t,p)=>t+p[0],0)/n,my=P.reduce((t,p)=>t+p[1],0)/n,F=q.front||K.front,o=q.off??.004,b=q.dome||0,z=(X0,Y,f)=>F(X0,Y)+o+b*(1-f*f);L.push(mx,my,z(mx,my,0));for(let i=1;i<=R;i++)for(const p of P){const f=i/R,X0=mx+(p[0]-mx)*f,Y=my+(p[1]-my)*f;L.push(X0,Y,z(X0,Y,f))}
     for(let j=0;j<n;j++){const e=(j+1)%n;I.push(0,1+j,1+e);for(let i=0;i<R-1;i++){const a=1+i*n+j,d=1+i*n+e;I.push(a,a+n,d+n,a,d+n,d)}}const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(L,3));g.setIndex(I);g.computeVertexNormals();k.put(g,on,c,{k:q.k??0})},
   // a line on the face
   stroke(on,pts,w,c,q={}){const s=q.s||1,F=q.front||K.front,o=q.off??.006,L=[],I=[],n=pts.length,P=pts.map(p=>[p[0]*s,p[1]]);P.forEach((p,i)=>{const a=P[Math.max(0,i-1)],b=P[Math.min(n-1,i+1)],x=b[0]-a[0],y=b[1]-a[1],l=Math.hypot(x,y)||1,h=(typeof w==='function'?w(i/(n-1)):w)/2;for(const e of[1,-1]){const X0=p[0]-y/l*h*e,Y=p[1]+x/l*h*e;L.push(X0,Y,F(X0,Y)+o)}if(i<n-1){const j=i*2;I.push(j,j+1,j+3,j,j+3,j+2)}});const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(L,3));g.setIndex(I);g.computeVertexNormals();k.put(g,on,c,{k:q.k??0})},
   // cloth round the body from angle a0 to a1 (0 is the front), rows of [height, radius] from the top down. lining: the colour inside
   shell(on,rows,a0,a1,c,q={}){const n=rows.length-1,f=(u,v)=>{const t=(1-v)*n,i=Math.min(n-1,Math.floor(t)),e=t-i,y=lerp(rows[i][0],rows[i+1][0],e),r=lerp(rows[i][1],rows[i+1][1],e)+(q.wave?q.wave*Math.sin(u*2*PI*(q.folds||7))*ss(.6,.2,y):0),a=lerp(a0,a1,u),g=(Math.abs(Math.sin(a))**4+Math.abs(Math.cos(a))**4)**-.25;return V(Math.sin(a)*g*r*1.06,y,Math.cos(a)*g*r*(q.deep||.86))};
     k.put(surf(f,q.nu||26,q.nv||n*2),on,c,{k:q.k,w:q.w});if(q.lining)k.put(surf((u,v)=>{const p=f(1-u,v);return V(p.x*.975,p.y,p.z*.975)},q.nu||26,q.nv||n*2),on,q.lining,{k:0,w:q.w})},
   // arms with hands, legs and feet. Leave one out by not naming its colour
   limbs({arm,fore=arm,hand,ra=.062,rf=.054,rh=.054,leg,shin=leg,rl=.084,rs=.078,shoe,sole=INK,thumb=1,palm}){for(const[s,x]of[['L',1],['R',-1]]){
      if(leg){m.tag='legs';k.cyl('thigh'+s,rl,.29,x*.105,.4325,0,leg);k.cyl('shin'+s,rs,.23,x*.105,.205,0,shin)}
      if(shoe){m.tag='feet';k.ball('foot'+s,.09,x*.108,.068,.04,(a,y)=>y<.034?sole:shoe,[.94,.76,1.5],{n:16,m:10,p:5})}
      if(arm){m.tag='body';k.cyl('arm'+s,ra,.235,x*.236,.835,0,arm,{r:[0,0,x*.35]});k.cyl('fore'+s,rf,.17,x*.279,.688,.01,fore)}
      if(hand){m.tag='';k.ball('fore'+s,rh,x*.283,.575,.015,hand,[1,1.05,1],{p:4.5,n:12,m:8});if(thumb)k.box('fore'+s,.026,.05,.03,x*.245,.585,.045,hand,{r:[.3,0,x*.4],k:.6});if(palm)palm(s,x)}}m.tag=''},
   hips(c,r=.17){m.tag='';k.ball('hips',r,0,.575,0,c,[1.12,.72,.92],{p:5,n:18,m:12})},
   // a shine in a dark eye
   gleam:(x,y,r,q={})=>k.patch('eyes',disc(r,r*1.1,8),x,y,WHITE,{off:.016,rings:1,...q})};
  return k}
// small square letters, as on a screen. Each is five rows of three
const ABC={G:'011100101101011',A:'010101111101101',N:'110101101101101',O:'111101101101111',T:'111010010010010',R:'110101110101101',I:'111010010010111',P:'110101110100100',V:'101101101101010',1:'010110010010111',0:'111101101101111','.':'000000000000010',7:'111001010010010',B:'110101110101110',' ':'000000000000000'};
function letters(k,on,s,x,y,z,u,c,q={}){[...s].forEach((ch,i)=>{for(let r=0;r<5;r++){let a=0;while(a<3){if(ABC[ch][r*3+a]!=='1'){a++;continue}let b=a;while(b<3&&ABC[ch][r*3+b]==='1')b++;k.put(new THREE.PlaneGeometry(u*(b-a),u),on,c,{x:x+(i*4+(a+b)/2-s.length*2+.5)*u,y:y+(2-r)*u,z,k:-1,...q});a=b}}})}
const oval=(w,h,n=16,tilt=0,p=2)=>[...Array(n)].map((_,i)=>{const a=i*2*PI/n,x=pw(Math.cos(a),2/p)*w,y=pw(Math.sin(a),2/p)*h;return[x*Math.cos(tilt)-y*Math.sin(tilt),x*Math.sin(tilt)+y*Math.cos(tilt)]});
const curve=(w,h,x=0,y=0,n=10)=>[...Array(n+1)].map((_,i)=>{const t=i/n*2-1;return[x+t*w,y-h*(1-t*t)]});
// How shop things sit on a body that isn't built like everybody else's.
// hat: [how wide, how much higher]. cans: headphones, [how wide, how tall]. glass: [higher, further forward]. neck: how wide. back: how far out. face: stick-on gems, further forward
const own=({hat=[1,0],cans=[1,1],glass=[0,0],neck=1,back=0,face=0,...o}={})=>({over:1,own:true,fit(b,p,slots){const on=n=>slots.includes(n);
  if(b==='head'||b==='eyes'){if(on('head')||on('hair')){p[0]*=hat[0];p[2]*=hat[0];p[1]+=hat[1]}else if(on('ears')){p[0]*=cans[0];if(p[1]>1.24)p[1]=1.24+(p[1]-1.24)*cans[1]}else if(on('eyes')){p[1]+=glass[0];p[2]+=glass[1]}else if(on('face')){p[1]+=glass[0];p[2]+=face}}
  else if(b==='chest'){if(on('neck')){p[0]*=neck;p[2]*=neck}else if(on('back'))p[2]-=back}return p},...o});
// a ghost has no legs of his own: these come out when he puts on trousers or shoes
const GHOST='#5a2aa6';PAINT.parts={...PAINT.parts,ghostlegs:{make(k){for(const[s,x]of[['L',1],['R',-1]]){k.cap('thigh'+s,.08,.27,x*.105,.43,0,GHOST);k.cap('shin'+s,.074,.24,x*.105,.2,0,GHOST)}k.ball('hips',.165,0,.565,0,GHOST,[1.12,.72,.92])}},ghostfeet:{make(k){for(const[s,x]of[['L',1],['R',-1]]){k.cap('shin'+s,.07,.12,x*.105,.13,0,GHOST);k.ball('foot'+s,.085,x*.108,.066,.04,(a,y)=>y<.035?'#8ff5f2':GHOST,[.92,.75,1.5])}}}};
const SKINS={};

// for savage.js
export{kit,own,oval,curve,robeW};

// ---------- Tripp: a horned ghost with a heart on a screen ----------
PEOPLE.tripp=m=>{const k=kit(m),TOP='#5a2aa6',LOW='#3f86cf',CY='#43f0ea',PALE='#b9fbf4',HORN='#4a2a86',FR='#8a4fc0',DARK='#2a1a4c',NAVY='#1d1a4a',step=t=>mix(TOP,LOW,Math.round(Math.max(0,Math.min(1,t))*10)/10),skin=(x,y)=>step(ss(1.3,1.06,y)*.9),LINE=11.7;
  const K=k.head({A:.315,B:.29,C:.27,cy:1.245,p:2.25,w:q=>q<0?1+.07*-q:1},skin,{k:LINE,nu:36,nv:26});
  m.tag='';k.lathe('chest',[[.17,-.16],[.18,0],[.16,.12],[.1,.24]],.75,TOP,{k:0,n:14});m.tag='body';k.lathe('chest',[[.21,-.16],[.225,-.08],[.23,.02],[.232,.12],[.25,.2],[.22,.27],[.1,.3]],.75,(x,y)=>step(.75-ss(1,.62,y)*.75),{k:LINE,n:28,p:3});
  // the tail: it follows both legs, so it bends over a seat and sways when he moves
  m.tag='legs';const path=new THREE.CatmullRomCurve3([[0,.68],[.012,.55],[.035,.41],[.01,.28],[-.09,.2],[-.185,.15],[-.2,.08],[-.13,.045]].map(p=>V(p[0],p[1],0))),wide=[.208,.206,.16,.115,.08,.055,.034,.002],rad=v=>{const t=v*7,i=Math.min(6,Math.floor(t));return lerp(wide[i],wide[i+1],t-i)},on=(u,v,out=0)=>{const a=(u-.5)*2*PI,c=path.getPoint(v),d=path.getTangent(v),R=rad(v)+out;return V(c.x-d.y*Math.sin(a)*R*1.06,c.y+d.x*Math.sin(a)*R*1.06,Math.cos(a)*R*.88-.03*v)},
    follow=(x,y)=>{const l=ss(-.17,.17,x+.1*ss(.32,.1,y)),h=ss(.42,.58,y);if(y>.4)return[['hips',h],['thighL',l*(1-h)],['thighR',(1-l)*(1-h)]];const q=ss(.37,.2,y);return[['thighL',l*(1-q)],['thighR',(1-l)*(1-q)],['shinL',l*q],['shinR',(1-l)*q]]};
  k.put(surf((u,v)=>on(u,1-v),20,30),'hips',(x,y)=>y<.26?mix('#5a55cf','#8ff5f2',Math.round(ss(.26,.06,y-Math.max(0,-x-.08)*.3)*6)/6):mix(TOP,'#5a55cf',Math.round(ss(.6,.26,y)*6)/6),{k:LINE,w:follow});
  k.ball('hips',.03,-.135,.05,-.028,'#8ff5f2',[1,1,1],{k:LINE,p:2,n:9,m:7,w:follow});
  for(const[u,v0,v1,r]of[[.64,.22,.72,.008],[.5,.3,.8,.007],[.38,.24,.62,.006]])k.strand('hips',[0,.33,.66,1].map(t=>on(u+.05*Math.sin(t*3),lerp(v0,v1,t),.003).toArray()),[r*.3,r,r*.3],CY,{k:-1,n:4,seg:9,w:follow,out:[0,0,1],flat:.5});
  // soft arms that end in paws
  for(const[s,x]of[['L',1],['R',-1]]){m.tag='body';k.strand('arm'+s,[[x*.16,.93,0],[x*.235,.85,0],[x*.275,.735,.005]],[.07,.08,.078],TOP,{k:LINE,n:12,seg:6,flat:1});m.tag='body';k.ball('fore'+s,.083,x*.281,.665,.012,TOP,[.98,1.2,1],{k:LINE,p:2.4,n:14,m:10});m.tag='';k.ball('fore'+s,.074,x*.283,.585,.02,(a,y)=>y<.58?'#6a3cc0':TOP,[1,1,1.05],{k:LINE,p:2.4,n:14,m:10});m.tag='body';k.strand('fore'+s,[[x*.31,.73,.075],[x*.325,.69,.085],[x*.325,.65,.08]],[.004,.013,.004],PALE,{k:-1,n:5,seg:5});m.tag=''}
  // a round window of code on the left arm
  m.tag='body';k.cyl('foreL',.062,.05,.345,.69,.02,FR,{r:[0,0,H],n:12,p:2,k:.7});k.cyl('foreL',.05,.054,.346,.69,.02,'#2c1050',{r:[0,0,H],n:12,p:2,k:0});for(let i=0;i<9;i++)k.box('foreL',.004,.012,.005,.374,.665+(i%3)*.024,-.004+Math.floor(i/3)*.022,'#e07bf0',{k:-1});
  // the chest frame: straps, corners, wires, the screen, the heart and the name
  const y0=.765,z0=.216;for(const x of[1,-1]){k.strand('chest',[[x*.13,.885,.222],[x*.2,.965,.18],[x*.262,.985,0],[x*.2,.94,-.19],[x*.1,.84,-.222],[0,.78,-.222]],[.03,.03,.03,.03,.03,.03],DARK,{flat:.4,seg:12,n:6,k:.8});k.box('chest',.05,.05,.03,x*.205,.955,.135,FR,{r:[-.5,x*.7,x*.5]});
    for(let i=0;i<3;i++)k.strand('chest',[[x*.135,.7+i*.035,.205],[x*.185,.705+i*.035,.2],[x*.212,.68+i*.03,.13]],[.009,.009,.007],DARK,{n:5,seg:5,flat:1,k:.5});for(const y of[-1,1])k.box('chest',.07,.05,.05,x*.118,y0+y*.118,z0-.004,FR,{r:[0,0,x*y*-.78],k:.7})}
  k.cut('chest',oval(.17,.155,8,PI/8),0,y0,z0-.012,DARK,{d:.05,k:1});k.cut('chest',oval(.155,.142,8,PI/8),0,y0,z0+.004,FR,{d:.04,k:.5});k.cut('chest',oval(.122,.112,8,PI/8),0,y0,z0+.012,'#0f3f58',{d:.03,k:.3});
  for(const[a,b]of[[-.075,.055],[-.06,.065]])k.box('chest',.05,.007,.002,a,y0+b,z0+.029,'#6fe6e6',{r:[0,0,.78],k:-1});
  k.cut('chest',X.heart(.074),0,y0-.002,z0+.026,CY,{k:-1,d:.008});k.cut('chest',X.heart(.056),0,y0,z0+.031,'#14708a',{k:-1,d:.004});k.cut('chest',X.heart(.04),0,y0+.001,z0+.034,CY,{k:-1,d:.004});k.cut('chest',X.heart(.02),0,y0+.003,z0+.037,'#e9fffd',{k:-1,d:.004});
  k.box('chest',.17,.04,.03,0,y0-.142,z0+.012,'#141038',{k:.6});letters(k,'chest','TRIPP V1.0',0,y0-.142,z0+.029,.0038,CY);m.tag='';
  // horns, and the two puffs of steam that grow out of the top
  for(const x of[1,-1]){k.strand('head',[[x*.2,1.44,.02],[x*.285,1.5,.02],[x*.335,1.59,.015],[x*.325,1.7,.01],[x*.3,1.765,.005]],[.07,.066,.05,.026,.004],f=>f>.72?'#7a4fc0':HORN,{k:1.2,n:9,seg:12,flat:1});k.strand('head',[[x*.29,1.475,.075],[x*.352,1.56,.055],[x*.356,1.66,.035]],[.004,.011,.003],CY,{k:-1,n:4,seg:7})}
  m.tag='head';for(const[e,x,y,q]of[['earL',.085,1.665,.85],['earR',-.1,1.71,1]]){k.strand(e,[[x*.15,1.5,.0],[x*.3,1.56,.0],[x*.8,1.6,.0],[x,y-.03,0]],[.02,.013,.012,.014],PALE,{k:LINE-1.4,n:6,seg:8,flat:1});for(const[a,b,r]of[[0,0,.05],[-.048,-.006,.034],[.046,.008,.036],[.006,.05,.036]])k.ball(e,r*q,x+a*q,y+b*q,0,b>.03?'#e6fffb':PALE,[1,1,.75],{k:LINE-1.4,n:9,m:7,p:2.2})}m.tag='';
  // face
  m.bone('mouth','head',0,1.115,.25);for(const s of[1,-1]){const x=s*.118;k.patch('eyes',oval(.054,.098,18),x,1.262,NAVY,{off:.004,dome:.006});k.patch('eyes',oval(.02,.036,10,0,3),x-s*.012,1.25,CY,{off:.016,k:-1});k.patch('eyes',oval(.01,.017,8,0,3),x-s*.012,1.257,'#eafffd',{off:.02,k:-1,rings:1});k.patch('head',oval(.032,.013,10),s*.215,1.142,CY,{off:.006,k:-1})}
  k.stroke('mouth',[[-.066,1.142],[-.045,1.122],[-.02,1.117],[0,1.123],[.02,1.117],[.045,1.122],[.066,1.142]],.011,'#17123a',{off:.008});k.patch('mouth',[[-.03,1.116],[0,1.108],[.03,1.116],[0,1.12]],0,0,'#17123a',{off:.008,rings:1});
  k.patch('head',oval(.052,.018,12),-.01,1.462,CY,{k:-1,off:.012,front:(x,y)=>K.front(x,y)});for(const x of[-.09,.075])k.patch('head',oval(.012,.01,8),x,1.45,CY,{k:-1,off:.012,rings:1});
  // the little world that floats by his shoulder
  const O=[-.47,1.17,-.04];k.ball('chest',.072,...O,(x,y,z)=>rnd(Math.round(x*60)+Math.round(y*50)*7)>.72?'#e9fffd':'#3fd6e6',[1,1,1],{k:-1,n:14,m:10,p:2});k.hoop('chest',.098,.007,...O,FR,{r:[H-.15,.1,0],k:.6,n:20});k.hoop('chest',.09,.006,...O,HORN,{r:[.2,.7,.7],k:.6,n:20});k.hoop('chest',.09,.006,...O,HORN,{r:[.2,-.7,-.7],k:.6,n:20});
  return own({line:'#2fe8e6',hat:[1.1,.06],cans:[1.13,1.05],glass:[.01,.012],face:.016,neck:1.2,back:.02,wear(ids,off,has){if(ids.includes('sheriffvest'))off.delete('body');const l=has('legs'),f=has('feet');if(!l&&!f)return[];off.add('legs');return[...l?[]:['ghostlegs'],...f?[]:['ghostfeet']]}})};

// ---------- Gion: the mad-scientist fox ----------
PEOPLE.gion=m=>{const k=kit(m),FUR='#e0702a',DEEP='#b34a1c',CREAM='#f7f0e4',COAT='#ece8f2',FOLD='#c9c3d8',VEST='#2f2a38',BRASS='#b98a3e',LEATHER='#5b3a28',PINK='#e052b8';
  k.limbs({arm:COAT,ra:.07,rf:.064,hand:'#3b3038',rh:.057,leg:'#37323f',shoe:'#6a4630',sole:'#efe6d2'});k.hips('#37323f');
  for(const[s,x]of[['L',1],['R',-1]]){m.tag='feet';k.cyl('shin'+s,.09,.12,x*.105,.165,0,'#5b3a28');for(const y of[.13,.2])k.ring('shin'+s,.08,.014,x*.105,y,0,'#37231a');k.box('foot'+s,.07,.02,.05,x*.108,.132,.08,'#37231a',{r:[.3,0,0]});m.tag='body';k.ring('fore'+s,.058,.02,x*.279,.622,.012,LEATHER);k.ring('fore'+s,.066,.012,x*.279,.655,.012,FOLD);m.tag=''}
  // waistcoat, shirt, tie, belt with two little vials
  m.tag='body';k.lathe('chest',[[.19,-.19],[.198,-.1],[.196,.02],[.18,.12],[.14,.19],[.09,.235],[.05,.25]],.75,(x,y,z)=>z>.04&&Math.abs(x)<(y-.8)*.62?CREAM:VEST);k.ring('chest',.105,.028,0,.97,0,COAT,{s:[1.05,1,1.2]});
  k.cut('chest',[[-.02,.03],[.02,.03],[.013,0],[.034,-.085],[0,-.13],[-.034,-.085],[-.013,0]],0,.905,.163,'#b02a3c',{r:[-.18,0,0],d:.024});for(const y of[.74,.68])for(const x of[1,-1])k.ball('chest',.011,x*.035,y,.17,BRASS,[1,1,.6],{n:6,m:4,k:0});
  k.ring('hips',.196,.026,0,.602,0,LEATHER,{s:[1.06,.86,1.1]});k.box('hips',.075,.062,.02,0,.602,.182,BRASS);k.box('hips',.042,.032,.022,0,.602,.186,LEATHER,{k:0});
  for(const[x,c]of[[-.1,'#4fd8ff'],[-.148,'#7dff9a']]){k.cyl('hips',.016,.085,x,.565,.178+x*.12,c,{n:7,k:.4});k.cyl('hips',.018,.022,x,.612,.178+x*.12,'#c08a52',{n:7,k:.3})}
  // the lab coat, open at the front, down to the knees
  m.tag=(x,y)=>y<.57?'skirt':'body';k.shell('chest',[[.965,.13],[.945,.165],[.9,.195],[.82,.217],[.7,.226],[.58,.232],[.5,.25],[.4,.272],[.3,.29]],.5,2*PI-.5,COAT,{lining:FOLD,w:(x,y)=>y>.57?[['chest',1]]:robeW(x,y),nu:26,wave:.007});m.tag='body';
  for(const x of[1,-1]){k.cut('chest',[[0,.0],[.075*x,.045],[.13*x,.0],[.095*x,-.045],[.115*x,-.062],[.03*x,-.17]].slice()[x>0?'reverse':'slice'](),x*.045,.93,.186,COAT,{r:[-.2,x*.28,0],d:.022,k:.8});k.box('chest',.07,.012,.012,x*.165,.69,.178,FOLD,{r:[0,x*.7,0],k:.2})}
  // the glowing mark on the sleeve
  k.hoop('armL',.034,.006,.318,.835,.012,'#5ff2ff',{r:[0,H,.35],k:-1,n:12});k.hoop('armL',.017,.005,.319,.835,.012,'#5ff2ff',{r:[0,H,.35],k:-1,n:8,arc:4.6});m.tag='';
  // head: orange above, cream cheeks and muzzle
  const K=k.head({A:.28,B:.245,C:.25,cy:1.24,p:2.7,w:q=>q<0?1-.3*(-q)**1.6:1-.06*q},(x,y,z)=>z>-.02&&y<1.165+.32*Math.max(0,Math.abs(x)-.07)?CREAM:z<-.1&&y<1.12?DEEP:FUR);
  for(const x of[1,-1])for(const[a,b,l,w,r]of[[.262,1.235,.15,.05,1.35],[.27,1.17,.19,.062,1.75],[.235,1.1,.15,.055,2.2]])k.cone('head',w,l,x*(a+.03),b,.03,b>1.2?FUR:CREAM,{r:[.12,0,-x*r],s:[1,1,.6],n:5});
  k.put(surf((u,v)=>{const a=(u-.5)*2*PI,t=v,r=lerp(.118,.044,t**.8)*(t>.94?Math.sqrt(Math.max(0,1-((t-.94)/.06)**2)):1),z=lerp(.17,.4,t);return V(-Math.sin(a)*r*1.12,1.14+.012*t+Math.cos(a)*r*.78-.0*t,z)},20,12),'head',(x,y,z)=>y>1.158+.0*z&&Math.abs(x)<.085-.12*(z-.2)?FUR:CREAM,{k:.7});
  k.ball('head',.033,0,1.182,.398,INK,[1.2,.85,.9],{p:2.6,k:.2});m.bone('mouth','head',0,1.115,.27);
  for(const x of[1,-1])k.strand('mouth',[[x*.003,1.135,.402],[x*.03,1.108,.385],[x*.062,1.112,.335],[x*.09,1.135,.275]],[.0045,.006,.006,.003],INK,{k:0,n:4,seg:8});
  for(const s of[1,-1]){const x=.12;k.patch('eyes',[[-.066,-.024],[-.02,-.043],[.035,-.032],[.072,.03],[.036,.047],[-.02,.03]].map(p=>[x+p[0]*1.05,p[1]*1.1]),0,1.25,INK,{s,off:.008});k.patch('eyes',[[-.05,-.018],[-.016,-.034],[.032,-.024],[.06,.026],[.034,.036],[-.018,.02]].map(p=>[x+p[0]*1.05,p[1]*1.1]),0,1.25,'#b6f25a',{s,off:.012,k:-1});k.patch('eyes',oval(.011,.028,10),s*(x+.006),1.252,'#14220c',{off:.018});k.patch('eyes',oval(.0075,.0085,6),s*(x+.006)-.013,1.263,WHITE,{off:.022,rings:1,k:-1});
    k.stroke('eyes',[[x+.062,1.284],[x+.104,1.318]],t=>.014*(1-t*.8),INK,{s,off:.01});m.tag='brows';k.stroke('head',[[x-.075,1.258],[x-.01,1.298],[x+.075,1.334]],t=>.026-.014*t,'#8d3713',{s,off:.012});m.tag=''}
  // big ears, dark at the tips
  for(const[s,x]of[['L',1],['R',-1]]){k.put(new THREE.ConeGeometry(.12,.33,12,4),'ear'+s,(a,y)=>y>1.63?'#2c2230':FUR,{x:x*.2,y:1.575,z:-.02,r:[0,0,-x*.3],s:[1,1,.55]});k.cone('ear'+s,.074,.24,x*.197,1.555,.033,(a,y)=>y>1.62?'#5a3a3c':'#d9b9a4',{r:[.05,0,-x*.3],s:[1,1,.4],k:0,n:8});for(const[q,l]of[[-.03,.13],[.012,.15],[.045,.11]])k.cone('ear'+s,.02,l,x*(.185+q),1.49+l*.3,.062,CREAM,{r:[.05,0,-x*(.3+q*3)],s:[1,1,.5],k:0,n:4})}
  // white quiff and the goggles
  m.tag='head';for(const[x,y,z,l,w,r,f]of[[0,1.555,.06,.24,.055,-.1,.1],[-.055,1.53,.05,.2,.05,.4,.1],[.06,1.545,.05,.23,.05,-.5,.1],[.02,1.54,-.03,.22,.055,-.25,-.3],[-.04,1.525,-.04,.18,.05,.3,-.4],[.02,1.5,.13,.15,.045,-.3,.75]])k.cone('head',w,l,x,y,z,WHITE,{r:[f,0,r],s:[1,1,.65],n:5,k:.8});
  k.put(surf((u,v)=>{const a=(u-.5)*2*PI;return K.at(a,.62+(v-.5)*.2-.1*Math.cos(a)*-1,.012)},32,2),'head',LEATHER,{k:.8});for(const x of[1,-1]){k.cyl('head',.08,.07,x*.098,1.4,.268,BRASS,{r:[H-.2,0,0],r1:.074,n:14,p:2});k.cyl('head',.062,.074,x*.098,1.4,.272,'#5a2b1e',{r:[H-.2,0,0],n:14,p:2,k:0});k.cyl('head',.056,.08,x*.098,1.4,.272,PINK,{r:[H-.2,0,0],n:14,p:2,k:0});k.box('head',.018,.07,.002,x*.098-.012,1.41,.316,'#ffd0f2',{r:[-.2,0,-.7],k:-1})}k.box('head',.05,.024,.03,0,1.398,.292,BRASS);m.tag='';
  // the tail
  k.ball('t1',.072,0,.58,-.22,FUR,[1,1,1.7],{p:2.6});k.ball('t2',.112,0,.67,-.43,(x,y)=>y<.62?DEEP:FUR,[1,1.25,1.15],{r:[-.5,0,0],m:12,p:2.6});k.ball('t3',.122,0,.86,-.53,(x,y)=>y>.9?CREAM:FUR,[1,1.5,1],{m:16,p:2.6});k.cone('t3',.075,.17,0,1.065,-.52,CREAM,{r:[.15,0,0],n:10});
  return own({hat:[1,0],glass:[0,.01],face:.008})};

// ---------- Cade: the galactic court aide, three eyes and a beard of tentacles ----------
PEOPLE.cade=m=>{const k=kit(m),SK='#74b3b0',SK2='#8fcac4',DUSK='#6d62a8',ROBE='#54309c',DEEP='#38206e',COWL='#a544b8',COWL2='#c062cc',STAR='#ffd6a6';
  k.limbs({arm:ROBE,ra:.074,rf:.074,hand:SK,leg:'#2c1c56',shoe:'#2a1c4c',sole:'#1b1236'});k.hips('#2c1c56');
  m.tag=(x,y)=>y<.57?'skirt':'body';k.shell('chest',[[.97,.1],[.94,.165],[.88,.2],[.78,.212],[.66,.214],[.57,.22],[.45,.242],[.3,.268],[.15,.29],[.06,.3]],-PI,PI,(x,y,z)=>Math.abs(x)<.012&&z>0?DEEP:ROBE,{w:(x,y)=>y>.57?[['chest',1]]:robeW(x,y),nu:40,wave:.014,folds:8});m.tag='body';
  for(const[s,x]of[['L',1],['R',-1]]){k.ring('fore'+s,.07,.018,x*.279,.612,.012,COWL,{k:.7});k.ring('fore'+s,.052,.022,x*.28,.606,.012,DEEP,{k:0})}
  // the cowl, with its three stars
  k.put(surf((u,v)=>{const a=(u-.5)*2*PI,q=(Math.abs(Math.sin(a))**3+Math.abs(Math.cos(a))**3)**(-1/3),t=1-v,r=lerp(.16,.305,ss(0,.8,t))+.012*Math.sin(t*PI*3),f=Math.max(0,Math.cos(a)),y=1.04-.02*f-t*(.13+.09*f);return V(Math.sin(a)*q*r*1.1,y,Math.cos(a)*q*r*.86)},34,10),'chest',(x,y,z)=>Math.sin(y*110+x*7)>.45?COWL2:COWL);
  for(const[x,y,r]of[[0,.865,.05],[-.115,.9,.034],[.115,.9,.034]]){k.cut('chest',X.star(r,4,.32),x,y,.262-Math.abs(x)*.28,STAR,{r:[-.32,x*2.2,0],k:.2,d:.02});k.cut('chest',X.star(r*.62,4,.4),x,y,.268-Math.abs(x)*.28,STAR,{r:[-.32,x*2.2,PI/4],k:0,d:.02})}
  k.cyl('chest',.1,.12,0,1.0,0,DUSK,{k:.5});m.tag='';
  // the tall head
  const K=k.head({A:.2,B:.385,C:.215,cy:1.4,p:3,w:q=>q<0?1-.12*(-q)**2:1+.05*q},(x,y,z)=>x<-.135&&z<.16||y<1.06&&z<.05?DUSK:SK,{nv:32,nu:32});
  k.patch('head',oval(.034,.045,10,-.3,3),.085,1.7,'#c9f2e6',{off:.008,rings:1});
  for(const[s,x]of[['L',1],['R',-1]]){k.strand('ear'+s,[[x*.17,1.6,0],[x*.27,1.625,.01],[x*.345,1.55,.02],[x*.365,1.42,.02],[x*.365,1.3,.02]],[.034,.028,.026,.028,.03],f=>f>.5?SK:DUSK,{flat:1,n:8,seg:14,k:1});k.ball('ear'+s,.046,x*.366,1.262,.02,SK2,[.9,1.55,.9],{p:2.3})}
  m.bone('mouth','head',0,1.13,.2);
  for(const s of[1,-1]){const x=.088;k.patch('head',oval(.07,.055,14),s*x,1.262,mix(SK,DUSK,.55),{off:.003});k.patch('eyes',[[-.055,-.006],[-.02,-.03],[.025,-.03],[.056,-.002],[.045,.021],[0,.026],[-.045,.019]].map(p=>[x+p[0],p[1]]),0,1.258,'#14101f',{s,off:.008});k.gleam(s*x+.018,1.268,.009,{k:-1});k.patch('eyes',oval(.005,.006,6),s*x-.014,1.25,'#d9c7ff',{off:.016,rings:1,k:-1});k.stroke('eyes',[[x-.06,1.276],[x-.01,1.293],[x+.05,1.285],[x+.068,1.262]],.013,mix(SK,DUSK,.9),{s,off:.012})}
  // the third eye, always awake
  k.patch('head',oval(.074,.055,16),0,1.42,mix(SK,DUSK,.55),{off:.003});k.patch('head',[[-.06,0],[-.025,-.026],[.025,-.026],[.06,0],[.025,.026],[-.025,.026]],0,1.418,'#1c1230',{off:.008});k.patch('head',oval(.023,.023,12),0,1.418,'#b58cff',{off:.012,k:-1});k.patch('head',oval(.013,.013,8),0,1.418,WHITE,{off:.016,k:-1,rings:1});k.stroke('head',[[-.066,1.434],[-.02,1.458],[.02,1.458],[.066,1.434]],.012,mix(SK,DUSK,.9),{off:.01});
  k.stroke('mouth',[[-.092,1.165],[-.078,1.142],[-.03,1.123],[.03,1.122],[.075,1.138],[.09,1.152]],.011,'#2a1f3c',{off:.008});k.stroke('mouth',[[-.1,1.152],[-.088,1.176]],.009,'#2a1f3c',{off:.008});k.stroke('mouth',[[-.012,1.1],[.03,1.099]],.009,DUSK,{off:.008});
  for(const[x,y,l,q]of[[-.1,1.09,.17,-.03],[-.05,1.07,.24,-.015],[.0,1.06,.2,.012],[.05,1.07,.26,.02],[.1,1.09,.16,.035]])k.strand('head',[[x*.9,y,.155],[x,y-l*.35,.235],[x+q*.4,y-l*.7,.262],[x+q*1.6,y-l,.29]],[.034,.034,.026,.008],f=>f>.6?SK2:SK,{flat:1,n:8,seg:8,k:.9});
  // under a hat the crown gives way
  return own({hat:[.74,.24],cans:[.75,1.62],glass:[.01,-.03],face:-.03,neck:1.5,back:.03})};

// ---------- Gray: the alien from the arcade ----------
const bigeye=(k,x,y,w,h,tilt,rim,c,q={})=>{for(const s of[1,-1]){const E=oval(w,h,20,tilt,2.2);k.patch('head',E.map(p=>[x+p[0]*1.17,p[1]*1.2]),0,y,rim,{s,off:.002});k.patch('eyes',E.map(p=>[x+p[0],p[1]]),0,y,c,{s,off:.007,dome:q.dome??.012});if(q.low)k.patch('eyes',E.map(p=>[x+p[0]*.8-.004,p[1]*.62-h*.24]),0,y,q.low,{s,off:.016});k.patch('eyes',oval(w*.24,h*.24,10,.5),s*x+w*.3,y+h*.42,WHITE,{off:.022,rings:1,k:-1});k.patch('eyes',oval(w*.1,h*.12,7),s*x-w*.25,y+h*.12,'#d5dcff',{off:.022,rings:1,k:-1})}};
PEOPLE.gray=m=>{const k=kit(m),SK='#a7a8b6',SH2='#83849a',DEN='#4a7391',DEN2='#36566f',TEE='#322c3e',PINK='#ff4f9e',LIME='#b6ea4c';
  k.limbs({arm:SK,ra:.052,rf:.049,hand:SK,rh:.056,leg:'#343048',shoe:'#26202f',sole:PINK});k.hips('#343048');
  for(const[s,x]of[['L',1],['R',-1]]){m.tag='legs';k.ring('shin'+s,.07,.018,x*.105,.13,0,'#4a4566',{k:.7});k.box('thigh'+s,.05,.012,.014,x*.105,.4,.086,'#6c6690',{k:0,r:[0,0,x*.2]});k.box('thigh'+s,.06,.012,.014,x*.105,.375,.086,'#6c6690',{k:0,r:[0,0,-x*.1]});m.tag='feet';k.box('foot'+s,.07,.018,.05,x*.108,.13,.08,WHITE,{r:[.3,0,0],k:.2});m.tag=''}
  m.tag='body';k.lathe('chest',[[.19,-.19],[.196,-.1],[.19,.03],[.165,.13],[.12,.2],[.085,.225]],.75,TEE);k.cyl('chest',.066,.14,0,.995,0,SK,{k:.6});k.ring('chest',.09,.017,0,.962,.005,'#4a4258',{s:[1.05,1,1],k:.4});
  // a denim vest with torn armholes
  k.shell('chest',[[.975,.105],[.955,.15],[.91,.195],[.83,.214],[.7,.216],[.585,.21]],.38,2*PI-.38,(x,y,z)=>Math.abs(Math.abs(x)-.13)<.006&&Math.abs(z)>.1?DEN2:DEN,{lining:DEN2,nu:30});k.ring('chest',.2,.016,0,.585,-.004,DEN2,{s:[1.07,.88,1.2],k:.4});
  for(const x of[1,-1]){k.box('chest',.02,.34,.012,x*.084,.75,.182,DEN2,{r:[-.03,x*.2,0],k:.2});k.cut('chest',[[0,0],[.02*x,.05],[.1*x,.03],[.092*x,-.05]][x>0?'reverse':'slice'](),x*.052,.945,.158,DEN,{r:[-.5,x*.35,0],k:.8,d:.02});k.box('chest',.082,.064,.014,x*.138,.72,.174,DEN2,{r:[0,x*.42,0],k:.4});k.box('chest',.086,.022,.018,x*.138,.752,.176,DEN,{r:[0,x*.42,0],k:.4});k.ball('chest',.009,x*.138,.75,.19,'#dfe3ee',[1,1,.6],{n:6,m:4,k:0});
    for(let i=0;i<9;i++){const a=i/9*2*PI;k.cone('chest',.017,.05,x*(.222+.012*Math.sin(a)),.875+Math.sin(a)*.074,Math.cos(a)*.076,i%2?DEN:'#8fb3c8',{r:[Math.sin(a)*-.4,0,-x*(1.2+.5*rnd(i))],n:4,k:.3})}}
  // patches: a pink skull, a little green one
  k.cut('chest',X.skull(.044),.135,.838,.186,PINK,{r:[-.12,.42,0],k:.4});for(const q of[-1,1])k.box('chest',.014,.015,.01,.135+q*.018,.843,.196-q*.007,INK,{k:0,r:[0,.42,0]});k.cut('chest',X.star(.036,5,.55),-.13,.83,.188,LIME,{r:[-.12,-.42,0],k:.3});for(const q of[-1,1])k.box('chest',.006,.01,.01,-.13+q*.009,.834,.198+q*.003,INK,{k:0});k.cut('chest',X.bolt(.1),0,.8,-.19,PINK,{r:[0,PI,0]});m.tag='';
  // the head: a wide crown and a narrow chin
  const K=k.head({A:.31,B:.315,C:.275,cy:1.3,p:2.3,w:q=>q<0?1-.5*(-q)**1.25:1-.02*q,d:q=>q<0?1-.22*(-q)**1.4:1},(x,y,z)=>z<-.12&&y<1.15?SH2:SK,{nu:36,nv:28});m.bone('mouth','head',0,1.115,.24);
  bigeye(k,.128,1.268,.092,.064,.38,SH2,'#17143a',{low:'#2c2a72'});for(const s of[1,-1]){k.stroke('head',[[.05,1.342],[.11,1.372],[.19,1.376]],t=>.009*(1-t*.6),SH2,{s});k.patch('head',oval(.006,.012,7,-.25),s*.014,1.172,'#2b2738',{rings:1})}
  // the grin
  const G=[[-.092,.024],[-.05,-.022],[0,-.036],[.05,-.022],[.092,.024],[.05,.01],[0,.004],[-.05,.01]];k.stroke('mouth',curve(.106,.034,0,1.142),.012,SH2,{off:.003});k.patch('mouth',G.map(p=>[p[0]*1.06,p[1]*1.25]),0,1.1,'#251f33',{off:.006});for(let i=0;i<8;i++){const a=-.078+i*.0195,y=t=>1.1+.004+.02*(t/.092)**2,l=t=>1.1-.034+.056*(t/.092)**2,b=a+.0175;k.patch('mouth',[[a,l(a)+.002],[b,l(b)+.002],[b,y(b)-.001],[a,y(a)-.001]],0,0,WHITE,{off:.011,rings:1})}
  k.patch('head',oval(.04,.02,10,.5),-.11,1.52,'#ffc4e6',{off:.01,rings:2});k.stroke('head',[[.225,1.47],[.205,1.44],[.222,1.41],[.21,1.385]],.008,SH2,{});
  return own({hat:[1.06,.1],cans:[1.1,1.15],glass:[.02,.014],face:.02})};

// ---------- Wren: the bird with the neon visor ----------
PEOPLE.wren=m=>{const k=kit(m),TOP='#6b37a6',MID='#8b4cc8',LOW='#b45fe6',DARK='#3c2068',CY='#18eef2',MAG='#ff3fd0',LEG='#2a1c46';
  // thin legs, three toes forward and one back
  for(const[s,x]of[['L',1],['R',-1]]){m.tag='';k.cyl('thigh'+s,.03,.28,x*.105,.4,0,LEG,{r1:.05,p:2.2,n:9,k:.8});k.cyl('shin'+s,.026,.25,x*.105,.17,0,LEG,{p:2.2,n:9,k:.8});k.ball('shin'+s,.037,x*.105,.292,0,LEG,[1,1,1],{n:8,m:6,p:2.4});m.tag='feet';for(const a of[-.55,0,.55])k.strand('foot'+s,[[x*.105,.045,.0],[x*.105+Math.sin(a)*.07,.034,Math.cos(a)*.08],[x*.105+Math.sin(a)*.115,.014,Math.cos(a)*.15]],[.028,.025,.01],LEG,{n:7,seg:5,flat:.9,k:.8,out:[0,1,0]});k.strand('foot'+s,[[x*.105,.045,0],[x*.105,.03,-.05],[x*.105,.012,-.085]],[.026,.02,.008],LEG,{n:7,seg:4,flat:.9,k:.8,out:[0,1,0]});m.tag=''}
  // one plump body: the front is cyan, the underside lilac
  const B=headShape({A:.236,B:.35,C:.25,cy:.765,p:2.3,w:q=>q>0?1-.02*q:1.02,d:q=>q>0?1-.1*q:1.04});
  m.tag=(x,y)=>y<.6?'legs':'body';k.put(surf((u,v)=>B.at((u-.5)*2*PI,(v-.5)*PI),36,26),'chest',(x,y,z)=>y<.585?LOW:TOP,{});
  m.tag='body';k.patch('chest',oval(.17,.235,24,0,2.3),0,.82,CY,{front:B.front,off:.012,rings:6});for(let i=0;i<7;i++)k.stroke('chest',curve(.018,.012,-.075+(i%4)*.05+(i>3?.025:0),i>3?.69:.75,5),.007,'#0fb9cc',{front:B.front,off:.02});m.tag='legs';
  k.ball('hips',.19,0,.55,-.005,LOW,[1.16,.8,1.08],{p:2.6,n:18,m:10});
  m.tag='';k.ball('chest',.17,0,.78,0,TOP,[1,1.1,.95],{k:0,n:12,m:8});
  // wings: a rounded shoulder, then three rows of feathers that close to a hand
  for(const[s,x]of[['L',1],['R',-1]]){m.tag='body';k.ball('arm'+s,.085,x*.238,.86,-.005,TOP,[.72,1.35,1.1],{p:2.6,n:14,m:10});for(let i=0;i<3;i++)k.ball('arm'+s,.05,x*(.27+i*.004),.8,-.055+i*.055,i%2?MID:DARK,[.5,1.35,.75],{p:2.4,n:9,m:7,k:.5});m.tag='';k.ball('fore'+s,.066,x*.277,.695,.005,MID,[.72,1.55,1.05],{p:2.6,n:12,m:9});for(let i=0;i<4;i++)k.ball('fore'+s,.036,x*(.288-i*.002),.6-Math.abs(i-1.2)*.014,-.055+i*.037,i%2?DARK:TOP,[.55,1.9,.72],{p:2.4,n:8,m:8,k:.6})}
  // the tail stands up behind, barred
  for(const[on,y0,y1]of[['t1',0,.5],['t2',.45,1]])k.strand(on,[0,.5,1].map(t=>{const f=lerp(y0,y1,t);return[0,lerp(.58,1.14,f**1.15),-.17-.32*Math.sin(f*1.3)]}),on==='t1'?[.075,.08,.088]:[.086,.098,.08],on==='t1'?f=>f%.5<.24?DARK:MID:f=>f%.5<.24?MID:DARK,{n:12,seg:10,flat:.42,out:[0,.5,-1],k:1});
  // head
  const K=k.head({A:.262,B:.235,C:.25,cy:1.215,p:2.4,w:q=>q<0?1.02-.1*q*q:1},(x,y,z)=>y<1.1&&z>.05?CY:y>1.36&&z>-.05?'#7c44b8':TOP,{});
  k.ball('chest',.215,0,1.0,.0,(x,y,z)=>z>.07?CY:TOP,[1.08,.62,1.02],{p:2.3,n:20,m:10,k:.6});
  m.bone('mouth','head',0,1.13,.24);k.strand('head',[[0,1.18,.19],[0,1.182,.29],[0,1.172,.38],[0,1.152,.465]],[.07,.056,.034,.004],'#2c1c4a',{n:10,seg:9,flat:.62,out:[0,1,0],k:.9});k.strand('mouth',[[0,1.145,.19],[0,1.142,.28],[0,1.138,.37]],[.055,.042,.004],'#1a1030',{n:10,seg:7,flat:.4,out:[0,1,0],k:.6});
  // eyes for when the visor is off
  for(const s of[1,-1]){k.patch('eyes',oval(.036,.046,14),s*.112,1.29,INK,{off:.004});k.gleam(s*.112+.01,1.306,.012);k.patch('eyes',oval(.012,.01,7),s*.112-.012,1.271,MAG,{off:.016,rings:1,k:-1})}
  // the visor
  m.tag='glasses';const wrap=(y0,y1,a,t,c,q)=>k.put(surf((u,v)=>{const th=(u-.5)*2*a,y=lerp(y0,y1,v),ph=Math.asin(Math.max(-.95,Math.min(.95,(y-1.215)/.262)));return K.at(th,ph,t)},q.nu||26,q.nv||4),'head',c,q);
  wrap(1.265,1.312,PI,.012,DARK,{k:.7,nu:34,nv:2});wrap(1.212,1.372,1.12,.034,CY,{k:.9});wrap(1.236,1.35,1.02,.044,(x,y)=>y>1.312?'#ff6ad8':MAG,{k:-1,nv:6});wrap(1.25,1.275,.62,.05,'#ff9a86',{k:-1,nv:2});
  k.cut('head',[[-.02,-.036],[.014,-.036],[.044,.036],[.01,.036]],.1,1.3,.297,'#ffd3f4',{r:[0,.35,0],k:-1,d:.004});for(const s of[1,-1])k.box('head',.03,.075,.06,s*.283,1.29,.07,CY,{r:[0,s*.25,0],k:.7});m.tag='';
  return own({hat:[.98,-.01],glass:[.045,.0],face:.004,neck:1.45,back:.06})};

// ---------- Algen: a hooded cloak with the night sky inside ----------
PEOPLE.algen=m=>{const k=kit(m),CL='#4b4c62',CL2='#5d5f78',DK='#2f3044',VOID='#07060f',LAV='#a9a2ff',HAND='#242a5e',HAND2='#8793f2';
  k.limbs({arm:CL,ra:.076,rf:.08,hand:HAND,rh:.052,leg:'#23243a',shoe:'#1c1d30',sole:'#0f1020'});k.hips('#23243a');
  m.tag=(x,y)=>y<.57?'skirt':'body';k.shell('chest',[[.99,.1],[.95,.17],[.88,.205],[.78,.216],[.66,.22],[.57,.226],[.45,.246],[.3,.27],[.15,.29],[.045,.3]],-PI,PI,(x,y,z)=>Math.abs(x)<.014&&z>0?DK:Math.sin(Math.atan2(x,z)*9)>.82&&y<.6?DK:CL,{w:(x,y)=>y>.57?[['chest',1]]:robeW(x,y),nu:44,wave:.014,folds:9});m.tag='body';
  for(const[s,x]of[['L',1],['R',-1]]){k.ring('fore'+s,.078,.014,x*.279,.612,.012,CL2,{k:.7});k.ring('fore'+s,.05,.026,x*.28,.606,.012,VOID,{k:0});m.tag='';for(let i=0;i<3;i++)k.ball('fore'+s,.016,x*(.268+i*.018),.545,.05,HAND2,[1,1.3,.8],{n:6,m:5,k:.2});m.tag='body'}
  // the cape over the shoulders and the cords
  k.put(surf((u,v)=>{const a=(u-.5)*2*PI,q=(Math.abs(Math.sin(a))**3+Math.abs(Math.cos(a))**3)**(-1/3),t=1-v,r=lerp(.17,.285,ss(0,1,t))+.006*Math.sin(a*9)*t,y=1.06-t*(.17+.03*Math.cos(a));return V(Math.sin(a)*q*r*1.03,y,Math.cos(a)*q*r*.9)},36,7),'chest',(x,y,z)=>y<.905&&y>.885?DK:CL);
  for(const x of[1,-1]){k.strand('chest',[[x*.05,.985,.23],[x*.062,.9,.262],[x*.055,.78,.24]],[.009,.009,.009],'#e8e6f4',{n:6,seg:6,flat:1,k:.4});k.cyl('chest',.014,.035,x*.055,.765,.238,LAV,{n:7,k:.4})}m.tag='';
  // the hood. The face is a hole full of stars
  const HD=k.face({A:.305,B:.325,C:.285,cy:1.285,p:2.35,w:q=>q<0?1-.13*q*q:1-.03*q}),F=HD.front,hole=oval(.2,.262,30,0,2.3).map(([x,y])=>[x*(y<0?1-.42*(-y/.262)**2.2:1),y]);
  m.tag='head';k.put(surf((u,v)=>HD.at((u-.5)*2*PI,(v-.5)*PI,.006*Math.sin((u-.5)*26)*Math.cos((v-.5)*PI)),40,28),'head',(x,y,z)=>z<-.05&&Math.abs(x)<.012?DK:CL,{});m.tag='';
  // what is left when a hat takes the hood away: a dark head
  k.put(surf((u,v)=>HD.at((u-.5)*2*PI,(v-.5)*PI,-.03),24,18),'head',(x,y,z)=>z>.0?VOID:'#14132a',{k:0});
  k.patch('head',hole,0,1.25,VOID,{off:0.018,rings:6});
  const rim=hole.map(([x,y])=>[x*1.03,1.25+y*1.02,F(x*1.03,1.25+y*1.02)+.004]);rim.push(rim[0]);m.tag='head';k.strand('head',rim,[.03,.03],(f)=>f>.02&&f<.48?CL2:DK,{n:8,seg:44,flat:1,k:.9,out:[0,0,1]});m.tag='';
  // drifts of blue, stars and small crosses
  for(const[x,y,r]of[[-.03,1.42,.05],[.075,1.1,.05],[-.1,1.13,.035]]){k.patch('head',oval(r,r*.8,12),x,y,'#0f1138',{off:0.022});k.patch('head',oval(r*.55,r*.45,10),x,y,'#1b2060',{off:.01})}
  const plus=(x,y,r,c)=>{for(const q of[0,1])k.patch('head',q?oval(r,r*.2,4):oval(r*.2,r,4),x,y,c,{off:0.028,rings:1,k:-1})};plus(-.075,1.43,.026,WHITE);plus(.09,1.44,.02,WHITE);plus(.0,1.395,.018,'#6f8cff');plus(.125,1.155,.017,'#e6e4ff');plus(-.12,1.14,.015,'#6f8cff');plus(.0,1.035,.018,'#6f8cff');plus(-.05,1.09,.012,'#4a55c8');
  for(const[x,y]of[[.045,1.46],[.13,1.42],[-.02,1.475],[-.14,1.37],[.15,1.33],[-.02,1.31],[.09,1.075],[-.09,1.07],[.04,1.13],[-.15,1.2]])k.patch('head',oval(.005,.005,4),x,y,'#cfd4ff',{off:0.026,rings:1,k:-1});
  m.bone('mouth','head',0,1.115,.27);for(const s of[1,-1]){k.patch('eyes',oval(.069,.08,20,0,2.3),s*.1,1.262,'#5a45c8',{off:0.026,k:-1});k.patch('eyes',oval(.061,.072,20,0,2.3),s*.1,1.262,'#c9beff',{off:0.030,k:-1,dome:.006});k.patch('eyes',oval(.045,.056,18,0,2.3),s*.1,1.265,WHITE,{off:0.038,k:-1,dome:.004})}
  k.patch('mouth',oval(.036,.006,8,0,4),0,1.126,'#6d64c8',{off:0.028,k:-1,rings:1});
  return own({hat:[1,.09],cans:[1.08,1.1],glass:[.015,.03],face:.035,neck:1.45,back:.05})};

// ---------- Gano: the sprout that lives in a beaker ----------
PEOPLE.gano=m=>{const k=kit(m),G='#6f9c3a',G2='#8dbb48',GD='#4c7430',LEAF='#4fa23c',LEAF2='#7ccb52',RIB='#2f6a30',GL='#2f9c98',GL2='#7fe0d2',DEEP='#1b6670',BRASS='#c98a35';
  k.limbs({arm:G,ra:.042,rf:.04,hand:G2,rh:.052,leg:G,rl:.078,rs:.07});for(const[s,x]of[['L',1],['R',-1]]){m.tag='feet';k.ball('foot'+s,.088,x*.108,.062,.035,(a,y)=>y<.03?GD:G,[.95,.72,1.4],{n:14,m:9,p:3});m.tag=''}
  k.hips(G,.165);m.tag='';k.lathe('chest',[[.15,-.18],[.165,0],[.15,.12],[.1,.22]],.75,G);
  // the beaker: thick glass, a drink inside, lines to measure by, his name on it
  m.tag='body';k.put(surf((u,v)=>{const R=[[.5,.0],[.5,.185],[.515,.205],[.7,.208],[.86,.21],[.94,.216],[.965,.252],[.985,.252],[.985,.2],[.95,.19]],t=v*(R.length-1),i=Math.min(R.length-2,Math.floor(t)),f=t-i,y=lerp(R[i][0],R[i+1][0],f),r=lerp(R[i][1],R[i+1][1],f),a=(u-.5)*2*PI,q=(Math.abs(Math.sin(a))**3.4+Math.abs(Math.cos(a))**3.4)**(-1/3.4);return V(Math.sin(a)*q*r*1.04,y,Math.cos(a)*q*r*.9)},32,18),'chest',(x,y,z)=>y>.945?GL2:y>.835?DEEP:y>.815?GL2:GL,{k:1.1});
  for(let i=0;i<6;i++)k.box('chest',i%2?.028:.046,.008,.006,.158-(i%2?0:.009),.6+i*.052,.171,'#d6fff6',{r:[0,.35,0],k:-1});k.box('chest',.016,.2,.006,-.17,.72,.165,'#b9f5ea',{r:[0,-.45,0],k:-1});for(const[x,y]of[[-.09,.87],[.05,.88],[.1,.86]])k.ball('chest',.011,x,y,.19,GL2,[1,1,.6],{n:6,m:5,k:0});
  k.box('chest',.25,.095,.03,0,.625,.186,'#a78be0',{k:.7});k.box('chest',.228,.072,.03,0,.625,.19,'#1d1748',{k:0});letters(k,'chest','GANO',0,.625,.2065,.0112,'#39d8ff');
  // a leaf that hangs over the edge
  const leaf=(on,x,y,z,l,w,r,q={})=>{const P=[...Array(9)].map((_,i)=>{const t=i/8;return[Math.sin(t*PI)**.8*w*(1-.25*t),t*l]}),L=[...P.map(p=>[p[0],p[1]]),...P.slice(1,-1).reverse().map(p=>[-p[0],p[1]])];k.put(surf((u,v)=>{const t=v,h=Math.sin(Math.min(1,t)*PI)**.75*w*(1-.3*t),a=(u-.5)*2;return V(a*h,t*l,-.35*l*(q.bend||0)*t*t+Math.abs(a)*h*.28)},8,9),on,(X0,Y0,Z0)=>q.c||LEAF,{x,y,z,r,k:.9});k.put(surf((u,v)=>{const t=v,h=Math.sin(Math.min(1,t)*PI)**.75*w*(1-.3*t),a=(.5-u)*2;return V(a*h,t*l,-.35*l*(q.bend||0)*t*t+Math.abs(a)*h*.28-.012)},8,9),on,LEAF2,{x,y,z,r,k:0});k.strand(on,[[0,0,0],[0,l*.5,-.09*l*(q.bend||0)],[0,l*.94,-.31*l*(q.bend||0)]],[.012,.009,.003],q.rib||LEAF2,{x,y,z,r,n:5,seg:6,k:0,flat:1})};
  const strand0=k.strand;k.strand=(on,pts,rs,c,q={})=>q.x===undefined&&q.r===undefined?strand0(on,pts,rs,c,q):k.put(tube(pts,rs,q),on,c,q);const leafR=leaf;
  leafR('chest',-.17,.95,.16,.2,.055,[2.7,.3,.35],{bend:-.3});m.tag='';
  // small leaves on the arms
  for(const[s,x]of[['L',1],['R',-1]])leafR('fore'+s,x*.3,.7,-.02,.1,.03,[-.3,0,-x*1.0]);
  // a round knobbly head
  const bump=(th,ph)=>.006*Math.sin(th*9)*Math.sin(ph*11)*Math.cos(ph);const K=k.face({A:.3,B:.28,C:.28,cy:1.235,p:2.2,w:q=>q<0?1.02:1-.05*q});k.put(surf((u,v)=>{const th=(u-.5)*2*PI,ph=(v-.5)*PI;return K.at(th,ph,bump(th,ph))},40,28),'head',(x,y,z)=>y>1.4&&x<.05?G2:y<1.06&&x>.02?GD:G,{});
  for(let i=0;i<34;i++){const x=(rnd(i)-.5)*.5,y=1.02+rnd(i+50)*.42;if(Math.abs(Math.abs(x)-.12)<.08&&Math.abs(y-1.25)<.1||Math.abs(x)<.06&&y<1.16||y>1.37)continue;k.patch('head',oval(.017,.006,6),x,y,i%3?GD:G2,{off:.009,rings:1})}
  // eyes, brows, cheeks, a surprised little mouth
  m.bone('mouth','head',0,1.1,.26);for(const s of[1,-1]){const x=s*.122,y=1.248;k.patch('eyes',oval(.064,.076,18,0,2.8),x,y,INK,{off:.007});k.patch('eyes',oval(.056,.068,18,0,2.8),x,y,'#fbf3dc',{off:.011});k.patch('eyes',oval(.041,.053,16,0,2.6),x-s*.004,y,'#e8a02c',{off:.016});k.patch('eyes',oval(.023,.034,14,0,2.6),x-s*.004,y,'#2a1410',{off:.021});k.gleam(x+.014,y+.03,.013,{off:.028});m.tag='brows';k.stroke('head',curve(.05,-.018,s*.12,1.352),.013,'#2f4a22',{off:.01});m.tag='';k.patch('head',oval(.036,.016,10,0,4),s*.21,1.142,'#f08a8a',{off:.012})}
  k.patch('mouth',oval(.025,.028,12,0,3),0,1.108,'#2a1420',{off:.01});k.patch('mouth',oval(.014,.012,8),0,1.098,'#f0747e',{off:.015,rings:1});
  // brass goggles pushed up to where the leaves start
  m.tag='head';k.put(surf((u,v)=>{const a=(u-.5)*2*PI;return K.at(a,.66+(v-.5)*.13,.014)},32,2),'head','#8a5a2c',{k:.8});for(const x of[1,-1]){const P=[x*.115,1.418,.225];k.cyl('head',.072,.06,...P,BRASS,{r:[H-.42,x*.2,0],r1:.066,n:14,p:2});k.cyl('head',.054,.064,...P,'#5f3716',{r:[H-.42,x*.2,0],n:14,p:2,k:0});k.cyl('head',.048,.07,...P,'#2a8f9a',{r:[H-.42,x*.2,0],n:14,p:2,k:0});k.put(new THREE.CircleGeometry(.015,7),'head','#c8fff4',{x:P[0]-.012,y:P[1]+.03,z:P[2]+.03,r:[-.42,x*.2,0],k:-1})}k.cyl('head',.013,.09,0,1.428,.245,BRASS,{r:[0,0,H],n:7,k:.5});
  // five pointed leaves; the outer ones twitch like ears
  leafR('head',0,1.47,0,.33,.066,[.05,0,0],{c:LEAF2,rib:RIB,bend:.4});for(const[e,x]of[['earL',1],['earR',-1]]){leafR(e,x*.08,1.45,.01,.33,.062,[.12,0,-x*.62],{bend:.4,c:LEAF,rib:LEAF2});leafR(e,x*.16,1.415,.03,.28,.054,[.2,0,-x*1.32],{bend:.6,c:LEAF2,rib:RIB})}for(const x of[1,-1])leafR('head',x*.06,1.45,-.1,.24,.055,[-.7,0,-x*.5],{bend:.3,c:LEAF});m.tag='';
  return own({hat:[1.05,.04],cans:[1.06,1.02],glass:[0,.03],face:.03,neck:1.35,back:.02})};

// what she is built on: her face is made like everybody's in the passport
const NEVA='me:sk5.fs1.es1.ec3.ez1.la2.bw2.ns9.nz0.mo5.er1.hs0.bd0.ts4.tc0.ps0.pc0.sc0';
// ---------- Neva: braids up high, black holographic bomber, gold hoop ----------
PEOPLE.neva=m=>{const BLK='#17161f',BLK2='#2a2938',TEAL='#00e0c6',MAG='#ff3d9a',GOLD='#f5c542',HAIR='#1d171f',HAIR2='#30262f';
  m.who=NEVA;const add=m.add;m.add=(...a)=>{if(m.tag!=='legs'&&m.tag!=='feet')add(...a)};const base=PEOPLE.me(m);m.add=add;m.who='neva';const k=kit(m),K=k.face({A:.275,B:.2475,C:.253,cy:1.225,p:3.5,w:q=>q<0?.97-.1*q*q:.975});
  // wide cropped cargos with teal stitching, chunky boots
  for(const[s,x]of[['L',1],['R',-1]]){m.tag='legs';k.cyl('thigh'+s,.098,.31,x*.107,.43,0,BLK,{r1:.094});k.cyl('shin'+s,.094,.2,x*.108,.245,0,BLK,{r1:.099});k.ring('shin'+s,.086,.014,x*.108,.15,0,BLK2,{k:.7});k.box('thigh'+s,.03,.115,.11,x*.205,.375,.005,BLK2,{k:.7});k.box('thigh'+s,.034,.03,.116,x*.206,.425,.005,BLK,{k:.5});for(const z of[.05,-.045])k.box('thigh'+s,.004,.1,.005,x*.221,.365,z,TEAL,{k:-1});k.box('thigh'+s,.004,.25,.005,x*.16,.42,.09,TEAL,{k:-1});
    m.tag='feet';k.ball('foot'+s,.096,x*.108,.082,.038,(a,y)=>y<.045?'#0c0b11':BLK2,[.95,.86,1.5],{n:16,m:10,p:5});k.cyl('shin'+s,.078,.12,x*.107,.14,0,BLK2,{k:.8});for(let i=0;i<3;i++)for(const q of[1,-1])k.ball('foot'+s,.008,x*.108+q*.025,.128-i*.012+.02,.1+i*.02-.012,GOLD,[1,1,1],{n:5,m:4,k:0});m.tag=''}
  // the hoodie tied round the waist
  m.tag='body';k.shell('hips',[[.625,.2],[.6,.215],[.55,.222],[.45,.235],[.37,.238]],1.15,2*PI-1.15,'#24222d',{lining:BLK,w:(x,y)=>robeW(x,Math.max(y,.41)),nu:22});k.ring('hips',.2,.028,0,.605,0,'#2c2a37',{s:[1.06,.9,1]});for(const x of[1,-1])k.strand('hips',[[x*.02,.61,.2],[x*.05,.54,.225],[x*.06,.44,.215]],[.03,.034,.028],'#2c2a37',{n:8,seg:6,flat:.6,k:.8});k.ball('hips',.035,0,.605,.208,'#34313f',[1.2,1,.8],{k:.7});
  // the bomber, worn open, with a sheen that runs from teal to magenta
  const holo=(x,y,z)=>{const q=Math.sin(y*26+x*9+z*5);return q>0?mix(BLK,'#1f5f70',q**6*.6):mix(BLK,'#5e2454',(-q)**6*.6)};
  k.shell('chest',[[.97,.115],[.945,.17],[.9,.205],[.82,.226],[.72,.235],[.66,.232],[.635,.215]],.6,2*PI-.6,holo,{lining:TEAL,nu:34,nv:16});k.ring('chest',.205,.022,0,.635,-.012,BLK2,{s:[1.06,.86,1.2],arc:1,k:.5});
  for(const x of[1,-1]){k.strand('chest',[[x*.085,.975,.105],[x*.118,.9,.185],[x*.14,.8,.2],[x*.14,.69,.195]],[.02,.026,.024,.018],TEAL,{n:7,seg:9,flat:.5,k:.7,out:[0,0,1]});for(let i=0;i<3;i++)k.ball('chest',.009,x*.168,.87-i*.085,.192,i===1&&x<0?MAG:GOLD,[1,1,.6],{n:6,m:4,k:0})}
  k.put(new THREE.TorusGeometry(.12,.03,7,18,4.6),'chest',BLK2,{y:.98,z:-.01,r:[H-.12,0,-H-.75+PI*.0],s:[1.05,1,1.2],k:.8});
  for(const[s,x]of[['L',1],['R',-1]]){k.ball('arm'+s,.088,x*.232,.86,0,holo,[1,1.25,1.05],{p:3,n:14,m:12});k.ball('arm'+s,.08,x*.262,.76,0,holo,[1,1,1],{p:3,n:12,m:9});k.cyl('fore'+s,.083,.19,x*.279,.715,.008,holo);k.ring('fore'+s,.056,.022,x*.28,.632,.012,BLK2,{k:.7});m.tag='';k.ball('fore'+s,.055,x*.283,.592,.015,'#121118',[1.03,.7,1.04],{p:4.5,n:12,m:8,k:.7});m.tag='body'}
  // gold: a chain at the neck, the zip pull, and one heavy hoop in the left ear
  m.tag='body';k.strand('chest',[[-.085,.965,.1],[-.06,.9,.176],[0,.855,.192],[.06,.9,.176],[.085,.965,.1]],[.009,.009,.009,.009,.009],GOLD,{n:5,seg:22,flat:1,k:.35,knots:1,out:[0,0,1]});m.tag='lobes';k.hoop('head',.055,.0115,.298,1.115,.01,GOLD,{r:[0,.45,0],n:18,m:7,k:.5});m.tag='';
  // the scar through the left eyebrow
  k.stroke('head',[[.142,1.378],[.15,1.34],[.146,1.3]],.012,'#c08a6a',{off:.03});
  // hair: braids swept up from the whole hairline into one high ponytail
  const T=(x,y)=>y>1.345?'head':'hairlow',top=[0,1.535,-.12],line0=th=>{const a=Math.abs(th);return a<.95?.56:a<1.45?lerp(.5,.14,ss(.95,1.35,a)):lerp(.14,-.42,ss(1.5,2.1,a))};m.tag=T;
  k.put(surf((u,v)=>{const th=(u-.5)*2*PI,ph=lerp(line0(th),H,v);return K.at(th,ph,-.008+.022*ss(0,.12,v))},36,12),'head',HAIR,{k:.7});
  for(let i=0;i<17;i++){const th=(i+.5)/17*2*PI-PI,p0=line0(th),P=[];for(let j=0;j<=4;j++){const f=j/4,q=K.at(th*(1-.0*f),lerp(p0+.03,1.25,f),.024);P.push([lerp(q.x,top[0],f**3),lerp(q.y,top[1],f**3),lerp(q.z,top[2],f**3)])}k.strand('head',P,[.014,.025,.026,.024,.02],i%2?HAIR:HAIR2,{n:5,seg:14,flat:.85,knots:1,k:.45,out:[0,1,.01]})}
  k.ball('head',.07,0,1.555,-.13,HAIR,[1.1,.95,1.1],{p:2.4,k:.8});for(const[y,c]of[[1.535,HAIR2],[1.57,'#120e14']])k.ring('head',.068,.02,0,y,-.13,c,{k:.6,r:[H-.35,0,0]});k.ring('head',.06,.012,0,1.6,-.15,GOLD,{k:.4,r:[H-.4,0,0]});
  m.tag=(x,y)=>'head';for(let i=0;i<15;i++){const a=(i-7)*.155,r=.8+.2*rnd(i),l=.7+.13*rnd(i+9),x=Math.sin(a),d=i%2?.05:0;k.strand('head',[[x*.03,1.6,-.15],[x*.1,1.665-Math.abs(a)*.03,-.2-d*.5],[x*.175*r,1.55,-.31-d],[x*.2*r,1.25,-.335-d],[x*.185*r,l+.12,-.315-d],[x*.17*r,l,-.3-d]],[.018,.024,.025,.024,.022,.012],i===10?TEAL:i%2?HAIR:HAIR2,{n:4,seg:16,flat:.95,knots:1,k:.5,out:[0,.2,-1]});if(i%4===1)k.ball('head',.027,x*.185*r,l+.12,-.315-d,GOLD,[1,.8,1],{n:7,m:5,k:.3})}
  // loose curls at the temples, one of them teal
  m.tag=T;for(const[x0,to,c,w]of[[.2,1.02,TEAL,.02],[.235,1.06,HAIR,.018],[-.21,1.03,HAIR,.02],[-.242,1.1,HAIR2,.016]]){const s=Math.sign(x0),P=[...Array(7)].map((_,j)=>{const f=j/6,y=lerp(1.42,to,f);return[x0+s*(.03*Math.sin(f*3)+.016*Math.sin(f*13)),y,lerp(.2,.225,Math.sin(f*3))+.012*Math.cos(f*13)-(Math.abs(x0)-.2)*1.2]});k.strand('head',P,[.012,w*1.1,w*1.1,w,.004],c,{n:6,seg:18,flat:.7,k:.6})}
  k.strand('head',[[.02,1.475,.12],[.07,1.47,.2],[.15,1.44,.235],[.205,1.39,.2]],[.01,.022,.024,.014],TEAL,{n:6,seg:10,flat:.5,k:.5});m.tag='';
  return{...base,own:true,over:1.08}};

// ---------- Mila: the stargazer, with constellations for freckles ----------
PEOPLE.mila=m=>{const k=kit(m),SK='#a184d2',SK2='#8468bb',BL='#c27fc0',COAT='#4d2a94',COAT2='#371d70',SLV='#77757f',RIB='#5d5a68',GOLD='#f0bd4c',GLOW='#ffe6a0',PANT='#33313c',PANT2='#24222c',TOPC='#5b3aa0';
  k.limbs({arm:SLV,ra:.078,rf:.074,hand:SK,rh:.05,leg:PANT,rl:.092,rs:.088,shoe:'#4a2c86',sole:'#17141f'});k.hips(PANT,.175);
  for(const[s,x]of[['L',1],['R',-1]]){m.tag='legs';k.ring('shin'+s,.078,.016,x*.105,.125,0,PANT2,{k:.7});k.box('thigh'+s,.028,.11,.11,x*.198,.36,.005,'#3e3b48',{k:.7});k.box('thigh'+s,.032,.03,.115,x*.199,.41,.005,PANT2,{k:.5});m.tag='feet';k.box('foot'+s,.075,.018,.06,x*.108,.128,.075,'#b08af0',{r:[.32,0,0],k:.3});k.box('foot'+s,.07,.018,.04,x*.108,.108,.12,'#b08af0',{r:[.5,0,0],k:.3});k.ball('foot'+s,.075,x*.108,.06,.105,'#221d2e',[1.05,.62,1],{p:4,k:.5});m.tag='body';k.ring('fore'+s,.05,.02,x*.28,.628,.012,COAT,{k:.7});k.ring('fore'+s,.052,.008,x*.28,.64,.012,'#a5a2b2',{k:.0});m.tag='';k.ring('fore'+s,.05,.009,x*.282,.598,.014,GOLD,{k:.4});k.ball('fore'+s,.012,x*.283,.585,.066,GLOW,[1,1,.7],{n:6,m:5,k:0});m.tag=''}
  // a slim neck, a cropped top, and a belt with a star
  k.lathe('chest',[[.15,-.19],[.158,-.12],[.165,.03],[.15,.13],[.1,.2],[.058,.235],[.05,.3],[.056,.4]],.75,(x,y)=>y>.645&&y<.875?TOPC:SK,{p:3,k:.8});m.tag='legs';k.ring('hips',.186,.02,0,.6,0,'#17141f',{s:[1.06,.88,1.1]});for(let i=-3;i<=3;i++)if(i)k.ball('hips',.009,i*.045,.6,.186-Math.abs(i)**2*.004,GOLD,[1,1,.6],{n:5,m:4,k:0});k.cut('hips',X.star(.047,5,.46),0,.598,.196,GOLD,{k:.6,d:.022});k.strand('hips',[[.07,.59,.185],[.115,.5,.19],[.165,.585,.15]],[.007,.007,.007],GOLD,{n:5,seg:12,knots:1,flat:1,k:.2});
  // the varsity jacket
  m.tag='body';k.shell('chest',[[.965,.1],[.945,.16],[.9,.202],[.82,.222],[.72,.228],[.65,.222]],.42,2*PI-.42,COAT,{lining:COAT2,nu:32});k.shell('chest',[[.66,.226],[.645,.232],[.61,.222]],.42,2*PI-.42,(x,y)=>y>.63&&y<.64?'#a5a2b2':COAT2,{nu:32,nv:6,k:.8});k.put(new THREE.TorusGeometry(.105,.026,7,20,4.9),'chest',RIB,{y:.968,z:0,r:[H-.16,0,H+.69],s:[1.08,1,1.3],k:.8});
  for(const x of[1,-1]){k.box('chest',.014,.3,.012,x*.099,.79,.192,COAT2,{r:[-.05,x*.25,0],k:.2});for(let i=0;i<4;i++)k.ball('chest',.0105,x*.112,.9-i*.078,.198-(i===0?.014:0),x>0?'#b8b5c4':GOLD,[1,1,.6],{n:7,m:4,k:.2})}
  const badge=(x,y,z,ry)=>k.cut('chest',X.star(.013,4,.35),x,y,z,GLOW,{r:[0,ry,0],k:-1,d:.006}),moon=(r)=>{const P=[];for(let i=0;i<=10;i++){const a=.7+i/10*(2*PI-1.4);P.push([Math.cos(a)*r,Math.sin(a)*r])}for(let i=0;i<=8;i++){const a=2*PI-1.0-i/8*(2*PI-2.0);P.push([r*.32+Math.cos(a)*r*.72,Math.sin(a)*r*.72])}return P};
  k.cut('chest',moon(.03),-.165,.845,.19,GOLD,{r:[0,-.5,0],k:.2,d:.01});badge(-.128,.875,.2,-.4);badge(-.14,.81,.206,-.4);k.cut('chest',[[-.032,.032],[0,.026],[.032,.032],[.03,-.012],[0,-.04],[-.03,-.012]].reverse(),.165,.845,.188,GOLD,{r:[0,.5,0],k:.2,d:.008});k.cut('chest',[[-.023,.023],[0,.018],[.023,.023],[.021,-.009],[0,-.029],[-.021,-.009]].reverse(),.166,.845,.191,COAT,{r:[0,.5,0],k:0,d:.01});badge(.164,.846,.199,.5);
  {const S=[[-.1,.88],[-.045,.905],[.02,.88],[.085,.9],[.1,.82],[.04,.775],[-.03,.8],[-.09,.76]],z=-.2;S.forEach((p,i)=>{k.cut('chest',X.star(i%3?.012:.018,4,.35),p[0],p[1],z,GLOW,{r:[0,PI,0],k:-1,d:.008});const q=S[(i+1)%S.length],l=Math.hypot(q[0]-p[0],q[1]-p[1]);k.box('chest',l,.0035,.004,(p[0]+q[0])/2,(p[1]+q[1])/2,z,GOLD,{r:[0,0,Math.atan2(q[1]-p[1],q[0]-p[0])],k:-1})})}
  for(const[s,x]of[['L',1],['R',-1]]){k.ball('arm'+s,.086,x*.23,.865,0,SLV,[1,1.2,1.02],{p:3,n:14,m:10});k.ball('fore'+s,.08,x*.279,.69,.01,SLV,[1,.95,1],{p:3,n:12,m:9})}m.tag='';
  // three necklaces; the longest holds a moon
  m.tag='body';  for(const[w,y,r]of[[.05,.955,.007],[.062,.925,.008],[.07,.865,.0055]])k.strand('chest',[[-w,.995,.03],[-w*.85,y+.02,.105+(1-y)*.5],[0,y-.012,.13+(1-y)*.42],[w*.85,y+.02,.105+(1-y)*.5],[w,.995,.03]],[r,r,r,r,r],GOLD,{n:5,seg:18,flat:1,k:.25,knots:1,out:[0,0,1]});k.cut('chest',moon(.034),0,.83,.196,GOLD,{r:[0,0,.6],k:.4,d:.014});m.tag='';
  // the head
  const K=k.head({A:.268,B:.268,C:.258,cy:1.285,p:2.25,w:q=>q<0?1-.24*(-q)**1.7:1,d:q=>q<0?1-.12*q*q:1},(x,y,z)=>SK,{nu:38,nv:28});
  for(const s of[1,-1]){k.patch('head',oval(.07,.042,14),s*.165,1.17,mix(SK,BL,.45),{off:.002,rings:2});k.patch('head',oval(.045,.026,12),s*.17,1.165,mix(SK,BL,.85),{off:.0035,rings:2});
    const x=.112,y=1.262,w=.074,h=.075;k.patch('head',oval(w*1.16,h*1.16,20),s*x,y+.004,SK2,{off:.003});k.patch('eyes',oval(w,h,20,0,2.2),s*x,y,'#f4f0fb',{off:.007,dome:.006});k.patch('eyes',oval(.051,.058,18),s*(x-.008),y-.004,'#5c2bb0',{off:.015});k.patch('eyes',oval(.041,.044,16),s*(x-.008),y-.013,'#8f55ea',{off:.019});k.patch('eyes',oval(.026,.031,14),s*(x-.008),y-.002,'#120a24',{off:.023});k.gleam(s*(x-.008)+.018,y+.024,.014,{off:.03});k.patch('eyes',oval(.006,.006,6),s*(x-.008)-.018,y-.028,'#e6d6ff',{off:.028,rings:1,k:-1});
    k.stroke('eyes',[[x-w,y+.008],[x-w*.62,y+h*.78],[x,y+h*1.02],[x+w*.68,y+h*.72],[x+w*1.02,y+.012]],t=>.012+.006*t,'#241436',{s,off:.017});for(const[a,b]of[[.55,.35],[.8,.32],[1,.2]])k.stroke('eyes',[[x+w*a*.9,y+h*(1-a*.72)],[x+w*(a*.9+.36),y+h*(1-a*.72+b+.1)]],t=>.012*(1-t*.8),'#241436',{s,off:.018})}
  k.ball('head',.025,0,1.17,K.front(0,1.17)+.004,'#c58fd0',[1.05,.85,.8],{p:2.3,k:.3});m.bone('mouth','head',0,1.115,.24);
  k.patch('mouth',[[-.03,.0],[0,-.017],[.03,.0],[0,.002]],0,1.1,'#d58bb8',{off:.005,rings:1});k.stroke('mouth',curve(.056,.022,0,1.118),.0095,'#4a2358',{off:.008});
  // golden freckles, joined up like the sky
  const S1=[[-.18,1.42,1],[-.115,1.455,2],[-.05,1.42,1],[0,1.462,2],[.055,1.425,1],[.12,1.46,2],[.185,1.41,1],[-.09,1.385,1],[.01,1.375,2],[.0,1.315,1],[.1,1.388,1]],L1=[[0,1],[1,2],[2,3],[3,4],[4,5],[5,6],[2,7],[2,8],[8,9],[4,8],[4,10]],star=(x,y,r)=>k.patch('head',r>1?X.star(.021,4,.36):oval(.0068,.0068,6),x,y,GLOW,{off:.012,rings:1,k:-1});for(const[a,b]of L1){const p=S1[a],q=S1[b];k.stroke('head',[0,.5,1].map(t=>[lerp(p[0],q[0],t),lerp(p[1],q[1],t)]),.0042,'#e9c070',{off:.007,k:-1})}for(const p of S1)star(...p);
  for(const s of[1,-1]){const P=[[.075,1.165,1],[.12,1.15,2],[.165,1.178,1],[.2,1.155,1],[.15,1.118,1]];for(let i=0;i<4;i++)k.stroke('head',[P[i],P[i+1]],.0036,'#e9c070',{s,off:.008,k:-1});for(const p of P)star(s*p[0],p[1],p[2]===2?1.6:1)}for(let i=0;i<16;i++)k.patch('head',oval(.0034,.0034,4),(rnd(i)-.5)*.4,1.39+rnd(i+30)*.12,'#fff1c4',{off:.011,rings:1,k:-1});
  // hoops with a star
  m.tag='lobes';for(const x of[1,-1]){k.ball('head',.02,x*.255,1.2,.0,SK,[.7,1.1,.9],{n:8,m:6,k:.6});k.hoop('head',.034,.007,x*.262,1.152,.0,GOLD,{r:[0,x*.5,0],n:14,k:.5});k.cut('head',X.star(.032,5,.46),x*.264,1.09,.0,GOLD,{r:[0,x*.35,0],k:.5,d:.012})}m.tag='';
  return own({hat:[1,.07],cans:[1,1.08],glass:[.015,.03],face:.028})};

// ---------- Millie: dark bob with a green clip, a field jacket with glowing seams, a radio and headphones ----------
const MILLIE='me:sk#b8754c.fs1.es1.ec1.ez1.la3.bw0.ns1.nz0.mo5.lc#a8503f.er0.hs0.hc#231a18.bd0.ts4.tc#1d1f30.ps0.pc0.sc0';
PEOPLE.millie=m=>{const JK='#383a40',JK2='#26272d',GRN='#34e6a0',BLK='#1b1b22',BLK2='#2a2a33',HAIR='#2b2020',HAIR2='#3d2d29',HAIR3='#54403a',MET='#5b5e69';
  m.who=MILLIE;const add=m.add;m.add=(...a)=>{if(m.tag!=='legs'&&m.tag!=='feet')add(...a)};const base=PEOPLE.me(m);m.add=add;m.who='millie';const k=kit(m),K=k.face({A:.275,B:.2475,C:.253,cy:1.225,p:3.5,w:q=>q<0?.97-.1*q*q:.975}),on=(x,y,o)=>[x,y,K.front(x,y)+o];
  // black cargos with big pockets, a belt, heavy boots, and the map tablet in a holster on the right
  k.hips(BLK2,.178);for(const[s,x]of[['L',1],['R',-1]]){m.tag='legs';k.cyl('thigh'+s,.093,.3,x*.106,.43,0,BLK2,{r1:.093});k.cyl('shin'+s,.088,.2,x*.107,.24,0,BLK2,{r1:.092});k.ring('shin'+s,.08,.014,x*.107,.15,0,BLK,{k:.7});if(x>0){k.box('thigh'+s,.03,.12,.11,x*.2,.37,.005,BLK,{k:.7});k.box('thigh'+s,.034,.032,.116,x*.201,.425,.005,'#34343f',{k:.5})}k.box('thigh'+s,.004,.09,.005,x*.15,.46,.093,GRN,{k:-1,r:[0,0,x*.5]});
    m.tag='feet';k.ball('foot'+s,.096,x*.108,.08,.038,(a,y)=>y<.042?'#0d0d12':BLK,[.95,.84,1.5],{n:16,m:10,p:5});k.cyl('shin'+s,.078,.12,x*.107,.14,0,BLK,{k:.8});for(let i=0;i<3;i++)k.box('foot'+s,.06,.008,.012,x*.108,.142-i*.014,.082+i*.02,MET,{r:[.5,0,0],k:0})}
  m.tag='legs';k.ring('hips',.19,.02,0,.6,0,BLK,{s:[1.06,.88,1.1]});k.box('hips',.055,.042,.02,0,.6,.188,MET,{k:.4});k.box('hips',.03,.02,.012,0,.6,.198,BLK,{k:0});
  k.box('thighR',.026,.2,.15,-.212,.42,.01,'#3c3e47',{k:.8});k.box('thighR',.006,.16,.112,-.227,.42,.01,'#0c2b22',{k:0});for(const[y,z,h,w,r]of[[.42,.01,.004,.1,.3],[.42,.01,.13,.004,.2],[.455,-.012,.004,.06,-.7],[.38,.03,.004,.06,-.6],[.46,.035,.004,.04,.9],[.37,-.015,.004,.05,.8]])k.box('thighR',.003,h,w,-.231,y,z,GRN,{r:[r,0,0],k:-1});k.box('thighR',.004,.018,.018,-.231,.42,.01,'#b8ffe0',{k:-1});for(const y of[.35,.49])k.ring('thighR',.098,.013,-.112,y,0,BLK,{k:.5});
  // the jacket: worn open, collar up, a green line along every edge
  m.tag='body';k.shell('chest',[[.945,.128],[.92,.17],[.88,.198],[.82,.211]],-.62,.62,'#1d1f30',{nu:14,nv:6,k:0});k.shell('chest',[[.985,.12],[.968,.165],[.935,.197],[.89,.215],[.82,.228],[.72,.235],[.66,.232]],.52,2*PI-.52,JK,{lining:JK2,nu:34,nv:14});k.shell('chest',[[.672,.236],[.645,.24],[.612,.23]],.52,2*PI-.52,JK2,{lining:JK2,nu:34,nv:5,k:.8});
  k.shell('chest',[[1.035,.215],[1.0,.18],[.955,.142],[.93,.165]],.8,2*PI-.8,JK,{lining:JK2,nu:26,nv:8});k.shell('chest',[[1.041,.217],[1.033,.2165]],.8,2*PI-.8,GRN,{k:-1,nu:26,nv:1});
  for(const x of[1,-1]){k.strand('chest',[[x*.1,.95,.142],[x*.122,.9,.182],[x*.132,.8,.2],[x*.134,.7,.204],[x*.132,.62,.202]],[.007,.008,.008,.008,.007],GRN,{n:5,seg:14,flat:.8,k:-1,out:[0,0,1]});k.cut('chest',[[-.045,.05],[.03,.075],[.045,.0],[.01,-.06]].map(p=>[p[0]*x,p[1]])[x>0?'reverse':'slice'](),x*.128,.925,.17,JK,{r:[-.5,x*.5,0],k:.8,d:.018});k.box('chest',.006,.075,.004,x*.182,.69,.186,GRN,{r:[0,x*.5,x*.6],k:-1})}
  // the radio in its pocket, on her left
  k.box('chest',.085,.075,.03,.178,.775,.182,JK2,{r:[0,.5,0],k:.7});k.box('chest',.088,.022,.034,.179,.806,.184,'#43454d',{r:[0,.5,0],k:.5});k.box('chest',.078,.05,.032,.176,.842,.182,MET,{r:[0,.5,0],k:.7});k.box('chest',.03,.022,.004,.17,.846,.203,'#15161b',{r:[0,.5,0],k:0});for(let i=0;i<4;i++)k.box('chest',.004,.004,.004,.163+(i%2)*.011,.841+(i>>1)*.009,.207-(i%2)*.005,'#cfd3de',{r:[0,.5,0],k:0});k.ball('chest',.007,.199,.84,.19,GRN,[1,1,1],{n:6,m:5,k:-1});k.box('chest',.006,.085,.006,.203,.905,.172,'#a9acb8',{k:.3});k.ball('chest',.008,.203,.95,.172,'#c9ccd8',[1,1,1],{n:6,m:5,k:.3});
  // sleeves pushed up, with a pocket on the left one
  for(const[s,x]of[['L',1],['R',-1]]){k.ball('arm'+s,.092,x*.23,.865,0,JK,[1,1.25,1.06],{p:3,n:14,m:11});k.ball('arm'+s,.088,x*.262,.768,0,JK,[1,1.05,1],{p:3,n:12,m:8});k.cyl('fore'+s,.078,.075,x*.277,.735,.008,JK);k.ring('fore'+s,.064,.021,x*.279,.695,.01,JK2,{k:.8});k.ring('fore'+s,.069,.007,x*.28,.672,.01,GRN,{k:-1})}
  k.box('armL',.03,.085,.075,.326,.82,.0,JK2,{r:[0,0,.35],k:.7});k.box('armL',.034,.024,.08,.318,.855,.0,'#43454d',{r:[0,0,.35],k:.5});k.box('armL',.006,.06,.005,.347,.815,.03,GRN,{r:[0,0,.35],k:-1});
  // headphones round the neck
  for(const x of[1,-1]){k.cyl('chest',.052,.032,x*.088,.952,.19,BLK,{r:[H-.35,0,x*-.35],n:14,p:2.4,k:.8});k.cyl('chest',.04,.03,x*.092,.95,.206,MET,{r:[H-.35,0,x*-.35],n:14,p:2.4,k:.4});k.cyl('chest',.024,.03,x*.095,.949,.213,BLK2,{r:[H-.35,0,x*-.35],n:10,p:2.4,k:0})}k.strand('chest',[[.1,.965,.17],[.17,.985,.06],[.13,1.0,-.12],[0,1.005,-.17],[-.13,1.0,-.12],[-.17,.985,.06],[-.1,.965,.17]],[.014,.016,.018,.018,.018,.016,.014],BLK2,{n:6,seg:22,flat:1,k:.7});
  k.strand('chest',[[.07,.93,.2],[.055,.86,.212],[.085,.79,.216],[.12,.72,.21]],[.005,.005,.005,.005],BLK,{n:4,seg:10,flat:1,k:0});m.tag='lobes';k.strand('head',[[.292,1.235,.045],[.31,1.215,.02],[.3,1.15,.0],[.27,1.08,-.01]],[.012,.011,.007,.005],BLK,{n:6,seg:8,flat:1,k:.4});m.tag='';
  // hair: a choppy bob, parted on her left, swept over the right eye and tucked behind the left ear
  const T=(x,y)=>y>1.345?'head':'hairlow',P0=[.055,1.488,.1];m.tag=T;const low=th=>{const a=th;return a>-1.0&&a<.98?.6:a>=.98&&a<1.75?lerp(.55,.2,ss(.98,1.35,a)):-.35};
  k.put(surf((u,v)=>{const th=(u-.5)*2*PI,p=lerp(low(th),H,v);return K.at(th,p,.012+.022*Math.sin(v*H))},40,12),'head',HAIR,{k:.7});
  // the outer locks, round the back from the right temple to behind the left ear
  const N=21,A0=-1.02,A1=2*PI-4.4-.1;for(let i=0;i<N;i++){const f=i/(N-1),th=A0-f*(2*PI-1.02-1.72),r=rnd(i+3),P=[],end=.985+.05*rnd(i)+(i<2?.05:0),fl=.04+.02*r;for(const ph of[1.25,.85,.45,.1]){const q=K.at(th,ph,.034);P.push([q.x,q.y,q.z])}P[0]=[lerp(P[0][0],.04,.5),P[0][1]+.012,P[0][2]];const q=K.at(th,0,.03+fl);P.push([q.x*1.03,1.13,q.z*1.03],[q.x*(.95+.12*r),end,q.z*(.95+.1*r)]);k.strand('head',P,[.02,.044,.052,.05,.04,.003],i%7===4?HAIR3:i%3===1?HAIR2:HAIR,{n:6,seg:16,flat:.5,k:.75})}
  // the sweep across the forehead
  for(const[x1,y1,x2,y2,w,c,l]of[[-.02,1.44,-.045,1.35,.034,HAIR2,.03],[-.07,1.435,-.11,1.335,.04,HAIR,.036],[-.12,1.43,-.172,1.32,.042,HAIR2,.034],[-.165,1.415,-.222,1.27,.042,HAIR,.03],[-.2,1.4,-.25,1.17,.04,HAIR3,.026],[-.22,1.39,-.262,1.06,.04,HAIR,.03]])k.strand('head',[P0,on(x1*.55+.02,Math.min(1.462,y1+.022),.03),on(x1,y1-.02,.034),on(x2,y2+.03,l),on(x2-.012,y2-.03,l*.7)],[.012,w,w,w*.75,.003],c,{n:6,seg:14,flat:.5,k:.7});
  // over the left side and back behind the ear, with loose strands in front of it
  for(const[a,b,c,w]of[[[.12,1.455],[.2,1.39],HAIR,.042],[[.1,1.468],[.225,1.42],HAIR2,.04]])k.strand('head',[P0,on(...a,.03),on(...b,.026),[.292,1.34,.06],[.306,1.27,-.06],[.31,1.12,-.09],[.33,1.0,-.075]],[.012,w,w,w,w*1.05,w*.9,.004],c,{n:6,seg:20,flat:.5,k:.7});
  for(const[x,y,w,c]of[[.215,1.12,.016,HAIR],[.238,1.17,.013,HAIR2]])k.strand('head',[[.17,1.435,.225],on(x-.005,1.36,.02),on(x+.004,1.27,.018),on(x-.012,y,.014)],[.01,w*1.2,w,.002],c,{n:5,seg:12,flat:.6,k:.5});
  // the part and a couple of shiny strands on top
  for(const[x,z,c]of[[-.12,.02,HAIR3],[-.17,-.06,HAIR2],[.17,.0,HAIR3],[.13,-.09,HAIR2],[-.05,-.1,HAIR3]])k.strand('head',[[P0[0],1.497,z*.4+.02],[(x+P0[0])*.55,1.515,z],[x,1.505,z-.01],[x*1.55,1.44,z-.03]],[.008,.024,.028,.006],c,{n:5,seg:10,flat:.45,k:.4,out:[0,1,0]});
  // the clip
  {const q=on(-.205,1.375,.062),t={r:[-.25,-.62,-.6]};k.box('head',.075,.042,.012,...q,'#0f3a2b',{...t,k:.5});for(const[a,b,w,h]of[[0,.02,.08,.009],[0,-.02,.08,.009],[.037,0,.009,.046],[-.037,0,.009,.046]]){const v=V(a,b,.008).applyEuler(new THREE.Euler(...t.r));k.box('head',w,h,.01,q[0]+v.x,q[1]+v.y,q[2]+v.z,GRN,{...t,k:-1})}}m.tag='';
  return{...base,own:true,over:1.08}};

// ---------- clothes made for one of them ----------
// Tripp's sheriff uniform. His vest stays open, so the heart screen shows, and his tail stays a tail unless he puts on the boots.
const HIDE='#7a4a2c',HIDE2='#543020',HIDE3='#9a6540',GOLD_='#f2bd45',GOLD2='#c98a26',RAG='#a8283c',RAG2='#7c1a30',CYAN='#43f0ea',on2=c=>kit({add:(...a)=>c.add(...a),SH:{},square:g=>g});
const badge=(c,on,x,y,z,r,R)=>{const e=new THREE.Euler(...r),at=(a,b,d)=>{const v=V(a,b,d).applyEuler(e);return[x+v.x,y+v.y,z+v.z]};c.flat(on,X.star(R,5,.5),.014,...at(0,0,0),GOLD_,{r,k:.6});c.flat(on,X.star(R*.55,5,.5),.008,...at(0,0,.01),GOLD2,{r,k:0});c.flat(on,X.dot(R*.2,6),.008,...at(0,0,.015),'#ffe9a8',{r,k:0});for(let i=0;i<5;i++){const a=i*2*PI/5+H;c.ball(on,R*.17,...at(Math.cos(a)*R,Math.sin(a)*R,0),GOLD_,[1,1,.8],{n:6,m:5,p:2,k:.4})}};
Object.assign(GARMENTS,{
 sheriffhat:{slot:['head'],face:1,make(c,who){const k=on2(c),t=who==='tripp',B=t?.205:.262,D=t?.235:.255,y0=1.41,h=.25,out=t?.5:.47;
   const brim=(u,v,d)=>{const a=(u-.5)*2*PI,r=lerp(B*.9,out,v),q=v*v,sx=Math.sin(a),cz=Math.cos(a);return V(sx*r*(1-.1*q*sx*sx),y0+.135*q*Math.abs(sx)**2.4-.035*q*Math.abs(cz)**2+d,cz*lerp(D*.9,out*.93,v))};
   k.put(surf((u,v)=>brim(u,1-v,.012),40,7),'head',HIDE,{k:1});k.put(surf((u,v)=>brim(u,v,-.006),40,7),'head',HIDE2,{k:0});k.put(surf((u,v)=>{const p=brim(u,1,lerp(-.008,.014,v));return p},40,1),'head',HIDE3,{k:.3});
   k.put(surf((u,v)=>{const a=(u-.5)*2*PI,w=v<.62?1-.13*(v/.62):.87*Math.cos((v-.62)/.38*H),x=Math.sin(a),z=Math.cos(a),y=v<.62?h*v/.62*.86:h*(.86+.14*Math.sin((v-.62)/.38*H)),dent=.075*ss(.55,1,v)*(1-ss(0,.12,Math.abs(x*w)))+.02*ss(.5,1,v)*Math.max(0,z);const pin=1-.16*ss(.4,.9,v)*Math.max(0,z);return V(x*w*B*pin,y0+y-dent,z*w*D)},32,16),'head',(x,y,z)=>HIDE,{k:1});
   const band=(y,g,r0,col,kk)=>k.put(surf((u,v)=>{const a=(u-.5)*2*PI;return V(Math.sin(a)*(B*r0),y0+y+v*g,Math.cos(a)*(D*r0))},32,1),'head',col,{k:kk});band(.012,.05,1.015,HIDE2,.6);band(.064,.007,1.02,CYAN,-1);badge(c,'head',0,y0+.05,D*1.03+.012,[-.06,0,0],.052)}},
 sheriffvest:{slot:['body'],face:1,make(c,who){const k=on2(c),t=who==='tripp',R=t?.278:.25,a0=t?.82:.42,rows=[[.985,.72],[.955,.88],[.9,.97],[.8,1],[.68,1],[.6,.97],[.565,.95]].map(p=>[p[0],p[1]*R]),pt=(a,y,o=0)=>{let i=0;while(i<rows.length-2&&y<rows[i+1][0])i++;const r=lerp(rows[i][1],rows[i+1][1],(rows[i][0]-y)/(rows[i][0]-rows[i+1][0]))+o,g=(Math.abs(Math.sin(a))**4+Math.abs(Math.cos(a))**4)**-.25;return[Math.sin(a)*g*r*1.06,y,Math.cos(a)*g*r*.86]};
   if(!t){TOOLS.top(c,'#efe2c6',{cuff:'#d8c6a0'});TOOLS.collar(c,'#efe2c6',.12,.03);for(const y of[.86,.78,.7])c.ball('chest',.01,0,y,.196,'#8a6a3c',[1,1,.6],{n:6,m:4,k:.2})}
   k.shell('chest',rows,a0,2*PI-a0,(x,y,z)=>y<.6?HIDE2:HIDE,{lining:HIDE2,nu:38,nv:16});
   for(const s of[1,-1]){const e=(a,o,ys)=>ys.map(y=>pt(s*a,y,o));k.strand('chest',e(a0+.03,.006,[.975,.93,.86,.76,.66,.575]),[.016,.02,.02,.02,.02,.018],HIDE2,{n:6,seg:14,flat:.55,k:.7,out:[0,0,1]});k.strand('chest',e(a0+.16,.007,[.94,.86,.76,.66,.6]),[.003,.004,.004,.004,.003],CYAN,{n:4,seg:14,flat:.8,k:-1,out:[0,0,1]});
     const q=pt(s*(a0+.42),.665,.008);c.box('chest',.085,.06,.014,...q,HIDE2,{r:[0,s*(a0+.42)*.85,0],k:.5});c.box('chest',.09,.018,.018,q[0],q[1]+.03,q[2],HIDE3,{r:[0,s*(a0+.42)*.85,0],k:.4})}
   const e0=a0+(t?.24:.36),b=pt(e0,.86,.02);badge(c,'chest',...b,[-.05,e0*.8,0],.064);
   // on the back: a longhorn sort of heart, stitched
   c.flat('chest',X.heart(.075),.01,0,.8,-R*.86-.006,HIDE2,{r:[0,PI,0],k:.4});c.flat('chest',X.heart(.05),.01,0,.803,-R*.86-.01,CYAN,{r:[0,PI,0],k:-1});c.flat('chest',X.heart(.038),.01,0,.803,-R*.86-.014,HIDE2,{r:[0,PI,0],k:0})}},
 sheriffbandana:{slot:['neck'],make(c){const k=on2(c);for(const[y,R,t]of[[.968,.142,.034],[.995,.13,.024]])c.ring('chest',R,t,0,y,.012,y>.98?RAG2:RAG,{r:[H+.1,0,0],s:[1.05,1,1]});c.flat('chest',[[-.115,.03],[0,-.075],[.115,.03]],.022,0,.948,.182,RAG,{r:[-.5,0,0],k:.6});for(const[x,y]of[[-.05,.955],[.05,.955],[0,.962],[-.022,.93],[.024,.93],[0,.905]])c.flat('chest',X.dot(.0085,4),.006,x,y,.2+(.955-y)*.42,'#ffe0c8',{r:[-.5,0,0],k:0});
   c.ball('chest',.036,0,.965,-.175,RAG2,[1.1,.9,.8],{k:.6});for(const x of[1,-1])k.strand('chest',[[0,.965,-.18],[x*.05,.93,-.215],[x*.075,.86,-.225]],[.014,.028,.004],RAG,{n:6,seg:7,flat:.4,k:.6})}},
 sheriffbelt:{slot:['waist'],make(c){const k=on2(c);c.ring('hips',.226,.026,0,.578,0,HIDE2,{r:[H,0,0],s:[1.08,.92,1.5]});for(let i=0;i<14;i++){const a=(i+.5)*2*PI/14,q=(Math.abs(Math.sin(a))**5+Math.abs(Math.cos(a))**5)**-.2;if(Math.abs(Math.sin(a))>.3||Math.cos(a)<0)c.ball('hips',.011,Math.sin(a)*q*.252*1.08,.578,Math.cos(a)*q*.252*.92,GOLD2,[1,1,1],{n:5,m:4,k:0})}
   c.flat('hips',X.dot(.056,8),.02,0,.578,.236,GOLD2,{k:.7});badge(c,'hips',0,.578,.254,[0,0,0],.036);
   // a coil of rope on his left, handcuffs on his right
   for(const[r,x,z]of[[.075,.276,0],[.066,.29,.008],[.08,.263,-.008]])k.put(new THREE.TorusGeometry(r,.0135,6,18),'hips','#d9b27a',{x,y:.5,z:z+.02,r:[0,H,0],k:.5});c.box('hips',.05,.05,.03,.268,.575,.02,HIDE,{k:.5});
   for(const[y,z]of[[.52,.045],[.485,.0]])k.put(new THREE.TorusGeometry(.036,.0085,6,14),'hips','#c9cede',{x:-.27,y,z,r:[0,H+.2,0],k:.5});c.box('hips',.02,.05,.022,-.266,.56,.04,HIDE,{k:.5})}},
 sheriffboots:{slot:['feet'],make(c){const k=on2(c);TOOLS.shoe(c,HIDE,'#2c1a14',{up:.05,lace:HIDE,toe:HIDE2});TOOLS.both((s,x)=>{c.cap('shin'+s,.108,.2,x*.107,.225,0,HIDE,{r1:.12});c.ring('shin'+s,.108,.018,x*.107,.325,0,HIDE3,{r:[H,0,0],k:.7});c.flat('shin'+s,X.star(.034,5,.5),.008,x*.107,.25,.122,GOLD_,{r:[-.05,0,0],k:.3});c.ring('foot'+s,.1,.012,x*.107,.115,-.0,GOLD2,{r:[H,0,0],k:.4});c.box('foot'+s,.014,.014,.05,x*.107,.115,-.125,GOLD2,{k:.3});c.flat('foot'+s,X.star(.036,6,.5),.01,x*.107,.115,-.16,GOLD_,{r:[0,H,0],k:.3})})}}});

// the skin that shows under short clothes
Object.assign(SKINS,{tripp:GHOST,gion:'#e0702a',cade:'#74b3b0',gray:'#a7a8b6',wren:'#2a1c46',algen:'#242a5e',gano:'#6f9c3a',neva:'#7a4b32',mila:'#a184d2',millie:'#b8754c'});const skin0=PAINT.skin;PAINT.skin=who=>SKINS[who]||skin0?.(who)||null;
// makeup goes on around everybody's own eyes. [x, y, half width, half height of an eye, mouth height, half its width; how far it lies off the face]
const FACE={tripp:[.118,1.262,.056,.1,1.12,.04,.012],gion:[.12,1.25,.078,.052,0,0,.016],cade:[.088,1.26,.06,.036,1.124,.05,.012],gray:[.128,1.268,.1,.076,1.092,.075,.022],wren:[.112,1.29,.042,.052,0,0,.012],algen:[.1,1.262,.07,.082,0,0,.02],gano:[.122,1.248,.066,.078,1.08,.024,.016],mila:[.112,1.262,.078,.08,1.103,.04,.02]},face0=PAINT.face;
PAINT.face=(c,who,q)=>{if(who==='neva'||who==='millie')return face0?.(c,who==='neva'?NEVA:MILLIE,q);const f=FACE[who];if(!f)return face0?.(c,who,q)||false;const H0=SHELLS[who]||=headOf(who),[x,y,w,h,my,mw,o]=f,k=kit({add:(...a)=>c.add(...a),SH:{},square:(g)=>g}),F=(s,p,col,off)=>k.patch('head',p.map(v=>[x+v[0],v[1]]),0,y,col,{s,off,front:H0,rings:2}),lid=(a,b,out)=>[...[...Array(9)].map((_,i)=>{const t=i/8*2-1;return[t*w*a,h*(.15+.85*Math.sqrt(1-t*t*.98))]}),...[...Array(9)].map((_,i)=>{const t=1-i/8*2;return[t*w*b+(t>0?out*t:0),h*(.1+1.0*Math.sqrt(1-t*t*.98))+.028*(1-t*t)+(t>0?out*.7*t:0)]})];
  for(const s of[1,-1]){if(q.smoke)F(s,oval(w*1.3,h*1.32,18),q.smoke,who==='algen'?.019:.0025);if(q.shadow)F(s,lid(1,1.1,.03),q.shadow,o);if(q.shine)F(s,oval(w*.42,.008,8).map(v=>[v[0],v[1]+h*1.16]),q.shine,o+.003);k.stroke('eyes',[[x+w*.75,y+h*.55],[x+w*1.08,y+h*.72],[x+w*1.35,y+h*1.05]],t=>.014*(1-t*.85),'#1d1a26',{s,off:o+.004,front:H0});if(q.blush)k.patch('head',oval(.036,.016,10),s*Math.min(.19,x+.07),1.155,q.blush,{off:.014,front:H0});
    q.extra?.((p,col,d,X0=0,Y=0)=>k.patch('head',p.map(v=>[x+X0+v[0],v[1]+Y]),0,y,col,{s,off:o+.004+Math.max(0,d),front:H0,rings:1}),c,s,H0(x,y)+o)}
  if(q.lips&&mw){k.patch('mouth',[[-mw,.002],[-mw*.5,-.012],[0,-.016],[mw*.5,-.012],[mw,.002],[mw*.4,.009],[0,.005],[-mw*.4,.009]],0,my,q.lips,{off:.012,front:H0,rings:1})}return true};
// the front of a face, found by building the body once without keeping anything
const SHELLS={},headOf=who=>{let f=null;const keep=headShape_;headShape_=o=>{const K=keep(o);f||=K;return K};try{PEOPLE[who]({who,tag:'',add(){},SH:{},square:g=>g,bone(){}})}finally{headShape_=keep}return f.front};
