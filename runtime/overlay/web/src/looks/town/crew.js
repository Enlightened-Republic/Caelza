// Copied from Ether Hollow by scripts/town_body.py. Do not edit: run `sync` again.
// Light street copies of Gion and Tripp, built from their town sprites in the same drawing style as their close-up models.
import * as THREE from 'three';
// each flat colour and the shade it falls into (Gion's come from the close-up model)
const SH={'#E08A52':'#C4623F','#F7F2E8':'#DCC79E','#B4503F':'#9A4238','#B08A58':'#86643F','#7A5A3C':'#573E2C','#2E2440':'#1D1529','#DCC090':'#B7966A','#4F8A47':'#386B3C','#86B857':'#5C9148','#C4D86A':'#93BE58','#D7F3EE':'#A7CFD3','#1B1424':'#120C19','#43355C':'#2C2140','#FFFFFF':'#E4EAF2','#3E6FD0':'#2C52A3',
 '#E0A06C':'#BC7850','#7C5C38':'#5A4028','#9A7848':'#74562F','#2F5E3C':'#1F4530','#D0563F':'#9E3B33','#6FC8E0':'#3F93B4','#3A3050':'#241C36','#5A3E2A':'#3E2A1D'};
const HIP=.56,THIGH=.255,SHIN=.255,ANK=.06;
export const WALK_SPEED=1.6; // the town's walking speed, metres a second
export const CYCLE=.70, STANCE=.5; // seconds for two steps, share of it each foot is planted
const TRAVEL=WALK_SPEED*CYCLE*STANCE; // so a planted foot moves back exactly as fast as the body moves on

const smooth=(a,b,x)=>{x=Math.min(1,Math.max(0,(x-a)/(b-a)));return x*x*(3-2*x)};
function material(ink,own){return new THREE.ShaderMaterial({uniforms:own,side:ink?THREE.BackSide:THREE.FrontSide,defines:ink?{INK:1}:{},vertexColors:true,
 vertexShader:`#include <common>
#include <skinning_pars_vertex>
attribute vec3 shade;attribute float iw;varying vec3 vC,vS,vN,vV;varying float vY,vG;
void main(){
#include <skinbase_vertex>
#include <beginnormal_vertex>
#include <skinnormal_vertex>
#include <begin_vertex>
#include <skinning_vertex>
vec4 w=modelMatrix*vec4(transformed,1.);vec3 n=normalize(mat3(modelMatrix)*objectNormal);vC=color;vS=shade;vN=n;vV=cameraPosition-w.xyz;vY=transformed.y;
vec4 v=viewMatrix*w;
#ifdef INK
v.xyz+=normalize(mat3(viewMatrix)*n)*.0034*(iw>5.?iw-10.:max(iw,0.))*clamp(-v.z,.8,5.);vG=iw>5.?1.:0.;
#else
vG=iw<-.5?1.:0.;
#endif
gl_Position=projectionMatrix*v;}`,
 fragmentShader:`#include <common>
varying vec3 vC,vS,vN,vV;varying float vY,vG;uniform vec3 sun,tint,lampC,lampD,line;uniform float night;
void main(){
#ifdef INK
gl_FragColor=vec4(mix(vec3(.011,.007,.0176),line,step(.5,vG)),1.);
#else
vec3 n=normalize(vN),v=normalize(vV);float l=dot(n,sun)*.5+.5;l-=(1.-smoothstep(0.,.5,vY))*.06;
float lit=smoothstep(.435,.475,l),hi=smoothstep(.93,.95,l);vec3 c=mix(vS,vC,lit);c=mix(c,c*.8,(1.-smoothstep(.17,.23,l))*.8);c+=vC*hi*.07;
float rim=smoothstep(.66,.72,1.-dot(n,v))*smoothstep(0.,.5,n.y*.5+.35)*lit;c+=vC*rim*.16;
c*=tint;float k=smoothstep(.42,.5,dot(n,lampD)*.5+.5);c+=mix(vS*.45,vC,k)*lampC*night;
gl_FragColor=vec4(mix(c,vC,step(.5,vG)),1.);
#endif
#include <colorspace_fragment>
}`})}

