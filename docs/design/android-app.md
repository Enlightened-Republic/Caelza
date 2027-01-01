# The Caelza Android app

Vision §3.3 and §9 (M7): the product people install is an app, not a Termux
session. Two surfaces, one Runtime: the web app (the Runtime's dashboard,
phone-first, a PWA) and a native companion that owns the Body. This document
is the app's architecture and the slices it ships in. `android/` is the code;
`android/README.md` the build.

## 1. What the app is

```
┌───────────────────────── Caelza (Android) ─────────────────────────┐
│ MainActivity: status strip (Runtime · Shizuku · Start/Stop · Update)│
│               WebView ──────────────▶ http://127.0.0.1:42617 (dashboard)
│ RuntimeService (foreground):  caelza daemon  ◀── runtime/current     │
│    the supervisor's ladder: restart, roll back to last-good, halt     │
│ ReleaseInstaller: GitHub release ─▶ sha256 ─▶ unpack ─▶ probe ─▶ install
│ BootReceiver: start again after a reboot                             │
│ BodyServer (M7b): the device tools over Shizuku as the Body's MCP     │
│   server on http://127.0.0.1:42618/mcp, the Runtime's `body` server   │
│ AndroidSensors (M7c): battery, the notification listener, clipboard,  │
│   location + wifi, camera2, the microphone, TTS, the torch            │
│ FirstRunActivity (M7d): the first run; two doors to a brain            │
│ LlamaRuntime + ModelStore (M7d): llama.cpp's Android build, the GGUFs, │
│   llama-server on :8080 beside the Runtime                            │
│ LogsActivity: the app's logs, secrets blanked; a bug report to share   │
│ (later) accessibility + MediaProjection for this phone's screen       │
└───────────────────────────────────────────────────────────────────────┘
```

The Runtime is the same `aarch64-linux-android` binary the Termux install
uses, built by `release.yml`; the app does not fork it. What the app replaces
is the bring-up: Termux:Boot becomes a foreground service and a boot
receiver, the loopback-ADB pairing becomes Shizuku, `termux-api` becomes the
normal Android APIs, and the install script becomes a button.

## 2. The Runtime inside the app (M7a, shipped)

**Layout.** `RuntimeStore` keeps the guard's layout under the app's files
dir, the way `caelza_body/runtime_guard.py` keeps it under `~/.caelza-body`:

```
files/runtime/<version>/caelza     one release, unpacked
files/runtime/current              the version the service runs (a pointer file)
files/runtime/last-good            what a crash loop falls back to
files/.caelza/config.toml          the Runtime's config: HOME is files/
files/.local/share/caelza/web/dist the dashboard, where the gateway looks
files/logs/daemon.log              the Runtime's output (rotated at 5 MB)
```

**Install.** `ReleaseInstaller.update()` is the guard's pipeline in Kotlin:
find the release (latest, or a tag; `0.1.0` means `v0.1.0`), pick the
`-aarch64-linux-android.tar.gz` asset and its `.sha256`, download (streamed
to disk, never held whole in a phone's heap), verify,
unpack into a work dir refusing any member that escapes it, **probe** the
binary there (`--version` must answer with the release's version;
`gateway start -p 42619` on a copy of the config must serve `/health` within
a minute and still be running; a port something else answers on is refused),
then install, move `current`, keep `last-good` on the version that was
running (the first install, or nothing else holding, promotes both), copy the
dashboard, prune to three versions never touching current, last-good or the
one still running. A binary that does not hold is never installed. The same
rules the Body's guard follows, with the same tests (`ReleaseInstallerTest`
drives it with a fake release whose `caelza` can crash or lie).

