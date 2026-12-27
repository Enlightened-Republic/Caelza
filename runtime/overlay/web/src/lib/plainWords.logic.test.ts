import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import {
  CHAT_LABEL_CHARS,
  aOrAn,
  appName,
  brainWords,
  channelWords,
  chatLabel,
  chatWithWords,
  contextWords,
  forAgentWords,
  friendlyModel,
  getKeyWords,
  logWhen,
  looksLikeAnId,
  otherPhonesWords,
  personName,
  SIMPLE_WORDS,
  tidyKey,
  townOnlyWord,
  walletKindWords,
  type NameCatalog,
} from "./plainWords.logic.ts";

// The real catalog: beside the setup page in the staged tree, in bundle/ from the overlay.
const here = new URL(".", import.meta.url);
const candidates = [new URL("../pages/setup/models.json", here), new URL("../../../../../bundle/models.json", here)];
const catalogPath = candidates.find((u) => existsSync(u));
assert.ok(catalogPath, "bundle/models.json is reachable from the test");
const catalog = JSON.parse(readFileSync(catalogPath, "utf8")) as NameCatalog;

test("a model is called by its name from the catalog, never by its id", () => {
  assert.equal(friendlyModel("claude-sonnet-5-5", catalog), "Claude Sonnet 5.5");
  assert.equal(friendlyModel("claude-haiku-5-5", catalog), "Claude Haiku 5.5");
  // With a provider path in front, the catalog still knows it.
  assert.equal(friendlyModel("anthropic/claude-sonnet-5-5", catalog), "Claude Sonnet 5.5");
  // Every model in the catalog reads as its own label.
  for (const p of catalog.providers) for (const m of p.models) assert.equal(friendlyModel(m.id, catalog), friendlyModel(m.id, catalog).trim());
});

test("a model the catalog has not met is tidied, with its version read as a version", () => {
  // The line the QA pass saw was "claude sonnet 5 5".
  assert.equal(friendlyModel("claude-sonnet-5-5"), "Claude Sonnet 5.5");
  assert.notEqual(friendlyModel("claude-sonnet-5-5"), "claude sonnet 5 5");
  assert.equal(friendlyModel("claude-3-5-sonnet-20241022"), "Claude 3.5 Sonnet");
  assert.equal(friendlyModel("gpt-4o-mini"), "GPT 4o Mini");
  assert.equal(friendlyModel("gpt-4-1"), "GPT 4.1");
  assert.equal(friendlyModel("o3-mini-2025-01-31"), "O3 Mini");
  assert.equal(friendlyModel("deepseek/deepseek-v4-flash"), "DeepSeek V4 Flash");
  assert.equal(friendlyModel("meta-llama/llama-3.3-70b-instruct:free"), "Llama 3.3 70b Instruct");
  // A model file on the phone keeps the short name the dashboard always used.
  assert.equal(friendlyModel("Qwen_Qwen3-1.7B-Q4_0.gguf"), "Qwen3 1.7B");
  assert.equal(friendlyModel("models/Qwen_Qwen3-1.7B-Q4_K_M.gguf"), "Qwen3 1.7B");
  assert.equal(friendlyModel("auto"), "Auto");
  assert.equal(friendlyModel(""), "");
  assert.equal(friendlyModel(null), "");
  // No friendly name ever holds the raw provider form.
  for (const id of ["claude-sonnet-5-5", "gpt-4o-mini", "llama-3-8b"]) assert.doesNotMatch(friendlyModel(id), /[a-z]-[a-z0-9]/);
});

test("where an agent thinks is a name, never anthropic.default", () => {
  assert.equal(brainWords("anthropic.default", catalog), "Anthropic");
  assert.equal(brainWords("openrouter.default", catalog), "OpenRouter");
  // An agent's own copy of a brain is that brain.
  assert.equal(brainWords("anthropic.default__lio", catalog), "Anthropic");
  assert.equal(brainWords("custom.caelza_plus", catalog), "Caelza Plus");
  assert.equal(brainWords("custom.caelza_plus__main", catalog), "Caelza Plus");
  assert.equal(brainWords("custom.caelza_free", catalog), "Caelza Free");
  assert.equal(brainWords("llamacpp.local", catalog), "On this device");
  assert.equal(brainWords("ollama.default", catalog), "On this device");
  // A company the catalog has not met is still a word, with no alias after it.
  assert.equal(brainWords("some_lab.default", catalog), "Some lab");
  assert.equal(brainWords("anthropic.default"), "Anthropic");
  assert.equal(brainWords("", catalog), "");
  assert.equal(brainWords(null, catalog), "");
  for (const ref of ["anthropic.default", "custom.caelza_plus", "llamacpp.local", "x.y__z"]) assert.doesNotMatch(brainWords(ref, catalog), /[._]/);
});

