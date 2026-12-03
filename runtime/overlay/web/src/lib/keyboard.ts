// Caelza: the box you are typing in stays where you can see it.
//
// In the phone app's WebView, coming back from another app (the browser, to
// copy a key) brings the keyboard back up over a box that still has focus, and
// the WebView does not scroll to it: the owner sees a keyboard and no box, and
// a paste lands somewhere they cannot see. When the visible area shrinks (the
// keyboard opens) or the page comes back into view, the focused text box is
// scrolled into the middle of what is left.
import { isTextEntry } from './keyboard.logic';

export function keepFocusedFieldInView(): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return () => undefined;
  let timer: number | undefined;
  const bring = () => {
    window.clearTimeout(timer);
    // After the keyboard has finished resizing the view.
    timer = window.setTimeout(() => {
      const el = document.activeElement;
      if (!(el instanceof HTMLElement) || !isTextEntry(el.tagName, (el as HTMLInputElement).type ?? '')) return;
      el.scrollIntoView({ block: 'center', behavior: 'auto' });
    }, 250);
  };
  const onVisible = () => {
    if (document.visibilityState === 'visible') bring();
  };
  const vv = window.visualViewport;
  vv?.addEventListener('resize', bring);
  window.addEventListener('resize', bring);
  document.addEventListener('visibilitychange', onVisible);
  window.addEventListener('focus', bring);
  return () => {
    window.clearTimeout(timer);
    vv?.removeEventListener('resize', bring);
    window.removeEventListener('resize', bring);
    document.removeEventListener('visibilitychange', onVisible);
    window.removeEventListener('focus', bring);
  };
}
