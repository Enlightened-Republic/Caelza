# Caelza for Android

The native companion (vision §3.3, milestone M7): the app people install
instead of a Termux session. It hosts the Runtime binary as a foreground
service, shows the Runtime's own dashboard in a WebView shell, serves the
Body (the phone's device tools over Shizuku, its sensors through the Android
APIs) to the Runtime as an MCP server on loopback, runs the free local model
beside the Runtime, and leads the owner through the first run. Four slices: the shell
(M7a), the device tools (M7b), the sensors (M7c), the first run and the local
model (M7d); [`../docs/design/android-app.md`](../docs/design/android-app.md)
has the architecture and what is still open.

```
android/
├── settings.gradle.kts, build.gradle.kts, gradle/libs.versions.toml   Gradle 8.14 + AGP 8.13 + Kotlin 2.2, versions pinned
├── gradlew                                                            the wrapper (JDK 17+; the sandbox and CI use 21)
└── app/
    ├── build.gradle.kts            applicationId tech.enlightenedrepublic.caelza; minSdk 28, targetSdk 28 (see below), compileSdk 36
    └── src/main/java/tech/enlightenedrepublic/caelza/
        ├── MainActivity.kt         the shell: status strip + the dashboard WebView over the gateway on loopback
        ├── logs/LogsActivity.kt    the logs on the phone: one chip per log, the end of it, Refresh, Share (a bug report through a FileProvider)
        ├── logs/BugReport.kt       the sources, tails at a line boundary, secrets blanked, the report's text
        ├── RuntimeService.kt       `caelza daemon` as a foreground service with the supervisor's ladder
        ├── BootReceiver.kt         start the Runtime again after a reboot
        ├── runtime/RuntimeStore.kt  runtime/<version>/caelza, current, last-good, the config and the web dist
        ├── runtime/ReleaseInstaller.kt  the guard's pipeline: release → download → sha256 → unpack → probe → install
        ├── runtime/CrashLoop.kt, runtime/Gateway.kt
        ├── shizuku/ShizukuStatus.kt  where Shizuku stands (not running / permission needed / ready)
        ├── body/BodyServer.kt      the Body as an MCP server on 127.0.0.1:42618 (/mcp behind the token, /health open)
        ├── body/BodyTools.kt       the device tools: names, schemas, classes and behaviour of the Python Body's
        ├── body/Playbooks.kt       the playbook parsers and the debloat tables (caelza_body/agent/playbooks.py in Kotlin)
        ├── body/Shell.kt, body/ShizukuShell.kt  the shell user through Shizuku, shaped as adb.run shapes it
        ├── body/Sensors.kt, body/AndroidSensors.kt  the sensors_* tools' phone: battery, notifications, clipboard, location, camera, mic, TTS, torch
        ├── body/CaelzaNotificationListener.kt, body/SensorPermissions.kt  the status-bar listener; what is granted and how to ask
        ├── body/BodyHome.kt        files/.caelza-body: run/http-token, logs/device-actions.log, snapshots/, tmp/
        ├── firstrun/FirstRunActivity.kt, firstrun/FirstRun.kt  the first run: the steps, the two doors, what each writes
        ├── model/ModelLadder.kt    scripts/model_ladder.py's phone branch: the chat model and the R1 thinker, pinned
        ├── model/ModelStore.kt     files/.caelza/models: resumable, verified downloads; serve.json
        ├── model/LlamaRuntime.kt   llama.cpp's Android build, pinned by tag + sha256, under files/runtime/llama/<tag>/
        └── runtime/CaelzaCli.kt    `caelza config set --no-interactive` through the installed Runtime; Cael's workspace
```

## Build

```sh
cd android
./gradlew assembleDebug testDebugUnitTest      # needs ANDROID_HOME (or local.properties: sdk.dir=…) with platform 36 + build-tools 35.0.0
adb install app/build/outputs/apk/debug/app-debug.apk
```

CI builds the same ([`.github/workflows/android.yml`](../.github/workflows/android.yml))
and keeps the APK as an artifact. A `v*` tag builds the release APK as well
([`release.yml`](../.github/workflows/release.yml), job `app`) and attaches it
to the GitHub release beside the Runtime tarballs as `caelza-app-<version>.apk`
with its `.sha256`. The version comes from the tag through
[`scripts/app_version.py`](../scripts/app_version.py) (`v0.1.0` → versionName
`0.1.0`, versionCode `1000`; a build without a tag is `0.0.0-dev` at code 1,
which any tagged APK upgrades), passed to Gradle as `-P` properties:

```sh
./gradlew assembleRelease $(python3 ../scripts/app_version.py v0.1.0 --gradle)
```

