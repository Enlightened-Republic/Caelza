// The dashboard's own "Are you sure?" and "Why?" questions, in place of the
// browser's window.confirm / window.prompt / window.alert. Android's WebView
// answers those natively only if the app wires a WebChromeClient, and even
// then they look like nothing else on the page; this queue is what the
// in-app dialog (components/AskHost.tsx) shows, one question at a time, and
// it works the same in a browser tab, the Windows app and the phone.
//
// Pure (no React, no DOM), so its behaviour is under node --test
// (ask.logic.test.ts).

/** A yes/no question: resolves true on the confirm button, false on cancel, Esc or the backdrop. */
export interface ConfirmRequest {
  title: string;
  /** One or two sentences under the title. */
  body?: string;
  /** The confirm button's words (default: the strings' "Confirm"). */
  confirmLabel?: string;
  cancelLabel?: string;
  /** The confirm button reads as destructive, and focus starts on Cancel. */
  danger?: boolean;
}

/** A question with a typed answer: resolves the trimmed text, or null when cancelled. */
export interface TextRequest extends ConfirmRequest {
  placeholder?: string;
  /** The text box starts with this. */
  initial?: string;
  /** Several lines (a textarea) rather than one. */
  multiline?: boolean;
  /** The confirm button stays off until there is some text (default true). */
  required?: boolean;
}

export type AskRequest = ({ kind: 'confirm' } & ConfirmRequest) | ({ kind: 'text' } & TextRequest);
export type AskAnswer = boolean | string | null;

export interface Pending {
  id: number;
  request: AskRequest;
}

/** What a cancelled question answers: no for a confirm, nothing for a text. */
export function cancelled(request: AskRequest): AskAnswer {
  return request.kind === 'confirm' ? false : null;
}

/** What the confirm button answers: yes, or the trimmed text (null when a required text is empty). */
export function confirmed(request: AskRequest, text: string): AskAnswer {
  if (request.kind === 'confirm') return true;
  const value = text.trim();
  if (!value && request.required !== false) return null;
  return value;
}

/** Whether the confirm button can be pressed with this text in the box. */
export function canConfirm(request: AskRequest, text: string): boolean {
  return request.kind === 'confirm' || request.required === false || text.trim().length > 0;
}

/**
 * The questions waiting, first in first out: `ask` queues one and gives the
 * promise of its answer, `answer` settles the one on screen and shows the
 * next. Listeners hear every change (the host re-renders on them).
 */
export function createAskQueue() {
  let nextId = 1;
  const waiting: { id: number; request: AskRequest; resolve: (a: AskAnswer) => void }[] = [];
  const listeners = new Set<() => void>();
  let snapshot: Pending | null = null;
  const changed = () => {
    const head = waiting[0];
    snapshot = head ? { id: head.id, request: head.request } : null;
    for (const l of listeners) l();
  };
  return {
    ask(request: AskRequest): Promise<AskAnswer> {
      return new Promise<AskAnswer>((resolve) => {
        waiting.push({ id: nextId++, request, resolve });
        if (waiting.length === 1) changed();
      });
    },
    /** The question on screen, or null. The same object until it changes (for useSyncExternalStore). */
    current(): Pending | null {
      return snapshot;
    },
    /** Settle question `id` (a stale id, e.g. a double tap, does nothing). */
    answer(id: number, value: AskAnswer): void {
      const head = waiting[0];
      if (!head || head.id !== id) return;
      waiting.shift();
      head.resolve(value);
      changed();
    },
    /** Cancel everything waiting (the host unmounting). */
    clear(): void {
      const all = waiting.splice(0);
      for (const w of all) w.resolve(cancelled(w.request));
      changed();
    },
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    size(): number {
      return waiting.length;
    },
  };
}

export type AskQueue = ReturnType<typeof createAskQueue>;
