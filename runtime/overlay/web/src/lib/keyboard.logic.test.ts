import { test } from "node:test";
import assert from "node:assert/strict";

import { isTextEntry, keyEcho, keyLabel } from "./keyboard.logic.ts";

test("the boxes the keyboard types into are the ones kept in sight", () => {
  for (const [tag, type] of [["INPUT", "password"], ["input", "text"], ["INPUT", ""], ["TEXTAREA", ""], ["INPUT", "search"]] as const) {
    assert.ok(isTextEntry(tag, type), `${tag} ${type}`);
  }
  for (const [tag, type] of [["INPUT", "checkbox"], ["INPUT", "range"], ["BUTTON", ""], ["DIV", ""]] as const) {
    assert.ok(!isTextEntry(tag, type), `${tag} ${type}`);
  }
});

test("a pasted key says it went in without showing it", () => {
  assert.equal(keyEcho(""), null);
  assert.equal(keyEcho("   "), null);
  const key = "sk-ant-api03-" + "x".repeat(80) + "AbCd";
  const echo = keyEcho(` ${key}\n`)!;
  assert.equal(echo, `Key in: ${key.length} characters, ending in AbCd.`);
  assert.ok(!echo.includes("sk-ant"), "never the start of the key");
  // A short one (still being typed) gives no tail at all.
  assert.equal(keyEcho("sk-12"), "Key in: 5 characters.");
});

test("a field name is never the key box's label", () => {
  assert.equal(keyLabel("api_key", "API key"), "API key");
  assert.equal(keyLabel("API_KEY", "API key"), "API key");
  assert.equal(keyLabel("access-token", "API key"), "API key");
  assert.equal(keyLabel("", "API key"), "API key");
  assert.equal(keyLabel(undefined, "API key"), "API key");
  assert.equal(keyLabel("Key", "API key"), "Key");
  assert.equal(keyLabel("Personal access token", "API key"), "Personal access token");
});
