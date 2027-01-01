// What Android's Back closes first, with nothing React or browser in it.
// `node --experimental-strip-types --test src/lib/backClose.logic.test.ts`.
//
// Back used to go straight to the page before, even with a sheet, a dialog or
// the search box open on top of the page. Everything that opens on top of a
// page now says so here while it is open; the phone app asks `back()` before
// it goes anywhere (android web/BackPress.kt, through `window.caelzaBack`),
// and the newest thing that is open closes instead. Only when nothing is open
// does Back go to the page before.

export interface BackStack {
  /** Something opened on top of the page; the returned function says it closed. */
  open(close: () => void): () => void;
  /** Back was pressed: close the newest open thing. False when nothing is open. */
  back(): boolean;
  /** How many things are open. */
  size(): number;
}

/**
 * A dialog on screen that never said it was open gets one Escape from Back. `found` is the
 * dialog on screen now (null when there is none), `lastTried` the one Escape was last sent to:
 * the same one still being there means Escape does not close it, and Back goes on to the page.
 */
export function shouldTryEscape(found: unknown, lastTried: unknown): boolean {
  return found != null && found !== lastTried;
}

export function createBackStack(): BackStack {
  let next = 1;
  const layers: Array<{ id: number; close: () => void }> = [];
  return {
    open(close) {
      const id = next++;
      layers.push({ id, close });
      return () => {
        const at = layers.findIndex((l) => l.id === id);
        if (at >= 0) layers.splice(at, 1);
      };
    },
    back() {
      const top = layers.pop();
      if (!top) return false;
      try {
        top.close();
      } catch {
        // A layer that fails to close is still off the stack: the next Back goes on.
      }
      return true;
    },
    size() {
      return layers.length;
    },
  };
}
