import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  STAGES,
  STRING_KEYS,
  effectiveReport,
  isBack,
  isOldVersion,
  manualLineKey,
  offerButton,
  parseShellStatus,
  percent,
  phaseAfterPoll,
  plainError,
  rawError,
  stageIndex,
  stageKey,
  shellUpdater,
  type UpdateReport,
} from './update.logic.ts';

const report = (over: Partial<UpdateReport> = {}): UpdateReport => ({
  supported: true,
  reason: '',
  current_version: '0.8.2',
  target_version: null,
  running: false,
  finished: false,
  ok: false,
  stage: '',
  detail: '',
  done: 0,
  total: 0,
  error: null,
  ...over,
});

test('the button shows only for a newer release on an install that can update itself', () => {
  assert.equal(offerButton(report(), true), true);
  assert.equal(offerButton(report(), false), false);
  assert.equal(offerButton(report({ supported: false, reason: 'Update now is for Windows.' }), true), false);
  assert.equal(offerButton(null, true), false);
});

test('every stage has words of its own, in order', () => {
  const keys = STAGES.map((s) => stageKey(s));
  assert.equal(new Set(keys).size, STAGES.length);
  assert.equal(stageKey('odd'), 'update_now.starting');
  assert.deepEqual(STAGES.map(stageIndex), [1, 2, 3, 4, 5]);
  assert.equal(stageIndex(''), 0);
});

test('download progress is a bounded percentage, or unknown', () => {
  assert.equal(percent(50, 200), 25);
  assert.equal(percent(300, 200), 100);
  assert.equal(percent(0, 0), null);
  assert.equal(percent(5, -1), null);
});

test('the phase follows the job, and Caelza going away mid-install is the restart', () => {
  assert.equal(phaseAfterPoll('working', report({ running: true, stage: 'download' }), false), 'working');
  assert.equal(phaseAfterPoll('working', report({ running: true, stage: 'restarting' }), false), 'restarting');
  assert.equal(phaseAfterPoll('working', null, true), 'restarting');
  assert.equal(phaseAfterPoll('idle', null, true), 'idle');
  assert.equal(phaseAfterPoll('working', report({ error: 'checksum mismatch' }), false), 'failed');
  assert.equal(phaseAfterPoll('back', report({ error: 'x' }), false), 'back');
  assert.equal(phaseAfterPoll('timeout', null, true), 'timeout');
});

test('Caelza is back when the new version answers', () => {
  assert.equal(isBack('0.9.0', '0.8.2', '0.9.0'), true);
  assert.equal(isBack('0.8.2', '0.8.2', '0.9.0'), false);
  assert.equal(isBack('v0.9.0', '0.8.2', 'v0.9.0'), true);
  assert.equal(isBack('0.9.1', '0.8.2', null), true);
  assert.equal(isBack('0.8.2', '0.8.2', null), false);
  assert.equal(isBack(undefined, '0.8.2', '0.9.0'), false);
});

test('failures are told in plain words, with the gateway message kept as the detail', () => {
  const cases: [string, string][] = [
    ['the download does not match the release\'s checksum (expected a, got b)', 'update_now.err_checksum'],
    ['could not reach https://api.github.com/x: dns error', 'update_now.err_network'],
    ['https://api.github.com/x answered 503 Service Unavailable', 'update_now.err_network'],
    ['Caelza 0.9.0 is already up to date (the release is v0.9.0)', 'update_now.err_up_to_date'],
    ['an update is already running', 'update_now.err_busy'],
    ['release v0.9.0 has no Caelza-Setup.exe', 'update_now.err_missing'],
    ['Update now is for Windows. Here, update with the release page.', 'update_now.err_unsupported'],
    ['This copy of Caelza was not installed with Caelza-Setup.exe, so it cannot update itself.', 'update_now.err_unsupported'],
    ['The Caelza app updates itself: tap Update now in the app.', 'update_now.err_unsupported'],
    ['In Termux, update by running the same install line again (it is on the release page).', 'update_now.err_unsupported'],
    ['Android needs your OK first: on the screen that opened, turn on Allow from this source for Caelza, then come back.', 'update_now.err_allow'],
    ['Update cancelled.', 'update_now.err_cancelled'],
    ['Caelza is already up to date.', 'update_now.err_up_to_date'],
    ['The update did not happen and nothing was changed: Unable to resolve host "api.github.com"', 'update_now.err_network'],
    ['The update did not happen and nothing was changed: HTTP 502 for https://api.github.com/x', 'update_now.err_network'],
    ['something odd', 'update_now.err_other'],
  ];
  for (const [raw, key] of cases) {
    assert.deepEqual(plainError(raw), { key, detail: raw }, raw);
  }
  assert.equal(rawError(new Error('{"error":"an update is already running"}')), 'an update is already running');
  assert.equal(rawError(new Error('plain')), 'plain');
  assert.equal(rawError('x'), 'x');
});

