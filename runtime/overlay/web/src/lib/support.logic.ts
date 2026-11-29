// "Report a problem": the form's rules, what gets sent, and the diagnostics'
// redaction. Pure, so support.logic.test.ts pins it. The dashboard posts the
// ticket to the gateway (POST /api/support, api_support.rs), which forwards it
// to the support endpoint; the endpoint checks everything again.

export const CATEGORIES = ["bug", "crash", "idea", "other"] as const;
export type Category = (typeof CATEGORIES)[number];
export const MAX_SUMMARY = 140;
export const MAX_DETAILS = 5000;
export const MAX_DIAGNOSTICS = 20 * 1024;
export const MAX_LOG_LINES = 20;
export const MAX_LOG_LINE = 300;
/** mailto: bodies longer than this are cut; mail apps choke on long links. */
export const MAX_MAILTO_BODY = 1800;

export interface TicketForm {
  category: Category;
  summary: string;
  details: string;
  contactEmail: string;
  includeDiagnostics: boolean;
}

export interface Diagnostics {
  app_version: string;
  os: string;
  arch?: string;
  browser?: string;
  page?: string;
  errors: string[];
}

export interface Ticket {
  app: "caelza";
  version: string;
  platform: string;
  category: Category;
  summary: string;
  details: string;
  contact_email?: string;
  diagnostics?: Diagnostics;
}

