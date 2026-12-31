// The relay's rules, with a fake upstream: no network, no real key anywhere.
// The "keys" here are obvious stand-ins (`test-openrouter`, `test-nim`).
import { test } from "node:test";
import assert from "node:assert/strict";

import { candidates, cleanChat, handle, memoryStore, offered, POOL_EMPTY, route, settings, upstashStore } from "../lib/relay.mjs";
import { bearerOf, paidSettings, parsePacks } from "../lib/paid.mjs";
import { signWebhook, whopClient, WHOP_API_VERSION } from "../lib/billing/whop.mjs";
import { formEncode, KEY_PATTERN, mintKey, signStripe, stripeClient, verifyStripe } from "../lib/billing/stripe.mjs";
import { keyEmail, resendMailer, agentMailMailer, pickMailer } from "../lib/billing/email.mjs";
import { createHmac } from "node:crypto";

const ENV = { OPENROUTER_API_KEY: "test-openrouter", NVIDIA_NIM_API_KEY: "test-nim", FREE_DAILY_REQUESTS: "3", FREE_IP_PER_MINUTE: "100" };
const NOW = Date.UTC(2026, 11, 3, 12, 0, 0);

function chatReq(body, headers = {}) {
  return new Request("https://relay.example/v1/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-forwarded-for": "203.0.113.9", ...headers },
    body: JSON.stringify(body),
  });
}

function fakeUpstream(status = 200, seen = []) {
  return async (url, init) => {
    seen.push({ url, init });
    const s = typeof status === "function" ? status(url, init) : status;
    return new Response(JSON.stringify({ choices: [{ message: { role: "assistant", content: "hi" } }] }), { status: s, headers: { "content-type": "application/json" } });
  };
}

const hello = { model: "auto", messages: [{ role: "user", content: "hello" }] };

test("models: only free OpenRouter ones and NIM, only where a key is held, plus auto", async () => {
  const res = await handle(new Request("https://relay.example/v1/models"), ENV, { store: memoryStore() });
  const ids = (await res.json()).data.map((m) => m.id);
  assert.equal(ids[0], "auto");
  for (const id of ids.slice(1)) assert.ok(id.endsWith(":free") || id.startsWith("nim/"), id);
  const noNim = offered(settings({ OPENROUTER_API_KEY: "test-openrouter" }));
  assert.ok(noNim.every((m) => !m.startsWith("nim/")));
  const paid = offered(settings({ OPENROUTER_API_KEY: "test-openrouter", FREE_MODELS: "openai/gpt-4o,meta-llama/x:free" }));
  assert.deepEqual(paid, ["meta-llama/x:free"]);
});

test("the caller's Authorization never reaches the upstream; ours does", async () => {
  const seen = [];
  const res = await handle(chatReq(hello, { Authorization: "Bearer caller-sent-this" }), ENV, { store: memoryStore(), fetch: fakeUpstream(200, seen), now: NOW });
  assert.equal(res.status, 200);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].init.headers.Authorization, "Bearer test-openrouter");
  assert.ok(!JSON.stringify(seen[0].init).includes("caller-sent-this"));
});

test("nim/ models go to NVIDIA with the NIM key and the prefix dropped", async () => {
  const seen = [];
  await handle(chatReq({ ...hello, model: "nim/nvidia/nemotron-3.5-super-vl-120b-a12b" }), ENV, { store: memoryStore(), fetch: fakeUpstream(200, seen), now: NOW });
  assert.match(seen[0].url, /integrate\.api\.nvidia\.com/);
  assert.equal(seen[0].init.headers.Authorization, "Bearer test-nim");
  assert.equal(JSON.parse(seen[0].init.body).model, "nvidia/nemotron-3.5-super-vl-120b-a12b");
  assert.deepEqual(route("x/y:free"), { upstream: "openrouter", model: "x/y:free" });
});

test("a model that is not offered is refused before anything is counted or sent", async () => {
  const seen = [];
  const store = memoryStore();
  const res = await handle(chatReq({ ...hello, model: "openai/gpt-4o" }), ENV, { store, fetch: fakeUpstream(200, seen), now: NOW });
  assert.equal(res.status, 400);
  assert.equal(seen.length, 0);
  assert.equal(await store.get("pool:2026-12-03", NOW), 0);
  assert.deepEqual(candidates("openai/gpt-4o", settings(ENV)), []);
});

test("one shared pool, first come first served: the fourth request of the day is turned away for everyone", async () => {
  const store = memoryStore();
  const opts = { store, fetch: fakeUpstream(200), now: NOW };
  for (let i = 0; i < 3; i++) {
    const ip = `198.51.100.${i}`;
    assert.equal((await handle(chatReq(hello, { "x-forwarded-for": ip }), ENV, opts)).status, 200);
  }
  const late = await handle(chatReq(hello, { "x-forwarded-for": "198.51.100.200" }), ENV, opts);
  assert.equal(late.status, 429);
  assert.equal((await late.json()).error.message, POOL_EMPTY);
  // The pool refills the next UTC day.
  const tomorrow = await handle(chatReq(hello), ENV, { ...opts, now: NOW + 86400000 });
  assert.equal(tomorrow.status, 200);
});

test("the flood guard slows one address down without a per-phone quota", async () => {
  const env = { ...ENV, FREE_DAILY_REQUESTS: "1000", FREE_IP_PER_MINUTE: "2" };
  const opts = { store: memoryStore(), fetch: fakeUpstream(200), now: NOW };
  assert.equal((await handle(chatReq(hello), env, opts)).status, 200);
  assert.equal((await handle(chatReq(hello), env, opts)).status, 200);
  assert.equal((await handle(chatReq(hello), env, opts)).status, 429);
  // A minute later the same address is fine again.
  assert.equal((await handle(chatReq(hello), env, { ...opts, now: NOW + 61000 })).status, 200);
});

test("a busy model falls through to the next one; upstream words never come back", async () => {
  const seen = [];
  let n = 0;
  const res = await handle(chatReq(hello), ENV, { store: memoryStore(), fetch: fakeUpstream(() => (n++ === 0 ? 429 : 200), seen), now: NOW });
  assert.equal(res.status, 200);
  assert.equal(seen.length, 2);
  const refused = await handle(chatReq(hello), ENV, {
    store: memoryStore(),
    fetch: async () => new Response('{"error":{"message":"account acct_123 has no credit"}}', { status: 400 }),
    now: NOW,
  });
  assert.equal(refused.status, 502);
  assert.ok(!(await refused.text()).includes("acct_123"));
});

test("max_tokens is capped and only chat fields are forwarded", () => {
  const cfg = settings({ ...ENV, FREE_MAX_TOKENS: "500" });
  const out = cleanChat({ messages: [], max_tokens: 99999, user: "someone@example.com", tools: [], stream: true }, "m:free", cfg);
  assert.equal(out.max_tokens, 500);
  assert.equal(out.user, undefined);
  assert.deepEqual(out.tools, []);
  assert.equal(out.stream, true);
});

test("paused, too large and not JSON are plain refusals", async () => {
  const opts = { store: memoryStore(), fetch: fakeUpstream(200), now: NOW };
  assert.equal((await handle(chatReq(hello), { ...ENV, FREE_PAUSED: "1" }, opts)).status, 503);
  assert.equal((await handle(chatReq({ ...hello, messages: [{ role: "user", content: "x".repeat(500) }] }), { ...ENV, FREE_MAX_BODY_BYTES: "100" }, opts)).status, 413);
  const bad = new Request("https://relay.example/v1/chat/completions", { method: "POST", body: "not json" });
  assert.equal((await handle(bad, ENV, opts)).status, 400);
});

test("with no keys set the relay offers nothing and sends nothing", async () => {
  const seen = [];
  const res = await handle(chatReq(hello), {}, { store: memoryStore(), fetch: fakeUpstream(200, seen), now: NOW });
  assert.equal(res.status, 400);
  assert.equal(seen.length, 0);
});

test("the Vercel path prefix /api is accepted", async () => {
  const res = await handle(new Request("https://relay.example/api/v1/models"), ENV, { store: memoryStore() });
  assert.equal(res.status, 200);
});

// ---------------------------------------------------------------------------
// Caelza Plus / Pro (lib/paid.mjs + lib/billing/whop.mjs): a fake Whop, a fake
// OpenRouter that reports `usage.cost`, and a store that records every key it
// is handed, so we can prove a license key never lands in it.
// ---------------------------------------------------------------------------

const PAID_ENV = {
  ...ENV,
  WHOP_API_KEY: "test-whop",
  WHOP_PLAN_PLUS: "plan_plus,plan_plus_yearly",
  WHOP_PLAN_PRO: "plan_pro",
  WHOP_WEBHOOK_SECRET: "ws_test_secret",
  WHOP_PACK_PLANS: "plan_small:small,plan_medium:5.5,plan_large:large",
};
const PLUS_KEY = "PLUS-AAAA-BBBB-CCCC";
const PRO_KEY = "PRO-DDDD-EEEE-FFFF";
const TRIAL_KEY = "TRIAL-GGGG-HHHH";
const GONE_KEY = "GONE-IIII-JJJJ";
const LATE_KEY = "LATE-KKKK-LLLL";

function membership(key, over = {}) {
  return {
    id: `mem_${key.slice(0, 4).toLowerCase()}`,
    status: "active",
    user_id: `user_${key.slice(0, 4).toLowerCase()}`,
    variant_id: "plan_plus",
    license_key: key,
    current_period_start: "2026-12-01T00:00:00.000Z",
    current_period_end: "2027-01-01T00:00:00.000Z",
    metadata: {},
    ...over,
  };
}

const MEMBERSHIPS = {
  [PLUS_KEY]: membership(PLUS_KEY),
  [PRO_KEY]: membership(PRO_KEY, { variant_id: "plan_pro" }),
  [TRIAL_KEY]: membership(TRIAL_KEY, { status: "trialing", current_period_start: "2026-12-02T00:00:00.000Z", current_period_end: "2026-12-05T00:00:00.000Z" }),
  [GONE_KEY]: membership(GONE_KEY, { status: "canceled" }),
  [LATE_KEY]: membership(LATE_KEY, { status: "past_due" }),
};

function fakeWhop(calls = [], table = MEMBERSHIPS) {
  return {
    configured: true,
    async membershipByLicenseKey(k) {
      calls.push(k);
      if (k === "WHOP-IS-DOWN") throw new Error("down");
      const m = table[k];
      return m ? { found: true, membership: m } : { found: false };
    },
  };
}

/** A memoryStore that remembers every key and value it was given. */
function recordingStore() {
  const inner = memoryStore();
  const seen = [];
  const wrap = {};
  for (const [name, fn] of Object.entries(inner)) {
    wrap[name] = (...args) => {
      seen.push(JSON.stringify(args.filter((a) => typeof a !== "number")));
      return fn(...args);
    };
  }
  wrap.seen = seen;
  return wrap;
}

