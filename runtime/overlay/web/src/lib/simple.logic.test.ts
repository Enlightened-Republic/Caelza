import assert from "node:assert/strict";
import test from "node:test";
// The Diary page's logic (lib/diary.logic.ts) runs with this suite.
import "./diary.logic.test.ts";
import "./checkIn.logic.test.ts";
import "./chatOptions.logic.test.ts";
import {
  BRAIN_CHOICES,
  brainKind,
  brainName,
  LAYOUT_KEY,
  PLACE_TABS,
  SIMPLE_PLACES,
  agoWords,
  lastTalk,
  mindMood,
  moodFor,
  objectPronoun,
  parseLayout,
  placeTab,
  simplePlaceFor,
  upToLine,
} from "./simple.logic.ts";

test("Simple is the default; only an explicit advanced is Advanced", () => {
  assert.equal(LAYOUT_KEY, "caelza.layout");
  assert.equal(parseLayout(null), "simple");
  assert.equal(parseLayout(""), "simple");
  assert.equal(parseLayout("nonsense"), "simple");
  assert.equal(parseLayout("advanced"), "advanced");
  assert.equal(parseLayout(" Advanced "), "advanced");
  assert.equal(parseLayout("simple"), "simple");
});

test("the Simple menu is nine places in plain words, Ether Hollow and Connections among them", () => {
  assert.deepEqual(
    SIMPLE_PLACES.map((p) => p.label),
    ["Home", "Chat", "Ether Hollow", "Diary", "Skills", "Where I live", "Style", "Connections", "Dashboard"],
  );
  assert.deepEqual(
    SIMPLE_PLACES.map((p) => p.to),
    ["/", "/agent", "/town", "/memory", "/skills", "/where", "/style", "/connections", "/dashboard"],
  );
  for (const p of SIMPLE_PLACES) {
    assert.doesNotMatch(p.label + " " + p.hint, /\b(SOP|runtime|config|gateway|backend|model|provider|MCP)\b/i, p.label);
  }
});

test("a page lights up the place it lives in", () => {
  assert.equal(simplePlaceFor("/")?.label, "Home");
  assert.equal(simplePlaceFor("/town")?.label, "Ether Hollow");
  assert.equal(simplePlaceFor("/townx"), null);
  assert.equal(simplePlaceFor("/agent/main")?.label, "Chat");
  assert.equal(simplePlaceFor("/agents")?.label, "Chat");
  assert.equal(simplePlaceFor("/bodies")?.label, "Where I live");
  assert.equal(simplePlaceFor("/pairing")?.label, "Where I live");
  assert.equal(simplePlaceFor("/connect")?.label, "Where I live");
  assert.equal(simplePlaceFor("/looks/main")?.label, "Style");
  assert.equal(simplePlaceFor("/make")?.label, "Style");
  assert.equal(simplePlaceFor("/memory")?.label, "Diary");
  assert.equal(simplePlaceFor("/config"), null);
  assert.equal(simplePlaceFor("/agentsx"), null);
});

test("the combined places open on their first tab and keep a valid one", () => {
  assert.deepEqual(PLACE_TABS.where.map((t) => t.id), ["bodies", "devices", "connect"]);
  assert.deepEqual(PLACE_TABS.style.map((t) => t.id), ["looks", "shop", "make"]);
  assert.equal(placeTab("where", null), "bodies");
  assert.equal(placeTab("where", "connect"), "connect");
  assert.equal(placeTab("where", "looks"), "bodies");
  assert.equal(placeTab("style", "make"), "make");
  assert.equal(placeTab("style", undefined), "looks");
});

test("Let them, unless the agent's pronouns say otherwise", () => {
  assert.equal(objectPronoun(null), "them");
  assert.equal(objectPronoun("# IDENTITY.md\n\n- **Name:** Lio\n"), "them");
  assert.equal(objectPronoun("- **Name:** Cael\n- **Pronouns:** he/him\n"), "him");
  assert.equal(objectPronoun("- **Pronouns:** she/her\n"), "her");
  assert.equal(objectPronoun("Pronouns: they/them"), "them");
  assert.equal(objectPronoun("- **Pronouns:** she/they\n"), "her");
});

