import { test } from "node:test";
import assert from "node:assert/strict";

import {
  FREE,
  PLUS,
  SUBSCRIPTION,
  brainLabel,
  brainOf,
  chainLine,
  chainOps,
  cleanChain,
  localBrain,
  move,
  neverSwitches,
  pruneOps,
  recommend,
  sameChain,
  usableBrains,
} from "./backupBrains.logic.ts";

const PHONE = { keys: ["anthropic.default"], free: true, local: "llamacpp.local" };

test("a key's recommended backups: other keys, then Caelza Free, then the local model last", () => {
  const r = recommend("anthropic.default", { ...PHONE, keys: ["anthropic.default", "openai.default"] });
  assert.deepEqual(r.chain, ["openai.default", FREE, "llamacpp.local"]);
  assert.ok(r.advice[0]!.includes("big jobs"));
  assert.ok(r.advice.some((a) => a.includes("everyday chat")));
  assert.ok(r.advice.some((a) => a.includes("last resort")));
});

test("without Caelza Free on, the advice says how to get it and the list skips it", () => {
  const r = recommend("anthropic.default", { ...PHONE, free: false });
  assert.deepEqual(r.chain, ["llamacpp.local"]);
  assert.ok(r.advice.some((a) => a.includes("Turn on Caelza Free")));
});

test("on Caelza Free, a paid key is never added quietly", () => {
  const r = recommend(FREE, PHONE);
  assert.deepEqual(r.chain, ["llamacpp.local"]);
  assert.ok(r.advice.some((a) => a.includes("nothing is spent without you")));
});

test("on the local model, Caelza Free backs it up when it's on; a hub says hub", () => {
  assert.deepEqual(recommend("llamacpp.local", PHONE).chain, [FREE]);
  assert.deepEqual(recommend("llamacpp.local", { ...PHONE, free: false }).chain, []);
  const hub = recommend("anthropic.default", { keys: ["anthropic.default"], free: false, local: "ollama.local" });
  assert.ok(hub.advice.some((a) => a.includes("your hub")));
});

test("no brain yet: nothing to recommend", () => {
  assert.deepEqual(recommend(null, PHONE).chain, []);
});

test("the subscription slot is empty today and slots in after the keys when it exists", () => {
  assert.equal(SUBSCRIPTION, null);
  const sub = { ref: "custom.caelza_credits", label: "Caelza credits" };
  const r = recommend("anthropic.default", { ...PHONE, subscription: sub });
  assert.deepEqual(r.chain, ["custom.caelza_credits", FREE, "llamacpp.local"]);
  assert.ok(r.advice.some((a) => a.includes("Caelza credits")));
  assert.equal(brainLabel(sub.ref, undefined, sub), "Caelza credits");
});

test("plain names", () => {
  assert.equal(brainLabel("anthropic.default"), "Your Anthropic key");
  assert.equal(brainLabel(FREE), "Caelza Free");
  assert.equal(brainLabel("llamacpp.local"), "The model on this phone");
  assert.equal(brainLabel("ollama.local"), "The model on your hub");
  assert.equal(brainLabel("fireworks.default"), "Your Fireworks key");
  assert.equal(brainLabel("openai.default", (k) => (k === "openai" ? "OpenAI (GPT)" : undefined)), "Your OpenAI (GPT) key");
  assert.equal(chainLine("anthropic.default", [FREE, "llamacpp.local"]), "Your Anthropic key → Caelza Free → The model on this phone");
});

test("the local model is the agent's, never Cael's guide alias", () => {
  assert.equal(localBrain(["llamacpp.guide", "llamacpp.local"]), "llamacpp.local");
  assert.equal(localBrain(["llamacpp.guide"]), null);
  assert.equal(localBrain(["anthropic.default"]), null);
});

