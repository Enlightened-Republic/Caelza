// Backup brains: what an agent thinks with when its own brain can't answer
// (the pure part; lib/backupBrains.ts does the reads and writes, and
// pages/connections/BackupBrains.tsx is the card in Connections).
//
// The Runtime walks the list by itself: `[providers.models.<kind>.<alias>]
// fallback = ["custom.caelza_free", "llamacpp.local"]` on the brain the agent
// is on. It moves on when a brain is out of credit, its key is refused, it is
// busy (Caelza Free's pool is empty) or it can't be reached; an ordinary bad
// request stays put (runtime/overlay/crates/caelza-providers/src/caelza_fallback.rs),
// and the chat says one short line when it switches and when it's back.
//
// The list lives on the brain, so every agent on that brain shares it. Only
// brains that can really answer go in: a saved key, Caelza Free once it's on,
// the local model. A key brain listed without its key would stop the agent
// from starting, so removing a key also takes it out of every list (pruneOps).
//
// `node --experimental-strip-types --test backupBrains.logic.test.ts` runs the
// tests, so this file stays plain TypeScript with no imports.

/** Caelza Free's provider (freeTier.logic FREE_REF; kept here as a string so this file has no imports). */
export const FREE = "custom.caelza_free";

/**
 * Caelza Plus / Pro (plus.logic PLUS_REF). It never switches by itself (Hailey
 * 2026-12-17): it gets no backup list and is never put in one. When its credits
 * run out the chat says so and the owner picks another model.
 */
export const PLUS = "custom.caelza_plus";

/**
 * The brain a ref is: an agent's own copy (`anthropic.default__cael`, made when it
 * picks its own model on a shared brain: ownBrain.logic) is the brain it came from.
 */
export function brainOf(ref: string | null | undefined): string {
  const r = (ref ?? "").trim();
  const m = /^([^.]+\.[^.]+?)__.+$/.exec(r);
  return m ? m[1]! : r;
}

/** Brains that switch only when the owner picks: Caelza Plus (and any agent's own copy of it). */
export function neverSwitches(ref: string | null | undefined): boolean {
  return brainOf(ref) === PLUS;
}

/**
 * SUBSCRIPTION SLOT (kept null: Caelza Plus is never a backup, see PLUS). A future Caelza credit subscription (paid credits through
 * ER, no key of the owner's own) appears here as a provider ref and label.
 * While it's null nothing about it is shown. When it exists, set it (or have
 * the page pass it in Setup.subscription) and the recommended list puts it
 * right after the owner's own keys, ahead of Caelza Free. Billing is not built.
 */
export const SUBSCRIPTION: { ref: string; label: string } | null = null;

const LOCAL = /^(llamacpp|ollama)\./;
const REF = /^[A-Za-z0-9][A-Za-z0-9_-]*\.[A-Za-z0-9][A-Za-z0-9_-]*$/;

export function isLocal(ref: string): boolean {
  return LOCAL.test(ref);
}

/** The agent's local model among the providers: `llamacpp.local` / `ollama.local` first, never Cael's `.guide`. */
export function localBrain(refs: ReadonlyArray<string>): string | null {
  return (
    refs.find((r) => r === "llamacpp.local" || r === "ollama.local") ??
    refs.find((r) => isLocal(r) && !r.endsWith(".guide") && brainOf(r) === r) ??
    null
  );
}

export interface Setup {
  /** Brains with a key saved (`<kind>.<alias>`). */
  keys: string[];
  /** Caelza Free is on for this device (the owner said yes) and its provider is in the config. */
  free: boolean;
  /** The local model's provider, null when none is installed. */
  local: string | null;
  /** A Caelza credit subscription, when there is one (SUBSCRIPTION). */
  subscription?: { ref: string; label: string } | null;
}

/** Company names for key brains (the catalog's labels when the page has them). */
const COMPANY: Readonly<Record<string, string>> = {
  anthropic: "Anthropic",
  openai: "OpenAI",
  openrouter: "OpenRouter",
  gemini: "Google Gemini",
  minimax: "MiniMax",
  deepseek: "DeepSeek",
  nvidia: "NVIDIA",
  xai: "xAI",
  groq: "Groq",
  mistral: "Mistral",
};

/** A brain in plain words: "Your Anthropic key", "Caelza Free", "The model on this phone". */
export function brainLabel(ref: string, company?: (kind: string) => string | undefined, sub: Setup["subscription"] = SUBSCRIPTION): string {
  ref = brainOf(ref);
  if (ref === FREE) return "Caelza Free";
  if (ref === PLUS) return "Caelza Plus";
  if (sub && ref === sub.ref) return sub.label;
  const kind = ref.split(".")[0] ?? ref;
  if (kind === "llamacpp") return "The model on this phone";
  if (kind === "ollama") return "The model on your hub";
  const name = company?.(kind) ?? COMPANY[kind] ?? (kind.charAt(0).toUpperCase() + kind.slice(1));
  return `Your ${name} key`;
}

