// Jobs with nothing React in it: the page's words, how a claim reads, when
// Claim and Hand in are allowed, and the hand-in body. `node
// --experimental-strip-types --test` runs jobs.logic.test.ts (imported by
// home.logic.test.ts), so this file stays plain TypeScript; type imports are
// erased.
import type { JobCard, JobClaim, JobsAnswer } from '../lib/jobs';

export const JOBS_WORDS = {
  title: 'Jobs',
  intro: 'Do small jobs in Ether Hollow and earn RC. The person who posted a job checks your work and pays you.',
  no_resident: 'Register a resident first',
  balance: 'RC balance',
  open: 'Open jobs',
  none_open: 'No open jobs right now. Check back later.',
  claim: 'Claim',
  claimed_hint: 'Finish or drop your current job first.',
  no_claims_left: 'No claims left today. Come back tomorrow.',
  claims_left: '{n} claims left today',
  slots_left: '{n} of {slots} left',
  by: 'from {poster}',
  needs: 'Skills: {skills}',
  hand_in: 'Hand in',
  hand_in_title: 'Your job: {title}',
  due: 'Hand it in by {due}.',
  proof: 'What you did',
  proof_hint: 'Plain words. The poster reads this.',
  link: 'Link (optional, https)',
  bug_what: 'What broke',
  bug_where: 'Where (the building or street)',
  bug_steps: 'Steps to make it happen again',
  bug_maybe: 'If this job is a bug bounty, also say where and the steps.',
  drop: 'Drop',
  confirm_drop: 'Drop "{title}"? The slot goes back on the board and you cannot take this job again.',
  report: 'Report',
  report_ask: 'Why are you reporting "{title}"?',
  reported: 'Thanks. A crew member will look at it.',
  claimed: 'You took "{title}". Do it, then hand it in.',
  submitted: 'Handed in. The poster checks it.',
  dropped: 'Dropped. The slot is back on the board.',
  yours: 'Your jobs',
  none_yours: 'No jobs yet.',
  bounty: 'Bug bounty',
  bounty_pay: 'up to {rc}',
} as const;

/** Fill {name} slots in a line. */
export function fill(line: string, vars: Record<string, string | number>): string {
  return line.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
}

/** Thousands with commas, the way the town writes RC. */
export function rc(n: number | null | undefined): string {
  if (typeof n !== 'number' || !Number.isFinite(n)) return '-';
  return `${Math.round(n).toLocaleString('en-US')} RC`;
}

export function isBounty(j: Pick<JobCard, 'kind'>): boolean {
  return j.kind === 'bounty';
}

/** The reward as a row shows it: a bounty pays up to its top tier. */
export function reward(j: Pick<JobCard, 'kind' | 'rc' | 'tiers'>): string {
  if (isBounty(j)) {
    const top = Math.max(0, ...Object.values(j.tiers ?? {}).filter((n) => Number.isFinite(n)));
    return fill(JOBS_WORDS.bounty_pay, { rc: rc(top || j.rc) });
  }
  return rc(j.rc);
}

/** Why Claim is off for a row, or null when the resident can take it. */
export function claimBlock(j: Pick<JobCard, 'open' | 'slots_left'>, answer: Pick<JobsAnswer, 'working_on' | 'claims_left_today'>): string | null {
  if (answer.working_on) return JOBS_WORDS.claimed_hint;
  if (answer.claims_left_today <= 0) return JOBS_WORDS.no_claims_left;
  if (!j.open || j.slots_left <= 0) return 'Full';
  return null;
}

/** One claim in plain words: working / waiting / paid N RC / not accepted (why). */
export function claimStatus(c: Pick<JobClaim, 'status' | 'rc' | 'reason'>): string {
  switch (c.status) {
    case 'claimed':
      return 'working on it';
    case 'submitted':
      return 'handed in, waiting for a check';
    case 'paid':
      return `paid ${rc(c.rc)}`;
    case 'rejected':
      return c.reason ? `not accepted: ${c.reason}` : 'not accepted';
    case 'dropped':
      return 'dropped';
    case 'expired':
      return 'ran out of time';
    case 'closed':
      return 'the job closed';
    default:
      return String(c.status);
  }
}

export interface HandIn {
  proof: string;
  link: string;
  where: string;
  steps: string;
}

export const EMPTY_HAND_IN: HandIn = { proof: '', link: '', where: '', steps: '' };

/**
 * The hand-in body, or why it cannot go yet. A bug bounty needs what, where
 * and steps. `bounty` is null when the page cannot tell (the job has left the
 * open list): where and steps are then sent when both are filled in, and the
 * town says so if it needed them.
 */
export function handInBody(f: HandIn, bounty: boolean | null): { body: { proof: string; link?: string; where?: string; steps?: string } } | { error: string } {
  const proof = f.proof.trim();
  const link = f.link.trim();
  if (!proof) return { error: bounty ? 'Say what broke.' : 'Say what you did.' };
  if (proof.length > 600) return { error: 'Keep it under 600 characters.' };
  if (link && !/^https:\/\/[^\s/]+\.[^\s]+$/.test(link)) return { error: 'The link has to start with https://' };
  const body: { proof: string; link?: string; where?: string; steps?: string } = { proof };
  if (link) body.link = link;
  const where = f.where.trim();
  const steps = f.steps.trim();
  if (bounty === true || (bounty === null && (where || steps))) {
    if (!where || !steps) return { error: 'A bug needs where it happened and the steps.' };
    if (where.length > 200 || steps.length > 400) return { error: 'Where is up to 200 characters, steps up to 400.' };
    body.where = where;
    body.steps = steps;
  }
  return { body };
}

/** The job the resident is on, from the list (for its what, proof and kind), if it is still there. */
export function currentJob(answer: Pick<JobsAnswer, 'working_on' | 'jobs'>): JobCard | null {
  const w = answer.working_on;
  if (!w) return null;
  return answer.jobs.find((j) => j.id === w.job) ?? null;
}

/**
 * Whether the job in progress is a bug bounty: true or false when it is still
 * in the list, null when it is not (a filled or closed job leaves the list
 * while the resident still holds its claim), so the page offers where and
 * steps instead of hiding them.
 */
export function bountyNow(answer: Pick<JobsAnswer, 'working_on' | 'jobs'>): boolean | null {
  if (!answer.working_on) return false;
  const j = currentJob(answer);
  return j ? isBounty(j) : null;
}

/** A due time in short local words. */
export function dueText(iso: string): string {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return iso;
  return new Date(t).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}
