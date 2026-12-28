import assert from 'node:assert/strict';
import test from 'node:test';
import {
  agentTiles,
  agoLabel,
  bodyTile,
  commitmentTone,
  deviceOptionLabel,
  dueLabel,
  expandTarget,
  formatUptime,
  isPlaybook,
  mindTile,
  partitionRuns,
  playbookPayload,
  recentSessions,
  runRefusal,
  runTargets,
  runtimeTile,
  sessionLabel,
  sleepLine,
  sopEngineOff,
  sopOffText,
  spanLabel,
  townTile,
  SOP_ENGINE_NOT_RUNNING_TEXT,
  SOP_OFF_TEXT,
  TOWN_REASON_CHARS,
} from './home.logic.ts';
// Home's town cards (friends in town, events, the wallet) run with this suite, already in the web test list.
import './home.town.logic.test.ts';
// The Town tab's logic (pages/town.logic.ts) runs with Home's.
import './town.logic.test.ts';
import './pet.logic.test.ts';
// The Ether Hollow page's hub (TownHub.tsx).
import './hub.logic.test.ts';
import './plot.logic.test.ts';
import './jobs.logic.test.ts';
import '../lib/ask.logic.test.ts';

test('a disabled SOP engine is a state, not an error', () => {
  assert.ok(sopEngineOff('API 503: {"error":"SOP subsystem not enabled"}'));
  assert.ok(sopEngineOff('API 503: Service Unavailable'));
  assert.ok(!sopEngineOff('API 502: gateway timeout'));
  assert.ok(!sopEngineOff(null));
  assert.ok(!sopEngineOff(''));
});

const NOW = Date.parse('2026-10-21T12:00:00Z');

test('how long ago, in words', () => {
  assert.equal(agoLabel('2026-10-21T11:59:30Z', NOW), 'just now');
  assert.equal(agoLabel('2026-10-21T11:15:00Z', NOW), '45 min ago');
  assert.equal(agoLabel('2026-10-21T06:00:00Z', NOW), '6 h ago');
  assert.equal(agoLabel('2026-10-18T12:00:00Z', NOW), '3 d ago');
  assert.equal(agoLabel('2026-10-21T13:00:00Z', NOW), 'just now', 'a clock ahead of ours is not the future');
  assert.equal(agoLabel('not a time', NOW), null);
  assert.equal(agoLabel(null, NOW), null);
  // The unit edges: the rounding never says 60 min or 48 h.
  assert.equal(agoLabel(new Date(NOW - 3599999).toISOString(), NOW), '1 h ago');
  assert.equal(agoLabel(new Date(NOW - 47.8 * 3600e3).toISOString(), NOW), '2 d ago');
  assert.equal(agoLabel(new Date(NOW - 47.4 * 3600e3).toISOString(), NOW), '47 h ago');
  assert.equal(spanLabel(3599999), '1 h');
  assert.equal(spanLabel(29999), '1 min');
  assert.equal(dueLabel(NOW + 3599999, NOW), 'due in 1 h');
  assert.equal(dueLabel(NOW - 47.9 * 3600e3, NOW), 'overdue by 2 d');
});

