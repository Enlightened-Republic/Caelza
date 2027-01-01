import assert from 'node:assert/strict';
import { test } from 'node:test';

import { diaryTeaser, meters, moodLine, outingReason, placeTitle, skyAt, wakeReply, wantLine } from './pet.logic.ts';

const inner = {
  on: true,
  mood: { rung: 'good', label: 'Good', heading: 'happy' },
  needs: [{ need: 'fun', level: 0.2 }, { need: 'social', level: 0.991 }, { need: 'rest', level: 0.5 }, { need: 'new-one', level: 1 }],
  want: { what: 'Go  dancing', why: 'fun' },
};

test("the meters are the Mind's needs in order, and the turns left when there is a budget", () => {
  assert.deepEqual(
    meters(inner, { visits_month: 60, left: 15 }).map((m) => [m.label, m.percent, m.word]),
    [['Company', 99, 'full'], ['Fun', 20, 'low'], ['Rest', 50, 'okay'], ['Turns left', 25, 'low']],
  );
  assert.deepEqual(meters(null), []);
  assert.deepEqual(meters({ on: false }, { visits_month: 0, left: 0 }), []);
});

test('the mood says where it is going, and nothing when the Mind is silent', () => {
  assert.equal(moodLine(inner)?.line, 'In good spirits, and getting brighter');
  assert.equal(moodLine({ on: true, mood: { rung: 'okay', label: '', heading: 'okay' } })?.line, 'Doing okay');
  assert.equal(moodLine({ on: true, mood: { rung: 'happy', label: '', heading: 'good' } })?.line, 'Happy, and winding down');
  assert.equal(moodLine({ on: true, mood: { rung: 'unheard-of', label: '', heading: null } }), null);
  assert.equal(moodLine(null), null);
});

test('the bubble holds one want, cut when it is long', () => {
  assert.equal(wantLine(inner), 'Go dancing');
  assert.equal(wantLine({ on: true, want: null }), null);
  assert.equal(wantLine({ on: true, want: { what: 'x'.repeat(200), why: null } })?.length, 120);
});

test('the place comes from the town, whatever line it is on', () => {
  assert.equal(placeTitle('You are in City Hall. It is morning.\nNear you: Bo'), 'In City Hall');
  assert.equal(placeTitle('It is dark.\nYou are at the park, by the pond.'), 'At the park, by the pond');
  assert.equal(placeTitle(null), null);
});

test('the sky follows the clock', () => {
  assert.deepEqual([4, 5, 9, 17, 21].map(skyAt), ['night', 'morning', 'day', 'evening', 'night']);
});

test('an outing is a suggestion, and an empty one is not sent', () => {
  assert.match(outingReason(' the \n park ') ?? '', /^they suggest an outing to the park\. It is only an idea/);
  assert.equal(outingReason('  '), null);
  assert.ok((outingReason('x'.repeat(900)) ?? '').length < 400, 'the gateway keeps 400');
});

test('what it answers, and its diary, read well', () => {
  assert.equal(wakeReply('Juniper', 'NO_REPLY'), 'Juniper heard you.');
  assert.equal(wakeReply('Juniper', ' I went. '), 'I went.');
  assert.equal(diaryTeaser('Short.'), 'Short.');
  const long = diaryTeaser('word '.repeat(100));
  assert.ok(long.length <= 221 && long.endsWith('word…'));
});
