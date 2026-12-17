// Record the real dashboard: CDP screencast frames with timestamps -> rec/<name>/NNNNN.jpg at 30 fps.
const { chromium } = require('playwright');
const fs = require('node:fs'); const path = require('node:path'); const { execFileSync } = require('node:child_process');
const BASE = process.env.CAELZA_URL || 'http://127.0.0.1:42700'; const DPR = 2; const FPS = 30;
const INIT = `(() => {
  const mk = (x, y) => { const d = document.createElement('div');
    d.style.cssText = 'position:fixed;left:'+(x-22)+'px;top:'+(y-22)+'px;width:44px;height:44px;border-radius:50%;z-index:2147483647;pointer-events:none;background:rgba(255,255,255,.28);box-shadow:0 0 0 2px rgba(255,255,255,.55),0 0 22px rgba(34,230,255,.6);transform:scale(.4);opacity:1;transition:transform .45s cubic-bezier(.2,.7,.2,1),opacity .5s ease-out';
    document.documentElement.appendChild(d); requestAnimationFrame(() => requestAnimationFrame(() => { d.style.transform='scale(1.25)'; d.style.opacity='0'; })); setTimeout(() => d.remove(), 650); };
  window.__tap = mk;
})();`;
async function record(name, fn, opts = {}) {
  const out = path.join(__dirname, '..', 'rec', name); fs.rmSync(out, { recursive: true, force: true }); fs.mkdirSync(out + '/raw', { recursive: true });
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: opts.height || 844 }, deviceScaleFactor: DPR, isMobile: true, hasTouch: true, colorScheme: 'dark', locale: 'en-US', timezoneId: 'America/New_York' });
  await ctx.addInitScript(INIT);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('pageerror', String(e).slice(0, 160)));
  const cdp = await ctx.newCDPSession(page);
  const frames = []; let n = 0, on = false;
  cdp.on('Page.screencastFrame', (f) => { cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {}); if (!on) return; const file = `${out}/raw/${String(n++).padStart(5, '0')}.jpg`; fs.writeFileSync(file, Buffer.from(f.data, 'base64')); frames.push({ file, t: f.metadata.timestamp }); });
  const h = {
    start: async () => { on = true; await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 92, everyNthFrame: 1, maxWidth: 780, maxHeight: 2 * (opts.height || 844) }); h.t0 = Date.now(); },
    wait: (ms) => page.waitForTimeout(ms),
    tap: async (loc, o = {}) => { const l = typeof loc === 'string' ? page.locator(loc).first() : loc; if (!opts.noScroll) await l.scrollIntoViewIfNeeded().catch(() => {}); const b = await l.boundingBox(); const x = b.x + b.width * (o.fx ?? 0.5), y = b.y + b.height * (o.fy ?? 0.5); await page.evaluate(([x, y]) => window.__tap(x, y), [x, y]); await page.waitForTimeout(130); await page.touchscreen.tap(x, y); },
    type: async (text, delay = 70) => { for (const ch of text) { await page.keyboard.type(ch); await page.waitForTimeout(delay * (0.6 + Math.random() * 0.9)); } },
    scroll: async (to, ms = 1500) => page.evaluate(async ([to, ms]) => {
      const els = [document.scrollingElement, ...document.querySelectorAll('*')].filter((e) => e && e.scrollHeight > e.clientHeight + 40 && (e === document.scrollingElement || /auto|scroll/.test(getComputedStyle(e).overflowY)) && e.clientHeight > 300);
      const el = els.sort((a, b) => b.clientHeight * b.clientWidth - a.clientHeight * a.clientWidth)[0]; if (!el) return 'none';
      const from = el.scrollTop; const target = to === 'end' ? el.scrollHeight - el.clientHeight : Math.min(to, el.scrollHeight - el.clientHeight);
      await new Promise((res) => { const s = performance.now(); const step = (now) => { const k = Math.min(1, (now - s) / ms); const e = k < .5 ? 4*k*k*k : 1 - Math.pow(-2*k+2, 3)/2; el.scrollTop = from + (target - from) * e; k < 1 ? requestAnimationFrame(step) : res(); }; requestAnimationFrame(step); });
      return el.tagName + ' ' + target;
    }, [to, ms]),
  };
  await fn(page, h);
  await page.waitForTimeout(300); on = false; await cdp.send('Page.stopScreencast').catch(() => {});
  await browser.close();
  // constant frame rate: concat with per-frame durations
  let list = ''; for (let i = 0; i < frames.length; i++) { const d = i + 1 < frames.length ? frames[i + 1].t - frames[i].t : 0.2; list += `file '${frames[i].file}'\nduration ${Math.max(d, 0.001).toFixed(4)}\n`; }
  list += `file '${frames[frames.length - 1].file}'\n`;
  fs.writeFileSync(out + '/list.txt', list);
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', out + '/list.txt', '-vf', `fps=${FPS}`, '-q:v', '2', out + '/%05d.jpg']);
  fs.rmSync(out + '/raw', { recursive: true }); fs.rmSync(out + '/list.txt');
  const count = fs.readdirSync(out).length; const dur = frames[frames.length - 1].t - frames[0].t;
  console.log(`${name}: ${frames.length} raw frames, ${dur.toFixed(1)}s -> ${count} frames @${FPS}`);
  fs.writeFileSync(out + '.json', JSON.stringify({ name, count, fps: FPS }));
}
module.exports = { record, BASE };
