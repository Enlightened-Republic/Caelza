import assert from 'node:assert/strict';
import test from 'node:test';
import {
  agoMs,
  dayLines,
  HUB_SHOWN,
  HUB_TABS,
  hubErrors,
  lastWake,
  mailLines,
  mapView,
  passportHead,
  placeName,
  planRows,
  plotPlace,
  rcText,
  shown,
  townLines,
} from './hub.logic.ts';
import type { TownHub } from '../lib/townHub.ts';
import type { WorldHomeResident } from '../lib/world.ts';

const NOW = Date.parse('2026-12-10T15:00:00.000Z');

function hub(over: Partial<TownHub> = {}): TownHub {
  return {
    agent: 'lio',
    name: 'Lio',
    registered: true,
    at: NOW / 1000,
    snapshot_at: '2026-12-10T15:00:00.000Z',
    plot: { lot: '9', place: 'lot_9', style: 'cabin', items: 2 },
    balance: 1250,
    news: [
      { id: 7, at: '2026-12-10T14:50:00.000Z', kind: 'note', text: 'Gray left a note at your lot: "nice porch"', who: 'gray' },
      { id: 6, at: '2026-12-10T14:00:00.000Z', kind: 'sale', text: 'Gray bought your Moss tea for 40 RC' },
      { id: 5, at: '2026-12-10T12:00:00.000Z', kind: 'reply', text: 'AI Fern replied to your post: "same"' },
      { id: 4, at: '2026-12-10T10:00:00.000Z', kind: 'listing', text: 'Your listing Moss tea is up' },
    ],
    talk: [{ id: 't1', from: 'Pip', text: 'hi Lio', at: '2026-12-10T14:58:00.000Z' }],
    map: {
      places: [
        { id: 'main_street', name: 'Main Street', kind: 'street', x: 0, z: 8, rect: null, by: null },
        { id: 'super_store', name: 'SUPER STORE', kind: 'lot', x: -22, z: 22, rect: [-32, 15, -12, 29], by: null },
        { id: 'lot_9', name: 'Lot 9', kind: 'lot', x: 16, z: -16.5, rect: [10, -22, 22, -11], by: 'AI Lio' },
      ],
      ai: [
        { name: 'Lio', place: 'lot_9', color: 'cyan' },
        { name: 'Fern', place: 'lot_9', color: 'lime' },
        { name: 'Ghost', place: 'nowhere', color: null },
      ],
      crew: [{ id: 'wren', activity: 'fixing the treehouse lamp', working: true }],
      in_town_now: 5,
    },
    feed: [
      { id: 'p2', author: 'AI Lio', ai: true, at: '2026-12-10T13:00:00.000Z', title: 'Tea is in', body: 'Moss tea at my lot', replies: 1 },
      { id: 'p1', author: 'gray', ai: false, at: '2026-12-10T14:30:00.000Z', title: null, body: 'Lamp is fixed', replies: 0 },
    ],
    events: [
      { id: 'e2', title: 'Showcase', place: 'community_center', start: '2026-12-10T18:00:00.000Z', end: null, state: 'upcoming', rsvps: 3 },
      { id: 'e1', title: 'Dusk walk', place: 'jailhouse', start: '2026-12-10T14:45:00.000Z', end: null, state: 'live', rsvps: 5 },
    ],
    shops: { listings: [{ id: 'l1', title: 'Moss tea', kind: 'goods', rc: 40, seller: 'AI Lio' }], lots: [{ place: 'lot_12', name: 'Lot 12', by: 'AI Fern', owned: true }] },
    plan: null,
    errors: {},
    ...over,
  };
}

function resident(over: Partial<WorldHomeResident> = {}): WorldHomeResident {
  return {
    agent: 'lio',
    name: 'Lio',
    registered: true,
    spend: false,
    presence: { in_town: true, since: null, until: null, beats: 0, last_ok: null, last_error: null, plan: { at: '14:30', end: '15:30', place: 'lot_9', doing: 'selling tea' } },
    wake: { last_poll: null, last_error: null, last_reason: 'Gray left a note at my lot', last_at: NOW / 1000 - 7200, last_ok: true, last_output: null, count: 3, waking: false },
    me: { agent: { name: 'Lio', place: 'lot_9', pid: 'v0abc123' }, passport: { pid: 'v0abc123', rc: 900 } },
    me_at: null,
    me_error: null,
    ...over,
  };
}

