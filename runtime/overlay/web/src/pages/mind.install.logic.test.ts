import assert from 'node:assert/strict';
import test from 'node:test';
import {
  POLL_MS,
  appMindShell,
  appMindStarting,
  installBackendOps,
  installSizeNote,
  agentLabel,
  megabytes,
  moveGoesOn,
  moveNote,
  moveOutcome,
  moveRemaining,
  moveRows,
  parseAppMind,
  type MindMove,
  type MindMoveAgent,
  percent,
  stageLabel,
} from './mind.install.logic.ts';

test('every stage has words of its own', () => {
  for (const stage of ['release', 'node', 'install', 'launcher', 'tokens', 'config', 'start', 'startup', 'done']) {
    const label = stageLabel(stage);
    assert.ok(label.length > 2 && label !== stage, stage);
  }
  assert.equal(stageLabel('odd'), 'Odd');
  assert.equal(stageLabel(''), 'Working');
});

test('progress is a bounded percentage, or unknown', () => {
  assert.equal(percent(50, 200), 25);
  assert.equal(percent(300, 200), 100);
  assert.equal(percent(0, 0), null);
  assert.equal(percent(10, -1), null);
});

test('sizes read like a download dialog', () => {
  assert.equal(megabytes(31 * 1024 * 1024), '31 MB');
  assert.equal(megabytes(1.26 * 1024 * 1024), '1.3 MB');
});

test('inside the app the shell answers for the install, in the gateway\'s shape', () => {
  // A browser on a PC, and an app built without the Mind (its bridge has no mind methods): the gateway answers.
  assert.equal(appMindShell(undefined), null);
  assert.equal(appMindShell({}), null);
  assert.equal(appMindShell({ caelzaShell: { updateApp: () => undefined } }), null);
  const calls: string[] = [];
  const shell = appMindShell({
    caelzaShell: { mindInstall: () => calls.push('install'), mindStatus: () => '{"can_install":true,"via":"app","running":false,"log":["a"]}' },
  });
  assert.ok(shell);
  shell.mindInstall();
  assert.deepEqual(calls, ['install']);

  type Report = { can_install: boolean; running: boolean; log: string[]; via?: string; stage?: string; error?: string | null };
  const report = parseAppMind<Report>(shell.mindStatus());
  assert.deepEqual(report, { can_install: true, via: 'app', running: false, log: ['a'] });
  // The switch is off in this build (an empty answer), or the answer is not a report: the page keeps the gateway's word.
  assert.equal(parseAppMind(''), null);
  assert.equal(parseAppMind('   '), null);
  assert.equal(parseAppMind(undefined), null);
  assert.equal(parseAppMind('not json'), null);
  assert.equal(parseAppMind('{"running":true}'), null);
  assert.deepEqual(parseAppMind<Report>('{"can_install":true}'), { can_install: true, running: false, log: [] });

  // Asking starts the job a moment later on the app's side: the page polls from a report that already runs.
  // (assert.deepEqual above narrowed `report` to the literal it was compared with)
  const starting = appMindStarting<Report>({ ...report!, error: 'last time failed' });
  assert.equal(starting.running, true);
  assert.equal(starting.stage, 'release');
  assert.equal(starting.error, null);
  assert.equal(starting.via, 'app');
});

test('the card says what the download costs on each kind of device', () => {
  assert.match(installSizeNote('app'), /35 MB/);
  assert.match(installSizeNote('app'), /on the phone/);
  assert.match(installSizeNote(undefined), /60 MB once/);
});

function agentMove(over: Partial<MindMoveAgent>): MindMoveAgent {
  return {
    agent: 'lio',
    source_backend: 'sqlite',
    found: 0,
    moved: 0,
    skipped: 0,
    failed: 0,
    remaining: 0,
    tried_now: 0,
    moved_now: 0,
    done: true,
    read_only: false,
    stopped: null,
    errors: [],
    finished_at: null,
    ...over,
  };
}

