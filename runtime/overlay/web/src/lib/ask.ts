// The one place the dashboard asks the owner something: `await askConfirm(...)`
// for "Are you sure?", `await askText(...)` for a typed answer. The dialog is
// components/AskHost.tsx, mounted once at the app's root. Never use
// window.confirm / window.prompt / window.alert (tests/test_ask_dialog.py
// fails the build on them): the phone's WebView does not show them.
import { createAskQueue, type ConfirmRequest, type TextRequest } from './ask.logic';

export type { ConfirmRequest, TextRequest } from './ask.logic';

/** The app's one queue; AskHost shows its head. */
export const askQueue = createAskQueue();

/** Yes or no, in the dashboard's own dialog. Resolves false on Cancel, Esc or a tap outside. */
export async function askConfirm(request: ConfirmRequest): Promise<boolean> {
  return (await askQueue.ask({ kind: 'confirm', ...request })) === true;
}

/** A typed answer, in the dashboard's own dialog. Resolves the trimmed text, or null when cancelled. */
export async function askText(request: TextRequest): Promise<string | null> {
  const a = await askQueue.ask({ kind: 'text', ...request });
  return typeof a === 'string' ? a : null;
}

/** A notice with one button (in place of window.alert). */
export async function tell(title: string, body?: string, okLabel?: string): Promise<void> {
  await askQueue.ask({ kind: 'confirm', title, body, confirmLabel: okLabel, cancelLabel: '' });
}