test('the agents on Home: the recently talked-to first, the rest in config order, the overflow counted', () => {
  const sessions = [
    { session_id: '1', session_key: 'gw_1', last_activity: '2026-10-21T10:00:00Z', message_count: 4, agent_alias: 'main', channel_id: null },
    { session_id: '2', session_key: 'gw_2', last_activity: '2026-10-21T11:30:00Z', message_count: 2, agent_alias: 'cael', channel_id: null },
    { session_id: '3', session_key: 'gw_3', last_activity: '2026-10-20T09:00:00Z', message_count: 7, agent_alias: 'main', channel_id: 'telegram.home' },
    { session_id: '4', session_key: 'gw_4', last_activity: '2026-10-21T11:00:00Z', message_count: 1, agent_alias: null, channel_id: null },
  ];
  const { tiles, more } = agentTiles(['coder', 'main', 'cael', 'main', ' '], sessions, NOW);
  assert.deepEqual(tiles.map((tile) => tile.alias), ['cael', 'main', 'coder']);
  assert.equal(tiles[0]?.line, '30 min ago');
  assert.equal(tiles[0]?.detail, 'talked 30 min ago · 2 messages');
  assert.equal(tiles[1]?.line, '2 h ago');
  assert.equal(tiles[1]?.detail, 'talked 2 h ago · 11 messages', 'every conversation counts, the latest dates it');
  assert.equal(tiles[1]?.to, '/agent/main');
  assert.equal(tiles[2]?.line, 'no chat yet');
  assert.equal(tiles[2]?.detail, 'no conversation yet');
  assert.equal(tiles[2]?.lastActivity, null);
  assert.equal(more, 0);
  const many = agentTiles(['a', 'b', 'c'], [], NOW, 2);
  assert.deepEqual(many.tiles.map((tile) => tile.alias), ['a', 'b']);
  assert.equal(many.more, 1);
  assert.deepEqual(agentTiles([], sessions, NOW), { tiles: [], more: 0 });
  assert.equal(agentTiles(['a b'], [], NOW).tiles[0]?.to, '/agent/a%20b');
});

test('the Runtime tile reads health first', () => {
  assert.equal(formatUptime(59), '0m');
  assert.equal(formatUptime(3 * 3600 + 5 * 60), '3h 5m');
  assert.equal(formatUptime(2 * 86400 + 3600), '2d 1h');
  const base = { version: '0.8.6', uptime_seconds: 7200, model: 'deepseek-r1:7b', model_provider: 'llamacpp.local', memory_backend: 'xanima' };
  const alive = runtimeTile({ ...base, health: { components: { gateway: { status: 'ok' }, cron: { status: 'ok' } } } });
  assert.equal(alive.value, 'Alive');
  assert.equal(alive.tone, 'ok');
  assert.equal(alive.sublabel, 'v0.8.6 · up 2h 0m · llamacpp.local / deepseek-r1:7b');
  assert.equal(alive.to, '/dashboard');
  const failing = runtimeTile({ ...base, health: { components: { gateway: { status: 'ok' }, 'channel:telegram': { status: 'Error' } } } });
  assert.equal(failing.value, '1 component failing');
  assert.equal(failing.tone, 'error');
  assert.ok(failing.sublabel.startsWith('channel:telegram · '));
  const starting = runtimeTile({ ...base, health: { components: { memory: { status: 'starting' } } } });
  assert.equal(starting.value, 'Starting');
  assert.equal(starting.tone, 'warn');
  assert.equal(runtimeTile(null).value, '…');
  assert.equal(runtimeTile(null, 'API 502').tone, 'error');
});

test('the Mind tile says what is wrong first', () => {
  assert.deepEqual(mindTile({ enabled: false, backend: 'sqlite' }), {
    label: 'Mind',
    value: 'Not active',
    sublabel: 'memory.backend = sqlite',
    tone: 'neutral',
    to: '/memory',
  });
  assert.equal(mindTile({ enabled: true, healthy: false, url: 'http://127.0.0.1:18790' }).value, 'Not answering');
  assert.equal(mindTile({ enabled: true, healthy: true, has_token: false, agent: 'main' }).tone, 'warn');
  const fine = mindTile({
    enabled: true,
    healthy: true,
    has_token: true,
    stats: {
      agentId: 'main',
      brains: [
        { brain: 'private', nodes: 120, nodesByType: {}, activeEdges: 0, episodes: 0, embedded: 0, writers: {}, lastConsolidation: null },
        { brain: 'shared', nodes: 5, nodesByType: {}, activeEdges: 0, episodes: 0, embedded: 0, writers: {}, lastConsolidation: null },
      ],
    },
    status: { agentId: 'main', brains: [{ brain: 'private', reviews: { pending: 2, byKind: {}, flagged: 0 }, lastSleep: { at: 1, ago: '3 hours ago', summary: null } }] },
  });
  assert.equal(fine.value, '125 beliefs');
  assert.equal(fine.sublabel, '2 brains · 2 awaiting review · slept 3 hours ago');
  assert.equal(fine.tone, 'warn');
  assert.equal(mindTile(null).value, '…');
});

