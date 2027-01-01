// Stripe, the second way to pay (the first is lib/billing/whop.mjs).
//
// Stripe has no license keys, so the relay mints its own:
//   `cz_` + 32 random bytes, base64url (46 characters in all).
// A key is stored only as its SHA-256; the plain key exists in three places:
// the buyer's email, the one-time success page, and the app.
//
// Flow:
//   POST /v1/stripe/checkout   {kind, email?, key?} → a Stripe Checkout URL
//   (Stripe Checkout, then)    checkout.session.completed → mint a key, seal
//                              it for the success page, email it (Resend)
//   GET  /v1/stripe/key?session_id=cs_…   shows that key once, then never again
//   POST /v1/stripe/lost-key   {email} → new key emailed, old one revoked;
//                              always the same answer (no account enumeration)
//   POST /v1/stripe/portal     {key} → a Stripe billing portal URL
//   POST /v1/stripe/webhook    Stripe-Signature checked (HMAC-SHA256 over
//                              `t.payload`, 5 minutes), idempotent on event id
//
// Store keys this adapter owns (all hashed or ids, never a plain key):
//   stripe:key:<sha256(key)>        → {customerId, subscriptionId, kind}
//   stripe:cust:<customer id>       → {keyHash, subscriptionId, email}
//   stripe:sub:<subscription id>    → {customerId, status, priceId, start, end, at}
//   stripe:reveal:<sha256(session)> → the key, AES-GCM sealed with a key
//                                     derived from the session id (which only
//                                     the buyer's success URL carries)
//   stripe:revealed:<sha256(session)>, stripe:minted:<session id>,
//   stripe:event:<event id>, stripe:pi:<payment intent> → {customerId, credits}
// Money keys are the core's: paid:pack:stripe:<customer id>,
// paid:used:stripe:<subscription id>:<period>, paid:payment:stripe:<payment intent>.
//
// Zero dependencies: Stripe's REST API with form-encoded bodies over fetch,
// and Web Crypto for signatures. No Stripe SDK.

import { hex, hmacSha256, randomB64url, sameString, seal, sha256Hex, unseal } from "../crypto.mjs";
import { clientAddress, fail, json } from "../relay.mjs";
import { asDollars, bearerOf, clawBack, creditPack, micro, PACK_SIZES, PAYMENT_TTL, refundShare } from "../paid.mjs";
import { keyEmail } from "./email.mjs";

export const STRIPE_API = "https://api.stripe.com";
export const STRIPE_TOLERANCE_SECONDS = 5 * 60;
/** Stripe statuses that get answers; past_due, unpaid, canceled, incomplete, incomplete_expired and paused don't. */
export const GOOD_STATUS = new Set(["active", "trialing"]);
export const KEY_PATTERN = /^cz_[A-Za-z0-9_-]{43}$/;
export const KINDS = ["plus", "pro", "pack_small", "pack_medium", "pack_large"];

const GENERIC_LOST = "If there's an active Caelza plan for that email, a new key is on its way to it. The old key has stopped working.";

/** A fresh key: `cz_` + 32 random bytes, base64url. */
export function mintKey() {
  return `cz_${randomB64url(32)}`;
}

// --- signatures ------------------------------------------------------------

/** The `Stripe-Signature` header Stripe would send for this payload (exported for tests). */
export async function signStripe(secret, t, payload) {
  return `t=${t},v1=${hex(await hmacSha256(secret, `${t}.${payload}`))}`;
}

/**
 * Checks `Stripe-Signature: t=…,v1=…[,v1=…]` against the raw body: HMAC-SHA256
 * keyed with the whole `whsec_…` secret over `t.payload`, any v1 matching, and
 * t within 5 minutes of now.
 */
export async function verifyStripe(secret, header, payload, nowMs = Date.now()) {
  if (!secret) return { ok: false, why: "no_secret" };
  const parts = String(header ?? "")
    .split(",")
    .map((p) => p.trim().split("="));
  const t = parts.find(([k]) => k === "t")?.[1];
  const sigs = parts.filter(([k]) => k === "v1").map(([, v]) => v ?? "");
  if (!t || sigs.length === 0) return { ok: false, why: "missing_parts" };
  const ts = Number(t);
  if (!Number.isFinite(ts) || Math.abs(nowMs / 1000 - ts) > STRIPE_TOLERANCE_SECONDS) return { ok: false, why: "stale" };
  const want = hex(await hmacSha256(secret, `${t}.${payload}`));
  return sigs.some((s) => sameString(s, want)) ? { ok: true } : { ok: false, why: "bad_signature" };
}

