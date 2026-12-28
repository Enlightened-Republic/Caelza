// Copied from Ether Hollow by scripts/town_body.py. Do not edit: run `sync` again.
// The body a passport look turns into: skin, face, hair, build and everyday clothes, all from one short string (hands.js, FEATURES).
// `new Crew('me:sk3.ns2.…')` or `new Crew('mayor:…')`. Same bones as everybody else, so every move, garment and hairdo fits.
import * as THREE from 'three';
import {PEOPLE} from './crew.js';
import {TOOLS,SHAPES as X,PAINT} from './wear.js';
import {FEATURES,readlook,colorof} from './features.js';
const PI=Math.PI,H=PI/2,INK='#1B1424',WHITE='#FFFFFF',V=(x,y,z)=>new THREE.Vector3(x,y,z),{shade}=TOOLS;
const mix=(a,b,t)=>'#'+new THREE.Color(a).lerp(new THREE.Color(b),Math.max(0,Math.min(1,t))).getHexString(),lum=c=>{const q=new THREE.Color(c);return q.r*.3+q.g*.59+q.b*.11};
const ss=(a,b,x)=>{x=Math.min(1,Math.max(0,(x-a)/(b-a)));return x*x*(3-2*x)},lerp=(a,b,t)=>a+(b-a)*t,rnd=(i,s=0)=>{const v=Math.sin(i*127.1+s*311.7)*43758.5453;return v-Math.floor(v)},pick=(k,v)=>FEATURES[k][2][v];
const lite=(c,k=1)=>mix(c,WHITE,(lum(c)<.03?.018:lum(c)<.12?.032:.09)*k);
const box=(w,h,d)=>new THREE.BoxGeometry(w,h,d);

// ---------- shapes ----------
// a sheet from a function of (u,v), with its own normals
function surf(f,nu,nv){const P=[],N=[],I=[],e=1e-3;for(let j=0;j<=nv;j++)for(let i=0;i<=nu;i++){const u=i/nu,v=j/nv,p=f(u,v),a=f(Math.min(1,u+e),v).sub(f(Math.max(0,u-e),v)),b=f(u,Math.min(1,v+e)).sub(f(u,Math.max(0,v-e))),n=a.cross(b);if(n.lengthSq()<1e-16)n.set(0,p.y>1?1:-1,0);n.normalize();P.push(p.x,p.y,p.z);N.push(n.x,n.y,n.z);if(i<nu&&j<nv){const q=j*(nu+1)+i;I.push(q,q+1,q+nu+2,q,q+nu+2,q+nu+1)}}
  const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(P,3));g.setAttribute('normal',new THREE.Float32BufferAttribute(N,3));g.setIndex(I);return g}
// a strand through a few points; rs: how thick along it. Its flat side lies on the head. g.f: how far along each corner is
function tube(pts,rs,o={}){const c=new THREE.CatmullRomCurve3(pts.map(p=>V(...p)),false,'centripetal'),S=o.seg||(pts.length-1)*2,n=o.n||6,fl=o.flat??.75,P=[],N=[],I=[],f=[],r=t=>{const q=t*(rs.length-1),i=Math.min(rs.length-2,Math.floor(q));return lerp(rs[i],rs[i+1],q-i)},L=[];if(r(0)>.006)L.push([0,.001]);for(let i=0;i<=S;i++)L.push([i/S,Math.max(.001,r(i/S)*(o.knots?(i%2?1.2:.72):1))]);if(r(1)>.006)L.push([1,.001]);
  L.forEach(([t,R],j)=>{const p=c.getPoint(t),d=c.getTangent(t),out=o.out?V(...o.out):V(p.x,.0001,p.z);out.addScaledVector(d,-out.dot(d));if(out.lengthSq()<1e-6)out.set(0,0,1).addScaledVector(d,-d.z);out.normalize();const s=d.clone().cross(out).normalize();for(let i=0;i<=n;i++){const a=i/n*2*PI,x=Math.cos(a),y=Math.sin(a);P.push(p.x+(s.x*x+out.x*y*fl)*R,p.y+(s.y*x+out.y*y*fl)*R,p.z+(s.z*x+out.z*y*fl)*R);const q=s.clone().multiplyScalar(x*fl).addScaledVector(out,y).normalize();N.push(q.x,q.y,q.z);f.push(t);if(j<L.length-1&&i<n){const k=j*(n+1)+i;I.push(k,k+n+2,k+1,k,k+n+1,k+n+2)}}});
  const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(P,3));g.setAttribute('normal',new THREE.Float32BufferAttribute(N,3));g.setIndex(I);
  // the turn of the ring depends on which way the strand runs: make sure it faces out
  const a=V(P[I[I.length>>1]*3],0,0),i=(I.length/6|0)*3,A=k=>V(P[I[i+k]*3],P[I[i+k]*3+1],P[I[i+k]*3+2]),q=A(1).sub(A(0)).cross(A(2).sub(A(0))),nn=V(N[I[i]*3],N[I[i]*3+1],N[I[i]*3+2]);if(q.dot(nn)<0)for(let k=0;k<I.length;k+=3)[I[k+1],I[k+2]]=[I[k+2],I[k+1]];g.setIndex(I);g.f=f;return g}
const flat=(pts,d=.012)=>{const g=new THREE.ExtrudeGeometry(new THREE.Shape(pts.map(p=>new THREE.Vector2(...p))),{depth:d,bevelEnabled:false});g.translate(0,0,-d/2);return g};
// a drawn line of some width, as an outline to cut out
const line=(pts,w)=>{const a=[],b=[];pts.forEach((p,i)=>{const q=pts[Math.max(0,i-1)],r=pts[Math.min(pts.length-1,i+1)],x=r[0]-q[0],y=r[1]-q[1],l=Math.hypot(x,y)||1,h=(typeof w==='function'?w(i/(pts.length-1)):w)/2;a.push([p[0]-y/l*h,p[1]+x/l*h]);b.push([p[0]+y/l*h,p[1]-x/l*h])});return[...a,...b.reverse()]};
const arc=(w,h,n=8,x0=0,y0=0)=>[...Array(n+1)].map((_,i)=>{const t=i/n*2-1;return[x0+t*w,y0+h*(1-t*t)]});
const disc=(rx,ry=rx,n=10,x=0,y=0)=>[...Array(n)].map((_,i)=>[x+Math.cos(i*2*PI/n)*rx,y+Math.sin(i*2*PI/n)*ry]);
// what two shapes share. b has no dents and runs anticlockwise
function clip(a,b){for(let i=0;i<b.length&&a.length;i++){const[p,q]=[b[i],b[(i+1)%b.length]],side=v=>(q[0]-p[0])*(v[1]-p[1])-(q[1]-p[1])*(v[0]-p[0]),r=[];a.forEach((v,j)=>{const w=a[(j+1)%a.length],s=side(v),t=side(w);if(s>=0)r.push(v);if(s>=0!==t>=0){const k=s/(s-t);r.push([v[0]+(w[0]-v[0])*k,v[1]+(w[1]-v[1])*k])}});a=r}return a}

// ---------- the head ----------
const A=.275,B=.2475,CZ=.253,CY=1.225;
const FACES=[{p:3.4,jaw:1,mid:1.02},{p:3.5,jaw:.84,mid:.97,top:.98,chin:.015},{p:7,jaw:1.03,mid:1,top:1},{p:4.4,jaw:.72,mid:1.01,top:1.05,chin:.012},{p:4.6,jaw:.92,mid:.93,top:.94,chin:.045},{p:4.6,jaw:1.1,mid:1.1,top:1.04},{p:4.2,jaw:.56,mid:1,top:1.02,chin:.035},{p:5.6,jaw:.8,mid:1,top:1.02,chin:.022},{p:3.6,jaw:.58,mid:.87,top:1,chin:.01},{p:6,jaw:1.17,mid:.98,top:.88,chin:.02}];
function headOf(o){const F=o.face||FACES[o.fs],wide=y=>y<CY?lerp(F.mid,F.jaw,((CY-y)/B)**1.4):lerp(F.mid,F.top||F.mid,Math.min(1,(y-CY)/B));
  const at=(th,ph,t=0)=>{const c=Math.cos(ph),x=Math.sin(th)*c,y=Math.sin(ph),z=Math.cos(th)*c,r=(Math.abs(x/A)**F.p+Math.abs(y/B)**F.p+Math.abs(z/CZ)**F.p)**(-1/F.p),Y=CY+y*r,k=wide(Y),q=Math.max(0,(CY-Y)/B);return V(x*(r*k+t),Y-(F.chin||0)*q**1.5+y*t,z*(r*(1-(1-F.jaw)*.25*q*q)+t))};
  const phi=(th,y)=>{let a=-1.5,b=1.5;for(let i=0;i<16;i++){const m=(a+b)/2;at(th,m).y<y?a=m:b=m}return(a+b)/2},front=(x,y)=>{const k=wide(y),q=1-Math.abs(x/A/k)**F.p-Math.abs((y-CY)/B)**F.p;return CZ*Math.max(.05,q)**(1/F.p)*(1-(1-F.jaw)*.25*Math.max(0,(CY-y)/B)**2)};
  return{F,at,phi,front,wide}}
// where hair starts, going round: 0 is the front, PI the back
const hairline=(th,o={})=>{const a=Math.abs(th);return a<.95?(o.front||1.385)-.03*ss(.55,.95,a):a<1.42?lerp((o.front||1.385)-.03,o.burn||1.23,ss(.95,1.2,a)):a<1.75?lerp(o.burn||1.23,1.29,ss(1.42,1.5,a)):lerp(1.29,o.nape||1.09,ss(1.75,2.2,a))};
const EYE=[ // half width, top and bottom of the lid from the inner to the outer corner, how much the outer corner is raised
 {w:.98,t:x=>1.02*(1-Math.abs(x)**2.4)**.5,b:x=>-.98*(1-Math.abs(x)**2.4)**.5},
 {w:1.16,t:x=>.76*(1-x*x)**.75,b:x=>-.62*(1-x*x)**.8,s:.2},
 {w:1.1,t:x=>Math.min(.4,1.2*(1-x*x)),b:x=>-.72*(1-x*x)**.7,s:.02,fold:.62},
 {w:1.16,t:x=>.46*(1-x**4),b:x=>-.5*(1-x*x)**.7,s:.14,plain:1},
 {w:1.12,t:x=>.8*(1-x*x)**.7,b:x=>-.62*(1-x*x)**.8,s:.46},
 {w:1.1,t:x=>.84*(1-x*x)**.6,b:x=>-.68*(1-x*x)**.7,s:-.38},
 {w:1.1,t:x=>.86*(1-x*x)**.6,b:()=>-.14,s:0,cheek:1},
 {w:1.2,t:x=>.4*(1-x*x)**.6,b:x=>-.36*(1-x*x)**.7,s:.1,plain:1},
 {w:1.02,t:x=>.14*(1-x**6),b:x=>-.9*(1-Math.abs(x)**2.4)**.5,s:-.06,fold:.95},
 null,{w:1.14,t:x=>.42*(1-x**4),b:x=>-.62*(1-x*x)**.7,s:.6,plain:1},{w:1.15,t:x=>.14*(1-x**6),b:x=>-.6*(1-x*x)**.6,s:.12,plain:1},{w:1.26,t:x=>.68*(1-x*x)**.85,b:x=>-.5*(1-x*x)**.8,s:.58},{w:1.08,t:x=>1.2*(1-Math.abs(x)**2.2)**.5,b:x=>-1.12*(1-Math.abs(x)**2.2)**.5}];
