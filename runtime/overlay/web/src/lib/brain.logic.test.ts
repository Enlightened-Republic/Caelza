import assert from "node:assert/strict";
import test from "node:test";

import {
  PHONE_KEY_PROFILE,
  PHONE_LOCAL_PROFILE,
  brainCardAction,
  brainDoor,
  brainOps,
  brainTook,
  profileOps,
  providerRef,
  type StagedBrain,
} from "./brain.logic.ts";

// A stand-in, not a key: nothing here looks like one.
const STAGED: StagedBrain = {
  provider_type: "anthropic",
  alias: "default",
  model: " claude-sonnet-5-5 ",
  fields: { api_key: " test-placeholder-value ", base_url: "", zeta: "z" },
};

test("the key door writes onto the agent that is there, never a second agent", () => {
  const ops = brainOps("main", STAGED);
  assert.deepEqual(ops, [
    { op: "replace", path: "providers.models.anthropic.default.model", value: "claude-sonnet-5-5" },
    { op: "replace", path: "providers.models.anthropic.default.api_key", value: "test-placeholder-value" },
    { op: "replace", path: "providers.models.anthropic.default.zeta", value: "z" },
    { op: "replace", path: "agents.main.model_provider", value: "anthropic.default" },
  ]);
  // The agent is pointed at the provider last, and nothing names another agent.
  assert.equal(ops[ops.length - 1]!.path, "agents.main.model_provider");
  assert.ok(ops.every((o) => !o.path.startsWith("agents.") || o.path.startsWith("agents.main.")));
});

test("the same keys the phone app's Bring your own key writes (FirstRun.keyConfig)", () => {
  const paths = brainOps("main", STAGED).map((o) => o.path);
  for (const p of [
    "providers.models.anthropic.default.api_key",
    "providers.models.anthropic.default.model",
    "agents.main.model_provider",
  ]) {
    assert.ok(paths.includes(p), p);
  }
});

test("names that are not plain words are refused, not written somewhere else", () => {
  assert.throws(() => brainOps("main.x", STAGED));
  assert.throws(() => brainOps("main", { ...STAGED, alias: "a.b" }));
  assert.throws(() => brainOps("main", { ...STAGED, provider_type: "" }));
  assert.throws(() => brainOps("main", { ...STAGED, model: "  " }));
  assert.throws(() => brainOps("main", { ...STAGED, fields: { "x.y": "1" } }));
});

test("saved means the agent reads back the provider it was given", () => {
  assert.equal(providerRef(STAGED), "anthropic.default");
  assert.ok(brainTook("anthropic.default", STAGED));
  assert.ok(!brainTook("llamacpp.local", STAGED));
  assert.ok(!brainTook(null, STAGED));
});

test("a phone agent on the short local profiles moves to the full ones with a key", () => {
  const have = { risk: [PHONE_LOCAL_PROFILE, PHONE_KEY_PROFILE], runtime: [PHONE_LOCAL_PROFILE, PHONE_KEY_PROFILE] };
  assert.deepEqual(profileOps("main", "key", { risk: PHONE_LOCAL_PROFILE, runtime: PHONE_LOCAL_PROFILE }, have), [
    { op: "replace", path: "agents.main.risk_profile", value: PHONE_KEY_PROFILE },
    { op: "replace", path: "agents.main.runtime_profile", value: PHONE_KEY_PROFILE },
  ]);
  // A computer's profiles, or no full profile to move to: left alone.
  assert.deepEqual(profileOps("main", "key", { risk: "default", runtime: "default" }, have), []);
  assert.deepEqual(profileOps("main", "key", { risk: PHONE_LOCAL_PROFILE, runtime: null }, { risk: [], runtime: [] }), []);
  assert.deepEqual(profileOps("main", "local", { risk: PHONE_LOCAL_PROFILE, runtime: PHONE_LOCAL_PROFILE }, have), []);
});

test("/setup?brain= picks the door", () => {
  assert.equal(brainDoor("key"), "key");
  assert.equal(brainDoor("LOCAL"), "local");
  assert.equal(brainDoor("plus"), null);
  assert.equal(brainDoor(null), null);
});

test("every brain card does something, except the one that is not offered yet", () => {
  // The phone app: its own Set up with Cael at that door.
  assert.deepEqual(brainCardAction("key", false, true), { kind: "shell", door: "key" });
  assert.deepEqual(brainCardAction("local", false, true), { kind: "shell", door: "local" });
  // A computer, a phone's browser, or an older app: the web setup at that door.
  assert.deepEqual(brainCardAction("key", false, false), { kind: "web", to: "/setup?brain=key" });
  assert.deepEqual(brainCardAction("local", false, false), { kind: "web", to: "/setup?brain=local" });
  // "Soon": nothing.
  assert.deepEqual(brainCardAction("plus", true, true), { kind: "none" });
  // Caelza Plus: its card in Connections, on the phone app too.
  assert.deepEqual(brainCardAction("plus", false, false), { kind: "web", to: "/connections#plus" });
  assert.deepEqual(brainCardAction("plus", false, true), { kind: "web", to: "/connections#plus" });
});