// --- the Stripe REST client -------------------------------------------------

/** `{a: {b: [1]}}` → `a[b][0]=1`, the way Stripe's API reads nested fields. */
export function formEncode(obj) {
  const out = [];
  const walk = (prefix, v) => {
    if (v === undefined || v === null) return;
    if (Array.isArray(v)) v.forEach((x, i) => walk(`${prefix}[${i}]`, x));
    else if (typeof v === "object") for (const [k, x] of Object.entries(v)) walk(prefix ? `${prefix}[${k}]` : k, x);
    else out.push(`${encodeURIComponent(prefix)}=${encodeURIComponent(String(v))}`);
  };
  walk("", obj);
  return out.join("&");
}

/**
 * The few Stripe calls the relay makes. Each throws on a network error or a
 * 5xx/odd answer (the caller says "try again"); `getSubscription` returns
 * null for a 404.
 */
export function stripeClient(env, fetchImpl = fetch) {
  const key = String(env?.STRIPE_SECRET_KEY ?? "").trim();
  const base = String(env?.STRIPE_API_BASE ?? STRIPE_API).trim().replace(/\/+$/, "");
  const version = String(env?.STRIPE_API_VERSION ?? "").trim();
  const call = async (method, path, params) => {
    const headers = { Authorization: `Bearer ${key}` };
    if (version) headers["Stripe-Version"] = version;
    let url = `${base}${path}`;
    const init = { method, headers };
    if (method === "GET" && params) url += `?${formEncode(params)}`;
    else if (params) {
      headers["Content-Type"] = "application/x-www-form-urlencoded";
      init.body = formEncode(params);
    }
    const r = await fetchImpl(url, init);
    if (r.status === 404) return null;
    if (!r.ok) throw new Error(`stripe answered ${r.status}`);
    return r.json();
  };
  return {
    configured: key !== "",
    async createCheckoutSession(params) {
      const s = await call("POST", "/v1/checkout/sessions", params);
      if (!s?.url) throw new Error("stripe answered oddly");
      return s;
    },
    getSubscription: (id) => call("GET", `/v1/subscriptions/${encodeURIComponent(id)}`),
    async customersByEmail(email) {
      const r = await call("GET", "/v1/customers", { email, limit: 10 });
      return Array.isArray(r?.data) ? r.data : [];
    },
    async createPortalSession(customer, returnUrl) {
      const s = await call("POST", "/v1/billing_portal/sessions", returnUrl ? { customer, return_url: returnUrl } : { customer });
      if (!s?.url) throw new Error("stripe answered oddly");
      return s;
    },
  };
}

// --- state helpers ------------------------------------------------------------

const parse = (s) => {
  if (!s) return null;
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
};

const iso = (secs) => (Number.isFinite(Number(secs)) && Number(secs) > 0 ? new Date(Number(secs) * 1000).toISOString() : null);

/** A Stripe subscription object as the relay keeps it (period fields moved onto items in newer API versions; both are read). */
export function slimSub(sub, at = 0) {
  const item = sub?.items?.data?.[0] ?? {};
  return {
    customerId: typeof sub.customer === "string" ? sub.customer : sub.customer?.id ?? null,
    status: String(sub.status ?? ""),
    priceId: item.price?.id ?? sub.plan?.id ?? null,
    start: iso(sub.current_period_start ?? item.current_period_start),
    end: iso(sub.current_period_end ?? item.current_period_end),
    at: Number(at) || 0,
  };
}

/** "plus" | "pro" | null for a Stripe price id. */
export function tierOfPrice(priceId, pcfg) {
  if (pcfg.stripe.prices.pro.includes(priceId)) return "pro";
  if (pcfg.stripe.prices.plus.includes(priceId)) return "plus";
  return null;
}

/** Pack credits (micro-dollars) for a checkout kind like `pack_small`, or 0. */
export function packCredits(kind) {
  const size = /^pack_(small|medium|large)$/.exec(String(kind ?? ""))?.[1];
  return size ? micro(PACK_SIZES[size]) : 0;
}

