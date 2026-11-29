// The Town tab's data: which town to frame (`GET /api/town`, api_town.rs) and
// whether the sidebar shows the tab (the owner has a resident: Home's glance,
// `/api/world/home`). The sidebar asks once when the dashboard loads, again
// when the window comes back into focus, and whenever the World card
// registers a resident (`announceTownChanged`), so the tab appears without a
// reload.
import { useEffect, useState } from 'react';
import { apiFetch } from './api';
import { getWorldHome, type WorldHome } from './world';
import { showTownTab, type TownConfigSlice, type TownTabHome } from '@/pages/town.logic';

export type TownConfig = TownConfigSlice;

export function getTownConfig(): Promise<TownConfig> {
  return apiFetch<TownConfig>('/api/town');
}

/** Fired after a resident is registered (or replaced) so the sidebar asks again. */
export const TOWN_CHANGED = 'caelza:town-changed';

export function announceTownChanged(): void {
  window.dispatchEvent(new Event(TOWN_CHANGED));
}

let shown: boolean | null = null;
let asking: Promise<void> | null = null;
const listeners = new Set<(v: boolean) => void>();

function ask(): Promise<void> {
  if (asking) return asking;
  asking = getWorldHome()
    .then((home: WorldHome) => {
      shown = showTownTab(home as unknown as TownTabHome);
    })
    .catch(() => {
      /* an older gateway or the town off: keep what we knew */
    })
    .finally(() => {
      asking = null;
      listeners.forEach((l) => l(shown === true));
    });
  return asking;
}

/** Whether the sidebar shows Town: true once the owner has a resident. */
export function useTownTabShown(): boolean {
  const [value, setValue] = useState<boolean>(shown === true);
  useEffect(() => {
    listeners.add(setValue);
    if (shown === null) void ask();
    const again = () => void ask();
    // Focus only asks while the tab is still hidden; once shown it stays.
    const onFocus = () => {
      if (shown !== true) void ask();
    };
    window.addEventListener(TOWN_CHANGED, again);
    window.addEventListener('focus', onFocus);
    return () => {
      listeners.delete(setValue);
      window.removeEventListener(TOWN_CHANGED, again);
      window.removeEventListener('focus', onFocus);
    };
  }, []);
  return value;
}
