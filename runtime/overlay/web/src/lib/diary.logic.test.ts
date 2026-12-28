import assert from "node:assert/strict";
import test from "node:test";
import { diaryEntries, emptyDiaryText, recalledPages, splitDiaryEntry } from "./diary.logic.ts";

test("the diary is only the nightly entries, newest first", () => {
  const rows = [
    { category: "daily", timestamp: "2026-12-03T08:00:00Z", content: "I said hi." },
    { category: "diary", timestamp: "2026-12-02T22:00:00Z", content: "Yesterday." },
    { category: "core", timestamp: "2026-12-03T09:00:00Z", content: "Hailey likes tea" },
    { category: "diary", timestamp: "2026-12-03T22:00:00Z", content: "Today." },
  ];
  assert.deepEqual(
    diaryEntries(rows).map((r) => r.content),
    ["Today.", "Yesterday."],
  );
});

test("an entry splits into its words and what was kept", () => {
  const page = splitDiaryEntry(
    "Today Hailey told me her name!\n\nWhat I kept:\n- Hailey is my owner's name (it's who I live with)\n- likes tea\n",
  );
  assert.equal(page.text, "Today Hailey told me her name!");
  assert.deepEqual(page.kept, ["Hailey is my owner's name (it's who I live with)", "likes tea"]);
  assert.deepEqual(splitDiaryEntry("  A quiet one.  "), { text: "A quiet one.", kept: [] });
});

test("the empty diary speaks in the first person", () => {
  assert.match(emptyDiaryText(), /^Nothing in my diary yet\./);
  assert.doesNotMatch(emptyDiaryText(), /the assistant|the user/i);
});

test("the Mind's pages are known by their key, whatever it calls their kind", () => {
  const row = (key: string) => ({ key, category: "core", timestamp: "2026-12-27T21:00:00Z", content: "x" });
  const pages = recalledPages([row("diary_2026-12-27"), row("diary_notes"), row("kept_2026-12-27_1"), row("my diary_2026-12-27")]);
  assert.deepEqual(pages.map((p) => [p.key, p.category]), [["diary_2026-12-27", "diary"]]);
  assert.equal(diaryEntries(pages).length, 1);
});
