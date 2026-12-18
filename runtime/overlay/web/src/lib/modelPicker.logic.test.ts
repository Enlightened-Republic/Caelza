import { test } from "node:test";
import assert from "node:assert/strict";

import { brainOps } from "./brain.logic.ts";
import { freeStaged, FREE_REF } from "./freeTier.logic.ts";
import {
  choiceValue,
  freeVia,
  keyGroupTitle,
  labelLine,
  labelsFor,
  modelGroups,
  modelIds,
  modelName,
  modelStaged,
  parseChoice,
  pickerOptions,
  pickPlan,
  sourceFor,
  PLUS,
  doorFor,
  groupsWithNow,
} from "./modelPicker.logic.ts";
import { PLUS_REF } from "./plus.logic.ts";
import { PLUS_PROVIDER, isKeyRef, savedKeyRefs } from "./connections.logic.ts";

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
  assert.equal(modelName("auto"), "Auto: best free model right now");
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

// The relay's own /models answer (caelza-free-relay, 2026-12-05): "auto", OpenRouter's free ones, NVIDIA NIM.
const RELAY = [
  "auto",
  "nvidia/nemotron-3.5-super-vl:free",
  "nim/nvidia/nemotron-3.5-super-vl-120b-a12b",
  "nvidia/nemotron-3-ultra-550b-a55b:free",
  "nim/nvidia/nemotron-3-ultra-550b-a55b",
  "baidu/ernie-5.5-flash-preview:free",
  "nim/stepfun-ai/step-5-preview",
  "google/gemma-4-31b-it:free",
];

test("one picker: every saved brain grouped, keys first, then Caelza Free (auto first, NIM included), then this device", () => {
  const groups = modelGroups(
    [
      { provider: "llamacpp.local", source: "local", title: "On this phone", ids: ["Qwen_Qwen3-1.7B-Q4_0.gguf"], saved: "Qwen_Qwen3-1.7B-Q4_0.gguf" },
      { provider: FREE_REF, source: "free", title: "Caelza Free", ids: RELAY, saved: null },
      { provider: "openai.default", source: "key", title: "OpenAI (your key)", ids: ["gpt-4o-mini"], saved: null },
      { provider: "anthropic.default", source: "key", title: "Anthropic (your key)", ids: ["claude-sonnet-4-5", "claude-haiku-4-5"], saved: "claude-sonnet-4-5" },
    ],
    true,
  );
  assert.deepEqual(groups.map((g) => g.provider), ["anthropic.default", "openai.default", FREE_REF, "llamacpp.local"]);
  const free = groups[2]!;
  assert.equal(free.options[0]!.id, "auto");
  assert.equal(free.options[0]!.name, "Auto: best free model right now");
  assert.equal(free.options.length, RELAY.length);
  assert.ok(free.options.some((o) => o.id.startsWith("nim/") && o.via === "NVIDIA NIM"));
  assert.ok(free.options.some((o) => o.id.endsWith(":free") && o.via === "OpenRouter"));
  // The saved model on a key brain comes first in its group.
  assert.equal(groups[0]!.options[0]!.id, "claude-sonnet-4-5");
});

test("a brain whose list can't be read still shows with the model saved on it; an empty one is dropped", () => {
  const groups = modelGroups(
    [
      { provider: "anthropic.default", source: "key", title: "Anthropic (your key)", ids: [], saved: "claude-opus-4-1" },
      { provider: "openai.default", source: "key", title: "OpenAI (your key)", ids: [], saved: null },
    ],
    false,
  );
  assert.equal(groups.length, 1);
  assert.equal(groups[0]!.options[0]!.id, "claude-opus-4-1");
});

test("freeVia names who serves a Caelza Free model", () => {
  assert.equal(freeVia("auto"), undefined);
  assert.equal(freeVia("nim/stepfun-ai/step-5-preview"), "NVIDIA NIM");
  assert.equal(freeVia("google/gemma-4-31b-it:free"), "OpenRouter");
});

