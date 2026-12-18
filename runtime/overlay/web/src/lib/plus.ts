// Caelza Plus / Pro: the reads and writes behind the card (rules in
// plus.logic.ts). The key goes where every other brain key goes, the
// Runtime's own secret store (providers.models.custom.caelza_plus.api_key),
// and never comes back: the card's numbers are read by the Runtime itself
// (GET /api/caelza/plus, api_caelza_plus.rs), server to server.
import { apiFetch, createMapKey, deleteProp, listProps, patchConfig, putProp, reloadDaemon } from "@/lib/api";
import { FREE_RELAY_KEY, activeRelay } from "@/lib/freeTier.logic";
import { pruneBrain } from "@/lib/backupBrains";
import {
  DEVICE_HEADER_PATH,
  PLUS_ALIAS,
  PLUS_PREFIX,
  PLUS_PROVIDER_TYPE,
  PLUS_REF,
  PLUS_DEVICE_KEY,
  PLUS_SNAPSHOT_KEY,
  hasDevice,
  newDeviceId,
  parseMe,
  plainPlusError,
  plusKey,
  plusOps,
  plusSaved,
  readSnapshot,
  snapshotJson,
  type Billing,
  type PlusMe,
} from "@/lib/plus.logic";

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

/** The relay Plus uses: the same one as Caelza Free (its "Relay address (for testing)" box applies to both). */
export function plusRelay(): string | null {
  return activeRelay(read(FREE_RELAY_KEY));
}

export interface PlusConfig {
  /** A Plus key is saved (only "populated" is ever read, never the key). */
  saved: boolean;
  /** This install has its device id already. */
  device: boolean;
  uri: string | null;
  model: string | null;
}

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() !== "" && v !== "<unset>" ? v.trim() : null);

export async function readPlus(): Promise<PlusConfig> {
  const r = await listProps(PLUS_PREFIX).catch(() => null);
  const entries = (r?.entries ?? []) as { path: string; populated?: boolean; value?: unknown }[];
  return {
    saved: plusSaved(entries),
    device: hasDevice(entries),
    uri: str(entries.find((e) => e.path === `${PLUS_PREFIX}.uri`)?.value),
    model: str(entries.find((e) => e.path === `${PLUS_PREFIX}.model`)?.value),
  };
}

/** What a check found: the numbers, or plain words for what went wrong. */
export type PlusCheck = { ok: true; me: PlusMe } | { ok: false; message: string };

function randomId(): string {
  const c = globalThis.crypto as Crypto | undefined;
  if (c && typeof c.randomUUID === "function") return c.randomUUID();
  const bytes = new Uint8Array(16);
  if (!c) throw new Error("no secure random numbers here");
  c.getRandomValues(bytes);
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function asCheck(answer: { configured?: boolean; status?: number | null; body?: unknown }, billing: Billing | null): PlusCheck {
  if (answer.configured === false) return { ok: false, message: "No Caelza Plus key is saved yet." };
  const status = typeof answer.status === "number" ? answer.status : null;
  if (status !== null && status >= 200 && status < 300) {
    const me = parseMe(answer.body);
    if (me) {
      write(PLUS_SNAPSHOT_KEY, snapshotJson(me, Date.now()));
      return { ok: true, me };
    }
  }
  return { ok: false, message: plainPlusError(status, answer.body, billing) };
}

/** Test a pasted key before it is saved (the Runtime asks the relay; the key isn't kept). */
export async function testPastedKey(raw: string, billing: Billing): Promise<PlusCheck> {
  const key = plusKey(raw);
  if (!key) return { ok: false, message: "That doesn't look like a whole key. Copy it again." };
  try {
    const answer = await apiFetch<{ configured?: boolean; status?: number | null; body?: unknown }>("/api/caelza/plus", {
      method: "POST",
      body: JSON.stringify({ key, relay: plusRelay() ?? "" }),
    });
    return asCheck(answer, billing);
  } catch (e) {
    return { ok: false, message: plainPlusError(null, e instanceof Error ? e.message : null, billing) };
  }
}

/** The saved key's numbers, fresh from the relay. */
export async function checkSaved(billing: Billing | null): Promise<PlusCheck> {
  try {
    const answer = await apiFetch<{ configured?: boolean; status?: number | null; body?: unknown }>("/api/caelza/plus");
    return asCheck(answer, billing);
  } catch {
    return { ok: false, message: plainPlusError(null, null, billing) };
  }
}

/** The last numbers read on this device, with when. */
export function lastSnapshot(): { at: number; me: PlusMe } | null {
  return readSnapshot(read(PLUS_SNAPSHOT_KEY));
}

/**
 * Save a pasted key as `custom.caelza_plus`. The caller clears its box first.
 * No agent moves: each agent's Model list offers the plan's models.
 */
export async function savePlus(raw: string): Promise<void> {
  const relay = plusRelay();
  if (!relay) throw new Error("Caelza Plus isn't available in this version yet.");
  const have = await readPlus();
  // The install's device id: the one the config has stays (a new one would use up another of the
  // key's 3 devices); a copy kept here covers a Runtime that doesn't list its extra headers.
  const kept = read(PLUS_DEVICE_KEY);
  const id = kept && /^cz-dev-[A-Za-z0-9-]{16,}$/.test(kept) ? kept : newDeviceId(randomId);
  write(PLUS_DEVICE_KEY, id);
  const ops = plusOps(relay, raw, have, id);
  await createMapKey(`providers.models.${PLUS_PROVIDER_TYPE}`, PLUS_ALIAS).catch(() => undefined);
  try {
    await patchConfig(ops);
  } catch (e) {
    // An extra header is a map entry; when the patch path can't make one, write it on its own.
    const device = ops.find((o) => o.path === DEVICE_HEADER_PATH);
    if (!device) throw e;
    await patchConfig(ops.filter((o) => o !== device));
    await putProp(DEVICE_HEADER_PATH, device.value);
  }
  await reloadDaemon().catch(() => undefined);
}

/**
 * Remove the key. Agents on Caelza Plus go back to `fallbackFor(agent)` first
 * (the local brain); without one there is nothing to go back to, so it
 * refuses. The device id stays, so a key saved again later doesn't use up
 * another of its 3 devices.
 */
export async function removePlus(onPlus: ReadonlyArray<string>, fallbackFor: (agent: string) => string | null): Promise<void> {
  const moves: { op: "replace"; path: string; value: string }[] = [];
  for (const agent of onPlus) {
    const back = fallbackFor(agent);
    if (!back) throw new Error("Set up the free brain on this device first, so your agent still has a brain without Caelza Plus.");
    moves.push({ op: "replace", path: `agents.${agent}.model_provider`, value: back });
  }
  if (moves.length) await patchConfig(moves);
  await pruneBrain(PLUS_REF).catch(() => undefined);
  await deleteProp(`${PLUS_PREFIX}.api_key`);
  write(PLUS_SNAPSHOT_KEY, null);
  await reloadDaemon().catch(() => undefined);
}
