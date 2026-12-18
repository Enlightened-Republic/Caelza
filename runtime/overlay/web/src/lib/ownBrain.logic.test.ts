import { test } from "node:test";
import assert from "node:assert/strict";

import { COPY_SEP, agentsOn, baseOf, baseRefs, copiesOf, copyAgent, copyRef, isCopy, modelOf, targetFor } from "./ownBrain.logic.ts";
import { brainOps } from "./brain.logic.ts";
import { modelStaged } from "./modelPicker.logic.ts";

const PLUS = "custom.caelza_plus";
const FREE = "custom.caelza_free";

test("a copy is named after its brain and its agent, and reads back as both", () => {
  assert.equal(COPY_SEP, "__");
  assert.equal(copyRef(PLUS, "cael"), "custom.caelza_plus__cael");
  assert.equal(copyRef("anthropic.default", "helper-2"), "anthropic.default__helper-2");
  // A copy of a copy is a copy of the brain.
  assert.equal(copyRef("anthropic.default__main", "cael"), "anthropic.default__cael");
  assert.equal(baseOf("custom.caelza_plus__cael"), PLUS);
  assert.equal(baseOf(PLUS), PLUS);
  assert.equal(baseOf(" anthropic.default__main "), "anthropic.default");
  assert.equal(baseOf(null), "");
  assert.equal(baseOf("anthropic.default__"), "anthropic.default__");
  assert.ok(isCopy("llamacpp.local__helper"));
  assert.ok(!isCopy("llamacpp.local"));
  assert.ok(!isCopy("custom.caelza_free"));
  assert.equal(copyAgent("custom.caelza_free__main"), "main");
  assert.equal(copyAgent(FREE), null);
  assert.throws(() => copyRef(PLUS, "two words"));
  assert.throws(() => copyRef("nobrain", "main"));
});

test("copies of a brain are found among the refs; the brains themselves are kept apart", () => {
  const refs = [PLUS, `${PLUS}__cael`, `${PLUS}__main`, FREE, `${FREE}__cael`, "anthropic.default"];
  assert.deepEqual(copiesOf(PLUS, refs), [`${PLUS}__cael`, `${PLUS}__main`]);
  assert.deepEqual(copiesOf(`${PLUS}__cael`, refs), [`${PLUS}__cael`, `${PLUS}__main`]);
  assert.deepEqual(copiesOf("anthropic.default", refs), []);
  assert.deepEqual(baseRefs(refs), [PLUS, FREE, "anthropic.default"]);
});

test("an agent alone on a brain changes the brain's model; it never needs a copy", () => {
  const agents = [
    { name: "main", provider: PLUS },
    { name: "cael", provider: "llamacpp.guide" },
  ];
  assert.equal(targetFor("main", PLUS, "deepseek/v4", agents, { [PLUS]: "auto" }), PLUS);
  assert.equal(targetFor("cael", "anthropic.default", "claude-haiku", agents, { "anthropic.default": "claude-opus" }), "anthropic.default");
});

test("on a brain another agent is on, a different model means its own copy; the same model shares", () => {
  const agents = [
    { name: "main", provider: PLUS },
    { name: "cael", provider: "llamacpp.guide" },
    { name: "helper", provider: `${PLUS}__helper` },
  ];
  const models = { [PLUS]: "auto", [`${PLUS}__helper`]: "x/pro" };
  assert.equal(targetFor("cael", PLUS, "anthropic/claude-sonnet-5.5", agents, models), `${PLUS}__cael`);
  assert.equal(targetFor("cael", PLUS, "auto", agents, models), PLUS);
  // The agent on the brain itself picking a new model while another agent is on it too: its own copy.
  const both = [
    { name: "main", provider: PLUS },
    { name: "cael", provider: PLUS },
  ];
  assert.equal(targetFor("main", PLUS, "x/one", both, models), `${PLUS}__main`);
  // An agent on its own copy going back to what the brain has: the brain again (the copy is tidied).
  assert.equal(targetFor("helper", PLUS, "auto", agents, models), PLUS);
  // Only agents on the brain itself count; copies already have their own model.
  assert.equal(targetFor("main", PLUS, "x/two", agents, models), PLUS);
});

test("the agents on a brain, on the brain or their own copy; the model each has", () => {
  const agents = [
    { name: "main", provider: PLUS },
    { name: "cael", provider: `${PLUS}__cael` },
    { name: "helper", provider: "anthropic.default" },
    { name: "new", provider: null },
  ];
  assert.deepEqual(agentsOn(PLUS, agents), ["main", "cael"]);
  assert.deepEqual(agentsOn("anthropic.default", agents), ["helper"]);
  const models = { [PLUS]: "auto", [`${PLUS}__cael`]: "x/pro", "anthropic.default": null };
  assert.equal(modelOf(`${PLUS}__cael`, models), "x/pro");
  assert.equal(modelOf(PLUS, models), "auto");
  assert.equal(modelOf("anthropic.default", models), null);
  assert.equal(modelOf(null, models), null);
});

test("pointing an agent at its copy is Set up's own write on the copy, with no key in it", () => {
  const ops = brainOps("cael", modelStaged(copyRef(PLUS, "cael"), "x/pro"));
  assert.deepEqual(ops, [
    { op: "replace", path: "providers.models.custom.caelza_plus__cael.model", value: "x/pro" },
    { op: "replace", path: "agents.cael.model_provider", value: "custom.caelza_plus__cael" },
  ]);
  assert.ok(!ops.some((o) => o.path.endsWith(".api_key")));
});
