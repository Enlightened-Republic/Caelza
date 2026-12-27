import assert from 'node:assert/strict';
import test from 'node:test';

import { forgetPlaces, learnPlaces, passportLine, passportRc, placeName } from './townPlace.logic.ts';
import { townTile } from '../pages/home.logic.ts';
import { passportHead, placeName as hubPlaceName } from '../pages/hub.logic.ts';
import { doingNow, placeLabel } from '../pages/home.town.logic.ts';
import { residentLine, whereNow } from '../pages/town.logic.ts';
import { planNowLine, slotLine } from '../pages/connect/world.logic.ts';

test('an id reads as a sign would say it, never as the id', () => {
  forgetPlaces();
  assert.equal(placeName('the_pond'), 'The Pond');
  assert.equal(placeName('community_center'), 'Community Center');
  assert.equal(placeName('lot_9'), 'Lot 9');
  assert.equal(placeName('jailhouse'), 'Jailhouse');
  assert.equal(placeName('super-store'), 'Super Store');
  assert.equal(placeName('  the_pond '), 'The Pond');
});

test('words somebody already wrote stay as written, and nothing stays nothing', () => {
  forgetPlaces();
  assert.equal(placeName('the bank'), 'the bank');
  assert.equal(placeName('Main Street'), 'Main Street');
  assert.equal(placeName('The  Pond'), 'The Pond');
  assert.equal(placeName(''), '');
  assert.equal(placeName(null), '');
  assert.equal(placeName(undefined), '');
});

test("the town's own name for a place wins once the ground plan was read", () => {
  forgetPlaces();
  learnPlaces([
    { id: 'the_pond', name: 'Lantern Pond' },
    { id: 'lot_9', name: '' },
    { id: '', name: 'Nowhere' },
  ]);
  assert.equal(placeName('the_pond'), 'Lantern Pond');
  assert.equal(placeName('THE_POND'), 'Lantern Pond', 'whatever case the town sends the id in');
  assert.equal(placeName('lot_9'), 'Lot 9', 'an empty name is not a name');
  learnPlaces(null);
  learnPlaces(undefined);
  assert.equal(placeName('the_pond'), 'Lantern Pond');
  forgetPlaces();
  assert.equal(placeName('the_pond'), 'The Pond');
});

test('the RC is read one way: rc, else balance, else not known', () => {
  assert.equal(passportRc({ passport: { rc: 76 } }), 76);
  assert.equal(passportRc({ passport: { balance: 76 } }), 76);
  assert.equal(passportRc({ passport: { rc: 80, balance: 76 } }), 80);
  assert.equal(passportRc({ passport: { rc: 0 } }), 0, 'nothing in the wallet is a number too');
  assert.equal(passportRc({ passport: {} }), null);
  assert.equal(passportRc({ passport: { rc: '76' } }), null);
  assert.equal(passportRc({ passport: { rc: Number.NaN } }), null);
  assert.equal(passportRc(null), null);
  assert.equal(passportRc(undefined), null);
});

test('the passport line says the place once and leaves out what the town did not give', () => {
  forgetPlaces();
  assert.equal(passportLine('Lio', '76 RC (about $0.76)', 'the_pond'), 'Lio · 76 RC (about $0.76) · at The Pond.');
  const line = passportLine('Lio', '', 'the_pond');
  assert.equal(line, 'Lio · at The Pond.');
  assert.doesNotMatch(line, /at at|unknown|the_pond/);
  assert.equal(passportLine('Lio', '76 RC (about $0.76)', null), 'Lio · 76 RC (about $0.76).');
  assert.equal(passportLine('Lio', '', ''), 'Lio.');
});

// Every card that says where the agent is: Home's Town tile, the Town tab's lines,
// the Connect card's plan lines, the Ether Hollow passport and Home's events.
test('no card shows the raw place id', () => {
  forgetPlaces();
  const wake = { last_at: null, last_reason: null, last_ok: null };
  const r = {
    agent: 'main',
    registered: true,
    name: 'Lio',
    presence: { in_town: true },
    wake,
    me: { agent: { place: 'the_pond', name: 'Lio' }, passport: { balance: 76 } },
    me_error: null,
  };
  const tile = townTile(r, null, 1_700_000_000);
  assert.equal(tile.value, 'In town · The Pond');
  assert.match(tile.sublabel ?? '', /^Lio · 76 RC/);

  assert.equal(whereNow(r), 'In town · The Pond');
  assert.equal(residentLine(r), 'In town · The Pond · 76 RC');

  const slot = { at: '09:00', minutes: 60, place: 'the_pond', doing: 'fishing' };
  assert.equal(slotLine(slot), '09:00-10:00 · The Pond · fishing');
  assert.equal(planNowLine({ at: '09:00', end: '10:00', place: 'the_pond', doing: 'fishing' }), 'at The Pond: fishing, until 10:00');

  const head = passportHead(
    { ...r, spend: false, presence: { in_town: true, since: null, until: null, beats: 0, last_ok: null, last_error: null }, wake: { ...wake, last_poll: null, last_error: null, last_output: null, count: 0, waking: false }, me_at: null },
    null,
  );
  assert.equal(head.now, 'In town at The Pond');
  assert.equal(head.rc, '76 RC');

  assert.equal(placeLabel('the_pond'), 'The Pond');
  // Home's Friends card: an AI friend's place, and a crew member's own words left alone.
  assert.equal(doingNow('in town at the_pond'), 'in town at The Pond');
  assert.equal(doingNow('in town at the bank'), 'in town at the bank');
  assert.equal(doingNow('fixing the treehouse lamp'), 'fixing the treehouse lamp');
  assert.equal(doingNow('in town'), 'in town');
  assert.equal(doingNow(null), null);
  assert.equal(hubPlaceName('the_pond'), 'The Pond', "the hub's name for the helper is the same helper");
  assert.equal(hubPlaceName, placeName);

  for (const text of [tile.value, tile.sublabel ?? '', whereNow(r), residentLine(r), slotLine(slot), head.now]) assert.doesNotMatch(text, /the_pond/);
});
