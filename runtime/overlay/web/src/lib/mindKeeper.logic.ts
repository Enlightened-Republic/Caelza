// Every agent comes with Xanima, the Mind. Making one sets this wish down, and the dashboard sees
// it through in the background: install the Mind where this device can, point the Runtime at it,
// then reload when no chat is open, since a reload would cut an answer off. No React and no
// browser in here; components/MindKeeper.tsx does the asking.

/** Set when an agent is made, gone once the Mind is on. A page closed half way picks it up again. */
export const MIND_WISH = "caelza.mind.wanted";

export interface MindNow {
  can_install: boolean;
  installed: boolean;
  healthy?: boolean;
  running: boolean;
  finished: boolean;
  error: string | null;
}

/** `use`: it runs, so point the Runtime at it. `give_up`: this device cannot, or it failed; the Memory page says why. */
export type MindStep = "install" | "wait" | "use" | "give_up";

export function mindStep(now: MindNow, asked: boolean): MindStep {
  if (now.running) return "wait";
  if (now.installed && now.healthy === true) return "use";
  if (now.finished && now.error) return "give_up";
  if (!now.can_install) return "give_up";
  // Installed and still waking up after we asked: give it its moment.
  return asked ? "wait" : "install";
}

/** A reload restarts the Runtime: never with a chat on the screen or a sign-in to the town under way. */
export function mayReload(pathname: string, townLink: string | null): boolean {
  return !/\/agent\//.test(pathname) && townLink !== "waiting";
}