// parts from savage.js hook in here
export const MORE={};
const SIZE=[.8,1,1.2,1.42];
function eyePlan(o){const E=EYE[o.es],s=.05*SIZE[o.ez],N=9,x=i=>i/(N-1)*2-1,top=[],bot=[],y=(v,t)=>(v+(E?.s||0)*t)*s;if(!E)return{s,dots:1,cx:.115,cy:1.245,hi:s*1.1};for(let i=0;i<N;i++){const t=x(i);top.push([t*E.w*s,y(E.t(t),t)]);bot.push([t*E.w*s,y(E.b(t),t)])}
  return{E,s,top,bot,poly:[...bot,...top.slice(1,-1).reverse()],cx:.112+.007*Math.max(0,o.ez-1),cy:1.243,hi:Math.max(...top.map(p=>p[1]))}}

// ---------- the painter: the same strokes work on a new body and on a garment laid over it ----------
function painter(add,SH,o){const reg=c=>{if(SH&&!SH[c])SH[c]='#'+shade(new THREE.Color(c)).getHexString();return c},W=c=>typeof c==='function'?(...a)=>reg(c(...a)):reg(c),skin=colorof('sk',o.sk).toLowerCase(),dark=lum(skin)<.09,hair=colorof('hc',o.hc),tip=o.h2?colorof('h2',o.h2):hair,K=headOf(o);if(SH)SH[skin]=mix(skin,dark?'#12060a':'#5c1f2c',dark?.42:lum(skin)>.55?.24:.34);
  const S={o,K,cap:null,reg,skin,hair,tip,dark,fold:mix(skin,'#2a1020',dark?.5:.3),lineC:mix(skin,'#1a0d12',dark?.8:.66),
   lips:o.lc?colorof('lc',o.lc):mix(skin,dark?'#d0707c':'#b03048',dark?.34:.36),hue:f=>mix(hair,tip,f),
   put:(g,on,c,q={})=>add(g,on,q.x||0,q.y||0,q.z||0,W(c),{r:q.r,s:q.s,k:q.k??1}),
   strand:(on,pts,rs,c,q={})=>{const g=tube(pts,rs,q);let i=0;S.put(g,on,typeof c==='function'?()=>c(g.f[i++]):c,{k:q.k??.6})},
   // cut out and laid on the face: x is outwards on both sides
   plate:(on,pts,s,x,y,z,c,q={})=>S.put(flat(pts.map(p=>[p[0]*s,p[1]]),q.d),on,c,{x:x*s,y,z,r:[q.rx||0,(q.ry||0)*s,(q.rz||0)*s],k:q.k??0}),
   ball:(on,r,x,y,z,c,s,q={})=>S.put(sq(new THREE.SphereGeometry(r,q.n||10,q.m||8),q.p||4),on,c,{x,y,z,s,r:q.r,k:q.k})};
  return S}
const sq=(g,p)=>{const P=g.attributes.position,N=g.attributes.normal;for(let i=0;i<P.count;i++){const v=[P.getX(i),P.getY(i),P.getZ(i)],q=Math.hypot(...v);if(q<1e-6)continue;const k=v.reduce((s,x)=>s+Math.abs(x/q)**p,0)**(-1/p);P.setXYZ(i,v[0]*k,v[1]*k,v[2]*k);const n=v.map(x=>Math.sign(x)*Math.abs(x/q)**(p-1)),l=Math.hypot(...n);N.setXYZ(i,n[0]/l,n[1]/l,n[2]/l)}return g};

function eyes(S){const{o,K}=S,e=eyePlan(o),lash=o.la;for(const s of[1,-1]){if(s>0&&o.ex>>6&1)continue;const iris=s>0&&o.e2?colorof('e2',o.e2):colorof('ec',o.ec),z=K.front(e.cx,e.cy)+.003,ry=.1,P=(pts,d,c,x=0,y=0,k=0)=>S.plate('eyes',pts,s,e.cx+x,e.cy+y,z+d,c,{ry,k}),pu=o.pu,shine=lum(iris)<.05?mix(iris,WHITE,.4):iris,pale=mix(shine,WHITE,.7);
    if(e.dots&&pu){const u=e.s;P(disc(u*.7,u*1.05,14),0,pu===3?pale:mix(shine,INK,.72),0,0,pu===3?-1:0);if(pu!==3)MORE.pupil(P,pu,u*.8,[0,0],shine,pale,p=>p);continue}
    if(e.dots){const u=e.s;P(disc(u*.62,u*.95,12),0,lum(iris)>.25?mix(iris,INK,.25):mix(iris,INK,.55));P(disc(u*.4,u*.5,10,0,-u*.25),.004,iris);P(disc(u*.2,u*.24,6),.008,WHITE,-s*u*.12*s,u*.42);if(lash>1)for(const i of[0,1,2])P(line([[u*(.35+i*.16),u*(.62-i*.24)],[u*(.75+i*.25),u*(1-i*.3)]],q=>.009*(1-q*.7)),.002,INK);continue}
    const u=e.s,E=e.E;P(e.poly,0,pu===4?'#100a16':pu===3?pale:WHITE,0,0,pu===3?-1:0);const ic=[-.1*u,(E.fold===.95?-.22:E.cheek?.26:0)*u],R=o.es===7||o.es===3?.66:.74;if(pu===3){}else if(pu){MORE.pupil(P,pu,u,ic,shine,pale,p=>clip(p,e.poly))}else{const I=clip(disc(u*R*.82,u*R,14,...ic),e.poly);if(I.length>2)P(I,.004,iris);const J=clip(disc(u*R*.42,u*R*.56,10,...ic),e.poly);if(J.length>2)P(J,.008,mix(iris,'#0d0812',.86))}
    const h=Math.min(e.hi-u*.16,ic[1]+u*.3);if(!pu||pu===1||pu===10||pu===4)P(disc(u*.17,u*.17,6,ic[0]-s*u*.2*s+u*.0,h-u*.08),.012,WHITE);
    // the lid, its fold, and the lashes
    if(E.fold){const f=[...e.top.map(p=>[p[0]*1.03,p[1]-.002]),...e.top.map(p=>{const t=p[0]/(E.w*u);return[p[0]*1.06,p[1]+u*(E.fold*(1-t*t)**.5+.06)]}).reverse()];P(f,.006,mix(S.skin,S.fold,.42))}
    else if(!E.plain)P(line(e.top.slice(1,-1).map(p=>[p[0]*1.02,p[1]*1.0+u*.27]),.0065),.0,S.fold);
    const T=[.0075,.012,.013,.014][lash]*(.7+.3*SIZE[o.ez]),out=e.top.at(-1);P(line(e.top,q=>T*(.75+.5*q)),.011,INK);if(lash)P(line([[out[0]-u*.1,out[1]],[out[0]+u*.24,out[1]+u*.16]],q=>.011*(1-q*.6)),.0112,INK);
    if(lash===2)for(const i of[3,5,7]){const p=e.top[i];P(line([p,[p[0]+u*(.02+(i-3)*.09),p[1]+u*.38]],q=>.0095*(1-q*.75)),.0114,INK)}
    if(lash===3)P([[out[0]-u*.55,e.top.at(-3)[1]],[out[0]+u*.62,out[1]+u*.46],[out[0]-u*.02,out[1]-u*.1]],.0116,INK);
    if(E.cheek)P(line(arc(E.w*u*.8,-u*.12,6,0,-u*.36),.007),.0,S.fold)}
  return e}
function brows(S,e){const{o,K}=S;if(o.bw===9)return;const raw=lum(S.hair)<.4?S.hair:mix(S.hair,'#6a4a38',.45),c=lum(raw)<.012&&S.dark?'#120b10':mix(raw,INK,S.hair===raw?.18:.1),w=.052*(.85+.15*SIZE[o.ez]*1.2),y=Math.max(1.328,e.cy+e.hi+.034),D=[[[-1,-.2],[-.3,.28],[.4,.3],[1,-.15]],[[-1,0],[0,.04],[1,.02]],[[-1,-.35],[-.1,.25],[.42,.62],[1,-.3]],[[-1,-.1],[-.2,.3],[.4,.32],[1,-.15]],[[-1,-.1],[0,.34],[1,-.1]],[[-1,-.05],[-.3,.3],[.4,.34],[1,-.05]],[[-1,-.2],[-.1,.26],[.42,.4],[1,-.2]],[[-1,.65],[0,.3],[1,-.35]],[[-1,-.75],[0,-.02],[1,.5]],0,[[-1,-1.1],[-.2,.1],[1,.95]],[[-1,-.5],[.1,.5],[1.35,1.15]],[[-1,-.4],[-.1,.3],[1,.3]]][o.bw],T=[.018,.017,.017,.029,.009,.034,.02,.019,.026,0,.034,.026,.024][o.bw];
  for(const s of[1,-1]){const z=K.front(.12,y)+.006,L=D.map(p=>[p[0]*w,p[1]*.032]),P=pts=>S.plate('head',pts,s,.116,y,z,c,{ry:.12,d:.016}),th=q=>T*(1-.45*Math.max(0,q-.35)/.65);
    if(o.bw===6||o.bw===12){const C=new THREE.CatmullRomCurve3(L.map(p=>V(p[0],p[1],0))),g=(a,b)=>[0,.33,.66,1].map(t=>{const p=C.getPoint(a+(b-a)*t);return[p.x,p.y]});P(line(g(0,.6),T));P(line(g(.7,1),T*.75))}else P(line(L,th));if(o.bw===5)for(let i=0;i<4;i++)P(line([[(i-1.5)*.025,.004],[(i-1.5)*.025+.012,.026]],.009))}}

