// What went wrong, in the gateway's own words. The client wraps a refusal as
// `API 409: {"error": "...", ...}`; the pages show the `error` inside, not the
// JSON around it. Plain TypeScript (jobs.logic.test.ts runs it under node).

/** The gateway's reason when it gave one, else the error's own words. */
export function errorText(e: unknown): string {
  const envelope = (e as { envelope?: { message?: unknown } } | null)?.envelope;
  if (envelope && typeof envelope.message === 'string') return envelope.message;
  const text = e instanceof Error ? e.message : String(e);
  const wrapped = /^API \d+: (\{[\s\S]*\})$/.exec(text);
  if (wrapped) {
    try {
      const body = JSON.parse(wrapped[1]!) as { error?: unknown; message?: unknown };
      if (typeof body.error === 'string' && body.error.trim()) return body.error;
      if (typeof body.message === 'string' && body.message.trim()) return body.message;
    } catch {
      /* not JSON */
    }
  }
  return text;
}

/** A tap the town answered 200 to but refused in the body (`{error}`): throw it, so it is not shown as done. */
export function taken<T>(answer: T): T {
  const said = (answer as { error?: unknown } | null | undefined)?.error;
  if (typeof said === 'string' && said.trim()) throw new Error(said.trim());
  return answer;
}
