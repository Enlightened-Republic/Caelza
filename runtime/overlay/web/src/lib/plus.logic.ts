// Caelza Plus / Pro: a paid cloud brain through ER's relay (the pure part;
// lib/plus.ts does the reads and writes, pages/connections/PlusCard.tsx is the
// card in Connections).
//
// The person buys Caelza Plus or Pro (on Whop, or with Stripe on our plans
// page) and gets a key: a Whop license key, or a `cz_…` key from Stripe. They
// paste it into the Caelza Plus card, tap Test (the relay's GET /v1/me) and
// Save. Save writes one provider and moves no agent:
//
//   [providers.models.custom.caelza_plus]
//   uri = "<relay>/v1"            the same relay as Caelza Free
//   api_key = "<their key>"       the Runtime's secret store, never shown again
//   model = "auto"
//   [providers.models.custom.caelza_plus.extra_headers]
//   X-Caelza-Device = "<id>"      made once per install and kept: the relay
//                                 holds a key to 3 devices by this id
//
// Each agent's Model list then offers the plan's models (Hailey 2026-12-17:
// no automatic switching, ever). When the month's credits run out the relay
// answers 402 with its own words; the chat shows them with a hint to pick
// another model or get a credit pack (plusChatWords), and nothing moves by
// itself: Caelza Plus is never offered as a backup brain and never gets one.
//
// `node --experimental-strip-types --test plus.logic.test.ts` runs the tests,
// so this file stays plain TypeScript with no imports.

/** The plans page: buy Plus or Pro, packs, and (Stripe) manage billing. One constant. */
export const PLANS_URL = "https://www.enlightenedrepublic.tech/caelza/plans/";

/** Stripe's customer portal is reached from the plans page's manage section. */
export const STRIPE_MANAGE_URL = `${PLANS_URL}#billing`;

/** Whop's own place to manage a membership. */
export const WHOP_MANAGE_URL = "https://whop.com/hub";

/** The Runtime's catch-all OpenAI-compatible slot and our alias in it. */
export const PLUS_PROVIDER_TYPE = "custom";
export const PLUS_ALIAS = "caelza_plus";
export const PLUS_REF = `${PLUS_PROVIDER_TYPE}.${PLUS_ALIAS}`;
export const PLUS_PREFIX = `providers.models.${PLUS_PROVIDER_TYPE}.${PLUS_ALIAS}`;

/** The header the relay counts devices by (relay/lib/paid.mjs). */
export const DEVICE_HEADER = "X-Caelza-Device";
export const DEVICE_HEADER_PATH = `${PLUS_PREFIX}.extra_headers.${DEVICE_HEADER}`;

/** The model a new Plus brain starts on: the relay picks the plan's first model that's up. */
export const PLUS_DEFAULT_MODEL = "auto";

/** A copy of this install's device id (an opaque random id, not a secret: the relay keeps only its hash). */
export const PLUS_DEVICE_KEY = "caelza.plus.device";

/** The card's last numbers from the relay, kept on this device (never the key). */
export const PLUS_SNAPSHOT_KEY = "caelza.plus.me";

/** The relay's devices per key (PAID_MAX_DEVICES), for the words. */
export const MAX_DEVICES = 3;

export function isPlus(provider: string | null | undefined): boolean {
  return (provider ?? "").trim() === PLUS_REF;
}

export type Billing = "whop" | "stripe";

/** Which shop a key is from: a `cz_` key is Stripe's (the relay mints them), anything else Whop's. */
export function billingOf(key: string): Billing {
  return key.trim().replace(/^bearer\s+/i, "").startsWith("cz_") ? "stripe" : "whop";
}

/** Where "Manage billing" goes. */
export function manageUrl(billing: Billing | null | undefined): string {
  return billing === "stripe" ? STRIPE_MANAGE_URL : WHOP_MANAGE_URL;
}

/**
 * A pasted Caelza key, tidied (a leading "Bearer " dropped), or null when it
 * can't be one: one long word, no spaces. A Whop membership id (`mem_…`) is not
 * a key (the relay refuses it), so it is caught here with its own words.
 */
export function plusKey(raw: string): string | null {
  const k = raw.trim().replace(/^bearer\s+/i, "").trim();
  if (k.length < 8 || /\s/.test(k)) return null;
  return k;
}