test('the Body tile counts reachable phones', () => {
  assert.equal(bodyTile({ enabled: false, reason: 'no entry', servers: [] }, null).value, 'Not configured');
  const server = { name: 'body', transport: 'stdio', command: 'caelza-body', args: ['serve'] };
  assert.equal(bodyTile({ enabled: true, connected: false, servers: ['body'], server }, null).tone, 'error');
  const connected = bodyTile({ enabled: true, connected: true, servers: ['body'], server, tools: ['a', 'b'] }, null);
  assert.equal(connected.value, 'Connected');
  assert.equal(connected.sublabel, 'body · 2 tools');
  const devices = [
    { name: 'self', self: true, host: null, last_seen: null, reachable: true },
    { name: 'pixel', self: false, host: '10.0.0.5:5555', last_seen: null, reachable: false },
  ];
  const some = bodyTile({ enabled: true, connected: true, servers: ['body'], server }, devices);
  assert.equal(some.value, '1 of 2 reachable');
  assert.equal(some.sublabel, 'body · this phone + 1 paired');
  assert.equal(some.tone, 'warn');
  assert.equal(bodyTile({ enabled: true, connected: true, servers: ['body'], server }, [devices[0]!]).tone, 'ok');
  assert.equal(bodyTile(null, null, 'boom').value, 'Unreachable');
});

test('runs are bucketed by what the owner must do', () => {
  const run = (id: string, status: string, started: string, completed: string | null = null) =>
    ({ run_id: id, sop_name: `sop-${id}`, status, current_step: 1, total_steps: 3, started_at: started, completed_at: completed, trigger_source: 'manual', active: completed === null }) as never;
  const runs = [
    run('a', 'running', '2026-10-21T11:00:00Z'),
    run('b', 'waiting_approval', '2026-10-21T10:00:00Z'),
    run('c', 'completed', '2026-10-21T08:00:00Z', '2026-10-21T08:30:00Z'),
    run('d', 'failed', '2026-10-19T08:00:00Z', '2026-10-19T08:30:00Z'),
    run('e', 'paused_checkpoint', '2026-10-21T09:00:00Z'),
    run('f', 'cancel_requested', '2026-10-21T11:30:00Z'),
  ];
  const buckets = partitionRuns(runs, NOW);
  assert.deepEqual(buckets.waiting.map((r) => r.run_id), ['e', 'b']);
  assert.deepEqual(buckets.running.map((r) => r.run_id), ['f', 'a']);
  assert.deepEqual(buckets.finished.map((r) => r.run_id), ['c']);
  assert.deepEqual(partitionRuns([], NOW), { waiting: [], running: [], finished: [] });
});

