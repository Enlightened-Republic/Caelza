import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  STAGES,
  STRING_KEYS,
  isBack,
  isOldVersion,
  offerButton,
  percent,
  phaseAfterPoll,
  plainError,
  rawError,
  stageIndex,
  stageKey,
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
  const keys = STAGES.map(stageKey);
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
  for (const key of [...STRING_KEYS, ...STAGES.map(stageKey)]) {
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
