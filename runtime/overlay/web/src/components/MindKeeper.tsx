// Sees a new agent's Mind through, on whichever page is open (lib/mindKeeper.logic.ts). It draws
// nothing; the top bar holds one. The Memory page shows the same install as it goes.
import { useEffect } from "react";

import { getProp, patchConfig, reloadDaemon } from "@/lib/api";
import { getMindInstall, moveMemories, startMindInstall, syncMindTraits } from "@/lib/mind";
import { MIND_WISH, mayReload, mindStep } from "@/lib/mindKeeper.logic";
import { getTownLink } from "@/lib/world";
import { installBackendOps } from "@/pages/mind.install.logic";

const EVERY_MS = 4_000;
/** Give up after this many looks (about half an hour); the next page load starts over. */
const MOST = 450;
const WISHED = "caelza:mind-wished";

function wish(): string | null {
  try {
    return window.localStorage.getItem(MIND_WISH);
  } catch {
    return null;
  }
}

function forget(): void {
  try {
    window.localStorage.removeItem(MIND_WISH);
  } catch {
    /* private mode: there was no wish either */
  }
}

/** This agent should have the Mind. Called when it is made. */
export function wishForMind(alias: string): void {
  try {
    window.localStorage.setItem(MIND_WISH, alias);
  } catch {
    return; // private mode: the Memory page's own button still does it
  }
  window.dispatchEvent(new Event(WISHED));
}

export function MindKeeper() {
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let gone = false;
    let running = false;

    const look = async (asked: boolean, looks: number): Promise<void> => {
      const again = (nowAsked: boolean) => {
        if (gone || looks >= MOST) running = false;
        else timer = setTimeout(() => void look(nowAsked, looks + 1), EVERY_MS);
      };
      const alias = wish();
      if (gone || !alias) {
        running = false;
        return;
      }
      try {
        const step = mindStep(await getMindInstall(), asked);
        if (step === "give_up") {
          forget();
          running = false;
          return;
        }
        if (step === "install") {
          await startMindInstall();
          again(true);
          return;
        }
        if (step === "wait") {
          again(asked);
          return;
        }
        const backend = (await getProp("memory.backend").catch(() => null))?.value;
        if (backend !== "xanima") {
          const link = await getTownLink(alias).catch(() => null);
          if (!mayReload(window.location.pathname, link?.state ?? null)) {
            again(asked);
            return;
          }
          // What it remembers already comes along first. This throws when the Mind does not take the
          // agents' keys, and then nothing is switched.
          await moveMemories();
          await patchConfig(installBackendOps());
          await reloadDaemon();
        }
        await syncMindTraits(alias).catch(() => undefined);
        forget();
        running = false;
      } catch {
        again(asked); // the Runtime did not answer just now
      }
    };
    const start = () => {
      if (running || gone || !wish()) return;
      running = true;
      void look(false, 0);
    };
    window.addEventListener(WISHED, start);
    start();
    return () => {
      gone = true;
      clearTimeout(timer);
      window.removeEventListener(WISHED, start);
    };
  }, []);
  return null;
}
