// Caelza film: a deterministic timeline. window.seek(t) puts every pixel at time t.
const D = 62.4, FPS = 30;
const V = document.documentElement.classList.contains('vert'), W = V ? 1080 : 1920, H = V ? 1920 : 1080;
const PS = V ? 1.3 : 0.95, RV = V ? 0.5 : 1;   // phone scale and how far phones turn, per format
const $ = (s) => document.querySelector(s), $$ = (s) => [...document.querySelectorAll(s)];
const tl = gsap.timeline({ paused: true });
const cam = { stars: 1, warp: 0 };

// ---------- helpers
const scene = (id, a, b, fi = 0.3, fo = 0.25) => { tl.fromTo(id, { autoAlpha: 0 }, { autoAlpha: 1, duration: fi, ease: 'power1.out' }, a); if (b < D) tl.to(id, { autoAlpha: 0, duration: fo, ease: 'power1.in' }, b - fo); };
const linesIn = (sel, t, o = {}) => tl.fromTo(sel, { yPercent: 55, opacity: 0, filter: 'blur(16px)' }, { yPercent: 0, opacity: 1, filter: 'blur(0px)', duration: o.d || 0.9, ease: 'power3.out', stagger: o.s ?? 0.13 }, t);
const fadeOut = (sel, t, d = 0.5) => tl.to(sel, { opacity: 0, filter: 'blur(10px)', duration: d, ease: 'power2.in' }, t);
const textIn = (sc, t) => { linesIn(`${sc} .eyebrow`, t, { d: 0.6 }); linesIn(`${sc} .title .line`, t + 0.1); linesIn(`${sc} .sub`, t + 0.45, { d: 0.8 }); };
const phoneIn = (id, t, from, to, hold, drift) => {
  const turn = (o) => (o.rotationY === undefined ? o : { ...o, rotationY: o.rotationY * RV });
  tl.fromTo(id, { y: 300, opacity: 0, scale: PS * 0.88, rotationX: 12, ...turn(from) }, { y: 0, opacity: 1, scale: PS, rotationX: 4, ...turn(to), duration: 1.2, ease: 'power3.out' }, t);
  tl.to(id, { ...turn(drift), duration: hold - 1.2, ease: 'sine.inOut' }, t + 1.2);
};
const flash = (t, a = 0.16, d = 0.5) => tl.fromTo('#flash', { opacity: a }, { opacity: 0, duration: d, ease: 'power2.out', immediateRender: false }, t);

// ---------- global
tl.fromTo('#fade', { opacity: 1 }, { opacity: 0, duration: 1.6, ease: 'power1.inOut' }, 0);
tl.to('#fade', { opacity: 1, duration: 1.0, ease: 'power1.in' }, D - 1.1);
tl.fromTo('#neb .a', { x: -120, y: -60 }, { x: 160, y: 60, duration: D, ease: 'none' }, 0);
tl.fromTo('#neb .b', { x: 100, y: 60 }, { x: -180, y: -40, duration: D, ease: 'none' }, 0);
tl.fromTo('#neb .c', { x: 0, scale: 1 }, { x: -260, scale: 1.4, duration: D, ease: 'none' }, 0);
tl.fromTo('#neb .d', { x: -100 }, { x: 240, duration: D, ease: 'none' }, 0);
tl.fromTo('#neb', { opacity: 0.25 }, { opacity: 1, duration: 2.4, ease: 'power2.out' }, 7.2);
tl.fromTo('#dots', { opacity: 0 }, { opacity: 1, duration: 1.2 }, 7.2);
tl.to('#dots', { opacity: 0.3, duration: 0.5 }, 11.8);
tl.to('#dots', { opacity: 1, duration: 1 }, 52.8);
tl.fromTo(cam, { stars: 1 }, { stars: 0.55, duration: 0.6 }, 11.8);
tl.to(cam, { stars: 1, duration: 0.6 }, 52.6);

// ---------- 1 · cold open (0 – 7.2)
scene('#s1', 0, 7.2, 0.01, 0.3);
tl.set('#c2, #c3', { opacity: 0 }, 0);
linesIn('#c1 .line', 0.7, { d: 1.0, s: 0.35 }); fadeOut('#c1', 2.3, 0.45);
linesIn('#c2 .line', 2.75, { d: 1.0, s: 0.35 }); tl.set('#c2', { opacity: 1 }, 2.7); fadeOut('#c2', 4.35, 0.45);
tl.set('#c3', { opacity: 1, top: V ? 1480 : 850 }, 4.7); linesIn('#c3 .line', 5.0, { d: 0.9 }); fadeOut('#c3', 6.7, 0.4);

