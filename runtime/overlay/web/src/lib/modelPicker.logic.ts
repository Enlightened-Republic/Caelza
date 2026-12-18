// The model picker: one scrollable list of the models the agent's current
// brain can use, each labelled in plain words (the pure part; the picker on
// the Connections page reads the lists and writes the choice).
//
// Where the list comes from: the local brain's models on this device (the
// Runtime's live list for the local provider, Ollama's on a computer); an own
// key's provider through its own API (the Runtime asks it with the saved key);
// Caelza Free from the relay's /models. Choosing one writes the agent's model
// the way Set up does (lib/brain.ts giveBrain, brain.logic brainOps) on the
// provider it already has, with no key in the write: the saved key stays as it is.
//
// `node --experimental-strip-types --test modelPicker.logic.test.ts` runs the
// tests, so this file stays plain TypeScript with no imports.

export type ModelSource = "local" | "key" | "plus" | "free";

/** Caelza Plus / Pro's provider (plus.logic PLUS_REF; a string here so this file has no imports). */
export const PLUS = "custom.caelza_plus";

export type ModelLabel = "on this phone" | "on this computer" | "free" | "fast" | "smart";

export interface ModelOption {
  id: string;
  /** The model in plain words (`Qwen3 1.7B`, `GPT-4o mini`). */
  name: string;
  labels: ModelLabel[];
  /** Who serves it, for Caelza Free's models (`NVIDIA NIM`, `OpenRouter`); the same model can come from both. */
  via?: string;
}

const FAST = /(?:mini|nano|flash|haiku|small|lite|instant|turbo|tiny|\b[0-9](?:\.[0-9])?b\b|-[0-9](?:\.[0-9])?b\b|8b|7b|3b|1b)/i;
const SMART = /(?:opus|sonnet|\bpro\b|-pro|large|ultra|\bo[1-9]\b|gpt-5|gpt-4\.?1(?!-mini|-nano)|gpt-4o(?!-mini)|70b|72b|405b|235b|reason|r1(?!-distill)|thinking|maverick|grok-[3-9](?!-mini)|deepseek-v3|qwen3-max|kimi|nemotron-ultra)/i;

/** A model id in plain words: the last path part, file endings and quant tags dropped, dashes as spaces. */
export function modelName(id: string): string {
  let m = id.trim();
  if (m === "") return "";
  if (m === "auto") return "Auto: best free model right now";
  m = m.split("/").pop() ?? m;
  m = m.replace(/:free$/i, "").replace(/\.gguf$/i, "").replace(/[-_.](?:i?q\d[\w]*|f16|f32|bf16)$/i, "");
  m = m.includes("_") ? (m.split("_").pop() ?? m) : m;
  return m.replace(/[-:]/g, " ").replace(/\s+/g, " ").trim();
}

/** The labels a model gets, from where it runs and its name. */
export function labelsFor(id: string, source: ModelSource, onPhone: boolean): ModelLabel[] {
  const out: ModelLabel[] = [];
  if (source === "local") out.push(onPhone ? "on this phone" : "on this computer");
  if (source === "free" || /:free$/i.test(id)) out.push("free");
  const name = id.toLowerCase();
  const smart = SMART.test(name);
  const fast = FAST.test(name) && !smart;
  // A local model is small enough to run here, so it is the quick kind for its size, not the smart kind.
  if (source === "local") return out;
  if (smart) out.push("smart");
  else if (fast) out.push("fast");
  return out;
}

const ORDER: Record<ModelLabel, number> = { "on this phone": 0, "on this computer": 0, free: 1, fast: 2, smart: 3 };

/**
 * The list the picker shows: each id once (blank ones dropped), the current
 * one first, then the rest by name. `current` is kept even when the provider
 * did not list it, so the picker never says the agent has a model it hasn't.
 */
export function pickerOptions(ids: ReadonlyArray<string>, source: ModelSource, onPhone: boolean, current: string | null): ModelOption[] {
  const seen = new Set<string>();
  const all: string[] = [];
  for (const raw of [current ?? "", ...ids]) {
    const id = raw.trim();
    if (id === "" || seen.has(id)) continue;
    seen.add(id);
    all.push(id);
  }
  const cur = (current ?? "").trim();
  const opts = all.map((id) => ({ id, name: modelName(id) || id, labels: labelsFor(id, source, onPhone) }));
  return opts.sort((a, b) => {
    if (a.id === cur) return -1;
    if (b.id === cur) return 1;
    return a.name.localeCompare(b.name);
  });
}