test('sessions, due dates and sleep read tidily', () => {
  const sessions = [
    { session_id: 'old', session_key: 'k1', last_activity: '2026-10-19T12:00:00Z', message_count: 4, agent_alias: 'main', channel_id: null },
    { session_id: 'new', session_key: 'k2', last_activity: '2026-10-21T11:00:00Z', message_count: 9, agent_alias: 'main', channel_id: 'telegram.home' },
    { session_id: 'named', session_key: 'k3', last_activity: '2026-10-21T09:00:00Z', message_count: 1, name: 'Grandma', agent_alias: null, channel_id: null },
  ];
  assert.deepEqual(recentSessions(sessions, NOW).map((s) => s.session_id), ['new', 'named']);
  assert.equal(recentSessions(sessions, NOW, undefined, 1).length, 1);
  // The channel by its name, never its id (`telegram.home`, `telegram.default`).
  assert.equal(sessionLabel(sessions[1]!), 'main on Telegram (home)');
  assert.equal(sessionLabel({ ...sessions[1]!, channel_id: 'telegram.default' }, 'Lio'), 'Lio on Telegram');
  assert.equal(sessionLabel(sessions[2]!), 'Grandma');
  assert.equal(sessionLabel({ ...sessions[0]!, agent_alias: null }), 'agent');
  // One name everywhere: the agent's own name beats its alias.
  assert.equal(sessionLabel(sessions[1]!, 'Lio'), 'Lio on Telegram (home)');
  assert.equal(sessionLabel(sessions[2]!, 'Lio'), 'Grandma');
  assert.equal(sessionLabel(sessions[1]!, ''), 'main on Telegram (home)');
  assert.equal(dueLabel(null, NOW), null);
  assert.equal(dueLabel(NOW - 2 * 3600 * 1000, NOW), 'overdue by 2 h');
  assert.equal(dueLabel(NOW + 30 * 1000, NOW), 'due now');
  assert.equal(dueLabel(NOW + 3 * 86400 * 1000, NOW), 'due in 3 d');
  assert.equal(dueLabel(NOW + 20 * 60 * 1000, NOW), 'due in 20 min');
  assert.equal(commitmentTone({ overdue: true, blocked: false }), 'error');
  assert.equal(commitmentTone({ overdue: false, blocked: true }), 'warn');
  assert.equal(commitmentTone({ overdue: false, blocked: false }), 'neutral');
  assert.equal(sleepLine(null), null);
  assert.equal(sleepLine({ at: null, ago: 'never', summary: null }), null);
  assert.equal(sleepLine({ at: 1, ago: '3 hours ago', summary: null }), 'slept 3 hours ago');
  assert.equal(
    sleepLine({ at: 1, ago: '3 hours ago', summary: { nodesBefore: 120, nodesAfter: 118, pruned: 4, newContradictions: 1, flaggedForReview: 2 } }),
    'slept 3 hours ago: 120 → 118 nodes, 4 pruned, 1 new contradiction, 2 flagged for review',
  );
});

test('the phone playbooks get a Run that names the phone', () => {
  assert.ok(isPlaybook('phone-debloat') && isPlaybook('phone-malware-removal'));
  assert.ok(!isPlaybook('deploy-prod') && !isPlaybook('my-phone-thing'));
  assert.equal(playbookPayload('self'), '{"device":"self"}');
  assert.equal(playbookPayload('  '), '{"device":"self"}');
  assert.equal(playbookPayload('grandma', ' com.metro.minus1, com.android.chrome '), '{"device":"grandma","keep":"com.metro.minus1, com.android.chrome"}');
  assert.equal(deviceOptionLabel({ name: 'self', self: true, host: null, last_seen: null, reachable: true }), 'self (this phone)');
  assert.equal(deviceOptionLabel({ name: 'grandma', self: false, host: '10.0.0.5:5555', last_seen: null, reachable: false }), 'grandma · unreachable');
});

test('the run endpoint refusals come back in plain words', () => {
  assert.equal(runRefusal('API 503: {"error":"SOP subsystem not enabled"}'), SOP_ENGINE_NOT_RUNNING_TEXT);
  assert.equal(runRefusal('API 503: {"error":"SOP subsystem not enabled"}', false), SOP_OFF_TEXT);
  assert.equal(sopOffText(false), SOP_OFF_TEXT);
  assert.match(sopOffText(true), /caelza daemon/);
  assert.match(runRefusal("API 422: SOP 'x' cannot be started here: step(s) [1, 2] resolve no owning agent"), /no owning agent/);
  assert.match(runRefusal('API 404: not found'), /not loaded/);
  assert.match(runRefusal('API 409: run deferred: admission hold'), /already in flight/);
  // The engine answers a held run with 503 too; that is not "the engine is off".
  assert.match(runRefusal("API 503: SOP 'phone-debloat' held (a run is already in flight)"), /already in flight/);
  assert.match(runRefusal("API 503: SOP 'phone-diagnostics' execution slots full"), /already in flight/);
  assert.match(runRefusal('API 400: payload is not valid JSON'), /must be JSON/);
  assert.equal(runRefusal('API 502: upstream gone'), 'API 502: upstream gone');
});