export function emailOk(email: string): boolean {
  const e = email.trim();
  return e.length > 0 && e.length <= 200 && /^[^@\s<>",;:()[\]\\]+@[^@\s<>",;:()[\]\\]+\.[^@\s<>",;:()[\]\\]{2,}$/.test(e);
}

/** What is wrong with the form, as i18n keys (empty when it can be sent). */
export function formProblems(form: TicketForm): string[] {
  const out: string[] = [];
  const summary = form.summary.trim();
  if (!(CATEGORIES as readonly string[]).includes(form.category)) out.push("support.err_category");
  if (!summary) out.push("support.err_summary");
  if ([...summary].length > MAX_SUMMARY) out.push("support.err_summary_long");
  if ([...form.details].length > MAX_DETAILS) out.push("support.err_details_long");
  if (form.contactEmail.trim() && !emailOk(form.contactEmail)) out.push("support.err_email");
  return out;
}

/* ---- redaction ------------------------------------------------------------ */

const REDACTED = "[redacted]";
const RULES: [RegExp, string][] = [
  // Authorization headers and bearer tokens.
  [/\b(bearer|token|basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, `$1 ${REDACTED}`],
  // key=value / key: value / "key": "value" for anything secret-shaped.
  [/(["']?\b[\w.-]*(?:api[_-]?key|apikey|token|secret|password|passwd|pwd|authorization|credential|cookie|private[_-]?key)[\w.-]*["']?\s*[:=]\s*)("[^"]*"|'[^']*'|[^\s,;&]+)/gi, `$1${REDACTED}`],
  // Secrets in a URL: user:pass@ and ?token=… style parameters.
  [/(\/\/)[^/\s:@]+:[^/\s@]+@/g, `$1${REDACTED}@`],
  [/([?&](?:key|token|access_token|api_key|apikey|sig|signature|secret|code|auth)=)[^&\s#]+/gi, `$1${REDACTED}`],
  // Well-known key shapes.
  [/\b(?:sk|pk|rk)-(?:ant-|proj-|live-|test-)?[A-Za-z0-9_-]{16,}/g, REDACTED],
  [/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}|\bgithub_pat_[A-Za-z0-9_]{20,}/g, REDACTED],
  [/\bxox[abposr]-[A-Za-z0-9-]{10,}/g, REDACTED],
  [/\bAIza[0-9A-Za-z_-]{30,}/g, REDACTED],
  [/\b(?:re|am|xai|gsk|hf)_[A-Za-z0-9_-]{16,}/g, REDACTED],
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, REDACTED],
  // Long opaque strings (hex 32+, base64-ish 40+): keys, pairing codes, hashes.
  [/\b[A-Fa-f0-9]{32,}\b/g, REDACTED],
  [/[A-Za-z0-9+_-]{40,}={0,2}/g, REDACTED],
  // Paths that carry the owner's user name.
  [/\b([A-Za-z]:\\(?:Users|Documents and Settings)\\)[^\\/\s"']+/gi, "$1[user]"],
  [/(\/(?:home|Users)\/)[^/\s"']+/g, "$1[user]"],
  // Email addresses.
  [/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[email]"],
];

/** A line with tokens, keys, user names in paths and emails taken out. */
export function redact(line: string): string {
  let out = String(line);
  for (const [re, to] of RULES) out = out.replace(re, to);
  return out;
}

/** One gateway log event (GET /api/logs) as a short line. Attributes are left out. */
export function logLine(event: unknown): string {
  if (!event || typeof event !== "object") return "";
  const e = event as Record<string, unknown>;
  const ev = (e.event && typeof e.event === "object" ? e.event : {}) as Record<string, unknown>;
  const parts = [
    typeof e["@timestamp"] === "string" ? e["@timestamp"] : "",
    typeof e.severity_text === "string" ? e.severity_text : "",
    [ev.category, ev.action].filter((x) => typeof x === "string" && x).join("."),
    typeof e.message === "string" ? e.message : "",
  ].filter(Boolean);
  const text = redact(parts.join(" ").replace(/[\u0000-\u001f\u007f]+/g, " ").trim());
  return [...text].length > MAX_LOG_LINE ? [...text].slice(0, MAX_LOG_LINE - 1).join("") + "…" : text;
}

export interface Facts {
  version: string;
  os: string;
  arch?: string;
  browser?: string;
  page?: string;
}

/** The diagnostics block: facts plus the newest error lines, redacted, under 20 KB. */
export function buildDiagnostics(facts: Facts, events: unknown[]): Diagnostics {
  const errors = events.map(logLine).filter(Boolean).slice(-MAX_LOG_LINES);
  const d: Diagnostics = {
    app_version: facts.version || "unknown",
    os: facts.os || "unknown",
    ...(facts.arch ? { arch: facts.arch } : {}),
    ...(facts.browser ? { browser: redact(facts.browser).slice(0, 200) } : {}),
    ...(facts.page ? { page: redact(facts.page).slice(0, 200) } : {}),
    errors,
  };
  while (d.errors.length && new TextEncoder().encode(JSON.stringify(d, null, 2)).length > MAX_DIAGNOSTICS - 512) d.errors.shift();
  return d;
}

/* ---- the ticket ------------------------------------------------------------ */

/** The exact JSON that leaves the device; diagnostics only when ticked. */
export function buildTicket(form: TicketForm, facts: { version: string; platform: string }, diagnostics?: Diagnostics): Ticket {
  const t: Ticket = {
    app: "caelza",
    version: facts.version || "unknown",
    platform: facts.platform || "unknown",
    category: form.category,
    summary: form.summary.trim(),
    details: form.details.trim(),
  };
  if (form.contactEmail.trim()) t.contact_email = form.contactEmail.trim();
  if (form.includeDiagnostics && diagnostics) t.diagnostics = diagnostics;
  return t;
}

/** The report as plain text: what the fallback copies or puts in an email. */
export function reportText(ticket: Ticket): string {
  let body = [
    `Caelza problem: ${ticket.category}: ${ticket.summary}`,
    `Version: ${ticket.version}`,
    `Platform: ${ticket.platform}`,
    "",
    ticket.details || "(no details)",
  ].join("\n");
  if (ticket.diagnostics) body += "\n\nDiagnostics:\n" + JSON.stringify(ticket.diagnostics, null, 1);
  return body;
}

/** The fallback when sending fails: the same report as an email the owner sends themselves. */
export function mailtoFor(ticket: Ticket, email: string): string {
  if (!emailOk(email)) return "";
  const subject = `[Caelza problem] ${ticket.category}: ${ticket.summary}`;
  let body = reportText(ticket);
  if (body.length > MAX_MAILTO_BODY) body = body.slice(0, MAX_MAILTO_BODY - 1) + "…";
  return `mailto:${email.trim()}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

/** The platform line: the Runtime's OS/arch, and "android app" inside the app's WebView. */
export function platformLine(os: string, arch: string, userAgent: string): string {
  const inApp = /Android/i.test(userAgent) && /; wv\)/i.test(userAgent);
  return [os || "unknown", arch].filter(Boolean).join(" ") + (inApp ? " (android app)" : "");
}

/** The endpoint's host, for the "sent to" line. */
export function endpointHost(endpoint: string): string {
  try {
    return new URL(endpoint).host;
  } catch {
    return endpoint;
  }
}
