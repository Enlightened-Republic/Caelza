import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canConfirm, cancelled, confirmed, createAskQueue } from './ask.logic.ts';

test('a confirm answers yes on the button and no on cancel', async () => {
  const q = createAskQueue();
  const yes = q.ask({ kind: 'confirm', title: 'Buy?' });
  const head = q.current();
  assert.ok(head);
  assert.equal(head.request.title, 'Buy?');
  q.answer(head.id, confirmed(head.request, ''));
  assert.equal(await yes, true);
  assert.equal(q.current(), null);

  const no = q.ask({ kind: 'confirm', title: 'Drop?', danger: true });
  const h2 = q.current();
  assert.ok(h2);
  q.answer(h2.id, cancelled(h2.request));
  assert.equal(await no, false);
});

test('a text answers the trimmed text, null on cancel, and needs text by default', async () => {
  const q = createAskQueue();
  const req = { kind: 'text' as const, title: 'Why?' };
  assert.equal(canConfirm(req, '   '), false);
  assert.equal(canConfirm(req, ' spam '), true);
  assert.equal(confirmed(req, '  '), null);
  assert.equal(confirmed(req, ' spam '), 'spam');
  assert.equal(canConfirm({ ...req, required: false }, ''), true);
  assert.equal(confirmed({ ...req, required: false }, ''), '');
  assert.equal(cancelled(req), null);

  const p = q.ask(req);
  const head = q.current();
  assert.ok(head);
  q.answer(head.id, confirmed(head.request, ' it is spam '));
  assert.equal(await p, 'it is spam');
});

test('questions wait their turn, and a stale answer (a double tap) does nothing', async () => {
  const q = createAskQueue();
  let heard = 0;
  const off = q.subscribe(() => heard++);
  const a = q.ask({ kind: 'confirm', title: 'A' });
  const b = q.ask({ kind: 'confirm', title: 'B' });
  assert.equal(q.size(), 2);
  const first = q.current();
  assert.ok(first);
  assert.equal(first.request.title, 'A');
  assert.equal(q.current(), first, 'the same snapshot until something changes');
  q.answer(first.id, true);
  q.answer(first.id, false);
  const second = q.current();
  assert.ok(second);
  assert.equal(second.request.title, 'B');
  q.answer(second.id, false);
  assert.equal(await a, true);
  assert.equal(await b, false);
  assert.equal(heard, 3);
  off();
  q.ask({ kind: 'confirm', title: 'C' });
  assert.equal(heard, 3, 'unsubscribed');
});

test('clear cancels everything waiting', async () => {
  const q = createAskQueue();
  const a = q.ask({ kind: 'confirm', title: 'A' });
  const b = q.ask({ kind: 'text', title: 'B' });
  q.clear();
  assert.equal(await a, false);
  assert.equal(await b, null);
  assert.equal(q.current(), null);
});