// ---------- 2 · the mark (4.8 – 12.0)
scene('#s2', 4.7, 12.0, 0.1, 0.3);
tl.set('#mark .bolt', { strokeDasharray: 1, strokeDashoffset: 1 }, 0);
tl.set('#mark .spine', { strokeDasharray: 1, strokeDashoffset: 1 }, 0);
tl.set('#mark .body, #mark .minor', { opacity: 0 }, 0);
['.st1', '.st2', '.st3', '.st4'].forEach((s, i) => {
  tl.fromTo(`#mark ${s}`, { scale: 0, opacity: 0, rotation: -90, transformOrigin: '50% 50%' }, { scale: 1.9, opacity: 1, rotation: 0, duration: 0.5, ease: 'back.out(3)' }, 4.8 + i * 0.6);
  tl.to(`#mark ${s}`, { scale: 1, duration: 0.6, ease: 'power2.out' }, 7.2);
});
// the spine reaches each star on its beat (segment lengths ≈ .23 / .38 / .23 of the path)
tl.to('#mark .spine', { strokeDashoffset: 0.70, duration: 0.5, ease: 'power1.inOut' }, 4.95);
tl.to('#mark .spine', { strokeDashoffset: 0.29, duration: 0.5, ease: 'power1.inOut' }, 5.55);
tl.to('#mark .spine', { strokeDashoffset: 0, duration: 0.5, ease: 'power1.inOut' }, 6.15);
tl.fromTo('#mark', { scale: 0.86 }, { scale: 1, duration: 2.4, ease: 'none' }, 4.8);
flash(7.2, 0.9, 1.1);
tl.to('#mark .bolt', { strokeDashoffset: 0, duration: 0.7, ease: 'power2.out' }, 7.2);
tl.to('#mark .body', { opacity: 1, duration: 0.5 }, 7.3);
tl.to('#mark .minor', { opacity: 1, duration: 0.8 }, 7.6);
tl.fromTo('#mark', { scale: 1.12 }, { scale: 1, duration: 0.9, ease: 'power3.out' }, 7.2);
tl.to('#mark', V ? { y: -130, scale: 0.86, duration: 0.9, ease: 'power3.inOut' } : { x: -540, scale: 0.72, duration: 0.9, ease: 'power3.inOut' }, 8.0);
if (V) gsap.set('#wm, #fwm', { xPercent: -50 });
tl.fromTo('#wm', { clipPath: 'inset(-20% 100% -20% 0%)', x: -60 }, { clipPath: 'inset(-20% -5% -20% 0%)', x: 0, duration: 1.0, ease: 'power3.out' }, 8.45);
tl.fromTo('#pres', { opacity: 0, x: -20 }, { opacity: 1, x: 0, duration: 0.7, ease: 'power2.out' }, 8.9);
tl.fromTo('#tag', { opacity: 0, y: 24, filter: 'blur(10px)' }, { opacity: 1, y: 0, filter: 'blur(0px)', duration: 0.8, ease: 'power3.out' }, 9.2);
tl.to('#s2', { scale: 1.045, duration: 3.6, ease: 'none', transformOrigin: '50% 50%' }, 8.4);

// ---------- 3 · meet (12.0 – 19.2)
scene('#s3', 12.0, 19.2); flash(12.0);
textIn('#s3', 12.25);
phoneIn('#p3', 12.05, { rotationY: -42 }, { rotationY: -15 }, 7.1, { rotationY: -7, rotationX: 2, y: -10 });

