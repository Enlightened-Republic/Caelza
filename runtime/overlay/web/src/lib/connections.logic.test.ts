import { test } from "node:test";
import assert from "node:assert/strict";

// The Telegram card's logic runs with this suite (package.json lists this file), so no patch has to touch the test list.
import "./telegram.logic.test.ts";

import { CONNECTIONS, canTest, isCopyRef, connectionById, isKeyRef, keyPath, keyRefFor, savedKeyRefs, keyStatus, localRef, matonRemoveOps, matonTools, pastedLine, pasteOk, plainError, providerRefs, scrub, statusOf, testLine } from "./connections.logic.ts";

// A made-up key shape for the tests; not a key to anything.
const FAKE = "sk-test-0000000000000000000000FAKE";

test("one card each: the brain, Maton, ElevenLabs, each with plain words, a key link and Cael's help", () => {
  assert.deepEqual(
    CONNECTIONS.map((c) => c.id),
    ["brain", "maton", "elevenlabs"],
  );
  for (const c of CONNECTIONS) {
    assert.ok(c.what.length > 20 && c.cael.length > 40, c.id);
    assert.match(c.keyUrl, /^https:\/\//);
  }
  assert.equal(connectionById("maton")?.title, "Your apps (Maton)");
  assert.equal(connectionById("nope"), null);
});

test("a saved key is never echoed: the card only says one is set", () => {
  assert.equal(keyStatus(true), "A key is saved.");
  assert.equal(keyStatus(false), "No key yet.");
  assert.equal(keyStatus(null), "Checking…");
  const line = pastedLine(FAKE) ?? "";
  assert.ok(!line.includes(FAKE.slice(-4)) && !line.includes(FAKE.slice(0, 6)));
  assert.equal(pastedLine("   "), null);
});

test("errors never carry the key, nor anything key-shaped", () => {
  assert.ok(!scrub(`bad key ${FAKE}`, FAKE).includes(FAKE));
  assert.ok(!scrub(`Authorization: Bearer ${FAKE}`).includes(FAKE));
  assert.ok(!scrub("nvapi-AAAAAAAAAAAAAAAAAAAAAAAAAAAA").includes("AAAAAAAAAAAA"));
  const said = plainError(400, `model not found near ${FAKE}`, FAKE);
  assert.ok(!said.includes(FAKE) && said.startsWith("It didn't work"));
});

test("the test button: hidden until a key is saved, busy while testing, ✓ working or a plain error", () => {
  assert.equal(canTest(false, { kind: "idle" }), false);
  assert.equal(canTest(null, { kind: "idle" }), false);
  assert.equal(canTest(true, { kind: "idle" }), true);
  assert.equal(canTest(true, { kind: "testing" }), false);
  assert.equal(testLine({ kind: "idle" }), null);
  assert.equal(testLine({ kind: "testing" }), "Testing…");
  assert.equal(testLine({ kind: "ok" }), "✓ working");
  assert.equal(testLine({ kind: "error", message: "nope" }), "nope");
  assert.match(plainError(401, ""), /turned down/);
  assert.match(plainError(402, ""), /out of credit/);
  assert.match(plainError(429, ""), /busy/);
  assert.match(plainError(503, ""), /Their side/);
  assert.match(plainError(null, ""), /internet/);
  assert.equal(statusOf(new Error("API 401: unauthorized")), 401);
  assert.equal(statusOf(new Error("socket hang up")), null);
});

test("a paste is one long word", () => {
  assert.equal(pasteOk(FAKE), true);
  assert.equal(pasteOk(`Bearer ${FAKE}`), true);
  assert.equal(pasteOk("short"), false);
  assert.equal(pasteOk("two words here ok"), false);
});

test("a provider's refusal inside the Runtime's 4xx reads as the key turned down", () => {
  assert.match(plainError(400, "configured provider profile `openai.default` catalog failed: 401 Unauthorized"), /turned down/);
  assert.match(plainError(422, "insufficient credits"), /out of credit/);
});

test("removing the brain key: back to a local brain, only the key's own path", () => {
  const refs = providerRefs([
    "providers.models.openrouter.default.api_key",
    "providers.models.openrouter.default.model",
    "providers.models.llamacpp.local.model",
    "providers.models.custom.caelza_free.uri",
  ]);
  assert.deepEqual(refs, ["openrouter.default", "llamacpp.local", "custom.caelza_free"]);
  assert.equal(localRef(refs), "llamacpp.local");
  assert.equal(localRef(["openai.default"]), null);
  assert.equal(isKeyRef("openrouter.default", "custom.caelza_free"), true);
  assert.equal(isKeyRef("llamacpp.local", "custom.caelza_free"), false);
  assert.equal(isKeyRef("custom.caelza_free", "custom.caelza_free"), false);
  assert.equal(keyPath("openrouter.default"), "providers.models.openrouter.default.api_key");
  assert.throws(() => keyPath("a.b.c"));
});

test("Maton off keeps the agent's other bundles; Maton works when its tools are there", () => {
  assert.deepEqual(matonRemoveOps("main", ["maton", "homeassistant"]), [
    { op: "add", path: "/agents/main/mcp_bundles", value: ["homeassistant"] },
    { op: "remove", path: "/mcp_bundles/maton" },
  ]);
  assert.equal(matonTools(["maton__gmail_send", "shell", "maton__calendar_list"]), 2);
  assert.equal(matonTools(["shell"]), 0);
});
test("saved keys: every key brain with a key in the store, whichever brain the agent is on", () => {
  const entries = [
    { path: "providers.models.anthropic.default.api_key", populated: true },
    { path: "providers.models.anthropic.default.model", populated: false },
    { path: "providers.models.openai.default.api_key", populated: false },
    { path: "providers.models.custom.caelza_free.uri", populated: false },
    { path: "providers.models.llamacpp.local.model", populated: false },
    { path: "providers.models.openrouter.default.api_key", populated: true },
  ];
  assert.deepEqual(savedKeyRefs(entries, "custom.caelza_free"), ["anthropic.default", "openrouter.default"]);
  assert.deepEqual(savedKeyRefs([], "custom.caelza_free"), []);
});

test("the brain card's Test and Remove act on the chosen company's saved key", () => {
  const saved = ["anthropic.default", "openrouter.default"];
  // On Caelza Free, Anthropic chosen: its key, still saved.
  assert.equal(keyRefFor("anthropic", saved, "custom.caelza_free"), "anthropic.default");
  assert.equal(keyRefFor("openai", saved, "anthropic.default"), null);
  assert.equal(keyRefFor("anthropic", ["anthropic.default", "anthropic.work"], "anthropic.work"), "anthropic.work");
  assert.equal(keyRefFor(null, saved, "openrouter.default"), "openrouter.default");
  assert.equal(keyRefFor("", saved, "custom.caelza_free"), "anthropic.default");
});

test("an agent's own copy of a brain is not another saved key, nor a local brain to go back to", () => {
  const entries = [
    { path: "providers.models.anthropic.default.api_key", populated: true },
    { path: "providers.models.anthropic.default__cael.api_key", populated: true },
    { path: "providers.models.custom.caelza_plus__main.api_key", populated: true },
  ];
  assert.deepEqual(savedKeyRefs(entries, "custom.caelza_free"), ["anthropic.default"]);
  assert.equal(localRef(["llamacpp.local__helper", "llamacpp.local"]), "llamacpp.local");
  assert.equal(localRef(["llamacpp.local__helper"]), null);
  assert.ok(isCopyRef("anthropic.default__cael"));
  assert.ok(!isCopyRef("anthropic.default"));
  assert.ok(!isKeyRef("custom.caelza_plus__main", "custom.caelza_free"));
  assert.ok(!isKeyRef("custom.caelza_free__main", "custom.caelza_free"));
});
