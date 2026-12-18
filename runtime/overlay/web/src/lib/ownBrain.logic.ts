// Every agent picks its own model, whatever brain it is on (Hailey 2026-12-17).
// The pure part; lib/ownBrain.ts does the calls.
//
// The Runtime keeps the model on the brain (`providers.models.<kind>.<alias>.model`),
// not on the agent, so two agents on one brain would share one model. When an
// agent picks a model on a brain another agent is on with a different model, it
// gets its own copy of that brain instead: `<kind>.<alias>__<agent>`, made by the
// Runtime (POST /api/caelza/brains, api_caelza_brains.rs) with the brain's uri,
// extra headers (the same X-Caelza-Device id for Caelza Plus) and key, so the key
// never comes back to the page. The lists, labels and cards treat a copy as the
// brain it came from. A copy no agent is on any more is tidied away; a new key on
// the brain reaches every copy (sync).
//
// `node --experimental-strip-types --test ownBrain.logic.test.ts` runs the tests,
// so this file stays plain TypeScript with no imports.

/** Between a brain's alias and the agent its copy belongs to (api_caelza_brains.rs COPY_SEP). */
export const COPY_SEP = "__";

const NAME = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

/** The brain a ref is: itself, or for a copy (`anthropic.default__cael`) the brain it was copied from. */
export function baseOf(ref: string | null | undefined): string {
  const r = (ref ?? "").trim();
  const dot = r.indexOf(".");
  const at = r.indexOf(COPY_SEP, dot + 1);
  if (dot <= 0 || at <= dot + 1 || at + COPY_SEP.length >= r.length) return r;
  return r.slice(0, at);
}

/** Whether a ref is an agent's own copy of a brain. */
export function isCopy(ref: string | null | undefined): boolean {
  return baseOf(ref) !== (ref ?? "").trim();
}

/** Whose copy it is (`cael` for `anthropic.default__cael`), or null for a brain's own entry. */
export function copyAgent(ref: string | null | undefined): string | null {
  const r = (ref ?? "").trim();
  const base = baseOf(r);
  return base === r ? null : r.slice(base.length + COPY_SEP.length);
}

/** `agent`'s own copy of `base`. */
export function copyRef(base: string, agent: string): string {
  const b = baseOf(base);
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]*\.[A-Za-z0-9][A-Za-z0-9_-]*$/.test(b) || !NAME.test(agent)) throw new Error(`not a brain: ${JSON.stringify(base)}`);
  return `${b}${COPY_SEP}${agent}`;
}

/** Every copy of `base` among the refs. */
export function copiesOf(base: string, refs: ReadonlyArray<string>): string[] {
  const b = baseOf(base);
  return refs.filter((r) => r !== b && baseOf(r) === b);
}

/** The brains' own entries only (no copies), in order. */
export function baseRefs(refs: ReadonlyArray<string>): string[] {
  return refs.filter((r) => !isCopy(r));
}

export interface AgentOn {
  name: string;
  /** `<kind>.<alias>` it thinks with: a brain or its own copy of one. */
  provider: string | null;
}

/**
 * Where `agent` goes for `model` on `base`: the brain's own entry when no other
 * agent is on it, or the others there already have that model (sharing then
 * changes nothing for them); its own copy otherwise, so their model stays theirs.
 */
export function targetFor(
  agent: string,
  base: string,
  model: string,
  agents: ReadonlyArray<AgentOn>,
  models: Readonly<Record<string, string | null | undefined>>,
): string {
  const b = baseOf(base);
  const others = agents.filter((a) => a.name !== agent && (a.provider ?? "").trim() === b);
  if (others.length === 0) return b;
  if ((models[b] ?? "").trim() === model.trim()) return b;
  return copyRef(b, agent);
}

/** The agents on a brain or on any copy of it. */
export function agentsOn(base: string, agents: ReadonlyArray<AgentOn>): string[] {
  const b = baseOf(base);
  return agents.filter((a) => a.provider && baseOf(a.provider) === b).map((a) => a.name);
}

/** The model an agent has now: its copy's, or the brain's. */
export function modelOf(provider: string | null | undefined, models: Readonly<Record<string, string | null | undefined>>): string | null {
  const p = (provider ?? "").trim();
  if (p === "") return null;
  return (models[p] ?? null) || null;
}