// square off a round shape, the way the sprites are square: 'all' for heads and hands, 'side' for sleeves, legs and bodies, 'ring' for bands
function square(g,how,p=5){const P=g.attributes.position,N=g.attributes.normal;for(let i=0;i<P.count;i++){let x=P.getX(i),y=P.getY(i),z=P.getZ(i);const A=how==='ring'?y:z,q=how==='all'?Math.hypot(x,y,z):Math.hypot(x,A);if(q<1e-6)continue;const pw=v=>Math.abs(v/q)**p,k=(how==='all'?pw(x)+pw(y)+pw(z):pw(x)+pw(A))**(-1/p),gr=v=>Math.sign(v)*Math.abs(v/q)**(p-1);
  if(how==='all'){P.setXYZ(i,x*k,y*k,z*k);const a=gr(x),b=gr(y),c=gr(z),l=Math.hypot(a,b,c);N.setXYZ(i,a/l,b/l,c/l)}
  else if(how==='side'){P.setXYZ(i,x*k,y,z*k);const h=Math.hypot(N.getX(i),N.getZ(i)),a=gr(x),c=gr(z),l=Math.hypot(a,c);N.setXYZ(i,a/l*h,N.getY(i),c/l*h)}
  else P.setXYZ(i,x*k,y*k,z)}
  return g}
