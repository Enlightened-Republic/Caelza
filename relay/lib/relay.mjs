// Caelza Free relay: the one place ER's provider keys live.
//
// The app's Caelza Free brain is an OpenAI-compatible provider pointed here,
// with no key of ours in it (runtime/overlay/web/src/lib/freeTier.logic.ts).
// This forwards a chat to a free model, OpenRouter's `:free` ones or NVIDIA
// NIM's, with the key read from this server's environment, and never anything
// the caller sent as a key.
//
// While we test, free credits are one shared pool, first come first served:
// a global count of requests per UTC day (FREE_DAILY_REQUESTS), no limit per
// phone. The abuse guard is only against floods: a burst limit per address per
// minute, a size cap, a cap on max_tokens, and only the listed models.
//
// Plain Web-standard Request / Response, no dependencies, so the same code
// runs as a Vercel function (relay/api/*), a Cloudflare Worker
// (relay/worker.mjs) or under node's test runner (relay/test/).

import * as paid from "./paid.mjs";
import * as whopBilling from "./billing/whop.mjs";
import * as stripeBilling from "./billing/stripe.mjs";
import { pickMailer } from "./billing/email.mjs";

export const OPENROUTER_URL = "https://openrouter.ai/api/v1";
export const GATEWAY_URL = "https://ai-gateway.vercel.sh/v1";
export const NIM_URL = "https://integrate.api.nvidia.com/v1";

/** Models offered when FREE_MODELS is not set. `nim/` ones go to NVIDIA NIM, the rest to OpenRouter. */
export const DEFAULT_MODELS = [
  "meta-llama/llama-3.3-70b-instruct:free",
  "deepseek/deepseek-chat-v3-0324:free",
  "qwen/qwen3-235b-a22b:free",
  "mistralai/mistral-small-3.2-24b-instruct:free",
  "nim/nvidia/nemotron-3.5-super-vl-120b-a12b",
  "nim/nvidia/nemotron-3-ultra-550b-a55b",
];

export const POOL_EMPTY =
  "Today's free pool is used up. While we're testing, free credits are a shared, limited pool, first come first served. Try again tomorrow, or switch back to the free brain on your device.";

