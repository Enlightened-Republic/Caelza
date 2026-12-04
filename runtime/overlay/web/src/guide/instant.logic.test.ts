import assert from "node:assert/strict";
import test from "node:test";

import { INSTANT, INSTANT_MAX_CHARS, instantAnswer, instantMarkdown, normalize, type InstantTopic } from "./instant.logic.ts";

const topic = (q: string) => instantAnswer(q)?.topic ?? null;

test("the common questions are answered at once", () => {
  const asked: Array<[string, InstantTopic]> = [
    ["tell me about Caelza", "about"],
    ["Tell me about caelza!", "about"],
    ["What is Caelza?", "about"],
    ["what's caelza", "about"],
    ["caelza", "about"],
    ["What can it do?", "can_do"],
    ["what can my agent do", "can_do"],
    ["What does Caelza do?", "can_do"],
    ["who are you", "who_cael"],
    ["How do I add a key?", "add_key"],
    ["where do I put my API key", "add_key"],
    ["can I use my own key", "add_key"],
    ["How do I make a new agent?", "new_agent"],
    ["how do i create another agent", "new_agent"],
    ["can I have a second agent?", "new_agent"],
    ["add an agent", "new_agent"],
    ["What is Ether Hollow?", "ether_hollow"],
    ["is it private?", "private"],
    ["Is Caelza safe?", "private"],
    ["who can see my chats", "private"],
    ["why is it so slow", "slow"],
    ["why does it take so long to answer?", "slow"],
    ["how do I change the brain", "brain"],
    ["can I switch to a bigger model", "brain"],
    ["are skills safe?", "skills"],
    ["How do I install a skill safely", "skills"],
  ];
  for (const [q, want] of asked) assert.equal(topic(q), want, q);
});

test("unusual questions go to the model", () => {
  for (const q of [
    "can my agent write a poem about the moon?",
    "what's the weather like on Mars",
    "my agent said something weird about penguins, why?",
    "how do I keep my kids safe online",
    "will my agent live forever",
    "what is this button",
    "",
    "   ",
  ]) {
    assert.equal(instantAnswer(q), null, q);
  }
});

test("a long, specific question goes to the model even when it names a topic", () => {
  const long = "I added a key yesterday and then the chat said something about a context window and now nothing loads, what happened?";
  assert.ok(normalize(long).length > INSTANT_MAX_CHARS);
  assert.equal(instantAnswer(long), null);
});

test("making a new agent is steps with the real buttons and a link, never Cael doing it", () => {
  const a = INSTANT.new_agent;
  assert.match(a.text, /^You can make one/);
  assert.match(a.text, /I can't make it for you/);
  for (const label of ["**Dashboard**", "**Change the brain**", "**Meet your agent**", "**Add another agent**", "**Next**"]) {
    assert.ok(a.text.includes(label), label);
  }
  assert.match(a.text, /\n1\. .*\n2\. .*\n3\. .*\n4\. /);
  assert.deepEqual(a.link, { to: "/setup", label: "Open Set up" });
  assert.ok(instantMarkdown(a).endsWith("[Open Set up](/setup)"));
});

test("adding a key is steps with the real buttons, and the key never goes into a chat", () => {
  const a = INSTANT.add_key;
  for (const label of ["**Dashboard**", "**Change the brain**", "**Bring your own key**", "**Paste your key**", "**Next**"]) {
    assert.ok(a.text.includes(label), label);
  }
  assert.match(a.text, /\n1\. .*\n2\. .*\n3\. .*\n4\. .*\n5\. /);
  assert.match(a.text, /Never paste a key into a chat/);
  assert.equal(a.link?.to, "/setup");
});

test("the answers name the Simple menu's own places, and none promises Cael will act", () => {
  const simple = ["Home", "Chat", "Diary", "Skills", "Where I live", "Style", "Dashboard"];
  const all = Object.values(INSTANT).map((a) => a.text).join("\n");
  for (const place of ["Chat", "Diary", "Skills", "Where I live", "Style", "Dashboard"]) assert.ok(all.includes(`**${place}**`), place);
  for (const m of all.matchAll(/\*\*([^*]+)\*\*/g)) {
    const label = m[1]!;
    if (simple.includes(label)) continue;
    // Every other bold label is a real button or screen, listed here so a renamed one fails loudly.
    assert.ok(
      ["Change the brain", "Next", "Bring your own key", "Paste your key", "Meet your agent", "Add another agent", "Set up", "Free and local", "Town", "Connect"].includes(label),
      `unknown label ${label}`,
    );
  }
  assert.doesNotMatch(all, /\bI(?:'ll| will) (make|create|add|change|set|rename|install)\b/i);
});

test("normalize: case, curly apostrophes and punctuation", () => {
  assert.equal(normalize("  What’s   CAELZA?! "), "whats caelza");
});