// ---------- 4 · chat (19.2 – 28.8)
scene('#s4', 19.2, 28.8); flash(19.2);
tl.fromTo('#p4', { y: 380, opacity: 0, scale: V ? 1.2 : 1.0, rotationY: 40 * RV, rotationX: 10 }, { y: V ? -40 : -96, opacity: 1, scale: V ? 1.5 : 1.3, rotationY: 13 * RV, rotationX: 3, duration: 1.3, ease: 'power3.out' }, 19.2);
tl.to('#p4', { rotationY: 6 * RV, y: V ? -80 : -128, scale: V ? 1.58 : 1.36, duration: 8.2, ease: 'sine.inOut' }, 20.5);
tl.set('#t4b', { autoAlpha: 0 }, 0);
linesIn('#t4a .eyebrow', 19.5, { d: 0.6 }); linesIn('#t4a .title .line', 19.6); linesIn('#t4a .sub', 19.95, { d: 0.8 });
tl.to('#t4a', { autoAlpha: 0, x: -30, filter: 'blur(10px)', duration: 0.4, ease: 'power2.in' }, 23.55);
tl.set('#t4b', { autoAlpha: 1 }, 24.0);
linesIn('#t4b .eyebrow', 24.0, { d: 0.6 }); linesIn('#t4b .title .line', 24.1); linesIn('#t4b .sub', 24.45, { d: 0.8 });
tl.fromTo('#nova4', { opacity: 0, scale: 0.4, y: 60, transformOrigin: '50% 100%' }, { opacity: 1, scale: 1, y: 0, duration: 0.7, ease: 'back.out(1.8)' }, 20.6);

// ---------- 5 · home (28.8 – 33.6)
scene('#s5', 28.8, 33.6); flash(28.8);
textIn('#s5', 29.0);
phoneIn('#p5', 28.85, { rotationY: -42 }, { rotationY: -15 }, 4.7, { rotationY: -9, y: -8 });

// ---------- 6 · body (33.6 – 40.8)
scene('#s6', 33.6, 40.8); flash(33.6);
textIn('#s6', 33.85);
tl.fromTo('#p6a', { y: 340, opacity: 0, scale: 0.7, rotationY: -40, rotationX: 10 }, { y: 0, opacity: 1, scale: V ? 1.08 : 0.84, rotationY: -20 * RV, rotationX: 4, duration: 1.2, ease: 'power3.out' }, 33.65);
tl.fromTo('#p6b', { y: 420, opacity: 0, scale: 0.8, rotationY: -40, rotationX: 10 }, { y: 0, opacity: 1, scale: V ? 1.16 : 0.98, rotationY: -14 * RV, rotationX: 4, duration: 1.3, ease: 'power3.out' }, 33.85);
tl.to('#p6a', { rotationY: -14 * RV, y: -14, duration: 5.8, ease: 'sine.inOut' }, 34.9);
tl.to('#p6b', { rotationY: -7 * RV, y: 12, scale: V ? 1.2 : 1.02, duration: 5.6, ease: 'sine.inOut' }, 35.2);

// ---------- 7 · looks (40.8 – 48.0)
scene('#s7', 40.8, 48.0); flash(40.8, 0.3);
tl.fromTo('#lookcard', { scale: 0.7, opacity: 0, rotation: -8 }, { scale: 1, opacity: 1, rotation: -3, duration: 0.8, ease: 'back.out(1.6)' }, 40.85);
tl.to('#lookcard', { rotation: 2, scale: 1.05, duration: 6.2, ease: 'sine.inOut' }, 41.65);
phoneIn('#p7', 40.9, { rotationY: 40 }, V ? { rotationY: 0, scale: 1.12 } : { rotationY: 12 }, 7.0, { rotationY: V ? 0 : 5 });
linesIn('#s7 .eyebrow', 41.1, { d: 0.6 }); linesIn('#s7 .title .line', 41.2);

// ---------- 8 · town (48.0 – 52.8)
scene('#s8', 48.0, 52.8, 0.3, 0.2); flash(48.0);
textIn('#s8', 48.2);
phoneIn('#p8', 48.05, { rotationY: -42 }, { rotationY: -15 }, 4.7, { rotationY: -9 });
tl.fromTo('#nova8', { opacity: 0, x: -80 }, { opacity: 1, x: 0, duration: 0.8, ease: 'power3.out' }, 49.0);
tl.fromTo('#cael8', { opacity: 0, x: 80 }, { opacity: 1, x: 0, duration: 0.8, ease: 'power3.out' }, 49.4);