function num(v, fallback) {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

/** The relay's settings, from the environment. Keys are read here and nowhere else. */
export function settings(env) {
  const e = env ?? {};
  const models = String(e.FREE_MODELS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return {
    openrouterKey: String(e.OPENROUTER_API_KEY ?? "").trim(),
    nimKey: String(e.NVIDIA_NIM_API_KEY ?? "").trim(),
    models: models.length ? models : DEFAULT_MODELS,
    dailyRequests: num(e.FREE_DAILY_REQUESTS, 2000),
    perIpPerMinute: num(e.FREE_IP_PER_MINUTE, 20),
    maxTokens: num(e.FREE_MAX_TOKENS, 1024),
    maxBodyBytes: num(e.FREE_MAX_BODY_BYTES, 400_000),
    paused: /^(1|true|yes|on)$/i.test(String(e.FREE_PAUSED ?? "")),
    referer: String(e.FREE_REFERER ?? "https://enlightenedrepublic.tech").trim(),
  };
}

/** Where a model goes: NIM for `nim/…` (the prefix dropped), OpenRouter for the rest (free ones only). */
export function route(model) {
  if (model.startsWith("nim/")) return { upstream: "nim", model: model.slice(4) };
  return { upstream: "openrouter", model };
}

/** The models a caller may ask for: listed, and on OpenRouter only `:free` ones, and only where we hold a key. */
export function offered(cfg) {
  return cfg.models.filter((m) => {
    const r = route(m);
    if (r.upstream === "nim") return cfg.nimKey !== "";
    return cfg.openrouterKey !== "" && /:free$/.test(m);
  });
}

/** The models to try for a request, in order: the asked one, or for `auto` (or none) every offered one. */
export function candidates(asked, cfg) {
  const list = offered(cfg);
  const a = typeof asked === "string" ? asked.trim() : "";
  if (a === "" || a === "auto") return list;
  return list.includes(a) ? [a] : [];
}

/** A day's key, UTC: the pool refills at midnight UTC. */
export function dayKey(nowMs) {
  return new Date(nowMs).toISOString().slice(0, 10);
}

/**
 * A counter that only lives in this instance: for tests and a first try, not for a real pool.
 * Besides `incr`/`get` (Caelza Free), the paid plans use `incrBy`, `getStr`,
 * `set` (with ttl / nx), `del` and `addMember` (a capped set, for devices).
 * Money is always whole micro-dollars, so every count stays an integer.
 */
export function memoryStore() {
  const items = new Map(); // key -> { v, until } (until = Infinity when it never expires)
  const live = (key, nowMs) => {
    const hit = items.get(key);
    if (hit && hit.until <= nowMs) {
      items.delete(key);
      return undefined;
    }
    return hit;
  };
  const until = (ttlSeconds, nowMs) => (ttlSeconds ? nowMs + ttlSeconds * 1000 : Infinity);
  return {
    async incr(key, ttlSeconds, nowMs = Date.now()) {
      const hit = live(key, nowMs);
      if (!hit) {
        items.set(key, { v: 1, until: until(ttlSeconds, nowMs) });
        return 1;
      }
      hit.v += 1;
      return hit.v;
    },
    async get(key, nowMs = Date.now()) {
      const hit = live(key, nowMs);
      return hit ? Number(hit.v) || 0 : 0;
    },
    async incrBy(key, n, ttlSeconds, nowMs = Date.now()) {
      const hit = live(key, nowMs);
      if (!hit) {
        items.set(key, { v: n, until: until(ttlSeconds, nowMs) });
        return n;
      }
      hit.v = (Number(hit.v) || 0) + n;
      return hit.v;
    },
    async getStr(key, nowMs = Date.now()) {
      const hit = live(key, nowMs);
      return hit ? String(hit.v) : null;
    },
    async set(key, value, { ttl, nx } = {}, nowMs = Date.now()) {
      if (nx && live(key, nowMs)) return false;
      items.set(key, { v: String(value), until: until(ttl, nowMs) });
      return true;
    },
    async del(...keys) {
      for (const k of keys) items.delete(k);
    },
    async addMember(key, member, limit, ttlSeconds, nowMs = Date.now()) {
      let hit = live(key, nowMs);
      if (!hit) {
        hit = { v: new Set(), until: until(ttlSeconds, nowMs) };
        items.set(key, hit);
      }
      if (hit.v.has(member)) return { ok: true, count: hit.v.size };
      if (hit.v.size >= limit) return { ok: false, count: hit.v.size };
      hit.v.add(member);
      return { ok: true, count: hit.v.size };
    },
  };
}

/** The shared counter in Upstash Redis over its REST API (one pool across every instance). */
export function upstashStore(url, token, fetchImpl = fetch) {
  const base = String(url).replace(/\/+$/, "");
  const call = async (cmds) => {
    const r = await fetchImpl(`${base}/pipeline`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(cmds),
    });
    if (!r.ok) throw new Error(`counter answered ${r.status}`);
    return r.json();
  };
  return {
    async incr(key, ttlSeconds) {
      const out = await call([
        ["INCR", key],
        ["EXPIRE", key, String(ttlSeconds), "NX"],
      ]);
      return Number(out?.[0]?.result ?? 0);
    },
    async get(key) {
      const out = await call([["GET", key]]);
      return Number(out?.[0]?.result ?? 0);
    },
    async incrBy(key, n, ttlSeconds) {
      const cmds = [["INCRBY", key, String(Math.trunc(n))]];
      if (ttlSeconds) cmds.push(["EXPIRE", key, String(ttlSeconds), "NX"]);
      const out = await call(cmds);
      return Number(out?.[0]?.result ?? 0);
    },
    async getStr(key) {
      const out = await call([["GET", key]]);
      const v = out?.[0]?.result;
      return v === null || v === undefined ? null : String(v);
    },
    async set(key, value, { ttl, nx } = {}) {
      const cmd = ["SET", key, String(value)];
      if (ttl) cmd.push("EX", String(ttl));
      if (nx) cmd.push("NX");
      const out = await call([cmd]);
      return out?.[0]?.result === "OK";
    },
    async del(...keys) {
      if (keys.length) await call([["DEL", ...keys]]);
    },
    async addMember(key, member, limit, ttlSeconds) {
      // Add, then count; one too many and the new one comes straight back out.
      const cmds = [
        ["SADD", key, member],
        ["SCARD", key],
      ];
      if (ttlSeconds) cmds.push(["EXPIRE", key, String(ttlSeconds)]);
      const out = await call(cmds);
      const added = Number(out?.[0]?.result ?? 0);
      const count = Number(out?.[1]?.result ?? 0);
      if (added === 1 && count > limit) {
        await call([["SREM", key, member]]);
        return { ok: false, count: count - 1 };
      }
      return { ok: true, count };
    },
  };
}

/** The counter the environment asks for: Upstash when its two settings are there, else this instance's memory. */
export function storeFor(env, fetchImpl = fetch) {
  const url = env?.UPSTASH_REDIS_REST_URL;
  const token = env?.UPSTASH_REDIS_REST_TOKEN;
  return url && token ? upstashStore(url, token, fetchImpl) : memoryStore();
}

export const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Caelza-Device",
  "Access-Control-Max-Age": "86400",
};

