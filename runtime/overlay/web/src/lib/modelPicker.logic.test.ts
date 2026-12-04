import { test } from "node:test";
import assert from "node:assert/strict";

import { brainOps } from "./brain.logic.ts";
import { labelLine, labelsFor, modelIds, modelName, modelStaged, pickerOptions, sourceFor } from "./modelPicker.logic.ts";

test("labels: on this phone, free, fast, smart", () => {
  assert.deepEqual(labelsFor("Qwen_Qwen3-1.7B-Q4_0.gguf", "local", true), ["on this phone"]);
  assert.deepEqual(labelsFor("deepseek-r1:1.5b", "local", false), ["on this computer"]);
  assert.deepEqual(labelsFor("meta-llama/llama-3.3-70b-instruct:free", "free", false), ["free", "smart"]);
  assert.deepEqual(labelsFor("gpt-4o-mini", "key", false), ["fast"]);
  assert.deepEqual(labelsFor("claude-opus-4", "key", false), ["smart"]);
  assert.deepEqual(labelsFor("gemini-2.5-flash", "key", false), ["fast"]);
  assert.equal(labelLine(["smart", "free"]), "free · smart");
});

test("the list: each once, the current one first even when unlisted, then by name", () => {
  const opts = pickerOptions(["b-model", "a-model", "b-model", " "], "key", false, "z-current");
  assert.deepEqual(
    opts.map((o) => o.id),
    ["z-current", "a-model", "b-model"],
  );
  assert.equal(modelName("Qwen_Qwen3-1.7B-Q4_0.gguf"), "Qwen3 1.7B");
  assert.equal(modelName("meta-llama/llama-3.3-70b-instruct:free"), "llama 3.3 70b instruct");
  assert.equal(modelName("auto"), "Best free model right now");
});

test("a model change writes onto the agent that is there, with no key in the write", () => {
  const staged = modelStaged("openrouter.default", "openai/gpt-4o-mini");
  assert.deepEqual(staged, { provider_type: "openrouter", alias: "default", model: "openai/gpt-4o-mini", fields: {} });
  const ops = brainOps("main", staged);
  assert.deepEqual(ops, [
    { op: "replace", path: "providers.models.openrouter.default.model", value: "openai/gpt-4o-mini" },
    { op: "replace", path: "agents.main.model_provider", value: "openrouter.default" },
  ]);
  assert.ok(!ops.some((o) => o.path.endsWith("api_key")));
  assert.throws(() => modelStaged("nodot", "m"));
  assert.throws(() => modelStaged("a.b", " "));
});

test("where the list comes from", () => {
  assert.equal(sourceFor("llamacpp.local", "custom.caelza_free"), "local");
  assert.equal(sourceFor("ollama.default", "custom.caelza_free"), "local");
  assert.equal(sourceFor("custom.caelza_free", "custom.caelza_free"), "free");
  assert.equal(sourceFor("anthropic.default", "custom.caelza_free"), "key");
  assert.equal(sourceFor("", "custom.caelza_free"), null);
  assert.deepEqual(modelIds({ data: [{ id: "a" }, { id: "b" }, {}] }), ["a", "b"]);
  assert.deepEqual(modelIds(["x", "y"]), ["x", "y"]);
  assert.deepEqual(modelIds({ models: [{ name: "q:1b" }] }), ["q:1b"]);
  assert.deepEqual(modelIds(null), []);
});