async function storeSub(store, pcfg, subId, slim, nowMs) {
  await store.set(`stripe:sub:${subId}`, JSON.stringify(slim), { ttl: pcfg.stripe.syncSeconds }, nowMs);
}

/** The subscription's state: from the store (kept fresh by webhooks), else from Stripe. null = no such subscription. */
async function subState(ctx, subId) {
  const { store, pcfg, nowMs, stripe } = ctx;
  const cached = parse(await store.getStr(`stripe:sub:${subId}`, nowMs));
  if (cached) return cached;
  const sub = await stripe.getSubscription(subId);
  if (!sub) return null;
  const slim = slimSub(sub, Math.floor(nowMs / 1000));
  await storeSub(store, pcfg, subId, slim, nowMs);
  return slim;
}

async function keyRecord(store, key, nowMs) {
  if (!KEY_PATTERN.test(key)) return null;
  const hash = await sha256Hex(key);
  const rec = parse(await store.getStr(`stripe:key:${hash}`, nowMs));
  return rec ? { hash, ...rec } : null;
}

/** Mints and stores a key for a subscription; revokes the customer's previous key when `revoke` is set. Returns the plain key. */
async function issueKey(ctx, { customerId, subscriptionId, email, revoke = false }) {
  const { store, nowMs } = ctx;
  const key = mintKey();
  const hash = await sha256Hex(key);
  const prev = parse(await store.getStr(`stripe:cust:${customerId}`, nowMs));
  await store.set(`stripe:key:${hash}`, JSON.stringify({ customerId, subscriptionId: subscriptionId ?? null }), {}, nowMs);
  await store.set(`stripe:cust:${customerId}`, JSON.stringify({ keyHash: hash, subscriptionId: subscriptionId ?? prev?.subscriptionId ?? null, email: email ?? prev?.email ?? null }), {}, nowMs);
  if (revoke && prev?.keyHash && prev.keyHash !== hash) await store.del(`stripe:key:${prev.keyHash}`, `paid:dev:stripe:${prev.keyHash}`);
  return key;
}

async function sendKey(ctx, { to, key, tierName, lost }) {
  const { mailer, pcfg } = ctx;
  if (!to || !mailer?.configured) return false;
  const { subject, text, html } = keyEmail({ key, tierName, portalUrl: pcfg.stripe.portalLoginUrl, lostKeyUrl: pcfg.stripe.lostKeyUrl, lost });
  try {
    await mailer.send({ to, subject, text, html });
    return true;
  } catch (e) {
    // Logged, never thrown: the key is already issued and the webhook must still answer 200.
    console.error(`caelza key email failed (${mailer.provider ?? "mailer"}): ${e?.message ?? e}`);
    return false; // the key is still on the success page, and "Lost your key?" sends a new one
  }
}

async function bodyJson(request, max = 10_000) {
  const text = await request.text();
  if (text.length > max) return null;
  try {
    const b = JSON.parse(text || "{}");
    return b && typeof b === "object" ? b : null;
  } catch {
    return null;
  }
}

async function limited(store, key, limit, ttl, nowMs) {
  return (await store.incr(key, ttl, nowMs)) > limit;
}

const notOn = (pcfg) => (pcfg.stripe.on ? null : fail(503, "Paying with Stripe isn't switched on here yet.", "stripe_off"));

// --- the billing adapter --------------------------------------------------------

export function statusMessage(status) {
  if (status === "past_due" || status === "unpaid") return "Your last Caelza payment didn't go through. Update your card under Manage billing and your key works again.";
  if (status === "incomplete") return "Your Caelza payment hasn't finished yet. Try again in a minute.";
  if (status === "paused") return "Your Caelza plan is paused. Resume it under Manage billing to keep using it.";
  return "This Caelza key isn't active anymore (canceled or expired). Subscribe again to keep using it, or pick another model.";
}

