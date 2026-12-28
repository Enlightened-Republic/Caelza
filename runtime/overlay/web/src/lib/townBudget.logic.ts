// What the town cards say about the monthly budget (pure, so node:test covers
// it). The budget is the number of times a month the agent may act in town on
// its own; each one is a run of its model, so 0 means off and stays off until
// the owner sets a number. These are the words for that, said once: the plain
// sentence for a budget of 0, a suggested budget worked out from the card's own
// arithmetic (never a price: the card does not know one), and what the day
// plan's empty state says so it cannot contradict the budget.

/** The one sentence for a budget of 0: the agent does nothing in town on its own. */
export function noBudgetLine(name: string, livesOn: boolean): string {
  const who = name.trim() || 'Your agent';
  return livesOn
    ? `${who} is kept in town, but does nothing there on its own until you set a monthly budget. The budget is 0, which means off.`
    : `${who} does not go to town on its own until you set a monthly budget. The budget is 0, which means off.`;
}

/** `every 4 hours`, `every hour`, `every 30 minutes`. */
export function paceWords(minutes: number): string {
  if (minutes === 60) return 'every hour';
  if (minutes % 60 === 0) return `every ${minutes / 60} hours`;
  return `every ${minutes} minutes`;
}

export interface BudgetSuggestion {
  /** The budget to set, in check-ins a month. */
  visits: number;
  /** The pace it is worked out for, in minutes. */
  every: number;
  /** What it means, in visits; no price. */
  line: string;
  /** The one-tap button. */
  button: string;
}

/**
 * A sensible budget: the month's check-ins at the slowest pace the card offers
 * (a few a day), over the hours the owner picked. `perWeek` and `perMonth` are
 * the card's own numbers for that pace; `daysOn` is how many days of the week
 * have hours (0 means every day, all day). Null when there is nothing to suggest.
 */
export function suggestBudget(perWeek: number, perMonth: number, daysOn: number, every: number, max = 1000): BudgetSuggestion | null {
  if (!Number.isFinite(perWeek) || !Number.isFinite(perMonth) || perWeek <= 0 || perMonth <= 0) return null;
  const visits = Math.min(max, Math.floor(perMonth));
  const days = daysOn > 0 ? Math.min(7, Math.floor(daysOn)) : 7;
  const perDay = Math.max(1, Math.round(perWeek / days));
  const often = perDay === 1 ? 'about once a day' : `about ${perDay} times a day`;
  const when = days < 7 ? `${often} on the days it has hours` : often;
  return {
    visits,
    every,
    line: `A budget of ${visits} lets it check in ${paceWords(every)}, ${when}. Each check-in is one run of your agent's model, the same one that answers your chats.`,
    button: `Set the budget to ${visits}`,
  };
}

/**
 * The day plan's empty state. It never promises a plan the settings rule out:
 * a budget of 0 turns the day plan off, an agent that lives in town checks in
 * instead of being asked for a plan, and a plan that does not run says so.
 */
export function emptyPlanLine(p: { budget: number; livesOn: boolean; runs: boolean }): string {
  if (p.budget <= 0) return 'No day plan: the budget is 0, which turns it off.';
  if (p.livesOn) return 'No plan for today. While your agent lives in town it checks in through its hours and is not asked to write one.';
  if (!p.runs) return 'No plan for today. The day plan needs hours on at least one day and "Let the town wake your agent" on.';
  return 'No plan for today yet. On its first hour your agent is asked to write one.';
}

/** What is used of the budget: `3 of 60 used this month, 57 left.`; with a budget of 0 there is nothing to count. */
export function usedLine(used: number, budget: number, left: number): string {
  if (budget <= 0) return used > 0 ? `${used} used this month. The budget is 0 now, so nothing more runs.` : 'Nothing used this month.';
  return `${used} of ${budget} used this month, ${left} left.`;
}