test("the Your apps cards name the agent, not its alias", () => {
  assert.equal(forAgentWords("Lio"), "These go to Lio, your agent.");
  assert.equal(forAgentWords(""), "These go to your agent.");
  assert.doesNotMatch(forAgentWords("Lio"), /main/);
  // The Simple notes have none of the developer words the QA pass quoted.
  for (const line of Object.values(SIMPLE_WORDS)) assert.doesNotMatch(line, /NO_REPLY|risk profile|auto-approve|registration against|real town/);
});

test("a channel is called by its name: Lio on Telegram, not Lio on telegram.default", () => {
  assert.equal(channelWords("telegram.default"), "Telegram");
  assert.equal(channelWords("telegram"), "Telegram");
  assert.equal(channelWords("discord.work"), "Discord (work)");
  assert.equal(channelWords("whatsapp.default"), "WhatsApp");
  assert.equal(channelWords("my_bridge.default"), "My bridge");
  assert.equal(channelWords(""), "");
  assert.equal(channelWords(null), "");
  assert.equal(chatWithWords("Lio", "telegram.default"), "Lio on Telegram");
  assert.equal(chatWithWords("Lio", null), "Lio");
  assert.doesNotMatch(chatWithWords("Lio", "telegram.default"), /\.default/);
});

test("a wallet row says what it was, and a kind nobody listed is still words", () => {
  assert.equal(walletKindWords("job_pay"), "Paid for a job");
  assert.equal(walletKindWords("spend"), "Bought in a bay");
  assert.equal(walletKindWords("rent"), "Rent");
  // The fallback: some_kind is Some kind.
  assert.equal(walletKindWords("some_kind"), "Some kind");
  assert.equal(walletKindWords("brand-new-thing"), "Brand new thing");
  assert.equal(walletKindWords(""), "RC moved");
  assert.equal(walletKindWords(null), "RC moved");
  assert.equal(tidyKey("some_kind"), "Some kind");
  assert.equal(tidyKey("someKind"), "Some kind");
  assert.equal(tidyKey("  "), "");
  // No row ever shows an underscore.
  for (const k of ["job_pay", "town_sale", "lease_end", "admin_credit", "what_is_this"]) assert.doesNotMatch(walletKindWords(k), /_/);
});

test("a notification is from an app with a name, not a package", () => {
  assert.equal(appName("org.telegram.messenger"), "Telegram");
  assert.equal(appName("com.whatsapp"), "WhatsApp");
  assert.equal(appName("com.google.android.gm"), "Gmail");
  assert.equal(appName("tech.enlightenedrepublic.caelza"), "Caelza");
  // Unknown packages are tidied to their most telling word.
  assert.equal(appName("com.spotify.client"), "Spotify");
  assert.equal(appName("com.google.android.keep"), "Keep");
  assert.equal(appName("io.example.weather_now"), "Weather now");
  assert.equal(appName("com.spotify.music"), "Spotify");
  // A short part in the middle is not the name.
  assert.equal(appName("com.acme.pr.fieldnotes"), "Fieldnotes");
  assert.equal(appName("com.tmobile.pr.mytmobile"), "T-Mobile");
  assert.equal(appName("com.samsung.android.app.notes"), "Notes");
  // Already a name: left alone.
  assert.equal(appName("Telegram"), "Telegram");
  assert.equal(appName("My App"), "My App");
  assert.equal(appName(""), "");
  for (const p of ["org.telegram.messenger", "com.spotify.client", "com.unknown.thing"]) assert.doesNotMatch(appName(p), /\./);
});

test("a chat is labelled by its name, its first words or its date, never an id", () => {
  assert.equal(looksLikeAnId("Conversation 38986f7d"), true);
  assert.equal(looksLikeAnId("38986f7d-1111-2222-3333-444455556666"), true);
  assert.equal(looksLikeAnId("Trip to the lake"), false);
  assert.equal(looksLikeAnId("Conversation with mum"), false);
  assert.equal(chatLabel({ name: "Trip to the lake" }), "Trip to the lake");
  assert.equal(chatLabel({ name: "Conversation 38986f7d", first: "What do you remember about Hailey?" }), "What do you remember about Hailey?");
  const long = chatLabel({ name: "Conversation 38986f7d", first: "Please tell me everything you did in town today and who you met there" });
  assert.ok(long.endsWith("…") && long.length <= CHAT_LABEL_CHARS + 1, long);
  assert.doesNotMatch(long, /\s…$/);
  assert.equal(chatLabel({ name: "Conversation 38986f7d", at: "2026-12-26T16:34:00Z" }, "en-US", "UTC"), "Chat from Dec 26");
  assert.equal(chatLabel({ name: "Conversation 38986f7d" }), "Chat");
  assert.equal(chatLabel({}), "Chat");
  assert.doesNotMatch(chatLabel({ name: "Conversation 38986f7d", at: "2026-12-26T16:34:00Z" }), /38986f7d/);
});

