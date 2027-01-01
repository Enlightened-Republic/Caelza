// node --experimental-strip-types --test src/lib/agentStatus.logic.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { CHAT_ONLY_NOTE, GUIDE_NOTE, agentStatusWords } from "./agentStatus.logic.ts";

test("Cael is the guide, never 'disabled', whatever his switch says", () => {
  for (const enabled of [false, true]) {
    const words = agentStatusWords("cael", enabled);
    assert.equal(words.badge, "guide");
    assert.equal(words.note, GUIDE_NOTE);
    assert.equal(words.tone, "neutral");
  }
});

test("an agent that acts on its own is on, with nothing more to say", () => {
  assert.deepEqual(agentStatusWords("main", true), { badge: "on", note: "", tone: "ok" });
});

test("an agent that is switched off still answers in chat, and the list says so", () => {
  const words = agentStatusWords("ivy", false);
  assert.equal(words.badge, "chat only");
  assert.equal(words.note, CHAT_ONLY_NOTE);
  assert.match(words.note, /Answers when you chat here/);
});

test("the words are plain: no 'disabled', no config names, no em dashes", () => {
  for (const words of [agentStatusWords("cael", false), agentStatusWords("main", true), agentStatusWords("ivy", false)]) {
    const said = `${words.badge} ${words.note}`;
    assert.doesNotMatch(said, /disabled|enabled|config|runtime|heartbeat|channel|—/i);
  }
});
