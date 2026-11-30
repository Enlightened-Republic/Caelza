import assert from 'node:assert/strict';
import test from 'node:test';
import {
  canFollow,
  DEFAULT_TOWN_URL,
  FOLLOW_MSG,
  FOLLOW_STOPPED_MSG,
  followMessage,
  followValue,
  TOWN_READY_MSG,
  TOWN_WORDS,
  townMessage,
  WHERE_EVERY_MS,
  whereNow,
  pickResident,
  residentLine,
  showTownTab,
  TOWN_ALLOW,
  TOWN_SANDBOX,
  townOrigin,
  townResidents,
  townSrc,
  type TownConfigSlice,
  type TownTabResident,
} from './town.logic.ts';

function resident(agent: string, over: Partial<TownTabResident> = {}): TownTabResident {
  return {
    agent,
    name: agent.charAt(0).toUpperCase() + agent.slice(1),
    registered: true,
    presence: { in_town: false },
    wake: { last_at: null, last_reason: null, last_ok: null },
    me: { agent: { place: 'the cabin', aid: `aid-${agent}` }, passport: { rc: 42 } },
    me_error: null,
    ...over,
  };
}

const live: TownConfigSlice = { url: DEFAULT_TOWN_URL, origin: 'https://etherhollow.enlightenedrepublic.online', follow_param: null, source: 'default' };
const following: TownConfigSlice = { ...live, follow_param: 'follow' };

test('the Town tab shows once a resident is registered, and not before', () => {
  assert.equal(showTownTab(null), false);
  assert.equal(showTownTab({ registered: false, residents: [resident('main', { registered: false })] }), false);
  assert.equal(showTownTab({ registered: false, residents: [resident('main', { registered: false }), resident('pip')] }), true);
  assert.equal(showTownTab({ registered: true, residents: [] }), true);
});

test('the picker lists registered residents; an older gateway without a list gives the top one', () => {
  const home = { registered: true, residents: [resident('main'), resident('pip', { registered: false }), resident('wren')] };
  assert.deepEqual(townResidents(home).map((r) => r.agent), ['main', 'wren']);
  const top = resident('main');
  assert.deepEqual(townResidents({ ...top, residents: undefined }).map((r) => r.agent), ['main']);
  assert.deepEqual(townResidents(null), []);
});

test('the header picks the asked-for resident, else the one in town, else the first', () => {
  const list = [resident('main'), resident('wren', { presence: { in_town: true } })];
  assert.equal(pickResident(list, 'main')?.agent, 'main');
  assert.equal(pickResident(list, 'gone')?.agent, 'wren');
  assert.equal(pickResident(list)?.agent, 'wren');
  assert.equal(pickResident([resident('main')])?.agent, 'main');
  assert.equal(pickResident([]), null);
});

test('origins are checked the way the gateway checks them', () => {
  assert.equal(townOrigin(DEFAULT_TOWN_URL), 'https://etherhollow.enlightenedrepublic.online');
  assert.equal(townOrigin('https://Town.Example:8443/play?x=1'), 'https://town.example:8443');
  assert.equal(townOrigin('http://127.0.0.1:8060/'), 'http://127.0.0.1:8060');
  for (const bad of ['http://town.example/', 'ftp://x', 'https://', 'https://u@town.example/', 'https://town.example; script-src *', "https://town.example'/", 'javascript:alert(1)']) {
    assert.equal(townOrigin(bad), null, bad);
  }
});

test("the frame opens the configured town, the live one when the gateway's answer is missing or bad", () => {
  assert.equal(townSrc(null, null, false), DEFAULT_TOWN_URL);
  assert.equal(townSrc({ ...live, url: 'https://copy.example/town/' }, null, false), 'https://copy.example/town/');
  assert.equal(townSrc({ ...live, url: 'http://evil.example/' }, null, false), DEFAULT_TOWN_URL);
});

test('Follow is offered only when the town follows by a parameter, and adds it to the address', () => {
  const r = resident('main');
  assert.equal(canFollow(live, r), false);
  assert.equal(townSrc(live, r, true), DEFAULT_TOWN_URL, 'no parameter: just open');
  assert.equal(canFollow(following, r), true);
  // The town's ghosts carry names: it follows by the name in town (escaped), not the id.
  assert.equal(townSrc(following, r, true), `${DEFAULT_TOWN_URL}?follow=Main`);
  assert.equal(townSrc(following, r, false), DEFAULT_TOWN_URL);
  assert.equal(townSrc({ ...following, url: 'https://copy.example/?at=store#x' }, r, true), 'https://copy.example/?at=store&follow=Main#x');
  const named = resident('pip', { name: 'Pip Q', me: { agent: { name: 'Pip Q' } } });
  assert.equal(townSrc(following, named, true), `${DEFAULT_TOWN_URL}?follow=Pip%20Q`);
});

test('Watch tells the running town by message, and only the town is listened to', () => {
  const town = 'https://etherhollow.enlightenedrepublic.online';
  assert.equal(followValue(resident('main', { me: { agent: { name: 'Anile Q' } } })), 'Anile Q', 'the name in town first');
  assert.equal(followValue(resident('main')), 'Main');
  assert.equal(followMessage(resident('pip', { name: 'Pip Q', me: null })), `${FOLLOW_MSG}Pip%20Q`);
  assert.equal(followMessage(null), FOLLOW_MSG, 'no one: stop watching');
  assert.equal(townMessage(TOWN_READY_MSG, town, town), 'ready');
  assert.equal(townMessage(FOLLOW_STOPPED_MSG, town, town), 'stopped');
  assert.equal(townMessage(TOWN_READY_MSG, 'https://evil.example', town), null, 'another origin is ignored');
  assert.equal(townMessage({ type: 'x' }, town, town), null);
  assert.equal(townMessage(TOWN_READY_MSG, town, null), null);
});

test('the agents list says where each one is and what it is doing now', () => {
  assert.equal(whereNow(resident('main')), 'Not in town right now');
  assert.equal(
    whereNow(resident('main', { presence: { in_town: true, plan: { place: 'the bank', doing: 'opening the shop', end: '10:00' } } })),
    'In town · the bank · opening the shop',
  );
  assert.equal(whereNow(resident('main', { presence: { in_town: true } })), 'In town · the cabin');
  assert.ok(!/\$\s?\d/.test(Object.values(TOWN_WORDS).join(' ')), 'no dollar amounts');
  assert.ok(WHERE_EVERY_MS >= 10_000);
});

test("the header's line says where the resident is and its RC", () => {
  assert.equal(residentLine(resident('main')), 'At home · the cabin · 42 RC');
  assert.equal(
    residentLine(resident('main', { presence: { in_town: true, plan: { place: 'the bank', doing: 'opening the shop', end: '10:00' } } })),
    'In town · the bank · opening the shop · 42 RC',
  );
  assert.equal(residentLine(resident('main', { presence: { in_town: true }, me: null })), 'In town');
  assert.equal(residentLine(null), '');
});

test('the frame may run the town but not navigate the dashboard', () => {
  for (const flag of ['allow-scripts', 'allow-same-origin', 'allow-popups', 'allow-modals', 'allow-pointer-lock']) {
    assert.ok(TOWN_SANDBOX.split(' ').includes(flag), flag);
  }
  assert.ok(!TOWN_SANDBOX.includes('allow-top-navigation'));
  assert.equal(TOWN_ALLOW, 'fullscreen; autoplay; gamepad');
});
