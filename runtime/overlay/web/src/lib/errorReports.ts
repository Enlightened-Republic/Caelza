// Crash and error reports, sent only after the owner says yes (rules in
// errorReports.logic.ts). main.tsx installs the listener once (patch 0054);
// it reads the choice on every error, so turning it off stops the next one.
import { getSupportInfo, sendTicket } from "@/lib/support";
import { buildTicket } from "@/lib/support.logic";
import { REPORTS_EVENT, REPORTS_KEY, crashForm, maySend, reportsOn } from "@/lib/errorReports.logic";

export function errorReportsOn(): boolean {
  try {
    return reportsOn(localStorage.getItem(REPORTS_KEY));
  } catch {
    return false;
  }
}

export function setErrorReports(on: boolean): void {
  try {
    localStorage.setItem(REPORTS_KEY, on ? "on" : "off");
  } catch {
    /* private mode: stays off */
  }
  window.dispatchEvent(new CustomEvent(REPORTS_EVENT, { detail: on }));
}

const sentAt: number[] = [];
const seen = new Set<string>();
let installed = false;

async function report(raw: unknown, where: "window" | "promise"): Promise<void> {
  if (!errorReportsOn()) return;
  const form = crashForm(raw instanceof Error ? `${raw.name}: ${raw.message}` : String(raw ?? ""), window.location.pathname, where);
  const now = Date.now();
  if (!maySend(sentAt, now, form.summary, seen)) return;
  sentAt.push(now);
  seen.add(form.summary);
  try {
    const info = await getSupportInfo().catch(() => null);
    await sendTicket(buildTicket(form, { version: info?.version ?? "unknown", platform: info ? `${info.os} ${info.arch}` : "unknown" }));
  } catch {
    /* a report that can't go is dropped, never retried in a loop */
  }
}

/** Listen for errors the page did not catch; once. */
export function installErrorReports(): void {
  if (installed || typeof window === "undefined") return;
  installed = true;
  window.addEventListener("error", (e) => void report(e.error ?? e.message, "window"));
  window.addEventListener("unhandledrejection", (e) => void report(e.reason, "promise"));
}
