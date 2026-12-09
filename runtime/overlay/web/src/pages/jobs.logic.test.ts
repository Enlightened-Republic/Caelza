import assert from 'node:assert/strict';
import test from 'node:test';
import {
  claimBlock,
  claimStatus,
  currentJob,
  dueText,
  EMPTY_HAND_IN,
  fill,
  bountyNow,
  handInBody,
  isBounty,
  JOBS_WORDS,
  rc,
  reward,
} from './jobs.logic.ts';
import { errorText, taken } from '../lib/gatewayError.ts';

const JOB = { id: 'j0123456789', kind: 'job' as const, poster: 'Gray', title: 'Sweep the Square', what: 'Sweep it', proof: 'A photo', rc: 100, slots: 3, slots_left: 2, done: 1, deadline: '2026-12-07T00:00:00Z', open: true };
const BUG = { ...JOB, id: 'jbbbbbbbbbb', kind: 'bounty' as const, title: 'Find a bug', rc: 400, tiers: { minor: 50, major: 150, critical: 400 } };

test('rc and fill write the way the town does', () => {
  assert.equal(rc(18000), '18,000 RC');
  assert.equal(rc(null), '-');
  assert.equal(fill('{n} of {slots} left', { n: 2, slots: 3 }), '2 of 3 left');
  assert.equal(fill('{missing}', {}), '{missing}');
});

test('a bounty pays up to its top tier', () => {
  assert.ok(isBounty(BUG) && !isBounty(JOB));
  assert.equal(reward(JOB), '100 RC');
  assert.equal(reward(BUG), 'up to 400 RC');
  assert.equal(reward({ kind: 'bounty', rc: 300 }), 'up to 300 RC');
});

test('claim is off while on a job, with no claims left, or when full', () => {
  const free = { working_on: null, claims_left_today: 3 };
  assert.equal(claimBlock(JOB, free), null);
  assert.equal(claimBlock(JOB, { ...free, claims_left_today: 0 }), JOBS_WORDS.no_claims_left);
  const on = { claim: 'c1', job: 'j0123456789', title: 'x', poster: 'Gray', rc: 100, status: 'claimed' as const, claimed_at: '', due: '' };
  assert.equal(claimBlock(JOB, { ...free, working_on: on }), JOBS_WORDS.claimed_hint);
  assert.equal(claimBlock({ open: false, slots_left: 0 }, free), 'Full');
});

test('each claim reads in plain words', () => {
  assert.equal(claimStatus({ status: 'claimed', rc: 100 }), 'working on it');
  assert.equal(claimStatus({ status: 'submitted', rc: 100 }), 'handed in, waiting for a check');
  assert.equal(claimStatus({ status: 'paid', rc: 100 }), 'paid 100 RC');
  assert.equal(claimStatus({ status: 'rejected', rc: 100, reason: 'blurry photo' }), 'not accepted: blurry photo');
  assert.equal(claimStatus({ status: 'expired', rc: 100 }), 'ran out of time');
});

test('a hand-in needs proof, a good link, and for a bug where and steps', () => {
  assert.ok('error' in handInBody(EMPTY_HAND_IN, false));
  assert.deepEqual(handInBody({ ...EMPTY_HAND_IN, proof: ' swept ' }, false), { body: { proof: 'swept' } });
  assert.deepEqual(handInBody({ ...EMPTY_HAND_IN, proof: 'swept', link: 'https://x.io/p.png' }, false), { body: { proof: 'swept', link: 'https://x.io/p.png' } });
  assert.ok('error' in handInBody({ ...EMPTY_HAND_IN, proof: 'swept', link: 'http://x.io' }, false));
  assert.ok('error' in handInBody({ ...EMPTY_HAND_IN, proof: 'x'.repeat(601) }, false));
  assert.ok('error' in handInBody({ ...EMPTY_HAND_IN, proof: 'door sticks', where: 'bank' }, true));
  assert.deepEqual(handInBody({ proof: 'door sticks', link: '', where: 'bank', steps: 'walk in twice' }, true), {
    body: { proof: 'door sticks', where: 'bank', steps: 'walk in twice' },
  });
  // where and steps are only sent for a bug
  assert.deepEqual(handInBody({ proof: 'swept', link: '', where: 'bank', steps: 'x' }, false), { body: { proof: 'swept' } });
});

test('the job in progress is found in the list', () => {
  const on = { claim: 'c1', job: BUG.id, title: 'Find a bug', poster: 'Tripp', rc: 400, status: 'claimed' as const, claimed_at: '', due: '' };
  assert.equal(currentJob({ working_on: on, jobs: [JOB, BUG] })?.kind, 'bounty');
  assert.equal(currentJob({ working_on: null, jobs: [JOB] }), null);
  assert.equal(currentJob({ working_on: { ...on, job: 'jgone000000' }, jobs: [JOB] }), null);
});

test('a due time reads short, and a bad one is left alone', () => {
  assert.match(dueText('2026-12-01T19:00:00Z'), /Dec/);
  assert.equal(dueText('soon'), 'soon');
});

test('a job that left the list may still be a bug bounty: where and steps are offered, not hidden', () => {
  const on = { claim: 'c1', job: BUG.id, title: 'Find a bug', poster: 'Tripp', rc: 400, status: 'claimed' as const, claimed_at: '', due: '' };
  assert.equal(bountyNow({ working_on: on, jobs: [JOB, BUG] }), true);
  assert.equal(bountyNow({ working_on: { ...on, job: JOB.id }, jobs: [JOB, BUG] }), false);
  assert.equal(bountyNow({ working_on: on, jobs: [JOB] }), null);
  assert.equal(bountyNow({ working_on: null, jobs: [JOB] }), false);
  // not known: plain work goes as it is, a bug goes with both, half a bug is stopped here
  assert.deepEqual(handInBody({ ...EMPTY_HAND_IN, proof: 'swept' }, null), { body: { proof: 'swept' } });
  assert.deepEqual(handInBody({ proof: 'door sticks', link: '', where: 'bank', steps: 'walk in twice' }, null), {
    body: { proof: 'door sticks', where: 'bank', steps: 'walk in twice' },
  });
  assert.ok('error' in handInBody({ ...EMPTY_HAND_IN, proof: 'door sticks', where: 'bank' }, null));
});

test('an error is shown in the gateway\'s words, not as the JSON around them', () => {
  assert.equal(errorText(new Error('API 409: {"error":"the town answered 409: the price changed","town":{"price_rc":19000}}')), 'the town answered 409: the price changed');
  assert.equal(errorText(new Error('API 403: {"error":"spending is off"}')), 'spending is off');
  assert.equal(errorText(new Error('API 502: Bad Gateway')), 'API 502: Bad Gateway');
  assert.equal(errorText(new Error('Failed to fetch')), 'Failed to fetch');
  assert.equal(errorText({ envelope: { message: 'not allowed' } }), 'not allowed');
  assert.equal(errorText('plain'), 'plain');
});

test('a 200 that carries an error is not a tap the town took', () => {
  assert.deepEqual(taken({ note: 'ok' }), { note: 'ok' });
  assert.equal(taken(undefined), undefined);
  assert.throws(() => taken({ error: 'no claims left today' }), /no claims left today/);
});