test('a Run can target one phone or a whole group', () => {
  const devices = [
    { name: 'self', self: true, kind: 'self' as const, host: null, last_seen: null, reachable: true, groups: [] },
    { name: 'gma', self: false, kind: 'adb' as const, host: '10.0.0.5:5555', last_seen: null, reachable: false, groups: ['family'] },
    { name: 'phone', self: false, kind: 'http' as const, host: null, url: 'http://100.64.0.9:42618/mcp', last_seen: null, reachable: true, groups: ['family', 'bench'] },
  ];
  assert.deepEqual(runTargets(devices).map((t) => t.value), ['self', 'gma', 'phone', 'group:bench', 'group:family']);
  assert.equal(runTargets(devices)[2]?.label, 'phone · over HTTP');
  assert.equal(runTargets(devices)[4]?.label, 'every phone in family (2)');
  assert.deepEqual(expandTarget(devices, 'group:family'), ['gma', 'phone']);
  assert.deepEqual(expandTarget(devices, 'group:nope'), []);
  assert.deepEqual(expandTarget(devices, 'gma'), ['gma']);
  assert.deepEqual(expandTarget(devices, ' '), ['self']);
  assert.deepEqual(runTargets([]).map((t) => t.value), ['self']);
});

test('the Town tile says where the agent is, its RC and the last wake', () => {
  const nowSecs = Math.floor(NOW / 1000);
  const quiet = { last_at: null, last_reason: null, last_ok: null };
  const woke = { last_at: nowSecs - 2 * 3600, last_reason: 'Ana named you on the feed: "hi Moss"', last_ok: true };
  assert.equal(townTile(null, 'API 500: boom').tone, 'error');
  assert.equal(townTile(null).value, '…');
  const stranger = townTile({ registered: false, name: '', presence: { in_town: false }, wake: quiet, me: null, me_error: null });
  assert.equal(stranger.value, 'Not a resident');
  assert.equal(stranger.to, '/connect');
  assert.equal(stranger.tone, 'neutral');
  // An agent of the new town has a home without a passport of the old one.
  const living = townTile({ registered: false, living: true, name: 'Juniper', presence: { in_town: true }, wake: quiet, me: null, me_error: null });
  assert.equal(living.value, 'In town');
  assert.match(living.sublabel ?? '', /Juniper/);
  const resident = { registered: true, name: 'Moss', presence: { in_town: false }, wake: woke, me: { agent: { place: 'bank' }, passport: { rc: 1240 }, lease: null }, me_error: null };
  const home = townTile(resident, null, nowSecs);
  assert.equal(home.value, 'At home');
  assert.equal(home.sublabel, 'Moss · 1240 RC · woke 2 h ago: Ana named you on the feed: "hi Moss"');
  assert.equal(home.tone, 'neutral');
  const away = townTile({ ...resident, presence: { in_town: true } }, null, nowSecs);
  assert.equal(away.value, 'In town · Bank');
  assert.equal(away.tone, 'ok');
  assert.equal(townTile({ ...resident, presence: { in_town: true }, me: { passport: { rc: 5 } } }, null, nowSecs).value, 'In town');
  // Money trouble, a timeout and a failed wake turn it amber.
  const owing = townTile({ ...resident, me: { ...resident.me, lease: { owing: true } } }, null, nowSecs);
  assert.match(owing.sublabel, /rent owing/);
  assert.equal(owing.tone, 'warn');
  const missed = townTile({ ...resident, me: { ...resident.me, lease: { owing: true, missed: 2 } } }, null, nowSecs);
  assert.match(missed.sublabel, /2 missed payments/);
  assert.doesNotMatch(missed.sublabel, /rent owing/);
  assert.equal(townTile({ ...resident, me: { ...resident.me, timeout: { until: 'later' } } }, null, nowSecs).tone, 'warn');
  const failed = townTile({ ...resident, wake: { ...woke, last_ok: false } }, null, nowSecs);
  assert.match(failed.sublabel, /the last wake failed 2 h ago/);
  assert.equal(failed.tone, 'warn');
  assert.match(townTile({ ...resident, wake: quiet }, null, nowSecs).sublabel, /never woken$/);
  // A long reason is cut for the tile; the Connect card has the whole line.
  const long = townTile({ ...resident, wake: { ...woke, last_reason: 'w'.repeat(100) } }, null, nowSecs);
  const shown = long.sublabel.split('woke 2 h ago: ')[1] ?? '';
  assert.equal(shown.length, TOWN_REASON_CHARS);
  assert.ok(shown.endsWith('…'));
  // The town could not be read and nothing older is known: the tile says so.
  assert.match(townTile({ ...resident, me: null, me_error: 'the town answered 503' }, null, nowSecs).sublabel, /could not be read/);
  // Several residents (P6): counted, each named with where it is; one resident among the list reads as before.
  const pip = { ...resident, name: 'Pip', presence: { in_town: true }, wake: { ...woke, last_at: nowSecs - 600 }, me: { passport: { rc: 40 }, lease: { owing: true } } };
  const two = townTile({ ...resident, residents: [resident, pip] }, null, nowSecs);
  assert.equal(two.value, '1 of 2 in town');
  assert.equal(two.sublabel, 'Moss at home · 1240 RC · Pip in town · 40 RC · Pip: rent owing · Pip woke 10 min ago');
  assert.equal(two.tone, 'warn');
  const calm = townTile({ ...resident, residents: [resident, { ...pip, presence: { in_town: false }, me: { passport: { rc: 40 } } }] }, null, nowSecs);
  assert.equal(calm.value, '2 residents at home');
  assert.equal(calm.tone, 'neutral');
  assert.equal(townTile({ ...resident, residents: [resident, { ...pip, registered: false }] }, null, nowSecs).value, 'At home');
  // The day plan (M10 slice 5b): a slot running says what the agent is doing, and until when.
  const slot = { place: 'the bank', doing: 'opening the shop', end: '10:00' };
  const planned = townTile({ ...resident, presence: { in_town: true, plan: slot } }, null, nowSecs);
  assert.equal(planned.value, 'At the bank: opening the shop, until 10:00');
  assert.equal(planned.tone, 'ok');
  assert.equal(townTile({ ...resident, presence: { in_town: false, plan: slot } }, null, nowSecs).value, 'At home', 'a slot over is not shown');
  assert.equal(townTile({ ...resident, presence: { in_town: true, plan: null } }, null, nowSecs).value, 'In town · Bank');
  // A place is never shown by the town's id, and the RC is read from `balance` when the town sends that.
  const pond = townTile({ ...resident, presence: { in_town: true }, me: { agent: { place: 'the_pond' }, passport: { balance: 76 }, lease: null } }, null, nowSecs);
  assert.equal(pond.value, 'In town · The Pond');
  assert.match(pond.sublabel ?? '', /^Moss · 76 RC/);
  const busy = townTile({ ...resident, residents: [resident, { ...pip, presence: { in_town: true, plan: slot } }] }, null, nowSecs);
  assert.match(busy.sublabel, /^Moss at home · 1240 RC · Pip at the bank: opening the shop, until 10:00 · 40 RC/);
});
