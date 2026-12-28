// Where "Chat" goes, with nothing React in it.
// `node --experimental-strip-types --test src/lib/chatDoor.logic.test.ts`.
//
// "Chat" in the Simple menu used to open the Agents list ("Configured agents
// on this Caelza instance", a New Agent button, Cael the guide listed first),
// and the owner had to find a small bubble icon to reach their own agent. It
// now opens the chat with the owner's agent. The Agents list is still in the
// Advanced menu.

/** The guide's alias: he explains the app, he is not the owner's agent. */
const GUIDE = "cael";

/** The door: `/agent` (the router sends it on to the owner's agent's chat). */
export const CHAT_DOOR = "/agent";

/** The owner's agent: `main` when it is there, else the first one that is not Cael, else none. */
export function ownerAgentOf(aliases: ReadonlyArray<string>): string | null {
  if (aliases.includes("main")) return "main";
  return aliases.find((a) => a !== GUIDE) ?? null;
}

/**
 * Where the door leads: the owner's agent's chat; the guide's chat when he is the only one
 * there (he can help set an agent up); the Agents list when there is no agent at all or the
 * list could not be read (`aliases` null).
 */
export function chatDoorPath(aliases: ReadonlyArray<string> | null): string {
  if (!aliases) return "/agents";
  const owner = ownerAgentOf(aliases);
  if (owner) return `/agent/${encodeURIComponent(owner)}`;
  if (aliases.includes(GUIDE)) return `/agent/${GUIDE}`;
  return "/agents";
}
