// Small Web Crypto helpers shared by the billing adapters. Zero dependencies:
// the same code runs on Vercel, Cloudflare Workers and node's test runner.

const enc = new TextEncoder();
const dec = new TextDecoder();

/** SHA-256 of a string as hex. Store keys derived from a secret (a license key, a cz_ key, an email) use this, never the secret itself. */
export async function sha256Hex(text) {
  return hex(await crypto.subtle.digest("SHA-256", enc.encode(String(text))));
}

export function hex(buf) {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function b64(buf) {
  let s = "";
  for (const b of new Uint8Array(buf)) s += String.fromCharCode(b);
  return btoa(s);
}

export function b64url(buf) {
  return b64(buf).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function fromB64url(s) {
  const t = String(s).replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(t + "=".repeat((4 - (t.length % 4)) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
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

/** HMAC-SHA256 keyed with the UTF-8 bytes of `secret`. */
export async function hmacSha256(secret, message) {
  const key = await crypto.subtle.importKey("raw", enc.encode(String(secret)), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return crypto.subtle.sign("HMAC", key, enc.encode(String(message)));
}

/** `n` random bytes as base64url. */
export function randomB64url(n = 32) {
  return b64url(crypto.getRandomValues(new Uint8Array(n)));
}

async function aesKey(secret) {
  const raw = await crypto.subtle.digest("SHA-256", enc.encode(String(secret)));
  return crypto.subtle.importKey("raw", raw, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

/** AES-GCM seal with a key derived from `secret` (SHA-256). Output: base64url(iv ‖ ciphertext). */
export async function seal(secret, plaintext) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await aesKey(secret), enc.encode(String(plaintext)));
  const out = new Uint8Array(12 + ct.byteLength);
  out.set(iv, 0);
  out.set(new Uint8Array(ct), 12);
  return b64url(out);
}

/** Opens what `seal` made, or null when the secret is wrong or it was tampered with. */
export async function unseal(secret, sealed) {
  try {
    const all = fromB64url(sealed);
    const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: all.slice(0, 12) }, await aesKey(secret), all.slice(12));
    return dec.decode(pt);
  } catch {
    return null;
  }
}
