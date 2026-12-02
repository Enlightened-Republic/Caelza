// The layout choice on this device (lib/simple.logic.ts): read it, change it,
// hear it change, and tell the Android app's status strip (window.caelzaShell).
import { useEffect, useState } from "react";

import { LAYOUT_EVENT, LAYOUT_KEY, parseLayout, type LayoutMode } from "./simple.logic";

export type { LayoutMode } from "./simple.logic";

export function getLayoutMode(): LayoutMode {
  try {
    return parseLayout(window.localStorage.getItem(LAYOUT_KEY));
  } catch {
    return "simple";
  }
}

export function setLayoutMode(mode: LayoutMode): void {
  try {
    window.localStorage.setItem(LAYOUT_KEY, mode);
  } catch {
    // Private mode: the choice lasts this visit.
  }
  window.dispatchEvent(new CustomEvent(LAYOUT_EVENT, { detail: { mode } }));
}

/** The current layout; every page using it re-renders when it changes (here or in another tab). */
export function useLayoutMode(): LayoutMode {
  const [mode, setMode] = useState<LayoutMode>(getLayoutMode);
  useEffect(() => {
    const again = () => setMode(getLayoutMode());
    const onStorage = (e: StorageEvent) => {
      if (e.key === LAYOUT_KEY) again();
    };
    window.addEventListener(LAYOUT_EVENT, again);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(LAYOUT_EVENT, again);
      window.removeEventListener("storage", onStorage);
    };
  }, []);
  return mode;
}

/** True in Simple. */
export function useSimple(): boolean {
  return useLayoutMode() === "simple";
}

interface ShellBridge {
  setLayout(mode: string, name: string, pronoun: string): void;
}

/** The Android app's status strip, when the dashboard is inside it (MainActivity's ShellBridge). */
export function tellShell(mode: LayoutMode, name: string, pronoun: string): void {
  const shell = (window as unknown as { caelzaShell?: ShellBridge }).caelzaShell;
  if (!shell || typeof shell.setLayout !== "function") return;
  try {
    shell.setLayout(mode, name, pronoun);
  } catch {
    // An older app without the bridge's method: its strip stays as it was.
  }
}
