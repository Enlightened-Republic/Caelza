# Caelza Free relay

The small server behind **Caelza Free**. The app's Caelza Free brain is an
OpenAI-compatible provider pointed here (`runtime/overlay/web/src/lib/freeTier.logic.ts`),
with no key in it. This relay holds Enlightened Republic's provider keys and
forwards each chat to a free model: OpenRouter's `:free` models, or NVIDIA NIM.

- **One shared pool, first come first served.** A global count of requests per
  UTC day (`FREE_DAILY_REQUESTS`). No limit per phone. When the pool is empty,
  everyone gets the plain message "Today's free pool is used up…" until midnight UTC.
- **Flood guard only.** A burst limit per address per minute
  (`FREE_IP_PER_MINUTE`), a size cap, `max_tokens` capped, only the listed models.
- **Keys live in the host's environment, nowhere else.** The caller's own
  `Authorization` header is never forwarded; an upstream's error words are never
  passed back (they can name our account).
- No dependencies. Plain Web `Request`/`Response`, so it runs on Vercel
  (`api/relay.mjs` + `vercel.json`) or Cloudflare Workers (`worker.mjs` +
  `wrangler.toml`).

Routes: `GET /v1/models`, `POST /v1/chat/completions`, `GET /v1/pool` (today's
used/limit, two numbers), `GET /health`.

## Settings (environment variables)

| Name | What | Default |
|---|---|---|
| `OPENROUTER_API_KEY` | ER's OpenRouter key (secret) | none: OpenRouter models are not offered |
| `NVIDIA_NIM_API_KEY` | ER's NVIDIA NIM key (secret) | none: `nim/` models are not offered |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | The shared counter (secret token) | none: each server instance counts on its own, fine for a first try only |
| `FREE_MODELS` | Comma list of model ids; `nim/…` go to NIM, the rest must end in `:free` | a few OpenRouter free models + two NIM ones (`nim/nvidia/nemotron-3.5-super-vl-120b-a12b`, `nim/nvidia/nemotron-3-ultra-550b-a55b`) |
| `FREE_DAILY_REQUESTS` | The shared pool per UTC day | 2000 |
| `FREE_IP_PER_MINUTE` | Flood guard per address | 20 |
| `FREE_MAX_TOKENS` | Cap on each answer's length | 1024 |
| `FREE_MAX_BODY_BYTES` | Cap on a request's size | 400000 |
| `FREE_PAUSED` | `1` turns Caelza Free off for everyone at once | off |

## Switching it on (Vercel)

1. Make (or reuse) a **Vercel** account and an **OpenRouter** account; add an
   **NVIDIA build** account (build.nvidia.com) for NIM if wanted. Optional but
   recommended: a free **Upstash** Redis database for the shared counter.
2. Create the keys: OpenRouter → Settings → Keys (set a credit limit on the key);
   NVIDIA build → "Get API key"; Upstash → the database's REST URL and token.
3. `cd relay && npx vercel` (link a new project, root `relay/`), then add the
   variables above in the project's Settings → Environment Variables. Never put a
   key in this folder or in the app.
4. `npx vercel --prod`. Check `https://<project>.vercel.app/health` says
   `"ok": true` and a model count above 0, and `/v1/models` lists them.
5. Try it from the app before shipping: Connections → Caelza Free → "Relay
   address (for testing)" → `https://<project>.vercel.app/v1`.
6. To ship it: set `FREE_RELAY_DEFAULT` in
   `runtime/overlay/web/src/lib/freeTier.logic.ts` to that address (a custom
   domain is nicer, e.g. `https://free.<your domain>/v1`) and release.

It is live at `https://caelza-free-relay.vercel.app` (OpenRouter + NVIDIA NIM),
and that is the app's built-in `FREE_RELAY_DEFAULT`. Caelza Free is still off
until the owner turns it on.

NIM retires models now and then (an old id answers HTTP 410). If `/health`
shows fewer models or a NIM model fails, check build.nvidia.com and update
`DEFAULT_MODELS` in `lib/relay.mjs` (or the `FREE_MODELS` variable).

Cloudflare instead: `npx wrangler deploy` from `relay/`, and
`npx wrangler secret put OPENROUTER_API_KEY` (and the others) for each secret.

## Tests

`node --test test/relay.test.mjs` (also run by `tests/test_connections.py`). A
fake upstream answers; no network and no real key.