/** OpenRouter as the paid side sees it: an answer with `usage.cost`, streamed or not. */
function fakeOpenRouter(cost = 0.002, seen = [], status = 200) {
  return async (url, init) => {
    seen.push({ url, init });
    const s = typeof status === "function" ? status(url, init) : status;
    const body = JSON.parse(init.body);
    if (s !== 200) return new Response('{"error":{"message":"acct_999 busy"}}', { status: s });
    if (body.stream) {
      const chunks = [
        `data: ${JSON.stringify({ choices: [{ delta: { content: "hel" } }] })}\n\n`,
        `: OPENROUTER PROCESSING\n\ndata: ${JSON.stringify({ choices: [{ delta: { content: "lo" } }] })}\n\n`,
        cost === null ? "" : `data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 10, completion_tokens: 2, cost } })}\n\n`,
        "data: [DONE]\n\n",
      ];
      const enc = new TextEncoder();
      const stream = new ReadableStream({
        start(c) {
          // Split one chunk mid-line to prove the parser buffers across reads.
          const all = chunks.join("");
          const cut = Math.floor(all.length / 2) + 3;
          c.enqueue(enc.encode(all.slice(0, cut)));
          c.enqueue(enc.encode(all.slice(cut)));
          c.close();
        },
      });
      return new Response(stream, { status: 200, headers: { "content-type": "text/event-stream" } });
    }
    const usage = cost === null ? { prompt_tokens: 10 } : { prompt_tokens: 10, completion_tokens: 2, cost };
    return new Response(JSON.stringify({ choices: [{ message: { role: "assistant", content: "hi" } }], usage }), { status: 200, headers: { "content-type": "application/json" } });
  };
}

function paidReq(key, body = { model: "auto", messages: [{ role: "user", content: "hello" }] }, extra = {}) {
  const headers = { "Content-Type": "application/json", "x-forwarded-for": "203.0.113.9", "X-Caelza-Device": "phone-1", ...extra };
  if (key) headers.Authorization = `Bearer ${key}`;
  return new Request("https://relay.example/v1/chat/completions", { method: "POST", headers, body: JSON.stringify(body) });
}

function meReq(key) {
  const headers = key ? { Authorization: `Bearer ${key}` } : {};
  return new Request("https://relay.example/v1/me", { headers });
}

function paidOpts(over = {}) {
  return { store: memoryStore(), fetch: fakeOpenRouter(), whop: fakeWhop(), now: NOW, ...over };
}

async function me(key, opts, env = PAID_ENV) {
  const res = await handle(meReq(key), env, opts);
  return { status: res.status, body: await res.json() };
}

test("paid: a valid Plus key chats on a Plus model with ER's OpenRouter key, and the real cost is charged", async () => {
  const seen = [];
  const opts = paidOpts({ fetch: fakeOpenRouter(0.0025, seen) });
  const res = await handle(paidReq(PLUS_KEY, { model: "anthropic/claude-haiku-5.5", max_tokens: 99999, messages: [{ role: "user", content: "hi" }] }), PAID_ENV, opts);
  assert.equal(res.status, 200);
  assert.equal((await res.json()).choices[0].message.content, "hi");
  assert.equal(seen.length, 1);
  assert.match(seen[0].url, /openrouter\.ai\/api\/v1\/chat\/completions$/);
  assert.equal(seen[0].init.headers.Authorization, "Bearer test-openrouter");
  assert.equal(seen[0].init.headers["X-Title"], "Caelza Plus");
  assert.ok(!JSON.stringify(seen[0].init).includes(PLUS_KEY));
  const sent = JSON.parse(seen[0].init.body);
  assert.deepEqual(sent.usage, { include: true });
  assert.equal(sent.model, "anthropic/claude-haiku-5.5");
  assert.equal(sent.max_tokens, 4096);
  const m = await me(PLUS_KEY, opts);
  assert.equal(m.status, 200);
  assert.equal(m.body.tier, "plus");
  assert.equal(m.body.active, true);
  assert.equal(m.body.credits.plan, 4);
  assert.equal(m.body.credits.used, 0.0025);
  assert.equal(m.body.credits.left, 3.9975);
  assert.equal(m.body.renews, "2027-01-01T00:00:00.000Z");
  assert.ok(m.body.models.includes("anthropic/claude-haiku-5.5"));
});

