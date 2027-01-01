import { test } from "node:test";
import assert from "node:assert/strict";

import {
  DEVICE_HEADER_PATH,
  MAX_DEVICES,
  OUT_OF_CREDITS_HINT,
  PLANS_URL,
  PLUS_REF,
  PLUS_PREFIX,
  MANAGE_URL,
  billingOf,
  creditFraction,
  creditLines,
  dollars,
  groupTitle,
  hasDevice,
  isPlus,
  manageUrl,
  newDeviceId,
  parseMe,
  pasteWords,
  plainPlusError,
  plusChatWords,
  plusKey,
  plusOps,
  plusSaved,
  problemOf,
  readSnapshot,
  relayError,
  snapshotJson,
  statusWords,
} from "./plus.logic.ts";
import { brainOps } from "./brain.logic.ts";

// The relay's own /v1/me answer (relay/lib/paid.mjs me()).
const ME = {
  tier: "plus",
  name: "Caelza Plus",
  billing: "stripe",
  status: "active",
  active: true,
  message: null,
  credits: { currency: "usd", plan: 4, used: 1.25, left: 2.75, pack: 5.5, total: 8.25 },
  period_start: "2026-12-16T00:00:00.000Z",
  renews: "2027-01-16T00:00:00.000Z",
  models: ["auto", "deepseek/deepseek-v4.1-flash", "anthropic/claude-haiku-5.5"],
  max_tokens: 4096,
};

test("one plans page; Manage billing always goes to its billing section (Stripe is the only way to pay)", () => {
  assert.equal(PLANS_URL, "https://www.enlightenedrepublic.tech/caelza/plans/");
  assert.equal(MANAGE_URL, `${PLANS_URL}#billing`);
  assert.equal(manageUrl(), MANAGE_URL);
  assert.ok(!/whop/i.test(manageUrl()));
});

test("a cz_ key is Stripe's; another kind of key the relay may still know is passed along, not refused", () => {
  assert.equal(billingOf("cz_abcdefghijklmnop"), "stripe");
  assert.equal(billingOf("Bearer cz_abcdefghijklmnop"), "stripe");
  assert.equal(billingOf("ABCD-1234-EFGH-5678"), "whop");
  assert.equal(plusKey("ABCD-1234-EFGH-5678"), "ABCD-1234-EFGH-5678");
  // A /v1/me answer for such a key still reads.
  assert.equal(parseMe({ ...ME, billing: "whop" })!.billing, "whop");
});

test("a paste is one long word; a membership id is caught with its own words", () => {
  assert.equal(plusKey("  Bearer cz_abcdefghijkl  "), "cz_abcdefghijkl");
  assert.equal(plusKey("short"), null);
  assert.equal(plusKey("two words here"), null);
  assert.equal(pasteWords(""), null);
  assert.match(pasteWords("mem_123456789")!, /membership id, not the key\. Copy the key that starts with cz_/);
  assert.ok(!/whop/i.test(pasteWords("mem_123456789")!));
  assert.match(pasteWords("K-1234-5678-ABCD")!, /Tap Test, then Save/);
  assert.match(pasteWords("a b")!, /whole key/);
});

test("the provider is custom.caelza_plus", () => {
  assert.equal(PLUS_REF, "custom.caelza_plus");
  assert.equal(PLUS_PREFIX, "providers.models.custom.caelza_plus");
  assert.equal(DEVICE_HEADER_PATH, "providers.models.custom.caelza_plus.extra_headers.X-Caelza-Device");
  assert.ok(isPlus("custom.caelza_plus"));
  assert.ok(!isPlus("custom.caelza_free"));
  assert.ok(!isPlus(null));
  // An agent's own copy of Plus (its own model) is Plus.
  assert.ok(isPlus("custom.caelza_plus__cael"));
  assert.ok(!isPlus("custom.caelza_plus__"));
  assert.ok(!isPlus("custom.caelza_plusx"));
});

test("a device id is random, prefixed, and refuses thin randomness", () => {
  const id = newDeviceId(() => "0f8c2a6e-1b7d-4c55-9a0e-3f1d2c4b5a69");
  assert.equal(id, "cz-dev-0f8c2a6e-1b7d-4c55-9a0e-3f1d2c4b5a69");
  assert.throws(() => newDeviceId(() => "abc"));
  assert.ok(!/[^A-Za-z0-9-]/.test(newDeviceId(() => "a/b c?d=e&f0123456789abcdef")));
});