export function json(status, body, extra = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...CORS, ...extra },
  });
}

export function fail(status, message, code) {
  return json(status, { error: { message, type: code, code } });
}

/** The caller's address for the flood guard (never stored past a minute, never logged). */
export function clientAddress(request) {
  const h = request.headers;
  const fwd = (h.get("x-forwarded-for") ?? "").split(",")[0].trim();
  return h.get("cf-connecting-ip") || h.get("x-real-ip") || fwd || "unknown";
}

/** Keep tool-calling fields on each message so Ether Hollow MCP tools can round-trip. */
export function cleanMessages(messages) {
  if (!Array.isArray(messages)) return [];
  return messages.map((m) => {
    if (!m || typeof m !== "object") return m;
    const out = { role: m.role, content: m.content };
    if (m.tool_calls !== undefined) out.tool_calls = m.tool_calls;
    if (m.tool_call_id !== undefined) out.tool_call_id = m.tool_call_id;
    if (m.name !== undefined) out.name = m.name;
    if (m.refusal !== undefined) out.refusal = m.refusal;
    if (m.function_call !== undefined) out.function_call = m.function_call;
    return out;
  });
}

/** The chat as we forward it: only the fields a chat needs, max_tokens capped, the model ours. */
export function cleanChat(body, model, cfg) {
  const out = { model, messages: cleanMessages(body.messages) };
  for (const k of [
    "temperature",
    "top_p",
    "stop",
    "tools",
    "tool_choice",
    "parallel_tool_calls",
    "functions",
    "function_call",
    "response_format",
    "stream",
    "seed",
    "presence_penalty",
    "frequency_penalty",
  ]) {
    if (body[k] !== undefined) out[k] = body[k];
  }
  const asked = Number(body.max_tokens ?? body.max_completion_tokens);
  out.max_tokens = Number.isFinite(asked) && asked > 0 ? Math.min(Math.floor(asked), cfg.maxTokens) : cfg.maxTokens;
  return out;
}

function upstreamHeaders(upstream, cfg) {
  const key = upstream === "nim" ? cfg.nimKey : cfg.openrouterKey;
  const h = { Authorization: `Bearer ${key}`, "Content-Type": "application/json" };
  if (upstream === "openrouter") {
    h["HTTP-Referer"] = cfg.referer;
    h["X-Title"] = "Caelza Free";
  }
  return h;
}

/** GET /v1/models: what the app's model picker lists, labelled free. */
export function listModels(cfg) {
  const data = [{ id: "auto", object: "model", owned_by: "caelza-free" }].concat(
    offered(cfg).map((id) => ({ id, object: "model", owned_by: route(id).upstream })),
  );
  return json(200, { object: "list", data });
}

/**
 * POST /v1/chat/completions. Checks, in order: paused, size, JSON, model,
 * flood guard, the shared pool (counted once per request that passes the
 * checks), then each candidate model until one answers.
 */
export async function chat(request, cfg, store, fetchImpl = fetch, nowMs = Date.now()) {
  if (cfg.paused) return fail(503, "Caelza Free is paused for a moment. Your agent can use the free brain on your device.", "paused");
  const len = Number(request.headers.get("content-length") ?? "0");
  if (len > cfg.maxBodyBytes) return fail(413, "That message is too long for Caelza Free.", "too_large");
  const text = await request.text();
  if (text.length > cfg.maxBodyBytes) return fail(413, "That message is too long for Caelza Free.", "too_large");
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    return fail(400, "That wasn't a chat request.", "bad_request");
  }
  if (!body || !Array.isArray(body.messages) || body.messages.length === 0 || body.messages.length > 400) {
    return fail(400, "That wasn't a chat request.", "bad_request");
  }
  const models = candidates(body.model, cfg);
  if (models.length === 0) return fail(400, "That model isn't part of Caelza Free. Pick one from the list.", "model_not_offered");

  const minute = Math.floor(nowMs / 60000);
  const ipCount = await store.incr(`ip:${clientAddress(request)}:${minute}`, 120, nowMs);
  if (ipCount > cfg.perIpPerMinute) return fail(429, "Too many messages at once. Wait a minute and try again.", "slow_down");

  const used = await store.incr(`pool:${dayKey(nowMs)}`, 2 * 86400, nowMs);
  if (used > cfg.dailyRequests) return fail(429, POOL_EMPTY, "pool_empty");

  let last = null;
  for (const m of models) {
    const r = route(m);
    const url = `${r.upstream === "nim" ? NIM_URL : OPENROUTER_URL}/chat/completions`;
    let res;
    try {
      res = await fetchImpl(url, { method: "POST", headers: upstreamHeaders(r.upstream, cfg), body: JSON.stringify(cleanChat(body, r.model, cfg)) });
    } catch {
      last = 502;
      continue;
    }
    // A busy or broken model: try the next one (before anything is streamed back).
    if (res.status === 429 || res.status >= 500) {
      last = res.status;
      continue;
    }
    if (!res.ok) {
      // Never pass the upstream's words along: they can name our account.
      return fail(502, "The free model turned that request down. Try another model.", "upstream_refused");
    }
    const headers = { ...CORS, "Cache-Control": "no-store", "Content-Type": res.headers.get("content-type") ?? "application/json" };
    return new Response(res.body, { status: 200, headers });
  }
  return fail(last === 429 ? 429 : 502, "The free models are busy right now. Try again in a minute.", "upstream_busy");
}

