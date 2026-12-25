// Caelza: giving the agent that is already here a new brain (its own key, or
// the local model), the pure part; lib/brain.ts does the writes.
//
// The full wizard (/quickstart, "Advanced setup") only ever makes a NEW agent:
// with one there already it either refuses ("agent `main` already exists") or
// makes a second agent with the key, and the owner's own agent keeps the brain
// it had. So a key typed there never reached the agent the owner talks to.
// Changing the brain is a few config writes on the agent itself instead: the
// same keys the phone app's "Bring your own key" writes (FirstRun.keyConfig):
// the provider's model and fields under providers.models.<type>.<alias>, then
// the agent pointed at that provider. Then the Runtime reloads so the next
// chat uses it.

export type BrainDoor = "key" | "local";

/** Upstream's staged provider (Quickstart.tsx `StagedProvider`, setup.logic.ts). */
export interface StagedBrain {
  provider_type: string;
  alias: string;
  model: string;
  fields: Record<string, string>;
}

/** One config write (lib/api.ts `PatchOp`), dotted path. */
export interface BrainOp {
  op: "replace";
  path: string;
  value: string;
}

/** The phone's two profiles (android RuntimeStore): a short one for the local model, the full one for a key. */
export const PHONE_LOCAL_PROFILE = "phone_chat";
export const PHONE_KEY_PROFILE = "phone";

const NAME = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

/** `/setup?brain=key` opens the key door for the agent that is there; `brain=local` the local one. */
export function brainDoor(param: string | null | undefined): BrainDoor | null {
  const p = (param ?? "").trim().toLowerCase();
  return p === "key" || p === "local" ? p : null;
}

/** `<type>.<alias>`, what `agents.<a>.model_provider` holds. */
export function providerRef(staged: StagedBrain): string {
  return `${staged.provider_type}.${staged.alias}`;
}

/**
 * The writes that give `agent` the staged provider: its model, its fields (the
 * key among them; empty ones left out, in a fixed order), then the agent on it,
 * last, so a failure before it never leaves the agent pointing at half a provider.
 * Never makes another agent. Names that are not plain words are refused rather
 * than written as some other path.
 */
export function brainOps(agent: string, staged: StagedBrain): BrainOp[] {
  for (const [what, v] of [
    ["agent", agent],
    ["provider", staged.provider_type],
    ["alias", staged.alias],
  ] as const) {
    if (!NAME.test(v)) throw new Error(`not a ${what} name: ${JSON.stringify(v)}`);
  }
  const model = staged.model.trim();
  if (model === "") throw new Error("no model chosen");
  const prefix = `providers.models.${staged.provider_type}.${staged.alias}`;
  const ops: BrainOp[] = [{ op: "replace", path: `${prefix}.model`, value: model }];
  for (const k of Object.keys(staged.fields).sort()) {
    const v = (staged.fields[k] ?? "").trim();
    if (v === "" || k === "model") continue;
    if (!NAME.test(k)) throw new Error(`not a field name: ${JSON.stringify(k)}`);
    ops.push({ op: "replace", path: `${prefix}.${k}`, value: v });
  }
  ops.push({ op: "replace", path: `agents.${agent}.model_provider`, value: providerRef(staged) });
  return ops;
}

/**
 * On a phone the local model runs the agent on the short `phone_chat` profiles
 * (a few tools, a short history); a key brain reads a full prompt in a moment,
 * so it goes to the full `phone` profiles, as the app's own key door does. Only
 * when the agent is on the short one and the full one exists; a computer's
 * profiles are left alone.
 */
export function profileOps(
  agent: string,
  door: BrainDoor,
  current: { risk: string | null; runtime: string | null },
  have: { risk: ReadonlyArray<string>; runtime: ReadonlyArray<string> },
): BrainOp[] {
  if (door !== "key") return [];
  const ops: BrainOp[] = [];
  if (current.risk === PHONE_LOCAL_PROFILE && have.risk.includes(PHONE_KEY_PROFILE)) {
    ops.push({ op: "replace", path: `agents.${agent}.risk_profile`, value: PHONE_KEY_PROFILE });
  }
  if (current.runtime === PHONE_LOCAL_PROFILE && have.runtime.includes(PHONE_KEY_PROFILE)) {
    ops.push({ op: "replace", path: `agents.${agent}.runtime_profile`, value: PHONE_KEY_PROFILE });
  }
  return ops;
}

/** Saved only when the agent reads back the provider it was given. */
export function brainTook(readBack: unknown, staged: StagedBrain): boolean {
  return typeof readBack === "string" && readBack.trim() === providerRef(staged);
}

/** What a brain card on the Simple Dashboard does when tapped. */
export type BrainCardAction =
  | { kind: "none" }
  /** The phone app's own Set up with Cael, at this door (window.caelzaShell.openSetup). */
  | { kind: "shell"; door: BrainDoor }
  /** The web setup for the agent that is there, at this door. */
  | { kind: "web"; to: string };

/**
 * A card that is "soon" does nothing (and looks it). On the phone app the key
 * and local doors open the app's own Set up with Cael at that door (it fetches
 * the local model and writes the key the way the app does); anywhere else, or an
 * older app without the bridge's method, the web setup at that door.
 */
export function brainCardAction(kind: "local" | "plus" | "key", soon: boolean, shellCanOpenSetup: boolean): BrainCardAction {
  if (soon) return { kind: "none" };
  // Caelza Plus is set up in one place on every device: its card in Connections.
  if (kind === "plus") return { kind: "web", to: "/connections#plus" };
  if (shellCanOpenSetup) return { kind: "shell", door: kind };
  return { kind: "web", to: `/setup?brain=${kind}` };
}
