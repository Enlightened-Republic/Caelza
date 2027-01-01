// Why a log line failed, in one short line (pure, so node:test covers it).
// The Runtime already logs the reason of a failed model call: the HTTP status
// and the provider's answer (secrets scrubbed before it is written) on
// "providers: API error", and `error`, `error_kind` and `hint` on the retry
// lines. The Logs page kept all of it folded behind "attributes (3)", so the
// row read "API error" and nothing else. This picks the reason out of a row's
// attributes for the page to print under the message.

/** How much of a reason the row shows; the whole of it stays under the attributes. */
export const REASON_CHARS = 220;

function text(v: unknown): string {
  return typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '';
}

/** A provider's JSON answer as its message (`{"error":{"message":"..."}}`, `{"message":"..."}`); else the text as it is. */
export function bodyMessage(body: string): string {
  const raw = body.trim();
  if (raw.startsWith('{')) {
    try {
      const parsed = JSON.parse(raw) as { error?: unknown; message?: unknown };
      const err = parsed.error;
      const inner = typeof err === 'string' ? err : err && typeof err === 'object' ? (err as { message?: unknown }).message : undefined;
      const message = text(inner) || text(parsed.message);
      if (message) return message;
    } catch {
      /* not JSON: the text as it is */
    }
  }
  return text(raw);
}

function clip(s: string, max = REASON_CHARS): string {
  return s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s;
}

/** What an HTTP status means to the owner, in a few words; empty when it says nothing by itself. */
export function statusWords(status: number): string {
  if (status === 401 || status === 403) return 'the key was refused';
  if (status === 402) return 'out of credit';
  if (status === 404) return 'not found (the model or the address)';
  if (status === 408) return 'timed out';
  if (status === 413) return 'the request was too large';
  if (status === 429) return 'too many requests, or the quota is used up';
  if (status === 529) return 'the service is overloaded';
  if (status >= 500 && status <= 599) return 'the service had a problem';
  return '';
}

/**
 * The reason a row carries, or null when it carries none: `HTTP 529 (the
 * service is overloaded): Overloaded`, or the `error` the Runtime wrote, with
 * its hint. Nothing is added that the Runtime did not log.
 */
export function logReason(attributes: Record<string, unknown> | null | undefined): string | null {
  if (!attributes || typeof attributes !== 'object') return null;
  const status = typeof attributes.status === 'number' && Number.isFinite(attributes.status) ? attributes.status : null;
  const body = bodyMessage(text(attributes.body));
  if (status !== null) {
    const words = statusWords(status);
    return clip(`HTTP ${status}${words ? ` (${words})` : ''}${body ? `: ${body}` : ''}`);
  }
  const error = text(attributes.error);
  if (!error) return null;
  const hint = text(attributes.hint);
  return clip(hint && !error.toLowerCase().includes(hint.toLowerCase()) ? `${error} (${hint})` : error);
}