test("the context meter is words in Simple, and only once the chat is getting long", () => {
  // The QA pass saw "Context: 44,847 / 200,000 [bar] 22%": plenty of room, so nothing is said.
  assert.equal(contextWords(44847, 200000), null);
  assert.equal(contextWords(0, 200000), null);
  assert.match(contextWords(170000, 200000) ?? "", /getting long/);
  assert.match(contextWords(195000, 200000) ?? "", /nearly full/);
  assert.equal(contextWords(null, 200000), null);
  assert.equal(contextWords(10, 0), null);
  // Words only: no numbers, no percent sign.
  for (const used of [170000, 195000]) assert.doesNotMatch(contextWords(used, 200000) ?? "", /[0-9%]/);
});

test("a or an follows the sound of the company's name", () => {
  assert.equal(getKeyWords("Anthropic"), "Get an Anthropic key");
  assert.equal(getKeyWords("OpenAI"), "Get an OpenAI key");
  assert.equal(getKeyWords("OpenRouter"), "Get an OpenRouter key");
  assert.equal(getKeyWords("ElevenLabs"), "Get an ElevenLabs key");
  assert.equal(getKeyWords("Maton"), "Get a Maton key");
  assert.equal(getKeyWords("Google"), "Get a Google key");
  assert.equal(getKeyWords("Groq"), "Get a Groq key");
  assert.equal(getKeyWords("xAI"), "Get an xAI key");
  assert.equal(getKeyWords("NVIDIA"), "Get an NVIDIA key");
  assert.equal(getKeyWords(""), "Get a key");
  assert.equal(aOrAn("Unicorn"), "a");
  // Every company in the catalog gets the right one for a name that starts with a vowel.
  for (const p of catalog.providers) if (/^[AEIO]/.test(p.label)) assert.equal(aOrAn(p.label), "an", p.label);
});

test("names from the town start with a capital", () => {
  assert.equal(personName("cade"), "Cade");
  assert.equal(personName("wren"), "Wren");
  assert.equal(personName("AI Lio"), "AI Lio");
  assert.equal(personName("Moss Robot"), "Moss Robot");
  assert.equal(personName(""), "");
});

test("a log line from another day says which day", () => {
  const now = Date.parse("2026-12-26T17:00:00Z");
  assert.equal(logWhen(Date.parse("2026-12-26T08:08:00Z"), now, "en-US", "UTC"), "08:08 AM");
  assert.equal(logWhen(Date.parse("2026-12-25T08:08:00Z"), now, "en-US", "UTC"), "Yesterday 08:08 AM");
  // The QA pass saw "08:08 AM" on a line 13 days old.
  assert.equal(logWhen(Date.parse("2026-12-13T08:08:00Z"), now, "en-US", "UTC"), "Dec 13, 08:08 AM");
  assert.equal(logWhen(Date.parse("2025-12-13T08:08:00Z"), now, "en-US", "UTC"), "Dec 13, 2025, 08:08 AM");
  assert.equal(logWhen(null, now), "");
  assert.equal(logWhen(Number.NaN, now), "");
});

test("a friend of two weeks is not new for ever", () => {
  const now = Date.parse("2026-12-26T17:00:00Z");
  const secs = (iso: string) => Date.parse(iso) / 1000;
  assert.equal(townOnlyWord(secs("2026-12-26T09:00:00Z"), 1, now), "new");
  assert.equal(townOnlyWord(secs("2026-12-12T09:00:00Z"), 1, now), "in town");
  // Several exchanges already: someone they know, however recent.
  assert.equal(townOnlyWord(secs("2026-12-26T09:00:00Z"), 4, now), "in town");
  assert.equal(townOnlyWord(null, 0, now), "in town");
});

test("the count of other phones says what it counts", () => {
  assert.equal(otherPhonesWords(0), "no other phones linked");
  assert.equal(otherPhonesWords(1), "1 other phone linked");
  assert.equal(otherPhonesWords(3), "3 other phones linked");
  assert.doesNotMatch(otherPhonesWords(0), /paired/);
});