/** The Stripe side of the billing interface (see lib/paid.mjs `resolve`). */
export const stripeProvider = {
  id: "stripe",
  name: "Stripe",
  configured: (pcfg) => pcfg.stripe.on,
  owns: (key) => /^cz_/.test(key),
  async lookupKey(key, ctx) {
    const notRecognised = () => fail(401, "That Caelza key wasn't recognised. Check it's copied in full from your Caelza email.", "invalid_key");
    const rec = await keyRecord(ctx.store, key, ctx.nowMs);
    if (!rec) return { error: notRecognised() };
    if (!rec.subscriptionId) {
      return {
        info: {
          provider: "stripe",
          userId: rec.customerId,
          accountId: rec.customerId,
          tier: "credits",
          status: "active",
          periodStart: null,
          periodEnd: null,
          active: true,
          packOnly: true,
          message: null,
        },
      };
    }
    let sub;
    try {
      sub = await subState(ctx, rec.subscriptionId);
    } catch {
      return { error: fail(503, "We couldn't check your Caelza key just now. Try again in a minute.", "stripe_unreachable") };
    }
    const s = sub ?? { status: "canceled", priceId: null, start: null, end: null };
    const tier = tierOfPrice(s.priceId, ctx.pcfg) ?? (sub ? null : "plus");
    if (!tier) return { error: fail(403, "That key isn't for Caelza Plus or Pro.", "not_a_caelza_plan") };
    const active = GOOD_STATUS.has(s.status);
    return {
      info: {
        provider: "stripe",
        userId: rec.customerId,
        accountId: rec.subscriptionId,
        tier,
        status: s.status,
        periodStart: s.start,
        periodEnd: s.end,
        active,
        message: active ? null : statusMessage(s.status),
      },
    };
  },
};

// --- routes ---------------------------------------------------------------------

function successUrl(u) {
  if (u.includes("{CHECKOUT_SESSION_ID}")) return u;
  return `${u}${u.includes("?") ? "&" : "?"}session_id={CHECKOUT_SESSION_ID}`;
}

