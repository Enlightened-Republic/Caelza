// Run from activeChat.logic.test.ts (the web test list names that file; this one rides along).
import assert from "node:assert/strict";
import test from "node:test";
import { clock, isLocalModel, isThinker, waiting } from "./waiting.logic.ts";

test("waiting: a local model is a GGUF or an Ollama tag, a cloud model is not", () => {
  for (const m of ["Qwen3-1.7B-Q4_0", "DeepSeek-R1-Distill-Qwen-7B-Q4_K_M", "Qwen_Qwen3-1.7B-Q4_0.gguf", "deepseek-r1:14b", "llama3.2:3b", "model-IQ3_XS", "x-F16"]) {
    assert.ok(isLocalModel(m), m);
  }
  for (const m of ["claude-sonnet-5-5", "gpt-6.1-sol", "anthropic/claude-sonnet-5.5", "deepseek-v4-pro", "", null, undefined]) {
    assert.ok(!isLocalModel(m), String(m));
  }
  assert.ok(isThinker("DeepSeek-R1-Distill-Qwen-7B-Q4_K_M") && isThinker("deepseek-r1:8b"));
  assert.ok(!isThinker("Qwen3-1.7B-Q4_0"));
});

test("waiting: dots first, then a counting line, then why, then the way to faster answers", () => {
  assert.deepEqual(waiting(1, "Qwen3-1.7B-Q4_0", "Fern"), { line: null, why: null, faster: null });
  const w = waiting(5, "Qwen3-1.7B-Q4_0", "Fern");
  assert.equal(w.line, "Fern is thinking… 0:05");
  assert.equal(w.why, null);
  assert.ok(waiting(15, "Qwen3-1.7B-Q4_0", "Fern").why!.includes("first reply is the slow one"));
  assert.ok(waiting(15, "DeepSeek-R1-Distill-Qwen-7B-Q4_K_M", "Fern").why!.includes("thinks before it answers"));
  const long = waiting(95, "Qwen3-1.7B-Q4_0", "");
  assert.equal(long.line, "Your agent is thinking… 1:35");
  assert.ok(long.faster!.includes("Bring your own key"));
  // A cloud model only counts: no lecture about phones.
  assert.deepEqual(waiting(95, "claude-sonnet-5-5", "Fern"), { line: "Fern is thinking… 1:35", why: null, faster: null });
  assert.equal(clock(0), "0:00");
  assert.equal(clock(600), "10:00");
});
