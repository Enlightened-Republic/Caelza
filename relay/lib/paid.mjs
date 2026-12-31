// Caelza Plus / Pro: the paid side of the relay.
//
// Two ways to pay, each behind the same small billing interface:
//   - Whop (lib/billing/whop.mjs): the buyer gets a Whop license key by email.
//   - Stripe (lib/billing/stripe.mjs): the relay mints a `cz_` key after
//     Stripe Checkout, shows it once on the success page and emails it.
// The app sends the key as `Authorization: Bearer <key>`, plus `X-Caelza-Device`.
// A bearer starting `cz_` goes to Stripe, anything else to Whop. Each
// adapter's `lookupKey(key, ctx)` answers with
//   { info: { provider, userId, accountId, tier, status, periodStart, periodEnd, active, message } }
// or { error: Response }, and everything after that is the same here:
//   1. hold a key to 3 devices;
//   2. allow only the tier's models;
//   3. check this period's credits (plan credits, then credit packs) and
//      refuse with a plain 402 when they're gone (no switching to free);
//   4. forward to OpenRouter with ER's key, asking for `usage`, and charge the
//      real `usage.cost` (streamed or not) to the ledger.
//
// Every money key is provider-qualified, so a Whop user id and a Stripe
// customer id can never meet:
//   paid:pack:<provider>:<user id>                 pack balance
//   paid:used:<provider>:<account id>:<period>     plan credits used
//   paid:dev:<provider>:<sha256(key)>              the key's devices
//   paid:burst:<sha256(key)>:<minute>              burst limit
//
// Money in the store is whole micro-dollars (1 = $0.000001), so every count
// is an integer and Upstash's INCRBY does the sums.

import { cleanChat, fail, json, CORS, OPENROUTER_URL, GATEWAY_URL } from "./relay.mjs";
import { sha256Hex } from "./crypto.mjs";
import { whopProvider } from "./billing/whop.mjs";
import { stripeProvider } from "./billing/stripe.mjs";

export const MICRO = 1_000_000;

/** Everyday / Balanced / Flagship: every paid credit key may spend on all three. */
export const DEFAULT_EVERYDAY_MODELS = ["deepseek/deepseek-v4.1-flash"];
export const DEFAULT_BALANCED_MODELS = ["anthropic/claude-haiku-5.5", "openai/gpt-6-luna"];
export const DEFAULT_FLAGSHIP_MODELS = ["anthropic/claude-sonnet-5.5", "x-ai/grok-4.7", "openai/gpt-6.1-sol"];
export const DEFAULT_PAID_MODELS = [...DEFAULT_EVERYDAY_MODELS, ...DEFAULT_BALANCED_MODELS, ...DEFAULT_FLAGSHIP_MODELS];

/** Legacy names kept so older env overrides and tests still resolve. */
export const DEFAULT_PLUS_MODELS = DEFAULT_PAID_MODELS;
export const DEFAULT_PRO_EXTRA = DEFAULT_FLAGSHIP_MODELS;

/** Credit pack sizes by name, for WHOP_PACK_PLANS entries like `plan_x:small` and the Stripe pack prices. */
export const PACK_SIZES = { small: 2.5, medium: 5.5, large: 12 };

const DEVICE_TTL = 400 * 86400;
export const PAYMENT_TTL = 400 * 86400;

/** The billing adapters, in the order a bearer is offered to them (a function: the adapters import this module back). */
export const providers = () => [stripeProvider, whopProvider];

