import assert from "node:assert/strict";
import test from "node:test";
import { BRAIN_PILLS, PACKS, checkoutBody, pillForModel, relayCheckoutUrl } from "./brainScreen.logic.ts";

test("three standalone packs, no subscription wall", () => {
  assert.deepEqual(
    PACKS.map((p) => p.price),
    ["$5", "$10", "$20"],
  );
  for (const p of PACKS) assert.equal(p.line, "No subscription needed");
});

test("the 3-pill picker maps onto the paid models", () => {
  assert.deepEqual(
    BRAIN_PILLS.map((p) => p.id),
    ["everyday", "balanced", "flagship"],
  );
  assert.equal(pillForModel("deepseek/deepseek-v4.1-flash"), "everyday");
  assert.equal(pillForModel("openai/gpt-6-luna"), "balanced");
  assert.equal(pillForModel("x-ai/grok-4.7"), "flagship");
  assert.equal(pillForModel("auto"), "everyday");
});

test("checkout can buy a pack with no key", () => {
  assert.deepEqual(checkoutBody("pack_small"), { kind: "pack_small" });
  assert.deepEqual(checkoutBody("plus", "cz_abc", "a@b.c"), { kind: "plus", key: "cz_abc", email: "a@b.c" });
  assert.equal(relayCheckoutUrl("https://relay.example/v1/"), "https://relay.example/v1/stripe/checkout");
});
