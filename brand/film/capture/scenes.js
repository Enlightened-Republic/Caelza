// The scenes filmed from the running dashboard. node scenes.js [setup,chat,...]
// 'setup' needs a fresh install; restart the daemon after it (start.sh) so the reload banner is gone.
const { record, BASE } = require('./rec');
const which = new Set((process.argv[2] || '').split(',').filter(Boolean));
const want = (n) => !which.size || which.has(n);
const send = async (page, h, text) => { const ta = page.locator('textarea').last(); await h.tap(ta); await h.wait(250); await h.type(text, 55); await h.wait(350); await page.keyboard.press('Enter'); };
(async () => {
  if (want('setup')) await record('setup', async (page, h) => {
    await page.goto(BASE + '/', { waitUntil: 'load' }); await h.wait(2500);
    await h.start(); await h.wait(900);
    const inp = page.locator('input').first(); await h.tap(inp); await inp.fill(''); await h.wait(300); await h.type('Nova', 170); await h.wait(600);
    await h.tap(page.getByText('Dreamy & artsy')); await h.wait(900);
    await h.tap(page.getByRole('button', { name: 'Next' })); await h.wait(2600);
    await h.tap(page.getByRole('button', { name: 'Keep this look' })); await h.wait(3000);
    console.log('after setup', page.url());
  });
  if (want('chat')) await record('chat', async (page, h) => {
    await page.goto(BASE + '/agent/main', { waitUntil: 'load' }); await h.wait(2500);
    await h.start(); await h.wait(700);
    await send(page, h, "hey Nova, I'm Sam"); await h.wait(7500);
    await send(page, h, 'I fly to Lisbon on Friday'); await h.wait(6500);
  });
  if (want('phone')) await record('phone', async (page, h) => {
    await page.goto(BASE + '/agent/main', { waitUntil: 'load' }); await h.wait(2500);
    await h.start(); await h.wait(500);
    await send(page, h, "how's my phone doing?"); await h.wait(9000);
    await send(page, h, 'yes, remove it'); await h.wait(5000);
  });
  if (want('home')) await record('home', async (page, h) => {
    await page.goto(BASE + '/', { waitUntil: 'load' }); await h.wait(3000);
    await h.start(); await h.wait(1200);
    console.log(await h.scroll(520, 2200)); await h.wait(900); await h.scroll('end', 2600); await h.wait(1000);
  });
  if (want('where')) await record('where', async (page, h) => {
    await page.goto(BASE + '/where', { waitUntil: 'load' }); await h.wait(3000);
    await h.start(); await h.wait(900);
    console.log(await h.scroll(640, 2400)); await h.wait(1200); await h.scroll(1300, 2400); await h.wait(1000);
  });
  if (want('town')) await record('town', async (page, h) => {
    await page.goto(BASE + '/town', { waitUntil: 'load' }); await h.wait(3000);
    await h.start(); await h.wait(1000); console.log(await h.scroll(600, 2600)); await h.wait(1000);
  });
  if (want('looks')) await record('looks', async (page, h) => {
  await page.goto(BASE + '/looks/main', { waitUntil: 'load' }); await h.wait(2500);
  await page.evaluate(() => { const els = [...document.querySelectorAll('*')].filter((e) => e.scrollHeight > e.clientHeight + 40 && /auto|scroll/.test(getComputedStyle(e).overflowY) && e.clientHeight > 300); const el = els.sort((a, b) => b.clientHeight * b.clientWidth - a.clientHeight * a.clientWidth)[0]; const sp = document.createElement('div'); sp.style.height = '900px'; el.appendChild(sp); });
  console.log(await h.scroll(845, 10)); await h.wait(700);
  const box = async (sel) => page.evaluate((sel) => { const e = sel === 'canvas' ? [...document.querySelectorAll('canvas')].find((c) => c.getBoundingClientRect().width > 150) : document.querySelector(sel); const r = e.getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map(Math.round); }, sel);
  console.log('canvas', await box('canvas'), 'tablist', await box('[role=tablist]'));
  const opt = (n) => page.locator('[role=option]').filter({ hasText: new RegExp('^' + n + '$') }).first();
  const tab = (n) => page.locator('[role=tab]').filter({ hasText: new RegExp('^' + n + '$') }).first();
  const free = async () => page.evaluate(() => [...document.querySelectorAll('[role=option]')].filter((o) => !/pack/i.test(o.title) && o.getAttribute('aria-selected') !== 'true').map((o) => o.textContent.trim()));
  const col = (n) => page.getByRole('button', { name: n, exact: true });
  await h.start(); await h.wait(700);
  const P = 520;
  for (const n of ['Swoop', 'Buns', 'Spikes', 'Long']) { await h.tap(opt(n)); await h.wait(P); }
  for (const c of ['Hair #22e6ff', 'Hair #ff2d78']) { await h.tap(col(c)); await h.wait(P); }
  for (const t of ['Outfit', 'Accessory', 'Hat', 'Backdrop']) {
    await h.tap(tab(t)); await h.wait(380); const f = await free(); console.log(t, f.join('|'));
    for (const n of f.filter((x) => x !== 'None').slice(0, t === 'Backdrop' ? 3 : 2)) { await h.tap(opt(n)); await h.wait(P); }
  }
  for (const c of ['Outfit #b44fff', 'Accent #ffe600', 'Hair #7b6bff']) { await h.tap(col(c)); await h.wait(P); }
  await h.wait(800);
}, { height: 1500, noScroll: true});
})().catch((e) => { console.error(e); process.exit(1); });