test("a choice carries the provider and a model id with slashes and colons intact", () => {
  const v = choiceValue(FREE_REF, "nvidia/nemotron-3.5-super-vl:free");
  assert.deepEqual(parseChoice(v), { provider: FREE_REF, model: "nvidia/nemotron-3.5-super-vl:free" });
  assert.equal(parseChoice("no-newline"), null);
  assert.equal(parseChoice(""), null);
});

test("a pick: Caelza Free, a saved key, the local model, or nothing to do", () => {
  const onFree = { provider: FREE_REF, model: "auto" };
  assert.deepEqual(pickPlan({ provider: FREE_REF, model: "auto" }, onFree, FREE_REF), { kind: "same" });
  assert.deepEqual(pickPlan({ provider: FREE_REF, model: "nim/stepfun-ai/step-5-preview" }, onFree, FREE_REF), { kind: "free", model: "nim/stepfun-ai/step-5-preview" });
  assert.deepEqual(pickPlan({ provider: "anthropic.default", model: "claude-sonnet-4-5" }, onFree, FREE_REF), {
    kind: "provider",
    provider: "anthropic.default",
    model: "claude-sonnet-4-5",
    door: "key",
  });
  assert.equal((pickPlan({ provider: "llamacpp.local", model: "q.gguf" }, onFree, FREE_REF) as { door: string }).door, "local");
});

test("switching between brains only points the agent: no key written, nothing removed", () => {
  // Back to the saved Anthropic key from Caelza Free: the model and the agent, nothing else.
  const back = brainOps("main", modelStaged("anthropic.default", "claude-sonnet-4-5"));
  assert.deepEqual(back, [
    { op: "replace", path: "providers.models.anthropic.default.model", value: "claude-sonnet-4-5" },
    { op: "replace", path: "agents.main.model_provider", value: "anthropic.default" },
  ]);
  // Onto Caelza Free with a picked model: only Caelza Free's own entry and the agent; the Anthropic entry is untouched.
  const on = brainOps("main", freeStaged("https://caelza-free-relay.vercel.app/v1", "nim/stepfun-ai/step-5-preview"));
  assert.ok(on.every((o) => o.op === "replace"));
  assert.ok(on.every((o) => !o.path.startsWith("providers.models.anthropic")));
  assert.ok(on.some((o) => o.path === "providers.models.custom.caelza_free.model" && o.value === "nim/stepfun-ai/step-5-preview"));
});

test("a key group's heading", () => {
  assert.equal(keyGroupTitle("anthropic.default", "Anthropic"), "Anthropic (your key)");
  assert.equal(keyGroupTitle("anthropic.work", "Anthropic"), "Anthropic (your key, work)");
  assert.equal(keyGroupTitle("mystery.default", null), "mystery (your key)");
});

test("Caelza Plus is one ref everywhere, and it is never counted as one of your own keys", () => {
  assert.equal(PLUS, PLUS_REF);
  assert.equal(PLUS_PROVIDER, PLUS_REF);
  assert.equal(sourceFor(PLUS_REF, FREE_REF), "plus");
  assert.equal(isKeyRef(PLUS_REF, FREE_REF), false);
  const saved = savedKeyRefs(
    [
      { path: "providers.models.anthropic.default.api_key", populated: true },
      { path: "providers.models.custom.caelza_plus.api_key", populated: true },
    ],
    FREE_REF,
  );
  assert.deepEqual(saved, ["anthropic.default"]);
});