// a nose built in slices from the bridge down: [height, half width, how far it stands out]
const loft=(K,L)=>surf((u,v)=>{const q=(1-v)*(L.length-1),i=Math.min(L.length-2,Math.floor(q)),t=q-i,f=t*t*(3-2*t),y=lerp(L[i][0],L[i+1][0],t),w=lerp(L[i][1],L[i+1][1],f),d=lerp(L[i][2],L[i+1][2],f),a=(1-u)*PI;return V(Math.cos(a)*w,y,K.front(0,y)-.006+Math.sin(a)**.8*d)},10,(L.length-1)*3);
function nose(S){const{o,K}=S,k=[.8,1,1.26][o.nz],c=mix(S.skin,S.dark?'#e08a78':'#d8545c',S.dark?.055:.085),n=o.ns,Z=K.front(0,1.18),y0=n===3||n===4?1.19:1.18,B=(r,x,y,z,s,q)=>S.ball('head',r*k,x*k,y0+y*k,Z+z*k,c,s,{n:12,m:9,p:2.6,k:.5,...q}),under=(w,y,h=.4)=>S.plate('head',[...arc(w*k,w*h*k,8),...arc(w*k,-w*.12*k,6).reverse()],1,0,y0+y*k-w*h*.55*k,K.front(0,y0+y*k)+.002,mix(S.skin,S.dark?'#0c0406':'#7a2c34',S.dark?.55:.3),{d:.006}),holes=(x,y,w=.0085,z=.03)=>{for(const s of[1,-1])S.plate('head',disc(w*k,w*.62*k,7),s,x*k,y0+y*k,Z+z*k,S.lineC,{rx:.5,rz:-.25,d:.008})},L=l=>{const g=loft(K,l.map(([y,w,d])=>[y0+y*k,w*k,d*k]));S.put(g,'head',c,{k:.5})};
  if(n<10)under([.03,.022,.042,.034,.042,.026,.022,.028,.028,.028][n],[-.028,-.02,-.042,-.03,-.03,-.062,-.016,-.058,-.024,-.048][n],.3);
  if(n===0)B(.034,0,.004,.014,[1.05,1,.95]);
  else if(n===1){B(.024,0,0,.01,[1.05,.9,.9]);holes(.011,-.014,.005,.028)}
  else if(n===2){B(.047,0,0,.018,[1.06,1,.9]);for(const s of[1,-1])B(.021,s*.043,-.012,.004,[1,1,.9])}
  else if(n===3){L([[.085,.012,.004],[.03,.018,.016],[-.012,.03,.034],[-.034,.02,.01]]);for(const s of[1,-1])B(.028,s*.036,-.014,.004,[1.15,.86,.9]);holes(.024,-.03,.009,.026)}
  else if(n===4){L([[.075,.028,.012],[.03,.034,.022],[-.01,.046,.036],[-.034,.036,.014]]);for(const s of[1,-1])B(.03,s*.05,-.012,.004,[1.1,.95,.85]);holes(.03,-.031,.011,.03)}
  else if(n===5){L([[.1,.014,.01],[.05,.018,.024],[0,.021,.038],[-.045,.027,.05],[-.066,.02,.012]]);holes(.013,-.06,.007,.034)}
  else if(n===6){S.put(new THREE.ConeGeometry(.03*k,.085*k,5),'head',c,{x:0,y:y0,z:Z+.034*k,r:[H-.08,0,0],k:.5});L([[.08,.009,.006],[.02,.014,.014],[-.01,.02,.02],[-.02,.01,.008]])}
  else if(n===7){L([[.095,.014,.012],[.055,.021,.044],[.01,.02,.044],[-.034,.026,.05],[-.06,.018,.012]]);for(const s of[1,-1])B(.018,s*.024,-.04,.006,[1,.9,1]);holes(.014,-.055,.006,.036)}
  else if(n===8){L([[.075,.012,.004],[.03,.014,.014],[.008,.026,.046],[-.022,.026,.014]]);B(.022,0,.01,.034,[1.15,.95,.95]);for(const s of[1,-1])B(.016,s*.027,-.008,.008,[1,1,1]);holes(.013,-.013,.0085,.044)}
  else if(n===9){L([[.09,.016,.014],[.04,.018,.026],[-.01,.022,.036],[-.036,.026,.034],[-.05,.018,.008]]);for(const s of[1,-1])B(.016,s*.023,-.034,.006,[1,.85,1])}
  else if(n===10){const m=mix(S.skin,'#fff6e6',S.dark?.22:.5);S.ball('head',.112,0,1.15,Z-.012,m,[1.05,.7,.95],{n:18,m:12,p:4.5});S.ball('head',.034*k,0,1.2,Z+.1,INK,[1.25,.85,.9],{n:12,m:8,k:.2})}
}
// lip: colour over the mouth (makeup), null for their own
function mouth(S,lip){const{o,K}=S,on='mouth',beard=o.fh>=4&&o.fh<=6,Y=1.108-(o.ns===5&&o.nz===2?.012:0),Z=(o.ns===10?K.front(0,1.18)+.098:K.front(0,Y)+(beard?.034:.004)),c=lip||S.lips,D='#5a1c2a',ln=S.lineC,P=(pts,d,col,q={})=>S.plate(on,pts,1,0,Y,Z+d,col,{d:.01,...q}),own=o.lc||lip,low=(w,h,y=0)=>P([...arc(w,-h,8,0,y),...arc(w*.96,-h*.12,8,0,y).reverse()],-.001,c),teeth=(p,y)=>P(p,.005,WHITE),m=o.mo;
  if(m===0){low(.046,.036);P(line(arc(.056,-.024,10,0,.012),own?.013:.0095),.003,own?mix(c,INK,.4):ln)}
  else if(m===1){const w=.07;P([[-w,.014],[w,.014],[w*.78,-.03],[w*.34,-.052],[-w*.34,-.052],[-w*.78,-.03]],0,D);P([[-w*.93,.012],[w*.93,.012],[w*.84,-.01],[-w*.84,-.01]],.005,WHITE);P([[-w*.42,-.034],[w*.42,-.034],[w*.3,-.048],[-w*.3,-.048]],.005,'#E58F86');if(own)P(line([[-w*1.02,.014],[-w*.78,-.032],[-w*.34,-.055],[w*.34,-.055],[w*.78,-.032],[w*1.02,.014]],.011),.007,c)}
  else if(m===2){low(.028,.022,.002);P(line(arc(.03,-.008,6,0,.004),.009),.003,own?mix(c,INK,.4):ln)}
  else if(m===3||m===11||m===7){const w=m===11?.066:m===3?.052:.04,h=m===11?1.45:m===3?1.1:1.05,y=m===7?-.35:0,U=[[-1,0],[-.45,.017*h/.02*.02/.02],[-.2,.95],[0,.7],[.2,.95],[.45,.85],[1,0]].map(p=>[p[0]*w,(Math.abs(p[0])===1?y*.02:p[1]>.99?.017*h:p[1]*.018*h)]);U[1][1]=.0153*h;P([...U,...arc(w*.96,-.026*h,8,0,y*.012).reverse()],0,c);P(line(m===7?[[-w*.95,-.011],[-w*.4,.002],[0,-.001],[w*.4,.002],[w*.95,-.011]]:[[-w*.95,.002],[-w*.4,-.003],[0,.001],[w*.4,-.003],[w*.95,.002]],.0065),.006,mix(c,INK,.62));P(line(arc(w*.42,-.004,5,0,-.0125*h),.006),.006,mix(c,WHITE,.3))}
  else if(m===4){const w=.084;P([...arc(w,-.05,12,0,.018),...arc(w,-.008,8,0,.018).reverse()],0,D);P([...arc(w*.9,-.03,10,0,.014),...arc(w*.9,-.008,8,0,.016).reverse()],.005,WHITE);P(line(arc(w*1.03,-.052,12,0,.018),own?.012:.007),.007,own?c:ln)}
  else if(m===5){low(.034,.028,-.002);P(line([[-.046,-.005],[-.01,-.008],[.03,.002],[.06,.022]],q=>.0095+(own?.003:0)),.003,own?mix(c,INK,.4):ln);P(line([[.056,.034],[.068,.018]],.007),.003,ln)}
  else if(m===6){low(.036,.026,-.002);P(line([[-.046,0],[0,-.002],[.046,0]],own?.012:.009),.003,own?mix(c,INK,.4):ln)}
  else if(m===8){for(const s of[1,-1])P(line(arc(.029,-.02,8,s*.028,.012),.0095),.003,own?mix(c,INK,.3):ln);P([[-.014,-.004],[.014,-.004],[0,-.022]],.0,c)}
  else if(m===9){low(.044,.034,.002);P(line(arc(.062,-.018,10,0,.012),.0095),.003,own?mix(c,INK,.4):ln);for(const s of[1,-1])P([[s*.034-.011,.002],[s*.034+.011,.002],[s*.034,-.028]],.006,WHITE,{k:.15})}
  else if(m===10){P(disc(.03,.034,12,0,-.006),0,own?c:mix(c,INK,.2));P(disc(.022,.026,10,0,-.006),.004,D);P(disc(.015,.01,8,0,-.02),.007,'#E58F86')}
}
function beard(S){const{o,K}=S,f=o.fh;if(f<2)return;const h=mix(S.hair,INK,.06),h2=mix(S.hair,WHITE,.07),Zm=(o.ns===10?.09:0)+K.front(0,1.14);
  // a layer that sits on the jaw: t how thick, up how high it goes at each angle, from ear to ear
  const jaw=(t,up,lo,A0=1.62)=>{const g=surf((u,v)=>{const th=(u*2-1)*A0,a=K.phi(th,lo),b=K.phi(th,up(Math.abs(th))),ph=lerp(a,b,v),e=Math.min(1,v/.12,(1-v)/.16,(1-Math.abs(u*2-1))/.06);return K.at(th,ph,-.008+(t+.008)*Math.sqrt(Math.max(0,e)))},30,8);S.put(g,'head',h,{k:.7})};
  const tache=(w,dr,t=.026)=>{for(const s of[1,-1])S.plate('head',line([[.004,.006],[w*.5,.004],[w,-dr]],q=>t*(1-q*.6)),s,0,1.143,Zm+(f>3?.036:.012),h,{d:.022,k:.4})};
  if(f===2)tache(.07,.022,.03);if(f===9){tache(.06,.0,.024);for(const s of[1,-1])S.plate('head',line([[.05,.0],[.082,-.004],[.098,.018],[.086,.034]],q=>.016*(1-q*.5)),s,0,1.143,Zm+.012,h,{d:.02,k:.4})}
  if(f===3){tache(.05,.02,.02);S.ball('head',.05,0,1.035,K.front(0,1.05)+.0,h,[.95,1,.7],{p:3.4,k:.6});S.plate('head',line([[.05,1.127-1.09],[.056,-.02],[.036,-.05]],.014),1,0,1.09,Zm+.004,h);S.plate('head',line([[.05,1.127-1.09],[.056,-.02],[.036,-.05]],.014),-1,0,1.09,Zm+.004,h)}
  if(f===4){jaw(.02,a=>a<.5?1.155:lerp(1.155,1.24,ss(.5,1.5,a)),1.0);tache(.062,.018,.022)}
  if(f===5){jaw(.034,a=>a<.5?1.165:lerp(1.165,1.25,ss(.5,1.45,a)),.985);S.ball('head',.13,0,1.02,.12,h,[1.25,.6,1.1],{n:14,m:9,p:3.6});tache(.075,.024,.03)}
  if(f===6){jaw(.034,a=>a<.5?1.165:lerp(1.165,1.25,ss(.5,1.45,a)),.985);for(const[x,y,z,w]of[[0,.72,.24,.075],[.07,.8,.21,.066],[-.07,.8,.21,.066],[.125,.89,.16,.055],[-.125,.89,.16,.055]])S.strand('head',[[x*1.1,1.06,.2-Math.abs(x)*.4],[x*1.2,.96,z],[x*.7,y,z+.0]],[w,w*1.02,.012],x&&Math.abs(x)<.1?h2:h,{flat:.8,k:.8});tache(.078,.03,.032)}
  if(f===7)for(const s of[1,-1])S.put(surf((u,v)=>{const th=s*lerp(1.12,1.5,s>0?u:1-u),ph=K.phi(th,lerp(1.09+.02*(1-u),1.27,v)),e=Math.min(1,v/.2,(1-v)/.1+.4,u/.2,(1-u)/.2);return K.at(th,ph,-.006+.024*Math.sqrt(Math.max(0,e)))},6,7),'head',h,{k:.6});
  if(f===8)S.ball('head',.026,0,1.062,K.front(0,1.07)+.004,h,[.8,1.2,.7],{n:8,m:6,k:.3})}

