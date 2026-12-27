// The Mind turned on from the Memory page: the pure part of the install card.
import type { PatchOp } from '@/lib/api';

/** What the page says for each stage of the gateway's job. */
export function stageLabel(stage: string): string {
  switch (stage) {
    case 'release':
      return 'Getting the Mind';
    case 'node':
      return 'Getting the small Node runtime it runs on';
    case 'install':
      return 'Installing (this is the slow part)';
    case 'launcher':
      return 'Writing the launcher';
    case 'tokens':
      return "Minting the agent's keys";
    case 'config':
      return "Turning on the agent's inner life";
    case 'start':
      return 'Starting the Mind';
    case 'startup':
      return 'Setting it to start with the PC';
    case 'done':
      return 'Done';
    default:
      return stage ? stage[0]!.toUpperCase() + stage.slice(1) : 'Working';
  }
}

/** Download progress as a whole percentage, or null when the size is unknown. */
export function percent(done: number, total: number): number | null {
  if (!total || total <= 0) return null;
  return Math.max(0, Math.min(100, Math.round((done / total) * 100)));
}

/** Bytes as "12 MB" (one decimal under 10 MB). */
export function megabytes(bytes: number): string {
  const mb = bytes / (1024 * 1024);
  return mb >= 10 ? `${Math.round(mb)} MB` : `${mb.toFixed(1)} MB`;
}

/** The one config write once the Mind runs: the Runtime's memory is the Mind. */
export function installBackendOps(): PatchOp[] {
  return [{ op: 'add', path: '/memory/backend', value: 'xanima' }];
}

// --- inside the Android app ------------------------------------------------------------
//
// A phone has no gateway job: the app carries the Mind it can run (Node for
// Android and the service in one release asset) and installs it itself. The
// page asks through `window.caelzaShell.mindInstall()` and reads
// `mindStatus()`, which answers in `/api/mind/install`'s shape. An app built
// without the Mind answers an empty string, and the page keeps the gateway's
// word ("the phone app joins a Mind").

/** The part of the app's bridge the Memory page uses. */
export interface AppMindShell {
  mindInstall: () => void;
  mindStatus: () => string;
}

/** The app's bridge, when this page runs inside an app that has one for the Mind. */
export function appMindShell(win: unknown): AppMindShell | null {
  const shell = (win as { caelzaShell?: Partial<AppMindShell> } | null | undefined)?.caelzaShell;
  if (!shell || typeof shell.mindInstall !== 'function' || typeof shell.mindStatus !== 'function') return null;
  return shell as AppMindShell;
}

/** `mindStatus()`'s answer as the install report, or null when the app runs no Mind (or said something else). */
export function parseAppMind<T extends { can_install: boolean; running: boolean; log: string[] }>(text: unknown): T | null {
  if (typeof text !== 'string' || !text.trim()) return null;
  try {
    const value = JSON.parse(text) as Partial<T> | null;
    if (!value || typeof value !== 'object' || typeof value.can_install !== 'boolean') return null;
    return { ...value, running: value.running === true, log: Array.isArray(value.log) ? value.log : [] } as T;
  } catch {
    return null;
  }
}

/** The report right after asking the app to start: the job begins on the app's main thread a moment later. */
export function appMindStarting<T extends { running: boolean }>(before: T): T {
  return { ...before, running: true, finished: false, ok: false, stage: 'release', detail: 'starting', error: null };
}

/** What turning memory on costs, in the card's words: a PC fetches Node and the Mind, a phone one archive. */
export function installSizeNote(via: string | undefined): string {
  return via === 'app'
    ? 'the Mind and the small runtime it runs on, one download of about 35 MB (about 100 MB on the phone)'
    : 'the Mind and a small Node runtime it runs on, about 60 MB once';
}

// --- the memory mover -------------------------------------------------------------------
//
// Turning the Mind on switches the Runtime's memory to it; what the agent
// remembered in the Runtime's own store would be left behind. The gateway
// copies it over (`POST /api/mind/move`, api_mind_move.rs), a batch per call,
// and the page calls it until it is done: after the Mind answers and before
// the backend is switched. The source store is never changed.

/** One agent's move, as `/api/mind/move` answers it. */
export interface MindMoveAgent {
  agent: string;
  source_backend: string;
  found: number;
  moved: number;
  skipped: number;
  failed: number;
  remaining: number;
  tried_now: number;
  moved_now: number;
  done: boolean;
  read_only: boolean;
  stopped: string | null;
  errors: string[];
  finished_at: string | null;
}

/** Every agent's move and the totals. */
export interface MindMove {
  agents: MindMoveAgent[];
  marker: string;
  found: number;
  moved: number;
  skipped: number;
  failed: number;
  remaining: number;
  tried_now: number;
  moved_now: number;
  done: boolean;
}

/** How many calls one tap makes at most (200 entries each). */
export const MOVE_ROUNDS_MAX = 100;

/** Whether another call is worth making: not done, and the last one moved something. */
export function moveGoesOn(report: MindMove, rounds: number): boolean {
  return !report.done && report.moved_now > 0 && rounds < MOVE_ROUNDS_MAX;
}

function memories(n: number): string {
  return n === 1 ? '1 memory' : `${n} memories`;
}