export function pasteWords(raw: string): string | null {
  if (raw.trim() === "") return null;
  const k = raw.trim().replace(/^bearer\s+/i, "").trim();
  if (/^mem_/i.test(k)) return "That's a membership id, not the key. Copy the license key from your Whop email or whop.com/hub.";
  return plusKey(raw) ? "Key pasted. Tap Test, then Save." : "That doesn't look like a whole key. Copy it again.";
}

/** A device id: random, made once per install, nothing about the person in it. */
export function newDeviceId(random: () => string): string {
  const r = random().replace(/[^A-Za-z0-9-]/g, "");
  if (r.length < 16) throw new Error("not enough randomness for a device id");
  return `cz-dev-${r}`;
}

/**
 * The writes Save makes, in one patch: the relay address, the key, the model
 * when there is none yet, and the device id only when this install has none
 * (keeping the one it has, so re-saving a key never uses up another of its 3
 * devices). No agent is pointed at it here: that's each agent's Model list.
 */
export function plusOps(
  relay: string,
  key: string,
  have: { uri: string | null; model: string | null; device: boolean },
  deviceId: string | null,
): { op: "replace"; path: string; value: string }[] {
  const k = plusKey(key);
  if (!k) throw new Error("not a key");
  const ops: { op: "replace"; path: string; value: string }[] = [];
  if ((have.uri ?? "").trim() !== relay) ops.push({ op: "replace", path: `${PLUS_PREFIX}.uri`, value: relay });
  ops.push({ op: "replace", path: `${PLUS_PREFIX}.api_key`, value: k });
  if ((have.model ?? "").trim() === "") ops.push({ op: "replace", path: `${PLUS_PREFIX}.model`, value: PLUS_DEFAULT_MODEL });
  if (!have.device) {
    if (!deviceId) throw new Error("no device id");
    ops.push({ op: "replace", path: DEVICE_HEADER_PATH, value: deviceId });
  }
  return ops;
}

/** Whether the install already has a device header, from a `providers.models` listing (secrets only say "populated"). */
export function hasDevice(entries: ReadonlyArray<{ path: string; populated?: boolean; value?: unknown }>): boolean {
  return entries.some((e) => {
    if (e.path === DEVICE_HEADER_PATH) return e.populated === true || (typeof e.value === "string" && e.value.trim() !== "" && e.value !== "<unset>");
    if (e.path === `${PLUS_PREFIX}.extra_headers`) {
      if (e.value && typeof e.value === "object") return Object.keys(e.value as object).some((h) => h.toLowerCase() === DEVICE_HEADER.toLowerCase());
      return e.populated === true;
    }
    return false;
  });
}

/** Whether a Plus key is saved, from the same listing. */
export function plusSaved(entries: ReadonlyArray<{ path: string; populated?: boolean }>): boolean {
  return entries.some((e) => e.path === `${PLUS_PREFIX}.api_key` && e.populated === true);
}

// ---- The card's numbers (GET /v1/me) ---------------------------------------

export type Tier = "plus" | "pro";

export interface PlusMe {
  tier: Tier;
  /** "Caelza Plus" / "Caelza Pro". */
  name: string;
  billing: Billing | null;
  /** The shop's word: trialing, active, past_due, canceled… */
  status: string;
  active: boolean;
  /** The relay's own words when the plan isn't active. */
  message: string | null;
  /** Dollars of model credit. */
  plan: number;
  used: number;
  left: number;
  pack: number;
  /** ISO time the plan's credits refill. */
  renews: string | null;
  models: string[];
}

const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v)) ? Number(v) : 0);
const text = (v: unknown): string | null => (typeof v === "string" && v.trim() !== "" ? v.trim() : null);

/** The relay's /v1/me answer, checked; null when it isn't one. */
export function parseMe(body: unknown): PlusMe | null {
  if (!body || typeof body !== "object") return null;
  const b = body as Record<string, unknown>;
  const tier = b.tier === "plus" || b.tier === "pro" ? b.tier : null;
  if (!tier) return null;
  // The relay nests the dollars under `credits`; the snapshot kept here has them flat.
  const c = (b.credits && typeof b.credits === "object" ? b.credits : b) as Record<string, unknown>;
  const billing = b.billing === "whop" || b.billing === "stripe" ? b.billing : null;
  const models = Array.isArray(b.models) ? b.models.filter((m): m is string => typeof m === "string" && m.trim() !== "").map((m) => m.trim()) : [];
  return {
    tier,
    name: text(b.name) ?? (tier === "pro" ? "Caelza Pro" : "Caelza Plus"),
    billing,
    status: text(b.status) ?? "active",
    active: b.active !== false,
    message: text(b.message),
    plan: num(c.plan),
    used: num(c.used),
    left: num(c.left),
    pack: num(c.pack),
    renews: text(b.renews),
    models,
  };
}