// ---------- ears ----------
function ears(S){const{o,K,skin}=S,w=K.wide(1.2),n=o.er,inn=mix(skin,'#b03048',.3),pink='#f3b9b4';if(o.hs===20&&n<5)return;for(const s of[1,-1]){const e='ear'+(s>0?'L':'R');
    if(n<3){const r=[.05,.038,.068][n];S.ball('head',r,s*(.272*w+r*.26),1.2,.0,skin,[.6,1,.8],{p:4,k:.8});S.ball('head',r*.52,s*(.272*w+r*.52),1.2,.012,inn,[.5,1,.8],{p:4,k:0})}
    else if(n<5){const L=n===3?.12:.21,g=new THREE.ConeGeometry(.045,L,5);S.put(g,'head',skin,{x:s*(.27*w+L*.3),y:1.225+L*.22,z:-.012,r:[0,.3*s,-s*(n===3?.85:1.12)],s:[1,1,.55],k:.8});S.put(new THREE.ConeGeometry(.024,L*.66,5),'head',inn,{x:s*(.27*w+L*.26),y:1.222+L*.18,z:.008,r:[0,.3*s,-s*(n===3?.85:1.12)],s:[1,1,.5],k:0});S.ball('head',.034,s*.276*w,1.195,-.005,skin,[.6,1,.8],{k:.7})}
    else{const up=S.lift||0,fur=o.sk>=20&&o.hs===0?skin:S.hair;
      if(n===5){S.put(new THREE.ConeGeometry(.105,.2,4),e,fur,{x:s*.17,y:1.52+up,z:-.01,r:[0,PI/4,-s*.2],s:[1,1,.6]});S.put(new THREE.ConeGeometry(.062,.14,4),e,pink,{x:s*.168,y:1.505+up,z:.028,r:[0,PI/4,-s*.2],s:[1,1,.45],k:0})}
      if(n===6){S.put(new THREE.ConeGeometry(.112,.29,12,3),e,(x,y)=>y>1.62+up?mix(fur,INK,.75):fur,{x:s*.18,y:1.55+up,z:-.02,r:[0,0,-s*.24],s:[1,1,.6]});S.put(new THREE.ConeGeometry(.064,.19,8),e,'#f7efe2',{x:s*.176,y:1.525+up,z:.034,r:[.05,0,-s*.24],s:[1,1,.4],k:0})}
      if(n===7){S.ball(e,.062,s*.12,1.67+up,-.01,fur,[.95,2.9,.6],{n:10,m:10,p:3,r:[0,0,-s*.13]});S.ball(e,.035,s*.122,1.665+up,.022,pink,[.9,3.5,.4],{n:8,m:8,p:3,r:[0,0,-s*.13],k:0})}
      if(n===8){S.ball(e,.085,s*.2,1.485+up,-.01,fur,[1,.95,.6],{n:12,m:9,p:2.6});S.ball(e,.05,s*.2,1.485+up,.034,pink,[1,.95,.4],{n:10,m:7,p:2.6,k:0})}}}}