**Run.** `RuntimeService` is a foreground service (a persistent notification
is the price of surviving Doze). It runs `caelza daemon` with `HOME=files/`,
`TMPDIR=cache/`, `CAELZA_SUPERVISED=1`, output appended to `daemon.log`, and
the supervisor's ladder (`caelza_body/supervisor.py`): restart on exit with a
2 s pause; three exits in five minutes roll `current` back to `last-good`
and restart; a crash loop on last-good halts with a notification that says
so; a crash loop while another Runtime already answers on the gateway port
halts without a rollback (not the binary's fault). A version that has run for
ten minutes and still answers `/health` becomes `last-good` (the supervisor's
`RUNTIME_STABLE_AFTER`), so a later rollback lands on the last version that
held, not on the first one ever installed. A Start after a halt opens a fresh
crash window. A stop does not wait on the main thread: the process is asked
to exit and forced from a helper thread after five seconds, and the next
launch waits for the old one to let go of the port first; a supervise loop
that a stop has retired stands down instead of touching the new daemon's
state. `BootReceiver` starts the Runtime after a reboot only when the owner's
last word was Start, not Stop. `MainActivity` watches `/health` and shows the
dashboard the moment it answers. Start, Stop and Update are the strip's
buttons; the installer asks the service to restart after a new version probed
ok.

**Release.** A `v*` tag builds the app too (`release.yml`, job `app`) and
attaches `caelza-app-<version>.apk` with its `.sha256` to the GitHub release
beside the Runtime tarballs. `scripts/app_version.py` turns the tag into
`versionName` and `versionCode` (`v0.1.0` → `0.1.0`, `1000`: major × 10⁶ +
minor × 10³ + patch, so every later tag upgrades every earlier one; a build
without a tag is `0.0.0-dev` at code 1) and into `BuildConfig.BUILD_ID`, which
the bug report's header shows. The release build type signs with the keystore
the environment names (`CAELZA_KEYSTORE` + password, alias, key password; CI
decodes it from the `ANDROID_KEYSTORE_BASE64` secret and its three
companions); without one it signs with the debug key and CI names the APK
`-debug-signed`, installable for trying things but not upgradable to a
release-signed build. A broken app build never holds the Runtime's release
back (`continue-on-error`, like the experimental Android leg). The installers
pick their tarball by its `-<target>.tar.gz` suffix, so the APK beside it is
never mistaken for the Runtime (`tests/test_app_release.py` pins that from
both sides).

**Logs.** `Logs` on the strip opens `logs/LogsActivity.kt`: one chip per log
the app writes (`daemon.log` and the `.prev` its rotation leaves,
`llama-server.log`, the installer's `install.log`, the current binary's
`probe.log`, the Body's `device-actions.log`), the end of the chosen one in
monospace, Refresh, and Share. Share writes a bug report under
`cache/bugreport/` (`BugReport.render`: app and Runtime versions, device and
Android, the service's state lines, Shizuku, free storage and memory, then
each log's tail) and offers it through the share sheet as a text file, by a
`FileProvider` on `<applicationId>.files` that serves that directory and
nothing else. Secrets are blanked before anything is shown or shared
(`BugReport.scrub`: a key-ish name with `=` or `:` and its value, a bearer,
the prefixes providers give their keys, a secret in a URL's query;
`BugReportTest` pins the shapes and what stays). The shell and the first run
append the installer's lines to `install.log`, so a failed install is in the
report too. A halted Runtime ("needs a hand") puts a Logs button on the
shell's empty state.

**First config.** With no `config.toml`, the service writes one with the
gateway on `127.0.0.1:42617` and `require_pairing = true`, and the app pairs
its own shell (`runtime/GatewayPairing.kt`): the gateway writes an admin
token owner-only under its data dir at startup (`data/gateway-admin.token`),
and with it, from loopback, the app mints a pairing code
(`POST /admin/paircode/new`, what `caelza gateway get-paircode --new` calls)
and pairs (`POST /api/pair` as device "Caelza app (this phone)"). The bearer
token lives in the app's files (`gateway-token`), is checked against
`/api/status` at every start and renewed when the gateway no longer knows it
(the shell and the service both ask, through one process-wide lock, because
the gateway holds a single pending code and two mints at once would have one
side pair with a code the other just replaced; a pairing that fails leaves
the shell on its waiting screen and the next tick asks again),
goes on the app's own API calls (Cael's corpus loader) and is handed to the
dashboard before its scripts run: the shell opens `/health` on the gateway's
origin, drops the token into `localStorage` there, then navigates to the
dashboard, which finds itself paired. The shell trusts exactly that origin
(scheme, host and port, `Gateway.own`): the token is dropped only on the
gateway's own `/health`, and a link to anywhere else, in a chat or a memory,
opens in the phone's browser instead of inside the WebView, so a page cannot
take the dashboard or the token elsewhere. So no other app on the phone can use the
gateway's API, which was the open item in §6; a config the app wrote before
it could pair is turned on at the next start, and `require_pairing` is
re-asserted at every start.

**targetSdk 28.** From API 29 Android enforces W^X on app data: a binary the
app downloaded into `files/` cannot be executed. Three ways out:

| option | what it costs |
|---|---|
| **targetSdk 28** (chosen for now; Termux does the same) | no Play Store listing under current policy (sideload / F-Droid / own repo); the behaviour changes of 29+ are not applied to the app; Android 14 still installs it (it refuses only targets below 23) |
| the binary as `jniLibs/arm64-v8a/libcaelza.so`, run from `nativeLibraryDir` | updating the Runtime means a new APK: the guard's pull-a-release loop (M6) is lost, Forge's release never reaches the phone by itself |
| exec through `linker64` (`/system/bin/linker64 files/runtime/current/caelza`) | works on many devices with targetSdk 34, documented nowhere, SELinux-dependent; worth measuring on the REVVL before trusting it |

The decision is revisited after the first builds run on the test device (M7
open item); the code keeps the binary path in one place (`RuntimeStore`) so
the switch is local.

## 3. The Body in the app (M7b, shipped)

The Body's `device` group runs in the app over Shizuku, and the Body stays an
MCP server: `RuntimeService` serves it on loopback over Streamable HTTP
(`body/BodyServer.kt`), exactly as `caelza-body serve --http` does, behind
the same bearer token file (`files/.caelza-body/run/http-token`, created
once, 0600), with `/health` open and `/mcp` locked, the Host header checked.
The Runtime's config gets a `[[mcp.servers]] name = "body"` entry with
`transport = "http"`, `url = "http://127.0.0.1:42618/mcp"` and the token in
`headers.Authorization`, plus `[mcp_bundles.body]`, an `[agents.main]` that
carries it and the `phone` risk profile, appended on first start to whatever
the config lacks (`RuntimeStore.ensureBodyWiring`); a config the dashboard
already shaped keeps its own agent. The risk profile, the playbooks and the
dashboard do not change.

**The contract** is the Python Body's, pinned from both sides. The tool
names, descriptions, argument schemas and safety classes (read-only /
destructive / neutral) are compared against `caelza-body list-tools` in
`android/app/src/test/fixtures/body-tools.json` (written by
`scripts/android_body_fixtures.py`, checked current by
`tests/test_android_body.py`, checked matched by `BodyToolsTest`); every
destructive call needs its `reason`, written to
`.caelza-body/logs/device-actions.log` in the same tab-separated line; a
removal snapshots the full package list into `.caelza-body/snapshots/` first
and refuses when the list came back empty; screenshots land in
`.caelza-body/tmp/` and come back as image content. The playbook reads
(`device_debloat_plan`, `device_suspects`, `device_foreground`,
`device_health`) are `caelza_body/agent/playbooks.py` in Kotlin
(`body/Playbooks.kt`), with its tables exported to `debloat-tables.json` so
the two lists cannot drift, and `PlaybooksTest` / `BodyToolsTest` replay the
same recorded phone (`tests/fixtures/playbooks`, the REVVL snapshot) that
`tests/test_playbook_evals.py` does.

**The transport.** Everything runs as shell commands in Shizuku's process
(`Shizuku.newProcess`, reached by reflection since the library keeps it
private), which holds adb's uid: `pm`, `settings`, `appops`, `input`,
`screencap`, `uiautomator`, `dumpsys`, `logcat` answer exactly as they do
over `adb shell` from Termux, so the parsers and the recordings hold. The
binder path (`IPackageManager`, `IAppOpsService` straight over Shizuku) is a
later refinement, not a contract change. Shizuku not running, or the
permission not granted, is a degraded Body: the tool answers `needs Shizuku:
<what to do>` (exit 127, as a missing `adb` reads on Termux), `device_list`
shows `self` unreachable, nothing crashes.

**Not in the app's Body:** the fleet tools (`device_pair`, `device_unpair`,
`device_join`, `device_tag`) need `adb` and the registry and stay with the
Python Body; a phone can run both (the app's Body yields the port to a Termux
Body already serving on 42618, and says so in the strip). The sensors are §4.
`body.privilege = "shizuku"` in the vision is this Body.

## 4. The sensors (M7c, shipped)

The Termux:API sensors are the normal Android APIs inside the app
(`body/AndroidSensors.kt`), answering in the shapes `termux-api` prints so
the nine `sensors_*` tools keep the Python Body's names, schemas and classes
(pinned in `body-tools.json` like the device tools, the `device` argument
`accept_device` adds included) and the dashboard's Bodies page reads them
unchanged:

| tool | Android |
|---|---|
| `sensors_battery` | the sticky `ACTION_BATTERY_CHANGED` intent + `BatteryManager` (percentage, status, plugged, temperature, health, current) |
| `sensors_notifications` | a bound `NotificationListenerService` (`CaelzaNotificationListener`), read when asked; nothing stored |
| `sensors_clipboard_get` / `_set` | `ClipboardManager` (from Android 10 only the app in front may read; the tool says so) |
| `sensors_location` | quick: `WifiManager` + the keyless IP lookup (`IpGeo`, the Python `_ipgeo`'s two services); gps / network: `LocationManager.getCurrentLocation`, the last known fix as the fallback |
| `sensors_camera_photo` | camera2: a preview nobody sees for 900 ms so exposure and focus settle, then a still at about 1080p, JPEG, oriented |
| `sensors_mic_record` | `MediaRecorder` to .m4a (AAC in MPEG-4), 1 to 60 s |
| `sensors_tts_speak` | `TextToSpeech` in the agent's chosen voice (`agents/<alias>/voice.json`: the phone voice by name, speed and pitch), or its ElevenLabs voice as MP3 from the gateway's `POST /api/voice/<alias>/speak` with the app's own paired token, played with `MediaPlayer`; the phone's own voice when the gateway cannot speak, the answer saying why; returning once done |
| `sensors_torch` | `CameraManager.setTorchMode` on the back camera with a flash |

Each capability is a runtime permission or a Settings switch
(`SensorPermissions`: camera, microphone, location; notification access has
no prompt, so the strip opens its Settings page). A missing one is a degraded
tool, `error: needs the camera permission: Settings › Apps › Caelza ›
Permissions › Camera`, never a crash; `sensors_battery` and quick location
need nothing. The strip's third line says what is missing and offers to ask;
the Cael-led first run (M7d) will ask for each with its reason. Captures go
to `.caelza-body/tmp/` under the names the Python Body uses
(`cam-<stamp>.jpg`, `mic-<stamp>.m4a`) and photos come back as image
content. The tools are tested over a fake phone (`SensorToolsTest`); the
framework calls themselves (`AndroidSensors`) are the next thing to try on the
REVVL. The `AccessibilityService` for `device_ui_dump` / `device_input`
without Shizuku and MediaProjection for `device_screencap` of this phone move
to M7d: Shizuku's `uiautomator`, `input` and `screencap` cover them today.

## 5. First run, and the local model (M7d, shipped)

The first run (`firstrun/FirstRunActivity.kt`, the copy in `strings.xml`) is
eight steps, each skippable and reachable again from the shell's `Set up`.
Cael led it until the Ether Hollow rebuild (2026-12-28); a phone that has him
keeps him, and a new one is not given him (`CaelzaCli.hasCael`). The steps: hello; the Runtime installed (the M7a installer); a brain through one
of the two doors of §3.4; Shizuku explained, opened, asked; the permissions
with their reasons; the battery exemption
(`ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS`); a word about a hub and
Tailscale; start. `FirstRun.kt` is the shape without Android in it (the
steps, what each door writes, the line about the phone), so the tests walk
it.

**The two doors** write what `scripts/model-setup.sh` and `caelza quickstart`
write on Termux, through the installed Runtime's own `caelza config set
--no-interactive <path> <value>` (`runtime/CaelzaCli.kt`, `HOME` set to the
files dir), so the Runtime validates every value and encrypts a key itself:

- **Free and local.** `model/ModelLadder.kt` is `scripts/model_ladder.py`'s
  phone branch (every phone gets Qwen3 1.7B with its thinking off, one file
  for the agent; "Use the thinker" gets DeepSeek R1, the 7B from 6 GB
  and the 1.5B below, its thinking capped; the same notes and server flags,
  word for word; the GGUF pins exported to `model-ladder.json` and compared in
  both suites). Why: on a phone's CPU reading the prompt is the slow part, and
  R1 7B over a 3,500-token prompt took about ten minutes to answer a hello. The runner is
  **llama.cpp's own prebuilt Android arm64 release**, `llama-<tag>-bin-android-arm64.tar.gz`
  (`llama-server` with its shared libraries beside it, RPATH `$ORIGIN`, the
  CPU variant picked at run time), pinned by tag and sha256
  (`model/LlamaRuntime.kt`, `b11960` at the time of writing) and laid out as
  `files/runtime/llama/<tag>/llama-server` with a `current` pointer, the way
  the Runtime's versions are; no cross-build of our own. The GGUFs go to
  `files/.caelza/models` (where `~/.caelza/models` is on Termux), downloaded
  resumably through a `.part` file, hashed as they stream and refused on a
  mismatch (`model/ModelStore.kt`, `VerifiedDownload`), verified once (a
  marker beside the file). `serve.json` names the model; `RuntimeService`
  runs `llama-server -m <gguf> --host 127.0.0.1 --port 8080 --threads N
  --threads-batch N -c 6144 --jinja --reasoning off -np 1 --cache-ram 512`
  (N the performance cores; the thinker `-c 8192 --reasoning-format deepseek
  --reasoning-budget 512` instead) before the daemon, restarts it when it exits and gives up after three exits
  in ten minutes; the strip's Runtime line shows the model loading or serving.
  The config gets `providers.models.llamacpp.local.model` and
  `agents.main.model_provider = "llamacpp.local"`. Where Cael exists he is kept as `agents.cael`
  on `llamacpp.guide` with the `guide` profile (readonly, `deny_all_tools`);
  Cael's workspace gets `SOUL.md` from the bundled `guide/cael.system.md`
  (a copy in `assets/`, pinned equal by `tests/test_android_body.py`) and the
  `IDENTITY.md` card in `CaelzaCli.kt`, refreshed when the Runtime starts.
- **Bring your own key.** Two wheels (`NumberPicker`s in the brand's
  colours) and one box: the provider, then one of its models, then the key
  pasted once. The wheels spin the curated catalog `bundle/models.json`,
  bundled as `assets/models.json` byte for byte (`firstrun/ModelCatalog.kt`
  reads it; `ModelCatalogTest` and `tests/test_setup_page.py` pin the copy;
  `python3 scripts/model_catalog.py sync` refreshes it): the eight providers
  most people bring a key for and, per provider, our picks (best, fast and
  cheap, strongest, free) with a last row to type any model name. The dashboard's
  `/setup` spins the same file (vision M4 phase 4a). What gets written is
  unchanged: `providers.models.<provider>.default.api_key` and `.model`,
  `agents.main.model_provider = "<provider>.default"` (the dotted alias the
  Runtime resolves), and an existing Cael on the same provider with the guide profile.
  The key goes to the Runtime's encrypted store, never into a chat.

The dashboard's quickstart stays the configuration surface; the app only gets
the owner to the first working turn. W^X (§2) applies to `llama-server` as it
does to the Runtime: both are downloaded binaries run from the files dir
under targetSdk 28. Not yet run on a device: the download and verification
are tested over a fake server and archive; the first real `llama-server`
start on the REVVL is the next thing to try.

**Cael's corpus** (shipped after M7d). The guide answers from the docs the
way every agent remembers: `guide/corpus.jsonl` (built by
`scripts/cael_corpus.py` from the FAQ, the READMEs and the owner-facing pages
of the Runtime's book, at most 900 characters a chunk) is bundled as
`assets/cael-corpus.jsonl`, and `RuntimeService` loads it once the gateway
answers (`guide/CaelCorpus.kt`: one upsert per chunk through `POST
/api/memory` for `agents.cael`, category `core`, a fingerprint marker under
the config dir so each corpus version goes in once; after the load the
`docs/*` chunks the bundled corpus no longer carries are deleted, as
`load --prune` does, since the keys are dense per page and a page that shrank
would otherwise leave a stale tail; only a phone that has Cael loads it; one that keeps
failing stores is given up on after three, not asked once per chunk).
The Runtime's per-turn recall (FTS5 under the sqlite backend) puts the
matching passages in his context; Cael keeps no tools. Proven against the
real binary: `tests/test_cael_corpus_e2e.py` (set `CAELZA_BIN`) starts a
gateway with Cael on a fake provider, loads the corpus through the real
`/api/memory`, and checks that one turn with him carries the FAQ chunk that
answers the question. That run also found the Runtime's memory write scanner
refusing four chunks (a URL and the word "token" on one line read as
exfiltration), so the build now carries the scanner's rules at the default
`threat_scan = "on"` and leaves such chunks out; a stricter gateway's refusals
at load time count as left out, not failed, in both loaders.

**The launcher icon** (shipped after M7d). The brand mark as an adaptive icon:
`brand/make_assets.py --android android/app` renders the mark alone onto the
foreground layer, inside the 66 dp circle every launcher shape shows, the
cosmic backdrop's nebula as the background layer, and the mark's silhouette as
a VectorDrawable (`drawable/ic_launcher_monochrome.xml`), which Android 13
tints for themed icons and the Runtime notification uses as its status-bar
icon. The layers are committed under `res/mipmap-*` and the brand CI job runs
`--check`, so they stay in step with `brand/tokens.json`;
`tests/test_android_icon.py` pins the wiring and the safe zone.
[`screens/launcher-icon.png`](screens/launcher-icon.png) shows what a round
and a squircle launcher make of it, and the whole layer.

## 6. Open items

- **W^X** (§2): measure `linker64` and the native-library payload on the
  REVVL before settling the targetSdk.
- **The Body's binder path.** `IPackageManager` / `IAppOpsService` over the
  Shizuku binder instead of `pm` / `appops` in a shell; faster, no parsing,
  but hidden-API stubs to carry. Measure first.
- **The local model on the REVVL.** The 1.5B Q4 needs about 1.5 GB resident
  beside the Runtime and the app on a 3.5 GB phone; measure, and if it is too
  tight, the first run should say so and lead with the key door.
- **Moving the llama.cpp pin.** A new tag means a new sha256 in
  `LlamaRuntime.kt` and the manifest; the old build stays installed until
  `prune()`. A `runtime_update`-style tool for it is not written.
- **This phone's screen without Shizuku.** The accessibility service for
  `device_ui_dump` / `device_input` and MediaProjection for `device_screencap`.
- **Distribution beyond the GitHub release.** The APK ships on each release
  (§2 "Release"); the release keystore still has to be made and put in the
  repo's secrets (`android/README.md`), an own F-Droid-style repo is not set
  up, and Play needs targetSdk 34.
- **Foreground service type.** With targetSdk 28 none is required; the move
  to 34 needs `FOREGROUND_SERVICE_SPECIAL_USE` and its declaration.
- **Tests on a device.** Instrumented tests (`connectedDebugAndroidTest`) for
  the service and the WebView on an emulator in CI; the JVM tests cover the
  pipeline and the store today.