test("Save writes the relay, the key, a model and a device id, and points no agent at it", () => {
  const ops = plusOps("https://relay.example/v1", " K-1234-5678-ABCD ", { uri: null, model: null, device: false }, "cz-dev-1");
  assert.deepEqual(ops, [
    { op: "replace", path: `${PLUS_PREFIX}.uri`, value: "https://relay.example/v1" },
    { op: "replace", path: `${PLUS_PREFIX}.api_key`, value: "K-1234-5678-ABCD" },
    { op: "replace", path: `${PLUS_PREFIX}.model`, value: "auto" },
    { op: "replace", path: DEVICE_HEADER_PATH, value: "cz-dev-1" },
  ]);
  assert.ok(!ops.some((o) => o.path.startsWith("agents.")));
});

test("re-saving keeps the device id (a new one would use up another of the key's 3 devices) and the chosen model", () => {
  const ops = plusOps("https://relay.example/v1", "K-1234-5678-ABCD", { uri: "https://relay.example/v1", model: "anthropic/claude-haiku-5.5", device: true }, null);
  assert.deepEqual(ops, [{ op: "replace", path: `${PLUS_PREFIX}.api_key`, value: "K-1234-5678-ABCD" }]);
  assert.throws(() => plusOps("https://relay.example/v1", "K-1234-5678-ABCD", { uri: null, model: null, device: false }, null));
  assert.throws(() => plusOps("https://relay.example/v1", "no", { uri: null, model: null, device: true }, null));
});

test("the listing says whether a key and a device id are there, without reading either", () => {
  const entries = [
    { path: `${PLUS_PREFIX}.uri`, value: "https://relay.example/v1" },
    { path: `${PLUS_PREFIX}.api_key`, populated: true },
    { path: DEVICE_HEADER_PATH, populated: true },
  ];
  assert.ok(plusSaved(entries));
  assert.ok(hasDevice(entries));
  assert.ok(!plusSaved([{ path: `${PLUS_PREFIX}.api_key`, populated: false }]));
  assert.ok(!hasDevice([{ path: `${PLUS_PREFIX}.uri`, value: "x" }]));
  assert.ok(hasDevice([{ path: `${PLUS_PREFIX}.extra_headers`, populated: true }]));
  assert.ok(hasDevice([{ path: `${PLUS_PREFIX}.extra_headers`, value: { "x-caelza-device": "***" } }]));
});

test("an agent pointed at Plus through Set up's own writes names the provider, and the key is not in that write", () => {
  const ops = brainOps("main", { provider_type: "custom", alias: "caelza_plus", model: "auto", fields: {} });
  assert.deepEqual(ops[ops.length - 1], { op: "replace", path: "agents.main.model_provider", value: PLUS_REF });
  assert.ok(!ops.some((o) => o.path.endsWith(".api_key")));
});

test("the relay's /v1/me becomes the card's numbers", () => {
  const me = parseMe(ME)!;
  assert.equal(me.tier, "plus");
  assert.equal(me.billing, "stripe");
  assert.equal(me.left, 2.75);
  assert.equal(me.pack, 5.5);
  assert.equal(statusWords(me), "Active");
  assert.equal(creditFraction(me), 2.75 / 4);
  assert.deepEqual(creditLines(me), [
    "$2.75 of $4.00 this month's credits left.",
    "Credit packs: $5.50 more, used after the month's credits.",
    "Refills on January 16, 2027.",
  ]);
  assert.equal(groupTitle(me), "Caelza Plus");
  assert.equal(groupTitle({ ...me, tier: "pro" }), "Caelza Pro");
  assert.equal(groupTitle(null), "Caelza Plus");
  assert.equal(parseMe({ tier: "gold" }), null);
  assert.equal(parseMe({ ...ME, tier: "credits", name: "Caelza AI Credits", credits: { plan: 0, used: 0, left: 0, pack: 5.5 } })!.tier, "credits");
  assert.equal(parseMe(null), null);
});

test("a trial and an empty month say so", () => {
  const trial = parseMe({ ...ME, status: "trialing", credits: { plan: 0.5, used: 0.5, left: 0, pack: 0 } })!;
  assert.equal(statusWords(trial), "Free trial");
  assert.equal(creditFraction(trial), 0);
  const lines = creditLines(trial);
  assert.equal(lines[0], "$0.00 of $0.50 trial credits left.");
  assert.match(lines.join(" "), /full monthly credits start on January 16, 2027/);
  assert.match(lines.join(" "), /Out of credits\. Grab a credit pack, or pick another model/);
  const lapsed = parseMe({ ...ME, status: "canceled", active: false, message: "Your Caelza plan was canceled." })!;
  assert.equal(statusWords(lapsed), "Not active");
  assert.equal(dollars(-1), "$0.00");
});