// ---------- hair ----------
const LIFT={5:.05,6:.13,7:.03,11:.05,21:.08,4:.05,18:.02},OVER={5:1.12,6:1.4,8:1.08,9:1.06,11:1.14,12:1.1,13:1.1,14:1.08,20:1.1,21:1.16,23:1.14,4:1.06};
function hair(S,m){const{o,K}=S,h=o.hs;if(!h)return;const c=S.hair,A2=lite(c),B2=mix(c,INK,.22),tone=i=>[c,A2,c,B2][i&3],on='head',tag=y=>y>1.345?'head':'hairlow',fade=(i,a=.55)=>f=>mix(tone(i),S.tip,o.h2?ss(a-.25,a+.2,f):0);
  m.tag=(x,y)=>tag(y);
  const cap=(t,q={})=>S.put(surf((u,v)=>{const th=(u-.5)*2*PI,p0=K.phi(th,hairline(th,q)),ph=lerp(p0,H,v),T=typeof t==='function'?t(th,ph):t;return K.at(th,ph,-.01+(T+.01)*ss(0,q.soft||.1,v))},q.nu||36,q.nv||12),on,q.c||c,{k:q.k??.8});
  // hanging hair all the way round from the temple to the back. to: how low it goes
  const fall=(q)=>{const n=q.n||7,G=(a,y,R)=>{const p=(Math.abs(Math.sin(a))**4+Math.abs(Math.cos(a))**4)**-.25;return[Math.sin(a)*p*R*K.wide(1.3),y,Math.cos(a)*p*R*.92-.02]};for(const s of[1,-1])for(let i=0;i<n;i++){const a=s*lerp(q.a0||1.12,PI*.985,i/(n-1)),w=(q.wave||0),e=q.to+(i%3)*.018+(i<2?q.front||0:0),N=q.N||5,P=[];for(let j=0;j<N;j++){const f=j/(N-1),y=lerp(1.42,e,f);P.push(G(a+(w?Math.sin(f*9+i*2)*.09:0),y,lerp(.262,q.R||.31,Math.min(1,f*2.2))+w*Math.sin(f*10+i*1.7)))}const r=q.r||.062;S.strand(on,P,[r*.5,r,r,r*(q.blunt?.95:.8),q.blunt?r*.8:.012],fade(i),{flat:q.flat??.6,n:6,seg:w?10:6,k:.7})}};
  // hair over the forehead, from a parting at x0
  const bangs=(L,r=.046)=>L.forEach(([x0,x1,y1,w],i)=>S.strand(on,[[x0*.8,1.475,.13],[lerp(x0,x1,.45),1.445,.262],[x1,y1,K.front(Math.min(.2,Math.abs(x1)),1.36)+.022]],[r*.7,(w||r),(w||r)*.72,.01],tone(i),{flat:.5,seg:5,k:.6}));
  const part=(s=1,x=.0,r=.06)=>{for(const q of[1,-1])for(let i=0;i<3;i++)S.strand(on,[[x+q*.008,1.492-i*.004,.16-i*.13],[x+q*(.12+i*.01),1.468,.21-i*.15],[q*.235*K.wide(1.4),1.38,.175-i*.15],[q*.285*K.wide(1.3),1.24,.12-i*.12]],[r*.6,r,r,r*.7],tone(i+(q>0?1:0)),{flat:.5,seg:7,k:.6})};
  const puff=(x,y,z,R,n,r,seed,sx=1)=>{S.ball(on,R,x,y,z,c,[sx,.96,.96],{n:16,m:12,p:2.3,k:.8});for(let i=0;i<n;i++){const v=1-2*(i+.5)/n,a=i*2.39996,q=Math.sqrt(1-v*v);S.ball(on,r*(.85+.35*rnd(i,seed)),x+Math.cos(a)*q*R*.93*sx,y+v*R*.9,z+Math.sin(a)*q*R*.9,(X0,Y0)=>o.h2&&Y0>y+R*.35?S.tip:tone(i),[1,1,1],{n:7,m:5,p:2.4,k:.55})}};
  const curls=(n,y0,r,R=.03)=>{for(let i=0;i<n;i++){const v=(i+.5)/n,ph0=H*(1-v*.98),a=i*2.39996,th=((a+PI)%(2*PI))-PI,lo=K.phi(th,hairline(th)+.02);const ph=Math.max(lo,ph0-.35*(1-ss(0,1,v))*0);const p=K.at(th,ph,R);if(p.y<y0)continue;S.ball(on,r*(.85+.35*rnd(i,3)),p.x,p.y,p.z,o.h2&&i%3===0?S.tip:tone(i),[1,1,1],{n:7,m:6,p:2.5,k:.6})}};
  if(h===1)cap(.012,{k:.3});
  if(h===2){cap((t,p)=>.022+.018*ss(.6,1.2,p),{burn:1.25});for(let i=0;i<7;i++){const x=(i-3)*.058;S.strand(on,[[x*.9,1.475,.1],[x,1.488,.21],[x*1.12+.012,1.415-(i%2)*.014,.274]],[.03,.042,.01],tone(i),{flat:.7,seg:4,k:.5})}}
  if(h===3){cap(.02,{burn:1.25});for(let i=0;i<6;i++)S.strand(on,[[.12,1.475,.17-i*.075],[.0,1.535,.2-i*.085],[-.15,1.5,.215-i*.085],[-.275*K.wide(1.4),1.37,.17-i*.07]],[.022,.055,.055,.014],fade(i,.8),{flat:.62,seg:7,k:.6});for(let i=0;i<4;i++)S.strand(on,[[.13,1.475,.15-i*.09],[.22,1.455,.15-i*.09],[.285*K.wide(1.4),1.34,.11-i*.08]],[.02,.042,.012],tone(i+1),{flat:.5,seg:5,k:.5});bangs([[.12,-.04,1.4],[.1,-.13,1.385]],.05)}
  if(h===4){cap(.03);const T=(x,y,z,l,w,rx,rz,i)=>S.put(new THREE.ConeGeometry(w,l,5),on,o.h2&&i%2?S.tip:tone(i),{x,y,z,r:[rx,0,rz],s:[1,1,.65],k:.6});let i=0;for(const[y,R,n,up]of[[1.42,.255,11,1.35],[1.5,.17,8,.8],[1.54,.06,4,.35]])for(let j=0;j<n;j++,i++){const a=j/n*2*PI+y*5,x=Math.sin(a),z=Math.cos(a);T(x*R*1.05,y+.02*rnd(i),z*R*.95-.01,.17+.06*rnd(i,1),.062,up*z+.2,-up*x-.25,i)}bangs([[-.16,-.2,1.33],[-.06,-.1,1.35],[.04,.0,1.325],[.12,.09,1.35],[.18,.2,1.33]],.05)}
  if(h===5){cap(.03,{burn:1.26});curls(58,1.24,.05)}
  if(h===6){const R=.40;S.put(surf((u,v)=>{const th=(u-.5)*2*PI,a=Math.abs(th),lo=K.phi(th,a<1.15?1.4:lerp(1.4,1.13,ss(1.15,1.6,a))),ph=lerp(lo,H,v),q=K.at(th,ph,0),d=V(Math.sin(th)*Math.cos(ph),Math.sin(ph)*.95,Math.cos(th)*Math.cos(ph)),big=V(d.x*R*1.02,1.31+d.y*R*.92,d.z*R*.86-.045);return q.lerp(big,ss(0,.3,v)*(a<1.15?.96:1)).addScaledVector(d,-.012*(1-ss(0,.06,v)))},36,14),on,(x,y)=>o.h2&&y>1.56?S.tip:c,{k:.8});for(let i=0;i<74;i++){const v=.98-1.25*(i+.5)/74,a=i*2.39996,q=Math.sqrt(Math.max(0,1-v*v)),x=Math.cos(a)*q,z=Math.sin(a)*q;if(z>.25&&v<.42||v<-.2)continue;S.ball(on,.05+.018*rnd(i,5),x*R*.98,1.31+v*R*.88,z*R*.82-.045,(X0,Y0)=>o.h2&&Y0>1.56?S.tip:tone(i),[1,1,1],{n:7,m:5,p:2.4,k:.55})}}
  if(h===7){cap(.012);for(const s of[1,-1]){puff(s*.25,1.545,-.05,.135,22,.042,s+4);S.put(new THREE.TorusGeometry(.07,.017,6,12),on,'#f2b84a',{x:s*.185,y:1.465,z:-.03,r:[H-.1,s*.75,0],k:.4})}}
  const hang=(q)=>{cap(q.cap||.02);let i=0;const L=(a,y0,to,R)=>{const p=(Math.abs(Math.sin(a))**4+Math.abs(Math.cos(a))**4)**-.25,w=K.wide(1.3),x=Math.sin(a)*p,z=Math.cos(a)*p,N=[[x*.13,1.487,z*.12-.02],[x*.245*w,1.44,z*.235-.02],[x*R*w,1.28,z*R*.92-.02],[x*(R+.012)*w,lerp(1.28,to,.5),z*(R+.01)*.92-.02+.012*Math.sin(i*2)],[x*(R-.005)*w,to,z*R*.9-.02]];S.strand(on,N,[q.r*.8,q.r,q.r,q.r,q.r*(q.end||.7)],fade(i,.6),{flat:.92,seg:q.knots?22:8,n:5,k:.45,knots:q.knots});if(q.bead&&i%3===0)S.ball(on,q.r*1.25,...N[4],['#f2b84a','#cfd3de'][i%2],[1,1.1,1],{n:7,m:5,k:.3});if(q.ring&&i%4===1)S.ball(on,q.r*1.2,N[3][0],N[3][1],N[3][2],'#f2b84a',[1,.8,1],{n:7,m:5,k:.3});i++};for(const s of[1,-1]){for(let j=0;j<q.n;j++)L(s*lerp(1.16,PI*.985,j/(q.n-1)),1.48,q.to+.05*rnd(j,s)+(j<2?.05:0),.292);for(let j=0;j<q.n-2;j++)L(s*lerp(1.3,PI*.95,j/(q.n-3)),1.48,q.to+.07+.05*rnd(j,s+7),.33)}
    for(const x of[-.12,-.04,.04,.12])S.strand(on,[[x*.6,1.49,-.02],[x*.9,1.487,.13],[x,1.41,.258]],[q.r*.7,q.r,.008],tone(Math.round(x*30)),{flat:.7,seg:q.knots?8:4,k:.4,n:5,knots:q.knots})};
  if(h===8)hang({n:8,r:.029,to:1.0,ring:1,end:.8});if(h===9)hang({n:9,r:.02,to:.82,bead:1,knots:1});
  if(h===10){cap(.004,{c:mix(S.skin,c,.45),k:0});for(let i=0;i<9;i++){const x=(i-4)*.058,P=[];for(let j=0;j<=8;j++){const f=j/8,a=lerp(.62,2.72,f),yy=Math.sin(a),zz=Math.cos(a),X=x*(1+.14*Math.sin(f*PI)),r=(Math.abs(X/A/K.wide(1.35))**4.4+Math.abs(yy/B)**4.4+Math.abs(zz/CZ)**4.4)**(-1/4.4);let lo=0,hi=.5;for(let k=0;k<12;k++){const M=(lo+hi)/2;(Math.abs(X/A/K.wide(1.35))**4.4+Math.abs(yy*M/B)**4.4+Math.abs(zz*M/CZ)**4.4)<1?lo=M:hi=M}P.push([X,CY+yy*lo+.006,zz*lo])}P.push([x*.95,1.09,-.25],[x*.8,1.0+.02*(i%2),-.235]);S.strand(on,P,[.012,...Array(9).fill(.0235),.012],fade(i,.85),{flat:.85,seg:30,n:5,k:.45,knots:1,out:[0,1,.0]})}}
  if(h===11){cap(.02);for(let i=0;i<84;i++){const v=(i+.5)/84,a=i*2.39996,th=((a+PI)%(2*PI))-PI,ph=Math.max(K.phi(th,hairline(th)+.03),Math.asin(1-v*.93)),p=K.at(th,ph,.0),q=K.at(th,ph,.085+.02*rnd(i));S.strand(on,[[p.x,p.y,p.z],[lerp(p.x,q.x,.6)+.01,lerp(p.y,q.y,.6),lerp(p.z,q.z,.6)],[q.x,q.y-.018*(1-Math.sin(ph)),q.z]],[.025,.024,.013],fade(i,.6),{flat:1,seg:5,n:5,k:.5,knots:1})}}
  if(h===12){cap(.024);part();fall({to:1.045,n:8,R:.315,blunt:1,r:.058,N:4});bangs([[-.17,-.21,1.335],[-.1,-.135,1.33],[-.03,-.05,1.328],[.05,.05,1.328],[.12,.135,1.33],[.17,.21,1.335]],.055)}
  if(h===13){cap(.024);part(1,.05);fall({to:.84,n:8,R:.315,wave:.016,r:.062,N:6})}
  if(h===14){cap(.022);part();fall({to:.7,n:9,R:.3,r:.056,N:5,blunt:1,flat:.45})}
  if(h===15){cap(.02);part(1,.08,.05);S.put(new THREE.TorusGeometry(.045,.018,6,12),on,o.h2?S.tip:'#c93c41',{x:0,y:1.13,z:-.275,r:[.4,0,0],k:.4});for(const[x,i]of[[0,0],[.04,1],[-.04,2]])S.strand(on,[[x*.4,1.15,-.24],[x,1.1,-.33],[x*1.3,.94,-.345],[x*.6,.76+.03*i,-.31]],[.035,.056,.05,.01],fade(i),{flat:.9,seg:8,k:.7,out:[0,0,-1]})}
  if(h===16){cap(.02);part(1,0,.05);for(const s of[1,-1]){S.strand(on,[[s*.245,1.2,-.06],[s*.275,1.08,.05],[s*.235,.93,.18],[s*.195,.74,.215]],[.035,.045,.042,.03],fade(1,.75),{flat:.9,seg:18,n:7,k:.55,knots:1});S.ball(on,.026,s*.194,.725,.216,o.h2?S.tip:'#ef8fb4',[1,1,1],{n:8,m:6,k:.4});S.strand(on,[[s*.194,.72,.216],[s*.19,.66,.215]],[.03,.008],fade(1,0),{flat:.8,seg:3,k:.5})}}
  if(h===17){cap(.022);part(1,.0,.05);S.ball(on,.115,0,1.56,-.17,o.h2?S.tip:c,[1.08,.9,1],{n:14,m:10,p:2.6});for(let i=0;i<5;i++)S.strand(on,[...Array(5)].map((_,j)=>{const a=i*1.257+j*.5;return[Math.cos(a)*.115,1.56+Math.sin(a)*.1,-.17+(j-2)*.045]}),[.012,.026,.03,.026,.012],tone(i),{flat:.6,seg:6,k:.5});S.put(new THREE.TorusGeometry(.085,.016,6,14),on,'#f2b84a',{x:0,y:1.485,z:-.13,r:[H-.55,0,0],k:.4});for(const s of[1,-1])S.strand(on,[[s*.24,1.36,.19],[s*.272,1.24,.2],[s*.258,1.1,.2]],[.012,.022,.006],c,{flat:.6,seg:5,k:.4})}
  if(h===18){cap(.026,{burn:1.2});for(let i=0;i<5;i++)S.strand(on,[[.1,1.5,.05-i*.07],[-.02,1.545,.06-i*.07],[-.16,1.5,.06-i*.07],[-.265,1.37,.02-i*.05]],[.03,.055,.052,.014],tone(i),{flat:.55,seg:6,k:.55});for(const s of[1,-1])for(let i=0;i<3;i++)S.strand(on,[[s*.255*K.wide(1.3),1.38,.15-i*.1],[s*.292*K.wide(1.3),1.28,.14-i*.1],[s*.28*K.wide(1.25),1.165-(i===1?.02:0),.165-i*.11]],[.04,.045,.008],fade(i,.8),{flat:.45,seg:5,k:.5});bangs([[.13,.08,1.36],[.12,0,1.335],[.1,-.08,1.32],[.06,-.155,1.31],[.02,-.215,1.3]],.055)}
  if(h===19){cap(.006,{c:mix(S.skin,c,.72),k:0});for(let i=0;i<7;i++)S.strand(on,[[.15,1.462,.2-i*.066],[.06,1.56-.004*i,.21-i*.066],[-.09,1.575-.004*i,.225-i*.066],[-.22,1.49,.235-i*.062],[-.262,1.4-(i<2?.05:0),.22-i*.055]],[.03,.062,.066,.052,.012],fade(i,.7),{flat:.7,seg:9,k:.6});bangs([[.1,-.08,1.4],[.04,-.17,1.36]],.052)}
  if(h===20){const f2=mix(c,INK,.14),li=lite(c,1.4),fold=(p,r,q)=>S.strand(q?.on||on,p,r,q?.c||li,{flat:.45,seg:q?.seg||8,k:.5,out:q?.out});
    // cloth round the face: open towards the front, closed behind
    S.put(surf((u,v)=>{const a=-u*2*PI,y0=1.21,ex=.226*K.wide(1.2),ey=Math.sin(a)>0?.168:.2,bx=Math.cos(a),by=Math.sin(a),s0=Math.sin(lerp(1.0,PI,v));/* from the rim of the face to the back of the head */
      const Rx=.325*Math.max(K.wide(1.2),K.wide(1.05)),Ry=by>0?.285:.285,Rz=.31,z=Math.cos(lerp(1.0,PI,v)),pw=3.5,n=(Math.abs(bx*s0)**pw+Math.abs(by*s0)**pw+Math.abs(z)**pw)**(-1/pw);const P=V(bx*s0*n*Rx,y0+.035+by*s0*n*Ry,z*n*Rz-.01),E=V(bx*(Math.abs(bx)**3+Math.abs(by)**3)**(-1/3)*ex,y0+by*(Math.abs(bx)**3+Math.abs(by)**3)**(-1/3)*ey,K.front(Math.min(.2,Math.abs(bx)*ex),y0+by*ey*.9)-.006);return E.lerp(P,ss(0,.2,v))},36,14),on,c,{k:.8});
    S.put(surf((u,v)=>{const a=u*2*PI,r=lerp(.2,.31,v)+.012*Math.sin(a*5),y=lerp(1.03,.8+.03*Math.cos(a),v),q=(Math.abs(Math.sin(a))**3.4+Math.abs(Math.cos(a))**3.4)**(-1/3.4);return V(-Math.sin(a)*q*r,y,Math.cos(a)*q*r*.88)},30,6),'chest',(x,y)=>y<.835?f2:c,{k:.8});
    fold([[-.21,1.05,.16],[-.05,.985,.265],[.14,.93,.262],[.25,.88,.17]],[.02,.052,.05,.02],{on:'chest'});fold([[.21,1.06,.14],[.08,1.0,.262],[-.1,.95,.268],[-.22,.9,.19]],[.018,.045,.04,.016],{on:'chest',c:f2});S.strand(on,[...Array(25)].map((_,i)=>{const a=i/24*2*PI,x=Math.cos(a),y=Math.sin(a),q=(Math.abs(x)**3+Math.abs(y)**3)**(-1/3),X=x*q*.232*K.wide(1.2),Y=1.21+y*q*(y>0?.174:.205);return[X,Y,K.front(Math.min(.2,Math.abs(X)),Math.max(1.01,Y))+.006]}),[.016,.016],li,{flat:.8,seg:36,n:5,k:.35,out:[0,0,1]})}
  if(h===21){const f2=mix(c,INK,.16),li=lite(c,1.4);S.put(surf((u,v)=>{const th=(u-.5)*2*PI,p0=K.phi(th,Math.abs(th)<1.2?1.375:lerp(1.375,1.2,ss(1.2,2.3,Math.abs(th)))),ph=lerp(p0,H,v),q=K.at(th,ph,.0),d=V(Math.sin(th)*Math.cos(ph),Math.sin(ph),Math.cos(th)*Math.cos(ph));return q.addScaledVector(d,lerp(-.01,.075,ss(0,.14,v))+.035*ss(.9,1.5,ph))},32,10),on,c,{k:.8});
    for(let i=0;i<4;i++)for(const s of[1,-1]){const y=1.4+i*.044,R=.318-i*.024;S.strand(on,[[s*-.03,y+.05-(i*.004),R*.93],[s*.15,y+.025,R*.88],[s*R*1.0*K.wide(1.4),y-.02-i*.003,.03],[s*.2,y-.05,-R*.84],[0,y-.06,-R*.93]],[.03,.045,.045,.045,.03],(i+(s>0?1:0))%2?li:f2,{flat:.5,seg:10,k:.55})}S.ball(on,.04,0,1.5,.292,'#f2b84a',[.8,1.15,.6],{n:8,m:6,k:.4});S.ball(on,.022,0,1.5,.315,mix(c,'#d04060',.5),[.8,1.2,.6],{n:7,m:5,k:0})}
  if(h===22){S.put(surf((u,v)=>{const th=lerp(1.18,2*PI-1.18,u),b=th>PI?2*PI-th:th,a=K.phi(th,hairline(b)),e=K.phi(th,1.385),ph=lerp(a,e,v);return K.at(th,ph,-.008+.04*Math.sqrt(Math.max(0,Math.min(1,v/.15,(1-v)/.3,u/.05,(1-u)/.05))))},30,7),on,(x,y)=>Math.round(x*40+y*10)%3?c:A2,{k:.7});for(let i=0;i<4;i++)S.strand(on,[[.16,1.42,.02-i*.05],[.03,1.492,.03-i*.05],[-.13,1.478,.02-i*.05],[-.24,1.4,-.02-i*.04]],[.006,.009,.009,.005],c,{flat:.5,seg:6,k:0})}
  if(h===23){cap(.03);part(1,.06,.055);for(const s of[1,-1])for(let i=0;i<8;i++){const a=s*lerp(1.14,PI*.98,i/7),p=(Math.abs(Math.sin(a))**4+Math.abs(Math.cos(a))**4)**-.25,P=[];for(let j=0;j<=12;j++){const f=j/12,t=j*1.5+i,R=.315+.026*Math.cos(t)+(i%2)*.02;P.push([Math.sin(a+Math.sin(t)*.085)*p*R*K.wide(1.3),lerp(1.4,.86+.03*(i%3),f),Math.cos(a+Math.sin(t)*.085)*p*R*.92-.02])}S.strand(on,P,[.03,.046,.046,.044,.02],fade(i),{flat:.9,seg:24,n:5,k:.55})}curls(20,1.43,.05)}
  if(h===24){cap(.026);fall({to:1.13,n:7,R:.305,r:.055,N:4,front:.02});for(let i=0;i<4;i++)S.strand(on,[[.14,1.485,.1-i*.09],[.0,1.535,.12-i*.09],[-.16,1.5,.12-i*.09],[-.285,1.33,.09-i*.08]],[.03,.058,.058,.016],tone(i),{flat:.55,seg:7,k:.6});bangs([[.16,.12,1.355],[.15,.03,1.325],[.13,-.06,1.302],[.1,-.145,1.29],[.06,-.22,1.27]],.064)}
  m.tag=''}