test("the face's mood follows when you last talked", () => {
  const now = Date.parse("2026-12-02T12:00:00Z");
  const h = 3600 * 1000;
  assert.equal(moodFor(null, now).word, "Excited to meet you");
  assert.equal(moodFor(now - 30 * 60 * 1000, now).word, "Happy");
  assert.equal(moodFor(now - 5 * h, now).word, "Doing fine");
  assert.equal(moodFor(now - 48 * h, now).word, "A bit bored");
  assert.equal(moodFor(now - 5 * 24 * h, now).word, "Missing you");
});

test("the brain in plain words", () => {
  assert.deepEqual(BRAIN_CHOICES.map((b) => b.title), ["On this device", "Faster", "Bring your own key"]);
  assert.equal(BRAIN_CHOICES.find((b) => b.kind === "plus")?.soon, undefined);
  assert.equal(brainKind("custom.caelza_plus"), "plus");
  assert.equal(brainKind("llamacpp.local"), "local");
  assert.equal(brainKind("llamacpp.guide"), "local");
  assert.equal(brainKind("ollama"), "local");
  assert.equal(brainKind("openrouter"), "key");
  assert.equal(brainKind(""), null);
  assert.equal(brainKind(undefined), null);
  assert.equal(brainName("Qwen_Qwen3-1.7B-Q4_0.gguf"), "Qwen3 1.7B");
  assert.equal(brainName("models/Qwen_Qwen3-1.7B-Q4_K_M.gguf"), "Qwen3 1.7B");
  assert.equal(brainName("deepseek/deepseek-v4-flash"), "deepseek v4 flash");
  assert.equal(brainName(null), "");
});

test("one line of what they've been up to", () => {
  const now = Date.parse("2026-12-02T12:00:00Z");
  assert.equal(agoWords(now - 20 * 1000, now), "just now");
  assert.equal(agoWords(now - 57 * 60 * 1000, now), "57 min ago");
  assert.equal(agoWords(now - 3 * 3600 * 1000, now), "3 h ago");
  assert.equal(agoWords(now - 24 * 3600 * 1000, now), "1 day ago");
  assert.equal(upToLine("Lio", null, now), "Lio hasn't chatted with you yet. Say hi!");
  assert.equal(upToLine("Lio", now - 57 * 60 * 1000, now), "Lio last chatted with you 57 min ago.");
  const sessions = [
    { agent_alias: "main", last_activity: "2026-12-02T10:00:00Z" },
    { agent_alias: "main", last_activity: "2026-12-02T11:00:00Z" },
    { agent_alias: "cael", last_activity: "2026-12-02T11:59:00Z" },
    { agent_alias: "main", last_activity: null },
  ];
  assert.equal(lastTalk("main", sessions), Date.parse("2026-12-02T11:00:00Z"));
  assert.equal(lastTalk("nobody", sessions), null);
});

test("an agent's own copy of a brain is that kind of brain", () => {
  assert.equal(brainKind("custom.caelza_plus__main"), "plus");
  assert.equal(brainKind("llamacpp.local__helper"), "local");
  assert.equal(brainKind("anthropic.default__cael"), "key");
});

test("Home's face is the mood the agent itself reads, when the Mind has one", () => {
  // The Mind's ladder: Sad, Low, Okay, Good, Happy (the word after "mood" in the [inner] line).
  assert.deepEqual(
    ["Sad", "Low", "Okay", "Good", "Happy"].map((m) => mindMood(m)?.word),
    ["Sad", "Low", "Okay", "Good", "Happy"],
  );
  assert.equal(mindMood(" happy ")?.word, "Happy");
  assert.ok(mindMood("Okay")!.emoji.length > 0);
  // The Mind is off, or says a word this page does not know: no face from it (Home falls back to its guess).
  assert.equal(mindMood(null), null);
  assert.equal(mindMood(undefined), null);
  assert.equal(mindMood(""), null);
  assert.equal(mindMood("Ecstatic"), null);
});
