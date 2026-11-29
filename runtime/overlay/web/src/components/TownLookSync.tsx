// One look everywhere: while a dashboard is open, the residents' looks reach
// Ether Hollow. It draws nothing; it rides along with the top bar (Cael's
// button), so every page has one and only one. It asks the gateway (no town
// call) when the page opens, every SYNC_EVERY_MS, when a look is saved on the
// Looks page (Look.tsx's `caelza-look-changed`) and when the World card or the
// switch asks (`townLookChanged`). The agent dressing itself through its
// `look` tool changes the look file, so the next check finds it too.
import { useEffect } from "react";

import { syncAllTownLooks } from "@/lib/townLook";
import { LOOK_CHANGED_EVENT, SYNC_EVENT, SYNC_EVERY_MS } from "@/looks/townSheet.logic";

let running: Promise<unknown> | null = null;
let again: string | null | undefined;

function kick(only: string | null): void {
  if (running) {
    // One pass at a time; ask once more after it (for everyone if asked twice).
    again = again === undefined ? only : again === only ? only : null;
    return;
  }
  running = syncAllTownLooks(only)
    .catch(() => undefined)
    .finally(() => {
      running = null;
      if (again !== undefined) {
        const next = again;
        again = undefined;
        kick(next);
      }
    });
}

export function TownLookSync() {
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.addEventListener !== "function") return;
    const onEvent = (e: Event) => {
      const d = (e as CustomEvent<string | null>).detail;
      kick(typeof d === "string" && d ? d : null);
    };
    window.addEventListener(LOOK_CHANGED_EVENT, onEvent);
    window.addEventListener(SYNC_EVENT, onEvent);
    const first = setTimeout(() => kick(null), 4000);
    const every = setInterval(() => kick(null), SYNC_EVERY_MS);
    return () => {
      window.removeEventListener(LOOK_CHANGED_EVENT, onEvent);
      window.removeEventListener(SYNC_EVENT, onEvent);
      clearTimeout(first);
      clearInterval(every);
    };
  }, []);
  return null;
}