// ---------- skin that isn't one colour ----------
const PATCH=[[.13,1.3,.09],[-.2,1.12,.1],[.06,1.05,.075],[-.09,1.36,.07],[.24,1.17,.08],[-.02,1.2,.045]];
function skinAt(S){const{o,skin}=S,vit=o.mk>>2&1,pale=mix(skin,'#ffe9dc',S.dark?.72:.62),stub=mix(skin,S.hair,S.dark?.5:.28),scalp=mix(skin,S.hair,o.hs===0||o.hs===10?.22:o.hs===22?.05:o.hs===19?.72:1),K=S.K,cloth=o.hs===20||o.hs===21;
  return(x,y,z)=>{if(o.hs===20&&(z<.1||(Math.abs(x)/.232/K.wide(1.2))**3+(Math.abs(y-1.21)/(y>1.21?.174:.205))**3>.94))return S.hair;const a=Math.atan2(x,z);if(y>hairline(a)+.03&&!cloth)return scalp;if(o.fh===1&&y<1.165+.07*ss(.12,.27,Math.abs(x))&&y>1.0&&z>-.02&&!(Math.abs(x)<.05&&y>1.085&&y<1.125))return stub;if(vit&&z>-.05)for(const[X,Y,r]of PATCH)if(Math.hypot(x-X,(y-Y)*1.15)*(1+.25*Math.sin(Math.atan2(y-Y,x-X)*3+X*40))<r)return pale;return skin}}
function marks(S,e){const{o,K,skin}=S,b=i=>o.mk>>i&1,P=(pts,s,x,y,c,q={})=>S.plate('head',pts,s,x,y,K.front(Math.min(.24,Math.abs(x)),y)+.001+(q.z||0),c,{d:.008,ry:Math.abs(x)*Math.abs(x)*9,...q}),spot=S.dark?mix(skin,'#160a08',.62):mix(skin,'#8a4526',.55);
  if(b(0))for(const s of[1,-1])for(const[x,y,r]of[[.075,1.168,.0075],[.105,1.183,.0085],[.135,1.166,.0075],[.165,1.184,.008],[.12,1.146,.0068],[.19,1.163,.0068],[.088,1.142,.006]])P(disc(r,r,6),s,x+(s>0?.004:0),y+(s>0?.004:0),spot);
  if(b(0))for(const x of[-.02,.022])S.plate('head',disc(.006,.006,6),1,x,1.215,K.front(0,1.215)+(o.ns===10?0:.022),spot,{d:.01});
  if(b(1))P(disc(.0105,.0105,8),1,.078,1.128,S.dark?'#120808':'#4a2820');
  if(b(3))P([[-.04,-.01],[-.02,.03],[.012,.02],[.034,.036],[.046,.0],[.02,-.02],[.004,-.042],[-.022,-.03]],-1,.168,1.17,mix(skin,'#7a2433',S.dark?.55:.42));
  if(b(4)){const c=S.dark?mix(skin,'#f0b8a8',.5):mix(skin,'#b8455a',.4);P(line([[.01,.075],[.0,.02],[.012,-.07]],q=>.0125*(1-Math.abs(q-.5))),-1,.158,1.262,c,{z:.012});for(const y of[-.04,.05])P(line([[-.014,.004],[.022,-.004]],.006),-1,.16,1.262+y,c,{z:.012})}
  if(b(5))for(const s of[1,-1])P(line([[0,.018],[.01,.002],[.002,-.016]],.0085),s,.098,1.118,S.lineC);
  if(b(6))for(const s of[1,-1])P(disc(.036,.02,10),s,.178,1.158,mix(skin,S.dark?'#c8404e':'#ea5468',S.dark?.34:.42));
  if(b(7))for(const s of[1,-1]){const x=e.cx+e.s*1.45;for(const[a,l]of[[.35,.03],[0,.034],[-.35,.03]])P(line([[0,a*.03],[l,a*.055]],.0058),s,Math.min(x,.205),1.243,S.fold);P(line([[.0,.028],[.014,.0],[.016,-.026]],.0065),s,.066,1.146,S.fold)}
  if(b(8))for(const s of[1,-1])for(const y of[0,1])P(line([[-.034,-.004],[.03,.012]],q=>.017*(1-q*.4)),s,.195,1.176-y*.032,o.h2?S.tip:S.dark?mix(skin,'#ffffff',.55):mix(S.hair,INK,.1));
  if(b(9)){S.put(new THREE.OctahedronGeometry(.02),'head','#3fd0c0',{x:0,y:1.348,z:K.front(0,1.348)+.006,s:[.8,1.25,.6],k:.3})}}