// ---------- 9 · finale (52.8 – 62.4)
scene('#s9', 52.8, D, 0.05); flash(52.8, 1, 0.8);
tl.fromTo('#icon', { scale: 1.45, opacity: 0, rotation: -6, transformOrigin: '50% 50%' }, { scale: V ? 1.25 : 1.1, opacity: 1, rotation: 0, duration: 3.6, ease: 'power2.out' }, 52.8);
tl.to('#icon', { scale: 0.9, opacity: 0, filter: 'blur(14px)', duration: 0.6, ease: 'power2.in' }, 56.2);
tl.set('#lock', { autoAlpha: 0 }, 0); tl.set('#lock', { autoAlpha: 1 }, 56.6);
tl.fromTo('#fmark', { scale: 0.3, opacity: 0, rotation: -25 }, { scale: 1, opacity: 1, rotation: 0, duration: 0.9, ease: 'back.out(1.7)' }, 56.7);
tl.fromTo('#fwm', { clipPath: 'inset(-20% 100% -20% 0%)', x: -50 }, { clipPath: 'inset(-20% -5% -20% 0%)', x: 0, duration: 1.0, ease: 'power3.out' }, 56.95);
tl.fromTo('#fpres', { opacity: 0, y: -14 }, { opacity: 1, y: 0, duration: 0.7 }, 57.4);
tl.fromTo('#ftag', { opacity: 0, y: 22, filter: 'blur(10px)' }, { opacity: 1, y: 0, filter: 'blur(0px)', duration: 0.8, ease: 'power3.out' }, 57.7);
tl.fromTo('#frule', { scaleX: 0 }, { scaleX: 1, duration: 0.9, ease: 'power3.out' }, 58.1);
tl.fromTo('#fcta', { opacity: 0, y: 18 }, { opacity: 1, y: 0, duration: 0.7, ease: 'power3.out' }, 58.35);
tl.fromTo('#fplat', { opacity: 0, y: 18 }, { opacity: 1, y: 0, duration: 0.7, ease: 'power3.out' }, 58.7);
tl.fromTo('#ffine', { opacity: 0 }, { opacity: 1, duration: 0.8 }, 59.2);
tl.fromTo('#lock', { scale: V ? 1.14 : 1.2, transformOrigin: V ? '50% 54%' : '50% 54%' }, { scale: V ? 1.2 : 1.27, duration: 5.8, ease: 'none' }, 56.6);
$('#fmark').innerHTML = $('#mark').innerHTML; $('#imark').innerHTML = $('#mark').innerHTML;
for (const sel of ['#fmark', '#imark']) { gsap.set(`${sel} .bolt, ${sel} .spine`, { strokeDasharray: 'none', strokeDashoffset: 0 }); gsap.set(`${sel} .body, ${sel} .minor, ${sel} .star`, { opacity: 1, scale: 1, rotation: 0 }); }

// ---------- recordings: film time -> recording time (seconds), piecewise
const RECS = {
  setup: { n: 239, segs: [[12.5, 19.2, 0.0, 7.9]] },
  chat: { n: 529, segs: [[19.2, 23.75, 0.2, 7.3], [23.75, 28.8, 10.1, 16.4]] },
  home: { n: 210, segs: [[29.3, 33.6, 0.0, 6.9]] },
  where: { n: 222, segs: [[34.2, 40.8, 0.0, 7.3]] },
  phone: { n: 544, segs: [[33.6, 38.3, 1.6, 7.4], [38.3, 40.8, 12.4, 15.9]] },
  looks: { n: 482, segs: [[41.0, 48.0, 0.2, 15.9]] },
  town: { n: 109, segs: [[48.6, 52.8, 0.0, 3.6]] },
};
function recFrame(name, t) {
  const r = RECS[name]; let rt = null;
  for (const [a, b, ra, rb] of r.segs) { if (t < a && rt === null) rt = ra; if (t >= a) rt = t < b ? ra + (rb - ra) * (t - a) / (b - a) : rb; }
  return Math.max(1, Math.min(r.n, Math.round(rt * FPS) + 1));
}
window.RECS = RECS;
const WINDOWS = { setup: [11.9, 19.3], chat: [19.1, 28.9], home: [28.7, 33.7], where: [33.5, 40.9], phone: [33.5, 40.9], looks: [40.7, 48.1], town: [47.9, 52.9] };