/** POST /v1/stripe/checkout {kind, email?, key?} → {url}. */
export async function checkout(ctx) {
  const { request, pcfg, store, stripe, nowMs } = ctx;
  const off = notOn(pcfg);
  if (off) return off;
  const minute = Math.floor(nowMs / 60000);
  if (await limited(store, `stripe:rl:checkout:${clientAddress(request)}:${minute}`, 10, 120, nowMs)) {
    return fail(429, "Too many tries at once. Wait a minute and try again.", "slow_down");
  }
  const b = await bodyJson(request);
  if (!b) return fail(400, "That wasn't a checkout request.", "bad_request");
  const kind = String(b.kind ?? "");
  if (!KINDS.includes(kind)) return fail(400, "Pick Plus, Pro or a credit pack.", "bad_kind");
  const email = typeof b.email === "string" ? b.email.trim() : "";
  if (email && (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) return fail(400, "That email doesn't look right.", "bad_email");
  const s = pcfg.stripe;
  if (!s.successUrl || !s.cancelUrl) return fail(503, "Checkout isn't set up here yet.", "not_configured");

  const params = {
    success_url: successUrl(s.successUrl),
    cancel_url: s.cancelUrl,
    line_items: [{ price: "", quantity: 1 }],
    metadata: { kind },
  };
  if (kind === "plus" || kind === "pro") {
    const price = s.prices[kind][0];
    if (!price) return fail(503, "That plan isn't set up here yet.", "not_configured");
    params.mode = "subscription";
    params.line_items[0].price = price;
    params.subscription_data = { metadata: { kind } };
    if (s.trialDays > 0) params.subscription_data.trial_period_days = s.trialDays;
    if (email) params.customer_email = email;
  } else {
    const price = s.packPrices[kind];
    if (!price) return fail(503, "That pack isn't set up here yet.", "not_configured");
    // A pack can land on an existing key, or mint a new cz_ key with no subscription.
    const key = typeof b.key === "string" ? b.key.trim() : bearerOf(request);
    const rec = key ? await keyRecord(store, key, nowMs) : null;
    if (key && !rec) return fail(400, "That Caelza key wasn't recognised. Leave the key blank to buy a pack on its own.", "invalid_key");
    params.mode = "payment";
    params.line_items[0].price = price;
    params.payment_intent_data = { metadata: { kind } };
    if (rec) params.customer = rec.customerId;
    else {
      params.customer_creation = "always";
      if (email) params.customer_email = email;
    }
  }
  let session;
  try {
    session = await stripe.createCheckoutSession(params);
  } catch {
    return fail(503, "We couldn't reach the payment page just now. Try again in a minute.", "stripe_unreachable");
  }
  return json(200, { url: session.url });
}

/** GET /v1/stripe/key?session_id=cs_… → {key} once; 202 while the webhook hasn't landed; 410 after. */
export async function revealKey(ctx) {
  const { request, pcfg, store, nowMs } = ctx;
  const off = notOn(pcfg);
  if (off) return off;
  const minute = Math.floor(nowMs / 60000);
  if (await limited(store, `stripe:rl:key:${clientAddress(request)}:${minute}`, 30, 120, nowMs)) {
    return fail(429, "Too many tries at once. Wait a minute and try again.", "slow_down");
  }
  const sessionId = new URL(request.url).searchParams.get("session_id") ?? "";
  if (!/^cs_[A-Za-z0-9_]{4,250}$/.test(sessionId)) return fail(400, "That link is missing its checkout id.", "bad_session");
  const h = await sha256Hex(sessionId);
  const sealed = await store.getStr(`stripe:reveal:${h}`, nowMs);
  if (!sealed) {
    if (await store.getStr(`stripe:revealed:${h}`, nowMs)) {
      return fail(410, "This key was already shown. It's in your email too; if you've lost it, use \"Lost your key?\".", "already_shown");
    }
    return json(202, { pending: true, message: "Still setting up your key. This page checks again in a few seconds." });
  }
  const first = await store.set(`stripe:revealed:${h}`, "1", { ttl: PAYMENT_TTL }, nowMs);
  if (!first) return fail(410, "This key was already shown. It's in your email too; if you've lost it, use \"Lost your key?\".", "already_shown");
  await store.del(`stripe:reveal:${h}`);
  const opened = parse(await unseal(`caelza-reveal:${sessionId}`, sealed));
  if (!opened?.key) return fail(410, "This key can't be shown. Use \"Lost your key?\" to get a new one by email.", "already_shown");
  return json(200, { key: opened.key, tier: opened.tier ?? null });
}

/** POST /v1/stripe/lost-key {email}: always the same answer. */
export async function lostKey(ctx) {
  const { request, pcfg, store, stripe, nowMs } = ctx;
  const off = notOn(pcfg);
  if (off) return off;
  const hour = Math.floor(nowMs / 3600000);
  if (await limited(store, `stripe:rl:lost:${clientAddress(request)}:${hour}`, 5, 7200, nowMs)) {
    return fail(429, "Too many tries. Wait an hour and try again.", "slow_down");
  }
  const b = await bodyJson(request);
  const email = typeof b?.email === "string" ? b.email.trim().toLowerCase() : "";
  if (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail(400, "That email doesn't look right.", "bad_email");
  const generic = json(200, { ok: true, message: GENERIC_LOST });
  const day = Math.floor(nowMs / 86400000);
  // Per email too, so nobody can flood someone's inbox (or churn their key) from many addresses.
  if (await limited(store, `stripe:rl:lostmail:${await sha256Hex(email)}:${day}`, 3, 2 * 86400, nowMs)) return generic;
  let customers;
  try {
    customers = await stripe.customersByEmail(email);
  } catch {
    return fail(503, "We couldn't do that just now. Try again in a minute.", "stripe_unreachable");
  }
  for (const c of customers) {
    const rec = parse(await store.getStr(`stripe:cust:${c.id}`, nowMs));
    if (!rec) continue;
    if (rec.subscriptionId) {
      let sub;
      try {
        sub = await subState(ctx, rec.subscriptionId);
      } catch {
        return fail(503, "We couldn't do that just now. Try again in a minute.", "stripe_unreachable");
      }
      if (!sub || !GOOD_STATUS.has(sub.status)) continue;
      const key = await issueKey(ctx, { customerId: c.id, subscriptionId: rec.subscriptionId, email: c.email ?? email, revoke: true });
      const tier = tierOfPrice(sub.priceId, pcfg);
      await sendKey(ctx, { to: c.email ?? email, key, tierName: tier ? pcfg.tiers[tier].name : null, lost: true });
      break;
    }
    const key = await issueKey(ctx, { customerId: c.id, subscriptionId: null, email: c.email ?? email, revoke: true });
    await sendKey(ctx, { to: c.email ?? email, key, tierName: "Caelza AI Credits", lost: true });
    break;
  }
  return generic;
}

/** POST /v1/stripe/portal {key} → {url} for Stripe's billing portal. */
export async function portal(ctx) {
  const { request, pcfg, store, stripe, nowMs } = ctx;
  const off = notOn(pcfg);
  if (off) return off;
  const minute = Math.floor(nowMs / 60000);
  if (await limited(store, `stripe:rl:portal:${clientAddress(request)}:${minute}`, 10, 120, nowMs)) {
    return fail(429, "Too many tries at once. Wait a minute and try again.", "slow_down");
  }
  const b = await bodyJson(request);
  const key = typeof b?.key === "string" ? b.key.trim() : bearerOf(request);
  const rec = key ? await keyRecord(store, key, nowMs) : null;
  if (!rec) return fail(401, "That Caelza key wasn't recognised.", "invalid_key");
  try {
    const s = await stripe.createPortalSession(rec.customerId, pcfg.stripe.portalReturnUrl || undefined);
    return json(200, { url: s.url });
  } catch {
    return fail(503, "We couldn't open billing just now. Try again in a minute.", "stripe_unreachable");
  }
}

// --- webhook ----------------------------------------------------------------------

const subIdOfInvoice = (inv) =>
  (typeof inv.subscription === "string" ? inv.subscription : inv.subscription?.id) ??
  inv.parent?.subscription_details?.subscription ??
  inv.lines?.data?.find((l) => l.subscription)?.subscription ??
  null;

async function onCheckoutDone(ctx, s, ev) {
  const { store, pcfg, nowMs } = ctx;
  const customerId = typeof s.customer === "string" ? s.customer : s.customer?.id;
  if (s.mode === "subscription") {
    const subId = typeof s.subscription === "string" ? s.subscription : s.subscription?.id;
    if (!customerId || !subId) return { ignored: "no_customer" };
    const first = await store.set(`stripe:minted:${s.id}`, "1", { ttl: PAYMENT_TTL, nx: true }, nowMs);
    if (!first) return { duplicate: true };
    const email = s.customer_details?.email ?? s.customer_email ?? null;
    // A new subscription for a customer replaces their key (one key per customer).
    const key = await issueKey(ctx, { customerId, subscriptionId: subId, email, revoke: true });
    const kind = s.metadata?.kind;
    const tierName = kind === "pro" || kind === "plus" ? pcfg.tiers[kind].name : null;
    const sealed = await seal(`caelza-reveal:${s.id}`, JSON.stringify({ key, tier: kind ?? null }));
    await store.set(`stripe:reveal:${await sha256Hex(s.id)}`, sealed, { ttl: pcfg.stripe.revealSeconds }, nowMs);
    const emailed = await sendKey(ctx, { to: email, key, tierName });
    return { minted: true, emailed };
  }
  if (s.mode === "payment") {
    const credits = packCredits(s.metadata?.kind);
    const pi = typeof s.payment_intent === "string" ? s.payment_intent : s.payment_intent?.id;
    if (!credits || !pi) return { ignored: "not_a_pack" };
    if (s.payment_status !== "paid") return { ignored: "not_paid_yet" };
    if (!customerId) return { ignored: "no_customer" };
    await store.set(`stripe:pi:${pi}`, JSON.stringify({ customerId, credits }), { ttl: PAYMENT_TTL }, nowMs);
    const added = await creditPack(store, { packKey: `paid:pack:stripe:${customerId}`, provider: "stripe", paymentId: pi, credits }, nowMs);
    const prev = parse(await store.getStr(`stripe:cust:${customerId}`, nowMs));
    if (!prev?.keyHash) {
      const first = await store.set(`stripe:minted:${s.id}`, "1", { ttl: PAYMENT_TTL, nx: true }, nowMs);
      if (first) {
        const email = s.customer_details?.email ?? s.customer_email ?? null;
        const key = await issueKey(ctx, { customerId, subscriptionId: null, email, revoke: false });
        const sealed = await seal(`caelza-reveal:${s.id}`, JSON.stringify({ key, tier: "credits" }));
        await store.set(`stripe:reveal:${await sha256Hex(s.id)}`, sealed, { ttl: pcfg.stripe.revealSeconds }, nowMs);
        await sendKey(ctx, { to: email, key, tierName: "Caelza AI Credits" });
      }
    }
    return added ? { credited: asDollars(added) } : { duplicate: true };
  }
  return { ignored: "mode" };
}

async function onSubscription(ctx, sub, ev) {
  const { store, pcfg, nowMs } = ctx;
  if (!sub?.id) return { ignored: "no_subscription" };
  const prev = parse(await store.getStr(`stripe:sub:${sub.id}`, nowMs));
  if (prev && prev.at > Number(ev.created ?? 0)) return { ignored: "older_event" };
  const slim = slimSub(sub, ev.created);
  if (ev.type === "customer.subscription.deleted") slim.status = "canceled";
  await storeSub(store, pcfg, sub.id, slim, nowMs);
  return { status: slim.status };
}

async function onInvoice(ctx, inv, ev) {
  const subId = subIdOfInvoice(inv);
  if (!subId) return { ignored: "not_a_subscription" };
  // The invoice doesn't carry the new status or period; ask Stripe for the subscription as it is now.
  const sub = await ctx.stripe.getSubscription(subId);
  if (!sub) return { ignored: "no_subscription" };
  const slim = slimSub(sub, Math.max(Number(ev.created ?? 0), Math.floor(ctx.nowMs / 1000)));
  await storeSub(ctx.store, ctx.pcfg, subId, slim, ctx.nowMs);
  return { status: slim.status };
}

async function onRefund(ctx, charge) {
  const { store, nowMs } = ctx;
  const pi = typeof charge.payment_intent === "string" ? charge.payment_intent : charge.payment_intent?.id;
  if (!pi) return { ignored: "not_a_pack" };
  const pack = parse(await store.getStr(`stripe:pi:${pi}`, nowMs));
  // The charge carries the running total: `amount_refunded` of `amount` (cents),
  // so a repeat delivery is the same share and takes nothing more. Without
  // those numbers the whole pack is taken.
  const share = refundShare(charge.amount_refunded, charge.amount);
  // Not a pack we know of yet: still record the share, so a pack credit
  // arriving after its own refund adds only the part not refunded.
  const took = await clawBack(
    store,
    { packKey: pack ? `paid:pack:stripe:${pack.customerId}` : "paid:pack:stripe:unknown", provider: "stripe", paymentId: pi, credits: pack?.credits ?? 0, share },
    nowMs,
  );
  if (took === null) return { duplicate: true };
  return pack ? { refunded: asDollars(took) } : { ignored: "not_a_pack" };
}

/**
 * POST /v1/stripe/webhook. Verified first; each event id handled once (a
 * failure undoes the marker and answers 500, so Stripe retries).
 */
export async function webhook(ctx) {
  const { request, pcfg, store, nowMs } = ctx;
  if (!pcfg.stripe.configured || !pcfg.stripe.webhookSecret) return fail(503, "Webhooks aren't set up here.", "not_configured");
  const text = await request.text();
  if (text.length > 1_000_000) return fail(413, "Too large.", "too_large");
  const v = await verifyStripe(pcfg.stripe.webhookSecret, request.headers.get("stripe-signature"), text, nowMs);
  if (!v.ok) return fail(400, "Bad signature.", "bad_signature");
  let ev;
  try {
    ev = JSON.parse(text);
  } catch {
    return fail(400, "Not JSON.", "bad_request");
  }
  const type = String(ev?.type ?? "");
  const obj = ev?.data?.object ?? {};
  if (!ev?.id) return fail(400, "No event id.", "bad_request");
  const marker = `stripe:event:${ev.id}`;
  const first = await store.set(marker, "1", { ttl: 30 * 86400, nx: true }, nowMs);
  if (!first) return json(200, { ok: true, duplicate: true });
  try {
    let out;
    if (type === "checkout.session.completed" || type === "checkout.session.async_payment_succeeded") out = await onCheckoutDone(ctx, obj, ev);
    else if (type === "customer.subscription.created" || type === "customer.subscription.updated" || type === "customer.subscription.deleted") out = await onSubscription(ctx, obj, ev);
    else if (type === "invoice.paid" || type === "invoice.payment_failed") out = await onInvoice(ctx, obj, ev);
    else if (type === "charge.refunded") out = await onRefund(ctx, obj);
    else out = { ignored: type || "unknown" };
    return json(200, { ok: true, ...out });
  } catch {
    await store.del(marker).catch(() => {});
    return fail(500, "Couldn't handle that event; Stripe will retry.", "failed");
  }
}
