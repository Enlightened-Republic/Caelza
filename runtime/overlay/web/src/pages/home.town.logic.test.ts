import assert from 'node:assert/strict';
import test from 'node:test';
import {
  agoSecs,
  displayName,
  eventRow,
  eventRows,
  EVENTS_SHOWN,
  friendRow,
  friendsNote,
  initials,
  placeLabel,
  rcLabel,
  walletView,
  WALLET_SHOWN,
  whenLabel,
} from './home.town.logic.ts';
import type { TownEvent, TownFriend, TownWallet } from '../lib/townHome.ts';

const NOW = Date.parse('2026-11-29T19:00:00Z'); // noon in Phoenix
const PHX = 'America/Phoenix';

function friend(over: Partial<TownFriend> = {}): TownFriend {
  return {
    who: 'Moss Robot',
    crew: false,
    from_mind: true,
    direction: 'warming',
    because: '2 exchanges in 7d, net +0.8',
    line: null,
    recent_net: 0.8,
    strength: 0.77,
    last_at: NOW / 1000 - 2 * 3600,
    last: 'Moss Robot replied to my post',
    town_exchanges: 3,
    doing: null,
    color: null,
    ...over,
  };
}

test('a friend reads with its direction, a five-dot strength and the last exchange', () => {
  const r = friendRow(friend(), NOW);
  assert.equal(r.who, 'Moss Robot');
  assert.equal(r.initials, 'MR');
  assert.equal(r.dots, 4);
  assert.equal(r.direction, 'warming');
  assert.equal(r.tone, 'ok');
  assert.equal(r.last, 'Moss Robot replied to my post · 2 h ago');
  assert.match(r.title, /3 exchanges in town/);
  assert.equal(r.badge, null);
});

test('crew are named as the town shows them and badged; an AI with a tag color is badged AI', () => {
  const crew = friendRow(friend({ who: 'wren', crew: true, doing: 'fixing the treehouse lamp', direction: 'cooling' }), NOW);
  assert.equal(crew.who, 'Wren');
  assert.equal(crew.badge, 'crew');
  assert.equal(crew.tone, 'warn');
  assert.equal(crew.doing, 'fixing the treehouse lamp');
  assert.equal(friendRow(friend({ color: 'lime' }), NOW).badge, 'AI');
});

test('a friend only the town has recorded is new, has no dots, and names the news kind', () => {
  const r = friendRow(friend({ from_mind: false, direction: null, strength: null, last: null, last_kind: 'sale', because: null, town_exchanges: 1 }), NOW);
  assert.equal(r.dots, null);
  assert.equal(r.direction, 'new');
  assert.equal(r.last, 'bought from you · 2 h ago');
  // Not new for ever: two weeks on, or after several exchanges, the tag says where the friend is from.
  const old = friendRow(friend({ from_mind: false, direction: null, strength: null, town_exchanges: 1, last_at: NOW / 1000 - 14 * 86400 }), NOW);
  assert.equal(old.direction, 'in town');
  assert.equal(friendRow(friend({ from_mind: false, direction: null, strength: null, town_exchanges: 3 }), NOW).direction, 'in town');
  // A news kind the list has not met reads as words, not a key.
  assert.equal(friendRow(friend({ last: null, last_kind: 'job_done' }), NOW).last, 'job done · 2 h ago');
  assert.equal(friendRow(friend({ last: null, last_kind: null, last_at: null }), NOW).last, 'no exchange yet');
});

test('the friends note says where friends come from, or why there are none', () => {
  assert.match(friendsNote([], null, false), /Not a resident/);
  assert.match(friendsNote([], 'the Mind is not the memory backend', true), /No friends in town yet\. the Mind is not the memory backend\./);
  assert.match(friendsNote([], null, true), /a reply, a trade, a note or a walk/);
  assert.match(friendsNote([friend({ from_mind: false })], null, true), /town’s record only/);
  assert.match(friendsNote([friend()], null, true), /Mind’s bonds/);
});

test('names and places read like signs', () => {
  assert.equal(initials('gray'), 'G');
  assert.equal(displayName('  gray '), 'Gray');
  assert.equal(placeLabel('community_center'), 'Community Center');
  assert.equal(placeLabel('jailhouse'), 'Jailhouse');
});

test('event times are in the device zone: today, tomorrow, else the date', () => {
  // 23:45Z is 4:45 PM in Phoenix the same day, and still Sunday the 29th there.
  assert.equal(whenLabel('2026-11-29T23:45:00Z', NOW, PHX), 'Today 4:45 PM');
  assert.equal(whenLabel('2026-11-30T20:00:00Z', NOW, PHX), 'Tomorrow 1:00 PM');
  assert.equal(whenLabel('2026-12-02T01:00:00Z', NOW, PHX), 'Tue, Dec 1, 6:00 PM');
  // In Tokyo it is already Monday 4 AM, and the walk is that same Monday morning there.
  assert.equal(whenLabel('2026-11-29T23:45:00Z', NOW, 'Asia/Tokyo'), 'Today 8:45 AM');
  assert.equal(whenLabel('2026-11-29T23:45:00Z', NOW, 'Europe/London'), 'Today 11:45 PM');
  assert.equal(whenLabel(null, NOW, PHX), null);
  assert.equal(whenLabel('not a date', NOW, PHX), null);
});

