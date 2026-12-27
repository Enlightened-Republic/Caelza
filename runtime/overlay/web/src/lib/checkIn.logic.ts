// Check-ins as the dashboard shows them (pure, so node:test covers it): the
// messages an agent wrote its person on its own (the Runtime's check_in.rs,
// `GET /api/check-in/messages`) and the settings that say when it may write
// (`GET|PUT /api/check-in`, api_check_in.rs).

/** One message from the agent's outbox. */
export interface CheckInNote {
  id: number;
  /** Unix milliseconds. */
  at: number;
  agent: string;
  name: string;
  text: string;
  /** `note`, or `digest` for a daily update. */
  kind: string;
  /** Waiting for the daily update. */
  held: boolean;
  /** Where it went: `app`, a channel name. */
  to: string[];
}

export interface CheckInSettings {
  enabled: boolean;
  every_minutes: number;
  two_phase: boolean;
  cap_per_day: number | null;
  quiet_from: string | null;
  quiet_to: string | null;
  digest_at: string | null;
  app: boolean;
  channel: string | null;
  to: string | null;
  off: string[];
}

export interface CheckInAgent {
  alias: string;
  name: string;
  on: boolean;
  /** Its first meeting is over, so it can check in. */
  ready: boolean;
  /** On Caelza Free: at least every 4 hours. */
  free: boolean;
  every_minutes: number;
  last_check: number | null;
}

export interface CheckInInfo {
  settings: CheckInSettings;
  agents: CheckInAgent[];
  every_choices: number[];
  free_min_every: number;
  max_cap: number;
}

export const DEFAULT_SETTINGS: CheckInSettings = {
  enabled: true,
  every_minutes: 60,
  two_phase: true,
  cap_per_day: null,
  quiet_from: "22:00",
  quiet_to: "08:00",
  digest_at: null,
  app: true,
  channel: null,
  to: null,
  off: [],
};

/** "every 30 minutes", "every hour", "every 4 hours". */
export function everyText(minutes: number): string {
  if (minutes === 60) return "every hour";
  if (minutes % 60 === 0) return `every ${minutes / 60} hours`;
  return `every ${minutes} minutes`;
}

/** Whether this agent checks in, under these settings. */
export function isOn(s: CheckInSettings, alias: string): boolean {
  return s.enabled && !s.off.includes(alias);
}

/** The settings with one agent switched on or off. */
export function withAgent(s: CheckInSettings, alias: string, on: boolean): CheckInSettings {
  const off = s.off.filter((a) => a !== alias);
  if (!on) off.push(alias);
  off.sort();
  return { ...s, off };
}

/**
 * One line saying when the agent may write, for the strip under the chat's header.
 * It says what a check-in is (the Runtime's check_in.rs): most of them only read what
 * is new in the agent's notes and cost nothing; a longer look, a full turn of its model,
 * is due every 6 hours (12 on Caelza Free). This is not the town card's "Lives here"
 * check-in, which has its own monthly budget.
 */
export function summary(s: CheckInSettings, a: Pick<CheckInAgent, "alias" | "name" | "ready" | "every_minutes" | "free"> | null): string {
  const name = a?.name || "Your agent";
  if (!a || !isOn(s, a.alias)) return `${name} doesn't check in on its own. Switch it on to hear from it.`;
  if (!a.ready) return `${name} starts checking in once you two have met.`;
  const parts = [
    `${name} checks what is new ${everyText(a.every_minutes)}, takes a longer look around ${a.free ? "twice a day" : "a few times a day"}, and messages you when something exciting happens`,
  ];
  if (a.free) parts.push("(Caelza Free: at most every 4 hours)");
  if (s.digest_at) parts.push(`· saved for one update at ${s.digest_at}`);
  if (s.quiet_from && s.quiet_to) parts.push(`· quiet ${s.quiet_from}–${s.quiet_to}`);
  if (s.cap_per_day) parts.push(`· at most ${s.cap_per_day} a day`);
  return parts.join(" ") + ".";
}

/** "just now", "5 min ago", "3 h ago", "2 days ago". */
export function ago(at: number, now: number): string {
  const s = Math.max(0, Math.round((now - at) / 1000));
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  const d = Math.round(s / 86400);
  return d === 1 ? "yesterday" : `${d} days ago`;
}

/** Messages newer than the last one the owner saw here (ids increase). */
export function unseen(notes: CheckInNote[], seenId: number): CheckInNote[] {
  return notes.filter((n) => n.id > seenId);
}

/** The newest note's id (0 with none): what "Got it" dismisses up to. */
export function newestId(notes: CheckInNote[]): number {
  return notes.reduce((m, n) => Math.max(m, n.id), 0);
}

/**
 * The id up to which notes count as read: on screen on an earlier visit
 * (`seenId`), or dismissed with the card's button (`dismissedId`).
 */
export function readUpTo(seenId: number, dismissedId: number): number {
  return Math.max(seenId || 0, dismissedId || 0);
}

/** The card's two piles: notes still to read (shown), and read ones (folded into one line). */
export function splitNotes(notes: CheckInNote[], readId: number): { fresh: CheckInNote[]; earlier: CheckInNote[] } {
  return { fresh: unseen(notes, readId), earlier: notes.filter((n) => n.id <= readId) };
}

/** The one line read notes fold into: "1 earlier note", "3 earlier notes"; null with none. */
export function earlierLabel(count: number): string | null {
  if (count <= 0) return null;
  return count === 1 ? "1 earlier note" : `${count} earlier notes`;
}

/** A time field's value as the Runtime keeps it: `HH:MM`, or null when empty. */
export function timeOrNull(v: string): string | null {
  const t = v.trim();
  if (!t) return null;
  const m = /^(\d{1,2}):(\d{2})$/.exec(t);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return `${String(h).padStart(2, "0")}:${m[2]}`;
}

/** The form's fields as the settings to PUT; a reason when they would be refused. */
export function fromForm(
  base: CheckInSettings,
  f: { every: number; cap: string; quiet: boolean; quietFrom: string; quietTo: string; digest: boolean; digestAt: string; app: boolean; channel: string; to: string },
): { settings: CheckInSettings } | { error: string } {
  let cap: number | null = null;
  if (f.cap.trim()) {
    const n = Number(f.cap.trim());
    if (!Number.isInteger(n) || n < 1 || n > 50) return { error: "The daily cap is a number from 1 to 50, or empty for none." };
    cap = n;
  }
  let quiet_from: string | null = null;
  let quiet_to: string | null = null;
  if (f.quiet) {
    quiet_from = timeOrNull(f.quietFrom);
    quiet_to = timeOrNull(f.quietTo);
    if (!quiet_from || !quiet_to) return { error: "Quiet hours need a start and an end, like 22:00 and 08:00." };
    if (quiet_from === quiet_to) return { error: "Quiet hours can't start and end at the same time." };
  }
  let digest_at: string | null = null;
  if (f.digest) {
    digest_at = timeOrNull(f.digestAt);
    if (!digest_at) return { error: "Say when the daily update goes out, like 19:00." };
  }
  const channel = f.channel.trim() || null;
  const to = channel ? f.to.trim() || null : null;
  if (channel && !to) return { error: `Say who on ${channel} gets the messages (a chat id or user).` };
  const app = f.app || !channel;
  return { settings: { ...base, every_minutes: f.every, cap_per_day: cap, quiet_from, quiet_to, digest_at, app, channel, to } };
}
