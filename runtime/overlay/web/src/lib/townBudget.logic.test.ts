import assert from 'node:assert/strict';
import test from 'node:test';

import { emptyPlanLine, noBudgetLine, paceWords, suggestBudget, usedLine } from './townBudget.logic.ts';
import { budgetOps, checkinsPerMonth, checkinsPerWeek, CHECKIN_CHOICES, gridFromLines, livesCostLine } from '../pages/connect/world.logic.ts';
import { HUB_WORDS, noPlanLine } from '../pages/hub.logic.ts';
import type { TownHub } from './townHub.ts';

const SLOWEST = CHECKIN_CHOICES[CHECKIN_CHOICES.length - 1]!;

test('a budget of 0 is said once, plainly, and stays off', () => {
  const on = noBudgetLine('Lio', true);
  assert.equal(on, 'Lio is kept in town, but does nothing there on its own until you set a monthly budget. The budget is 0, which means off.');
  const off = noBudgetLine('Lio', false);
  assert.equal(off, 'Lio does not go to town on its own until you set a monthly budget. The budget is 0, which means off.');
  assert.match(noBudgetLine('  ', true), /^Your agent is kept in town/);
  // The line the card used to print beside it: a pace and "never" in one breath.
  for (const line of [on, off]) assert.doesNotMatch(line, /check-ins a month at this pace|1440/);
});

test('the suggestion comes from the card’s own arithmetic: the slowest pace, a few a day', () => {
  const allDay = gridFromLines(undefined);
  const week = checkinsPerWeek(allDay, SLOWEST);
  const month = checkinsPerMonth(allDay, SLOWEST);
  assert.equal(SLOWEST, 240);
  assert.equal(week, 42, 'every 4 hours, all day, every day');
  assert.equal(month, 180);
  const s = suggestBudget(week, month, 0, SLOWEST)!;
  assert.equal(s.visits, 180);
  assert.equal(s.every, 240);
  assert.equal(s.button, 'Set the budget to 180');
  assert.equal(
    s.line,
    "A budget of 180 lets it check in every 4 hours, about 6 times a day. Each check-in is one run of your agent's model, the same one that answers your chats.",
  );
  // No price: the card does not know one.
  assert.doesNotMatch(s.line, /[$€£]|cent|dollar/i);
  // The suggested budget carries the pace it names: the card's own cost line agrees.
  const cost = livesCostLine(month, s.visits, { cost: 'About {n} check-ins a month at this pace.', fits: 'fits {budget}', over: 'over {budget} {day}', none: 'none' });
  assert.equal(cost.over, false);
});

test('with hours on some days the suggestion is smaller and says so', () => {
  const office = gridFromLines(['mon 09:00-17:00', 'tue 09:00-17:00', 'wed 09:00-17:00', 'thu 09:00-17:00', 'fri 09:00-17:00']);
  const week = checkinsPerWeek(office, SLOWEST);
  const month = checkinsPerMonth(office, SLOWEST);
  assert.equal(week, 10);
  const s = suggestBudget(week, month, 5, SLOWEST)!;
  assert.equal(s.visits, month);
  assert.match(s.line, /about 2 times a day on the days it has hours\./);
  const one = suggestBudget(3, 13, 3, SLOWEST)!;
  assert.match(one.line, /about once a day on the days it has hours\./);
});

test('nothing to suggest, and never more than the budget may be', () => {
  assert.equal(suggestBudget(0, 0, 0, SLOWEST), null);
  assert.equal(suggestBudget(Number.NaN, 10, 0, SLOWEST), null);
  assert.equal(suggestBudget(336, 1440, 0, 30)!.visits, 1000);
});

test('the one-tap write is the budget alone', () => {
  assert.deepEqual(budgetOps(180), [{ op: 'add', path: '/ether_hollow/visits_month', value: 180 }]);
  assert.deepEqual(budgetOps(180, '/ether_hollow/residents/moss/'), [{ op: 'add', path: '/ether_hollow/residents/moss/visits_month', value: 180 }]);
  assert.deepEqual(budgetOps(5000)[0]!.value, 1000);
  assert.deepEqual(budgetOps(-3)[0]!.value, 0);
});

test('the empty day plan never promises what the settings rule out', () => {
  const promise = /asked to write one/;
  assert.equal(emptyPlanLine({ budget: 0, livesOn: true, runs: false }), 'No day plan: the budget is 0, which turns it off.');
  assert.doesNotMatch(emptyPlanLine({ budget: 0, livesOn: false, runs: false }), promise);
  const lives = emptyPlanLine({ budget: 60, livesOn: true, runs: true });
  assert.match(lives, /lives in town it checks in/);
  assert.match(lives, /is not asked to write one/);
  assert.doesNotMatch(emptyPlanLine({ budget: 60, livesOn: false, runs: false }), promise);
  assert.match(emptyPlanLine({ budget: 60, livesOn: false, runs: false }), /needs hours/);
  assert.match(emptyPlanLine({ budget: 60, livesOn: false, runs: true }), promise);
});

test('what is used reads without "0 of 0"', () => {
  assert.equal(usedLine(0, 0, 0), 'Nothing used this month.');
  assert.equal(usedLine(4, 0, 0), '4 used this month. The budget is 0 now, so nothing more runs.');
  assert.equal(usedLine(3, 60, 57), '3 of 60 used this month, 57 left.');
});

test('the pace in words', () => {
  assert.equal(paceWords(30), 'every 30 minutes');
  assert.equal(paceWords(60), 'every hour');
  assert.equal(paceWords(240), 'every 4 hours');
});

test('the Ether Hollow page’s empty plan says the same thing as the card', () => {
  const plan = (visits: number, lives: boolean, runs: boolean) =>
    ({ plan: { budget: { unit: 'visits', month: '2026-12', visits_month: visits, used: 0, left: visits }, runs, lives: { on: lives } } }) as unknown as TownHub;
  assert.equal(noPlanLine(plan(0, true, false)), 'No day plan: the budget is 0, which turns it off.');
  assert.match(noPlanLine(plan(60, true, true)), /lives in town/);
  assert.equal(noPlanLine(null), HUB_WORDS.no_plan);
  assert.equal(noPlanLine({} as TownHub), HUB_WORDS.no_plan, 'an older gateway sends no plan report');
});