/** The labels as the row shows them: `fast · free`. */
export function labelLine(labels: ReadonlyArray<ModelLabel>): string {
  return [...labels].sort((a, b) => ORDER[a] - ORDER[b]).join(" · ");
}

/** Where the list comes from, from the agent's provider (`<kind>.<alias>`). */
export function sourceFor(provider: string | null | undefined, freeRef: string): ModelSource | null {
  // An agent's own copy of a brain (`custom.caelza_plus__cael`, ownBrain.logic) comes from that brain.
  const p = (provider ?? "").trim().replace(/^([^.]+\.[^.]+?)__.+$/, "$1");
  if (p === "") return null;
  if (p === freeRef) return "free";
  if (p === PLUS) return "plus";
  return /llama|ollama|local|lmstudio/i.test(p) ? "local" : "key";
}

/**
 * The write for a new model on the provider the agent already has: Set up's
 * staged shape with no fields at all, so only the model changes and no key is
 * sent or written again (brain.logic brainOps leaves empty fields out).
 */
export function modelStaged(provider: string, model: string): {
  provider_type: string;
  alias: string;
  model: string;
  fields: Record<string, string>;
} {
  const dot = provider.indexOf(".");
  if (dot <= 0 || dot === provider.length - 1) throw new Error(`not a provider: ${JSON.stringify(provider)}`);
  const m = model.trim();
  if (m === "") throw new Error("no model chosen");
  return { provider_type: provider.slice(0, dot), alias: provider.slice(dot + 1), model: m, fields: {} };
}

// ---- The one picker over every brain (Connections) --------------------------
//
// Every saved brain at once, grouped by where it comes from: each provider with
// a saved key (its models from the catalog behind Set up, plus the model it has
// saved), Caelza Free (the relay's /models: OpenRouter's free ones and NVIDIA
// NIM, with "auto" first) once the owner has said yes to it, and the local model
// on this device. Picking one points the agent at that provider and model in one
// write; nothing is ever removed, so going back is one more pick.

/** One group's raw list, before it is labelled and sorted. */
export interface GroupInput {
  /** `<kind>.<alias>` of the provider. */
  provider: string;
  source: ModelSource;
  /** The group's heading (`Anthropic (your key)`, `Caelza Free`, `On this phone`). */
  title: string;
  ids: ReadonlyArray<string>;
  /** The model saved on that provider, kept in the list even when the source didn't list it. */
  saved?: string | null;
}

export interface ModelGroup {
  provider: string;
  source: ModelSource;
  title: string;
  options: ModelOption[];
}

/** Who serves a Caelza Free model: the relay's ids start `nim/` for NVIDIA NIM; the rest are OpenRouter's. */
export function freeVia(id: string): string | undefined {
  if (id === "auto") return undefined;
  return id.startsWith("nim/") ? "NVIDIA NIM" : "OpenRouter";
}

const SOURCE_ORDER: Record<ModelSource, number> = { key: 0, plus: 1, free: 2, local: 3 };

/**
 * The groups the picker shows: key brains first (by title), then Caelza Free,
 * then the local model; empty groups dropped. In Caelza Free "auto" comes first.
 */
export function modelGroups(inputs: ReadonlyArray<GroupInput>, onPhone: boolean): ModelGroup[] {
  const seen = new Set<string>();
  const out: ModelGroup[] = [];
  for (const g of inputs) {
    if (seen.has(g.provider)) continue;
    seen.add(g.provider);
    let options = pickerOptions(g.ids, g.source, onPhone, g.saved ?? null);
    if (g.source === "free") {
      options = options.map((o) => ({ ...o, via: freeVia(o.id) }));
      options.sort((a, b) => (a.id === "auto" ? -1 : b.id === "auto" ? 1 : 0));
    }
    if (g.source === "plus") {
      // "auto" on Plus is the plan's own list in order, skipping a busy one (relay/lib/paid.mjs).
      const plan = g.title.replace(/^Caelza /, "");
      options = options.map((o) => (o.id === "auto" ? { ...o, name: `Auto: best ${plan} model right now` } : o));
      options.sort((a, b) => (a.id === "auto" ? -1 : b.id === "auto" ? 1 : 0));
    }
    if (options.length > 0) out.push({ provider: g.provider, source: g.source, title: g.title, options });
  }
  return out.sort((a, b) => SOURCE_ORDER[a.source] - SOURCE_ORDER[b.source] || (a.source === "key" ? a.title.localeCompare(b.title) : 0));
}