function extras(S,m,e){const{o,K}=S,b=i=>o.ex>>i&1,w=K.wide(1.24),Z=Math.max(.278,K.front(0,1.22)+.024),G='#f2b84a',steel='#c9cdd8';
  if(b(0)||b(1)){m.tag='glasses';const R=Math.max(.074,e.s*1.34),fr=b(1)?'#3a3050':G;for(const s of[1,-1]){if(b(0)){S.put(new THREE.TorusGeometry(R,.0095,6,18),'head',fr,{x:s*e.cx*1.02,y:1.245,z:Z,k:.15})}else for(const[x,y,W0,H0]of[[0,R*.86,R*2.2,.022],[0,-R*.8,R*2.1,.013],[R*1.04,0,.015,R*1.72],[-R*1.04,0,.015,R*1.72]])S.put(box(W0,H0,.018),'head',fr,{x:s*e.cx*1.04+x,y:1.243+y,z:Z,k:.15});S.strand('head',[[s*(e.cx+R),1.255,Z],[s*.268*w,1.255,.2],[s*.293*w,1.255,.07],[s*.293*w,1.248,-.03]],[.0075,.0075,.0075,.0075],fr,{flat:.8,seg:9,k:.2})}S.put(box(Math.max(.02,2*(e.cx-R)+.02),.013,.014),'head',fr,{x:0,y:1.255,z:Z+.002,k:0});m.tag=''}
  if(b(2)){const c='#2fb0c8',x0=.285*w;for(const s of[1,-1]){S.ball('head',.027,s*(x0+.03),1.255,-.035,c,[.7,1.5,.85],{n:9,m:7,k:.6});S.strand('head',[[s*(x0+.032),1.285,-.02],[s*(x0+.045),1.262,.03],[s*(x0+.03),1.215,.035]],[.007,.007,.007],WHITE,{flat:1,seg:6,k:.3});S.ball('head',.014,s*(x0+.026),1.208,.034,c,[1,1,1],{n:7,m:5,k:.3})}}
  const nz=o.ns===10?K.front(0,1.18)+.13:K.front(0,1.16)+[.045,.034,.06,.036,.04,.052,.05,.054,.036,.038][o.ns]*[.85,1,1.2][o.nz],ny=o.ns===10?1.178:1.18-[.024,.018,.034,.032,.032,.058,.012,.052,.018,.044][o.ns]*[.8,1,1.26][o.nz];
  if(b(3))S.put(new THREE.TorusGeometry(.0155,.005,5,12,PI*1.5),'head',S.dark?G:'#8b8fa0',{x:0,y:ny-.006,z:nz-.004,r:[0,0,PI*.75+H*0+PI*0],k:0});
  if(b(4))S.ball('head',.0085,.03*[.8,1,1.26][o.nz]+([3,4].includes(o.ns)?.016:0),ny+.012,nz-.018,G,[1,1,1],{n:7,m:5,k:.2});
  if(b(5)&&o.hs!==20){m.tag='lobes';for(const s of[1,-1])S.put(new THREE.TorusGeometry(.027,.0075,6,14),'head',G,{x:s*(.29*w+.012),y:1.118,z:.012,r:[0,H,0],k:.3});m.tag=''}
  if(b(6)){const z=K.front(.112,1.243);S.plate('head',[[-.062,.05],[.066,.056],[.07,.0],[.03,-.06],[-.02,-.062],[-.06,-.01]],1,.112,1.243,z+.012,'#2b2633',{ry:.1,d:.018,k:.5});m.tag=(x,y)=>y>1.345?'head':'';for(const q of[[[.09,1.29],[-.08,1.4]],[[.17,1.25],[.27,1.26]]]){const P=[...Array(5)].map((_,i)=>{const x=lerp(q[0][0],q[1][0],i/4),y=lerp(q[0][1],q[1][1],i/4);return[x,y,K.front(Math.min(x,.262),y)+.008]});if(q[1][0]<0)P.push([-.2,1.445,.1],[-.27*w,1.4,-.03]);else P.push([.29*w,1.262,.05],[.3*w,1.265,-.06]);S.strand('head',P,[.011,.011,.011],'#2b2633',{flat:.5,seg:9,k:.2})}m.tag=''}
  if(b(7)){m.tag='mouth';S.put(new THREE.TorusGeometry(.0125,.0045,5,10),'mouth',steel,{x:.03,y:1.083,z:K.front(0,1.09)+(o.ns===10?.09:o.fh>=4&&o.fh<=6?.04:.012),r:[0,.5,0],k:0});m.tag=''}
  if(b(8)){const y=o.ns===10?1.29:1.197,z=o.ns===10?K.front(0,1.29)+.004:nz-.006;if(o.ns===10||1){S.put(box(.085,.03,.012),'head','#e8b98a',{x:0,y,z,r:[-.2,0,.12],k:.2});S.put(box(.03,.026,.014),'head','#f6dcc0',{x:0,y,z:z+.001,r:[-.2,0,.12],k:0})}}}

// ---------- build ----------
// how wide the body is at the hips, waist, chest and shoulders, how deep, and how thick arms and legs are
const BUILD=[[.9,.86,.9,.92,.92,.86,.88],[1,1,1,1,1,1,1],[1,1.03,1.12,1.17,1.04,1.1,1.02],[1.14,1.2,1.16,1.1,1.16,1.16,1.13],[1.16,1.25,1.09,1,1.2,1.08,1.11],[1.17,.9,1.03,.95,1.03,.97,1.11],[.98,.96,1.15,1.2,1.1,1.3,1.1],
 [.92,.92,1.24,1.42,1.12,1.34,1.0],[1.2,.78,1.08,1.02,1.04,.94,1.12],[1.22,1.02,.9,.88,1.02,.9,1.2],[1.1,1.28,1.26,1.14,1.26,1.12,1.02],[.8,.78,.84,.88,.82,.74,.76],[.94,.84,1.26,1.3,1.14,1.22,1.08],[1.16,1.16,1.18,1.24,1.2,1.32,1.3],[1.28,1.38,1.2,1.06,1.3,1.18,1.2],[.98,.74,1.0,1.08,.98,.98,1]];
const warpOf=bd=>{const[h,w,c,s,d,a,l]=BUILD[bd].map(k=>1+(k-1)*1.35);if(bd===1)return null;const Y=[[.52,h],[.67,w],[.8,c],[.91,s],[1,1]],f=y=>{if(y<=Y[0][0])return h;for(let i=1;i<5;i++)if(y<Y[i][0])return lerp(Y[i-1][1],Y[i][1],(y-Y[i-1][0])/(Y[i][0]-Y[i-1][0]));return 1};
  return(b,x,y,z)=>{if(b==='hips'||b==='chest'){const k=f(y),q=y>.93?lerp(1,d,Math.max(0,(1-y)/.07)):y>.5?lerp(1,d,1):1+(d-1)*.6;return[x*k,y,z*(k>1?lerp(1,k,.4):lerp(1,k,.7))*lerp(1,q,.8)]}
    const s=x<0?-1:1;if(/^(arm|fore)/.test(b)){const e=ss(.6,.66,y),X=b[0]==='a'?lerp(.27,.2,(y-.74)/.19):.278,k=lerp(1,a,e),sh=(f(.88)-1)*.2*e+(a-1)*.03*e;return[s*(X+(Math.abs(x)-X)*k+sh),y,.01+(z-.01)*k]}
    if(/^(thigh|shin)/.test(b)){const k=b[0]==='t'?l:lerp(1,l,ss(.1,.3,y)*.85),X=.105;return[s*(X+(Math.abs(x)-X)*k+(h-1)*.05*ss(.1,.5,y)),y,z*k]}return[x,y,z]}};

// ---------- everyday clothes ----------
function clothes(S,m){const{o,skin}=S,{square}=m,T=colorof('tc',o.tc),Pc=colorof('pc',o.pc),Sh=colorof('sc',o.sc),dk=c=>mix(c,INK,.28),lt=c=>mix(c,WHITE,.3),li=c=>mix(c,WHITE,.1),cyl=(on,r,l,x,y,z,c,q={})=>S.put(square(new THREE.CylinderGeometry(q.r1||r,r,l,16,1),'side',7),on,c,{x,y,z,...q}),ring=(on,R,t,x,y,z,c,q={})=>S.put(square(new THREE.TorusGeometry(R,t,6,22),'ring',5),on,c,{x,y,z,r:[H,0,0],...q}),lathe=(on,pts,y,c,q={})=>S.put(square(new THREE.LatheGeometry(pts.map(p=>new THREE.Vector2(...p)),q.n||26),'side',5),on,c,{y,s:[1.06,1,.84],...q}),each=f=>{f('L',1);f('R',-1)};
  const NT=MORE.TOP?.[o.ts],NP=MORE.LEG?.[o.ps],vit=o.mk>>2&1,pale=mix(skin,'#ffe9dc',S.dark?.72:.62),hand=vit?(x,y,z)=>y<.572+.012*Math.sin(x*90)?pale:skin:skin,top=NT?NT.base:o.ts,bot=NP?NP.base:o.ps;
  // legs
  const sock=lt(Sh);each((s,x)=>{const bare=bot===1||bot===2||bot===3,X=x*.105;m.tag='legs';
    cyl('thigh'+s,.086,.29,X,.4325,0,bare?skin:Pc);cyl('shin'+s,.08,.22,X,.205,0,bare?skin:Pc);
    if(bot===1){cyl('thigh'+s,.1,.24,X,.425,0,Pc,{r1:.096});ring('thigh'+s,.086,.014,X,.315,0,dk(Pc),{k:.5})}
    if(bot===0){ring('shin'+s,.072,.018,X,.13,0,lt(Pc),{k:.7});m.tag='legs';S.put(box(.012,.4,.012),'thigh'+s,dk(Pc),{x:x*.194,y:.44,z:0,s:[1,.5,1],k:0})}
    if(bot===4){ring('shin'+s,.066,.024,X,.135,0,dk(Pc));S.put(box(.012,.2,.034),'thigh'+s,lt(Pc),{x:x*.193,y:.42,z:0,k:0});S.put(box(.012,.16,.034),'shin'+s,lt(Pc),{x:x*.187,y:.23,z:0,k:0})}
    if(bot===3){m.tag='skirt';cyl('thigh'+s,.142,.27,x*.115,.42,0,Pc,{r1:.115});cyl('shin'+s,.165,.2,x*.12,.225,0,Pc,{r1:.14});ring('shin'+s,.142,.014,x*.12,.13,0,lt(Pc),{k:.5})}
    m.tag='feet';if(bare&&!o.sh)ring('shin'+s,.066,.018,X,.135,0,sock,{k:.6});if(o.sh)return MORE.feet(S,m,s,x,Sh);S.put(sq(new THREE.SphereGeometry(.09,16,10),5),'foot'+s,(X0,y,z)=>y<.034?(lum(Sh)>.6?'#c9c2d2':'#f4f0e8'):z>.115?li(Sh):Sh,{x:x*.108,y:.068,z:.04,s:[.94,.76,1.5]});S.put(box(.07,.016,.05),'foot'+s,lum(Sh)>.6?'#9a97a6':'#f4f0e8',{x:x*.108,y:.128,z:.075,r:[.3,0,0],k:.2})});
  m.tag='';S.put(sq(new THREE.SphereGeometry(.17,18,12),5),'hips',bot===2||bot===3?dk(Pc):Pc,{y:.575,s:[1.12,.72,.92]});
  if(bot===2||bot===3){m.tag='skirt';S.put(square(new THREE.LatheGeometry((bot===2?[[.27,-.21],[.285,-.2],[.24,-.07],[.2,.03],[.186,.06]]:[[.235,-.26],[.245,-.24],[.226,-.08],[.2,.03],[.186,.06]]).map(p=>new THREE.Vector2(...p)),28),'side',3.4),'hips',(x,y,z)=>Math.round(Math.atan2(x,z)*14/PI)%2?Pc:mix(Pc,INK,.1),{y:.6,s:[1.06,1,.93]});if(bot===2)ring('hips',.272,.012,0,.4,0,lt(Pc),{s:[1.12,.98,1],k:.4});m.tag=''}
  // top
  m.tag='body';const long=top===1||top===2||top===3||top===5||top===6,st=top===6?(x,y)=>Math.floor((y+.004)/.04)%2?T:lt(T)===T?'#c9c2d2':lum(T)>.55?mix(T,INK,.55):'#f4f0e8':T,fat=top===2||top===5?.01:0,P=[[0,-.2],[.19+fat,-.2],[.21+fat,-.165],[.205+fat,-.03],[.19+fat,.08],[.16,.17],[.105,.225],[.07,.245]];
  if(top===6)lathe('chest',[...Array(24)].map((_,i)=>{const y=-.2+i*.0193,k=Math.max(0,(y-.02)/.225);return[(i?.21:.19)-.135*k**1.8,y]}),.75,st,{n:24});
  else if(top===4){lathe('chest',P.map(p=>[Math.max(0,p[0]-.006),p[1]]),.75,skin);lathe('chest',[[.19,-.2],[.212,-.165],[.208,-.03],[.198,.07],[.186,.1],[.17,.1]],.75,T);for(const s of[1,-1]){S.strand('chest',[[s*.1,.835,.168],[s*.11,.9,.142],[s*.12,.955,.03],[s*.115,.9,-.135],[s*.1,.835,-.168]],[.026,.026,.026,.026,.026],T,{flat:.35,seg:10,n:6,k:.6})}ring('chest',.176,.008,0,.848,0,dk(T),{s:[1.1,.88,1],k:.2})}else lathe('chest',P,.75,T);
  cyl('chest',.082,.09,0,.985,0,skin,{k:.5});
  each((s,x)=>{const X=x*.236,F=x*.279,r=top===5||top===2?.071:.066,arm=top===4?skin:T;cyl('arm'+s,r,.235,X,.835,0,top===6?T:arm,{r:[0,0,x*.35]});if(top===0){cyl('arm'+s,.076,.13,x*.222,.873,0,T,{r:[0,0,x*.35]});cyl('arm'+s,.06,.2,x*.24,.825,0,skin,{r:[0,0,x*.35]});ring('arm'+s,.068,.011,x*.2435,.812,0,dk(T),{r:[H,0,x*.35],k:.5})}
    cyl('fore'+s,long?r*.94:.055,.17,F,.688,.01,long?T:skin);if(long)ring('fore'+s,.05,top===3?.014:.019,F,.62,.012,top===2||top===5?dk(T):top===1?dk(T):lt(T),{k:.7});
    m.tag='';S.put(sq(new THREE.SphereGeometry(.056,12,8),5),'fore'+s,hand,{x:x*.283,y:.575,z:.015,s:[1,1.05,1]});S.put(box(.026,.05,.03),'fore'+s,hand,{x:x*.245,y:.585,z:.045,r:[.3,0,x*.4],k:.6});m.tag='body'});
  if(top===0||top===1||top===6)ring('chest',.1,.022,0,.973,0,dk(T),{s:[1.05,.95,1],k:.7});
  if(top===1)S.put(box(.1,.012,.012),'chest',lt(T),{x:0,y:.83,z:.178,k:0});if(top===0&&!NT)S.put(flat(X.star(.045)),'chest',lum(T)>.4?dk(T):lt(T),{x:.0,y:.79,z:.179,r:[-.05,0,0],k:0});
  if(top===2){lathe('chest',[[.1,-.03],[.15,-.03],[.17,.02],[.15,.052],[.112,.05]],.955,dk(T),{s:[1.15,1,1.05],z:-.03});S.ball('chest',.125,0,.93,-.165,T,[1.15,.95,.6],{n:14,m:9,p:5});S.put(flat([[-.095,-.05],[.095,-.05],[.072,.045],[-.072,.045]],.024),'chest',dk(T),{x:0,y:.66,z:.182,k:.4});for(const s of[1,-1])S.put(box(.012,.1,.012),'chest',WHITE,{x:s*.045,y:.875,z:.182,r:[-.14,0,0],k:0});ring('chest',.19,.022,0,.57,0,dk(T),{s:[1.08,.86,1]})}
  if(top===3){for(const s of[1,-1])S.put(flat([[0,0],[.085*s,.02],[.075*s,-.06],[.02*s,-.075]],.022),'chest',lt(T),{x:s*.008,y:.958,z:.15,r:[-.45,0,0],k:.5});S.put(box(.026,.33,.012),'chest',mix(T,WHITE,.16),{x:0,y:.745,z:.177,r:[-.03,0,0],k:0});for(const y of[.64,.72,.8,.87])S.ball('chest',.0095,0,y,.187-(y>.85?.012:0),lum(T)>.4?dk(T):WHITE,[1,1,.6],{n:6,m:4,k:0});S.put(box(.062,.062,.012),'chest',mix(T,INK,.12),{x:.1,y:.82,z:.176,r:[-.08,0,0],k:.2});ring('chest',.1,.026,0,.968,-.01,lt(T),{k:.7})}
  if(top===5){ring('chest',.108,.036,0,.972,0,dk(T),{});ring('chest',.192,.024,0,.572,0,dk(T),{s:[1.09,.87,1.2]});for(let i=-3;i<=3;i++)S.put(flat([[-.02,0],[0,.026],[.02,0],[0,-.026]]),'chest',i%2?lt(T):dk(T),{x:i*.045,y:.8,z:.186-Math.abs(i)*.0015,k:0})}
  m.tag=''}
