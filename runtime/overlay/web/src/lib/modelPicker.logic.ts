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

export type ModelSource = "local" | "key" | "free";

export type ModelLabel = "on this phone" | "on this computer" | "free" | "fast" | "smart";

export interface ModelOption {
  id: string;
  /** The model in plain words (`Qwen3 1.7B`, `GPT-4o mini`). */
  name: string;
  labels: ModelLabel[];
}

const FAST = /(?:mini|nano|flash|haiku|small|lite|instant|turbo|tiny|\b[0-9](?:\.[0-9])?b\b|-[0-9](?:\.[0-9])?b\b|8b|7b|3b|1b)/i;
const SMART = /(?:opus|sonnet|\bpro\b|-pro|large|ultra|\bo[1-9]\b|gpt-5|gpt-4\.?1(?!-mini|-nano)|gpt-4o(?!-mini)|70b|72b|405b|235b|reason|r1(?!-distill)|thinking|maverick|grok-[3-9](?!-mini)|deepseek-v3|qwen3-max|kimi|nemotron-ultra)/i;

/** A model id in plain words: the last path part, file endings and quant tags dropped, dashes as spaces. */
export function modelName(id: string): string {
  let m = id.trim();
  if (m === "") return "";
  if (m === "auto") return "Best free model right now";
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
  const p = (provider ?? "").trim();
  if (p === "") return null;
  if (p === freeRef) return "free";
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