/** The status in plain words. */
export function statusWords(me: PlusMe): string {
  if (!me.active) return "Not active";
  if (me.status === "trialing") return "Free trial";
  return "Active";
}

/** Dollars as the card shows them: `$3.42`. */
export function dollars(n: number): string {
  return `$${(Math.max(0, n) || 0).toFixed(2)}`;
}

/** How full the credits bar is, 0..1: the plan's credits left out of the plan's credits. */
export function creditFraction(me: PlusMe): number {
  if (me.plan <= 0) return 0;
  return Math.min(1, Math.max(0, me.left / me.plan));
}

/** A date in words (`January 16, 2027`), from an ISO time; null when there isn't one. */
export function dateWords(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return null;
  return new Date(t).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
}

/** The lines under the bar. */
export function creditLines(me: PlusMe): string[] {
  const out: string[] = [];
  const when = dateWords(me.renews);
  const trial = me.status === "trialing";
  out.push(`${dollars(me.left)} of ${dollars(me.plan)} ${trial ? "trial" : "this month's"} credits left.`);
  if (me.pack > 0) out.push(`Credit packs: ${dollars(me.pack)} more, used after the ${trial ? "trial's" : "month's"} credits.`);
  if (when) out.push(trial ? `Your full monthly credits start on ${when}.` : `Refills on ${when}.`);
  if (me.left <= 0 && me.pack <= 0 && me.active) out.push("Out of credits. Grab a credit pack, or pick another model for your agent below.");
  return out;
}

/** The snapshot kept on this device: the numbers and when they were read. No key. */
export function snapshotJson(me: PlusMe, atMs: number): string {
  return JSON.stringify({ at: atMs, me });
}

export function readSnapshot(raw: string | null | undefined): { at: number; me: PlusMe } | null {
  if (!raw) return null;
  try {
    const o = JSON.parse(raw) as { at?: unknown; me?: unknown };
    const me = parseMe(o.me);
    if (!me || typeof o.at !== "number") return null;
    return { at: o.at, me };
  } catch {
    return null;
  }
}

/** The plan's name for the Model list's group: `Caelza Pro` once we know it's Pro, else `Caelza Plus`. */
export function groupTitle(me: PlusMe | null | undefined): string {
  return me?.tier === "pro" ? "Caelza Pro" : "Caelza Plus";
}

// ---- Errors in plain words ----------------------------------------------------

export type PlusProblem =
  | "invalid_key"
  | "inactive"
  | "not_a_plan"
  | "device_limit"
  | "out_of_credits"
  | "update_app"
  | "busy"
  | "paused"
  | "off"
  | "offline"
  | "other";

/** The relay's error code and words from its JSON (`{error: {message, code}}`), wherever they sit in a text. */
export function relayError(textOrBody: unknown): { code: string | null; message: string | null } {
  let body: unknown = textOrBody;
  if (typeof textOrBody === "string") {
    const s = textOrBody;
    const at = s.indexOf("{");
    body = null;
    if (at >= 0) {
      // The relay's JSON may sit inside the Runtime's own words ("API error (402 Payment Required): {…}").
      for (let end = s.lastIndexOf("}"); end > at; end = s.lastIndexOf("}", end - 1)) {
        try {
          body = JSON.parse(s.slice(at, end + 1));
          break;
        } catch {
          /* try a shorter span */
        }
      }
    }
  }
  const e = body && typeof body === "object" ? (body as { error?: unknown }).error : null;
  if (e && typeof e === "object") {
    const o = e as { message?: unknown; code?: unknown; type?: unknown };
    return { code: text(o.code) ?? text(o.type), message: text(o.message) };
  }
  if (typeof e === "string") return { code: null, message: text(e) };
  return { code: null, message: null };
}

const CODE_PROBLEM: Readonly<Record<string, PlusProblem>> = {
  invalid_key: "invalid_key",
  no_key: "invalid_key",
  membership_inactive: "inactive",
  not_a_caelza_plan: "not_a_plan",
  device_limit: "device_limit",
  out_of_credits: "out_of_credits",
  no_device: "update_app",
  slow_down: "busy",
  paused: "paused",
  paid_off: "off",
  not_found: "off",
};