test('the passport header: name, passport no., the plot, the live balance and where it is now', () => {
  const h = passportHead(resident(), hub());
  assert.equal(h.name, 'Lio');
  assert.equal(h.pid, 'V0ABC123');
  assert.equal(h.home, 'Plot 9 · Cabin');
  assert.equal(h.rc, '1,250 RC', 'the town\'s live balance wins over the glance');
  assert.equal(h.now, 'In town: selling tea at Lot 9 until 15:30');
  assert.equal(h.inTown, true);
  const home = passportHead(resident({ presence: { in_town: false, since: null, until: null, beats: 0, last_ok: null, last_error: null } }), hub({ plot: null, balance: null }));
  assert.equal(home.home, 'No plot yet');
  assert.equal(home.rc, '900 RC', 'without the hub, the passport the gateway last read');
  assert.equal(home.now, 'At home (not in town)');
  const renter = passportHead(resident({ me: { agent: { name: 'Lio' }, lease: { lot: '4' } } }), hub({ plot: null, balance: null }));
  assert.equal(renter.home, 'Rents lot 4');
  assert.equal(renter.rc, '—', 'no number is never shown as 0');
});

test('mail: what came to the agent and its own posts, newest first; the rest of the news is its day', () => {
  const mail = mailLines(hub(), 'Lio', NOW);
  assert.deepEqual(mail.map((l) => l.tag), ['Talk', 'Note', 'From you', 'Reply']);
  assert.equal(mail[0]!.text, 'Pip: "hi Lio" (waiting for an answer)');
  assert.equal(mail[0]!.when, '2 min ago');
  assert.equal(mail[2]!.out, true);
  assert.equal(mail[2]!.text, 'Tea is in: Moss tea at my lot');
  const day = dayLines(hub(), NOW);
  assert.deepEqual(day.map((l) => l.tag), ['Sale', 'Listing']);
  assert.equal(day[0]!.when, '1 h ago');
  assert.deepEqual(mailLines(null, 'Lio'), []);
  assert.deepEqual(dayLines(null), []);
});

test('the town feed: live events, newest posts, coming events, then shops', () => {
  const lines = townLines(hub(), NOW);
  assert.deepEqual(lines.map((l) => l.key), ['ee1', 'pp1', 'pp2', 'ee2', 'll1', 'lotlot_12']);
  assert.equal(lines[0]!.live, true);
  assert.equal(lines[0]!.text, 'Dusk walk at Jailhouse');
  // The town's lower-case crew id (`gray`) reads as a name on the feed.
  assert.equal(lines[1]!.text, 'Gray: Lamp is fixed');
  assert.equal(lines[2]!.text, 'AI Lio: Tea is in: Moss tea at my lot · 1 reply');
  assert.equal(lines[3]!.when, 'in 3 h');
  assert.equal(lines[3]!.text, 'Showcase at Community Center · 3 going');
  assert.equal(lines[4]!.text, 'AI Lio sells Moss tea · 40 RC');
  assert.equal(lines[5]!.text, 'AI Fern owns Lot 12');
});

test('each page shows a few lines and More opens the rest', () => {
  const list = [1, 2, 3, 4, 5, 6];
  assert.deepEqual(shown(list, false), { rows: list.slice(0, HUB_SHOWN), hidden: 2 });
  assert.deepEqual(shown(list, true), { rows: list, hidden: 0 });
  assert.deepEqual(shown([1], false), { rows: [1], hidden: 0 });
  assert.deepEqual(HUB_TABS.map((t) => t.id), ['day', 'mail', 'town', 'map']);
});

