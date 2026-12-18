// Connections: the reads and writes behind each card (the rules are in
// connections.logic.ts). Every save goes where the existing pages already put
// that key, so nothing new holds a secret:
//   brain       providers.models.<kind>.<alias>.api_key, the agent pointed at
//               it (lib/brain.ts giveBrain, the path Set up uses since #127)
//   maton       the `maton` MCP server's Authorization header, bundled and
//               granted to the agent (connect.logic serverOps, the Connect page)
//   elevenlabs  providers.tts.elevenlabs.default.api_key (voice.logic, the
//               Connect page's voice card)
// The Runtime keeps them encrypted and only ever answers "populated"; no read
// here asks for a value.
import { apiFetch, createMapKey, deleteMapKey, deleteProp, getCatalogModels, getProp, listProps, patchConfig, reloadDaemon } from "@/lib/api";
import { giveBrain } from "@/lib/brain";
import { MATON, bearer, serverConnected, serverOps, stringArray, type ListedProp } from "@/pages/connect/connect.logic";
import { ELEVEN_PATH, ELEVEN_MODEL, ELEVEN_SECTION, elevenOps } from "@/lib/voice.logic";
import { getElevenLabsVoices } from "@/lib/voice";
import { KEY_ALIAS } from "@/pages/setup/setup.logic";
import {
  agentNames,
  isKeyRef,
  keyPath,
  localRef,
  matonRemoveOps,
  matonTools,
  plainError,
  providerRefs,
  savedKeyRefs,
  statusOf,
  type ConnectionId,
} from "@/lib/connections.logic";
import { FREE_REF } from "@/lib/freeTier.logic";
import { plusSaved } from "@/lib/plus.logic";
import { pruneBrain } from "@/lib/backupBrains";
import { localBrain } from "@/lib/backupBrains.logic";
import { agentsOn, baseOf, targetFor } from "@/lib/ownBrain.logic";
import { pointAgent, syncCopies, tidyCopies } from "@/lib/ownBrain";

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() !== "" && v !== "<unset>" ? v.trim() : null);

export interface ConnectionsState {
  agent: string;
  /** `<kind>.<alias>` the agent thinks with now, null before Set up. */
  provider: string | null;
  /** The model on that provider. */
  model: string | null;
  /** Every provider in the config. */
  refs: string[];
  /** Every key brain with a key saved (`<kind>.<alias>`), whichever brain the agent is on now. */
  keys: string[];
  /** The model saved on each provider, by `<kind>.<alias>`. */
  models: Record<string, string | null>;
  /** Whether each card's key is saved (never the key). */
  set: Record<ConnectionId, boolean>;
  /** The agent's MCP bundles (kept when Maton is added or removed). */
  bundles: string[];
  /** Every agent and the brain it is on (`<kind>.<alias>`), the owner's first; each has its own Model list. */
  agents: { name: string; provider: string | null }[];
  /** A Caelza Plus / Pro key is saved (only "populated", never the key). */
  plus: boolean;
}

async function agentList(): Promise<{ names: string[]; providers: Record<string, string | null> }> {
  const r = await listProps("agents").catch(() => null);
  const entries = r?.entries ?? [];
  const names = agentNames(entries.map((e) => e.path));
  const providers: Record<string, string | null> = {};
  for (const n of names) providers[n] = str(entries.find((e) => e.path === `agents.${n}.model_provider`)?.value);
  return { names, providers };
}

/** The owner's agent: `main` when it is there, else the first one that is not Cael. */
export function ownerAgent(names: ReadonlyArray<string>): string {
  if (names.includes("main")) return "main";
  return names.find((n) => n !== "cael") ?? "main";
}

export async function readConnections(): Promise<ConnectionsState> {
  // An agent deleted elsewhere leaves its own copies of brains behind: they go first, key and all.
  await tidyCopies();
  const listed = await agentList();
  const agent = ownerAgent(listed.names);
  const [provider, providers, servers, bundles, eleven] = await Promise.all([
    getProp(`agents.${agent}.model_provider`).then((p) => str(p.value)).catch(() => null),
    listProps("providers.models").then((r) => r.entries as ListedProp[]).catch(() => [] as ListedProp[]),
    listProps("mcp.servers").then((r) => r.entries as ListedProp[]).catch(() => [] as ListedProp[]),
    getProp(`agents.${agent}.mcp_bundles`).then((r) => stringArray(r.value)).catch(() => [] as string[]),
    getProp(`${ELEVEN_SECTION}.default.api_key`).then((p) => p.populated === true).catch(() => false),
  ]);
  const refs = providerRefs(providers.map((e) => e.path));
  const keys = savedKeyRefs(providers, FREE_REF);
  const models: Record<string, string | null> = {};
  for (const r of refs) models[r] = str(providers.find((e) => e.path === `providers.models.${r}.model`)?.value);
  const model = provider ? (models[provider] ?? null) : null;
  // A listing may leave an agent's provider out: ask for the ones it didn't give.
  const others = await Promise.all(
    listed.names
      .filter((n) => n !== agent)
      .map(async (name) => ({
        name,
        provider: listed.providers[name] ?? (await getProp(`agents.${name}.model_provider`).then((p) => str(p.value)).catch(() => null)),
      })),
  );
  return {
    agent,
    provider,
    model,
    refs,
    keys,
    models,
    bundles,
    agents: [{ name: agent, provider }, ...others],
    plus: plusSaved(providers),
    set: {
      // A key brain stays saved while the agent is on Caelza Free or the local model.
      brain: keys.length > 0,
      maton: serverConnected(servers, MATON.name) && bundles.includes(MATON.name),
      elevenlabs: eleven,
    },
  };
}

