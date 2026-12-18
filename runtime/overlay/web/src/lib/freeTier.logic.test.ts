import { test } from "node:test";
import assert from "node:assert/strict";

import {
  FREE_ALIAS,
  FREE_DISCLAIMER,
  FREE_PROVIDER_TYPE,
  FREE_REF,
  FREE_RELAY_DEFAULT,
  activeRelay,
  caelMayUseFree,
  canTurnOnFree,
  freeBlock,
  freeOffered,
  freeProviderOps,
  freeStaged,
  isFree,
  relayUrl,
  restoreOps,
} from "./freeTier.logic.ts";
import { brainOps } from "./brain.logic.ts";

test("the disclaimer is Hailey's words, exactly", () => {
  assert.equal(FREE_DISCLAIMER, "While we're testing, free credits are a shared, limited pool, first come first served.");
});

test("turning it on is gated on crash and error reports, then the disclaimer", () => {
  const relay = "https://relay.example/v1";
  assert.equal(freeBlock({ relay: null, errorReports: true, accepted: true }), "no_relay");
  assert.equal(freeBlock({ relay, errorReports: false, accepted: true }), "needs_reports");
  assert.equal(freeBlock({ relay, errorReports: true, accepted: false }), "needs_accept");
  assert.equal(canTurnOnFree({ relay, errorReports: false, accepted: true }), false);
  assert.equal(canTurnOnFree({ relay, errorReports: true, accepted: true }), true);
});

test("the app never needs a key for the relay: the provider is an address and nothing else", () => {
  const s = freeStaged("https://relay.example/v1/");
  assert.equal(s.provider_type, FREE_PROVIDER_TYPE);
  assert.equal(s.alias, FREE_ALIAS);
  assert.deepEqual(s.fields, { uri: "https://relay.example/v1" });
  assert.ok(!brainOps("main", s).some((o) => /api_key|token|secret/i.test(o.path)));
  assert.equal(s.model, "auto");
  assert.equal(FREE_REF, `${FREE_PROVIDER_TYPE}.${FREE_ALIAS}`);
});

test("relay addresses: https only (http only on this machine), no credentials, no query", () => {
  assert.equal(relayUrl("https://relay.example/v1/"), "https://relay.example/v1");
  assert.equal(relayUrl("http://relay.example/v1"), null);
  assert.equal(relayUrl("http://127.0.0.1:8787/v1"), "http://127.0.0.1:8787/v1");
  assert.equal(relayUrl("https://user:pw@relay.example/v1"), null);
  assert.equal(relayUrl("https://relay.example/v1?key=x"), null);
  assert.equal(relayUrl("not a url"), null);
  assert.equal(activeRelay(null), relayUrl(FREE_RELAY_DEFAULT));
  assert.equal(activeRelay("https://try.example/v1"), "https://try.example/v1");
});

test("the built-in relay is ER's, but the local model stays the default until the owner turns Caelza Free on", () => {
  assert.equal(FREE_RELAY_DEFAULT, "https://caelza-free-relay.vercel.app/v1");
  assert.equal(activeRelay(null), "https://caelza-free-relay.vercel.app/v1");
  assert.equal(activeRelay(null, ""), null);
  assert.equal(freeBlock({ relay: activeRelay(null), errorReports: false, accepted: false }), "needs_reports");
  assert.equal(freeBlock({ relay: activeRelay(null), errorReports: true, accepted: false }), "needs_accept");
});

test("turning it off goes back to the brain it had", () => {
  assert.deepEqual(restoreOps("main", "llamacpp.local"), [{ op: "replace", path: "agents.main.model_provider", value: "llamacpp.local" }]);
  assert.deepEqual(restoreOps("main", FREE_REF), []);
  assert.deepEqual(restoreOps("main", null), []);
  assert.deepEqual(restoreOps("main", "bad ref"), []);
  assert.throws(() => restoreOps("main.x", "a.b"));
  assert.equal(isFree(FREE_REF), true);
  assert.equal(isFree("openrouter.default"), false);
});

test("Cael may use it only when the owner has it on and said yes", () => {
  assert.equal(caelMayUseFree(true, true), true);
  assert.equal(caelMayUseFree(false, true), false);
  assert.equal(caelMayUseFree(true, false), false);
});

test("making Caelza Free listable writes only its own entry and moves no agent", () => {
  const relay = "https://caelza-free-relay.vercel.app/v1";
  const ops = freeProviderOps(relay, { uri: null, model: null });
  assert.deepEqual(ops, [
    { op: "replace", path: "providers.models.custom.caelza_free.uri", value: relay },
    { op: "replace", path: "providers.models.custom.caelza_free.model", value: "auto" },
  ]);
  assert.ok(ops.every((o) => !o.path.startsWith("agents.")));
  // Already right: nothing to write; a model the owner picked is kept.
  assert.deepEqual(freeProviderOps(relay + "/", { uri: relay, model: "nim/stepfun-ai/step-5-preview" }), []);
  assert.throws(() => freeProviderOps("ftp://x", { uri: null, model: null }));
});

test("Caelza Free's models are offered only behind the same yes as turning it on", () => {
  assert.equal(freeOffered({ relay: "https://r/v1", errorReports: true, accepted: true }), true);
  assert.equal(freeOffered({ relay: "https://r/v1", errorReports: false, accepted: true }), false);
  assert.equal(freeOffered({ relay: "https://r/v1", errorReports: true, accepted: false }), false);
});

test("an agent's own copy of Caelza Free is Caelza Free", () => {
  assert.ok(isFree("custom.caelza_free__cael"));
  assert.ok(!isFree("custom.caelza_free__"));
  assert.ok(!isFree("custom.caelza_freebie"));
  assert.ok(!isFree("custom.caelza_plus__cael"));
  // Never restored onto Caelza Free, copy or not.
  assert.deepEqual(restoreOps("cael", "custom.caelza_free__cael"), []);
  assert.deepEqual(restoreOps("cael", "anthropic.default__cael"), [{ op: "replace", path: "agents.cael.model_provider", value: "anthropic.default__cael" }]);
});
