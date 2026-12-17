// Caelza Plus / Pro: the paid side of the relay (Whop license keys).
//
// The person buys Caelza Plus or Pro on Whop and gets a license key by email.
// The app sends it as `Authorization: Bearer <key>`, plus `X-Caelza-Device`.
// Here we:
//   1. look the key up on Whop (lib/whop.mjs), cached ~10 min, keyed by the
//      key's SHA-256 (the key itself is never stored, logged or echoed);
//   2. hold it to 3 devices;
//   3. pick the tier from the membership's Whop plan (variant) id;
//   4. check this period's credits (plan credits, then credit packs) and
//      refuse with a plain 402 when they're gone (no switching to free);
//   5. forward to OpenRouter with ER's key, asking for `usage`, and charge the
//      real `usage.cost` (streamed or not) to the ledger.
// `POST /v1/whop/webhook` adds credit packs (idempotent on the payment id)
// and drops a membership's cache when Whop says it changed.
//
// Money in the store is whole micro-dollars (1 = $0.000001), so every count
// is an integer and Upstash's INCRBY does the sums.

import { cleanChat, fail, json, CORS, OPENROUTER_URL } from "./relay.mjs";
import { sha256Hex, sameString, verifyWebhook } from "./whop.mjs";

export const MICRO = 1_000_000;

/** Caelza Plus when PLUS_MODELS is not set: fast, good and cheap (checked against openrouter.ai/api/v1/models, 2026-12-17). */
export const DEFAULT_PLUS_MODELS = [
  "deepseek/deepseek-v4.1-flash",
  "google/gemini-3.8-flash",
  "openai/gpt-6-luna",
  "minimax/minimax-m3.1-flash",
  "anthropic/claude-haiku-5.5",
];

/**
 * What Pro adds on top of Plus when PRO_MODELS is not set: Claude Sonnet plus
 * mid-priced models. Nothing above ~$3/M input or ~$15/M output except Sonnet,
 * so the flagships (GPT Astra, Gemini Argon/Carbon/Neon) stay out.
 * Prices per M tokens, in/out, from openrouter.ai/api/v1/models on 2026-12-17:
 * claude-sonnet-5.5 $2/$10, gpt-6.2-sol $2/$10, gemini-4-hydrogen $1.50/$7.50.
 */
export const DEFAULT_PRO_EXTRA = ["anthropic/claude-sonnet-5.5", "openai/gpt-6.2-sol", "google/gemini-4-hydrogen"];

/** Credit pack sizes by name, for WHOP_PACK_PLANS entries like `plan_x:small`. */
export const PACK_SIZES = { small: 2.5, medium: 5.5, large: 12 };

/** Membership states that get answers (Whop: `active` and `trialing` grant access; `completed` one-time purchases keep it). */
export const GOOD_STATUS = new Set(["active", "trialing", "completed"]);

const DEVICE_TTL = 400 * 86400;
const PAYMENT_TTL = 400 * 86400;

