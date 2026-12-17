# Caelza relay (Free, Plus, Pro)

The small server behind **Caelza Free** and, with a Whop license key,
**Caelza Plus / Pro** (see [Paid plans](#paid-plans-caelza-plus--pro) below).

**Caelza Free.** The app's Caelza Free brain is an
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
used/limit, two numbers), `GET /health`. Paid plans add `GET /v1/me` and
`POST /v1/whop/webhook`, and `/v1/models` + `/v1/chat/completions` with a
license key as the bearer.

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

Paid plans (all optional; nothing paid happens until `WHOP_API_KEY` and
`OPENROUTER_API_KEY` are both set):

| Name | What | Default |
|---|---|---|
| `WHOP_API_KEY` | ER's Whop Account API key, needs `member:basic:read` (secret) | none: paid plans off, a bearer is ignored and it's Caelza Free |
| `WHOP_WEBHOOK_SECRET` | The webhook's signing secret, the whole `ws_…` string as Whop shows it (secret) | none: `/v1/whop/webhook` answers 503 |
| `WHOP_PLAN_PLUS` | Comma list of Whop plan ids (`plan_…`) that are Caelza Plus | none |
| `WHOP_PLAN_PRO` | Comma list of Whop plan ids that are Caelza Pro | none |
| `WHOP_PACK_PLANS` | Credit-pack plans: `planId:credits,…`; credits are dollars or `small` / `medium` / `large` ($2.50 / $5.50 / $12) | none |
| `PLUS_MODELS` | Comma list of OpenRouter model ids for Plus | `deepseek/deepseek-v4.1-flash`, `google/gemini-3.8-flash`, `openai/gpt-6-luna`, `minimax/minimax-m3.1-flash`, `anthropic/claude-haiku-5.5` |
| `PRO_MODELS` | Comma list for Pro | Plus + `anthropic/claude-sonnet-5.5`, `openai/gpt-6.2-sol`, `google/gemini-4-hydrogen` (Claude Sonnet + mid-priced; nothing else above ~$3/M in or ~$15/M out) |
| `PLUS_MONTHLY_CREDITS`, `PRO_MONTHLY_CREDITS` | Model credits per billing period, in dollars of ER's real cost | 4, 12 |
| `TRIAL_CREDITS` | Credits while the membership is `trialing` | 0.50 |
| `PLUS_MAX_TOKENS`, `PRO_MAX_TOKENS` | Cap on each answer's length | 4096, 8192 |
| `PAID_PER_MINUTE` | Burst limit per license key per minute | 30 |
| `PAID_MAX_DEVICES` | Devices per license key | 3 |
| `PAID_MAX_BODY_BYTES` | Cap on a paid request's size | 1000000 |
| `PAID_FALLBACK_COST` | Charged when an answer comes back without `usage.cost` (dollars) | 0.01 |
| `WHOP_CACHE_SECONDS` | How long a key lookup is reused | 600 |
| `WHOP_API_BASE` | Whop API address (`https://sandbox-api.whop.com/api/v1` to test in Whop's sandbox) | `https://api.whop.com/api/v1` |
| `WHOP_API_VERSION` | `Api-Version-Date` pin | `2026-12-16-2` |
| `PAID_PAUSED` | `1` stops paid chats for everyone at once | off |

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

## Paid plans (Caelza Plus / Pro)

People who don't want their own API key buy **Caelza Plus** or **Caelza Pro**
on Whop and get a license key by email. There are no accounts or passwords:
the license key is the login, and Whop handles billing, cancelling, refunds
and tax. The app's Caelza Plus card writes a `custom.caelza_plus` provider with
uri = this relay's `/v1` and api_key = the license key. No ER key is ever in the app.

What the relay does with `Authorization: Bearer <license key>`
(`lib/paid.mjs`, Whop calls in `lib/whop.mjs`):

1. **Looks the key up on Whop**: `GET /api/v1/memberships/{license key}`
   (Whop's current API retrieves a membership by id or license key). `active`,
   `trialing` and `completed` work; `past_due`, `canceled`, `expired` get a
   plain message. The answer is cached in Upstash for about 10 minutes, under
   the key's SHA-256: the key itself is never stored, logged or sent back. A
   `mem_…` membership id is not accepted as a key.
2. **Holds a key to 3 devices.** The app sends `X-Caelza-Device: <id>`; the
   first 3 distinct ids a key is used from are remembered (in Upstash, hashed).
   A 4th is refused. Resetting the license key on Whop gives a new key with a
   fresh 3. Chats without the header are refused ("update the app").
3. **Picks the tier** from the membership's Whop plan id (`WHOP_PLAN_PLUS`,
   `WHOP_PLAN_PRO`) and allows only that tier's models (`auto` = the tier's
   list in order, skipping a busy one). Also: a `max_tokens` cap per tier and
   a burst limit per key.
4. **Checks credits.** Each billing period (Whop's `current_period_start` /
   `current_period_end`, else the calendar month in UTC) a key has its plan's
   credits: Plus $4, Pro $12, and $0.50 while on the free trial. Credit packs
   are spent only after those, and they don't expire. With nothing left the
   answer is a 402: "You've used this month's credits. They refill on
   <date>. Grab a credit pack or pick another model." Nothing switches to
   Caelza Free by itself.
5. **Charges the real cost.** It asks OpenRouter for `usage: {include: true}`
   and charges `usage.cost` (plan credits first, then packs). Streamed answers
   pass through untouched while the last chunk's `usage` is read. An answer
   without a cost is charged `PAID_FALLBACK_COST`.

`GET /v1/me` (with the key) returns the card's numbers: tier, status, plan
credits used/left, pack balance, renew date, models. `GET /v1/models` with the
key lists that tier's models.

`POST /v1/whop/webhook` takes Whop's webhooks, signature checked (Standard
Webhooks: HMAC-SHA256 over `id.timestamp.body`, keyed with the whole `ws_…`
secret, at most 5 minutes old):

