// Caelza Free: a cloud brain one tap away, paid for by Enlightened Republic
// (the pure part; lib/freeTier.ts does the writes).
//
// The local model stays the default. Caelza Free is a choice the owner makes:
// free models (OpenRouter's free ones and NVIDIA NIM) reached through ER's
// relay (relay/ in this repo), which holds ER's provider keys on the server.
// The app never has one: the provider written here is the relay's address and
// no key field at all (the Runtime's `custom` slot needs only `uri`). While we test,
// the free credits are one shared pool for everyone, first come first served,
// with no limit per phone; the owner reads that line before turning it on.
//
// Turning it on needs a yes to sending crash and error reports (lib/
// errorReports.logic.ts): that is how we see what breaks while it's free.
// Once it's on, the owner may let Cael use it too.
//
// `node --experimental-strip-types --test freeTier.logic.test.ts` runs the
// tests, so this file stays plain TypeScript with no imports.

/** The exact words shown before turning it on (Hailey, 2026-12-03). */
export const FREE_DISCLAIMER = "While we're testing, free credits are a shared, limited pool, first come first served.";

/** Where ER's relay lives (relay/ in this repo, on Vercel). Having it doesn't turn Caelza Free on: the owner still says yes to error reports and the shared-pool line first. */
export const FREE_RELAY_DEFAULT = "https://caelza-free-relay.vercel.app/v1";

/** A test relay's address, kept on this device (the card's "Relay address" box, for trying a deployment). */
export const FREE_RELAY_KEY = "caelza.free.relay";

/** The owner said yes to the disclaimer on this device. */
export const FREE_ACCEPTED_KEY = "caelza.free.accepted";

/** The brain each agent had before Caelza Free, to go back to when it's turned off. */
export const FREE_PREV_PREFIX = "caelza.free.prev.";

/**
 * The Runtime's catch-all OpenAI-compatible slot and our alias in it
 * (`[providers.models.custom.caelza_free] uri = "<relay>/v1"`; the book's
 * providers/custom.md). `uri` is all it needs: no api_key.
 */
export const FREE_PROVIDER_TYPE = "custom";
export const FREE_ALIAS = "caelza_free";


/** The model the relay uses when the owner hasn't picked one ("auto": the relay picks a free one that's up). */
export const FREE_DEFAULT_MODEL = "auto";

/** A relay address: https (http only on this machine, for testing), no user or password in it, no trailing slash. */
export function relayUrl(raw: string | null | undefined): string | null {
  const s = (raw ?? "").trim();
  if (s === "") return null;
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    return null;
  }
  const local = u.hostname === "localhost" || u.hostname === "127.0.0.1";
  if (u.protocol !== "https:" && !(u.protocol === "http:" && local)) return null;
  if (u.username !== "" || u.password !== "" || u.search !== "" || u.hash !== "") return null;
  return `${u.protocol}//${u.host}${u.pathname.replace(/\/+$/, "")}`;
}

/** The relay to use: the one tried on this device, else the built-in one, else none (not switched on yet). */
export function activeRelay(override: string | null | undefined, builtIn: string = FREE_RELAY_DEFAULT): string | null {
  return relayUrl(override) ?? relayUrl(builtIn);
}

export interface FreeGate {
  /** The owner said yes to sending crash and error reports. */
  errorReports: boolean;
  /** The owner read the shared-pool line and tapped "I understand". */
  accepted: boolean;
  /** There is a relay to reach. */
  relay: string | null;
}

export type FreeBlock = "no_relay" | "needs_reports" | "needs_accept" | null;

/** Why Caelza Free can't be turned on yet, in the order the card asks; null when it can. */
export function freeBlock(g: FreeGate): FreeBlock {
  if (!g.relay) return "no_relay";
  if (!g.errorReports) return "needs_reports";
  if (!g.accepted) return "needs_accept";
  return null;
}

export function canTurnOnFree(g: FreeGate): boolean {
  return freeBlock(g) === null;
}

export const FREE_BLOCK_WORDS: Readonly<Record<Exclude<FreeBlock, null>, string>> = {
  no_relay: "Caelza Free is almost here. Your agent keeps thinking on your device until it is.",
  needs_reports: "To use Caelza Free, turn on sending crash and error reports first. That's how we find what breaks while it's free.",
  needs_accept: FREE_DISCLAIMER,
};

/** The provider Caelza Free writes: Set up's own staged shape (lib/brain.logic StagedBrain), with no key in it. */
export function freeStaged(relay: string, model: string = FREE_DEFAULT_MODEL): {
  provider_type: string;
  alias: string;
  model: string;
  fields: Record<string, string>;
} {
  const base = relayUrl(relay);
  if (!base) throw new Error("not a relay address");
  return {
    provider_type: FREE_PROVIDER_TYPE,
    alias: FREE_ALIAS,
    model: model.trim() || FREE_DEFAULT_MODEL,
    fields: { uri: base },
  };
}

/** `custom.caelza_free`, what the agent's model_provider holds while it's on. */
export const FREE_REF = `${FREE_PROVIDER_TYPE}.${FREE_ALIAS}`;

/** On Caelza Free: the brain itself, or an agent's own copy of it (`custom.caelza_free__<agent>`, ownBrain.logic). */
export function isFree(provider: string | null | undefined): boolean {
  const p = (provider ?? "").trim();
  return p === FREE_REF || (p.startsWith(`${FREE_REF}__`) && p.length > FREE_REF.length + 2);
}

/** The write that puts an agent back on the brain it had before; none when there's nothing to go back to. */
export function restoreOps(agent: string, previous: string | null | undefined): { op: "replace"; path: string; value: string }[] {
  const prev = (previous ?? "").trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(agent)) throw new Error("not an agent name");
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]*\.[A-Za-z0-9][A-Za-z0-9_-]*$/.test(prev) || isFree(prev)) return [];
  return [{ op: "replace", path: `agents.${agent}.model_provider`, value: prev }];
}

/**
 * The writes that make Caelza Free's provider entry exist (or follow a new relay
 * address) WITHOUT pointing any agent at it, so the Runtime can list the relay's
 * models for the picker. The model is written only when there is none yet; an
 * entry already right needs nothing.
 */
export function freeProviderOps(relay: string, have: { uri: string | null; model: string | null }): { op: "replace"; path: string; value: string }[] {
  const base = relayUrl(relay);
  if (!base) throw new Error("not a relay address");
  const prefix = `providers.models.${FREE_PROVIDER_TYPE}.${FREE_ALIAS}`;
  const ops: { op: "replace"; path: string; value: string }[] = [];
  if ((have.uri ?? "").trim() !== base) ops.push({ op: "replace", path: `${prefix}.uri`, value: base });
  if ((have.model ?? "").trim() === "") ops.push({ op: "replace", path: `${prefix}.model`, value: FREE_DEFAULT_MODEL });
  return ops;
}

/** Caelza Free's models are offered only once the owner has said yes to it on this device (the card's gate). */
export function freeOffered(g: FreeGate): boolean {
  return canTurnOnFree(g);
}

/** Cael may use Caelza Free only once the owner has it on for their agent. */
export function caelMayUseFree(ownerOnFree: boolean, ownerSaidYes: boolean): boolean {
  return ownerOnFree && ownerSaidYes;
}
