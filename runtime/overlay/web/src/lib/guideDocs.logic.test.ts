import assert from "node:assert/strict";
import test from "node:test";
import { GUIDE_DOC_CATEGORY, GUIDE_DOC_PREFIX, isGuideDoc, livedMemories } from "./guideDocs.logic.ts";

test("the corpus's rows are help pages, not memories", () => {
  assert.equal(GUIDE_DOC_PREFIX, "docs/");
  assert.equal(GUIDE_DOC_CATEGORY, "core");
  assert.equal(isGuideDoc({ key: "docs/faq#1", category: "core" }), true);
  assert.equal(isGuideDoc({ key: "docs/book/getting-started/concepts#3", category: "core" }), true);
  assert.equal(isGuideDoc({ key: "docs/faq#2", category: "Core " }), true);
});

test("what the agent lived stays, even in core or under a docs-ish key", () => {
  assert.equal(isGuideDoc({ key: "user_name", category: "core" }), false);
  assert.equal(isGuideDoc({ key: "docs/faq#1", category: "conversation" }), false);
  assert.equal(isGuideDoc({ key: "docs/faq#1", category: null }), false);
  assert.equal(isGuideDoc({ key: "mydocs/faq#1", category: "core" }), false);
});

test("livedMemories keeps the order and drops only the help pages", () => {
  const rows = [
    { key: "docs/faq#1", category: "core", id: "a" },
    { key: "likes", category: "core", id: "b" },
    { key: "docs/faq#2", category: "core", id: "c" },
    { key: "daily", category: "daily", id: "d" },
  ];
  assert.deepEqual(livedMemories(rows).map((r) => r.id), ["b", "d"]);
  assert.deepEqual(livedMemories([]), []);
});
