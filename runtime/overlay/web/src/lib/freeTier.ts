// Caelza Free: turning it on and off (rules in freeTier.logic.ts). On writes
// the relay as the agent's provider through the same path as an own key
// (lib/brain.ts giveBrain); off puts back the brain the agent had.
import { createMapKey, getMapKeys, getProp, patchConfig, reloadDaemon } from "@/lib/api";
import { giveBrain } from "@/lib/brain";
import { baseOf, isCopy, targetFor, type AgentOn } from "@/lib/ownBrain.logic";
import { ownCopy, syncCopies, tidyCopies } from "@/lib/ownBrain";
import {
  FREE_ACCEPTED_KEY,
  FREE_PREV_PREFIX,
  FREE_RELAY_KEY,
  FREE_ALIAS,
  FREE_PROVIDER_TYPE,
  FREE_REF,
  activeRelay,
  freeProviderOps,
  freeStaged,
  isFree,
  restoreOps,
} from "@/lib/freeTier.logic";

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    /* private mode */
  }
}

/** The relay to use on this device, or null while Caelza Free isn't switched on. */
export function freeRelay(): string | null {
  return activeRelay(read(FREE_RELAY_KEY));
}

export function setRelayOverride(url: string | null): void {
  write(FREE_RELAY_KEY, url && url.trim() !== "" ? url.trim() : null);
}

export function freeAccepted(): boolean {
  return read(FREE_ACCEPTED_KEY) === "yes";
}

export function setFreeAccepted(yes: boolean): void {
  write(FREE_ACCEPTED_KEY, yes ? "yes" : null);
}

/**
 * Put `agent` on Caelza Free, remembering the brain it had. With `st` (every
 * agent and the model on each brain), an agent whose model differs from the
 * others' already on Caelza Free gets its own copy of it (ownBrain.logic targetFor).
 */
export async function turnOnFree(
  agent: string,
  current: string | null,
  model?: string,
  st?: { agents: ReadonlyArray<AgentOn>; models: Readonly<Record<string, string | null | undefined>> },
): Promise<void> {
  const relay = freeRelay();
  if (!relay) throw new Error("Caelza Free isn't switched on yet.");
  const staged = freeStaged(relay, model);
  if (st) {
    const target = targetFor(agent, FREE_REF, staged.model, st.agents, st.models);
    if (target !== FREE_REF) {
      await ensureFreeProvider();
      await ownCopy(FREE_REF, agent, staged.model);
      staged.alias = target.slice(target.indexOf(".") + 1);
    }
  }
  if (current && !isFree(current)) write(FREE_PREV_PREFIX + agent, current);
  // The door decides the phone's profiles: a cloud brain reads a full prompt quickly, like a key.
  await giveBrain(agent, agent === "cael" ? "local" : "key", staged);
  if (st) await tidyCopies();
}

/**
 * Make sure Caelza Free's provider entry is in the config so its models can be
 * listed, without moving any agent onto it (freeTier.logic freeProviderOps).
 * Saved keys and every other provider are left as they are.
 */
export async function ensureFreeProvider(): Promise<boolean> {
  const relay = freeRelay();
  if (!relay) return false;
  const prefix = `providers.models.${FREE_PROVIDER_TYPE}.${FREE_ALIAS}`;
  const val = (p: { value?: unknown }) => (typeof p.value === "string" && p.value !== "<unset>" ? p.value : null);
  const [uri, model] = await Promise.all([
    getProp(`${prefix}.uri`).then(val).catch(() => null),
    getProp(`${prefix}.model`).then(val).catch(() => null),
  ]);
  const ops = freeProviderOps(relay, { uri, model });
  if (ops.length === 0) return true;
  await createMapKey(`providers.models.${FREE_PROVIDER_TYPE}`, FREE_ALIAS).catch(() => undefined);
  await patchConfig(ops);
  // A new relay address reaches every agent's own copy of Caelza Free too.
  await syncCopies(FREE_REF).catch(() => undefined);
  return true;
}

/** The agent left Caelza Free some other way (the model picker): forget the brain it was to go back to. */
export function forgetFreePrevious(agent: string): void {
  write(FREE_PREV_PREFIX + agent, null);
}

/** Back to the brain `agent` had before Caelza Free; false when there was none to go back to. */
export async function turnOffFree(agent: string): Promise<boolean> {
  let prev = read(FREE_PREV_PREFIX + agent);
  // The agent's own copy it was on may have been tidied away since: the brain itself then.
  if (prev && isCopy(prev)) {
    const dot = prev.indexOf(".");
    const have = await getMapKeys(`providers.models.${prev.slice(0, dot)}`).then((r) => r.keys).catch(() => null);
    if (have && !have.includes(prev.slice(dot + 1))) prev = baseOf(prev);
  }
  const ops = restoreOps(agent, prev);
  if (ops.length === 0) return false;
  await patchConfig(ops);
  write(FREE_PREV_PREFIX + agent, null);
  await reloadDaemon().catch(() => undefined);
  return true;
}