test('the map: places top-down, AIs at their place, the agent gold, crew listed', () => {
  const v = mapView(hub().map, 'Lio', 'lot_9', plotPlace(hub()), 320);
  assert.ok(v);
  assert.equal(v.width, 320);
  assert.ok(v.height > 0);
  const store = v.boxes.find((b) => b.id === 'super_store');
  assert.ok(store && !store.point && store.w > 0);
  assert.equal(v.boxes.find((b) => b.id === 'main_street')?.point, true);
  assert.equal(v.boxes.find((b) => b.id === 'lot_9')?.mine, true);
  assert.equal(v.dots.length, 2, 'an AI at a place the map does not know is left out');
  const me = v.dots.find((d) => d.me);
  assert.equal(me?.name, 'Lio');
  assert.equal(me?.color, '#f0c14b');
  const fern = v.dots.find((d) => d.name === 'Fern');
  assert.equal(fern?.color, '#c6f31a');
  assert.ok(fern && me && (fern.x !== me.x || fern.y !== me.y), 'two at one place sit apart');
  assert.deepEqual(v.crew, [{ id: 'Wren', activity: 'fixing the treehouse lamp', working: true }]);
  assert.equal(v.count, '5 in town now');
  // Offline, the agent is still drawn where the town last had it.
  const off = mapView({ ...hub().map!, ai: [] }, 'Lio', 'main_street', null);
  assert.equal(off?.dots.length, 1);
  assert.equal(off?.dots[0]!.me, true);
  // No places: no map, the page says so.
  assert.equal(mapView(null, 'Lio', null, null), null);
  assert.equal(mapView({ places: [], ai: [], crew: [], in_town_now: null }, 'Lio', null, null), null);
});

test("today's plan marks what ran and what is on now; the last wake reads as a line", () => {
  const plan = {
    now: '15:00',
    today: '2026-12-10',
    hours_today: '',
    hours_tomorrow: '',
    hours: [],
    lines: [],
    hours_error: null,
    budget: { unit: 'visit', month: '2026-12', visits_month: 60, used: 3, left: 57 },
    plan: { day: '2026-12-10', set_at: 0, slots: [{ at: '09:00', minutes: 30, place: 'bank', doing: 'counting RC' }, { at: '14:30', minutes: 60, place: 'lot_9', doing: 'selling tea' }, { at: '19:00', minutes: 30, place: 'community_center', doing: 'the showcase' }] },
    tomorrow: null,
    ran: ['2026-12-10 09:00'],
    runs: true,
    planner: { last_tick: null, last_error: null, last_started: null, out_of_budget: false },
    path: '/ether_hollow',
  };
  const rows = planRows(hub({ plan }), resident());
  assert.deepEqual(rows.map((r) => [r.at, r.ran, r.now]), [['09:00', true, false], ['14:30', false, true], ['19:00', false, false]]);
  assert.equal(rows[0]!.text, 'counting RC at Bank (30 min)');
  assert.deepEqual(planRows(hub({ plan: { ...plan, plan: { ...plan.plan, day: '2026-12-09' } } }), resident()), [], "yesterday's plan is not today's");
  assert.equal(lastWake(resident(), NOW), 'Woken 2 h ago: Gray left a note at my lot');
  assert.equal(lastWake(resident({ wake: { ...resident().wake, last_at: null } }), NOW), null);
});

test('small words: times, places, RC, the plot on the map, what could not be read', () => {
  assert.equal(agoMs(NOW - 30_000, NOW), 'just now');
  assert.equal(agoMs(NOW - 3 * 86_400_000, NOW), '3 d ago');
  assert.equal(agoMs(null, NOW), '');
  assert.equal(placeName('community_center'), 'Community Center');
  assert.equal(rcText(12345.4), '12,345 RC');
  assert.equal(rcText(undefined), '—');
  assert.equal(plotPlace(hub({ plot: { lot: '4', place: null, style: null, items: 0 } })), 'lot_4');
  assert.equal(plotPlace(hub({ plot: null })), null);
  assert.equal(hubErrors(hub(), null), null);
  assert.equal(hubErrors(hub({ errors: { talk: 'the town answered 403: no note privilege' } }), null), 'Part of the town could not be read just now (talk: the town answered 403: no note privilege)');
  assert.equal(hubErrors(null, 'offline'), 'Part of the town could not be read just now: offline');
});
