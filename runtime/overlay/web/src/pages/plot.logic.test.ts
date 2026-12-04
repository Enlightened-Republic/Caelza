import assert from 'node:assert/strict';
import test from 'node:test';
import {
  canAfford,
  fill,
  firstStep,
  mapBox,
  lotOk,
  MAP_BOX,
  mapFrame,
  mapLots,
  packButtons,
  PLOT_WORDS,
  rc,
  shortBy,
  stepOpen,
  stylePrice,
  swatches,
  VISIT_MSG,
  visitMessage,
  visitPath,
  withVisit,
} from './plot.logic.ts';

const OPEN = [
  { lot: '9', rect: [10, -22, 22, -11] as [number, number, number, number], price_rc: 18000 },
  { lot: '3', rect: [-30, -46, -20, -35] as [number, number, number, number], price_rc: 16000 },
];

test('the map draws open plots and the resident’s own, in map units', () => {
  const lots = mapLots(OPEN, null, '3');
  assert.deepEqual(lots.map((l) => [l.lot, l.state]), [['9', 'open'], ['3', 'picked']]);
  const [nine] = lots;
  assert.ok(nine);
  assert.deepEqual([nine.x, nine.y, nine.w, nine.h], [10 - MAP_BOX.x0, -22 - MAP_BOX.z0, 12, 11]);
  assert.equal(nine.price, '18,000 RC');
  const mine = mapLots(OPEN, { lot: '9', rect: [10, -22, 22, -11] }, null);
  assert.deepEqual(mine.map((l) => [l.lot, l.state]), [['9', 'mine'], ['3', 'open']], 'one entry for the owned plot');
  assert.deepEqual(mapLots([{ lot: 'x', rect: [5, 5, 1, 1] }], null, null), [], 'a bad rect is dropped');
  const f = mapFrame();
  assert.equal(f.viewBox, `0 0 ${MAP_BOX.x1 - MAP_BOX.x0} ${MAP_BOX.z1 - MAP_BOX.z0}`);
  assert.equal(f.streetY, -28 - MAP_BOX.z0);
  for (const p of OPEN) {
    assert.ok(p.rect[0] >= MAP_BOX.x0 && p.rect[2] <= MAP_BOX.x1 && p.rect[1] >= MAP_BOX.z0 && p.rect[3] <= MAP_BOX.z1);
  }
});

test('three steps: the house and the yard open once there is a plot', () => {
  assert.equal(firstStep(false), 1);
  assert.equal(firstStep(true), 2);
  assert.ok(stepOpen(1, false) && !stepOpen(2, false) && !stepOpen(3, false));
  assert.ok(stepOpen(2, true) && stepOpen(3, true));
});

test('prices: a style is free once owned; affording and the shortfall', () => {
  assert.equal(stylePrice({ id: 'cottage', rc: 1500 }, ['cabin']), 1500);
  assert.equal(stylePrice({ id: 'cottage', rc: 1500 }, ['cabin', 'cottage']), 0);
  assert.ok(canAfford(18000, 18000) && !canAfford(17999, 18000) && !canAfford(null, 1));
  assert.equal(shortBy(500, 18000), 17500);
  assert.equal(shortBy(20000, 18000), 0);
  assert.equal(shortBy(undefined, 60), 60);
  assert.equal(rc(16000), '16,000 RC');
  assert.equal(rc(null), '…');
});

test('Get RC shows only Stripe links that are on sale', () => {
  const b = packButtons({ packs: [
    { id: 'rc_100', usd: 1, rc: 100, on_sale: true, url: 'https://buy.stripe.com/abc123?client_reference_id=vpid_1' },
    { id: 'rc_550', usd: 5, rc: 550, on_sale: true, url: 'https://buy.stripe.com/def456' },
    { id: 'rc_off', usd: 9, rc: 900, on_sale: false, url: 'https://buy.stripe.com/zzz' },
    { id: 'evil', usd: 1, rc: 100, on_sale: true, url: 'https://evil.example/pay' },
    { id: 'evil2', usd: 1, rc: 100, on_sale: true, url: 'https://buy.stripe.com.evil.example/abc' },
    { id: 'evil3', usd: 1, rc: 100, on_sale: true, url: 'https://buy.stripe.com/abc?x=1#@evil.example' },
    { id: 'none', usd: 1, rc: 100, on_sale: true },
  ] });
  assert.deepEqual(b.map((x) => x.label), ['$1 → 100 RC', '$5 → 550 RC']);
  assert.deepEqual(packButtons(null), []);
});

test('Visit: the Town tab path, the town address and the message', () => {
  assert.equal(visitPath('9'), '/town?visit=9');
  assert.equal(visitMessage('10'), VISIT_MSG + '10');
  assert.equal(withVisit('https://etherhollow.enlightenedrepublic.online/', '9'), 'https://etherhollow.enlightenedrepublic.online/?visit=9');
  assert.equal(withVisit('https://t.example/?follow=Moss#x', '9'), 'https://t.example/?follow=Moss&visit=9#x');
  assert.equal(withVisit('https://t.example/', '<b>'), 'https://t.example/', 'a bad lot changes nothing');
  assert.equal(withVisit('https://t.example/', null), 'https://t.example/');
  assert.equal(lotOk(' 9 '), '9');
  assert.equal(lotOk('1234'), null);
});

test('the palette and the words', () => {
  assert.deepEqual(swatches({ teal: '#2a9d8f', bad: 'url(x)' }), [['teal', '#2a9d8f']]);
  assert.equal(fill(PLOT_WORDS.buy, { lot: '9', rc: '18,000 RC' }), 'Buy plot 9 for 18,000 RC');
  assert.equal(fill('{a} {b}', { a: 1 }), '1 {b}');
  // RC only on the page's own words: no dollar amounts but the pack buttons
  for (const w of Object.values(PLOT_WORDS)) assert.ok(!/\$\s?\d/.test(w), w);
});

test('a plot outside the usual box still fits on the map', () => {
  assert.deepEqual(mapBox([{ rect: [-40, -40, -30, -30] }, null]), { ...MAP_BOX });
  const far = { lot: '77', rect: [70, -20, 80, 5] as [number, number, number, number], price_rc: 100 };
  const box = mapBox([far]);
  assert.equal(box.x1, 82);
  assert.equal(box.z1, 7);
  assert.equal(box.x0, MAP_BOX.x0);
  const [lot] = mapLots([far], null, null, box);
  const [, , w, h] = mapFrame(box).viewBox.split(' ').map(Number);
  assert.ok(lot && lot.x >= 0 && lot.y >= 0 && lot.x + lot.w <= w! && lot.y + lot.h <= h!);
});
