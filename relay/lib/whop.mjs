// Whop, the one place the relay talks to it. Everything that goes over the
// wire to Whop is in here, so the tests swap in a fake (relay/test/) and the
// rest of the relay only sees plain objects.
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
// Zero dependencies: Web fetch + Web Crypto, so it runs on Vercel, Workers and node.

export const WHOP_API = "https://api.whop.com/api/v1";
/** The dated API version we built against; pinned so a Whop change can't reshape the answers under us. */
export const WHOP_API_VERSION = "2026-12-16-2";
/** Webhooks older (or newer) than this are refused, as the docs ask, so an old delivery can't be replayed. */
export const WEBHOOK_TOLERANCE_SECONDS = 5 * 60;

const enc = new TextEncoder();

/** SHA-256 of a string as hex. Store keys derived from a license key use this, never the key itself. */
export async function sha256Hex(text) {
  const buf = await crypto.subtle.digest("SHA-256", enc.encode(String(text)));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function b64(buf) {
  let s = "";
  for (const b of new Uint8Array(buf)) s += String.fromCharCode(b);
  return btoa(s);
}

/** Equal strings, compared without leaking where they first differ. */
export function sameString(a, b) {
  const x = enc.encode(String(a));
  const y = enc.encode(String(b));
  let diff = x.length ^ y.length;
  const n = Math.max(x.length, y.length);
  for (let i = 0; i < n; i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

/** The `webhook-signature` value Whop would send for this delivery (`v1,<base64>`). Exported for tests. */
export async function signWebhook(secret, id, timestamp, body) {
  const key = await crypto.subtle.importKey("raw", enc.encode(String(secret)), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = await crypto.subtle.sign("HMAC", key, enc.encode(`${id}.${timestamp}.${body}`));
  return `v1,${b64(mac)}`;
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
