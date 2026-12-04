// Crash and error reports: off until the owner says yes (the pure part;
// lib/errorReports.ts listens and sends).
//
// When it's on, an error the page did not catch is sent the way "Report a
// problem" sends a ticket (POST /api/support, support.logic buildTicket), as a
// `crash` ticket with the app's version, the platform, the page's path and the
// error's own words, every line through support.logic's redaction. Never the
// chat, never memory, never a key, never an email address. A few a minute at
// most, and the same error once. Caelza Free needs this on (freeTier.logic).
//
// `node --experimental-strip-types --test errorReports.logic.test.ts` runs
// the tests, so this file stays plain TypeScript with no imports.

/** Where the choice is kept on this device. */
export const REPORTS_KEY = "caelza.errorReports";

/** The event every open page hears when the choice changes. */
export const REPORTS_EVENT = "caelza-error-reports";

/** Only an explicit "on" is on: a fresh install sends nothing. */
export function reportsOn(raw: string | null | undefined): boolean {
  return (raw ?? "").trim().toLowerCase() === "on";
}

export const REPORTS_LINE =
  "Send crash and error reports: when something breaks, Caelza sends us what went wrong (the error and the app's version), never your chats, memories or keys.";

export const MAX_PER_WINDOW = 3;
export const WINDOW_MS = 60_000;
export const MAX_MESSAGE = 300;

/** Whether one more report may go now, given when the recent ones went (ms), and the same message only once. */
export function maySend(sentAt: ReadonlyArray<number>, nowMs: number, message: string, seen: ReadonlySet<string>): boolean {
  if (seen.has(message)) return false;
  const recent = sentAt.filter((t) => nowMs - t < WINDOW_MS).length;
  return recent < MAX_PER_WINDOW;
}

const EMAIL = /[^\s@<>()"']+@[^\s@<>()"']+\.[A-Za-z]{2,}/g;
const SECRETISH = /\b(?:sk|pk|rk|xai|gsk|nvapi|AIza)[-_A-Za-z0-9]{12,}\b|\bBearer\s+\S+|\b[A-Za-z0-9_-]{32,}\b/gi;

/** An error's words, safe to send: no email address, nothing key-like, no query string, one short line. */
export function cleanMessage(raw: unknown): string {
  let s = raw instanceof Error ? `${raw.name}: ${raw.message}` : typeof raw === "string" ? raw : JSON.stringify(raw ?? "");
  s = (s ?? "").replace(/\s+/g, " ").trim();
  s = s.replace(EMAIL, "[email]").replace(SECRETISH, "[secret]");
  s = s.replace(/(https?:\/\/[^\s?#]+)[?#]\S*/g, "$1");
  return s.slice(0, MAX_MESSAGE) || "(no message)";
}

/** The page's path without anything after it (an id in a query could be private). */
export function cleanPath(pathname: string): string {
  return (pathname.split(/[?#]/)[0] ?? "/").slice(0, 120) || "/";
}

export interface CrashForm {
  category: "crash";
  summary: string;
  details: string;
  contactEmail: string;
  includeDiagnostics: boolean;
}

/** The ticket form support.logic buildTicket takes: no contact address, no diagnostics bundle (the chat logs stay home). */
export function crashForm(message: string, path: string, where: "window" | "promise"): CrashForm {
  const msg = cleanMessage(message);
  return {
    category: "crash",
    summary: `Automatic error report: ${msg}`.slice(0, 140),
    details: `Sent automatically (the owner turned on crash and error reports).\nWhere: ${where === "promise" ? "an unhandled promise" : "the page"} at ${cleanPath(path)}\nError: ${msg}`,
    contactEmail: "",
    includeDiagnostics: false,
  };
}
