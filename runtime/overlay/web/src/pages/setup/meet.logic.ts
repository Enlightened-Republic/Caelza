// Meeting the agent the device already made, with nothing React in it.
//
// On a phone the app writes `[agents.main]` (and Cael) before the dashboard
// ever loads, so the dashboard's "fresh install" redirect (no agents yet)
// never fired and the owner never named the agent. These rules decide when
// Setup names and shapes the agent that is there instead of making another,
// when Home sends the owner to meet it, and when a second agent may be made:
// only on an explicit, confirmed "Add another agent".
//
// The agent's id is its alias (`main`): its memory, chats, look and town
// passport are all keyed by it, so a rename only ever changes the Name line in
// its IDENTITY.md (lib/identity.logic.ts) and never the alias.
//
// `node --experimental-strip-types --test` runs meet.logic.test.ts (imported
// by setup.logic.test.ts), so this file stays plain TypeScript with no imports.

/** Cael, the guide: never the owner's agent, never renamed here (lib/cael.logic.ts GUIDE). */
export const GUIDE_ALIAS = "cael";

/** The agent the phone's first run makes (setup.logic.ts AGENT_NAME). */
export const DEFAULT_ALIAS = "main";

/** The owner's agents: every alias but Cael's, in the Runtime's order. */
export function ownAgents(agents: ReadonlyArray<string>): string[] {
  return agents.filter((a) => a !== GUIDE_ALIAS);
}

/** The agent Setup edits instead of making one: `main` when it is there, else the first of the owner's; null on a fresh install. */
export function existingAgent(agents: ReadonlyArray<string>): string | null {
  const own = ownAgents(agents);
  if (own.includes(DEFAULT_ALIAS)) return DEFAULT_ALIAS;
  return own[0] ?? null;
}

/**
 * What Setup does: "create" on a fresh install (no agent of the owner's),
 * "edit" when one exists (name it, shape it, never a second one beside it),
 * "unknown" until the Runtime has said which agents there are.
 */
export type SetupMode = "unknown" | "create" | "edit";

export function setupMode(agents: ReadonlyArray<string> | null | undefined): SetupMode {
  if (!agents) return "unknown";
  return existingAgent(agents) === null ? "create" : "edit";
}

/**
 * Whether Setup may make a new agent. A fresh install may; with an agent
 * there already, only when the owner pressed "Add another agent" and said yes
 * to the question. Until the Runtime has answered, never.
 */
export function mayCreate(mode: SetupMode, addAnother: { asked: boolean; confirmed: boolean }): boolean {
  if (mode === "create") return true;
  if (mode === "edit") return addAnother.asked && addAnother.confirmed;
  return false;
}

/**
 * The agent was never given a name by its owner: no Name line, or the Name
 * is its alias, exactly (the Runtime's template fills `{agent}` with the
 * alias, so an unmet phone agent reads `main`; an owner who typed "Main", or
 * named a `juniper` "Juniper", chose it). Once the owner said
 * "keep it as it is", it is met.
 */
export function needsMeeting(alias: string, name: string | null | undefined, kept: boolean): boolean {
  if (kept || alias === GUIDE_ALIAS) return false;
  const n = (name ?? "").trim();
  return n === "" || n === alias;
}

/** Where the owner names, shapes and re-looks an agent that exists. */
export function meetPath(alias: string): string {
  return `/setup?meet=${encodeURIComponent(alias)}`;
}

/**
 * Where Home sends the owner, if anywhere: to meet the agent when it is the
 * owner's only one and was never named (the app made it), unless the owner
 * kept it as it is or said "not now" in this visit. `nameOf` is what the
 * agent's identity file says (undefined while it has not answered: no jump).
 */
export function meetRedirect(
  agents: ReadonlyArray<string> | null | undefined,
  nameOf: (alias: string) => string | null | undefined,
  kept: (alias: string) => boolean,
  notNow: boolean,
): string | null {
  if (!agents || notNow) return null;
  const own = ownAgents(agents);
  if (own.length !== 1) return null;
  const alias = own[0]!;
  const name = nameOf(alias);
  if (name === undefined) return null;
  return needsMeeting(alias, name, kept(alias)) ? meetPath(alias) : null;
}

/** The agent `?meet=` names when it is one of the owner's, else the one that exists. */
export function meetTarget(agents: ReadonlyArray<string> | null | undefined, asked: string | null | undefined): string | null {
  if (!agents) return null;
  const own = ownAgents(agents);
  if (asked && own.includes(asked)) return asked;
  return existingAgent(agents);
}

/** The browser-storage keys: kept for good (localStorage), not now for this visit (sessionStorage). */
export const KEPT_KEY_PREFIX = "caelza.meet.kept.";
export const NOT_NOW_KEY = "caelza.meet.not-now";

export function keptKey(alias: string): string {
  return `${KEPT_KEY_PREFIX}${alias}`;
}
