// The relay's rules, with a fake upstream: no network, no real key anywhere.
// The "keys" here are obvious stand-ins (`test-openrouter`, `test-nim`).
import { test } from "node:test";
import assert from "node:assert/strict";

import { candidates, cleanChat, handle, memoryStore, offered, POOL_EMPTY, route, settings } from "../lib/relay.mjs";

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
