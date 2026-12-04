import { test } from "node:test";
import assert from "node:assert/strict";

import { MAX_PER_WINDOW, WINDOW_MS, cleanMessage, cleanPath, crashForm, maySend, reportsOn } from "./errorReports.logic.ts";

test("off until the owner says yes", () => {
  assert.equal(reportsOn(null), false);
  assert.equal(reportsOn(""), false);
  assert.equal(reportsOn("off"), false);
  assert.equal(reportsOn("on"), true);
  assert.equal(reportsOn(" ON "), true);
});

test("an error's words go without emails, keys or query strings", () => {
  const m = cleanMessage(new Error("failed for someone@example.com with sk-test-0000000000000000FAKE at https://x.example/a?token=abc"));
  assert.ok(!m.includes("someone@example.com"));
  assert.ok(!m.includes("0000000000000000FAKE"));
  assert.ok(!m.includes("token=abc"));
  assert.ok(m.startsWith("Error: failed"));
  assert.ok(cleanMessage("x".repeat(1000)).length <= 300);
  assert.equal(cleanPath("/agent/main?session=abc#x"), "/agent/main");
});

test("a few a minute at most, and the same error once", () => {
  const now = 1_000_000;
  assert.equal(maySend([], now, "a", new Set()), true);
  assert.equal(maySend([], now, "a", new Set(["a"])), false);
  const full = Array.from({ length: MAX_PER_WINDOW }, () => now - 1000);
  assert.equal(maySend(full, now, "b", new Set()), false);
  assert.equal(maySend(full, now + WINDOW_MS, "b", new Set()), true);
});

test("the report is a crash ticket with no contact and no diagnostics bundle", () => {
  const f = crashForm("TypeError: x is undefined", "/connections?tab=1", "promise");
  assert.equal(f.category, "crash");
  assert.equal(f.contactEmail, "");
  assert.equal(f.includeDiagnostics, false);
  assert.ok(f.summary.length <= 140);
  assert.ok(f.details.includes("/connections") && !f.details.includes("tab=1"));
});