function tail(S,m){MORE.tail?.(S,m);const n=S.o.ta,c=S.o.sk>=20?S.skin:S.hair,t=S.o.h2?S.tip:'#f7f2e8';if(n===1){S.ball('t1',.072,0,.58,-.2,c,[1,1,1.7],{n:12,m:8});S.ball('t2',.108,0,.67,-.41,c,[1,1.25,1.15],{n:14,m:12,r:[-.5,0,0]});S.ball('t3',.118,0,.86,-.51,(x,y)=>y>.92?t:c,[1,1.5,1],{n:14,m:16});S.put(new THREE.ConeGeometry(.07,.16,12),'t3',t,{y:1.06,z:-.5,r:[.15,0,0]})}
  if(n===2){const q=(on,p,r)=>S.strand(on,p,r,(f)=>c,{flat:1,n:8,seg:6,out:[1,0,0]});q('t1',[[0,.55,-.12],[0,.565,-.24],[0,.61,-.35]],[.034,.034,.034]);q('t2',[[0,.6,-.335],[0,.67,-.44],[0,.76,-.505]],[.034,.034,.034]);S.strand('t3',[[0,.745,-.5],[0,.88,-.53],[0,1.0,-.47],[0,1.04,-.39]],[.034,.034,.034,.02],f=>f>.7?t:c,{flat:1,n:8,seg:8,out:[1,0,0]})}
  if(n===3){const g=S.o.sk>=20?S.skin:mix(S.skin,'#5fae5a',.62),d=mix(g,INK,.3);for(const[on,p,r]of[['t1',[[0,.56,-.1],[0,.53,-.22],[0,.55,-.35]],[.085,.072,.058]],['t2',[[0,.545,-.33],[0,.6,-.43],[0,.71,-.5]],[.06,.05,.04]],['t3',[[0,.7,-.495],[0,.8,-.52],[0,.92,-.49],[0,.98,-.4]],[.041,.032,.022,.006]]]){S.strand(on,p,r,g,{flat:.9,n:8,seg:6,out:[1,0,0]});for(const q of p.slice(0,2))S.put(new THREE.ConeGeometry(.024,.05,4),on,d,{x:0,y:q[1]+(on==='t1'?.07:.035),z:q[2]-(on==='t1'?0:.035),r:[on==='t1'?-.2:-.9,0,0],k:.3})}}
  if(n===4){S.ball('t1',.075,0,.6,-.2,S.o.h2?S.tip:mix(c,WHITE,.4),[1,1,.95],{n:12,m:9,p:2.4});for(let i=0;i<9;i++){const a=i*2.4,v=1-2*(i+.5)/9,q=Math.sqrt(1-v*v);S.ball('t1',.028,Math.cos(a)*q*.066,.6+v*.066,-.205+Math.sin(a)*q*.066,S.o.h2?S.tip:mix(c,WHITE,.5),[1,1,1],{n:7,m:5,p:2.4,k:.4})}}}

PEOPLE.me=m=>{const o=readlook(m.who)||readlook('me:sk6');if(o.lg&&MORE.legend)return MORE.legend(m,o);const S=painter(m.add,m.SH,o),{K}=S,no=MORE.without?.(o)||'',has=w=>!no.includes(w);S.lift=LIFT[o.hs]||0;
  if(!o.kd||has('clothes')){clothes(S,m);MORE.clothes?.(S,m)}
  const f=skinAt(S),g=surf((u,v)=>K.at((u-.5)*2*PI,(v-.5)*PI),44,36);S.put(g,'head',f);
  m.bone('mouth','head',0,1.115,.25);const e=has('eyes')?eyes(S):eyePlan(o);if(has('brows')){m.tag='brows';brows(S,e)}m.tag='';if(has('nose'))nose(S);if(has('mouth')){m.tag='mouth';mouth(S)}m.tag='';if(has('beard'))beard(S);if(has('ears'))ears(S);marks(S,e);extras(S,m,e);if(has('hair'))hair(S,m);tail(S,m);const more=MORE.body?.(S,m,e)||{};
  return{warp:warpOf(o.bd),over:OVER[o.hs]||1,own:o.er>4,...more}};

// ---------- the salon and the shops, on these faces ----------
PAINT.skin=who=>{const o=readlook(who);if(o?.lg&&MORE.SKIN?.[o.lg])return MORE.SKIN[o.lg];return o?colorof('sk',o.sk):null};
// makeup keeps their own eyes and mouth and goes on around them
PAINT.face=(k,who,q)=>{const o=readlook(who);if(!o)return false;if(o.lg)return true;const S=painter((...a)=>k.add(...a),null,o),e=eyePlan(o),z=S.K.front(e.cx,e.cy)+.004,u=e.s/.05,M=(p,s)=>p.map(v=>[v[0]*s,v[1]]);
  for(const s of[1,-1]){if(s>0&&o.ex>>6&1)continue;const F=(p,c,d,X0=0,Y=0,w=.3)=>k.add(flat(M(p,s)),'head',s*(e.cx+X0),e.cy+Y,z+d-.002,c,{k:w,r:[0,s*.1,0]}),sc=p=>p.map(v=>[v[0]*u,v[1]*Math.max(.8,u*.95)]);
    if(q.shadow)F(sc([[-.066,.0],[-.05,.06],[.015,.08],[.08,.072],[.108,.045],[.074,-.012]]),q.shadow,0,0,0,.2);if(q.shine)F(sc([[-.04,.045],[-.018,.066],[.04,.07],[.056,.05],[.0,.05]]),q.shine,.004,0,.002,0);if(q.smoke)F(sc([[-.07,-.045],[-.066,.05],[.02,.072],[.088,.056],[.098,-.01],[.064,-.066],[-.04,-.066]]),q.smoke,-.001);
    if(e.top){const a=e.top.at(-1);k.add(flat(M([[a[0]-.03*u,a[1]+.012*u],[a[0]+.04*u,a[1]+.034*u],[a[0],a[1]-.008]],s)),'eyes',s*e.cx,e.cy,z+.013,'#1d1a26',{k:0,r:[0,s*.1,0]})}q.extra?.(F,k,s,z)}
  if(q.lips)mouth(S,q.lips);if(q.blush)for(const s of[1,-1])k.add(flat(disc(.04,.018)),'head',s*.18,1.166,S.K.front(.18,1.166)+.003,q.blush,{k:0,r:[0,s*.3,s*.25]});return true};
export const lookKey=s=>typeof s==='string'&&/^(?:me|mayor):/.test(s)&&!!readlook(s);
// for bodies in other files
export{surf,tube,flat,line,arc,disc,clip,mix,ss,lerp};
export{hairline,headOf,painter,eyePlan,LIFT,OVER,sq,lum,lite,rnd};
