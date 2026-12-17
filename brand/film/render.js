// node render.js <outDir> <fromFrame> <toFrame> [step]   (or: node render.js stills t1,t2,...)
const { chromium } = require('playwright'); const fs = require('node:fs'); const path = require('node:path');
(async () => {
  const b = await chromium.launch();
  const p = await (await b.newContext({ viewport: process.env.VERT ? { width: 1080, height: 1920 } : { width: 1920, height: 1080 }, deviceScaleFactor: 1 })).newPage();
  p.on('pageerror', (e) => console.log('pageerror', String(e))); p.on('console', (m) => { if (m.type() === 'error') console.log('console', m.text()); });
  await p.goto('file://' + path.join(__dirname, 'film.html') + (process.env.VERT ? '?v' : '')); await p.evaluate((counts) => { for (const [k, n] of Object.entries(counts)) if (window.RECS[k]) window.RECS[k].n = n; return window.ready; }, Object.fromEntries(fs.readdirSync(path.join(__dirname, 'rec')).filter((f) => f.endsWith('.json')).map((f) => { const j = JSON.parse(fs.readFileSync(path.join(__dirname, 'rec', f))); return [j.name, j.count]; })));
  if (process.argv[2] === 'stills') {
    process.chdir(__dirname); fs.mkdirSync('stills', { recursive: true });
    for (const t of process.argv[3].split(',').map(Number)) { await p.evaluate((t) => window.seek(t), t); await p.screenshot({ path: `stills/${process.env.VERT ? 'v' : 't'}${t.toFixed(2).padStart(5, '0')}.jpg`, type: 'jpeg', quality: 80 }); }
  } else {
    const [out, from, to] = [process.argv[2], +process.argv[3], +process.argv[4]]; fs.mkdirSync(out, { recursive: true });
    for (let f = from; f < to; f++) { await p.evaluate((t) => window.seek(t), f / 30); await p.screenshot({ path: `${out}/${String(f).padStart(5, '0')}.jpg`, type: 'jpeg', quality: 96 }); }
  }
  await b.close();
})().catch((e) => { console.error(e); process.exit(1); });
