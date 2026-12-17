// Whop, one of the two ways to pay (the other is lib/billing/stripe.mjs).
// Everything that goes over the wire to Whop is in here, so the tests swap in
// a fake (relay/test/) and the core (lib/paid.mjs) only sees plain objects.
//
// Built on Whop's Current API (https://docs.whop.com/api-reference/), not the
// legacy v2 `validate_license`:
//   GET {base}/memberships/{id}  where {id} may be a `mem_` id OR a software
//   license key (docs: "Retrieve Membership: retrieves a membership by ID or
//   license key"). 200 = the Membership, 404 = unknown, 403 = not ours.
// Webhooks follow Standard Webhooks with Whop's twist: the HMAC key is the
// UTF-8 bytes of the whole `ws_...` secret, not base64-decoded
// (https://docs.whop.com/developer/guides/webhooks.md, "Verify without an SDK").
//
// Store keys this adapter owns: `paid:lic:<sha256(license key)>` (the cached
// lookup) and `paid:memkey:<membership id>` (so a webhook can drop it). The
// money keys are the core's, provider-qualified: `paid:pack:whop:<user id>`,
// `paid:used:whop:<membership id>:<period>`, `paid:payment:whop:<payment id>`.
//
// Zero dependencies: Web fetch + Web Crypto, so it runs on Vercel, Workers and node.

import { b64, hmacSha256, sameString, sha256Hex } from "../crypto.mjs";
import { fail, json } from "../relay.mjs";
import { asDollars, clawBack, creditPack, paidSettings, PAYMENT_TTL, refundShare } from "../paid.mjs";

/**
 * A Whop amount in thousandths of a major unit, or null. Webhook payloads
 * carry plain numbers in major units (refund `amount` 10.43, payment `total`
 * 6.9); the current API's Money objects carry `{ amount: "10.43" }`.
 */
export function minorOf(v) {
  const raw = v !== null && typeof v === "object" ? v.amount : v;
  if (raw === null || raw === undefined || String(raw).trim() === "") return null;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 1000) : null;
}

export { sameString, sha256Hex };

export const WHOP_API = "https://api.whop.com/api/v1";
/** The dated API version we built against; pinned so a Whop change can't reshape the answers under us. */
export const WHOP_API_VERSION = "2026-12-16-2";
/** Webhooks older (or newer) than this are refused, as the docs ask, so an old delivery can't be replayed. */
export const WEBHOOK_TOLERANCE_SECONDS = 5 * 60;

/** Membership states that get answers (Whop: `active` and `trialing` grant access; `completed` one-time purchases keep it). */
export const GOOD_STATUS = new Set(["active", "trialing", "completed"]);

/** The `webhook-signature` value Whop would send for this delivery (`v1,<base64>`). Exported for tests. */
export async function signWebhook(secret, id, timestamp, body) {
  return `v1,${b64(await hmacSha256(secret, `${id}.${timestamp}.${body}`))}`;
}

/**
 * Checks a delivery: the three `webhook-*` headers present, the timestamp
 * within 5 minutes of now, and one of the space-separated `v1,` signatures
 * matching. `body` must be the raw text, before any JSON parsing.
 */
export async function verifyWebhook(secret, headers, body, nowMs = Date.now()) {
  if (!secret) return { ok: false, why: "no_secret" };
  const get = (k) => (typeof headers.get === "function" ? headers.get(k) : headers[k]) ?? "";
  const id = String(get("webhook-id"));
  const ts = String(get("webhook-timestamp"));
  const sigs = String(get("webhook-signature"));
  if (!id || !ts || !sigs) return { ok: false, why: "missing_headers" };
  const t = Number(ts);
  if (!Number.isFinite(t) || Math.abs(nowMs / 1000 - t) > WEBHOOK_TOLERANCE_SECONDS) return { ok: false, why: "stale" };
  const want = await signWebhook(secret, id, ts, body);
  const ok = sigs.split(/\s+/).some((s) => s.startsWith("v1,") && sameString(s, want));
  return ok ? { ok: true, id } : { ok: false, why: "bad_signature" };
}

/**
 * The membership a license key belongs to, from Whop.
 * Returns { found: true, membership } or { found: false } (unknown / not ours).
 * Throws when Whop can't be reached or answers oddly, so the caller says
 * "try again" instead of "your key is wrong".
 */
export function whopClient(env, fetchImpl = fetch) {
  const apiKey = String(env?.WHOP_API_KEY ?? "").trim();
  const base = String(env?.WHOP_API_BASE ?? WHOP_API).trim().replace(/\/+$/, "");
  const version = String(env?.WHOP_API_VERSION ?? WHOP_API_VERSION).trim();
  return {
    configured: apiKey !== "",
    async membershipByLicenseKey(licenseKey) {
      const r = await fetchImpl(`${base}/memberships/${encodeURIComponent(licenseKey)}`, {
        method: "GET",
        headers: { Authorization: `Bearer ${apiKey}`, Accept: "application/json", "Api-Version-Date": version },
      });
      if (r.status === 404 || r.status === 403) return { found: false };
      if (!r.ok) throw new Error(`whop answered ${r.status}`);
      const membership = await r.json();
      if (!membership || typeof membership !== "object" || typeof membership.id !== "string") throw new Error("whop answered oddly");
      return { found: true, membership };
    },
  };
}