/** One `<option>` value for a provider and a model (a model id may hold `/` and `:`, never a newline). */
export function choiceValue(provider: string, model: string): string {
  return `${provider}\n${model}`;
}

export function parseChoice(value: string): { provider: string; model: string } | null {
  const i = value.indexOf("\n");
  if (i <= 0 || i === value.length - 1) return null;
  return { provider: value.slice(0, i), model: value.slice(i + 1) };
}

/** What a pick does. */
export type PickPlan =
  /** It's what the agent has now. */
  | { kind: "same" }
  /** Caelza Free (lib/freeTier.ts turnOnFree: it remembers the brain the agent had). */
  | { kind: "free"; model: string }
  /** Caelza Plus / Pro: the agent pointed at the saved plan with this model, no key in the write. */
  | { kind: "plus"; model: string }
  /** A saved provider: the agent pointed at it with this model, no key in the write. */
  | { kind: "provider"; provider: string; model: string; door: "key" | "local" };

export function pickPlan(
  pick: { provider: string; model: string },
  now: { provider: string | null; model: string | null },
  freeRef: string,
): PickPlan {
  if (pick.provider === (now.provider ?? "") && pick.model === (now.model ?? "")) return { kind: "same" };
  if (pick.provider === freeRef) return { kind: "free", model: pick.model };
  if (pick.provider === PLUS) return { kind: "plus", model: pick.model };
  const source = sourceFor(pick.provider, freeRef);
  return { kind: "provider", provider: pick.provider, model: pick.model, door: source === "local" ? "local" : "key" };
}

// ---- One list per agent ---------------------------------------------------------
//
// Every agent has its own Model list of every model there is, however the owner
// uses Caelza (Hailey 2026-12-17): your keys, Caelza Plus / Pro, Caelza Free, the
// model on this device. Cael's list is the same as any agent's. Picking one moves
// only that agent and only its model: on a brain another agent is on with a
// different model it gets its own copy of that brain (ownBrain.logic targetFor).
// Nothing ever switches by itself: when Plus runs out of credits the chat says so
// and the owner picks.

/** Cael, the guide. He only explains (no tools): whatever he thinks with, he stays on his short profiles (doorFor). */
export const GUIDE = "cael";

/**
 * The list as one agent sees it: every group, and the model the agent is on now
 * always in it (an agent on its own copy of a brain may have a model the brain's
 * list doesn't name).
 */
export function groupsWithNow(groups: ReadonlyArray<ModelGroup>, base: string | null, model: string | null, onPhone: boolean): ModelGroup[] {
  const m = (model ?? "").trim();
  if (!base || m === "") return [...groups];
  return groups.map((g) => {
    if (g.provider !== base || g.options.some((o) => o.id === m)) return g;
    const listed = pickerOptions([], g.source, onPhone, m)[0]!;
    const now = g.source === "free" ? { ...listed, via: freeVia(m) } : listed;
    return { ...g, options: [now, ...g.options] };
  });
}

/**
 * The door a pick goes through (brain.logic profileOps): Cael stays on his short
 * profiles whatever he thinks with (he only explains); any other agent on a
 * cloud brain gets the full ones.
 */
export function doorFor(agent: string, source: ModelSource): "key" | "local" {
  if (agent === GUIDE || source === "local") return "local";
  return "key";
}

/** The heading for a provider with a saved key: its name from the catalog, else its kind; `(your key)` after it, and the alias when it isn't the default. */
export function keyGroupTitle(provider: string, label: string | null | undefined): string {
  const dot = provider.indexOf(".");
  const kind = dot > 0 ? provider.slice(0, dot) : provider;
  const alias = dot > 0 ? provider.slice(dot + 1) : "default";
  const name = (label ?? "").trim() || kind;
  return alias === "default" ? `${name} (your key)` : `${name} (your key, ${alias})`;
}

/** OpenAI-style `/models` (`{ data: [{ id }] }`) or a bare list of ids, as ids. */
export function modelIds(body: unknown): string[] {
  const list = Array.isArray(body) ? body : typeof body === "object" && body !== null ? ((body as { data?: unknown; models?: unknown }).data ?? (body as { models?: unknown }).models) : null;
  if (!Array.isArray(list)) return [];
  const out: string[] = [];
  for (const m of list) {
    const id = typeof m === "string" ? m : typeof m === "object" && m !== null ? ((m as { id?: unknown }).id ?? (m as { name?: unknown }).name) : null;
    if (typeof id === "string" && id.trim() !== "") out.push(id.trim());
  }
  return out;
}
