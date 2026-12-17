// The relay's rules, with a fake upstream: no network, no real key anywhere.
// The "keys" here are obvious stand-ins (`test-openrouter`, `test-nim`).
import { test } from "node:test";
import assert from "node:assert/strict";

import { candidates, cleanChat, handle, memoryStore, offered, POOL_EMPTY, route, settings, upstashStore } from "../lib/relay.mjs";
import { bearerOf, paidSettings, parsePacks } from "../lib/paid.mjs";
import { signWebhook, whopClient, WHOP_API_VERSION } from "../lib/whop.mjs";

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
// Caelza Plus / Pro (lib/paid.mjs + lib/whop.mjs): a fake Whop, a fake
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

test("paid: each tier has its own models; Pro gets Sonnet, Plus doesn't; free models aren't paid ones", async () => {
  const opts = paidOpts();
  const sonnet = { model: "anthropic/claude-sonnet-5.5", messages: [{ role: "user", content: "hi" }] };
  const plus = await handle(paidReq(PLUS_KEY, sonnet), PAID_ENV, opts);
  assert.equal(plus.status, 403);
  assert.match((await plus.json()).error.message, /isn't part of Caelza Plus/);
  assert.equal((await handle(paidReq(PRO_KEY, sonnet), PAID_ENV, opts)).status, 200);
  const free = { model: "meta-llama/llama-3.3-70b-instruct:free", messages: [{ role: "user", content: "hi" }] };
  assert.equal((await handle(paidReq(PLUS_KEY, free), PAID_ENV, opts)).status, 403);

  const list = async (key) => (await (await handle(new Request("https://relay.example/v1/models", { headers: { Authorization: `Bearer ${key}` } }), PAID_ENV, opts)).json()).data.map((m) => m.id);
  const plusIds = await list(PLUS_KEY);
  const proIds = await list(PRO_KEY);
  assert.equal(plusIds[0], "auto");
  assert.ok(!plusIds.includes("anthropic/claude-sonnet-5.5"));
  assert.ok(proIds.includes("anthropic/claude-sonnet-5.5"));
  for (const id of plusIds) assert.ok(proIds.includes(id), `Pro includes ${id}`);
  // The priciest flagships aren't in Pro by default (Hailey 2026-12-17).
  for (const id of ["openai/gpt-6.3-astra", "google/gemini-4-argon"]) assert.ok(!proIds.includes(id), id);
  // Env overrides; Pro's max_tokens is its own.
  const env = { ...PAID_ENV, PLUS_MODELS: "x/one,x/two", PRO_MAX_TOKENS: "777" };
  assert.deepEqual(await (async () => (await (await handle(new Request("https://relay.example/v1/models", { headers: { Authorization: `Bearer ${PLUS_KEY}` } }), env, opts)).json()).data.map((m) => m.id))(), ["auto", "x/one", "x/two"]);
  const seen = [];
  await handle(paidReq(PRO_KEY, { ...sonnet, max_tokens: 5000 }), env, { ...opts, fetch: fakeOpenRouter(0.001, seen) });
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