The release build type signs with the keystore the environment names
(`CAELZA_KEYSTORE`, `CAELZA_KEYSTORE_PASSWORD`, `CAELZA_KEY_ALIAS`,
`CAELZA_KEY_PASSWORD`; CI decodes it from the repo secrets
`ANDROID_KEYSTORE_BASE64` and the three passwords/alias of the same names
with the `ANDROID_` prefix). Without one it signs with the debug key, so the
build still installs, and CI names that APK `-debug-signed`: good for trying
things, but Android will not upgrade it to a release-signed build (uninstall
first). To make the keystore once:

```sh
keytool -genkeypair -v -keystore caelza-release.jks -alias caelza -keyalg RSA -keysize 4096 -validity 10000
base64 -w0 caelza-release.jks     # → the ANDROID_KEYSTORE_BASE64 secret
```

The unit tests run on the JVM: the release
installer against a fake release (a tarball with a shell-script `caelza` that
answers `--version` and serves `/health` through python3, or crashes, or lies
about its version), the store's pointers and pruning, the crash loop, the
gateway port; and the Body over a recorded phone (`tests/fixtures/playbooks`,
the REVVL package snapshot, the same recordings `tests/test_playbook_evals.py`
replays): the four playbook reads end to end, the audit lines and snapshots
of the destructive tools, the sensors over a fake phone, the MCP server over
real HTTP, the model ladder against the Python ladder's export, the model
store over a fake server (resume, a server that ignores `Range`, tampered
bytes, a dead connection), llama.cpp's archive laid out from a fake tarball,
`caelza config set` through a fake `caelza`, the first run's steps and
doors, and the contract against the Python server's `list-tools`
(`app/src/test/fixtures/`, written by `../scripts/android_body_fixtures.py`).

## What the shell does

1. **Install the Runtime**: the latest release's `caelza-<version>-aarch64-linux-android.tar.gz`
   from this repo, verified against its `.sha256`, unpacked and **probed** in
   a work dir (`caelza --version` must match, `caelza gateway start` must
   serve `/health` on a free port, on a copy of the config) before it is
   installed under the app's files dir. `current` moves to it; `last-good`
   stays on the version that was running (the first install is both). The
   dashboard (`web/dist`) goes where the gateway looks for it.
2. **Run it**: `RuntimeService` starts `caelza daemon` with `HOME` set to the
   app's files dir (so the config is `files/.caelza/config.toml`, written with
   the gateway on loopback behind pairing on first start; the app pairs its
   own shell with the gateway's admin token, `runtime/GatewayPairing.kt`), logs to
   `files/logs/daemon.log`, restarts it when it exits, rolls `current` back to
   `last-good` on a crash loop, and halts with a notification when last-good
   itself loops or when another Runtime already holds the gateway port. A
   boot receiver starts it again after a reboot.
3. **Show the dashboard**: the WebView loads `http://127.0.0.1:42617/` as soon
   as `/health` answers and drops back to the shell when it stops.
