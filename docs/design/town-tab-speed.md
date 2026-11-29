# The Town tab: how fast it opens, and the bigger option

The Town tab (pages/Town.tsx, patch 0041) frames Ether Hollow's own web build
from its own origin (`CAELZA_TOWN_URL`, else `url` in `<install root>/town.json`,
else `https://etherhollow.enlightenedrepublic.online/`). This note says what is
done for speed today, what the town costs to load, and what serving the town
from the device would take. That last part is **not built**: it is a few hundred
lines of gateway code plus a change on the town's side, not a small change.

## What it does today

- **Lazy.** Nothing about the town loads until the owner first opens the Town
  tab: Layout mounts `<TownKeeper />`, which renders nothing until the path is
  `/town` (no iframe, no request, no WebGL context).
- **Kept alive.** After the first visit the frame stays mounted and is only
  hidden (`display: none`) on other tabs, so coming back is instant and the town
  keeps its camera, its menus and its connection. Reload and "open in a new
  window" are in the tab's header; the Android shell sends the new window to the
  browser.
- **Loading state.** A card covers the frame until the town's page has loaded
  (then the town shows its own "Lighting the lanterns..." bar); after 20 s it
  offers to open the town in a new window instead.

## What the town costs

Measured on the live build (2026-11-29, Godot 4.3 web export):

| file | size | caching |
|---|---|---|
| `index.pck` | 339,340,640 B (≈ 324 MiB) | `public, max-age=0, must-revalidate` (ETag) |
| `index.wasm` | 35,376,909 B (≈ 34 MiB) | `public, max-age=0, must-revalidate` (vercel.json) |
| `index.html`, `index.js` | small | same |
| `version.json` | `{"v": "<hash>", "at": "<time>"}` | `no-store` |

- **Threads are off** (`GODOT_THREADS_ENABLED = false`), so the town needs no
  cross-origin isolation, and the frame works without COOP/COEP on either side.
  The dashboard's own `cross-origin-opener-policy: same-origin` does not affect a
  frame.
- **Repeat visits revalidate** (a 304 per file) instead of downloading again, as
  long as the browser kept the files. Chromium's disk cache keeps one entry only
  up to about 1/8 of the cache's size, so a 324 MiB `.pck` needs a cache of about
  2.6 GB: usually there on a desktop, often not on a phone. **On a phone the town
  will often download in full on every cold open.** Keeping the tab alive hides
  that within one session; it does not across sessions.

## Cheaper first: the town caches itself (town side)

Godot's web export can ship a service worker (the PWA option) that keeps
`index.pck` and `index.wasm` in Cache Storage, keyed by the build. That fixes
repeat opens in the frame, in a browser tab and on the phone alike, for a change
in the town's export preset, not in Caelza. In the frame the cache is
partitioned by the top-level site (the dashboard's origin), so the frame and a
normal tab keep separate copies. Recommended before the option below.

## The bigger option: the gateway serves the town from the device

What it would take:

1. **A cache on disk.** `<install root>/town-cache/<v>/` holds the export's files
   (`index.html`, `index.js`, `index.wasm`, `index.pck`, `index.audio.worklet.js`,
   the icons). About 375 MB per build, twice that while an update downloads.
2. **A version check.** The gateway reads the town's `version.json` (no-store) on
   start and every few hours; a new `v` downloads the files in the background into
   a new directory, checks the sizes against the export's `fileSizes`, swaps the
   pointer atomically and deletes the old build. On Android only on Wi-Fi (or with
   the owner's say-so), with the size shown first.
3. **Its own origin.** The town calls its own API at `window.location.origin`
   (`/api/agent`, `/api/live`, `/live/state.json`, cheers, ghosts). Served from the
   gateway's port those calls would land on the gateway's `/api`. So the cached
   town is served on a **second local port** (its own origin), with every path the
   cache does not hold reverse-proxied to the live town; or the town learns an
   API-base query parameter and the gateway serves it under `/town/` on its own
   port. Either way `frame-src` names that origin (api_town.rs already allows a
   `http://127.0.0.1:<port>` town).
4. **Headers.** `application/wasm` for `index.wasm` (streaming compile), the
   cache's own `Cache-Control: immutable` per build, and, only if the town ever
   turns threads on, `cross-origin-opener-policy: same-origin` +
   `cross-origin-embedder-policy: require-corp` on the town's pages **and** the
   dashboard, with `allow="cross-origin-isolated"` on the frame. The dashboard
   would then need CORP on everything it embeds; serving both from the device is
   what makes that manageable.
5. **The passport.** The town keeps the visitor's passport in its origin's
   localStorage, so a local origin starts as a new visitor; the town's own
   "type the passport code from your other device" moves it over once.

Size of the work: the downloader, the swap, the second listener and the proxy are
roughly 400 lines of Rust with tests, plus the settings line and the Android
Wi-Fi rule. Worth doing once the town ships the service worker above and phones
still open it slowly.