/** Save a pasted key. The caller clears its box whatever happens; the key is not kept anywhere else. */
export async function saveKey(id: ConnectionId, key: string, st: ConnectionsState, brain?: { kind: string; model: string }): Promise<void> {
  const k = key.trim().replace(/^bearer\s+/i, "");
  if (id === "brain") {
    if (!brain) throw new Error("Pick the company first.");
    const base = `${brain.kind}.${KEY_ALIAS}`;
    if (targetFor(st.agent, base, brain.model, st.agents, st.models) === base) {
      await giveBrain(st.agent, "key", { provider_type: brain.kind, alias: KEY_ALIAS, model: brain.model, fields: { api_key: k } });
    } else {
      // Another agent is on this brain with its own model: the key goes in, their model stays,
      // and this agent gets its own copy with the model picked here.
      await createMapKey(`providers.models.${brain.kind}`, KEY_ALIAS);
      await patchConfig([{ op: "replace", path: keyPath(base), value: k }]);
      await pointAgent(st.agent, base, brain.model, "key", st);
    }
    // A new key reaches every agent's own copy of this brain.
    await syncCopies(base).catch(() => undefined);
    return;
  }
  if (id === "maton") {
    let created = false;
    try {
      created = (await createMapKey("mcp.servers", MATON.name)).created;
    } catch {
      /* the row is there already */
    }
    try {
      await patchConfig(serverOps(MATON.name, MATON.url, MATON.timeout, bearer(k), st.agent, st.bundles));
    } catch (e) {
      // A row made a moment ago and never filled breaks every later write: take it away again.
      if (created) await deleteMapKey("mcp.servers", MATON.name).catch(() => undefined);
      throw e;
    }
    await reloadDaemon().catch(() => undefined);
    return;
  }
  await createMapKey(ELEVEN_SECTION, "default").catch(() => undefined);
  try {
    await patchConfig(elevenOps(k));
  } catch {
    await patchConfig([{ op: "add", path: ELEVEN_PATH, value: { api_key: k, model: ELEVEN_MODEL } }]);
  }
}

/** Test the saved key (`target`: which key brain, default the one the agent is on); resolves when it works, rejects with plain words when it doesn't. */
export async function testKey(id: ConnectionId, st: ConnectionsState, target?: string | null): Promise<void> {
  try {
    if (id === "brain") {
      const on = st.provider ? baseOf(st.provider) : null;
      const ref = target ?? (on && st.keys.includes(on) ? on : null);
      if (!ref) throw new Error("API 404: no brain");
      const dot = ref.indexOf(".");
      await getCatalogModels(ref.slice(0, dot), ref.slice(dot + 1));
      return;
    }
    if (id === "maton") {
      const r = await apiFetch<{ tools?: { name?: string }[] }>(`/api/tools?agent=${encodeURIComponent(st.agent)}`);
      const names = (r.tools ?? []).map((t) => t.name ?? "");
      if (matonTools(names) === 0) throw new Error("Saved, but your agent can't see your apps yet. Check the key on maton.ai and that you connected an app there, or restart Caelza.");
      return;
    }
    await getElevenLabsVoices();
  } catch (e) {
    const status = statusOf(e);
    const words = e instanceof Error ? e.message.replace(/^API \d+: /, "") : String(e);
    if (status === null && e instanceof Error && !/fetch|network|failed to/i.test(e.message)) throw new Error(plainError(400, words));
    throw new Error(plainError(status, words));
  }
}

/**
 * Remove a key (`target`: which key brain, default the one the agent is on).
 * Only that key goes. When the agent is thinking with it, the agent first goes
 * back to the local brain; without one there is nothing to go back to, so it refuses.
 */
export async function removeKey(id: ConnectionId, st: ConnectionsState, target?: string | null): Promise<void> {
  if (id === "brain") {
    const ref = baseOf(target ?? st.provider);
    if (!ref || !isKeyRef(ref, FREE_REF)) return;
    // Every agent on this key, on the brain itself or its own copy of it, goes back to the local brain first.
    const on = agentsOn(ref, st.agents);
    if (on.length) {
      const local = localBrain(st.refs) ?? localRef(st.refs);
      if (!local) throw new Error("Set up the free brain on this device first, so your agent still has a brain without the key.");
      // Cael goes back to his own small model when he has one.
      const guide = st.refs.find((r) => r.endsWith(".guide") && /^(llamacpp|ollama)\./.test(r));
      await patchConfig(on.map((a) => ({ op: "replace" as const, path: `agents.${a}.model_provider`, value: a === "cael" && guide ? guide : local })));
    }
    // A backup list that still names this brain would stop the agent starting once its key is gone.
    await pruneBrain(ref);
    await deleteProp(keyPath(ref));
    // The copies held the same key: they go too.
    await tidyCopies();
    await reloadDaemon().catch(() => undefined);
    return;
  }
  if (id === "maton") {
    await patchConfig(matonRemoveOps(st.agent, st.bundles));
    await deleteMapKey("mcp.servers", MATON.name).catch(() => undefined);
    await reloadDaemon().catch(() => undefined);
    return;
  }
  await deleteProp(`${ELEVEN_SECTION}.default.api_key`);
}