function list(v) {
  return String(v ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

function int(v, fallback) {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

function dollars(v, fallback) {
  if (v === undefined || v === null || String(v).trim() === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

const micro = (d) => Math.round(d * MICRO);
const asDollars = (m) => Math.round(m) / MICRO;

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

/** The paid side's settings, from the environment. `on` only when both a Whop key and an OpenRouter key are set (and, in handle(), Upstash). */
export function paidSettings(env) {
  const e = env ?? {};
  const whopKey = String(e.WHOP_API_KEY ?? "").trim();
  const openrouterKey = String(e.OPENROUTER_API_KEY ?? "").trim();
  const plusModels = list(e.PLUS_MODELS).length ? list(e.PLUS_MODELS) : DEFAULT_PLUS_MODELS;
  const proModels = list(e.PRO_MODELS).length ? list(e.PRO_MODELS) : [...new Set([...plusModels, ...DEFAULT_PRO_EXTRA])];
  return {
    on: whopKey !== "" && openrouterKey !== "",
    sharedStore: Boolean(e.UPSTASH_REDIS_REST_URL && e.UPSTASH_REDIS_REST_TOKEN),
    openrouterKey,
    referer: String(e.FREE_REFERER ?? "https://enlightenedrepublic.tech").trim(),
    plans: { plus: list(e.WHOP_PLAN_PLUS), pro: list(e.WHOP_PLAN_PRO) },
    packs: parsePacks(e.WHOP_PACK_PLANS),
    webhookSecret: String(e.WHOP_WEBHOOK_SECRET ?? "").trim(),
    tiers: {
      plus: { id: "plus", name: "Caelza Plus", models: plusModels, credits: dollars(e.PLUS_MONTHLY_CREDITS, 4), maxTokens: int(e.PLUS_MAX_TOKENS, 4096) },
      pro: { id: "pro", name: "Caelza Pro", models: proModels, credits: dollars(e.PRO_MONTHLY_CREDITS, 12), maxTokens: int(e.PRO_MAX_TOKENS, 8192) },
    },
    trialCredits: dollars(e.TRIAL_CREDITS, 0.5),
    perMinute: int(e.PAID_PER_MINUTE, 30),
    maxDevices: int(e.PAID_MAX_DEVICES, 3),
    cacheSeconds: int(e.WHOP_CACHE_SECONDS, 600),
    fallbackCost: dollars(e.PAID_FALLBACK_COST, 0.01),
    maxBodyBytes: int(e.PAID_MAX_BODY_BYTES, 1_000_000),
    paused: /^(1|true|yes|on)$/i.test(String(e.PAID_PAUSED ?? "")),
  };
}

/** The license key the caller sent as a bearer, or "" for none. */
export function bearerOf(request) {
  const h = request.headers.get("authorization") ?? "";
  const m = /^Bearer\s+(.+)$/i.exec(h.trim());
  return m ? m[1].trim() : "";
}

/** Which tier a Whop plan (variant) id buys, or null. */
export function tierOf(variantId, pcfg) {
  if (pcfg.plans.pro.includes(variantId)) return pcfg.tiers.pro;
  if (pcfg.plans.plus.includes(variantId)) return pcfg.tiers.plus;
  return null;
}

/** The billing period the credits belong to: Whop's current period, else the calendar month (UTC). */
export function periodOf(rec, nowMs) {
  const s = Date.parse(rec.start ?? "");
  const e = Date.parse(rec.end ?? "");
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
  if (acct.rec.status === "trialing") {
    return `You've used the trial's credits. Your full monthly credits start on ${when}. Grab a credit pack or pick another model.`;
  }
  return `You've used this month's credits. They refill on ${when}. Grab a credit pack or pick another model.`;
}

function statusMessage(status) {
  if (status === "past_due" || status === "unresolved") return "Your last Caelza payment didn't go through. Update your card on Whop and your key works again.";
  if (status === "scheduled") return "Your Caelza plan hasn't started yet.";
  return "This Caelza key isn't active anymore (canceled or expired). Renew it on Whop to keep using it, or pick another model.";
}

const slim = (m) => ({
  found: true,
  id: m.id,
  status: String(m.status ?? ""),
  userId: m.user_id ?? null,
  variantId: m.variant_id ?? m.plan_id ?? m.plan?.id ?? null,
  start: m.current_period_start ?? null,
  end: m.current_period_end ?? null,
});

/**
 * The caller's account from their license key: { acct } when it may chat,
 * { inactive: acct } for a real key on a lapsed membership, or { error: Response }.
 */
export async function resolve(ctx) {
  const { licenseKey, store, whop, pcfg, nowMs } = ctx;
  const notRecognised = () => fail(401, "That Caelza key wasn't recognised. Check it's copied in full from your Whop email.", "invalid_key");
  // Whop's lookup also takes a `mem_` id; only a real license key is a login here.
  if (!licenseKey || /^mem_/i.test(licenseKey) || licenseKey.length > 256) return { error: notRecognised() };
  const hash = await sha256Hex(licenseKey);
  const cacheKey = `paid:lic:${hash}`;
  let rec = null;
  const cached = await store.getStr(cacheKey, nowMs);
  if (cached) {
    try {
      rec = JSON.parse(cached);
    } catch {
      rec = null;
    }
  }
  if (!rec) {
    let got;
    try {
      got = await whop.membershipByLicenseKey(licenseKey);
    } catch {
      return { error: fail(503, "We couldn't check your Caelza key just now. Try again in a minute.", "whop_unreachable") };
    }
    rec = got.found && sameString(got.membership.license_key ?? "", licenseKey) ? slim(got.membership) : { found: false };
    // A wrong key is remembered for a minute, so a typo loop doesn't hammer Whop.
    await store.set(cacheKey, JSON.stringify(rec), { ttl: rec.found ? pcfg.cacheSeconds : 60 }, nowMs);
    if (rec.found) await store.set(`paid:memkey:${rec.id}`, hash, { ttl: pcfg.cacheSeconds + 120 }, nowMs);
  }
  if (!rec.found) return { error: notRecognised() };
  const tier = tierOf(rec.variantId, pcfg);
  if (!tier) return { error: fail(403, "That key isn't for Caelza Plus or Pro.", "not_a_caelza_plan") };
  const trial = rec.status === "trialing";
  const acct = {
    hash,
    rec,
    tier,
    period: periodOf(rec, nowMs),
    allowance: micro(trial ? pcfg.trialCredits : tier.credits),
    packKey: `paid:pack:${rec.userId ?? rec.id}`,
  };
  acct.usedKey = `paid:used:${rec.id}:${acct.period.id}`;
  if (!GOOD_STATUS.has(rec.status)) return { inactive: acct, error: fail(403, statusMessage(rec.status), "membership_inactive") };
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

/** OpenRouter's `usage.cost` (dollars) as micro-dollars, or null when it isn't there. */
export function costOf(obj) {
  const c = obj?.usage?.cost;
  return typeof c === "number" && Number.isFinite(c) && c >= 0 ? micro(c) : null;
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
  return [{ id: "auto", object: "model", owned_by: tier.id }].concat(tier.models.map((id) => ({ id, object: "model", owned_by: "openrouter" })));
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
    status: acct.rec.status,
    active: Boolean(r.acct),
    message: r.acct ? null : statusMessage(acct.rec.status),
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
  const seat = await store.addMember(`paid:dev:${acct.hash}`, await sha256Hex(device), pcfg.maxDevices, DEVICE_TTL, nowMs);
  if (!seat.ok) {
    return fail(403, `This Caelza key is already in use on ${pcfg.maxDevices} devices. Reset your license key on Whop to start over with this one.`, "device_limit");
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
  const headers = {
    Authorization: `Bearer ${pcfg.openrouterKey}`,
    "Content-Type": "application/json",
    "HTTP-Referer": pcfg.referer,
    "X-Title": acct.tier.name,
  };
  let last = null;
  for (const m of candidates) {
    const payload = cleanChat(body, m, { maxTokens: acct.tier.maxTokens });
    payload.usage = { include: true };
    let res;
    try {
      res = await fetchImpl(`${OPENROUTER_URL}/chat/completions`, { method: "POST", headers, body: JSON.stringify(payload) });
    } catch {
      last = 502;
      continue;
    }
    if (res.status === 429 || res.status >= 500) {
      last = res.status;
      continue;
    }
    if (!res.ok) {
      // Never pass the upstream's words along: they can name our account.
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
  return fail(last === 429 ? 429 : 502, "That model is busy right now. Try again in a minute or pick another.", "upstream_busy");
}

/**
 * Takes a refunded pack's credits back from a pack balance, once per payment.
 * `markerKey` is the "this payment was credited" marker the credit side sets.
 * Clamped at 0 (credits already spent are not owed back). If the refund lands
 * before the payment's own webhook, the payment marker is set here so the
 * late credit is skipped. Returns what was taken, in micro-dollars, or null
 * when this refund was already handled.
 */
export async function clawBack(store, { packKey, markerKey, refundKey, credits }, nowMs) {
  const first = await store.set(refundKey, "1", { ttl: PAYMENT_TTL, nx: true }, nowMs);
  if (!first) return null;
  // Never credited (refund arrived first): block the credit, take nothing.
  const notCredited = await store.set(markerKey, "refunded", { ttl: PAYMENT_TTL, nx: true }, nowMs);
  if (notCredited) return 0;
  try {
    const have = Math.max(0, await store.get(packKey, nowMs));
    const take = Math.min(have, credits);
    if (take > 0) await store.incrBy(packKey, -take, 0, nowMs);
    return take;
  } catch (err) {
    await store.del(refundKey).catch(() => {});
    throw err;
  }
}

/**
 * POST /v1/whop/webhook. Verified first (lib/whop.mjs), then:
 *  - payment.succeeded for a credit-pack plan → add the pack to that Whop
 *    user's balance, once per payment id;
 *  - refund.created / refund.updated with status `succeeded` for a pack
 *    payment → take that pack's credits back (clamped at 0), once per
 *    payment even when both events arrive;
 *  - any membership.* event → forget the cached lookup, so a cancel or a
 *    failed payment bites on the next message instead of in 10 minutes.
 * Everything else is acknowledged and ignored.
 */
export async function webhook(request, env, store, nowMs = Date.now()) {
  const pcfg = paidSettings(env);
  if (!pcfg.webhookSecret) return fail(503, "Webhooks aren't set up here.", "not_configured");
  const text = await request.text();
  if (text.length > 1_000_000) return fail(413, "Too large.", "too_large");
  const v = await verifyWebhook(pcfg.webhookSecret, request.headers, text, nowMs);
  if (!v.ok) return fail(401, "Bad signature.", "bad_signature");
  let ev;
  try {
    ev = JSON.parse(text);
  } catch {
    return fail(400, "Not JSON.", "bad_request");
  }
  const type = String(ev?.type ?? "");
  const d = ev?.data ?? {};

  if (type === "payment.succeeded") {
    const credits = pcfg.packs.get(d.variant_id ?? d.plan_id ?? d.plan?.id ?? "");
    const user = d.user?.id ?? d.user_id ?? null;
    if (!credits || !d.id) return json(200, { ok: true, ignored: "not_a_pack" });
    if (!user) return json(200, { ok: true, ignored: "no_user" });
    const marker = `paid:payment:${d.id}`;
    const first = await store.set(marker, "1", { ttl: PAYMENT_TTL, nx: true }, nowMs);
    if (!first) return json(200, { ok: true, duplicate: true });
    try {
      await store.incrBy(`paid:pack:${user}`, credits, 0, nowMs);
    } catch {
      await store.del(marker).catch(() => {});
      return fail(500, "Couldn't add the pack; Whop will retry.", "store_failed");
    }
    return json(200, { ok: true, credited: asDollars(credits) });
  }

  if (type === "refund.created" || type === "refund.updated") {
    const p = d.payment ?? {};
    const credits = pcfg.packs.get(p.plan?.id ?? p.plan_id ?? p.variant_id ?? "");
    const user = p.user?.id ?? p.user_id ?? null;
    if (!credits || !p.id) return json(200, { ok: true, ignored: "not_a_pack" });
    if (String(d.status ?? "") !== "succeeded") return json(200, { ok: true, ignored: "refund_not_final" });
    if (!user) return json(200, { ok: true, ignored: "no_user" });
    let took;
    try {
      took = await clawBack(store, { packKey: `paid:pack:${user}`, markerKey: `paid:payment:${p.id}`, refundKey: `paid:refund:${p.id}`, credits }, nowMs);
    } catch {
      return fail(500, "Couldn't take the pack back; Whop will retry.", "store_failed");
    }
    if (took === null) return json(200, { ok: true, duplicate: true });
    return json(200, { ok: true, refunded: asDollars(took) });
  }

  if (type.startsWith("membership.")) {
    const keys = [];
    if (typeof d.id === "string") {
      const h = await store.getStr(`paid:memkey:${d.id}`, nowMs);
      if (h) keys.push(`paid:lic:${h}`, `paid:memkey:${d.id}`);
    }
    if (typeof d.license_key === "string" && d.license_key) keys.push(`paid:lic:${await sha256Hex(d.license_key)}`);
    if (keys.length) await store.del(...keys);
    return json(200, { ok: true, cleared: keys.length > 0 });
  }

  return json(200, { ok: true, ignored: type || "unknown" });
}