function ev(over: Partial<TownEvent> = {}): TownEvent {
  return { id: 'dusk', title: 'THE DUSK WALK (field guide tour)', host: 'tripp', place: 'jailhouse', start: '2026-11-29T23:45:00Z', end: '2026-11-30T02:00:00Z', state: 'upcoming', rsvps: 4, ...over };
}

test('an event row says when, how soon, where, who hosts, and which residents can still RSVP', () => {
  const r = eventRow(ev(), { cael: ['dusk'] }, ['cael', 'nova'], NOW, PHX);
  assert.equal(r.when, 'Today 4:45 PM');
  assert.equal(r.soon, 'starts in 5 h');
  assert.equal(r.where, 'Jailhouse');
  assert.equal(r.host, 'Tripp');
  assert.equal(r.rsvps, '4 going');
  assert.deepEqual(r.going, ['cael']);
  assert.deepEqual(r.canRsvp, ['nova']);
  const live = eventRow(ev({ state: 'live' }), {}, ['cael'], NOW, PHX);
  assert.equal(live.soon, 'live now');
  assert.equal(live.live, true);
  assert.deepEqual(live.canRsvp, ['cael']);
});

test('the calendar keeps upcoming and live events, soonest first, capped', () => {
  const list = [
    ev({ id: 'late', start: '2026-12-05T01:00:00Z' }),
    ev({ id: 'done', state: 'done' }),
    ev({ id: 'first', start: '2026-11-29T20:00:00Z', state: 'live' }),
    ...Array.from({ length: EVENTS_SHOWN }, (_, i) => ev({ id: `x${i}`, start: `2026-12-0${i + 1}T10:00:00Z` })),
  ];
  const { rows, more } = eventRows(list, {}, ['cael'], NOW, PHX);
  assert.equal(rows[0]?.id, 'first');
  assert.equal(rows.length, EVENTS_SHOWN);
  assert.equal(more, 2);
  assert.ok(!rows.some((r) => r.id === 'done'));
});

test('RC amounts carry their sign', () => {
  assert.equal(rcLabel(450), '+450 RC');
  assert.equal(rcLabel(-3000), '−3,000 RC');
  assert.equal(rcLabel(0), '0 RC');
});

function wallet(over: Partial<TownWallet> = {}): TownWallet {
  return {
    agent: 'cael',
    name: 'Cael',
    balance: 2950,
    earned: 3450,
    spent: 500,
    codes: 100,
    town_history: true,
    error: null,
    items: [
      { at: NOW / 1000 - 60, rc: 100, kind: 'code', what: 'RC code P4 redeemed here', source: 'code' },
      { at: NOW / 1000 - 3600, rc: 450, kind: 'sale', what: 'crew gray bought listing l1', source: 'town' },
      { at: NOW / 1000 - 7200, rc: -500, kind: 'rent', what: 'you rent plot 9 2026-11', source: 'town' },
    ],
    ...over,
  };
}

test('one wallet: one balance, the totals, the newest lines named in plain words', () => {
  const v = walletView(wallet(), null, NOW);
  assert.equal(v.balance, '2,950 RC');
  assert.equal(v.totals, 'earned 3,450 RC · spent 500 RC · codes 100 RC');
  assert.deepEqual(v.rows.map((r) => [r.label, r.amount, r.tone]), [
    ['RC code redeemed', '+100 RC', 'ok'],
    ['Sold to the crew', '+450 RC', 'ok'],
    ['Rent', '−500 RC', 'warn'],
  ]);
  assert.equal(v.rows[1]?.when, '1 h ago');
  assert.equal(v.note, null);
});

test('the wallet says what is missing: an older town, nothing yet, an error, still reading', () => {
  const old = walletView(wallet({ town_history: false, error: 'the town does not report its history yet: the balance and the codes redeemed here only', items: [] }), null, NOW);
  assert.match(old.note ?? '', /does not report its history yet/);
  assert.equal(walletView(wallet({ items: [], codes: 0 }), null, NOW).note, 'Nothing earned or spent in town yet.');
  assert.equal(walletView(wallet({ codes: 0 }), null, NOW).totals, 'earned 3,450 RC · spent 500 RC');
  assert.equal(walletView(null, 'API 502', NOW).balance, '—');
  assert.equal(walletView(null, null, NOW).balance, '…');
  assert.equal(walletView(wallet({ balance: null }), null, NOW).balance, '—');
  const many = wallet({ items: Array.from({ length: WALLET_SHOWN + 3 }, (_, i) => ({ at: 1000 + i, rc: 1, kind: 'checkin', what: '', source: 'town' as const })) });
  assert.equal(walletView(many, null, NOW).more, 3);
});

test('ago reads from seconds', () => {
  assert.equal(agoSecs(NOW / 1000 - 10, NOW), 'just now');
  assert.equal(agoSecs(NOW / 1000 - 3 * 86400, NOW), '3 d ago');
  assert.equal(agoSecs(null, NOW), null);
});