/** What went wrong, from the HTTP status (null: no answer) and the relay's code. */
export function problemOf(status: number | null, code: string | null): PlusProblem {
  if (status === null) return "offline";
  if (code && CODE_PROBLEM[code]) return CODE_PROBLEM[code]!;
  if (status === 401) return "invalid_key";
  if (status === 402) return "out_of_credits";
  if (status === 429) return "busy";
  if (status === 404 || status === 501 || status === 503) return "off";
  return "other";
}

/**
 * The card's words for a problem. The relay's own sentence is used where it is
 * the plainest (out of credits names the refill date; a lapsed plan says why);
 * the rest are written here.
 */
export function problemWords(p: PlusProblem, said: string | null, billing: Billing | null): string {
  const reset = billing === "stripe" ? "Ask for a new key on the plans page (“Lost your key?”)" : "Reset your license key on whop.com/hub";
  switch (p) {
    case "invalid_key":
      return "That key wasn't recognised. Check you copied all of it from your email, or get Caelza Plus first.";
    case "inactive":
      return said ?? "That plan isn't active any more (canceled, or a payment didn't go through). Manage billing to turn it back on.";
    case "not_a_plan":
      return "That key isn't for Caelza Plus or Pro.";
    case "device_limit":
      return `This key is already in use on ${MAX_DEVICES} devices. ${reset} to start over with this one.`;
    case "out_of_credits":
      return said ?? "You've used this month's credits. Grab a credit pack, or pick another model for your agent.";
    case "update_app":
      return "This version of Caelza can't use Caelza Plus yet. Update the app and try again.";
    case "busy":
      return "Too many messages at once. Wait a minute and try again.";
    case "paused":
      return "Caelza Plus is paused for a moment. Pick another model and try again soon.";
    case "off":
      return "Caelza Plus isn't open yet. Your key will work as soon as it is.";
    case "offline":
      return "Couldn't reach Caelza Plus. Check your internet and try again.";
    case "other":
      return said ? `It didn't work: ${said}` : "It didn't work. Try again in a minute.";
  }
}

/** One relay answer that wasn't a 2xx, in plain words. */
export function plainPlusError(status: number | null, body: unknown, billing: Billing | null): string {
  const e = relayError(body);
  return problemWords(problemOf(status, e.code), e.message, billing);
}

/** The hint the chat adds under the relay's out-of-credits words. Nothing switches by itself. */
export const OUT_OF_CREDITS_HINT = "Pick another model for this agent in Connections → Model, or get a credit pack on the plans page.";

/**
 * A chat error from Caelza Plus in plain words, or null when it isn't one (the
 * chat then shows its own words). Read from the relay's JSON inside the
 * Runtime's error text: its code (out_of_credits, device_limit, …) or, when
 * the code is gone, its out-of-credits sentence.
 */
export function plusChatWords(raw: string | null | undefined): string | null {
  const s = (raw ?? "").trim();
  if (s === "") return null;
  const e = relayError(s);
  const credits = /You've used (?:this month's|the trial's) credits/i.exec(s);
  if (e.code === "out_of_credits" || (!e.code && credits)) {
    const said = e.message ?? sentenceFrom(s, credits?.index ?? -1);
    return `${said ?? "You've used this month's Caelza Plus credits."} ${OUT_OF_CREDITS_HINT}`;
  }
  const p = e.code ? CODE_PROBLEM[e.code] : undefined;
  if (!p || p === "out_of_credits") return null;
  // Only the relay's paid codes; a code Caelza Free also uses (slow_down, paused) keeps its own words.
  if (p === "device_limit" || p === "inactive" || p === "not_a_plan" || p === "update_app") return e.message ?? problemWords(p, null, null);
  if (p === "invalid_key" && /caelza/i.test(e.message ?? "")) return `${e.message} Check the key in Connections → Caelza Plus.`;
  return null;
}

/** The relay's out-of-credits sentence when the JSON around it was cut: from its start to "pick another model.". */
function sentenceFrom(s: string, at: number): string | null {
  if (at < 0) return null;
  const tail = s.slice(at);
  const end = tail.search(/pick another model\./i);
  const out = end >= 0 ? tail.slice(0, end + "pick another model.".length) : tail.split(/["}\n]/)[0] ?? "";
  return out.trim() || null;
}

// ---- Who may use it -------------------------------------------------------------

/** Cael (the guide) may use the owner's Plus credits (Hailey 2026-12-17), through the same Model list. */
export function caelMayUsePlus(saved: boolean): boolean {
  return saved;
}