/** GET /v1/pool: how much of today's pool is used, for the app's card (no one's data, just two numbers). */
export async function pool(cfg, store, nowMs = Date.now()) {
  const used = await store.get(`pool:${dayKey(nowMs)}`, nowMs);
  return json(200, { used, limit: cfg.dailyRequests, resets: "00:00 UTC" });
}

/**
 * The whole relay: routes by path.
 *
 * Caelza Plus / Pro (lib/paid.mjs) only come into it when the relay has a
 * way to pay switched on (Whop and/or Stripe) and the caller sent that
 * provider's key as a bearer (`cz_…` = Stripe, anything else = Whop); with
 * no bearer everything below is Caelza Free exactly as before. The free path
 * itself never reads or forwards what the caller sent as a key.
 */
export async function handle(request, env, opts = {}) {
  const cfg = settings(env);
  const store = opts.store ?? storeFor(env, opts.fetch);
  const fetchImpl = opts.fetch ?? fetch;
  const path = new URL(request.url).pathname.replace(/^\/api(?=\/)/, "").replace(/\/+$/, "");
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (path === "/v1/whop/webhook" && request.method === "POST") return whopBilling.webhook(request, env, store, opts.now);
  const pcfg = paid.paidSettings(env);
  // Paid credits must live in the shared store, never in one instance's memory.
  if (!opts.store && !pcfg.sharedStore) {
    pcfg.on = false;
    pcfg.whop.on = false;
    pcfg.stripe.on = false;
    pcfg.stripe.configured = false;
  }
  const nowMs = opts.now ?? Date.now();
  const base = { request, env, cfg, pcfg, store, fetchImpl, nowMs };
  const stripeCtx = () => ({
    ...base,
    stripe: opts.stripe ?? stripeBilling.stripeClient(env, opts.stripeFetch ?? fetch),
    mailer: opts.mailer ?? pickMailer(env, opts.mailFetch ?? fetch),
  });
  if (path.startsWith("/v1/stripe/")) {
    if (path === "/v1/stripe/webhook" && request.method === "POST") return stripeBilling.webhook(stripeCtx());
    if (path === "/v1/stripe/checkout" && request.method === "POST") return stripeBilling.checkout(stripeCtx());
    if (path === "/v1/stripe/key" && request.method === "GET") return stripeBilling.revealKey(stripeCtx());
    if (path === "/v1/stripe/lost-key" && request.method === "POST") return stripeBilling.lostKey(stripeCtx());
    if (path === "/v1/stripe/portal" && request.method === "POST") return stripeBilling.portal(stripeCtx());
    return fail(404, "Not here.", "not_found");
  }
  const bearer = pcfg.on ? paid.bearerOf(request) : "";
  const provider = paid.providerFor(bearer, pcfg);
  const licenseKey = provider ? bearer : "";
  if (licenseKey || path === "/v1/me") {
    const ctx = {
      ...stripeCtx(),
      provider,
      licenseKey,
      whop: opts.whop ?? whopBilling.whopClient(env, opts.whopFetch ?? fetch),
    };
    if (path === "/v1/me" && request.method === "GET") return paid.me(ctx);
    if (path === "/v1/models" && request.method === "GET") return paid.models(ctx);
    if (path === "/v1/chat/completions" && request.method === "POST") return paid.chat(ctx);
  }
  if (path === "/v1/models" && request.method === "GET") return listModels(cfg);
  if (path === "/v1/pool" && request.method === "GET") return pool(cfg, store, opts.now);
  if (path === "/v1/chat/completions" && request.method === "POST") return chat(request, cfg, store, fetchImpl, opts.now);
  if (path === "" || path === "/health") return json(200, { ok: true, models: offered(cfg).length });
  return fail(404, "Not here.", "not_found");
}
