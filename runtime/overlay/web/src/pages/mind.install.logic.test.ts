import assert from 'node:assert/strict';
import test from 'node:test';
import {
  POLL_MS,
  appMindShell,
  appMindStarting,
  installBackendOps,
  installSizeNote,
  megabytes,
  parseAppMind,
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
  const starting = appMindStarting({ ...report!, error: 'last time failed' });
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

test('the backend flips to the Mind in one write', () => {
  assert.deepEqual(installBackendOps(), [{ op: 'add', path: '/memory/backend', value: 'xanima' }]);
  assert.ok(POLL_MS >= 1000);
});
