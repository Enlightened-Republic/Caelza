// Brain & Bank screens: credit packs, the 3-pill picker, and checkout kinds.
// Plain TypeScript with no imports so `node --experimental-strip-types --test` can run it.

export const PACKS = [
  { kind: "pack_small", name: "Small", price: "$5", line: "No subscription needed" },
  { kind: "pack_medium", name: "Medium", price: "$10", line: "No subscription needed" },
  { kind: "pack_large", name: "Large", price: "$20", line: "No subscription needed" },
] as const;

export type PackKind = (typeof PACKS)[number]["kind"];

export const BRAIN_PILLS = [
  { id: "everyday", label: "Everyday", model: "deepseek/deepseek-v4.1-flash", line: "Fast and cheap, the default." },
  { id: "balanced", label: "Balanced", model: "anthropic/claude-haiku-5.5", line: "Claude Haiku or GPT Luna." },
  { id: "flagship", label: "Flagship", model: "anthropic/claude-sonnet-5.5", line: "Sonnet, Grok, or GPT Sol." },
] as const;

export type BrainPillId = (typeof BRAIN_PILLS)[number]["id"];

export const FREE_BRAIN = {
  id: "free",
  label: "Free",
  line: "Caelza Free cloud, or the model on this device.",
} as const;

export function pillForModel(model: string | null | undefined): BrainPillId | "free" | null {
  const m = (model ?? "").trim();
  if (!m || m === "auto") return "everyday";
  if (m === "deepseek/deepseek-v4.1-flash") return "everyday";
  if (m === "anthropic/claude-haiku-5.5" || m === "openai/gpt-6-luna") return "balanced";
  if (m === "anthropic/claude-sonnet-5.5" || m === "x-ai/grok-4.7" || m === "openai/gpt-6.1-sol") return "flagship";
  return null;
}

export function checkoutBody(kind: PackKind | "plus", key?: string | null, email?: string | null): { kind: string; key?: string; email?: string } {
  const body: { kind: string; key?: string; email?: string } = { kind };
  const k = (key ?? "").trim();
  const e = (email ?? "").trim();
  if (k) body.key = k;
  if (e) body.email = e;
  return body;
}

export function relayCheckoutUrl(relay: string): string {
  return `${relay.replace(/\/+$/, "")}/stripe/checkout`;
}