4. **Serve the Body**: with the Runtime, `RuntimeService` starts the Body's
   MCP server on `127.0.0.1:42618` (`/mcp` behind the bearer token in
   `files/.caelza-body/run/http-token`, `/health` open) and makes sure the
   Runtime's config names it (`[[mcp.servers]] name = "body"`, `transport =
   "http"`, the token in `headers.Authorization`, the `body` bundle, an
   `[agents.main]` that carries it, the `phone` risk profile). The sixteen
   `device_*` tools are the Python Body's: the same names, schemas and safety
   classes, a `reason` on every destructive call written to
   `.caelza-body/logs/device-actions.log`, a package snapshot before a
   removal. They run as shell commands in Shizuku's process, which is what
   `adb shell` gives the Termux Body.
5. **Sense**: the nine `sensors_*` tools are the Android APIs behind
   `termux-api`'s answers: battery, the status bar (a notification listener
   the owner turns on in Settings), the clipboard, location (quick: wifi + a
   city from the public IP; gps / network: coordinates), a photo (camera2),
   a recording (`MediaRecorder`), text to speech, the torch. A permission not
   granted makes the tool answer `needs the camera permission: Settings › …`;
   the strip's third line lists what is missing and `Grant` asks.
6. **Shizuku**: the strip says where it stands and asks for the permission
   through Shizuku's own prompt. Without it the Body still serves; its device
   tools answer `needs Shizuku: <what to do>` instead of running.
7. **The first run**: on the first launch (and from `Set up` any time) the
   app walks the owner through eight steps: the Runtime
   installed, a brain chosen, Shizuku, the permissions with their reasons,
   the battery exemption, a word about hubs, start. The brain has two doors.
   *Free and local* downloads llama.cpp's prebuilt Android build (pinned by
   tag and sha256) and one GGUF for the agent: Qwen3 1.7B with its
   thinking off, or with "Use the thinker" DeepSeek R1 by RAM (the 1.5B under
   6 GB, the 7B above), verified against the ladder's pins, then runs
   `llama-server` on `127.0.0.1:8080` beside the Runtime (thinking off or
   capped, one slot, the prompt cache in RAM, the performance cores only),
   which is where the Runtime's `llamacpp` provider looks. *Bring
   your own key* takes an Anthropic, OpenAI or OpenRouter key and model. Both
   doors write the config through the installed Runtime's own `caelza config
   set`. The dashboard then has the owner name the agent, dress it and move
   it into Ether Hollow. No Cael is made; a phone an earlier version made
   him on keeps him, and he follows the brain the owner picks.

## The Mind inside the app (off by default)

A first step toward a phone that has long-term memory with no PC and no
Termux. It is behind a build switch and no release turns it on, so the app
people install still joins a Mind on another device.

- **What runs.** One release asset, `caelza-mind-android-arm64-<version>.tar.gz`
  ([`../mind/android/pack.py`](../mind/android/pack.py)): Node for Android arm64
  (Termux's `nodejs-lts` build with the shared libraries it needs, started with
  `LD_LIBRARY_PATH` so it runs from the app's files), the service from
  `caelza-mind-<version>.tgz`, and a `better-sqlite3` answered by Node's own
  `node:sqlite` ([`../mind/android/shim`](../mind/android/shim)), so nothing is
  compiled on the phone. `vec0.so` is built with the NDK for 16 KB pages.
- **Where it lives.** `files/runtime/mind/<version>/` with a `current` pointer,
  beside the Runtime's versions and llama.cpp's (`mind/MindRuntime.kt`). The
  brains, the tokens and the service's config are in `files/.xanima`, outside
  the versioned directory.
- **Who starts it.** `RuntimeService`, before the daemon, and it keeps it
  running: an exit is a restart, three exits in ten minutes is a pause of a
  few minutes and then another try. Its output is in `files/logs/mind.log`.
- **Whose port.** The service's usual port is 18790, and a phone can have
  something else on it (a Mind in Termux, another app's). That one answers
  `/health` like ours and refuses our agents' keys, so the app does not go by
  "something answers": a port is ours when a key this app minted is accepted
  there (`mind/MindPort.kt`). If a stranger holds the port, the Mind moves to
  a free one and writes where it is to `files/.xanima/caelza-mind-url`, which
  the Runtime's memory backend reads on every call, so nothing is
  reconfigured or restarted. *Turn on memory* finishes only when the Mind
  serves and accepts every agent's key; otherwise it says so in plain words
  and the backend is left alone. The gateway checks the same before it moves
  a memory (`POST /api/mind/move` answers 409).
- **Cael.** On a PC Cael's key for the Mind only reads, so with the Mind on
  his manual has nowhere to live. In this build, on the phone, his key can
  write (an older read-only key is replaced at the next start), and his
  manual is moved into his own private brain like any other memory. He still
  has no inner life. PC installs are unchanged.
- **The inner life.** The agent's personality (the first run's pick) becomes
  its traits in the Mind: the app asks the gateway's `POST /api/mind/traits`
  before the Mind first starts, and again after a start for an install from
  before, restarting the Mind once if something new was written. The Memory
  page shows what the agent's turn opens with (`GET /api/mind/turn`, read
  the way a turn reads it), and Home draws its mood, needs and wants
  (`GET /api/mind/inner`).
- **How it is turned on.** Making an agent turns it on by itself (the
  dashboard's `MindKeeper`), and so does the Memory page's *Turn on memory*.
  Both ask the app through `window.caelzaShell.mindInstall()`; `mind/MindSetup.kt` unpacks the
  archive, mints one token per agent into `.xanima/tokens`, turns on the inner
  life in the service's `config.json` and flips the switch file; the page then
  sets `memory.backend = "xanima"` as it does on a PC.

Build the app with the switch on (a debug build; it will not install over a
release-signed app):

```sh
./gradlew assembleDebug -PcaelzaMindOnPhone=true
```

`.github/workflows/mind-android.yml` packs the archive on every change, runs it
under Android's own linker on an arm64 runner, and keeps the archive and that
debug APK as artifacts. To try the archive on a phone without the app:

```sh
adb push caelza-mind-android-arm64-<version>.tar.gz /data/local/tmp/mind.tar.gz
adb push mind/android/smoke.mjs /data/local/tmp/smoke.mjs
adb shell 'cd /data/local/tmp && rm -rf cm && mkdir cm && tar -xzf mind.tar.gz -C cm && \
  R=/data/local/tmp/cm; HOME=/data/local/tmp TMPDIR=/data/local/tmp LD_LIBRARY_PATH=$R/lib \
  OPENSSL_CONF=$R/etc/openssl.cnf SSL_CERT_FILE=$R/etc/cert.pem SSL_CERT_DIR=$R/etc/certs OPENSSL_MODULES=$R/lib/ossl-modules \
  $R/bin/node smoke.mjs --cli $R/mind/node_modules/xanima-server/dist/cli.js --require-vec'