function move(agents: MindMoveAgent[], over: Partial<MindMove> = {}): MindMove {
  const sum = (f: (a: MindMoveAgent) => number) => agents.reduce((n, a) => n + f(a), 0);
  return {
    agents,
    marker: 'moved:device-memory',
    found: sum((a) => a.found),
    moved: sum((a) => a.moved),
    skipped: sum((a) => a.skipped),
    failed: sum((a) => a.failed),
    remaining: sum((a) => a.remaining),
    tried_now: sum((a) => a.tried_now),
    moved_now: sum((a) => a.moved_now),
    done: agents.every((a) => a.done),
    ...over,
  };
}

test('the mover is called until it is done or a call moves nothing', () => {
  const going = move([agentMove({ found: 500, moved: 200, remaining: 300, moved_now: 200, done: false })]);
  assert.equal(moveGoesOn(going, 1), true);
  assert.equal(moveGoesOn(going, 100), false, 'a tap never loops for ever');
  // Done: stop. Not done but the last call moved nothing (the Mind refuses what is left): stop, and say so.
  assert.equal(moveGoesOn(move([agentMove({ found: 5, moved: 5 })]), 1), false);
  assert.equal(moveGoesOn(move([agentMove({ found: 5, moved: 2, remaining: 3, failed: 3, done: false })]), 1), false);
});

