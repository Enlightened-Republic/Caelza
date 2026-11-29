// "Report a problem", as the dashboard talks to the gateway about it
// (api_support.rs): where a ticket goes, the logs the diagnostics read, and the
// ticket itself. `openReportProblem()` opens the one dialog the top bar mounts,
// from anywhere (the settings dialog's Help tab, the chat).
import { apiFetch, HttpError } from "./api";
import type { Ticket } from "./support.logic";

export interface SupportInfo {
  endpoint: string;
  email: string | null;
  contact_page: string;
  version: string;
  os: string;
  arch: string;
}

export const OPEN_EVENT = "caelza-report-problem";

export function openReportProblem(): void {
  window.dispatchEvent(new CustomEvent(OPEN_EVENT));
}

export function getSupportInfo(): Promise<SupportInfo> {
  return apiFetch<SupportInfo>("/api/support");
}

/** The newest error events (severity 17+ is ERROR in caelza-log), for the diagnostics; empty when logging is off. */
export async function recentErrors(): Promise<unknown[]> {
  try {
    const page = await apiFetch<{ events?: unknown[] }>("/api/logs?severity_min=17&limit=20&hide_internal=true");
    return Array.isArray(page.events) ? page.events.slice().reverse() : [];
  } catch {
    return [];
  }
}

/** Send the ticket; resolves to its id, rejects with the reason in words. */
export async function sendTicket(ticket: Ticket): Promise<string> {
  try {
    const r = await apiFetch<{ ticket?: string }>("/api/support", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(ticket),
    });
    if (!r.ticket) throw new Error("no ticket id came back");
    return r.ticket;
  } catch (e) {
    if (e instanceof HttpError) {
      const body = e.message.replace(/^API \d+: /, "");
      try {
        const parsed = JSON.parse(body) as { error?: string };
        if (parsed.error) throw new Error(parsed.error);
      } catch (inner) {
        if (inner instanceof Error && inner.message && !(inner instanceof SyntaxError)) throw inner;
      }
      throw new Error(`the gateway answered ${e.status}`);
    }
    throw e instanceof Error ? e : new Error(String(e));
  }
}