// ---------- sprites: blink, talk, bob
const TALK = { nova4: [[21.3, 23.2], [26.0, 27.5]] };
function spriteFrame(el, t) {
  const who = el.dataset.sprite; const talk = (TALK[el.id] || []).some(([a, b]) => t >= a && t <= b);
  let f = 'closed';
  if (talk && Math.floor(t * 7.5) % 2 === 0) f = 'open';
  else if ((t + (who === 'cael' ? 1.3 : 0)) % 3.1 < 0.13) f = 'blink';
  return `assets/${who}-${f}.png`;
}

// ---------- stars + grain
function rng(seed) { let s = seed >>> 0; return () => { s = (s + 0x6D2B79F5) | 0; let x = Math.imul(s ^ (s >>> 15), 1 | s); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) / 4294967296; }; }
const R = rng(2026);
const STARS = Array.from({ length: 520 }, () => ({ x: R() * W, y: R() * H, z: 0.15 + R() * R() * 0.85, ph: R() * 6.28, sp: 0.6 + R() * 2.2, hue: R() }));
$('#stars').width = W; $('#stars').height = H; if (V) { $('#grain').width = 270; $('#grain').height = 480; }
const sctx = $('#stars').getContext('2d');
{ const c = $('#iconstars').getContext('2d'), r = rng(88); for (let i = 0; i < 150; i++) { const z = r() * r(), h = r(); c.fillStyle = h < 0.15 ? `rgba(34,230,255,${0.4 + z})` : h < 0.3 ? `rgba(180,79,255,${0.4 + z})` : `rgba(234,252,255,${0.35 + z})`; c.beginPath(); c.arc(r() * 572, r() * 572, 0.6 + z * 2.4, 0, 6.2832); c.fill(); } }
function drawStars(t) {
  sctx.clearRect(0, 0, W, H);
  for (const s of STARS) {
    // a slow push forward: stars drift out from the centre, nearer ones faster
    const k = 1 + (t * 0.012 + 0.0) * s.z * 3;
    let x = W / 2 + (s.x - W / 2) * k - t * 3 * s.z, y = H / 2 + (s.y - H / 2) * k;
    x = ((x % W) + W) % W; y = ((y % H) + H) % H;
    const tw = 0.55 + 0.45 * Math.sin(t * s.sp + s.ph);
    const a = Math.min(1, s.z * 1.5) * tw * cam.stars, r = 0.5 + s.z * 1.7;
    sctx.fillStyle = s.hue < 0.12 ? `rgba(34,230,255,${a})` : s.hue < 0.22 ? `rgba(180,79,255,${a})` : `rgba(234,252,255,${a})`;
    sctx.beginPath(); sctx.arc(x, y, r, 0, 6.2832); sctx.fill();
    if (s.z > 0.7) { sctx.fillStyle = `rgba(234,252,255,${a * 0.12})`; sctx.beginPath(); sctx.arc(x, y, r * 4, 0, 6.2832); sctx.fill(); }
  }
}
const gctx = $('#grain').getContext('2d'); const gimg = gctx.createImageData(V ? 270 : 480, V ? 480 : 270);
function drawGrain(frame) { const r = rng(frame * 7919 + 13); const d = gimg.data; for (let i = 0; i < d.length; i += 4) { const v = (r() * 255) | 0; d[i] = d[i + 1] = d[i + 2] = v; d[i + 3] = 255; } gctx.putImageData(gimg, 0, 0); }

// ---------- seek
const recImgs = $$('img[data-rec]'), sprites = $$('img[data-sprite]');
window.seek = async (t) => {
  tl.seek(t, false);
  drawStars(t); drawGrain(Math.round(t * FPS));
  const waits = [];
  const setSrc = (img, src) => { if (img.dataset.cur !== src) { img.dataset.cur = src; img.src = src; waits.push(img.decode().catch(() => {})); } };
  for (const img of recImgs) { const n = img.dataset.rec, [a, b] = WINDOWS[n]; if (t < a || t > b) continue; setSrc(img, `rec/${n}/${String(recFrame(n, t)).padStart(5, '0')}.jpg`); }
  for (const el of sprites) { setSrc(el, spriteFrame(el, t)); el.style.marginTop = (Math.sin(t * 2.1 + (el.id.length)) * 7).toFixed(2) + 'px'; }
  await Promise.all(waits);
};
window.DURATION = D; window.ready = document.fonts.ready.then(() => window.seek(0));
