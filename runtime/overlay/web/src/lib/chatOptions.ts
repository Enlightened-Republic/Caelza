// The chat's options on a phone (lib/chatOptions.logic.ts has the rules): is
// this a phone-width screen, and did the owner open the options there.
import { useCallback, useEffect, useState } from 'react';
import { NARROW_QUERY, OPTIONS_KEY, parseOptionsOpen, storedOptionsOpen } from './chatOptions.logic';

function matches(): boolean {
  try {
    return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(NARROW_QUERY).matches;
  } catch {
    return false;
  }
}

/** True at phone width; follows the window (a rotated phone, a resized browser). */
export function useNarrowScreen(): boolean {
  const [narrow, setNarrow] = useState(matches);
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined;
    const mq = window.matchMedia(NARROW_QUERY);
    const onChange = () => setNarrow(mq.matches);
    onChange();
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return narrow;
}

/** The owner's choice on a phone, kept across visits: [open, toggle]. */
export function useChatOptionsOpen(): [boolean, () => void] {
  const [open, setOpen] = useState(() => {
    try { return parseOptionsOpen(localStorage.getItem(OPTIONS_KEY)); } catch { return false; }
  });
  const toggle = useCallback(() => {
    setOpen((prev) => {
      const next = !prev;
      try { localStorage.setItem(OPTIONS_KEY, storedOptionsOpen(next)); } catch { /* private mode: the choice lasts this visit */ }
      return next;
    });
  }, []);
  return [open, toggle];
}