test("paid: an unknown key, a mem_ id, and a key that doesn't match the membership are all refused", async () => {
  const calls = [];
  const opts = paidOpts({ whop: fakeWhop(calls) });
  const bad = await handle(paidReq("NOPE-0000-0000"), PAID_ENV, opts);
  assert.equal(bad.status, 401);
  const text = await bad.text();
  assert.match(text, /wasn't recognised/);
  assert.ok(!text.includes("NOPE-0000-0000"), "the key is never echoed");
  // A wrong key is remembered for a minute: Whop isn't asked again.
  await handle(paidReq("NOPE-0000-0000"), PAID_ENV, opts);
  assert.equal(calls.length, 1);
  // A membership id is not a login (Whop's lookup would accept it).
  assert.equal((await handle(paidReq("mem_plus"), PAID_ENV, opts)).status, 401);
  assert.equal(calls.length, 1);
  // Whop answered with a membership whose key isn't the one sent.
  const odd = fakeWhop([], { "SOME-KEY": membership("OTHER-KEY") });
  assert.equal((await handle(paidReq("SOME-KEY"), PAID_ENV, paidOpts({ whop: odd }))).status, 401);
  // Whop down: "try again", not "your key is wrong".
  assert.equal((await handle(paidReq("WHOP-IS-DOWN"), PAID_ENV, opts)).status, 503);
});

test("paid: a canceled or past-due key is refused in plain words; /v1/me still shows the plan", async () => {
  const opts = paidOpts();
  const gone = await handle(paidReq(GONE_KEY), PAID_ENV, opts);
  assert.equal(gone.status, 403);
  assert.match((await gone.json()).error.message, /isn't active anymore/);
  const late = await handle(paidReq(LATE_KEY), PAID_ENV, opts);
  assert.equal(late.status, 403);
  assert.match((await late.json()).error.message, /didn't go through/);
  const m = await me(GONE_KEY, opts);
  assert.equal(m.status, 200);
  assert.equal(m.body.active, false);
  assert.equal(m.body.status, "canceled");
  // A key for some other Whop product of ours is not a Caelza plan.
  const other = fakeWhop([], { "OTHER-PROD": membership("OTHER-PROD", { variant_id: "plan_something_else" }) });
  assert.equal((await handle(paidReq("OTHER-PROD"), PAID_ENV, paidOpts({ whop: other }))).status, 403);
});

test("paid: Whop is asked once per ~10 minutes per key, and never sees a key in the store", async () => {
  const calls = [];
  const store = recordingStore();
  const opts = paidOpts({ whop: fakeWhop(calls), store });
  for (let i = 0; i < 3; i++) assert.equal((await handle(paidReq(PLUS_KEY), PAID_ENV, opts)).status, 200);
  assert.equal(calls.length, 1);
  assert.equal((await handle(paidReq(PLUS_KEY), PAID_ENV, { ...opts, now: NOW + 11 * 60000 })).status, 200);
  assert.equal(calls.length, 2);
  for (const s of store.seen) assert.ok(!s.includes(PLUS_KEY), `store saw the key: ${s}`);
  assert.ok(store.seen.some((s) => /paid:lic:[0-9a-f]{64}/.test(s)), "store keys use the SHA-256");
});

test("paid: a trial gets $0.50, then a plain 402 (no switch to free)", async () => {
  const seen = [];
  const opts = paidOpts({ fetch: fakeOpenRouter(0.6, seen) });
  const m0 = await me(TRIAL_KEY, opts);
  assert.equal(m0.body.status, "trialing");
  assert.equal(m0.body.credits.plan, 0.5);
  assert.equal((await handle(paidReq(TRIAL_KEY), PAID_ENV, opts)).status, 200);
  const out = await handle(paidReq(TRIAL_KEY), PAID_ENV, opts);
  assert.equal(out.status, 402);
  const err = (await out.json()).error;
  assert.equal(err.code, "out_of_credits");
  assert.match(err.message, /trial's credits/);
  assert.equal(seen.length, 1, "nothing was sent upstream for the refused one");
  // The trial allowance is overridable.
  const m1 = await me(TRIAL_KEY, paidOpts(), { ...PAID_ENV, TRIAL_CREDITS: "1.25" });
  assert.equal(m1.body.credits.plan, 1.25);
});

test("paid: out of plan credits is a 402 with the refill date; a credit pack carries on, then runs out too", async () => {
  const store = memoryStore();
  const opts = paidOpts({ store, fetch: fakeOpenRouter(2.5) });
  assert.equal((await handle(paidReq(PLUS_KEY), PAID_ENV, opts)).status, 200); // $2.50 of $4
  assert.equal((await handle(paidReq(PLUS_KEY), PAID_ENV, opts)).status, 200); // $1.50 left, $1.00 overage
  const out = await handle(paidReq(PLUS_KEY), PAID_ENV, opts);
  assert.equal(out.status, 402);
  assert.equal(
    (await out.json()).error.message,
    "You've used this month's credits. They refill on January 1, 2027. Grab a credit pack or pick another model.",
  );
  // A Large pack ($12) arrives through the webhook for the same Whop user.
  const hook = await signedWebhook({ type: "payment.succeeded", data: { id: "pay_1", variant_id: "plan_large", user: { id: "user_plus" } } });
  assert.equal((await handle(hook, PAID_ENV, opts)).status, 200);
  let m = await me(PLUS_KEY, opts);
  assert.equal(m.body.credits.left, 0);
  assert.equal(m.body.credits.pack, 12);
  assert.equal((await handle(paidReq(PLUS_KEY), PAID_ENV, opts)).status, 200);
  m = await me(PLUS_KEY, opts);
  assert.equal(m.body.credits.pack, 9.5, "pack spent only after plan credits");
  // A new billing period refills the plan; the pack stays.
  const renewed = fakeWhop([], { [PLUS_KEY]: membership(PLUS_KEY, { current_period_start: "2027-01-01T00:00:00.000Z", current_period_end: "2027-02-01T00:00:00.000Z" }) });
  const later = { ...opts, whop: renewed, now: Date.UTC(2027, 0, 2) };
  m = await me(PLUS_KEY, later);
  assert.equal(m.body.credits.left, 4);
  assert.equal(m.body.credits.pack, 9.5);
});

test("paid: without Whop's billing period the credits follow the calendar month", async () => {
  const flat = fakeWhop([], { [PLUS_KEY]: membership(PLUS_KEY, { current_period_start: null, current_period_end: null }) });
  const m = await me(PLUS_KEY, paidOpts({ whop: flat }));
  assert.equal(m.body.period_start, "2026-12-01T00:00:00.000Z");
  assert.equal(m.body.renews, "2027-01-01T00:00:00.000Z");
});

test("paid: one key works on up to 3 devices; a 4th is refused; no device header is refused", async () => {
  const opts = paidOpts();
  for (const d of ["phone-1", "tablet", "laptop", "phone-1"]) {
    assert.equal((await handle(paidReq(PLUS_KEY, undefined, { "X-Caelza-Device": d }), PAID_ENV, opts)).status, 200, d);
  }
  const fourth = await handle(paidReq(PLUS_KEY, undefined, { "X-Caelza-Device": "friend's phone" }), PAID_ENV, opts);
  assert.equal(fourth.status, 403);
  assert.equal((await fourth.json()).error.code, "device_limit");
  const none = await handle(paidReq(PLUS_KEY, undefined, { "X-Caelza-Device": "" }), PAID_ENV, opts);
  assert.equal(none.status, 400);
  // Another key has its own 3.
  assert.equal((await handle(paidReq(PRO_KEY, undefined, { "X-Caelza-Device": "friend's phone" }), PAID_ENV, opts)).status, 200);
});

test("paid: every credit key can use Everyday, Balanced and Flagship; free models stay free", async () => {
  const opts = paidOpts();
  const sonnet = { model: "anthropic/claude-sonnet-5.5", messages: [{ role: "user", content: "hi" }] };
  assert.equal((await handle(paidReq(PLUS_KEY, sonnet), PAID_ENV, opts)).status, 200);
  assert.equal((await handle(paidReq(PRO_KEY, sonnet), PAID_ENV, opts)).status, 200);
  const grok = { model: "x-ai/grok-4.7", messages: [{ role: "user", content: "hi" }] };
  assert.equal((await handle(paidReq(PLUS_KEY, grok), PAID_ENV, opts)).status, 200);
  const free = { model: "meta-llama/llama-3.3-70b-instruct:free", messages: [{ role: "user", content: "hi" }] };
  assert.equal((await handle(paidReq(PLUS_KEY, free), PAID_ENV, opts)).status, 403);

  const list = async (key) => (await (await handle(new Request("https://relay.example/v1/models", { headers: { Authorization: `Bearer ${key}` } }), PAID_ENV, opts)).json()).data.map((m) => m.id);
  const plusIds = await list(PLUS_KEY);
  const proIds = await list(PRO_KEY);
  assert.equal(plusIds[0], "auto");
  for (const id of ["deepseek/deepseek-v4.1-flash", "anthropic/claude-haiku-5.5", "openai/gpt-6-luna", "anthropic/claude-sonnet-5.5", "x-ai/grok-4.7", "openai/gpt-6.1-sol"]) {
    assert.ok(plusIds.includes(id), id);
    assert.ok(proIds.includes(id), id);
  }
  for (const id of ["openai/gpt-6.3-astra", "google/gemini-4-argon"]) assert.ok(!proIds.includes(id), id);
  const env = { ...PAID_ENV, PLUS_MODELS: "x/one,x/two", PRO_MAX_TOKENS: "777" };
  assert.deepEqual(await (async () => (await (await handle(new Request("https://relay.example/v1/models", { headers: { Authorization: `Bearer ${PLUS_KEY}` } }), env, opts)).json()).data.map((m) => m.id))(), ["auto", "x/one", "x/two"]);
  const seen = [];
  await handle(paidReq(PRO_KEY, { model: "x/one", max_tokens: 5000, messages: [{ role: "user", content: "hi" }] }), env, { ...opts, fetch: fakeOpenRouter(0.001, seen) });
  assert.equal(JSON.parse(seen[0].init.body).max_tokens, 777);
});

test("paid: auto falls through a busy model; upstream words never come back", async () => {
  const seen = [];
  let n = 0;
  const opts = paidOpts({ fetch: fakeOpenRouter(0.001, seen, () => (n++ === 0 ? 429 : 200)) });
  assert.equal((await handle(paidReq(PLUS_KEY), PAID_ENV, opts)).status, 200);
  assert.equal(seen.length, 2);
  const refused = await handle(paidReq(PLUS_KEY), PAID_ENV, { ...opts, fetch: fakeOpenRouter(0.001, [], 402) });
  assert.equal(refused.status, 502);
  assert.ok(!(await refused.text()).includes("acct_999"));
});

test("paid: a streamed answer passes through byte for byte and its final usage chunk is charged", async () => {
  const opts = paidOpts({ fetch: fakeOpenRouter(0.0123) });
  const res = await handle(paidReq(PRO_KEY, { model: "anthropic/claude-sonnet-5.5", stream: true, messages: [{ role: "user", content: "hi" }] }), PAID_ENV, opts);
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type"), /event-stream/);
  const text = await res.text();
  assert.match(text, /"content":"hel"/);
  assert.match(text, /"cost":0.0123/);
  assert.ok(text.trimEnd().endsWith("data: [DONE]"));
  const m = await me(PRO_KEY, opts);
  assert.equal(m.body.credits.used, 0.0123);
  assert.equal(m.body.credits.left, 11.9877);
});

test("paid: an answer without usage.cost is charged the small fallback, streamed or not", async () => {
  const opts = paidOpts({ fetch: fakeOpenRouter(null) });
  await (await handle(paidReq(PLUS_KEY, { model: "auto", stream: true, messages: [{ role: "user", content: "hi" }] }), PAID_ENV, opts)).text();
  await (await handle(paidReq(PLUS_KEY), PAID_ENV, opts)).text();
  assert.equal((await me(PLUS_KEY, opts)).body.credits.used, 0.02);
});

test("paid: the per-key burst limit", async () => {
  const env = { ...PAID_ENV, PAID_PER_MINUTE: "2" };
  const opts = paidOpts();
  assert.equal((await handle(paidReq(PLUS_KEY), env, opts)).status, 200);
  assert.equal((await handle(paidReq(PLUS_KEY), env, opts)).status, 200);
  assert.equal((await handle(paidReq(PLUS_KEY), env, opts)).status, 429);
  assert.equal((await handle(paidReq(PLUS_KEY), env, { ...opts, now: NOW + 61000 })).status, 200);
});

test("paid: /v1/me needs a key, and says so when paid plans aren't switched on", async () => {
  assert.equal((await me("", paidOpts())).status, 401);
  assert.equal((await me(PLUS_KEY, paidOpts(), ENV)).status, 503);
});

test("free path unchanged: no bearer goes to Caelza Free even with paid plans on; a bearer with paid off is ignored", async () => {
  const seen = [];
  const calls = [];
  const opts = { store: memoryStore(), fetch: fakeUpstream(200, seen), whop: fakeWhop(calls), now: NOW };
  const res = await handle(chatReq(hello), PAID_ENV, opts);
  assert.equal(res.status, 200);
  assert.match(JSON.parse(seen[0].init.body).model, /:free$/);
  assert.equal(seen[0].init.headers["X-Title"], "Caelza Free");
  assert.equal(calls.length, 0, "Whop isn't asked about free chats");
  const freeList = (await (await handle(new Request("https://relay.example/v1/models"), PAID_ENV, opts)).json()).data.map((m) => m.id);
  assert.ok(freeList.slice(1).every((id) => id.endsWith(":free") || id.startsWith("nim/")));
  // With no Whop key set, a bearer is ignored and it's Caelza Free (the older test above).
  assert.equal((await handle(chatReq(hello, { Authorization: `Bearer ${PLUS_KEY}` }), ENV, opts)).status, 200);
  assert.equal(calls.length, 0);
});

// --- webhooks -------------------------------------------------------------

async function signedWebhook(event, { secret = PAID_ENV.WHOP_WEBHOOK_SECRET, id = `msg_${Math.random().toString(36).slice(2)}`, ts = Math.floor(NOW / 1000) } = {}) {
  const body = JSON.stringify({ api_version: "v1", timestamp: new Date(NOW).toISOString(), id, ...event });
  const sig = await signWebhook(secret, id, String(ts), body);
  return new Request("https://relay.example/v1/whop/webhook", {
    method: "POST",
    headers: { "content-type": "application/json", "webhook-id": id, "webhook-timestamp": String(ts), "webhook-signature": sig },
    body,
  });
}

test("webhook: our signing matches Whop's documented example exactly", async () => {
  const sig = await signWebhook(
    "ws_0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
    "msg_bQPHmO2eBnHYtWWuxAN9K3Xd",
    "1786381404",
    '{"id":"msg_bQPHmO2eBnHYtWWuxAN9K3Xd","type":"payment.succeeded","api_version":"v1"}',
  );
  assert.equal(sig, "v1,046B11XXOpx7zrQSTM+XYW8FwYZ+NqHCuvMDAF5Wr/A=");
});

test("webhook: a pack payment adds credits once per payment id; a bad or stale signature adds nothing", async () => {
  const store = memoryStore();
  const opts = paidOpts({ store });
  const pay = { type: "payment.succeeded", data: { id: "pay_abc", variant_id: "plan_medium", user: { id: "user_plus" }, status: "paid" } };
  const ok = await handle(await signedWebhook(pay), PAID_ENV, opts);
  assert.equal(ok.status, 200);
  assert.equal((await ok.json()).credited, 5.5);
  // Whop delivers at least once: the same payment again changes nothing.
  const again = await handle(await signedWebhook(pay), PAID_ENV, opts);
  assert.equal((await again.json()).duplicate, true);
  assert.equal((await me(PLUS_KEY, opts)).body.credits.pack, 5.5);

  const forged = await handle(await signedWebhook({ ...pay, data: { ...pay.data, id: "pay_forged" } }, { secret: "ws_wrong" }), PAID_ENV, opts);
  assert.equal(forged.status, 401);
  const stale = await handle(await signedWebhook({ ...pay, data: { ...pay.data, id: "pay_old" } }, { ts: Math.floor(NOW / 1000) - 600 }), PAID_ENV, opts);
  assert.equal(stale.status, 401);
  const unsigned = new Request("https://relay.example/v1/whop/webhook", { method: "POST", body: JSON.stringify(pay) });
  assert.equal((await handle(unsigned, PAID_ENV, opts)).status, 401);
  assert.equal((await me(PLUS_KEY, opts)).body.credits.pack, 5.5);

  // A subscription payment (not a pack plan) is acknowledged and ignored.
  const sub = await handle(await signedWebhook({ type: "payment.succeeded", data: { id: "pay_sub", variant_id: "plan_plus", user: { id: "user_plus" } } }), PAID_ENV, opts);
  assert.equal((await sub.json()).ignored, "not_a_pack");
  // No secret set: the route is closed.
  const { WHOP_WEBHOOK_SECRET, ...noSecret } = PAID_ENV;
  assert.equal((await handle(await signedWebhook(pay), noSecret, opts)).status, 503);
});

function refundEvent(type, { refund = "rf_1", payment = "pay_r1", plan = "plan_large", user = "user_plus", status = "succeeded" } = {}) {
  return {
    type,
    data: { id: refund, amount: 20, currency: "usd", status, payment: { id: payment, plan: { id: plan }, user: { id: user }, membership: { id: "mem_x", status: "active" } } },
  };
}

test("webhook: a refunded pack takes its credits back once, even when refund.created and refund.updated both arrive", async () => {
  const store = memoryStore();
  const opts = paidOpts({ store });
  const pay = { type: "payment.succeeded", data: { id: "pay_r1", variant_id: "plan_large", user: { id: "user_plus" } } };
  await handle(await signedWebhook(pay), PAID_ENV, opts);
  await handle(await signedWebhook({ ...pay, data: { ...pay.data, id: "pay_r2", variant_id: "plan_small" } }), PAID_ENV, opts);
  assert.equal((await me(PLUS_KEY, opts)).body.credits.pack, 14.5);
  // Pending first: nothing yet.
  const pending = await handle(await signedWebhook(refundEvent("refund.created", { status: "pending" })), PAID_ENV, opts);
  assert.equal((await pending.json()).ignored, "refund_not_final");
  assert.equal((await me(PLUS_KEY, opts)).body.credits.pack, 14.5);
  const done = await handle(await signedWebhook(refundEvent("refund.updated")), PAID_ENV, opts);
  assert.equal((await done.json()).refunded, 12);
  assert.equal((await me(PLUS_KEY, opts)).body.credits.pack, 2.5);
  // The same refund again, or a second refund object for the same payment: nothing more.
  assert.equal((await (await handle(await signedWebhook(refundEvent("refund.created")), PAID_ENV, opts)).json()).duplicate, true);
  assert.equal((await (await handle(await signedWebhook(refundEvent("refund.updated", { refund: "rf_2" })), PAID_ENV, opts)).json()).duplicate, true);
  assert.equal((await me(PLUS_KEY, opts)).body.credits.pack, 2.5);
  // A subscription refund isn't a pack.
  const sub = await handle(await signedWebhook(refundEvent("refund.created", { payment: "pay_sub", plan: "plan_plus" })), PAID_ENV, opts);
  assert.equal((await sub.json()).ignored, "not_a_pack");
  // A forged refund does nothing.
  const forged = await handle(await signedWebhook(refundEvent("refund.created", { payment: "pay_r2" }), { secret: "ws_wrong" }), PAID_ENV, opts);
  assert.equal(forged.status, 401);
  assert.equal((await me(PLUS_KEY, opts)).body.credits.pack, 2.5);
});

test("webhook: a refund clamps at 0 when the pack was already spent, and a refund that beats its payment blocks the credit", async () => {
  const store = memoryStore();
  const opts = paidOpts({ store, fetch: fakeOpenRouter(5) });
  await handle(await signedWebhook({ type: "payment.succeeded", data: { id: "pay_s", variant_id: "plan_medium", user: { id: "user_plus" } } }), PAID_ENV, opts);
  await handle(paidReq(PLUS_KEY), PAID_ENV, opts); // $4 plan + $1 of the $5.50 pack
  assert.equal((await me(PLUS_KEY, opts)).body.credits.pack, 4.5);
  const r = await handle(await signedWebhook(refundEvent("refund.created", { payment: "pay_s", plan: "plan_medium" })), PAID_ENV, opts);
  assert.equal((await r.json()).refunded, 4.5);
  assert.equal((await me(PLUS_KEY, opts)).body.credits.pack, 0);
  // Out of order: the refund first, then the payment it refunds.
  const early = await handle(await signedWebhook(refundEvent("refund.created", { payment: "pay_late", plan: "plan_small" })), PAID_ENV, opts);
  assert.equal((await early.json()).refunded, 0);
  const late = await handle(await signedWebhook({ type: "payment.succeeded", data: { id: "pay_late", variant_id: "plan_small", user: { id: "user_plus" } } }), PAID_ENV, opts);
  assert.equal((await late.json()).duplicate, true);
  assert.equal((await me(PLUS_KEY, opts)).body.credits.pack, 0);
});

const whopRefund = (type, refund, payment, amount, total, plan = "plan_large", status = "succeeded") => ({
  type,
  data: { id: refund, amount, currency: "usd", status, payment: { id: payment, total, plan: { id: plan }, user: { id: "user_plus" } } },
});
const whopPay = (id, plan = "plan_large") => ({ type: "payment.succeeded", data: { id, variant_id: plan, user: { id: "user_plus" } } });
const hookJson = async (ev, opts) => (await handle(await signedWebhook(ev), PAID_ENV, opts)).json();

test("whop partial refunds: each takes its share of the pack; refunds add up; a full refund after a partial takes the rest; each refund id counts once", async () => {
  const opts = paidOpts({ store: memoryStore() });
  await hookJson(whopPay("pay_p"), opts); // $12 of credits, paid $20
  await hookJson(whopPay("pay_o", "plan_small"), opts); // $2.50 elsewhere, so nothing clamps
  assert.equal((await me(PLUS_KEY, opts)).body.credits.pack, 14.5);
  // $5 of $20 back: a quarter of the pack.
  assert.equal((await hookJson(whopRefund("refund.created", "rf_a", "pay_p", 5, 20), opts)).refunded, 3);
  // refund.updated for the same refund, and a repeat delivery: counted once.
  assert.equal((await hookJson(whopRefund("refund.updated", "rf_a", "pay_p", 5, 20), opts)).duplicate, true);
  assert.equal((await hookJson(whopRefund("refund.created", "rf_a", "pay_p", 5, 20), opts)).duplicate, true);
  assert.equal((await me(PLUS_KEY, opts)).body.credits.pack, 11.5);
  // A second partial adds up: half refunded, half the pack gone.
  assert.equal((await hookJson(whopRefund("refund.created", "rf_b", "pay_p", 5, 20), opts)).refunded, 3);
  assert.equal((await me(PLUS_KEY, opts)).body.credits.pack, 8.5);
  // The rest refunded: the rest of the pack, and never more than the pack.
  assert.equal((await hookJson(whopRefund("refund.updated", "rf_c", "pay_p", 10, 20), opts)).refunded, 6);
  assert.equal((await me(PLUS_KEY, opts)).body.credits.pack, 2.5);
  assert.equal((await hookJson(whopRefund("refund.created", "rf_d", "pay_p", 20, 20), opts)).duplicate, true);
  assert.equal((await me(PLUS_KEY, opts)).body.credits.pack, 2.5);
  // Rounded down to the micro-dollar: $1 of $7 on the $5.50 pack is $0.785714.
  await hookJson(whopPay("pay_m", "plan_medium"), opts);
  assert.equal((await hookJson(whopRefund("refund.created", "rf_m", "pay_m", 1, 7, "plan_medium"), opts)).refunded, 0.785714);
  // The current API's Money objects work too.
  await hookJson(whopPay("pay_q"), opts);
  assert.equal((await hookJson(whopRefund("refund.created", "rf_q", "pay_q", { amount: "10.00", currency: "usd" }, { amount: "20.00", currency: "usd" }), opts)).refunded, 6);
});

test("whop partial refunds: without a payment total the whole pack goes; spent credits clamp at 0 but the target still counts", async () => {
  const opts = paidOpts({ store: memoryStore(), fetch: fakeOpenRouter(9) });
  await hookJson(whopPay("pay_n", "plan_medium"), opts);
  assert.equal((await hookJson(whopRefund("refund.created", "rf_n", "pay_n", 1, null, "plan_medium"), opts)).refunded, 5.5);
  assert.equal((await me(PLUS_KEY, opts)).body.credits.pack, 0);

  await hookJson(whopPay("pay_c", "plan_medium"), opts); // $5.50, paid $10
  await handle(paidReq(PLUS_KEY), PAID_ENV, opts); // $4 plan + $5 of the pack
  assert.equal((await me(PLUS_KEY, opts)).body.credits.pack, 0.5);
  // Half refunded: $2.75 owed, only $0.50 left to take.
  assert.equal((await hookJson(whopRefund("refund.created", "rf_c1", "pay_c", 5, 10, "plan_medium"), opts)).refunded, 0.5);
  assert.equal((await me(PLUS_KEY, opts)).body.credits.pack, 0);
  // A new pack, then the other half refunded: only the second $2.75, not the first one again.
  await hookJson(whopPay("pay_c2", "plan_medium"), opts);
  assert.equal((await hookJson(whopRefund("refund.created", "rf_c2", "pay_c", 5, 10, "plan_medium"), opts)).refunded, 2.75);
  assert.equal((await me(PLUS_KEY, opts)).body.credits.pack, 2.75);
});

test("whop refunds before the payment: a partial refund credits only the rest when the payment lands; a full one blocks it", async () => {
  const opts = paidOpts({ store: memoryStore() });
  assert.equal((await hookJson(whopRefund("refund.created", "rf_e", "pay_e", 5, 20), opts)).refunded, 0);
  assert.equal((await hookJson(whopRefund("refund.updated", "rf_e", "pay_e", 5, 20), opts)).duplicate, true);
  const late = await hookJson(whopPay("pay_e"), opts);
  assert.equal(late.credited, 9);
  assert.equal((await hookJson(whopPay("pay_e"), opts)).duplicate, true);
  assert.equal((await me(PLUS_KEY, opts)).body.credits.pack, 9);
  // Then the rest refunded: the remaining $9.
  assert.equal((await hookJson(whopRefund("refund.created", "rf_e2", "pay_e", 15, 20), opts)).refunded, 9);
  assert.equal((await me(PLUS_KEY, opts)).body.credits.pack, 0);
  // Two partials before the payment add up too.
  await hookJson(whopRefund("refund.created", "rf_f1", "pay_f", 5, 20), opts);
  await hookJson(whopRefund("refund.created", "rf_f2", "pay_f", 5, 20), opts);
  assert.equal((await hookJson(whopPay("pay_f"), opts)).credited, 6);
  // A full refund first: nothing is credited.
  await hookJson(whopRefund("refund.created", "rf_g", "pay_g", 20, 20), opts);
  assert.equal((await hookJson(whopPay("pay_g"), opts)).duplicate, true);
  assert.equal((await me(PLUS_KEY, opts)).body.credits.pack, 6);
});

test("webhook: a membership going invalid clears its cache, so the next message is refused right away", async () => {
  const table = { [PLUS_KEY]: membership(PLUS_KEY) };
  const calls = [];
  const opts = paidOpts({ whop: fakeWhop(calls, table) });
  assert.equal((await handle(paidReq(PLUS_KEY), PAID_ENV, opts)).status, 200);
  table[PLUS_KEY] = membership(PLUS_KEY, { status: "canceled" });
  // Still cached: Whop hasn't told us yet.
  assert.equal((await handle(paidReq(PLUS_KEY), PAID_ENV, opts)).status, 200);
  const hook = await signedWebhook({ type: "membership.updated", data: { id: table[PLUS_KEY].id, status: "canceled", license_key: null } });
  const res = await handle(hook, PAID_ENV, opts);
  assert.equal((await res.json()).cleared, true);
  assert.equal((await handle(paidReq(PLUS_KEY), PAID_ENV, opts)).status, 403);
  assert.equal(calls.length, 2);
});

test("paid helpers: packs parse by name or amount; the bearer is read only from Authorization", () => {
  const packs = parsePacks("plan_a:small, plan_b:5.5 ,plan_c:LARGE,broken,plan_d:-1");
  assert.deepEqual([...packs.entries()], [["plan_a", 2_500_000], ["plan_b", 5_500_000], ["plan_c", 12_000_000]]);
  assert.equal(bearerOf(new Request("https://x/", { headers: { Authorization: "Bearer  abc " } })), "abc");
  assert.equal(bearerOf(new Request("https://x/", { headers: { Authorization: "Basic abc" } })), "");
  assert.equal(paidSettings({ OPENROUTER_API_KEY: "test-openrouter" }).on, false);
  assert.equal(paidSettings(PAID_ENV).on, true);
});

test("whop adapter: GET /memberships/{license key} with our API key and a pinned version; 404/403 = not found; other errors throw", async () => {
  const seen = [];
  const answers = { "KEY/1": 200, "MISSING": 404, "THEIRS": 403, "BROKEN": 500 };
  const fetchImpl = async (url, init) => {
    seen.push({ url, init });
    const key = decodeURIComponent(url.split("/memberships/")[1]);
    const s = answers[key];
    return new Response(s === 200 ? JSON.stringify(membership("KEY/1")) : "{}", { status: s });
  };
  const w = whopClient({ WHOP_API_KEY: "test-whop" }, fetchImpl);
  assert.equal(w.configured, true);
  const got = await w.membershipByLicenseKey("KEY/1");
  assert.equal(got.found, true);
  assert.equal(got.membership.license_key, "KEY/1");
  assert.equal(seen[0].url, "https://api.whop.com/api/v1/memberships/KEY%2F1");
  assert.equal(seen[0].init.headers.Authorization, "Bearer test-whop");
  assert.equal(seen[0].init.headers["Api-Version-Date"], WHOP_API_VERSION);
  assert.deepEqual(await w.membershipByLicenseKey("MISSING"), { found: false });
  assert.deepEqual(await w.membershipByLicenseKey("THEIRS"), { found: false });
  await assert.rejects(w.membershipByLicenseKey("BROKEN"));
  const sandbox = whopClient({ WHOP_API_KEY: "test-whop", WHOP_API_BASE: "https://sandbox-api.whop.com/api/v1/" }, fetchImpl);
  await sandbox.membershipByLicenseKey("KEY/1");
  assert.match(seen.at(-1).url, /^https:\/\/sandbox-api\.whop\.com\/api\/v1\/memberships\//);
});
test("paid plans stay off without Upstash: a bearer is then just Caelza Free", async () => {
  const seen = [];
  const calls = [];
  // No opts.store and no UPSTASH_* settings: the relay would count in memory.
  const res = await handle(chatReq(hello, { Authorization: `Bearer ${PLUS_KEY}` }), PAID_ENV, { fetch: fakeUpstream(200, seen), whop: fakeWhop(calls), now: NOW });
  assert.equal(res.status, 200);
  assert.equal(calls.length, 0);
  assert.match(JSON.parse(seen[0].init.body).model, /:free$/);
  assert.equal((await handle(meReq(PLUS_KEY), PAID_ENV, { whop: fakeWhop(calls), now: NOW })).status, 503);
});

test("upstash store: the paid-side commands go out as the pipeline expects", async () => {
  const sent = [];
  const replies = [
    [{ result: 7 }, { result: 1 }], // INCRBY + EXPIRE
    [{ result: "OK" }], // SET NX
    [{ result: null }], // SET NX, already there
    [{ result: "{\"a\":1}" }], // GET
    [{ result: 1 }, { result: 4 }, { result: 1 }], // SADD (new) + SCARD (over 3) + EXPIRE
    [{ result: 1 }], // SREM
    [{ result: 0 }, { result: 3 }, { result: 1 }], // SADD (known) + SCARD
  ];
  const fetchImpl = async (url, init) => {
    sent.push(JSON.parse(init.body));
    return new Response(JSON.stringify(replies.shift()), { status: 200 });
  };
  const s = upstashStore("https://up.example/", "test-token", fetchImpl);
  assert.equal(await s.incrBy("k", 7, 60), 7);
  assert.deepEqual(sent[0], [["INCRBY", "k", "7"], ["EXPIRE", "k", "60", "NX"]]);
  assert.equal(await s.set("m", "1", { ttl: 90, nx: true }), true);
  assert.deepEqual(sent[1], [["SET", "m", "1", "EX", "90", "NX"]]);
  assert.equal(await s.set("m", "1", { ttl: 90, nx: true }), false);
  assert.equal(await s.getStr("j"), "{\"a\":1}");
  assert.deepEqual(await s.addMember("d", "x", 3, 100), { ok: false, count: 3 });
  assert.deepEqual(sent[5], [["SREM", "d", "x"]]);
  assert.deepEqual(await s.addMember("d", "y", 3, 100), { ok: true, count: 3 });
});

// ---------------------------------------------------------------------------
// Stripe (lib/billing/stripe.mjs): a fake Stripe client, a fake Resend
// mailer, and real signatures made with node's own crypto as a cross-check.
// ---------------------------------------------------------------------------

const STRIPE_ENV = {
  ...ENV,
  STRIPE_SECRET_KEY: "sk_test_fake",
  STRIPE_WEBHOOK_SECRET: "whsec_test_secret",
  STRIPE_PRICE_PLUS: "price_plus",
  STRIPE_PRICE_PRO: "price_pro",
  STRIPE_PRICE_PACK_SMALL: "price_small",
  STRIPE_PRICE_PACK_MEDIUM: "price_medium",
  STRIPE_PRICE_PACK_LARGE: "price_large",
  STRIPE_SUCCESS_URL: "https://caelza.example/thanks",
  STRIPE_CANCEL_URL: "https://caelza.example/plans",
  STRIPE_PORTAL_LOGIN_URL: "https://billing.stripe.test/p/login/test",
};
const BOTH_ENV = { ...PAID_ENV, ...STRIPE_ENV };
const SEC = Math.floor(NOW / 1000);

function stripeSub(id, over = {}) {
  const { price = "price_plus", start = Date.UTC(2026, 11, 1) / 1000, end = Date.UTC(2027, 0, 1) / 1000, ...rest } = over;
  return {
    id,
    object: "subscription",
    customer: `cus_${id.slice(4)}`,
    status: "active",
    items: { data: [{ price: { id: price }, current_period_start: start, current_period_end: end }] },
    ...rest,
  };
}

function fakeStripe(state = {}) {
  const calls = [];
  const subs = state.subs ?? {};
  const customers = state.customers ?? [];
  const check = () => {
    if (state.down) throw new Error("down");
  };
  return {
    configured: true,
    calls,
    subs,
    customers,
    async createCheckoutSession(p) {
      check();
      calls.push(["checkout", p]);
      return { id: "cs_test_new", url: "https://checkout.stripe.test/c/pay/cs_test_new" };
    },
    async getSubscription(id) {
      check();
      calls.push(["sub", id]);
      return subs[id] ?? null;
    },
    async customersByEmail(email) {
      check();
      calls.push(["customers", email]);
      return customers.filter((c) => c.email.toLowerCase() === email.toLowerCase());
    },
    async createPortalSession(customer, returnUrl) {
      check();
      calls.push(["portal", customer, returnUrl]);
      return { url: `https://billing.stripe.test/p/session/${customer}` };
    },
  };
}

function fakeMailer() {
  const sent = [];
  return { configured: true, sent, async send(m) { sent.push(m); return true; } };
}

function stripeOpts(over = {}) {
  return { store: memoryStore(), fetch: fakeOpenRouter(), whop: fakeWhop(), stripe: fakeStripe(), mailer: fakeMailer(), now: NOW, ...over };
}

let evN = 0;
async function stripeHook(type, object, { secret = STRIPE_ENV.STRIPE_WEBHOOK_SECRET, t = SEC, id = `evt_${++evN}`, created = SEC } = {}) {
  const body = JSON.stringify({ id, object: "event", type, created, data: { object } });
  return new Request("https://relay.example/v1/stripe/webhook", {
    method: "POST",
    headers: { "content-type": "application/json", "stripe-signature": await signStripe(secret, t, body) },
    body,
  });
}

const post = (path, body, headers = {}) =>
  new Request(`https://relay.example${path}`, { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113.50", ...headers }, body: JSON.stringify(body) });
const reveal = (sessionId) => new Request(`https://relay.example/v1/stripe/key?session_id=${encodeURIComponent(sessionId)}`, { headers: { "x-forwarded-for": "203.0.113.50" } });

/** A whole subscription purchase: checkout completes, the key is minted, then read once from the success page. */
async function buyPlan(opts, { n = "1", kind = "plus", email = "buyer@example.com", env = STRIPE_ENV, sub } = {}) {
  const s = sub ?? stripeSub(`sub_${n}`, { price: kind === "pro" ? "price_pro" : "price_plus", status: "trialing", start: SEC - 3600, end: SEC + 3 * 86400 - 3600 });
  opts.stripe.subs[s.id] = s;
  const session = { id: `cs_test_${n}`, object: "checkout.session", mode: "subscription", customer: s.customer, subscription: s.id, customer_details: { email }, payment_status: "no_payment_required", metadata: { kind } };
  const res = await handle(await stripeHook("checkout.session.completed", session), env, opts);
  assert.equal(res.status, 200);
  const out = await res.json();
  const shown = await handle(reveal(session.id), env, opts);
  assert.equal(shown.status, 200);
  return { key: (await shown.json()).key, sub: s, session, out };
}

test("stripe webhook: a good signature passes; a wrong secret, a stale timestamp, a changed body or no header are refused", async () => {
  const body = '{"id":"evt_x","type":"ping"}';
  const header = await signStripe("whsec_abc", 1786381404, body);
  // The same HMAC node's own crypto makes: hex SHA-256 HMAC over `t.payload`, keyed with the whole secret.
  assert.equal(header, `t=1786381404,v1=${createHmac("sha256", "whsec_abc").update(`1786381404.${body}`).digest("hex")}`);
  const at = 1786381404 * 1000;
  assert.equal((await verifyStripe("whsec_abc", header, body, at)).ok, true);
  assert.equal((await verifyStripe("whsec_abc", `t=1786381404,v1=deadbeef,${header.split(",")[1]}`, body, at)).ok, true, "any v1 may match");
  assert.equal((await verifyStripe("whsec_other", header, body, at)).why, "bad_signature");
  assert.equal((await verifyStripe("whsec_abc", header, body + " ", at)).why, "bad_signature");
  assert.equal((await verifyStripe("whsec_abc", header, body, at + 301000)).why, "stale");
  assert.equal((await verifyStripe("whsec_abc", "", body, at)).why, "missing_parts");

  const opts = stripeOpts();
  const ok = await handle(await stripeHook("customer.created", { id: "cus_1" }), STRIPE_ENV, opts);
  assert.equal(ok.status, 200);
  assert.equal((await ok.json()).ignored, "customer.created");
  assert.equal((await handle(await stripeHook("customer.created", {}, { secret: "whsec_wrong" }), STRIPE_ENV, opts)).status, 400);
  assert.equal((await handle(await stripeHook("customer.created", {}, { t: SEC - 600 }), STRIPE_ENV, opts)).status, 400);
  const unsigned = new Request("https://relay.example/v1/stripe/webhook", { method: "POST", body: '{"id":"evt_u","type":"x","data":{"object":{}}}' });
  assert.equal((await handle(unsigned, STRIPE_ENV, opts)).status, 400);
  const { STRIPE_WEBHOOK_SECRET, ...noSecret } = STRIPE_ENV;
  assert.equal((await handle(await stripeHook("x", {}), noSecret, opts)).status, 503);
});

test("stripe checkout: plans are subscriptions with a 3-day trial; packs are one-time payments on the key's customer", async () => {
  const opts = stripeOpts();
  const res = await handle(post("/v1/stripe/checkout", { kind: "pro", email: "a@example.com" }), STRIPE_ENV, opts);
  assert.equal(res.status, 200);
  assert.equal((await res.json()).url, "https://checkout.stripe.test/c/pay/cs_test_new");
  const p = opts.stripe.calls[0][1];
  assert.equal(p.mode, "subscription");
  assert.deepEqual(p.line_items, [{ price: "price_pro", quantity: 1 }]);
  assert.equal(p.subscription_data.trial_period_days, 3);
  assert.equal(p.customer_email, "a@example.com");
  assert.equal(p.success_url, "https://caelza.example/thanks?session_id={CHECKOUT_SESSION_ID}");
  assert.equal(p.cancel_url, "https://caelza.example/plans");
  assert.equal(p.metadata.kind, "pro");
  // No trial when STRIPE_TRIAL_DAYS=0.
  await handle(post("/v1/stripe/checkout", { kind: "plus" }), { ...STRIPE_ENV, STRIPE_TRIAL_DAYS: "0" }, opts);
  assert.equal(opts.stripe.calls[1][1].subscription_data.trial_period_days, undefined);

  // A pack can be bought with no key and no subscription; a pasted bad key is refused.
  const standalone = await handle(post("/v1/stripe/checkout", { kind: "pack_small", email: "a@example.com" }), STRIPE_ENV, opts);
  assert.equal(standalone.status, 200);
  const standaloneParams = opts.stripe.calls.find(([k, x]) => k === "checkout" && x.mode === "payment" && x.customer_creation === "always")[1];
  assert.equal(standaloneParams.customer, undefined);
  assert.equal(standaloneParams.customer_email, "a@example.com");
  const badKey = await handle(post("/v1/stripe/checkout", { kind: "pack_small", key: "cz_not_a_real_key_value_xxxxx" }), STRIPE_ENV, opts);
  assert.equal(badKey.status, 400);
  const { key } = await buyPlan(opts);
  const pack = await handle(post("/v1/stripe/checkout", { kind: "pack_large", key }), STRIPE_ENV, opts);
  assert.equal(pack.status, 200);
  const pp = opts.stripe.calls.find(([k, x]) => k === "checkout" && x.mode === "payment" && x.customer === "cus_1")[1];
  assert.equal(pp.customer, "cus_1");
  assert.deepEqual(pp.line_items, [{ price: "price_large", quantity: 1 }]);
  assert.equal(pp.payment_intent_data.metadata.kind, "pack_large");
  assert.equal(pp.subscription_data, undefined);

  assert.equal((await handle(post("/v1/stripe/checkout", { kind: "gold" }), STRIPE_ENV, opts)).status, 400);
  assert.equal((await handle(post("/v1/stripe/checkout", { kind: "plus", email: "not-an-email" }), STRIPE_ENV, opts)).status, 400);
  assert.equal((await handle(post("/v1/stripe/checkout", { kind: "plus" }), STRIPE_ENV, { ...opts, stripe: fakeStripe({ down: true }) })).status, 503);
  const { STRIPE_PRICE_PRO, ...noPro } = STRIPE_ENV;
  assert.equal((await handle(post("/v1/stripe/checkout", { kind: "pro" }), noPro, opts)).status, 503);
  assert.equal((await handle(post("/v1/stripe/checkout", { kind: "plus" }), ENV, opts)).status, 503, "Stripe off");
});

test("stripe keys: minted on checkout, emailed, shown once on the success page, stored only as a hash", async () => {
  const store = recordingStore();
  const opts = stripeOpts({ store });
  // The success page can load before the webhook: "still setting up".
  const early = await handle(reveal("cs_test_1"), STRIPE_ENV, opts);
  assert.equal(early.status, 202);
  assert.equal((await early.json()).pending, true);

  const { key, out } = await buyPlan(opts, { kind: "pro" });
  assert.equal(out.minted, true);
  assert.equal(out.emailed, true);
  assert.match(key, KEY_PATTERN);
  assert.equal(key.length, 46);
  // Emailed: the key, where to paste it, and where to manage billing.
  const mail = opts.mailer.sent[0];
  assert.equal(mail.to, "buyer@example.com");
  assert.match(mail.subject, /Caelza Pro/);
  assert.ok(mail.text.includes(key));
  assert.match(mail.text, /Connections/);
  assert.match(mail.text, /Caelza Plus card/);
  assert.ok(mail.text.includes("https://billing.stripe.test/p/login/test"));
  // Once only.
  const again = await handle(reveal("cs_test_1"), STRIPE_ENV, opts);
  assert.equal(again.status, 410);
  assert.ok(!(await again.text()).includes(key));
  // The plain key never went into the store, sealed or not.
  for (const s of store.seen) assert.ok(!s.includes(key), `store saw the key: ${s.slice(0, 80)}`);
  assert.ok(store.seen.some((s) => /stripe:key:[0-9a-f]{64}/.test(s)));
  // Keys are fresh every time.
  assert.notEqual(mintKey(), mintKey());
  assert.equal((await handle(reveal("not-a-session"), STRIPE_ENV, opts)).status, 400);
});

test("stripe: the same event twice, or the same checkout in two events, mints one key and sends one email", async () => {
  const opts = stripeOpts();
  opts.stripe.subs.sub_9 = stripeSub("sub_9");
  const session = { id: "cs_test_9", mode: "subscription", customer: "cus_9", subscription: "sub_9", customer_details: { email: "b@example.com" }, metadata: { kind: "plus" } };
  const ev = await stripeHook("checkout.session.completed", session, { id: "evt_same" });
  const ev2 = await stripeHook("checkout.session.completed", session, { id: "evt_same" });
  assert.equal((await (await handle(ev, STRIPE_ENV, opts)).json()).minted, true);
  assert.equal((await (await handle(ev2, STRIPE_ENV, opts)).json()).duplicate, true);
  const other = await handle(await stripeHook("checkout.session.completed", session, { id: "evt_other" }), STRIPE_ENV, opts);
  assert.equal((await other.json()).duplicate, true);
  assert.equal(opts.mailer.sent.length, 1);
  // A failure inside handling un-marks the event, so Stripe's retry gets another go.
  const broken = stripeOpts({ stripe: fakeStripe({ down: true }) });
  const inv = { id: "in_1", subscription: "sub_9" };
  assert.equal((await handle(await stripeHook("invoice.paid", inv, { id: "evt_retry" }), STRIPE_ENV, broken)).status, 500);
  broken.stripe = fakeStripe({ subs: { sub_9: stripeSub("sub_9") } });
  const retry = await handle(await stripeHook("invoice.paid", inv, { id: "evt_retry" }), STRIPE_ENV, broken);
  assert.equal((await retry.json()).status, "active");
});

test("stripe: a failing key email still issues the key, answers 200, and a retry doesn't mint again", async () => {
  let tries = 0;
  const opts = stripeOpts({ mailer: { configured: true, provider: "agentmail", async send() { tries++; throw new Error("agentmail answered 500"); } } });
  opts.stripe.subs.sub_7 = stripeSub("sub_7");
  const session = { id: "cs_test_7", mode: "subscription", customer: "cus_7", subscription: "sub_7", customer_details: { email: "c@example.com" }, metadata: { kind: "plus" } };
  const origErr = console.error;
  const logged = [];
  console.error = (m) => logged.push(String(m));
  try {
    const r = await handle(await stripeHook("checkout.session.completed", session, { id: "evt_mailfail" }), STRIPE_ENV, opts);
    assert.equal(r.status, 200);
    const out = await r.json();
    assert.equal(out.minted, true);
    assert.equal(out.emailed, false);
    const again = await handle(await stripeHook("checkout.session.completed", session, { id: "evt_mailfail_retry" }), STRIPE_ENV, opts);
    assert.equal((await again.json()).duplicate, true);
  } finally {
    console.error = origErr;
  }
  assert.equal(tries, 1);
  assert.ok(logged.some((l) => /key email failed \(agentmail\)/.test(l)));
  assert.ok(!logged.some((l) => /cz_/.test(l)), "the key never goes in the log");
  // The key is still on the success page.
  assert.equal((await handle(reveal("cs_test_7"), STRIPE_ENV, opts)).status, 200);
});

test("stripe: a cz_ key goes to Stripe and a Whop key to Whop when both are on; a cz_ key with Stripe off is just Caelza Free", async () => {
  const whopCalls = [];
  const opts = stripeOpts({ whop: fakeWhop(whopCalls) });
  const { key } = await buyPlan(opts, { env: BOTH_ENV });
  const res = await handle(paidReq(key), BOTH_ENV, opts);
  assert.equal(res.status, 200);
  assert.equal(whopCalls.length, 0, "Whop isn't asked about a cz_ key");
  const m = await me(key, opts, BOTH_ENV);
  assert.equal(m.body.billing, "stripe");
  assert.equal(m.body.tier, "plus");
  assert.equal(m.body.status, "trialing");
  assert.equal(m.body.credits.plan, 0.5, "a trial gets $0.50");
  assert.equal((await handle(paidReq(PLUS_KEY), BOTH_ENV, opts)).status, 200);
  assert.equal(whopCalls.length, 1);
  assert.equal((await me(PLUS_KEY, opts, BOTH_ENV)).body.billing, "whop");
  // A made-up cz_ key is refused, and Whop is never asked.
  const fake = await handle(paidReq(`cz_${"A".repeat(43)}`), BOTH_ENV, opts);
  assert.equal(fake.status, 401);
  assert.equal((await handle(paidReq("cz_short"), BOTH_ENV, opts)).status, 401);
  assert.equal(whopCalls.length, 1);
  // Whop-only relay: a cz_ key is not a key here, so it's Caelza Free.
  const seen = [];
  const free = await handle(chatReq(hello, { Authorization: `Bearer ${key}` }), PAID_ENV, { ...opts, fetch: fakeUpstream(200, seen) });
  assert.equal(free.status, 200);
  assert.match(JSON.parse(seen[0].init.body).model, /:free$/);
  // Stripe-only relay: Whop license keys aren't keys here either.
  const seen2 = [];
  await handle(chatReq(hello, { Authorization: `Bearer ${PLUS_KEY}` }), STRIPE_ENV, { ...opts, fetch: fakeUpstream(200, seen2) });
  assert.match(JSON.parse(seen2[0].init.body).model, /:free$/);
});

test("stripe: the subscription's status decides; canceled, past_due and unpaid get plain refusals; webhooks and invoices update it", async () => {
  const opts = stripeOpts();
  const { key, sub } = await buyPlan(opts);
  assert.equal((await handle(paidReq(key), STRIPE_ENV, opts)).status, 200);
  const set = async (type, status, created) => {
    const s = { ...sub, status };
    opts.stripe.subs[sub.id] = s;
    return handle(await stripeHook(type, s, { created }), STRIPE_ENV, opts);
  };
  await set("customer.subscription.updated", "past_due", SEC + 10);
  const late = await handle(paidReq(key), STRIPE_ENV, opts);
  assert.equal(late.status, 403);
  assert.match((await late.json()).error.message, /didn't go through/);
  // An older event arriving late doesn't undo a newer one.
  const stale = await set("customer.subscription.updated", "active", SEC + 5);
  assert.equal((await stale.json()).ignored, "older_event");
  assert.equal((await handle(paidReq(key), STRIPE_ENV, opts)).status, 403);
  // The card is fixed: invoice.paid makes the relay re-read the subscription.
  opts.stripe.subs[sub.id] = { ...sub, status: "active" };
  const paidInv = await handle(await stripeHook("invoice.paid", { id: "in_2", parent: { subscription_details: { subscription: sub.id } } }, { created: SEC + 20 }), STRIPE_ENV, opts);
  assert.equal((await paidInv.json()).status, "active");
  assert.equal((await handle(paidReq(key), STRIPE_ENV, opts)).status, 200);
  const m = await me(key, opts, STRIPE_ENV);
  assert.equal(m.body.credits.plan, 4, "out of the trial: the full $4");
  await set("customer.subscription.updated", "unpaid", SEC + 30);
  assert.equal((await handle(paidReq(key), STRIPE_ENV, opts)).status, 403);
  await set("customer.subscription.deleted", "active", SEC + 40); // deleted means canceled, whatever it says
  const gone = await handle(paidReq(key), STRIPE_ENV, opts);
  assert.equal(gone.status, 403);
  assert.match((await gone.json()).error.message, /isn't active anymore/);
  const card = await me(key, opts, STRIPE_ENV);
  assert.equal(card.body.active, false);
  assert.equal(card.body.status, "canceled");
});

test("stripe: with nothing cached the relay asks Stripe for the subscription, and says 'try again' when Stripe is down", async () => {
  const store = memoryStore();
  const opts = stripeOpts({ store });
  const { key } = await buyPlan(opts, { kind: "pro" });
  assert.equal((await handle(paidReq(key), STRIPE_ENV, opts)).status, 200);
  assert.ok(opts.stripe.calls.some(([k, id]) => k === "sub" && id === "sub_1"));
  const n = opts.stripe.calls.length;
  assert.equal((await handle(paidReq(key), STRIPE_ENV, opts)).status, 200);
  assert.equal(opts.stripe.calls.length, n, "then it's cached");
  // An hour later the cache has lapsed and Stripe is down.
  const down = await handle(paidReq(key), STRIPE_ENV, { ...opts, stripe: fakeStripe({ down: true }), now: NOW + 3601000 });
  assert.equal(down.status, 503);
});

test("stripe packs: credited once per payment, spent after plan credits, and taken back on refund (clamped at 0, once)", async () => {
  const opts = stripeOpts({ fetch: fakeOpenRouter(0.75) });
  const { key } = await buyPlan(opts); // trialing: $0.50
  const packSession = (pi, kind = "pack_medium") => ({ id: `cs_test_${pi}`, mode: "payment", customer: "cus_1", payment_intent: pi, payment_status: "paid", metadata: { kind } });
  const got = await handle(await stripeHook("checkout.session.completed", packSession("pi_1")), STRIPE_ENV, opts);
  assert.equal((await got.json()).credited, 5.5);
  assert.equal((await (await handle(await stripeHook("checkout.session.completed", packSession("pi_1")), STRIPE_ENV, opts)).json()).duplicate, true);
  assert.equal((await me(key, opts, STRIPE_ENV)).body.credits.pack, 5.5);
  assert.equal(opts.mailer.sent.length, 1, "no key email for a pack");
  // Not paid yet (a slow payment method): nothing until async_payment_succeeded.
  const slow = await handle(await stripeHook("checkout.session.completed", { ...packSession("pi_2", "pack_small"), payment_status: "unpaid" }), STRIPE_ENV, opts);
  assert.equal((await slow.json()).ignored, "not_paid_yet");
  const landed = await handle(await stripeHook("checkout.session.async_payment_succeeded", packSession("pi_2", "pack_small")), STRIPE_ENV, opts);
  assert.equal((await landed.json()).credited, 2.5);
  assert.equal((await me(key, opts, STRIPE_ENV)).body.credits.pack, 8);

  // Spend: $0.50 plan, then $0.25 of pack.
  assert.equal((await handle(paidReq(key), STRIPE_ENV, opts)).status, 200);
  assert.equal((await me(key, opts, STRIPE_ENV)).body.credits.pack, 7.75);
  // Refund the $2.50 pack: taken back in full, once.
  const r1 = await handle(await stripeHook("charge.refunded", { id: "ch_2", payment_intent: "pi_2", amount: 500, amount_refunded: 500, refunded: true }), STRIPE_ENV, opts);
  assert.equal((await r1.json()).refunded, 2.5);
  const r1b = await handle(await stripeHook("charge.refunded", { id: "ch_2", payment_intent: "pi_2", amount: 500, amount_refunded: 500, refunded: true }), STRIPE_ENV, opts);
  assert.equal((await r1b.json()).duplicate, true);
  assert.equal((await me(key, opts, STRIPE_ENV)).body.credits.pack, 5.25);
  // Spend most of the rest, then refund the $5.50 pack: clamped at 0.
  await handle(paidReq(key), STRIPE_ENV, { ...opts, fetch: fakeOpenRouter(5) });
  assert.equal((await me(key, opts, STRIPE_ENV)).body.credits.pack, 0.25);
  const r2 = await handle(await stripeHook("charge.refunded", { id: "ch_1", payment_intent: "pi_1" }), STRIPE_ENV, opts);
  assert.equal((await r2.json()).refunded, 0.25);
  assert.equal((await me(key, opts, STRIPE_ENV)).body.credits.pack, 0);
  // A subscription charge refunded is not a pack.
  assert.equal((await (await handle(await stripeHook("charge.refunded", { id: "ch_s", payment_intent: "pi_sub" }), STRIPE_ENV, opts)).json()).ignored, "not_a_pack");
  // A refund that beats its own checkout event stops the credit.
  await handle(await stripeHook("charge.refunded", { id: "ch_3", payment_intent: "pi_3" }), STRIPE_ENV, opts);
  const late = await handle(await stripeHook("checkout.session.completed", packSession("pi_3", "pack_large")), STRIPE_ENV, opts);
  assert.equal((await late.json()).duplicate, true);
  assert.equal((await me(key, opts, STRIPE_ENV)).body.credits.pack, 0);
});

test("stripe partial refunds: the charge's running amount_refunded takes the matching share; repeats are no-ops; refunds before checkout credit the rest", async () => {
  const opts = stripeOpts();
  const { key } = await buyPlan(opts);
  const packSession = (pi, kind = "pack_large") => ({ id: `cs_test_${pi}`, mode: "payment", customer: "cus_1", payment_intent: pi, payment_status: "paid", metadata: { kind } });
  const refund = async (pi, amount_refunded, amount = 2000) =>
    (await handle(await stripeHook("charge.refunded", { id: `ch_${pi}`, payment_intent: pi, amount, amount_refunded, refunded: amount_refunded >= amount }), STRIPE_ENV, opts)).json();
  const pack = async () => (await me(key, opts, STRIPE_ENV)).body.credits.pack;

  await handle(await stripeHook("checkout.session.completed", packSession("pi_a")), STRIPE_ENV, opts); // $12, paid $20
  await handle(await stripeHook("checkout.session.completed", packSession("pi_o", "pack_small")), STRIPE_ENV, opts);
  assert.equal(await pack(), 14.5);
  assert.equal((await refund("pi_a", 500)).refunded, 3); // a quarter
  assert.equal((await refund("pi_a", 500)).duplicate, true); // same running total again
  assert.equal(await pack(), 11.5);
  assert.equal((await refund("pi_a", 1000)).refunded, 3); // half now: three more
  assert.equal((await refund("pi_a", 2000)).refunded, 6); // full: the rest
  assert.equal((await refund("pi_a", 2000)).duplicate, true);
  assert.equal(await pack(), 2.5);

  // Before its checkout: half refunded, then the pack lands with half its credits.
  await refund("pi_b", 1000);
  const late = await handle(await stripeHook("checkout.session.completed", packSession("pi_b")), STRIPE_ENV, opts);
  assert.equal((await late.json()).credited, 6);
  assert.equal((await (await handle(await stripeHook("checkout.session.completed", packSession("pi_b")), STRIPE_ENV, opts)).json()).duplicate, true);
  assert.equal(await pack(), 8.5);
  assert.equal((await refund("pi_b", 2000)).refunded, 6);
  assert.equal(await pack(), 2.5);
  // Fully refunded before its checkout: nothing credited.
  await refund("pi_c", 2000);
  assert.equal((await (await handle(await stripeHook("checkout.session.completed", packSession("pi_c")), STRIPE_ENV, opts)).json()).duplicate, true);
  assert.equal(await pack(), 2.5);
});

test("refunds: a payment PR #151 already took back in full (its old marker) is never taken again", async () => {
  const store = memoryStore();
  const opts = paidOpts({ store });
  await hookJson(whopPay("pay_old"), opts);
  await hookJson(whopPay("pay_keep", "plan_small"), opts);
  await store.incrBy("paid:pack:whop:user_plus", -12_000_000, 0, NOW); // what #151 took
  await store.set("paid:refund:whop:pay_old", "1", {}, NOW);
  assert.equal((await hookJson(whopRefund("refund.created", "rf_new", "pay_old", 5, 20), opts)).duplicate, true);
  assert.equal((await me(PLUS_KEY, opts)).body.credits.pack, 2.5);
});

test("stripe lost key: an active plan gets a new key by email and the old one stops; every answer looks the same", async () => {
  const opts = stripeOpts();
  const { key: oldKey } = await buyPlan(opts, { email: "Owner@Example.com" });
  opts.stripe.customers.push({ id: "cus_1", email: "Owner@Example.com" });
  assert.equal((await handle(paidReq(oldKey), STRIPE_ENV, opts)).status, 200);
  const before = opts.mailer.sent.length;

  const res = await handle(post("/v1/stripe/lost-key", { email: "owner@example.com" }), STRIPE_ENV, opts);
  assert.equal(res.status, 200);
  const generic = await res.json();
  assert.equal(opts.mailer.sent.length, before + 1);
  const mail = opts.mailer.sent.at(-1);
  assert.equal(mail.to, "Owner@Example.com");
  assert.match(mail.text, /old key has stopped working/);
  const newKey = /cz_[A-Za-z0-9_-]{43}/.exec(mail.text)[0];
  assert.notEqual(newKey, oldKey);
  assert.equal((await handle(paidReq(oldKey), STRIPE_ENV, opts)).status, 401, "old key revoked");
  assert.equal((await handle(paidReq(newKey, undefined, { "X-Caelza-Device": "phone-2" }), STRIPE_ENV, opts)).status, 200);

  // No such customer, and a customer whose plan is canceled: same words, no email.
  const nobody = await handle(post("/v1/stripe/lost-key", { email: "nobody@example.com" }, { "x-forwarded-for": "198.51.100.7" }), STRIPE_ENV, opts);
  assert.equal(nobody.status, 200);
  assert.deepEqual(await nobody.json(), generic);
  opts.stripe.subs.sub_1 = { ...opts.stripe.subs.sub_1, status: "canceled" };
  await handle(await stripeHook("customer.subscription.deleted", opts.stripe.subs.sub_1, { created: SEC + 99 }), STRIPE_ENV, opts);
  const canceled = await handle(post("/v1/stripe/lost-key", { email: "owner@example.com" }, { "x-forwarded-for": "198.51.100.8" }), STRIPE_ENV, opts);
  assert.deepEqual(await canceled.json(), generic);
  assert.equal(opts.mailer.sent.length, before + 1);
  assert.equal((await handle(paidReq(newKey, undefined, { "X-Caelza-Device": "phone-2" }), STRIPE_ENV, opts)).status, 403, "not revoked, just inactive");

  // Rate limits: per address per hour, and per email per day (still the same answer).
  const flood = stripeOpts({ stripe: opts.stripe, mailer: opts.mailer });
  for (let i = 0; i < 3; i++) await handle(post("/v1/stripe/lost-key", { email: "x@example.com" }, { "x-forwarded-for": `192.0.2.${i}` }), STRIPE_ENV, flood);
  const asks = opts.stripe.calls.filter(([k]) => k === "customers").length;
  const fourth = await handle(post("/v1/stripe/lost-key", { email: "x@example.com" }, { "x-forwarded-for": "192.0.2.99" }), STRIPE_ENV, flood);
  assert.deepEqual(await fourth.json(), generic);
  assert.equal(opts.stripe.calls.filter(([k]) => k === "customers").length, asks, "the 4th for one email isn't even looked up");
  for (let i = 0; i < 5; i++) await handle(post("/v1/stripe/lost-key", { email: `y${i}@example.com` }, { "x-forwarded-for": "192.0.2.200" }), STRIPE_ENV, flood);
  assert.equal((await handle(post("/v1/stripe/lost-key", { email: "z@example.com" }, { "x-forwarded-for": "192.0.2.200" }), STRIPE_ENV, flood)).status, 429);
  assert.equal((await handle(post("/v1/stripe/lost-key", { email: "nope" }, { "x-forwarded-for": "192.0.2.201" }), STRIPE_ENV, flood)).status, 400);
});

test("stripe portal: a key opens its customer's billing portal; an unknown key doesn't", async () => {
  const opts = stripeOpts();
  const { key } = await buyPlan(opts);
  const res = await handle(post("/v1/stripe/portal", { key }), { ...STRIPE_ENV, STRIPE_PORTAL_RETURN_URL: "https://caelza.example/account" }, opts);
  assert.equal(res.status, 200);
  assert.equal((await res.json()).url, "https://billing.stripe.test/p/session/cus_1");
  assert.deepEqual(opts.stripe.calls.at(-1), ["portal", "cus_1", "https://caelza.example/account"]);
  assert.equal((await handle(post("/v1/stripe/portal", { key: `cz_${"B".repeat(43)}` }), STRIPE_ENV, opts)).status, 401);
  assert.equal((await handle(post("/v1/stripe/portal", {}), STRIPE_ENV, opts)).status, 401);
});

test("stripe routes are closed without Stripe settings or a shared store", async () => {
  assert.equal((await handle(post("/v1/stripe/lost-key", { email: "a@example.com" }), PAID_ENV, stripeOpts())).status, 503);
  // No opts.store and no UPSTASH_*: keys must not live in one instance's memory.
  const { store, ...noStore } = stripeOpts();
  assert.equal((await handle(post("/v1/stripe/checkout", { kind: "plus" }), STRIPE_ENV, noStore)).status, 503);
  assert.equal((await handle(await stripeHook("x", {}), STRIPE_ENV, noStore)).status, 503);
  assert.equal((await handle(new Request("https://relay.example/v1/stripe/nothing"), STRIPE_ENV, stripeOpts())).status, 404);
});

test("stripe client and Resend mailer: the requests they send", async () => {
  assert.equal(formEncode({ mode: "payment", line_items: [{ price: "price_1", quantity: 1 }], metadata: { kind: "pack_small" }, skip: undefined }), "mode=payment&line_items%5B0%5D%5Bprice%5D=price_1&line_items%5B0%5D%5Bquantity%5D=1&metadata%5Bkind%5D=pack_small");
  const seen = [];
  const fetchImpl = async (url, init) => {
    seen.push({ url, init });
    if (url.includes("/subscriptions/sub_gone")) return new Response("{}", { status: 404 });
    if (url.includes("/subscriptions/sub_err")) return new Response("{}", { status: 500 });
    if (url.includes("/customers?")) return new Response(JSON.stringify({ data: [{ id: "cus_1", email: "a@example.com" }] }), { status: 200 });
    if (url.includes("/emails")) return new Response('{"id":"em_1"}', { status: 200 });
    return new Response(JSON.stringify({ id: "x", url: "https://stripe.test/x" }), { status: 200 });
  };
  const s = stripeClient({ STRIPE_SECRET_KEY: "sk_test_fake", STRIPE_API_VERSION: "2026-01-01.test" }, fetchImpl);
  await s.createCheckoutSession({ mode: "subscription" });
  assert.equal(seen[0].url, "https://api.stripe.com/v1/checkout/sessions");
  assert.equal(seen[0].init.headers.Authorization, "Bearer sk_test_fake");
  assert.equal(seen[0].init.headers["Stripe-Version"], "2026-01-01.test");
  assert.equal(seen[0].init.headers["Content-Type"], "application/x-www-form-urlencoded");
  assert.equal(seen[0].init.body, "mode=subscription");
  assert.equal(await s.getSubscription("sub_gone"), null);
  await assert.rejects(s.getSubscription("sub_err"));
  assert.deepEqual(await s.customersByEmail("a@example.com"), [{ id: "cus_1", email: "a@example.com" }]);
  assert.equal(seen.at(-1).url, "https://api.stripe.com/v1/customers?email=a%40example.com&limit=10");
  assert.equal(seen.at(-1).init.method, "GET");
  await s.createPortalSession("cus_1", "https://caelza.example/account");
  assert.equal(seen.at(-1).url, "https://api.stripe.com/v1/billing_portal/sessions");
  assert.equal(seen.at(-1).init.body, "customer=cus_1&return_url=https%3A%2F%2Fcaelza.example%2Faccount");

  const mailer = resendMailer({ RESEND_API_KEY: "re_test_fake", KEY_EMAIL_FROM: "Caelza <keys@caelza.example>" }, fetchImpl);
  assert.equal(mailer.configured, true);
  const { subject, text } = keyEmail({ key: "cz_test", tierName: "Caelza Plus", portalUrl: "https://billing.stripe.test/p/login/x" });
  await mailer.send({ to: "a@example.com", subject, text });
  assert.equal(seen.at(-1).url, "https://api.resend.com/emails");
  assert.equal(seen.at(-1).init.headers.Authorization, "Bearer re_test_fake");
  assert.deepEqual(JSON.parse(seen.at(-1).init.body), { from: "Caelza <keys@caelza.example>", to: ["a@example.com"], subject: "Your Caelza Plus key", text });
  assert.equal(resendMailer({}).configured, false);
  await assert.rejects(resendMailer({}).send({ to: "a@example.com", subject: "x", text: "y" }));
});

test("AgentMail mailer: the request it sends, picked over Resend, and failures throw", async () => {
  const seen = [];
  let status = 200;
  const fetchImpl = async (url, init) => {
    seen.push({ url, init });
    return new Response('{"message_id":"m1","thread_id":"t1"}', { status });
  };
  const env = { AGENTMAIL_API_KEY: "am_test_fake", AGENTMAIL_INBOX: "caelza@agentmail.to", RESEND_API_KEY: "re_x", KEY_EMAIL_FROM: "x@y.z" };
  const mailer = pickMailer(env, fetchImpl);
  assert.equal(mailer.provider, "agentmail");
  assert.equal(mailer.configured, true);
  const { subject, text, html } = keyEmail({ key: "cz_test<&>", tierName: "Caelza Pro", portalUrl: "https://billing.stripe.test/p/login/x" });
  assert.equal(subject, "Your Caelza Pro key");
  assert.match(text, /cz_test<&>/);
  assert.match(text, /reply to this email/);
  assert.match(html, /cz_test&lt;&amp;&gt;/, "html escapes the key");
  assert.doesNotMatch(html, /cz_test<&>/);
  await mailer.send({ to: "buyer@example.com", subject, text, html });
  assert.equal(seen.at(-1).url, "https://api.agentmail.to/v0/inboxes/caelza%40agentmail.to/messages/send");
  assert.equal(seen.at(-1).init.method, "POST");
  assert.equal(seen.at(-1).init.headers.Authorization, "Bearer am_test_fake");
  assert.deepEqual(JSON.parse(seen.at(-1).init.body), { to: ["buyer@example.com"], subject, text, html });
  status = 403;
  await assert.rejects(mailer.send({ to: "buyer@example.com", subject, text }), /agentmail answered 403/);
  assert.equal(pickMailer({ RESEND_API_KEY: "re_x", KEY_EMAIL_FROM: "x@y.z" }, fetchImpl).provider, "resend");
  assert.equal(pickMailer({}).configured, false);
  assert.equal(agentMailMailer({ AGENTMAIL_API_KEY: "am_x" }).configured, false, "needs an inbox too");
  await assert.rejects(agentMailMailer({}).send({ to: "a@example.com", subject: "x", text: "y" }));
});

const TOOL_CHAT = {
  model: "auto",
  messages: [
    { role: "user", content: "look around" },
    { role: "assistant", content: null, tool_calls: [{ id: "call_1", type: "function", function: { name: "look", arguments: "{}" } }] },
    { role: "tool", tool_call_id: "call_1", content: "the square" },
  ],
  tools: [{ type: "function", function: { name: "look", description: "Look around", parameters: { type: "object", properties: {} } } }],
  tool_choice: "auto",
};

test("cleanChat keeps tools, tool_choice and tool-role messages", () => {
  const cfg = settings(ENV);
  const out = cleanChat(TOOL_CHAT, "m:free", cfg);
  assert.deepEqual(out.tools, TOOL_CHAT.tools);
  assert.equal(out.tool_choice, "auto");
  assert.equal(out.messages[1].tool_calls[0].function.name, "look");
  assert.equal(out.messages[2].role, "tool");
  assert.equal(out.messages[2].tool_call_id, "call_1");
});

test("free chat forwards tool-calling requests to the upstream", async () => {
  const seen = [];
  const res = await handle(chatReq(TOOL_CHAT), ENV, { store: memoryStore(), fetch: fakeUpstream(200, seen), now: NOW });
  assert.equal(res.status, 200);
  const sent = JSON.parse(seen[0].init.body);
  assert.equal(sent.tools[0].function.name, "look");
  assert.equal(sent.tool_choice, "auto");
  assert.equal(sent.messages[2].role, "tool");
});

test("paid chat forwards tool-calling requests to the upstream", async () => {
  const seen = [];
  const opts = paidOpts({ fetch: fakeOpenRouter(0.001, seen) });
  const res = await handle(paidReq(PLUS_KEY, { ...TOOL_CHAT, model: "deepseek/deepseek-v4.1-flash" }), PAID_ENV, opts);
  assert.equal(res.status, 200);
  const sent = JSON.parse(seen[0].init.body);
  assert.equal(sent.tools[0].function.name, "look");
  assert.equal(sent.messages[2].role, "tool");
  assert.equal(sent.tool_choice, "auto");
});

test("paid: Vercel AI Gateway is the primary upstream, OpenRouter is the fallback", async () => {
  const seen = [];
  const env = { ...PAID_ENV, VERCEL_AI_GATEWAY_API_KEY: "test-gateway" };
  const opts = paidOpts({
    fetch: async (url, init) => {
      seen.push({ url, init });
      if (String(url).includes("ai-gateway.vercel.sh")) {
        return new Response('{"error":{"message":"gateway busy"}}', { status: 503 });
      }
      return fakeOpenRouter(0.002, [])(url, init);
    },
  });
  const res = await handle(paidReq(PLUS_KEY, { model: "deepseek/deepseek-v4.1-flash", messages: [{ role: "user", content: "hi" }] }), env, opts);
  assert.equal(res.status, 200);
  assert.match(seen[0].url, /ai-gateway\.vercel\.sh\/v1\/chat\/completions$/);
  assert.equal(seen[0].init.headers.Authorization, "Bearer test-gateway");
  assert.match(seen[1].url, /openrouter\.ai\/api\/v1\/chat\/completions$/);
  assert.equal(paidSettings({ VERCEL_AI_GATEWAY_API_KEY: "g", STRIPE_SECRET_KEY: "sk" }).on, true);
  assert.equal(paidSettings({ STRIPE_SECRET_KEY: "sk" }).on, false);
});

test("stripe standalone pack: checkout without a key mints a cz_ credits key that can chat", async () => {
  const opts = stripeOpts({ fetch: fakeOpenRouter(0.01) });
  const session = {
    id: "cs_test_packonly",
    mode: "payment",
    customer: "cus_pack",
    payment_intent: "pi_packonly",
    payment_status: "paid",
    customer_details: { email: "packs@example.com" },
    metadata: { kind: "pack_medium" },
  };
  const done = await handle(await stripeHook("checkout.session.completed", session), STRIPE_ENV, opts);
  assert.equal(done.status, 200);
  assert.equal((await done.json()).credited, 5.5);
  const shown = await handle(reveal(session.id), STRIPE_ENV, opts);
  assert.equal(shown.status, 200);
  const { key, tier } = await shown.json();
  assert.match(key, KEY_PATTERN);
  assert.equal(tier, "credits");
  const info = await me(key, opts, STRIPE_ENV);
  assert.equal(info.status, 200);
  assert.equal(info.body.tier, "credits");
  assert.equal(info.body.credits.plan, 0);
  assert.equal(info.body.credits.pack, 5.5);
  assert.ok(info.body.models.includes("x-ai/grok-4.7"));
  assert.equal((await handle(paidReq(key, { model: "anthropic/claude-sonnet-5.5", messages: [{ role: "user", content: "hi" }] }), STRIPE_ENV, opts)).status, 200);
  assert.equal((await me(key, opts, STRIPE_ENV)).body.credits.pack, 5.49);
});