test("the snapshot kept on this device has the numbers and never the key", () => {
  const me = parseMe(ME)!;
  const raw = snapshotJson(me, 1000);
  assert.ok(!/K-1234|cz_|api_key|Bearer/i.test(raw));
  assert.deepEqual(readSnapshot(raw), { at: 1000, me });
  assert.equal(readSnapshot("not json"), null);
  assert.equal(readSnapshot(null), null);
});

test("each failure in plain words: bad key, lapsed plan, 3 devices, out of credits, no internet", () => {
  assert.match(plainPlusError(401, { error: { message: "That Caelza key wasn't recognised.", code: "invalid_key" } }, null), /wasn't recognised/);
  assert.equal(
    plainPlusError(403, { error: { message: "Your Caelza plan was canceled.", code: "membership_inactive" } }, "stripe"),
    "Your Caelza plan was canceled.",
  );
  // A new key comes from the plans page, whatever kind the old one was.
  for (const billing of ["stripe", "whop", null] as const) {
    assert.equal(
      plainPlusError(403, { error: { message: "x", code: "device_limit" } }, billing),
      `This key is already in use on ${MAX_DEVICES} devices. Ask for a new key on the plans page (“Lost your key?”) to start over with this one.`,
    );
  }
  assert.match(plainPlusError(402, { error: { message: "You've used this month's credits. They refill on January 16, 2027. Grab a credit pack or pick another model.", code: "out_of_credits" } }, null), /refill on January 16/);
  assert.match(plainPlusError(null, null, null), /Check your internet/);
  assert.match(plainPlusError(503, { error: { code: "paid_off" } }, null), /isn't open yet/);
  assert.equal(problemOf(402, null), "out_of_credits");
  assert.equal(problemOf(500, null), "other");
});

test("the relay's JSON is found inside the Runtime's own words", () => {
  const raw = 'custom API error (402 Payment Required): {"error":{"message":"You\'ve used this month\'s credits. They refill on January 16, 2027. Grab a credit pack or pick another model.","type":"out_of_credits","code":"out_of_credits"}}';
  assert.deepEqual(relayError(raw), {
    code: "out_of_credits",
    message: "You've used this month's credits. They refill on January 16, 2027. Grab a credit pack or pick another model.",
  });
  assert.deepEqual(relayError("no json here"), { code: null, message: null });
});

test("out of credits in a chat: the relay's words plus the hint, and nothing switches", () => {
  const raw = 'Provider error: custom API error (402 Payment Required): {"error":{"message":"You\'ve used this month\'s credits. They refill on January 16, 2027. Grab a credit pack or pick another model.","type":"out_of_credits","code":"out_of_credits"}}';
  assert.equal(
    plusChatWords(raw),
    `You've used this month's credits. They refill on January 16, 2027. Grab a credit pack or pick another model. ${OUT_OF_CREDITS_HINT}`,
  );
  // The JSON cut short: the sentence is still found.
  const cut = "custom API error (402): You've used the trial's credits. Your full monthly credits start on January 16, 2027. Grab a credit pack or pick another model.";
  assert.match(plusChatWords(cut)!, /^You've used the trial's credits\..*pick another model\. Pick another model for this agent/);
});

test("other paid problems in a chat use the relay's words; Caelza Free's and ordinary errors are left alone", () => {
  const dev = 'API error (403): {"error":{"message":"This Caelza key is already in use on 3 devices. Reset your license key on Whop to start over with this one.","code":"device_limit"}}';
  assert.match(plusChatWords(dev)!, /already in use on 3 devices/);
  const off = 'API error (403): {"error":{"message":"Your Caelza plan was canceled.","code":"membership_inactive"}}';
  assert.equal(plusChatWords(off), "Your Caelza plan was canceled.");
  assert.equal(plusChatWords('API error (429): {"error":{"message":"Too many messages at once.","code":"slow_down"}}'), null);
  assert.equal(plusChatWords("Today's free pool is used up."), null);
  assert.equal(plusChatWords("Anthropic API error (400): Your credit balance is too low"), null);
  assert.equal(plusChatWords(""), null);
});
