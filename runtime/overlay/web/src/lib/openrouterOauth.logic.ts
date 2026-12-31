// OpenRouter OAuth PKCE: 1-click login that returns the user's sk-or- key.
// Plain TypeScript; Web Crypto is passed in so tests can stub it.

export const OPENROUTER_AUTH = "https://openrouter.ai/auth";
export const OPENROUTER_KEYS = "https://openrouter.ai/api/v1/auth/keys";
export const VERIFIER_KEY = "caelza.openrouter.pkce";

export function base64url(bytes: ArrayBuffer | Uint8Array): string {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = "";
  for (const b of u8) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function randomVerifier(random: (n: number) => Uint8Array): string {
  return base64url(random(32));
}

export async function s256Challenge(verifier: string, digest: (data: Uint8Array) => Promise<ArrayBuffer>): Promise<string> {
  const hash = await digest(new TextEncoder().encode(verifier));
  return base64url(hash);
}

export function authUrl(opts: { callbackUrl: string; challenge: string }): string {
  const u = new URL(OPENROUTER_AUTH);
  u.searchParams.set("callback_url", opts.callbackUrl);
  u.searchParams.set("code_challenge", opts.challenge);
  u.searchParams.set("code_challenge_method", "S256");
  return u.toString();
}

export function callbackCode(search: string): string | null {
  const q = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  const code = (q.get("code") ?? "").trim();
  return code || null;
}

export function looksLikeOpenRouterKey(raw: string): boolean {
  return /^sk-or-[A-Za-z0-9_-]{8,}$/.test(raw.trim());
}