```

The environment matters. This Node is Termux's build and has Termux's paths
compiled in. On a phone that has Termux installed, Termux's `openssl.cnf` is
there but belongs to another app, and without `OPENSSL_CONF` node stops at
startup with `OpenSSL configuration error ... Permission denied`. The bundle
carries an `etc/openssl.cnf` that sets nothing; the app names it for every
process it starts (`MindRuntime.environment`), and the workflow's smoke job
runs beside an unreadable Termux `openssl.cnf` to keep it so.

In the debug app, an archive pushed to `files/caelza-mind-android-arm64.tar.gz`
(`adb shell run-as tech.enlightenedrepublic.caelza cp /data/local/tmp/mind.tar.gz files/caelza-mind-android-arm64.tar.gz`)
is installed instead of a release's, so it can be tried before a release holds one.

### The memories that were there before

Turning the Mind on switches the Runtime's memory to it. What the agent
already remembered is in the Runtime's own store (`files/.caelza`, SQLite)
and would be left behind, so the gateway copies it first
(`GET|POST /api/mind/move`, `runtime/overlay/crates/caelza-gateway/src/api_mind_move.rs`):

- It reads each agent's own memory the way `/api/memory` does and writes each
  entry into that agent's brain with the calls the `xanima` backend makes for
  a live turn: a conversation turn as an episode, anything else as a node,
  with its category, kind and importance.
- A moved memory says where it came from (the tag `moved:device-memory`, or
  `meta.source` on an episode) and when it was first written (the tag
  `at:<time>`, or `meta.original_timestamp`). The Mind stamps its own time on
  what it writes and takes none from a caller, so inside the Mind a moved
  memory is as old as the move.
- A ledger per agent, `files/.caelza/mind-move/<agent>.json`, records what was
  moved. A second run sends nothing; a run that failed part-way carries on
  from the ledger. The old store is never changed or deleted.
- The Memory page runs it after the Mind answers and before it switches the
  backend, and shows the counts. If the Mind is not answering, nothing is
  switched.
- A brain whose token is read-only takes nothing, and the page says so. That
  is Cael: his token carries `read` alone, here as on a PC.

### A test build that installs over the released app

A phone that has the released app has an agent in it, and a debug-signed APK
cannot replace that app. `release.yml` can build one that can, from a branch,
without making a release:

```sh
gh workflow run release.yml --ref <branch> -f mind_test=true
```

That run builds the Runtime and the Mind from the branch and then the app
(`app_mind_test`) with the Mind switched on, signed with the release key. The
result is the workflow artifact `mind-test-app`, nothing else: no tag, no
release, and the app's own Update never offers it.

- **Version.** `<manifest version>-mind.<run number>`, with the versionCode of
  the manifest's version (`0.8.15-mind.7` is 8015). Android installs an APK
  over one with the same versionCode when the signing key is the same, and
  refuses only a lower one. The next real release has a higher code, so the
  app's Update offers it and it installs over the test build.
- **What it carries.** The run's own Runtime and Mind are inside the APK
  (`assets/bundled`, `runtime/Bundled.kt`), because a branch build has no
  release to download them from. On its first start the app installs the
  bundled Runtime over the installed one through the guard (checksum, probe,
  `last-good` kept); *Turn on memory* installs the bundled Mind. The agent,
  its workspaces and its config are not touched. The APK is about 90 MB.
- **Going back.** Installing the released APK of the same version again is
  not a downgrade and Android allows it; the Runtime the test build installed
  stays until the next release replaces it.

## targetSdk 28, on purpose

From API 29 on, Android refuses to execute a binary the app wrote into its own
files dir (W^X). The whole point of the guard is pulling a new Runtime release
without shipping a new APK, so the app targets 28, as Termux does. The
alternatives (the binary as a `jniLibs` payload updated only with the APK, or
the `linker64` exec trick) are weighed in the design doc; the choice is
revisited once the first builds run on the REVVL.