test("the groups: your keys, then Caelza Plus (auto first), then Caelza Free, then this device", () => {
  const groups = modelGroups(
    [
      { provider: "llamacpp.local", source: "local", title: "On this phone", ids: ["Qwen_Qwen3-1.7B-Q4_0.gguf"] },
      { provider: FREE_REF, source: "free", title: "Caelza Free", ids: ["auto"] },
      { provider: PLUS_REF, source: "plus", title: "Caelza Pro", ids: ["anthropic/claude-sonnet-5.5", "auto", "deepseek/deepseek-v4.1-flash"] },
      { provider: "anthropic.default", source: "key", title: "Anthropic (your key)", ids: ["claude-haiku-5-5"] },
    ],
    true,
  );
  assert.deepEqual(groups.map((g) => g.source), ["key", "plus", "free", "local"]);
  const plus = groups[1]!;
  assert.equal(plus.title, "Caelza Pro");
  assert.equal(plus.options[0]!.id, "auto");
  assert.equal(plus.options[0]!.name, "Auto: best Pro model right now");
  assert.ok(!plus.options.some((o) => o.labels.includes("free")));
});

test("a Plus pick points the agent at the plan, with no key in the write", () => {
  const plan = pickPlan({ provider: PLUS_REF, model: "auto" }, { provider: "anthropic.default", model: "claude-haiku-5-5" }, FREE_REF);
  assert.deepEqual(plan, { kind: "plus", model: "auto" });
  const ops = brainOps("main", modelStaged(PLUS_REF, "anthropic/claude-haiku-5.5"));
  assert.deepEqual(ops, [
    { op: "replace", path: "providers.models.custom.caelza_plus.model", value: "anthropic/claude-haiku-5.5" },
    { op: "replace", path: "agents.main.model_provider", value: PLUS_REF },
  ]);
  assert.deepEqual(pickPlan({ provider: PLUS_REF, model: "auto" }, { provider: PLUS_REF, model: "auto" }, FREE_REF), { kind: "same" });
});

test("every agent's list is every model there is, Cael's too; Cael still only explains (short profiles)", () => {
  const all = modelGroups(
    [
      { provider: "anthropic.default", source: "key", title: "Anthropic (your key)", ids: ["claude-haiku-5-5"] },
      { provider: PLUS_REF, source: "plus", title: "Caelza Plus", ids: ["auto"] },
      { provider: "llamacpp.local", source: "local", title: "On this phone", ids: ["q.gguf"] },
    ],
    true,
  );
  // The same groups for anyone: the list doesn't depend on who picks.
  assert.deepEqual(groupsWithNow(all, null, null, true).map((g) => g.source), ["key", "plus", "local"]);
  // Cael stays on his short profiles whatever he thinks with; other agents on a cloud brain get the full ones.
  assert.equal(doorFor("cael", "plus"), "local");
  assert.equal(doorFor("main", "plus"), "key");
  assert.equal(doorFor("main", "local"), "local");
});

test("an agent on its own copy of a brain is listed under that brain, with its own model always there", () => {
  // A copy comes from its brain.
  assert.equal(sourceFor("custom.caelza_plus__cael", FREE_REF), "plus");
  assert.equal(sourceFor("custom.caelza_free__main", FREE_REF), "free");
  assert.equal(sourceFor("anthropic.default__cael", FREE_REF), "key");
  assert.equal(sourceFor("llamacpp.local__helper", FREE_REF), "local");
  const all = modelGroups(
    [
      { provider: "anthropic.default", source: "key", title: "Anthropic (your key)", ids: ["claude-haiku-5-5"] },
      { provider: FREE_REF, source: "free", title: "Caelza Free", ids: ["auto"] },
    ],
    false,
  );
  // The copy's model isn't in the brain's list: it is added, so the row never claims a model it hasn't.
  const seen = groupsWithNow(all, "anthropic.default", "claude-opus-5-5", false);
  assert.deepEqual(seen[0]!.options.map((o) => o.id), ["claude-opus-5-5", "claude-haiku-5-5"]);
  assert.equal(all[0]!.options.length, 1, "the shared groups are left as they were");
  const free = groupsWithNow(all, FREE_REF, "nim/meta/llama-4", false).find((g) => g.source === "free")!;
  assert.equal(free.options[0]!.via, "NVIDIA NIM");
  // Already listed: nothing added.
  assert.equal(groupsWithNow(all, "anthropic.default", "claude-haiku-5-5", false)[0]!.options.length, 1);
});