/** The agents whose own memories can move (a read-only brain, Cael's, takes none). */
export function movable(report: MindMove): MindMoveAgent[] {
  return report.agents.filter((a) => !a.read_only);
}

/** What is still to move, over the agents that can take it. */
export function moveRemaining(report: MindMove | null): number {
  return report ? movable(report).reduce((n, a) => n + a.remaining, 0) : 0;
}

/**
 * What the page calls an agent: its own name, or its alias with a capital until it has one
 * (`cael` reads "Cael"; the owner's agent is never shown as `main` once it is named).
 */
export function agentLabel(name: string | null | undefined, alias: string): string {
  const named = (name ?? '').trim();
  if (named && named !== alias) return named;
  return alias ? alias[0]!.toUpperCase() + alias.slice(1) : 'Your agent';
}

/** What the move did, in a sentence or two; empty when there was nothing to move. */
export function moveNote(report: MindMove | null, names: Record<string, string> = {}): string {
  if (!report) return '';
  const parts: string[] = [];
  const own = movable(report);
  const found = own.reduce((n, a) => n + a.found, 0);
  const moved = own.reduce((n, a) => n + a.moved, 0);
  const skipped = own.reduce((n, a) => n + a.skipped, 0);
  const left = own.reduce((n, a) => n + a.remaining, 0);
  if (found > 0) {
    parts.push(
      left === 0 && skipped === 0
        ? `${memories(moved)} came along from this device's own memory.`
        : `${moved} of ${memories(found)} came along from this device's own memory.`,
    );
    if (skipped > 0) parts.push(`${skipped} had nothing in ${skipped === 1 ? 'it' : 'them'} to move.`);
    if (left > 0) parts.push(`${left} could not be moved yet; this page can try again, and nothing is lost: the old memory is still there.`);
  }
  for (const a of report.agents) {
    const who = agentLabel(names[a.agent], a.agent);
    if (a.read_only && a.found > 0) parts.push(`${who}'s brain is read-only, so its ${memories(a.found)} stayed where ${a.found === 1 ? 'it is' : 'they are'}.`);
    else if (a.stopped && a.found === 0 && a.remaining === 0) parts.push(`${who}: ${a.stopped}`);
  }
  return parts.join(' ');
}

/** One agent's line on the move card. */
export interface MoveRow {
  agent: string;
  label: string;
  text: string;
  tone: 'ok' | 'warn' | 'neutral';
  /** Still to move for this agent, when its brain can take them. */
  left: number;
}

/**
 * The move, agent by agent, under the names the owner knows: how many memories each has in this
 * device's own memory, how many came along, and why the rest did not. An agent with nothing in
 * the old memory has no row.
 */
export function moveRows(report: MindMove | null, names: Record<string, string> = {}): MoveRow[] {
  if (!report) return [];
  const rows: MoveRow[] = [];
  for (const a of report.agents) {
    const label = agentLabel(names[a.agent], a.agent);
    if (a.found === 0) {
      if (a.stopped) rows.push({ agent: a.agent, label, text: a.stopped, tone: 'warn', left: 0 });
      continue;
    }
    if (a.read_only) {
      rows.push({
        agent: a.agent,
        label,
        text: `${memories(a.found)} not moved. ${label}'s brain in the Mind is read-only, so ${a.found === 1 ? 'it stays' : 'they stay'} in this device's own memory.`,
        tone: 'neutral',
        left: 0,
      });
      continue;
    }
    if (a.remaining === 0) {
      const none = a.skipped > 0 ? ` ${a.skipped} had nothing in ${a.skipped === 1 ? 'it' : 'them'} to move.` : '';
      rows.push({ agent: a.agent, label, text: `all ${memories(a.moved)} came along.${none}`, tone: 'ok', left: 0 });
      continue;
    }
    const why = a.stopped ? ` ${a.stopped}` : a.failed > 0 ? ` ${a.failed} ${a.failed === 1 ? 'was' : 'were'} refused by the Mind and will be tried again.` : '';
    rows.push({
      agent: a.agent,
      label,
      text:
        a.moved === 0
          ? `${memories(a.remaining)} from before the Mind ${a.remaining === 1 ? 'has' : 'have'} not come along yet.${why}`
          : `${a.moved} of ${memories(a.found)} came along; ${a.remaining} still to move.${why}`,
      tone: 'warn',
      left: a.remaining,
    });
  }
  return rows;
}

/** What one tap on "Move them" did, said every time: moved, nothing moved and why, or done. */
export function moveOutcome(report: MindMove): { text: string; tone: 'ok' | 'warn' } {
  const left = moveRemaining(report);
  const stopped = movable(report).find((a) => a.stopped)?.stopped;
  if (left === 0) {
    return { text: report.moved_now > 0 ? `Done: ${memories(report.moved_now)} moved just now. Nothing is left to move.` : 'Nothing is left to move.', tone: 'ok' };
  }
  if (report.moved_now === 0) {
    return { text: `Nothing could be moved just now, and nothing was lost. ${stopped ?? 'The Mind refused what is left; the lines above say how many.'}`, tone: 'warn' };
  }
  return { text: `${memories(report.moved_now)} moved just now; ${left} still to move.${stopped ? ` ${stopped}` : ''}`, tone: 'warn' };
}

/** The poll interval while the job runs. */
export const POLL_MS = 1500;