test('the page says what came along, what did not, and whose brain takes none', () => {
  assert.equal(moveNote(null), '');
  assert.equal(moveNote(move([agentMove({})])), '', 'nothing to move, nothing to say');
  assert.equal(moveNote(move([agentMove({ found: 135, moved: 135 })])), "135 memories came along from this device's own memory.");
  assert.equal(moveNote(move([agentMove({ found: 1, moved: 1 })])), "1 memory came along from this device's own memory.");

  const partial = move([agentMove({ found: 135, moved: 130, skipped: 2, failed: 3, remaining: 3, done: false })]);
  const said = moveNote(partial);
  assert.match(said, /^130 of 135 memories came along/);
  assert.match(said, /2 had nothing in them to move\./);
  assert.match(said, /3 could not be moved yet/);
  assert.match(said, /nothing is lost: the old memory is still there/);
  assert.equal(moveRemaining(partial), 3);

  // Cael's brain is read-only: his entries are not counted as left to move, and the page says where they are.
  const two = move([
    agentMove({ found: 135, moved: 135 }),
    agentMove({ agent: 'cael', found: 490, remaining: 490, read_only: true, stopped: 'read-only' }),
  ]);
  assert.equal(moveRemaining(two), 0);
  assert.equal(moveRemaining(null), 0);
  assert.match(moveNote(two), /^135 memories came along from this device's own memory\. Cael's brain is read-only, so its 490 memories stayed where they are\.$/);

  // An agent whose own memory could not be read is said by name.
  const unreadable = move([agentMove({ agent: 'lio', stopped: "opening lio's own memory (sqlite): locked", done: false })]);
  assert.match(moveNote(unreadable), /^Lio: opening lio's own memory/);
  assert.match(moveNote(unreadable, { lio: 'Lio Starlight' }), /^Lio Starlight: opening/);
});

test('an agent is called by its name, never by a bare alias', () => {
  assert.equal(agentLabel('Lio', 'main'), 'Lio');
  // Not named yet (the name lookup answers the alias): the alias with a capital.
  assert.equal(agentLabel('main', 'main'), 'Main');
  assert.equal(agentLabel(undefined, 'cael'), 'Cael');
  assert.equal(agentLabel('  ', 'cael'), 'Cael');
  assert.equal(agentLabel(null, ''), 'Your agent');
});

test('the move card says each agent on its own line, with its count and its reason', () => {
  // The first phone test showed one number for everybody ("635 memories"): Lio's 143 and Cael's 492.
  const before = move([
    agentMove({ agent: 'cael', found: 492, remaining: 492, read_only: true, done: true, stopped: 'read-only' }),
    agentMove({ agent: 'main', found: 143, remaining: 143, done: false }),
  ]);
  const rows = moveRows(before, { main: 'Lio', cael: 'Cael' });
  assert.deepEqual(rows.map((r) => [r.label, r.tone, r.left]), [['Cael', 'neutral', 0], ['Lio', 'warn', 143]]);
  assert.equal(rows[0]!.text, "492 memories not moved. Cael's brain in the Mind is read-only, so they stay in this device's own memory.");
  assert.equal(rows[1]!.text, '143 memories from before the Mind have not come along yet.');
  assert.ok(!rows.some((r) => r.text.includes('635')), 'no lump sum over agents');

  // Cael given a key that can write: his manual is offered like anything else, and then it is all there.
  const writable = move([agentMove({ agent: 'cael', found: 492, remaining: 492, done: false }), agentMove({ agent: 'main', found: 143, moved: 143 })]);
  assert.deepEqual(moveRows(writable, { main: 'Lio' }).map((r) => r.text), [
    '492 memories from before the Mind have not come along yet.',
    'all 143 memories came along.',
  ]);
  assert.equal(moveRemaining(writable), 492);

  // Part-way, with the reason; skipped ones said; an agent with nothing has no row; an unreadable store is said.
  const mixed = move([
    agentMove({ agent: 'a', found: 10, moved: 6, remaining: 4, failed: 4, done: false }),
    agentMove({ agent: 'b', found: 3, moved: 2, skipped: 1 }),
    agentMove({ agent: 'c' }),
    agentMove({ agent: 'd', stopped: "opening d's own memory (sqlite): locked", done: false }),
    agentMove({ agent: 'e', found: 5, remaining: 5, done: false, stopped: 'The memory service did not accept the key.' }),
    agentMove({ agent: 'f', found: 1, remaining: 1, read_only: true }),
  ]);
  assert.deepEqual(moveRows(mixed).map((r) => `${r.label}: ${r.text}`), [
    'A: 6 of 10 memories came along; 4 still to move. 4 were refused by the Mind and will be tried again.',
    'B: all 2 memories came along. 1 had nothing in it to move.',
    "D: opening d's own memory (sqlite): locked",
    'E: 5 memories from before the Mind have not come along yet. The memory service did not accept the key.',
    "F: 1 memory not moved. F's brain in the Mind is read-only, so it stays in this device's own memory.",
  ]);
  assert.deepEqual(moveRows(null), []);
});

test('every tap on Move them answers: what moved, or why nothing did', () => {
  // The first phone test: the Mind refused the key and the tap showed nothing at all.
  const refusedAll = move([agentMove({ agent: 'main', found: 143, remaining: 143, done: false, stopped: 'The memory service did not accept the key.' })]);
  assert.deepEqual(moveOutcome(refusedAll), {
    text: 'Nothing could be moved just now, and nothing was lost. The memory service did not accept the key.',
    tone: 'warn',
  });
  const refusedSome = move([agentMove({ agent: 'main', found: 5, remaining: 5, failed: 5, done: false })]);
  assert.match(moveOutcome(refusedSome).text, /^Nothing could be moved just now, and nothing was lost\. The Mind refused what is left/);
  const all = move([agentMove({ agent: 'main', found: 143, moved: 143, moved_now: 143 })]);
  assert.deepEqual(moveOutcome(all), { text: 'Done: 143 memories moved just now. Nothing is left to move.', tone: 'ok' });
  assert.deepEqual(moveOutcome(move([agentMove({ agent: 'main', found: 143, moved: 143 })])), { text: 'Nothing is left to move.', tone: 'ok' });
  const some = move([agentMove({ agent: 'main', found: 300, moved: 200, remaining: 100, moved_now: 200, done: false })]);
  assert.deepEqual(moveOutcome(some), { text: '200 memories moved just now; 100 still to move.', tone: 'warn' });
  // A read-only brain's memories are not "left": the tap is done when the others are.
  const withReader = move([agentMove({ agent: 'cael', found: 492, remaining: 492, read_only: true }), agentMove({ agent: 'main', found: 1, moved: 1, moved_now: 1 })]);
  assert.equal(moveOutcome(withReader).text, 'Done: 1 memory moved just now. Nothing is left to move.');
});

test('the backend flips to the Mind in one write', () => {
  assert.deepEqual(installBackendOps(), [{ op: 'add', path: '/memory/backend', value: 'xanima' }]);
  assert.ok(POLL_MS >= 1000);
});
