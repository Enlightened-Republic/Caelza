// Back closes what is open first: the React side of lib/backClose.logic.ts.
// A sheet, a dialog or the search box calls useBackCloses(open, close) and the
// phone app's Back (android web/BackPress.kt) asks window.caelzaBack() before
// it goes to the page before.
import { useEffect, useRef } from 'react';
import { createBackStack, shouldTryEscape } from './backClose.logic';

const stack = createBackStack();

declare global {
  interface Window {
    /** The phone app's Back: true when something on top of the page was closed. */
    caelzaBack?: () => boolean;
  }
}

/** The dialog Escape was last sent to: if it is still there, Escape does not close it. */
let lastTried: Element | null = null;

/**
 * A dialog that never said it was open (one this helper was not wired into): every dialog in
 * the dashboard closes on Escape, so Back sends it one. Asked once per dialog, so a dialog that
 * ignores Escape cannot trap Back.
 */
function escapeOpenDialog(): boolean {
  if (typeof document === 'undefined') return false;
  const dialog = document.querySelector('[role="dialog"][aria-modal="true"]');
  if (!shouldTryEscape(dialog, lastTried)) {
    lastTried = null;
    return false;
  }
  lastTried = dialog;
  const target = document.activeElement instanceof HTMLElement ? document.activeElement : document.body;
  target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  return true;
}

if (typeof window !== 'undefined') {
  window.caelzaBack = () => {
    if (stack.back()) {
      lastTried = null;
      return true;
    }
    return escapeOpenDialog();
  };
}

/** While `open`, Android's Back calls `close` instead of leaving the page. */
export function useBackCloses(open: boolean, close: () => void): void {
  const latest = useRef(close);
  latest.current = close;
  useEffect(() => {
    if (!open) return;
    return stack.open(() => latest.current());
  }, [open]);
}