/** Which tier a Whop plan (variant) id buys: "plus", "pro", or null. */
export function tierOf(variantId, pcfg) {
  if (pcfg.whop.plans.pro.includes(variantId)) return "pro";
  if (pcfg.whop.plans.plus.includes(variantId)) return "plus";
  return null;
}

export function statusMessage(status) {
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

/** The Whop side of the billing interface (see lib/paid.mjs `resolve`). */
export const whopProvider = {
  id: "whop",
  name: "Whop",
  configured: (pcfg) => pcfg.whop.on,
  /** Any bearer that isn't a `cz_` key is a Whop license key. */
  owns: (key) => !/^cz_/.test(key),
  /**
   * { info } for a real Caelza key (active or not), or { error: Response }.
   * info = { provider, userId, accountId, tier, status, periodStart, periodEnd, active, message }.
   */
  async lookupKey(licenseKey, ctx) {
    const { store, whop, pcfg, nowMs } = ctx;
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
      await store.set(cacheKey, JSON.stringify(rec), { ttl: rec.found ? pcfg.whop.cacheSeconds : 60 }, nowMs);
      if (rec.found) await store.set(`paid:memkey:${rec.id}`, hash, { ttl: pcfg.whop.cacheSeconds + 120 }, nowMs);
    }
    if (!rec.found) return { error: notRecognised() };
    const tier = tierOf(rec.variantId, pcfg);
    if (!tier) return { error: fail(403, "That key isn't for Caelza Plus or Pro.", "not_a_caelza_plan") };
    const active = GOOD_STATUS.has(rec.status);
    return {
      info: {
        provider: "whop",
        userId: rec.userId ?? rec.id,
        accountId: rec.id,
        tier,
        status: rec.status,
        periodStart: rec.start,
        periodEnd: rec.end,
        active,
        message: active ? null : statusMessage(rec.status),
      },
    };
  },
};

/**
 * POST /v1/whop/webhook. Verified first, then:
 *  - payment.succeeded for a credit-pack plan → add the pack to that Whop
 *    user's balance, once per payment id;
 *  - refund.created / refund.updated with status `succeeded` for a pack
 *    payment → take back the refunded share of that pack (refund `amount`
 *    over the payment's `total`; clamped at 0), each refund id counted once
 *    even when both events arrive;
 *  - any membership.* event → forget the cached lookup, so a cancel or a
 *    failed payment bites on the next message instead of in 10 minutes.
 * Everything else is acknowledged and ignored.
 */
export async function webhook(request, env, store, nowMs = Date.now()) {
  const pcfg = paidSettings(env);
  if (!pcfg.whop.webhookSecret) return fail(503, "Webhooks aren't set up here.", "not_configured");
  const text = await request.text();
  if (text.length > 1_000_000) return fail(413, "Too large.", "too_large");
  const v = await verifyWebhook(pcfg.whop.webhookSecret, request.headers, text, nowMs);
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
    const credits = pcfg.whop.packs.get(d.variant_id ?? d.plan_id ?? d.plan?.id ?? "");
    const user = d.user?.id ?? d.user_id ?? null;
    if (!credits || !d.id) return json(200, { ok: true, ignored: "not_a_pack" });
    if (!user) return json(200, { ok: true, ignored: "no_user" });
    let added;
    try {
      added = await creditPack(store, { packKey: `paid:pack:whop:${user}`, provider: "whop", paymentId: d.id, credits }, nowMs);
    } catch {
      return fail(500, "Couldn't add the pack; Whop will retry.", "store_failed");
    }
    if (!added) return json(200, { ok: true, duplicate: true });
    return json(200, { ok: true, credited: asDollars(added) });
  }

  if (type === "refund.created" || type === "refund.updated") {
    const p = d.payment ?? {};
    const credits = pcfg.whop.packs.get(p.plan?.id ?? p.plan_id ?? p.variant_id ?? "");
    const user = p.user?.id ?? p.user_id ?? null;
    if (!credits || !p.id) return json(200, { ok: true, ignored: "not_a_pack" });
    if (String(d.status ?? "") !== "succeeded") return json(200, { ok: true, ignored: "refund_not_final" });
    if (!user) return json(200, { ok: true, ignored: "no_user" });
    // The refunded share so far: Whop's refund webhook carries this refund's
    // `amount` and the payment's `total` (major units), not the running
    // refunded total, so the relay sums the refunds itself, each refund id
    // (rf_…) once. When either amount is missing, the whole pack is taken.
    const amount = minorOf(d.amount);
    const paid = minorOf(p.total);
    let took;
    try {
      let share = { full: true };
      if (d.id && amount !== null && paid) {
        const rfKey = `paid:rf:whop:${d.id}`;
        const sumKey = `paid:refundsum:whop:${p.id}`;
        let sum;
        if (await store.set(rfKey, String(amount), { ttl: PAYMENT_TTL, nx: true }, nowMs)) {
          try {
            sum = await store.incrBy(sumKey, amount, PAYMENT_TTL, nowMs);
          } catch (err) {
            await store.del(rfKey).catch(() => {});
            throw err;
          }
        } else {
          sum = await store.get(sumKey, nowMs);
        }
        share = refundShare(sum, paid);
      }
      took = await clawBack(store, { packKey: `paid:pack:whop:${user}`, provider: "whop", paymentId: p.id, credits, share }, nowMs);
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