export function list(v) {
  return String(v ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

function int(v, fallback) {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

function intOrZero(v, fallback) {
  if (v === undefined || v === null || String(v).trim() === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : fallback;
}

function dollars(v, fallback) {
  if (v === undefined || v === null || String(v).trim() === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

export const micro = (d) => Math.round(d * MICRO);
export const asDollars = (m) => Math.round(m) / MICRO;

/** `plan_a:2.5,plan_b:medium` → Map(plan id → micro-dollars). */
export function parsePacks(v) {
  const out = new Map();
  for (const item of list(v)) {
    const i = item.lastIndexOf(":");
    if (i <= 0) continue;
    const id = item.slice(0, i).trim();
    const size = item.slice(i + 1).trim().toLowerCase();
    const d = size in PACK_SIZES ? PACK_SIZES[size] : Number(size);
    if (id && Number.isFinite(d) && d > 0) out.set(id, micro(d));
  }
  return out;
}

const str = (v, fallback = "") => String(v ?? fallback).trim();

/**
 * The paid side's settings, from the environment. `on` when an OpenRouter
 * key and at least one way to pay (Whop or Stripe) are set (and, in
 * handle(), Upstash).
 */
export function paidSettings(env) {
  const e = env ?? {};
  const whopKey = str(e.WHOP_API_KEY);
  const stripeKey = str(e.STRIPE_SECRET_KEY);
  const openrouterKey = str(e.OPENROUTER_API_KEY);
  const gatewayKey = str(e.VERCEL_AI_GATEWAY_API_KEY) || str(e.AI_GATEWAY_API_KEY);
  const upstreamOn = gatewayKey !== "" || openrouterKey !== "";
  const paidModels = list(e.PAID_MODELS).length
    ? list(e.PAID_MODELS)
    : list(e.PLUS_MODELS).length || list(e.PRO_MODELS).length
      ? [...new Set([...list(e.PLUS_MODELS), ...list(e.PRO_MODELS)])]
      : DEFAULT_PAID_MODELS;
  const packPrices = {
    pack_small: str(e.STRIPE_PRICE_PACK_SMALL),
    pack_medium: str(e.STRIPE_PRICE_PACK_MEDIUM),
    pack_large: str(e.STRIPE_PRICE_PACK_LARGE),
  };
  const paidMax = int(e.PAID_MAX_TOKENS, 8192);
  return {
    on: upstreamOn && (whopKey !== "" || stripeKey !== ""),
    sharedStore: Boolean(e.UPSTASH_REDIS_REST_URL && e.UPSTASH_REDIS_REST_TOKEN),
    openrouterKey,
    gatewayKey,
    referer: str(e.FREE_REFERER, "https://enlightenedrepublic.tech"),
    whop: {
      on: whopKey !== "" && upstreamOn,
      plans: { plus: list(e.WHOP_PLAN_PLUS), pro: list(e.WHOP_PLAN_PRO) },
      packs: parsePacks(e.WHOP_PACK_PLANS),
      webhookSecret: str(e.WHOP_WEBHOOK_SECRET),
      cacheSeconds: int(e.WHOP_CACHE_SECONDS, 600),
    },
    stripe: {
      on: stripeKey !== "" && upstreamOn,
      configured: stripeKey !== "",
      webhookSecret: str(e.STRIPE_WEBHOOK_SECRET),
      prices: { plus: list(e.STRIPE_PRICE_PLUS), pro: list(e.STRIPE_PRICE_PRO) },
      packPrices,
      successUrl: str(e.STRIPE_SUCCESS_URL),
      cancelUrl: str(e.STRIPE_CANCEL_URL),
      portalReturnUrl: str(e.STRIPE_PORTAL_RETURN_URL, e.STRIPE_CANCEL_URL),
      portalLoginUrl: str(e.STRIPE_PORTAL_LOGIN_URL),
      lostKeyUrl: str(e.CAELZA_LOST_KEY_URL),
      trialDays: intOrZero(e.STRIPE_TRIAL_DAYS, 3),
      syncSeconds: int(e.STRIPE_SYNC_SECONDS, 3600),
      revealSeconds: int(e.STRIPE_REVEAL_SECONDS, 86400),
    },
    tiers: {
      plus: { id: "plus", name: "Caelza Plus", models: paidModels, credits: dollars(e.PLUS_MONTHLY_CREDITS, 4), maxTokens: int(e.PLUS_MAX_TOKENS, 4096) },
      pro: { id: "pro", name: "Caelza Pro", models: paidModels, credits: dollars(e.PRO_MONTHLY_CREDITS, 12), maxTokens: int(e.PRO_MAX_TOKENS, 8192) },
      credits: { id: "credits", name: "Caelza AI Credits", models: paidModels, credits: 0, maxTokens: paidMax },
    },
    trialCredits: dollars(e.TRIAL_CREDITS, 0.5),
    perMinute: int(e.PAID_PER_MINUTE, 30),
    maxDevices: int(e.PAID_MAX_DEVICES, 3),
    fallbackCost: dollars(e.PAID_FALLBACK_COST, 0.01),
    maxBodyBytes: int(e.PAID_MAX_BODY_BYTES, 1_000_000),
    paused: /^(1|true|yes|on)$/i.test(String(e.PAID_PAUSED ?? "")),
  };
}

/** The key the caller sent as a bearer, or "" for none. */
export function bearerOf(request) {
  const h = request.headers.get("authorization") ?? "";
  const m = /^Bearer\s+(.+)$/i.exec(h.trim());
  return m ? m[1].trim() : "";
}

/** The billing adapter a bearer belongs to (`cz_…` → Stripe, else Whop), or null when that way to pay isn't switched on. */
export function providerFor(key, pcfg) {
  if (!key) return null;
  const p = providers().find((x) => x.owns(key));
  return p && p.configured(pcfg) ? p : null;
}

/** The billing period the credits belong to: the provider's current period, else the calendar month (UTC). */
export function periodOf(info, nowMs) {
  const s = Date.parse(info.periodStart ?? "");
  const e = Date.parse(info.periodEnd ?? "");
  if (Number.isFinite(s) && Number.isFinite(e) && e > s) return { id: new Date(s).toISOString(), startMs: s, endMs: e };
  const d = new Date(nowMs);
  const start = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
  const end = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
  return { id: new Date(start).toISOString().slice(0, 7), startMs: start, endMs: end };
}

function dateWords(ms) {
  return new Date(ms).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
}

export function outOfCreditsMessage(acct) {
  const when = dateWords(acct.period.endMs);
  if (acct.info.status === "trialing") {
    return `You've used the trial's credits. Your full monthly credits start on ${when}. Grab a credit pack or pick another model.`;
  }
  return `You've used this month's credits. They refill on ${when}. Grab a credit pack or pick another model.`;
}

/**
 * The caller's account from their key: { acct } when it may chat,
 * { inactive: acct } for a real key on a lapsed plan, or { error: Response }.
 */
export async function resolve(ctx) {
  const { licenseKey, pcfg, nowMs } = ctx;
  const provider = ctx.provider ?? providerFor(licenseKey, pcfg);
  if (!provider) return { error: fail(401, "That Caelza key wasn't recognised.", "invalid_key") };
  const r = await provider.lookupKey(licenseKey, ctx);
  if (r.error) return { error: r.error };
  const info = r.info;
  const tier = pcfg.tiers[info.tier] ?? (info.tier === "credits" ? pcfg.tiers.credits : null);
  if (!tier) return { error: fail(403, "That key isn't for Caelza Plus or Pro.", "not_a_caelza_plan") };
  const hash = await sha256Hex(licenseKey);
  const period = periodOf(info, nowMs);
  const p = info.provider;
  const acct = {
    hash,
    provider: p,
    info,
    tier,
    period,
    allowance: info.packOnly ? 0 : micro(info.status === "trialing" ? pcfg.trialCredits : tier.credits),
    packKey: `paid:pack:${p}:${info.userId}`,
    usedKey: `paid:used:${p}:${info.accountId}:${period.id}`,
    devKey: `paid:dev:${p}:${hash}`,
  };
  if (!info.active) return { inactive: acct, error: fail(403, info.message, "membership_inactive") };
  return { acct };
}

/** Plan credits used and left, the pack balance, and the total that can still be spent (micro-dollars). */
export async function balance(store, acct, nowMs) {
  const used = await store.get(acct.usedKey, nowMs);
  const pack = await store.get(acct.packKey, nowMs);
  const planLeft = Math.max(0, acct.allowance - used);
  return { used, planLeft, pack, total: planLeft + Math.max(0, pack) };
}

/** Charges a cost: plan credits first, then the pack; anything past both lands on the plan as overage. */
export async function charge(store, acct, costMicro, nowMs) {
  const cost = Math.max(0, Math.round(costMicro));
  if (cost === 0) return;
  const b = await balance(store, acct, nowMs);
  const fromPlan = Math.min(b.planLeft, cost);
  const fromPack = Math.min(Math.max(0, b.pack), cost - fromPlan);
  const overage = cost - fromPlan - fromPack;
  const ttl = Math.max(86400, Math.ceil((acct.period.endMs - nowMs) / 1000) + 45 * 86400);
  if (fromPlan + overage > 0) await store.incrBy(acct.usedKey, fromPlan + overage, ttl, nowMs);
  if (fromPack > 0) await store.incrBy(acct.packKey, -fromPack, 0, nowMs);
}

/*
 * Refunds of credit packs. A refund takes back the refunded share of the
 * pack: pack credits × (refunded so far ÷ amount paid), rounded down to the
 * micro-dollar. Per payment the store keeps:
 *   paid:payment:<p>:<pay>   "1" once credited, "refunded" while a refund beat the credit
 *   paid:refunded:<p>:<pay>  the refunded share so far, JSON { refunded, paid } or { full: true }
 *   paid:clawed:<p>:<pay>    micro-dollars of this pack taken back so far (the target,
 *                            even when the balance was already spent and less came off)
 * so each refund only takes the difference: partial refunds add up, a full
 * refund after a partial takes the rest, and a repeat delivery takes nothing.
 * `paid:refund:<p>:<pay>` is the marker the whole-pack version (PR #151) set;
 * when it is there the whole pack was already taken back.
 *
 * Known gap: a refund and the late credit of its own payment handled in the
 * very same instant can be off by that refund's share (no transactions in
 * the store); the webhooks for one payment are seconds to days apart.
 */
const payKeys = (provider, paymentId) => ({
  markerKey: `paid:payment:${provider}:${paymentId}`,
  shareKey: `paid:refunded:${provider}:${paymentId}`,
  clawKey: `paid:clawed:${provider}:${paymentId}`,
  legacyKey: `paid:refund:${provider}:${paymentId}`,
});

/** A refunded share from cumulative amounts (any one unit); unknown amounts mean the whole pack. */
export function refundShare(refunded, paid) {
  const r = Number(refunded);
  const p = Number(paid);
  if (!Number.isFinite(r) || !Number.isFinite(p) || p <= 0 || r < 0) return { full: true };
  if (r >= p) return { full: true };
  return { refunded: Math.round(r), paid: Math.round(p) };
}

/** The micro-dollars of a `credits` pack a share covers, rounded down. */
export function shareOf(credits, share) {
  if (!share) return 0;
  if (share.full) return credits;
  if (!(share.paid > 0)) return credits;
  return Math.min(credits, Math.floor((credits * Math.max(0, share.refunded)) / share.paid));
}

/** The larger of two shares (a refund only ever grows). */
function moreOf(a, b) {
  if (!a) return b;
  if (!b) return a;
  if (a.full) return a;
  if (b.full) return b;
  return a.refunded * b.paid >= b.refunded * a.paid ? a : b;
}

const readShare = async (store, key, nowMs) => {
  try {
    return JSON.parse((await store.getStr(key, nowMs)) ?? "null");
  } catch {
    return null;
  }
};

/**
 * Adds a credit pack to a balance, once per payment. When a refund beat the
 * payment, only the part not refunded is credited (once). Returns the
 * micro-dollars added, or null when nothing was (a repeat, or the whole pack
 * was refunded first). Throws (markers undone) when the store fails, so the
 * webhook answers 500 and the provider retries.
 */
export async function creditPack(store, { packKey, provider, paymentId, credits }, nowMs) {
  const { markerKey, shareKey, clawKey, legacyKey } = payKeys(provider, paymentId);
  const first = await store.set(markerKey, "1", { ttl: PAYMENT_TTL, nx: true }, nowMs);
  if (first) {
    try {
      await store.incrBy(packKey, credits, 0, nowMs);
    } catch (err) {
      await store.del(markerKey).catch(() => {});
      throw err;
    }
    return credits;
  }
  if ((await store.getStr(markerKey, nowMs)) !== "refunded") return null;
  // The refund came first: credit what's left of the pack, once.
  const lateKey = `${markerKey}:late`;
  if (!(await store.set(lateKey, "1", { ttl: PAYMENT_TTL, nx: true }, nowMs))) return null;
  try {
    await store.set(markerKey, "1", { ttl: PAYMENT_TTL }, nowMs);
    const legacy = await store.getStr(legacyKey, nowMs);
    const target = legacy ? credits : Math.max(await store.get(clawKey, nowMs), shareOf(credits, await readShare(store, shareKey, nowMs)));
    const taken = Math.min(credits, target);
    await store.set(clawKey, String(taken), { ttl: PAYMENT_TTL }, nowMs);
    const rest = credits - taken;
    if (rest > 0) await store.incrBy(packKey, rest, 0, nowMs);
    return rest > 0 ? rest : null;
  } catch (err) {
    await store.set(markerKey, "refunded", { ttl: PAYMENT_TTL }, nowMs).catch(() => {});
    await store.del(lateKey).catch(() => {});
    throw err;
  }
}

/**
 * Takes the refunded share of a pack back from a pack balance. `share` is the
 * payment's refunded share so far (from `refundShare`; cumulative, so a
 * repeat delivery changes nothing). `credits` is the pack's size, or 0 when
 * the pack isn't known yet (the refund beat the payment): then only the share
 * is recorded and the payment marker set, so the late credit adds just the
 * rest. Clamped at 0 (credits already spent are not owed back), but the
 * target is still recorded. Returns the micro-dollars taken (0 when nothing
 * could come off the balance), or null when this refund was already counted.
 */
export async function clawBack(store, { packKey, provider, paymentId, credits, share }, nowMs) {
  const { markerKey, shareKey, clawKey, legacyKey } = payKeys(provider, paymentId);
  if (await store.getStr(legacyKey, nowMs)) return null; // whole pack already taken back
  const prev = await readShare(store, shareKey, nowMs);
  const next = moreOf(prev, share);
  const grew = !prev || next !== prev;
  if (grew) await store.set(shareKey, JSON.stringify(next), { ttl: PAYMENT_TTL }, nowMs);

  // Mark the payment so a credit that hasn't landed yet credits only the rest.
  const notCredited = await store.set(markerKey, "refunded", { ttl: PAYMENT_TTL, nx: true }, nowMs);
  const pending = notCredited || (await store.getStr(markerKey, nowMs)) === "refunded";
  if (!credits) return grew ? 0 : null;

  // How much more of this pack to take: the new target less what was already taken.
  const target = shareOf(credits, next);
  const before = await store.get(clawKey, nowMs);
  if (target <= before) return pending && grew ? 0 : null;
  let delta = target - before;
  const after = await store.incrBy(clawKey, delta, PAYMENT_TTL, nowMs);
  if (after > target) {
    // Another refund for this payment counted at the same time: never past the target.
    const back = Math.min(delta, after - target);
    await store.incrBy(clawKey, -back, 0, nowMs);
    delta -= back;
    if (delta <= 0) return null;
  }
  if (pending) return 0; // the late credit subtracts it
  try {
    const have = Math.max(0, await store.get(packKey, nowMs));
    const take = Math.min(have, delta);
    if (take > 0) await store.incrBy(packKey, -take, 0, nowMs);
    return take;
  } catch (err) {
    await store.incrBy(clawKey, -delta, 0, nowMs).catch(() => {});
    throw err;
  }
}

/** Upstream `usage.cost` (dollars) as micro-dollars, or null when it isn't there. */
export function costOf(obj) {
  const candidates = [
    obj?.usage?.cost,
    obj?.usage?.total_cost,
    obj?.usage?.cost_usd,
    obj?.providerMetadata?.gateway?.cost,
    obj?.gateway?.cost,
  ];
  for (const c of candidates) {
    if (typeof c === "number" && Number.isFinite(c) && c >= 0) return micro(c);
  }
  return null;
}

/** Paid chats go to Vercel AI Gateway when its key is set, else OpenRouter. */
export function paidUpstreams(pcfg) {
  const out = [];
  if (pcfg.gatewayKey) out.push({ kind: "gateway", url: GATEWAY_URL, key: pcfg.gatewayKey });
  if (pcfg.openrouterKey) out.push({ kind: "openrouter", url: OPENROUTER_URL, key: pcfg.openrouterKey });
  return out;
}

/**
 * Passes an SSE stream through untouched while watching for the chunk that
 * carries `usage.cost` (OpenRouter sends it last). `settle(cost|null)` runs
 * once: when the stream ends, breaks, or the caller hangs up.
 */
export function meteredStream(body, settle) {
  const reader = body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  let cost = null;
  let settled = false;
  const line = (l) => {
    const t = l.trim();
    if (!t.startsWith("data:")) return;
    const data = t.slice(5).trim();
    if (data === "" || data === "[DONE]") return;
    try {
      const c = costOf(JSON.parse(data));
      if (c !== null) cost = c;
    } catch {
      /* not JSON: a comment or keep-alive */
    }
  };
  const scan = (text) => {
    buf += text;
    const parts = buf.split("\n");
    buf = parts.pop() ?? "";
    for (const p of parts) line(p);
    if (buf.length > 1_000_000) buf = ""; // a runaway line is not a usage chunk
  };
  const finish = async () => {
    if (settled) return;
    settled = true;
    try {
      await settle(cost);
    } catch {
      /* the answer still reaches the caller */
    }
  };
  return new ReadableStream({
    async pull(controller) {
      let r;
      try {
        r = await reader.read();
      } catch (err) {
        await finish();
        controller.error(err);
        return;
      }
      if (r.done) {
        scan(dec.decode());
        if (buf) line(buf);
        buf = "";
        await finish();
        controller.close();
        return;
      }
      scan(dec.decode(r.value, { stream: true }));
      controller.enqueue(r.value);
    },
    async cancel(reason) {
      try {
        await reader.cancel(reason);
      } catch {
        /* already gone */
      }
      await finish();
    },
  });
}

function modelList(tier) {
  return [{ id: "auto", object: "model", owned_by: tier.id }].concat(tier.models.map((id) => ({ id, object: "model", owned_by: "caelza" })));
}

function notOn(pcfg) {
  return pcfg.on ? null : fail(503, "Caelza Plus isn't switched on here yet.", "paid_off");
}

/** GET /v1/models with a key: that tier's models. */
export async function models(ctx) {
  const r = await resolve(ctx);
  if (r.error) return r.error;
  return json(200, { object: "list", tier: r.acct.tier.id, data: modelList(r.acct.tier) });
}

/** GET /v1/me: the app's Caelza Plus card (tier, status, credits, renew date, models). */
export async function me(ctx) {
  const off = notOn(ctx.pcfg);
  if (off) return off;
  if (!ctx.licenseKey) return fail(401, "Paste your Caelza key first.", "no_key");
  const r = await resolve(ctx);
  const acct = r.acct ?? r.inactive;
  if (!acct) return r.error;
  const b = await balance(ctx.store, acct, ctx.nowMs);
  return json(200, {
    tier: acct.tier.id,
    name: acct.tier.name,
    billing: acct.provider,
    status: acct.info.status,
    active: Boolean(r.acct),
    message: r.acct ? null : acct.info.message,
    credits: {
      currency: "usd",
      plan: asDollars(acct.allowance),
      used: asDollars(Math.min(b.used, acct.allowance)),
      left: asDollars(b.planLeft),
      pack: asDollars(Math.max(0, b.pack)),
      total: asDollars(b.total),
    },
    period_start: new Date(acct.period.startMs).toISOString(),
    renews: new Date(acct.period.endMs).toISOString(),
    models: [{ id: "auto" }, ...acct.tier.models.map((id) => ({ id }))].map((m) => m.id),
    max_tokens: acct.tier.maxTokens,
  });
}

/**
 * POST /v1/chat/completions with a key. Checks, in order: paused, key,
 * device, burst, size, JSON, model, credits; then each candidate model until
 * one answers, and the answer's real cost is charged.
 */
export async function chat(ctx) {
  const { request, pcfg, store, nowMs, fetchImpl } = ctx;
  const off = notOn(pcfg);
  if (off) return off;
  if (pcfg.paused) return fail(503, "Caelza Plus is paused for a moment. Pick another model and try again soon.", "paused");
  const r = await resolve(ctx);
  if (r.error) return r.error;
  const acct = r.acct;

  const device = (request.headers.get("x-caelza-device") ?? "").trim();
  if (!device || device.length > 200) return fail(400, "This version of Caelza can't use Caelza Plus yet. Update the app and try again.", "no_device");
  const seat = await store.addMember(acct.devKey, await sha256Hex(device), pcfg.maxDevices, DEVICE_TTL, nowMs);
  if (!seat.ok) {
    const reset = acct.provider === "stripe" ? "Ask for a new key (\"Lost your key?\")" : "Reset your license key on Whop";
    return fail(403, `This Caelza key is already in use on ${pcfg.maxDevices} devices. ${reset} to start over with this one.`, "device_limit");
  }

  const minute = Math.floor(nowMs / 60000);
  const burst = await store.incr(`paid:burst:${acct.hash}:${minute}`, 120, nowMs);
  if (burst > pcfg.perMinute) return fail(429, "Too many messages at once. Wait a minute and try again.", "slow_down");

  const len = Number(request.headers.get("content-length") ?? "0");
  if (len > pcfg.maxBodyBytes) return fail(413, "That message is too long.", "too_large");
  const text = await request.text();
  if (text.length > pcfg.maxBodyBytes) return fail(413, "That message is too long.", "too_large");
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    return fail(400, "That wasn't a chat request.", "bad_request");
  }
  if (!body || !Array.isArray(body.messages) || body.messages.length === 0 || body.messages.length > 1000) {
    return fail(400, "That wasn't a chat request.", "bad_request");
  }
  const asked = typeof body.model === "string" ? body.model.trim() : "";
  const candidates = asked === "" || asked === "auto" ? acct.tier.models : acct.tier.models.includes(asked) ? [asked] : [];
  if (candidates.length === 0) return fail(403, `That model isn't part of ${acct.tier.name}. Pick one from the list.`, "model_not_in_plan");

  const b = await balance(store, acct, nowMs);
  if (b.total <= 0) return fail(402, outOfCreditsMessage(acct), "out_of_credits");

  const settle = (cost) => charge(store, acct, cost ?? micro(pcfg.fallbackCost), nowMs);
  const upstreams = paidUpstreams(pcfg);
  let last = null;
  for (const m of candidates) {
    for (const up of upstreams) {
      const payload = cleanChat(body, m, { maxTokens: acct.tier.maxTokens });
      if (up.kind === "openrouter") payload.usage = { include: true };
      const headers = {
        Authorization: `Bearer ${up.key}`,
        "Content-Type": "application/json",
        "HTTP-Referer": pcfg.referer,
        "X-Title": acct.tier.name,
      };
      let res;
      try {
        res = await fetchImpl(`${up.url}/chat/completions`, { method: "POST", headers, body: JSON.stringify(payload) });
      } catch {
        last = 502;
        continue;
      }
      if (res.status === 429 || res.status >= 500) {
        last = res.status;
        continue;
      }
      if (!res.ok) {
        // Gateway refused this model: try OpenRouter if we have it, else a plain refusal.
        if (up.kind === "gateway" && pcfg.openrouterKey) {
          last = res.status;
          continue;
        }
        return fail(502, "The model turned that request down. Try another model.", "upstream_refused");
      }
      const type = res.headers.get("content-type") ?? "application/json";
      const out = { ...CORS, "Cache-Control": "no-store", "Content-Type": type };
      if (payload.stream && res.body && /event-stream/i.test(type)) {
        return new Response(meteredStream(res.body, settle), { status: 200, headers: out });
      }
      const answer = await res.text();
      let parsed = null;
      try {
        parsed = JSON.parse(answer);
      } catch {
        /* charged the fallback below */
      }
      try {
        await settle(costOf(parsed));
      } catch {
        /* the answer still reaches the caller */
      }
      return new Response(answer, { status: 200, headers: out });
    }
  }
  return fail(last === 429 ? 429 : 502, "That model is busy right now. Try again in a minute or pick another.", "upstream_busy");
}