test('every string the button uses is in the English table', () => {
  const i18n = readFileSync(new URL('./i18n.ts', import.meta.url), 'utf8');
  const en = i18n.slice(i18n.indexOf('  en: {'));
  for (const key of [...STRING_KEYS, ...STAGES.map((s) => stageKey(s))]) {
    assert.ok(en.includes(`'${key}':`), key);
  }
});

test('the old version answering again is the installer having failed, not the update', () => {
  assert.equal(isOldVersion('0.8.2', '0.8.2', '0.8.3'), true);
  assert.equal(isOldVersion('v0.8.2', '0.8.2', 'v0.8.3'), true);
  assert.equal(isOldVersion('0.8.3', '0.8.2', '0.8.3'), false);
  assert.equal(isOldVersion('0.8.3', '0.8.2', null), false);
  assert.equal(isOldVersion('', '0.8.2', '0.8.3'), false);
  assert.equal(isOldVersion('0.8.2', '', '0.8.3'), false);
});

test('inside the phone app the app runs the button, even where the gateway says it cannot', () => {
  const gw = report({ supported: false, reason: 'The Caelza app updates itself: tap Update now in the app.', via: 'app' });
  const r = effectiveReport(gw, true)!;
  assert.equal(r.supported, true);
  assert.equal(r.via, 'app');
  assert.equal(r.reason, '');
  assert.equal(r.current_version, '0.8.2');
  assert.equal(offerButton(r, true), true);
  // An older gateway without /api/update: the app still updates.
  assert.equal(effectiveReport(null, true)?.supported, true);
  // Outside the app the gateway's answer stands.
  assert.equal(effectiveReport(gw, false), gw);
});

test('the app bridge is used only when it can update and say where it is', () => {
  const fn = () => '';
  assert.ok(shellUpdater({ caelzaShell: { updateApp: fn, updateStatus: fn } }));
  // An older app's bridge (layout and setup only): no button through it.
  assert.equal(shellUpdater({ caelzaShell: { setLayout: fn } }), null);
  assert.equal(shellUpdater({}), null);
  assert.equal(shellUpdater(undefined), null);
});

test("the app's job reads like the gateway's", () => {
  const r = parseShellStatus(JSON.stringify({ running: true, stage: 'download', current_version: '0.8.9', target_version: '0.9.0', error: null }))!;
  assert.equal(r.via, 'app');
  assert.equal(r.supported, true);
  assert.equal(phaseAfterPoll('working', r, false), 'working');
  assert.equal(phaseAfterPoll('working', parseShellStatus(JSON.stringify({ running: true, stage: 'restarting' })), false), 'restarting');
  assert.equal(phaseAfterPoll('working', parseShellStatus(JSON.stringify({ running: false, stage: 'install', error: 'Update cancelled.' })), false), 'failed');
  assert.equal(parseShellStatus('not json'), null);
  assert.equal(parseShellStatus(''), null);
  assert.equal(parseShellStatus(undefined), null);
  assert.equal(parseShellStatus('{"no":"stage"}'), null);
});

test("the app's steps say what the phone does; the PC keeps the installer's words", () => {
  assert.equal(stageKey('download', 'app'), 'update_now.app_stage_download');
  assert.equal(stageKey('install', 'app'), 'update_now.app_stage_install');
  assert.equal(stageKey('restarting', 'app'), 'update_now.app_stage_restarting');
  assert.equal(stageKey('verify', 'app'), 'update_now.stage_verify');
  assert.equal(stageKey('download', 'installer'), 'update_now.stage_download');
  assert.equal(stageKey('download'), 'update_now.stage_download');
});

test("where nothing here can update, the words are plain and never upstream's disabled line", () => {
  assert.deepEqual(manualLineKey(report({ supported: false, reason: 'In Termux, update by running the same install line again.' })), {
    key: '',
    text: 'In Termux, update by running the same install line again.',
  });
  assert.deepEqual(manualLineKey(report({ supported: false, reason: '' })), { key: 'update_now.manual', text: '' });
  assert.deepEqual(manualLineKey(null), { key: 'update_now.manual', text: '' });
  // The built dialog (upstream's UpgradeDialog after the patches) no longer shows the upstream line.
  const dialog = readFileSync(new URL('../components/UpgradeDialog.tsx', import.meta.url), 'utf8');
  assert.ok(!dialog.includes("t('upgrade.disabled')"), 'the dialog must not show upstream\'s disabled line');
  assert.ok(dialog.includes('<UpdateManualLine u={update} />'), 'the dialog says how to update in plain words');
});