- `payment.succeeded` for a credit-pack plan (`WHOP_PACK_PLANS`) adds the pack
  to that Whop user's balance, once per payment id (Whop delivers at least once).
- `refund.created` / `refund.updated` whose status is `succeeded`, for a
  credit-pack payment, takes that pack's credits back from the user's pack
  balance (never below 0: credits already spent aren't owed back). Once per
  payment, even when both events arrive or there are two refunds. A refund
  that arrives before its payment's `payment.succeeded` stops the pack being
  credited at all. Refunds are taken back in full, even a partial refund.
- any `membership.*` event (Whop's current API sends `membership.updated` when
  a membership deactivates; there is no `went_invalid` event any more) drops
  that membership's cached lookup, so a cancel or failed payment stops access
  on the next message instead of up to 10 minutes later.

### Setting it up on Whop

Try it all in Whop's sandbox first (sandbox.whop.com, `WHOP_API_BASE=https://sandbox-api.whop.com/api/v1`,
its own API key and webhook); production keys look the same, so never mix them.

1. **Product**: create a product "Caelza Plus" (one product can hold every
   plan) and turn on the **software license key** experience, so each
   membership gets a license key that Whop emails to the buyer.
2. **Subscription plans**, each monthly, renewing, with a **3-day free trial**:
   Caelza Plus $9.99 and Caelza Pro $24.99. Copy each plan id (`plan_…`)
   into `WHOP_PLAN_PLUS` / `WHOP_PLAN_PRO`.
3. **Credit packs**, one-time payments: Small $5, Medium $10, Large $20.
   Put their plan ids in `WHOP_PACK_PLANS`, e.g.
   `plan_aaa:small,plan_bbb:medium,plan_ccc:large`. A pack only helps someone
   with an active Plus/Pro key, so say so on the product page.
4. **API key**: Dashboard → Developer → create an API key that can read
   members (`member:basic:read`). Put it in `WHOP_API_KEY`.
5. **Webhook**: Dashboard → Developer → Create webhook, URL
   `https://caelza-free-relay.vercel.app/v1/whop/webhook` (or the relay's own
   domain), events `payment.succeeded`, `membership.updated`,
   `refund.created` and `refund.updated` (the refund events need the
   `webhook_receive:refunds` permission). Copy the
   signing secret (the `ws_…` string, as is) into `WHOP_WEBHOOK_SECRET`.
6. **Vercel**: add the variables above as secrets in the relay project, keep
   `UPSTASH_REDIS_REST_*` set (paid credits must not live in one instance's
   memory), redeploy, and check `/health`. Put a hard monthly limit on the
   OpenRouter key as the last line of defence.

## Tests

`node --test test/relay.test.mjs` (also run by `tests/test_connections.py`). A
fake upstream and a fake Whop answer; no network and no real key.
