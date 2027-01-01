import assert from "node:assert/strict";
import test from "node:test";
import { authUrl, callbackCode, looksLikeOpenRouterKey, randomVerifier, s256Challenge } from "./openrouterOauth.logic.ts";

test("PKCE auth URL carries callback, challenge and S256", () => {
  const url = authUrl({ callbackUrl: "http://127.0.0.1:42617/settings?tab=brain", challenge: "abc" });
  const u = new URL(url);
  assert.equal(u.origin + u.pathname, "https://openrouter.ai/auth");
  assert.equal(u.searchParams.get("callback_url"), "http://127.0.0.1:42617/settings?tab=brain");
  assert.equal(u.searchParams.get("code_challenge"), "abc");
  assert.equal(u.searchParams.get("code_challenge_method"), "S256");
});

test("verifier, challenge, callback code and key shape", async () => {
  const verifier = randomVerifier((n) => new Uint8Array(n).fill(7));
  assert.ok(verifier.length >= 40);
  const challenge = await s256Challenge("verifier", async (data) => crypto.subtle.digest("SHA-256", data));
  assert.match(challenge, /^[A-Za-z0-9_-]+$/);
  assert.equal(callbackCode("?code=auth_1&tab=brain"), "auth_1");
  assert.equal(callbackCode("tab=brain"), null);
  assert.equal(looksLikeOpenRouterKey("sk-or-v1-abcdefghi"), true);
  assert.equal(looksLikeOpenRouterKey("cz_abc"), false);
});