// figures from other files (people.js): how each one looks
export const PEOPLE={};
function build(who){
  const bones={},order=[];const bone=(n,p,x,y,z)=>{const b=new THREE.Bone();b.name=n;b.userData.w=[x,y,z];if(p){const q=bones[p].userData.w;b.position.set(x-q[0],y-q[1],z-q[2]);bones[p].add(b)}else b.position.set(x,y,z);bones[n]=b;order.push(b)};
  bone('hips',null,0,HIP,0);bone('chest','hips',0,.74,0);bone('head','chest',0,.99,0);bone('eyes','head',0,1.24,.2);
  for(const[s,x]of[['L',1],['R',-1]]){bone('thigh'+s,'hips',x*.105,HIP,0);bone('shin'+s,'thigh'+s,x*.105,HIP-THIGH,0);bone('foot'+s,'shin'+s,x*.105,ANK,0);bone('arm'+s,'chest',x*.2,.93,0);bone('fore'+s,'arm'+s,x*.27,.74,0);bone('ear'+s,'head',x*.17,1.5,0)}
  bone('t1','hips',0,.56,-.13);bone('t2','t1',0,.6,-.34);bone('t3','t2',0,.74,-.5);
  const P=[],N=[],C=[],S=[],J=[],I=[],W=[],T=[],SW=[],own={who,tag:''},made=PEOPLE[who]||/^(?:me|mayor):/.test(who)&&PEOPLE.me,a=new THREE.Vector3(),b=new THREE.Vector3(),cc=new THREE.Color();
  const add=(g,on,x,y,z,col,o={})=>{const m=new THREE.Matrix4().compose(new THREE.Vector3(x,y,z),new THREE.Quaternion().setFromEuler(new THREE.Euler(...(o.r||[0,0,0]))),new THREE.Vector3(...(o.s||[1,1,1]))),nm=new THREE.Matrix3().getNormalMatrix(m),p=g.attributes.position,n=g.attributes.normal,k=order.indexOf(bones[on]),b0=P.length/3;
    for(let i=0;i<p.count;i++){a.fromBufferAttribute(p,i).applyMatrix4(m);b.fromBufferAttribute(n,i).applyMatrix3(nm).normalize();P.push(a.x,a.y,a.z);N.push(b.x,b.y,b.z);const h=typeof col==='function'?col(a.x,a.y,a.z,b):col;cc.set(h);C.push(cc.r,cc.g,cc.b);cc.set(SH[h]||h);S.push(cc.r,cc.g,cc.b);if(o.w){const q=o.w(a.x,a.y,a.z);for(let j=0;j<4;j++){J.push(q[j]?order.indexOf(bones[q[j][0]]):0);SW.push(q[j]?.[1]||0)}}else{J.push(k,0,0,0);SW.push(1,0,0,0)}W.push(o.k??1);T.push(typeof own.tag==='function'?own.tag(a.x,a.y,a.z):own.tag)}
    if(g.index)for(let i=0;i<g.index.count;i++)I.push(b0+g.index.getX(i));else for(let i=0;i<p.count;i++)I.push(b0+i)};
  const ball=(on,r,x,y,z,c,s,o={})=>add(square(new THREE.SphereGeometry(r,o.n||18,o.m||12),'all',o.p||5),on,x,y,z,c,{s,...o});
  const cap=(on,r,l,x,y,z,c,o={})=>add(square(new THREE.CylinderGeometry(r,r,l+r*1.5,16,1),'side',7),on,x,y,z,c,o);
  const lathe=(on,pts,x,y,z,c,o={})=>add(square(new THREE.LatheGeometry(pts.map(p=>new THREE.Vector2(...p)),o.n||24),'side',o.p||5),on,x,y,z,c,o);
  const ringG=(on,R,t,x,y,z,c,o={})=>add(o.arc?new THREE.TorusGeometry(R,t,4,o.n||8,o.arc):square(new THREE.TorusGeometry(R,t,6,24),'ring',5),on,x,y,z,c,o);
  let extra=null;if(made){extra=made(Object.assign(own,{add,ball,cap,lathe,ringG,square,bone,SH,HIP,THIGH,SHIN}))||null;if(extra?.warp)for(let i=0;i<J.length/4;i++){const q=extra.warp(order[J[i*4]].name,P[i*3],P[i*3+1],P[i*3+2]);P[i*3]=q[0];P[i*3+1]=q[1];P[i*3+2]=q[2]}}else{
  const G=who==='gion',trou=G?'#2E2440':'#2E2440',boot=G?'#1B1424':'#1B1424';
  // legs and boots
  for(const[s,x]of[['L',1],['R',-1]]){cap('thigh'+s,.086,THIGH-.05,x*.105,HIP-THIGH/2,0,trou);cap('shin'+s,.079,SHIN-.09,x*.105,HIP-THIGH-SHIN/2+.02,0,trou);ringG('shin'+s,.07,.022,x*.105,.13,0,'#43355C',{r:[Math.PI/2,0,0],n:14});
    ball('foot'+s,.09,x*.108,.068,.04,(X,y)=>y<.028?'#43355C':boot,[.92,.75,1.5],{n:16,m:10})}
  ball('hips',.17,0,.575,0,trou,[1.12,.72,.92]);
  if(G){ // cream jumper, green leaf patch, orange paws, goggles, white tuft, banded tail
    lathe('chest',[[.0,-.17],[.185,-.17],[.205,-.13],[.2,0],[.178,.12],[.13,.205],[.06,.24],[0,.245]],0,.75,0,'#F7F2E8',{s:[1.06,1,.84]});ringG('hips',.185,.026,0,.605,0,'#B08A58',{r:[Math.PI/2,0,0],s:[1.06,.84,1]});
    add(new THREE.BoxGeometry(.06,.17,.02),'chest',.035,.76,.172,'#4F8A47',{r:[-.06,0,0],k:0});add(new THREE.BoxGeometry(.07,.055,.02),'chest',-.02,.79,.172,'#4F8A47',{r:[-.06,0,0],k:0});add(new THREE.BoxGeometry(.045,.05,.022),'chest',-.03,.735,.17,'#86B857',{r:[-.06,0,0],k:0});
    ringG('chest',.115,.04,0,.975,0,'#2E2440',{r:[Math.PI/2,0,0]});
    for(const[s,x]of[['L',1],['R',-1]]){cap('arm'+s,.062,.13,x*.235,.835,0,'#F7F2E8',{r:[0,0,x*.35]});cap('fore'+s,.056,.09,x*.275,.675,.01,'#F7F2E8');ringG('fore'+s,.05,.018,x*.277,.62,.012,'#DCC090',{r:[Math.PI/2,0,0],n:14});ball('fore'+s,.06,x*.278,.575,.015,'#E08A52',[1,1.05,1],{n:12,m:8})}
    // head: round, cream cheeks and muzzle
    ball('head',.29,0,1.25,0,(x,y,z,n)=>z>.03&&y<1.2+.09*Math.abs(x)/.25-.02*(z>.2)?'#F7F2E8':(z<-.12&&y<1.12?'#B4503F':'#E08A52'),[1.02,.9,.92],{n:34,m:24});
    for(const x of[1,-1])add(new THREE.ConeGeometry(.09,.2,7),'head',x*.31,1.12,.05,'#F7F2E8',{r:[.2,0,-x*2.2],s:[1,1,.7]});
    ball('head',.115,0,1.155,.245,(x,y)=>'#F7F2E8',[1.05,.72,.95],{n:18,m:12});ball('head',.034,0,1.205,.355,'#1B1424',[1.2,.85,.9],{n:12,m:8,k:.2});ringG('head',.032,.007,-.031,1.118,.357,'#1B1424',{arc:Math.PI,r:[0,0,Math.PI],n:8,k:0});ringG('head',.032,.007,.031,1.118,.357,'#1B1424',{arc:Math.PI,r:[0,0,Math.PI],n:8,k:0});
    for(const x of[1,-1]){ball('eyes',.034,x*.125,1.245,.262,'#1B1424',[.95,1.4,.5],{n:12,m:8,k:0});ball('eyes',.011,x*.112,1.268,.279,'#FFFFFF',[1,1,.6],{n:6,m:4,k:0});ball('head',.03,x*.2,1.165,.262,'#E08A52',[1,.5,.4],{n:8,m:6,k:0})}
    for(const[s,x]of[['L',1],['R',-1]]){add(new THREE.ConeGeometry(.115,.27,12,3),'ear'+s,x*.18,1.56,-.02,(X,y)=>y>1.6?'#1B1424':'#E08A52',{r:[0,0,-x*.24],s:[1,1,.6]});add(new THREE.ConeGeometry(.066,.18,8),'ear'+s,x*.176,1.535,.034,'#F7F2E8',{r:[.05,0,-x*.24],s:[1,1,.4]})}
    [[0,.12,0],[.06,.1,.5],[-.06,.1,-.5],[.02,.09,.2]].forEach(([x,l,r],i)=>add(new THREE.ConeGeometry(.05,.17,8),'head',x,1.535,.05-i*.03,'#FFFFFF',{r:[.35-i*.2,0,-r]}));
    ringG('head',.285,.024,0,1.4,-.002,'#B08A58',{r:[Math.PI/2-.1,0,0],s:[1.02,.92,1.35]});for(const x of[1,-1]){add(square(new THREE.CylinderGeometry(.074,.08,.055,20),'side',4),'head',x*.105,1.4,.292,'#7A5A3C',{r:[Math.PI/2-.12,0,0]});ball('head',.06,x*.105,1.403,.315,(X,y,z)=>y>1.405?'#C4D86A':'#86B857',[1,1,.45],{n:14,m:8,r:[-.12,0,0]})}
    ball('t1',.075,0,.58,-.2,'#E08A52',[1,1,1.7]);ball('t2',.115,0,.67,-.41,(x,y)=>y>.74?'#B4503F':'#E08A52',[1,1.25,1.15],{r:[-.5,0,0],m:14});ball('t3',.125,0,.86,-.51,(x,y)=>y>.93?'#F7F2E8':y>.86?'#B4503F':'#E08A52',[1,1.5,1],{m:18});add(new THREE.ConeGeometry(.075,.16,12),'t3',0,1.06,-.5,'#F7F2E8',{r:[.15,0,0]});
  }else{ // brown beanie, dark hair, blue glasses, beard, open green jacket over a striped shirt
    const stripes=(x,y,z)=>{if(z>.05&&Math.abs(x)<.095-.02*(y-.75))return Math.floor((y+.01)/.052)%2?'#D0563F':'#E08A52';return'#2F5E3C'};
    lathe('chest',Array.from({length:22},(_,i)=>{const t=i/21,y=-.18+t*.42;return[Math.max(0,(.205-.05*t*t)*Math.min(1,Math.sqrt(Math.max(0,1-Math.max(0,(t-.72)/.28)**2.2)))*(i?1:.92)),y]}),0,.75,0,stripes,{s:[1.08,1,.84],n:28});
    ringG('hips',.19,.025,0,.6,0,'#7A5A3C',{r:[Math.PI/2,0,0],s:[1.06,.84,1]});add(new THREE.BoxGeometry(.05,.04,.02),'hips',0,.6,.18,'#B08A58');
    for(const x of[1,-1]){cap('chest',.021,.27,x*.1,.76,.168,'#1B1424',{r:[-.03,0,0],n:6});add(new THREE.BoxGeometry(.07,.11,.02),'chest',x*.105,.9,.145,'#2F5E3C',{r:[-.4,0,x*.3]})}add(new THREE.BoxGeometry(.075,.045,.02),'chest',.01,.665,.18,'#3E6FD0');add(new THREE.BoxGeometry(.045,.05,.02),'chest',.16,.81,.172,'#3E6FD0');
    ringG('chest',.115,.035,0,.965,0,'#2F5E3C',{r:[Math.PI/2,0,0]});
    for(const[s,x]of[['L',1],['R',-1]]){cap('arm'+s,.067,.13,x*.238,.835,0,'#2F5E3C',{r:[0,0,x*.35]});cap('fore'+s,.061,.09,x*.28,.675,.01,'#2F5E3C');ringG('fore'+s,.052,.02,x*.282,.62,.012,'#1B1424',{r:[Math.PI/2,0,0],n:14});ball('fore'+s,.058,x*.283,.575,.015,'#E0A06C',[1,1.05,1],{n:12,m:8})}
    ball('head',.275,0,1.225,0,(x,y,z)=>z<.02+(y>1.3?.1:0)||(Math.abs(x)>.235&&y>1.12)?'#2E2440':'#E0A06C',[1,.9,.92],{n:34,m:22});
    ball('head',.225,0,1.1,.055,(x,y,z)=>z>.0?'#7C5C38':'#2E2440',[1.03,.66,1.0],{n:24,m:14});add(new THREE.BoxGeometry(.2,.045,.04),'head',0,1.135,.283,'#5A3E2A');add(new THREE.BoxGeometry(.08,.02,.02),'head',0,1.095,.282,'#1B1424',{k:0});
    for(const x of[1,-1])ball('head',.05,x*.285,1.2,.0,'#E0A06C',[.6,1,.8],{n:10,m:8});ball('head',.036,0,1.18,.285,'#E0A06C',[1,1.1,.9],{n:10,m:8});
    for(const x of[1,-1]){const g=square(new THREE.SphereGeometry(.082,18,12),'all',5);add(g,'eyes',x*.115,1.247,.262,'#1B1424',{r:[0,0,Math.PI/2],s:[.78,1.05,.3]});add(g,'eyes',x*.115,1.247,.279,(X,y)=>y>1.262?'#D7F3EE':'#6FC8E0',{r:[0,0,Math.PI/2],s:[.56,.83,.2],k:0});cap('head',.012,.17,x*.282,1.26,.14,'#1B1424',{r:[Math.PI/2,0,x*.0],n:6})}add(new THREE.BoxGeometry(.08,.022,.02),'eyes',0,1.262,.268,'#1B1424');
    lathe('head',Array.from({length:12},(_,i)=>{const t=i/11*Math.PI/2;return[Math.cos(t)**.55*.29,Math.sin(t)**.85*.25]}),0,1.325,-.015,(x,y,z)=>Math.sin(Math.atan2(x,z)*14)>.55?'#9A7848':'#7C5C38',{n:56,s:[1,1,.95]});ringG('head',.292,.034,0,1.345,-.01,'#9A7848',{r:[Math.PI/2-.03,0,0],s:[1,.96,1.35]});ball('head',.05,0,1.605,-.015,'#9A7848',[1,.8,1],{n:12,m:8});
    for(const x of[-1,0,1])cap('head',.026,.04,x*.12,1.3,.25,'#2E2440',{r:[0,0,x*.5+.3],n:6});
  }}
  const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(P,3));g.setAttribute('normal',new THREE.Float32BufferAttribute(N,3));g.setAttribute('color',new THREE.Float32BufferAttribute(C,3));g.setAttribute('shade',new THREE.Float32BufferAttribute(S,3));g.setAttribute('skinIndex',new THREE.Uint8BufferAttribute(J,4));g.setAttribute('skinWeight',new THREE.Float32BufferAttribute(SW,4));g.setAttribute('iw',new THREE.Float32BufferAttribute(W,1));g.setIndex(I);
  return{g,bones,order,tags:extra?T:null,extra};
}