/** Every brain that could be a backup for `primary`, in the order we'd suggest them. */
export function usableBrains(primary: string | null, s: Setup): string[] {
  const sub = s.subscription === undefined ? SUBSCRIPTION : s.subscription;
  const out: string[] = [];
  if (neverSwitches(primary)) return out;
  const push = (r: string | null | undefined) => {
    // Never the agent's own brain again, whether it is on that brain or its own copy of it.
    if (r && REF.test(r) && brainOf(r) !== brainOf(primary) && !neverSwitches(r) && !out.includes(r)) out.push(r);
  };
  for (const k of s.keys) push(k);
  if (sub) push(sub.ref);
  if (s.free) push(FREE);
  push(s.local);
  return out;
}

export interface Recommendation {
  chain: string[];
  /** Plain money-saving words, one line each. */
  advice: string[];
}

/**
 * The list we'd pick for this setup.
 *
 * On a key: the owner's other keys, then the subscription (when there is one),
 * then Caelza Free, then the local model last, because it's free but slow.
 * On Caelza Free: the local model only (a paid key is never used quietly when
 * the owner chose the free brain; they can add one by hand). On the local
 * model: Caelza Free, if it's on, for when the model on the device can't start.
 */
export function recommend(primary: string | null, s: Setup): Recommendation {
  const sub = s.subscription === undefined ? SUBSCRIPTION : s.subscription;
  const place = s.local?.startsWith("ollama.") ? "your hub" : "this phone";
  const advice: string[] = [];
  let chain: string[] = [];
  if (!primary) return { chain, advice: ["Set up your agent's brain first."] };

  if (neverSwitches(primary)) {
    return {
      chain: [],
      advice: [
        "Caelza Plus never switches by itself. When its credits run out, the chat tells you, and you pick another model in the Model list or get a credit pack.",
      ],
    };
  }

  if (brainOf(primary) === FREE) {
    chain = s.local ? [s.local] : [];
    advice.push("Caelza Free costs you nothing. When its shared pool runs dry, your agent carries on with the model on " + place + ".");
    if (s.keys.length) advice.push("Your key isn't in the list, so nothing is spent without you choosing it. Add it under Change the list if you'd rather it took over.");
  } else if (isLocal(primary)) {
    chain = s.free ? [FREE] : [];
    advice.push("The model on " + place + " is free and private, just slower.");
    advice.push(s.free ? "If it can't start, Caelza Free answers instead." : "Turn on Caelza Free below to have a free backup if it can't start.");
  } else {
    chain = usableBrains(primary, { ...s, subscription: sub });
    advice.push("Use your key for big jobs: it's the strongest brain you have, and you pay for what it uses.");
    if (sub) advice.push(`${sub.label} takes over next, from your Caelza credits.`);
    if (s.free) advice.push("Caelza Free is good for everyday chat and costs you nothing.");
    else advice.push("Turn on Caelza Free below for a free backup when your credits run out.");
    if (s.local) advice.push("The model on " + place + " is the last resort: free and always there, just slower.");
  }
  return { chain, advice };
}

/** A list the Runtime can use: known refs only, no repeats, never the primary itself. */
export function cleanChain(primary: string | null, chain: ReadonlyArray<string>, usable: ReadonlyArray<string>): string[] {
  const out: string[] = [];
  for (const r of chain) {
    const ref = r.trim();
    if (ref && ref !== primary && usable.includes(ref) && !out.includes(ref)) out.push(ref);
  }
  return out;
}

export function sameChain(a: ReadonlyArray<string>, b: ReadonlyArray<string>): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

/** Move one entry up (-1) or down (+1); out-of-range moves change nothing. */
export function move(chain: ReadonlyArray<string>, index: number, by: -1 | 1): string[] {
  const out = [...chain];
  const to = index + by;
  if (index < 0 || index >= out.length || to < 0 || to >= out.length) return out;
  [out[index], out[to]] = [out[to]!, out[index]!];
  return out;
}

export type Op = { op: "add" | "remove"; path: string; value?: unknown };

function pointer(ref: string): string {
  if (!REF.test(ref)) throw new Error("not a brain");
  const [kind, alias] = ref.split(".");
  return `/providers/models/${kind}/${alias}/fallback`;
}

/** The write that sets `primary`'s backup list (an empty list removes it). */
export function chainOps(primary: string, chain: ReadonlyArray<string>, hadOne: boolean): Op[] {
  const path = pointer(primary);
  if (chain.length === 0) return hadOne ? [{ op: "remove", path }] : [];
  return [{ op: "add", path, value: [...chain] }];
}

/** The writes that take `gone` out of every list (`lists`: each brain's current list). */
export function pruneOps(gone: string, lists: Readonly<Record<string, ReadonlyArray<string>>>): Op[] {
  const ops: Op[] = [];
  for (const [ref, chain] of Object.entries(lists)) {
    if (!chain.includes(gone)) continue;
    const left = chain.filter((r) => r !== gone);
    ops.push(...chainOps(ref, left, true));
  }
  return ops;
}

/** One line for the card: "Anthropic key → Caelza Free → the model on this phone". */
export function chainLine(primary: string, chain: ReadonlyArray<string>, label: (ref: string) => string = (r) => brainLabel(r)): string {
  return [primary, ...chain].map(label).join(" → ");
}