test("only brains that can answer go in a list, once, and never the brain itself", () => {
  const usable = usableBrains("anthropic.default", PHONE);
  assert.deepEqual(usable, [FREE, "llamacpp.local"]);
  assert.deepEqual(cleanChain("anthropic.default", ["llamacpp.local", "anthropic.default", "gone.key", "llamacpp.local", FREE], usable), [
    "llamacpp.local",
    FREE,
  ]);
});

test("reordering", () => {
  assert.deepEqual(move(["a.b", "c.d", "e.f"], 2, -1), ["a.b", "e.f", "c.d"]);
  assert.deepEqual(move(["a.b", "c.d"], 0, -1), ["a.b", "c.d"]);
  assert.ok(sameChain(["a.b"], ["a.b"]));
  assert.ok(!sameChain(["a.b"], ["a.b", "c.d"]));
});

test("the writes: set, clear, and nothing when there's nothing to clear", () => {
  assert.deepEqual(chainOps("anthropic.default", [FREE, "llamacpp.local"], false), [
    { op: "add", path: "/providers/models/anthropic/default/fallback", value: [FREE, "llamacpp.local"] },
  ]);
  assert.deepEqual(chainOps("anthropic.default", [], true), [{ op: "remove", path: "/providers/models/anthropic/default/fallback" }]);
  assert.deepEqual(chainOps("anthropic.default", [], false), []);
  assert.throws(() => chainOps("bad ref", [], true));
});

test("removing a key takes it out of every list (a listed key without its key would stop the agent starting)", () => {
  const ops = pruneOps("openai.default", {
    "anthropic.default": ["openai.default", FREE],
    [FREE]: ["openai.default"],
    "llamacpp.local": [FREE],
  });
  assert.deepEqual(ops, [
    { op: "add", path: "/providers/models/anthropic/default/fallback", value: [FREE] },
    { op: "remove", path: "/providers/models/custom/caelza_free/fallback" },
  ]);
});

test("Caelza Plus never switches by itself: no backups for it, and it is never a backup", () => {
  assert.equal(PLUS, "custom.caelza_plus");
  assert.ok(neverSwitches(PLUS));
  assert.ok(!neverSwitches("anthropic.default"));
  const rec = recommend(PLUS, PHONE);
  assert.deepEqual(rec.chain, []);
  assert.match(rec.advice.join(" "), /never switches by itself.*pick another model/);
  assert.deepEqual(usableBrains(PLUS, PHONE), []);
  // Even if a listing named it as a key, it isn't offered behind another brain.
  assert.ok(!usableBrains("anthropic.default", { ...PHONE, keys: ["anthropic.default", PLUS] }).includes(PLUS));
  assert.ok(!recommend("anthropic.default", { ...PHONE, keys: ["anthropic.default", PLUS] }).chain.includes(PLUS));
  assert.deepEqual(cleanChain(PLUS, [FREE, "llamacpp.local"], usableBrains(PLUS, PHONE)), []);
  assert.equal(brainLabel(PLUS), "Caelza Plus");
  assert.equal(SUBSCRIPTION, null);
});

test("an agent's own copy of a brain is that brain: Plus copies never switch, labels and lists follow the brain", () => {
  assert.equal(brainOf("custom.caelza_plus__cael"), PLUS);
  assert.equal(brainOf("anthropic.default"), "anthropic.default");
  assert.ok(neverSwitches("custom.caelza_plus__cael"));
  assert.equal(brainLabel("custom.caelza_free__main"), "Caelza Free");
  assert.equal(brainLabel("anthropic.default__cael"), "Your Anthropic key");
  assert.equal(localBrain(["llamacpp.phone__x", "llamacpp.phone"]), "llamacpp.phone");
  // On its own copy of a key, the key itself is no backup (it's the same key).
  assert.deepEqual(usableBrains("anthropic.default__cael", { keys: ["anthropic.default", "openai.default"], free: true, local: null }), ["openai.default", FREE]);
  assert.deepEqual(recommend("custom.caelza_free__cael", { keys: [], free: true, local: "llamacpp.local" }).chain, ["llamacpp.local"]);
});