export class Crew{
  constructor(who){this.look_=who;this.who=/^mayor:/.test(who)?'mayor':who;const{g,bones,order,tags,extra}=build(who);this.tags=tags;this.extra=extra;this.b=bones;this.rest=Object.fromEntries(Object.entries(bones).map(([k,b])=>[k,b.position.clone()]));
    this.own={sun:{value:new THREE.Vector3(0,1,0)},tint:{value:new THREE.Vector3(1,1,1)},lampC:{value:new THREE.Vector3()},lampD:{value:new THREE.Vector3(0,1,0)},night:{value:0},line:{value:new THREE.Color(extra?.line||'#000000')}};
    this.root=new THREE.Group();const sk=new THREE.Skeleton(order);const m=new THREE.SkinnedMesh(g,material(false,this.own)),k=new THREE.SkinnedMesh(g,material(true,this.own));m.add(bones.hips);this.root.add(m,k);m.updateMatrixWorld(true);m.bind(sk);k.bind(sk,m.bindMatrix);m.frustumCulled=k.frustumCulled=false;this.mesh=m;this.ink=k;this.tris=g.index.count/3;
    this.phase=0;this.walk=0;this.t=Math.random()*9;this.wave=0;this.toe={L:new THREE.Vector3(),R:new THREE.Vector3()};this.planted={L:false,R:false}}
  get p(){return this.root.position}
  // moved: metres walked this frame, so the legs turn over by distance and never slide
  update(dt,moved,look=0){
    const b=this.b,go=moved>1e-5;this.t+=dt;this.walk+=((go?1:0)-this.walk)*(1-Math.exp(-dt*(go?14:9)));if(go)this.phase=(this.phase+moved/(WALK_SPEED*CYCLE))%1;
    const w=go?Math.max(this.walk,.999):this.walk,ph=this.phase,t=this.t,s2=Math.sin(ph*Math.PI*4+.9);this.u=ph;
    // hips ride over whichever leg is planted, like a real step
    const under=u=>{const z=TRAVEL*(.5-u/STANCE);return ANK+Math.sqrt(.5*.5-z*z)},hipW=.472+(under(ph<.5?ph:ph-.5)-.472)*.7,hipY=HIP-.012+(hipW-HIP+.012)*w+.004*Math.sin(t*2.1)*(1-w);b.hips.position.set(0,hipY,0);
    b.hips.rotation.set(.05*w,.07*w*Math.cos(ph*Math.PI*2),.025*w*Math.sin(ph*Math.PI*2));
    for(const[s,off]of[['L',0],['R',.5]]){const u=(ph+off)%1;let z,y,pitch;const TOE=.115; // the ball of the foot, ahead of the ankle
      if(u<STANCE){const q=u/STANCE;z=TRAVEL*(.5-q);const roll=smooth(.55,1,q)*.75,land=(1-smooth(0,.18,q))*-.28;pitch=roll+land;
        // roll over the toe: toe stays put while the heel lifts
        const c=Math.cos(roll),n=Math.sin(roll);y=ANK+(roll?TOE*n-ANK*(1-c):0);z+=roll?TOE*(1-c)+ANK*n:0;if(land)y+=.01*-land}
      else{const q=(u-STANCE)/(1-STANCE),e=q*q*(3-2*q),r0=.75,z0=-TRAVEL/2+TOE*(1-Math.cos(r0))+ANK*Math.sin(r0),y0=ANK+TOE*Math.sin(r0)-ANK*(1-Math.cos(r0));z=z0+(TRAVEL/2-z0)*e;y=y0+(ANK-y0)*smooth(.1,1,q)+Math.sin(q*Math.PI)*.085;pitch=.75*(1-smooth(0,.5,q))-.28*smooth(.5,1,q)}
      z*=w;y=ANK+(y-ANK)*w;pitch*=w;const hx=b.hips.rotation.x,yw=b.hips.rotation.y,rl=b.hips.rotation.z,sx=(s==='L'?1:-1)*.105,hz=z+sx*Math.sin(yw),hy=y-hipY-sx*Math.sin(rl),d=Math.min(Math.hypot(hz,hy),THIGH+SHIN-.0005),A=Math.acos((THIGH*THIGH+d*d-SHIN*SHIN)/(2*THIGH*d)),K=Math.acos((THIGH*THIGH+SHIN*SHIN-d*d)/(2*THIGH*SHIN)),dir=Math.atan2(-hz,-hy);
      const th=dir-A,kn=Math.PI-K;b['thigh'+s].rotation.set(th-hx,-yw,-rl,'ZYX');b['shin'+s].rotation.x=kn;b['foot'+s].rotation.x=pitch-th-kn;
      this.planted[s]=go&&u<STANCE;this.reach=Math.max(this.reach||0,Math.hypot(hz,hy)-(THIGH+SHIN))}
    const sw=Math.cos(ph*Math.PI*2),br=Math.sin(t*2.1);b.chest.rotation.set(.03*w,-.16*w*sw,.02*Math.sin(t*.9)*(1-w));b.chest.scale.set(1+.008*br,1+.012*br,1+.012*br);
    this.look=(this.look||0)+(look-(this.look||0))*(1-Math.exp(-dt*5));b.head.rotation.set(-.03*w+.02*Math.sin(t*1.3)*(1-w)+.02*w*s2,this.look*(1)+.07*w*sw+(1-w)*.14*Math.sin(t*.43),.02*Math.sin(t*.7)*(1-w));
    b.armL.rotation.set(.75*sw*w,0,.06+.02*br);b.armR.rotation.set(-.75*sw*w,0,-.06-.02*br);b.foreL.rotation.x=-.25-.45*w*Math.max(0,-sw)-.2*w;b.foreR.rotation.x=-.25-.45*w*Math.max(0,sw)-.2*w;
    if(this.wave>0){this.wave-=dt;const e=smooth(0,.3,this.wave)*smooth(0,.3,2.2-this.wave);b.armR.rotation.set(-.3*e,0,-.06-2.35*e);b.foreR.rotation.set(-.25*(1-e),0,(-.35+Math.sin(t*11)*.4)*e)}else b.foreR.rotation.z=0;
    const bl=(t%3.7)<.12?.12:1;b.eyes.scale.y=this.who==='gion'||PEOPLE[this.who]||this.extra?bl:1;
    const f=(t%5.3)<.25?Math.sin((t%5.3)*25)*.18:0;b.earL.rotation.set(-.08*w,0,f);b.earR.rotation.set(-.08*w,0,(t%7.1)<.25?-Math.sin((t%7.1)*25)*.18:0);
    b.t1.rotation.set(.1*w,.22*Math.sin(w>.5?ph*Math.PI*2:t*1.5),0);b.t2.rotation.set(0,.25*Math.sin((w>.5?ph*Math.PI*2:t*1.5)-.7),0);b.t3.rotation.set(.1*Math.sin(t*1.7),.25*Math.sin((w>.5?ph*Math.PI*2:t*1.5)-1.4),0)}
  toes(){this.root.updateMatrixWorld(true);for(const s of['L','R'])this.toe[s].set(0,-ANK,.115).applyMatrix4(this.b['foot'+s].matrixWorld);return this.toe}
  light(sun,tint,night,lamps){this.own.sun.value.copy(sun);this.own.tint.value.copy(tint);this.own.night.value=night;const c=this.own.lampC.value.set(0,0,0),d=this.own.lampD.value.set(0,.25,0);if(night<.02)return;
    const x=this.p.x,z=this.p.z;for(const l of lamps){const dx=l.p.x-x,dy=l.p.y-1,dz=l.p.z-z,q=dx*dx+dy*dy+dz*dz;if(q>l.r*l.r)continue;const r=Math.sqrt(q)+.01,k=l.k*(1-r/l.r)**2/(1+q*.22);c.x+=l.c.r*k;c.y+=l.c.g*k;c.z+=l.c.b*k;d.x+=dx/r*k;d.y+=dy/r*k;d.z+=dz/r*k}
    const M=Math.max(c.x,c.y,c.z);if(M>1)c.multiplyScalar(1/M);d.normalize()}
}
