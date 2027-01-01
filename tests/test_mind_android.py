"""The Mind inside the Android app (first step, behind a switch that is off).

A phone-only owner has no PC and no Termux, so the app has to carry a Mind it
can run itself. `mind/android/pack.py` packs one archive for a release: Node
for Android arm64 (Termux's build, with the shared libraries it needs, started
with LD_LIBRARY_PATH so it runs from the app's own files), the service from
`caelza-mind-<version>.tgz`, and `mind/android/shim`, which answers
`better-sqlite3` with Node's own `node:sqlite` so nothing is compiled on the
phone. The app (`mind/MindRuntime.kt`, `mind/MindSetup.kt`) unpacks it, mints
the tokens, and its foreground service runs it beside the Runtime; the Memory
page asks the app through `window.caelzaShell`.

These tests pin that wiring and run what can run without a phone: the packer
against a made-up apt repository, the shim under this machine's Node, and the
whole service through the shim when a Mind tarball is at hand
(CAELZA_MIND_TGZ=<caelza-mind-*.tgz>). mind-android.yml runs the packed
archive under Android's own linker.
"""
from __future__ import annotations

import hashlib
import importlib.util
import io
import json
import lzma
import os
import shutil
import struct
import subprocess
import tarfile
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parents[1]
DIR = REPO_ROOT / "mind" / "android"
PACK = DIR / "pack.py"
SMOKE = DIR / "smoke.mjs"
SHIM = DIR / "shim"
APP = REPO_ROOT / "android" / "app"
SRC = APP / "src" / "main" / "java" / "tech" / "enlightenedrepublic" / "caelza"
MIND_KT = (SRC / "mind" / "MindRuntime.kt").read_text(encoding="utf-8")
SETUP_KT = (SRC / "mind" / "MindSetup.kt").read_text(encoding="utf-8")
SERVICE_KT = (SRC / "RuntimeService.kt").read_text(encoding="utf-8")
MAIN_KT = (SRC / "MainActivity.kt").read_text(encoding="utf-8")
BRIDGE_KT = (SRC / "web" / "ShellBridge.kt").read_text(encoding="utf-8")
GRADLE = (APP / "build.gradle.kts").read_text(encoding="utf-8")
RELEASE = (REPO_ROOT / ".github" / "workflows" / "release.yml").read_text(encoding="utf-8")
WORKFLOW = (REPO_ROOT / ".github" / "workflows" / "mind-android.yml").read_text(encoding="utf-8")
CI_SMOKE = (DIR / "ci_smoke.sh").read_text(encoding="utf-8")
ANDROID_YML = (REPO_ROOT / ".github" / "workflows" / "android.yml").read_text(encoding="utf-8")
WEB = REPO_ROOT / "runtime" / "overlay" / "web" / "src"

spec = importlib.util.spec_from_file_location("caelza_mind_android_pack", PACK)
pack = importlib.util.module_from_spec(spec)
spec.loader.exec_module(pack)


def node_version() -> tuple[int, int]:
    node = shutil.which("node")
    if not node:
        return (0, 0)
    out = subprocess.run([node, "-p", "process.versions.node"], capture_output=True, text=True).stdout.strip()
    major, minor, *_ = (out or "0.0").split(".")
    return (int(major), int(minor))


needs_node_sqlite = pytest.mark.skipif(node_version() < (22, 13), reason="node:sqlite with loadExtension needs Node 22.13 or later")


# --- names and the switch ------------------------------------------------------------------


def test_the_asset_name_is_one_string_everywhere_and_is_never_taken_for_another_asset():
    name = f"{pack.ASSET_PREFIX}0.9.0.tar.gz"
    assert name == "caelza-mind-android-arm64-0.9.0.tar.gz"
    assert 'const val ASSET_PREFIX = "caelza-mind-android-arm64-"' in MIND_KT
    assert 'fun assetName(version: String): String = "$ASSET_PREFIX$version.tar.gz"' in MIND_KT
    assert "caelza-mind-android-arm64-*.tar.gz" in RELEASE and "caelza-mind-android-arm64-*.tar.gz" in WORKFLOW
    # The app and the guard find the Runtime as the asset ending in -<target>.tar.gz.
    assert not name.endswith("-aarch64-linux-android.tar.gz")
    # mind/install.sh, mind/windows-install.ps1 and api_mind_install.rs find the PC's Mind as caelza-mind-*.tgz.
    assert not name.endswith(".tgz")
    install = (REPO_ROOT / "mind" / "install.sh").read_text(encoding="utf-8")
    assert r"/^caelza-mind-.+\.tgz$/" in install
    rust = (REPO_ROOT / "runtime" / "overlay" / "crates" / "caelza-gateway" / "src" / "api_mind_install.rs").read_text(encoding="utf-8")
    assert 'n.starts_with("caelza-mind-") && n.ends_with(".tgz")' in rust
    assert "const val PORT = 18790" in MIND_KT and "pub const MIND_PORT: u16 = 18790;" in rust


def test_the_switch_is_off_unless_a_build_asks_for_it():
    assert '(findProperty("caelzaMindOnPhone") as String?)?.trim()?.lowercase() == "true"' in GRADLE
    assert 'buildConfigField("boolean", "MIND_ON_PHONE", caelzaMindOnPhone.toString())' in GRADLE
    # No tag build turns it on: the released app is unchanged. The one place release.yml names the
    # switch is the phone test build, which only a dispatch that asks for it runs.
    assert "caelzaMindOnPhone" not in ANDROID_YML
    tagged = RELEASE[:RELEASE.index("\n  app_mind_test:\n")] + RELEASE[RELEASE.index("\n  release:\n"):]
    assert "caelzaMindOnPhone" not in tagged and "caelzaBundleDir" not in tagged
    start = SERVICE_KT[SERVICE_KT.index("private fun startMind()"):]
    assert start.split("\n")[1].strip() == "if (!BuildConfig.MIND_ON_PHONE) return", "off: the service never looks for a Mind"
    assert "if (!mind.enabled || version == null)" in start, "on: only once the owner turned memory on and it is installed"
    install = MAIN_KT[MAIN_KT.index("private fun mindInstall()"):]
    assert "if (!BuildConfig.MIND_ON_PHONE || !MindJob.begin()) return" in install
    report = MAIN_KT[MAIN_KT.index("private fun mindReport()"):]
    assert 'if (!BuildConfig.MIND_ON_PHONE) return ""' in report, "off: the page gets no answer and keeps the gateway's word"
    assert "fun mindInstall()" in BRIDGE_KT and "fun mindStatus(): String = mindReport()" in BRIDGE_KT
    # The gateway still says a phone joins a Mind: that sentence is what an app without the switch shows.
    rust = (REPO_ROOT / "runtime" / "overlay" / "crates" / "caelza-gateway" / "src" / "api_mind_install.rs").read_text(encoding="utf-8")
    assert "The phone app joins a Mind instead of running one" in rust


def test_the_service_runs_the_mind_beside_the_runtime_with_the_environment_that_frees_node_from_termux():
    for call in ("startMind()", "stopMind()"):
        assert SERVICE_KT.count(call) >= 3, f"{call} on start, restart and stop"
    assert "awaitMind()" in SERVICE_KT[SERVICE_KT.index("private suspend fun supervise()"):], "the daemon reads its memory backend at start: the Mind gets a moment first"
    assert "ProcessBuilder(mind.serveCommand(version, port))" in SERVICE_KT
    assert "pb.environment().putAll(mind.environment(version, cacheDir))" in SERVICE_KT
    env = MIND_KT[MIND_KT.index("fun environment("):]
    for key in ('"HOME" to home.path', '"LD_LIBRARY_PATH" to File(dir(version), "lib").path', '"XANIMA_HOME_OVERRIDE" to home.path', '"TMPDIR" to tmp.path', 'env["SSL_CERT_FILE"]'):
        assert key in env
    assert "runs-on: ubuntu-24.04-arm" in WORKFLOW and "termux/termux-docker:aarch64" in WORKFLOW
    assert "nothing loaded from Termux" in CI_SMOKE and "--require-vec" in CI_SMOKE


def test_every_launcher_names_the_bundles_own_paths_so_an_unreadable_termux_cannot_stop_node():
    """Termux's prefix is compiled into this Node. On a phone with Termux installed its openssl.cnf
    exists and cannot be read from another uid, which stopped node at startup on a REVVL."""
    assert set(pack.BUNDLE_ENV) == {"LD_LIBRARY_PATH", "OPENSSL_CONF", "SSL_CERT_FILE", "SSL_CERT_DIR", "OPENSSL_MODULES"}
    env = MIND_KT[MIND_KT.index("fun environment("):MIND_KT.index("private fun point(")]
    smoke = SMOKE.read_text(encoding="utf-8")
    readme = (REPO_ROOT / "android" / "README.md").read_text(encoding="utf-8")
    for name, value in pack.BUNDLE_ENV.items():
        rel = value.removeprefix("{root}/")
        assert f'"{name}"' in env, f"the app sets {name}"
        assert rel in MIND_KT, f"the app points {name} at {rel}"
        assert f'export {name}="$R/{rel}"' in CI_SMOKE, f"the CI run sets {name}"
        assert f"{name}=$R/{rel}" in readme, f"the documented phone command sets {name}"
        if name != "LD_LIBRARY_PATH":  # (the caller's: node could not have started smoke.mjs without it)
            assert f"env.{name} = join(bundle, " in smoke, f"smoke.mjs gives its children {name}"
    # MindSetup's CLI calls (token mint) and the service's `serve` both take that environment.
    assert "pb.environment().putAll(mind.environment(version, tmp))" in SETUP_KT
    assert "pb.environment().putAll(mind.environment(version, cacheDir))" in SERVICE_KT
    # An archive packed before the bundle carried the file still gets one.
    assert "File(unpacked, OPENSSL_CNF).let { if (!it.isFile)" in MIND_KT
    # CI reproduces the phone: root makes Termux's openssl.cnf unreadable, the run is not root's, and
    # a control proves node does fail there without OPENSSL_CONF before anything else is trusted.
    for line in ("chmod 000 $P/etc/tls/openssl.cnf", "chmod 000 $P/etc/tls", "chown -R 0:0 $P/etc/tls", 'docker exec --user "$uid:$uid"', "ci_smoke.sh /opt/caelza"):
        assert line in WORKFLOW, line
    assert 'if [ -z "$uid" ] || [ "$uid" = 0 ]; then uid=1000; fi' in WORKFLOW
    control = CI_SMOKE[:CI_SMOKE.index('export OPENSSL_CONF=')]
    assert 'if out="$("$R/bin/node" -e 1 2>&1)"; then' in control and "*openssl.cnf*)" in control
    assert "unset LD_PRELOAD NODE_OPTIONS OPENSSL_CONF" in control


def test_the_app_does_what_the_pcs_install_does_for_tokens_and_the_inner_life():
    rust = (REPO_ROOT / "runtime" / "overlay" / "crates" / "caelza-gateway" / "src" / "api_mind_install.rs").read_text(encoding="utf-8")
    assert 'if agent == "cael" { "read" } else { "read,write" }' in rust
    # On a PC Cael's key only reads, as before. On a phone that runs its own Mind it can write, so
    # his manual has somewhere to live once the Mind is the memory (the owner has not decided this
    # for a release yet: it is behind the same switch as the rest).
    assert 'fun scopesFor(agent: String): String = "read,write"' in SETUP_KT
    assert "val readers = readOnlyAgents(tokenList(version))" in SETUP_KT, "a key that could only read is replaced by one that can write"
    assert 'wanted["provision"] = "provisioner" to "provision"' in SETUP_KT and 'wanted.push(("provision".into(), "provisioner".into(), "provision".into()));' in rust
    assert '"token", "mint", "--agent", agent, "--scopes", scopes, "--json"' in SETUP_KT
    assert 'val inner = brain.optJSONObject("innerLife") ?: return false' in SETUP_KT, "an innerLife the owner set, on or off, stays"
    assert 'JSONObject().put("excludeAgents", JSONArray(listOf("cael")))' in SETUP_KT
    # The page's card is the PC's: the app answers in /api/mind/install's shape.
    lib = (WEB / "lib" / "mind.ts").read_text(encoding="utf-8")
    assert "if (app) return Promise.resolve(app.report);" in lib and "app.shell.mindInstall();" in lib
    logic = (WEB / "pages" / "mind.install.logic.ts").read_text(encoding="utf-8")
    assert "export function parseAppMind" in logic and "export function appMindShell" in logic
    page = (WEB / "pages" / "Memory.tsx").read_text(encoding="utf-8")
    assert "info.via === 'app'" in page and "No PC, no Termux, no account" in page
    for field in ("can_install", "installed", "healthy", "running", "finished", "ok", "stage", "detail", "done", "total", "log", "error"):
        assert f'.put("{field}"' in SETUP_KT, field


def test_the_minds_port_is_ours_only_when_our_own_key_is_accepted_there():
    """The first phone test: another Mind (one in Termux) already held 18790. It answered /health,
    the app took it for its own, the page switched the agent's memory to it, and every call was
    refused. Something answering proves nothing; a key this app minted being accepted does."""
    port = (SRC / "mind" / "MindPort.kt").read_text(encoding="utf-8")
    assert "!taken(saved) -> Choice(saved, adopt = false, moved = false)" in port
    assert "ours(saved) -> Choice(saved, adopt = true, moved = false)" in port
    assert "else -> Choice(free(), adopt = false, moved = true)" in port, "a stranger on the port: the Mind moves, it is never adopted"
    assert 'conn.setRequestProperty("Authorization", "Bearer $token")' in port and "if (conn.responseCode != 200) return false" in port
    supervise = SERVICE_KT[SERVICE_KT.index("private suspend fun superviseMind("):SERVICE_KT.index("private fun launchMind(")]
    assert "ours = { key != null && MindProbe.accepts(it, key) }" in supervise
    assert "mind.publishUrl(choice.port)" in supervise, "the Runtime is told where the Mind is, with no config change"
    assert "MindProbe.accepts(choice.port, key, 1_500) else Gateway.healthy(choice.port, 1_000)" in supervise, "up means ours"
    # It is kept running: an exit is a restart, three exits a pause, never the end.
    assert "return" not in supervise.split("mindCrashes.tripped(now)")[1].split("delay(RESTART_DELAY_MS)")[0]
    assert "delay(MIND_COOLDOWN_MS)\n                mindCrashes.reset()\n                continue" in supervise
    assert "another Mind already answers" not in SERVICE_KT
    # The Runtime's side: the URL file is read on every call, and can only move the port on this device.
    xanima = (REPO_ROOT / "runtime" / "overlay" / "crates" / "caelza-memory" / "src" / "xanima.rs").read_text(encoding="utf-8")
    assert 'pub const LIVE_URL_FILE: &str = "~/.xanima/caelza-mind-url";' in xanima and 'const val URL_FILE = "caelza-mind-url"' in MIND_KT
    assert "if configured != DEFAULT_URL {\n        return configured.to_string();" in xanima
    assert '.strip_prefix("http://127.0.0.1:")' in xanima
    assert xanima.count("self.url()") == 3 and 'format!("{}/mcp", self.settings.url)' not in xanima
    # Turn on memory: done only when the Mind serves and accepts every agent's key; else plain words.
    install = MAIN_KT[MAIN_KT.index("private fun mindInstall()"):MAIN_KT.index("private fun mindReport()")]
    assert "refused = MindProbe.refused(state.port, mind.tokens())" in install and "MindJob.fail(MindProbe.notOurs(port, refused))" in install
    assert "Gateway.healthy(MindRuntime.PORT" not in install, "health alone is not the test any more"
    # The gateway does not move or let the page switch either (api_mind_move.rs), and CI stands a
    # foreign listener up: the Rust tests, the app's unit tests and the real service in the smoke test.
    move = (REPO_ROOT / "runtime" / "overlay" / "crates" / "caelza-gateway" / "src" / "api_mind_move.rs").read_text(encoding="utf-8")
    assert "let refused = preflight(&mind, &agents).await;" in move and "StatusCode::CONFLICT" in move
    assert move.index("let refused = preflight(&mind, &agents).await;") < move.index("match move_entries(&mind, &alias, &entries, &path, &backend, budget).await")
    assert "fn a_foreign_listener_on_the_minds_port_is_told_from_our_own_before_anything_moves()" in move
    test = (APP / "src" / "test" / "java" / "tech" / "enlightenedrepublic" / "caelza" / "mind" / "MindPortTest.kt").read_text(encoding="utf-8")
    assert "fun a_foreign_listener_on_the_minds_port_moves_the_mind_and_ours_is_used_as_it_is()" in test
    assert "a key from another Mind is refused (401) and this Mind's own is accepted" in SMOKE.read_text(encoding="utf-8")


def test_the_phone_agent_gets_its_traits_and_a_new_one_gets_the_mind_by_itself():
    traits = (SRC / "mind" / "MindTraits.kt").read_text(encoding="utf-8")
    assert '"http://127.0.0.1:$gatewayPort/api/mind/traits"' in traits, "the gateway's own route, the one a PC install uses"
    install = MAIN_KT[MAIN_KT.index("private fun mindInstall()"):MAIN_KT.index("private fun mindReport()")]
    assert install.index("MindTraits().sync(gatewayPort, gatewayToken)") < install.index("RuntimeService.start(this@MainActivity)"), \
        "before the Mind starts: it reads its config then"
    assert "scope.launch { syncMindTraits() }" in SERVICE_KT and "if (result.written) {" in SERVICE_KT, "an install from before gets them, and one restart of the Mind"
    assert 'if (inner.has("excludeAgents") || !inner.has("traitsByAgent")) return false' in SETUP_KT, "Cael stays out even when the traits came first"
    # What a turn opens with, for the Memory page; Home draws the same inner life from /api/mind/inner.
    api = (REPO_ROOT / "runtime" / "overlay" / "crates" / "caelza-gateway" / "src" / "api_mind.rs").read_text(encoding="utf-8")
    assert "pub async fn handle_mind_turn(" in api
    assert 'handle.turn_context_for_agent(Some(&agent), None, "", false)' in api, "read the way a turn reads it"
    assert "caelza_memory::create_memory_for_agent(&config, &agent, None)" in api
    # A new agent's Mind is seen through on any page (lib/mind.ts asks the app's own bridge first), and
    # what the device remembered comes along before the backend is switched.
    keeper = (WEB / "components" / "MindKeeper.tsx").read_text(encoding="utf-8")
    assert "await startMindInstall();" in keeper
    assert keeper.index("await moveMemories();") < keeper.index("await patchConfig(installBackendOps());")
    page = (WEB / "pages" / "Memory.tsx").read_text(encoding="utf-8")
    assert "<InnerCard agent={currentAgent} label={currentLabel}" in page and "did not reach a turn just now" in page


def test_release_yml_packs_it_after_the_mind_and_attaches_it():
    assert "\n  mind_android:\n" in RELEASE
    job = RELEASE[RELEASE.index("\n  mind_android:\n"):RELEASE.index("\n  release:\n")]
    assert "needs: mind\n" in job and "continue-on-error: true" in job
    assert "./mind/android/build_vec0.sh" in job and "python3 mind/android/pack.py --mind" in job
    assert "node mind/android/smoke.mjs --cli" in job, "the pack is run before it is attached"
    assert "name: caelza-mind-android\n" in job, "the artifact matches the release job's caelza-* pattern"
    assert "needs: [build, windows, app, mind, mind_android]" in RELEASE


def test_a_phone_test_build_is_release_signed_carries_what_it_needs_and_is_never_a_release():
    """The owner's phone has the released app and an agent in it. A build from this branch has to
    install over that app (the release key, a versionCode that is not lower) and has no release to
    take its Runtime and its Mind from, so it carries them."""
    assert "  workflow_dispatch:\n    inputs:\n      mind_test:\n" in RELEASE
    assert "        type: boolean\n        default: false\n" in RELEASE
    assert "  MIND_TEST: ${{ inputs.mind_test }}\n" in RELEASE
    text = RELEASE[RELEASE.index("\n  app_mind_test:\n"):RELEASE.index("\n  release:\n")]
    assert "    if: ${{ github.event_name == 'workflow_dispatch' && inputs.mind_test }}\n" in text, "a tag push never runs it"
    assert "    needs: [build, mind_android]\n" in text
    # Never a release: the release job is for tags and does not wait for this one; the artifact's
    # name is outside the pattern the release job collects; nothing here talks to the releases API.
    release = RELEASE[RELEASE.index("\n  release:\n"):]
    assert "    if: github.ref_type == 'tag'\n    needs: [build, windows, app, mind, mind_android]\n" in release
    assert "pattern: caelza-*" in release and "app_mind_test" not in release
    assert "          name: mind-test-app\n" in text
    assert "name: caelza-" not in text.replace("name: caelza-aarch64-linux-android", "").replace("name: caelza-mind-android", ""), \
        "the only caelza-* names here are the two artifacts it downloads"
    assert 'name="mind-test-app-${{ steps.version.outputs.ver }}.apk"' in text
    for word in ("softprops", "gh release", "git tag", "git push"):
        assert word not in text, word
    # The release key or nothing: a debug-signed APK cannot replace the installed app.
    assert "a phone test build must carry the release signature" in text and "exit 1" in text
    assert "debug-signed" not in text.replace("No debug-signed fallback here", "")
    for secret in ("ANDROID_KEYSTORE_BASE64", "ANDROID_KEYSTORE_PASSWORD", "ANDROID_KEY_ALIAS", "ANDROID_KEY_PASSWORD"):
        assert f"${{{{ secrets.{secret} }}}}" in text, secret
    assert "echo \"$KEYSTORE" not in text and "cat \"$RUNNER_TEMP/release.keystore\"" not in text, "the keystore is never printed"
    # The version: a pre-release of the manifest's version, at that version's code. The same code
    # installs over the released app (Android refuses a lower one only) and the next release's is higher.
    assert 'ver="$base-mind.$GITHUB_RUN_NUMBER"' in text
    assert 'code="$(python3 scripts/app_version.py "v$base" --github | sed -n \'s/^code=//p\')"' in text
    for arg in ("-PcaelzaVersionCode=${{ steps.version.outputs.code }}", "-PcaelzaMindOnPhone=true", "-PcaelzaBundleDir=${{ runner.temp }}/bundle"):
        assert arg in text, arg
    spec = importlib.util.spec_from_file_location("caelza_app_version", REPO_ROOT / "scripts" / "app_version.py")
    app_version = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(app_version)
    assert app_version.app_version("v0.8.15")["code"] == 8015 < app_version.app_version("v0.8.16")["code"]
    # Every artifact of such a run carries that one version, so the app's installers know the names.
    assert RELEASE.count('if [ "${MIND_TEST:-}" = true ]; then ver="$(sed -n -E') == 4
    assert RELEASE.count('if [ "${MIND_TEST:-}" = true ]; then id="v$ver"; fi') == 2, "the crates are stamped with it (stamp_version.py reads the build id)"
    for f in ('"caelza-$ver-aarch64-linux-android.tar.gz"', '"caelza-mind-android-arm64-$ver.tar.gz"', 'sha256sum -c "$f.sha256"'):
        assert f in text, f
    assert "path: ${{ runner.temp }}/bundle/bundled" in text
    # The Android build unpacks a bare .gz among the assets (the first test build arrived as .tar and the
    # app would not have known it): the archives go in under .bin, and the job proves what the APK holds.
    assert 'mv "$f" "$f.bin"' in text and 'const val STORED = ".bin"' in (SRC / "runtime" / "Bundled.kt").read_text(encoding="utf-8")
    assert 'grep -F "assets/bundled/$f.bin"' in text and "inside the APK does not match its checksum" in text
    # The app's side: the assets dir is added only when the build names one, and the service and the
    # Memory page's install read from it.
    assert 'sourceSets.getByName("main").assets.srcDir(caelzaBundleDir)' in GRADLE and "if (caelzaBundleDir != null) {" in GRADLE
    bundled = (SRC / "runtime" / "Bundled.kt").read_text(encoding="utf-8")
    assert 'const val DIR = "bundled"' in bundled
    supervise = SERVICE_KT[SERVICE_KT.index("private suspend fun supervise()"):]
    assert supervise.index("installBundledRuntime()") < supervise.index("catchUpWithTheApp()")
    assert "ReleaseInstaller(store, prober = ProcessProber(home = filesDir), log = { BugReport.append(installLog, it) }).update(archive = archive)" in SERVICE_KT, \
        "through the guard: checksum, probe, last-good"
    assert "Bundled.mindAsset(bundledNames)" in MAIN_KT and "ReleaseInstaller.verifySha256(tarball, it.readText())" in MIND_KT
    # The ordinary jobs a phone test does not need stand down for it, and run as before for a tag.
    assert "  app:\n    name: Android app\n    if: ${{ !inputs.mind_test }}\n" in RELEASE
    assert "  stage:\n    name: Stage tree for Windows\n    if: ${{ !inputs.mind_test }}\n" in RELEASE


def test_the_scripts_parse():
    compile(PACK.read_text(encoding="utf-8"), str(PACK), "exec")
    bash = shutil.which("bash")
    if bash and os.name != "nt":  # (on Windows `bash` is WSL's, which does not see this path)
        subprocess.run([bash, "-n", (DIR / "build_vec0.sh").as_posix()], check=True)
    vec = (DIR / "build_vec0.sh").read_text(encoding="utf-8")
    assert "-Wl,-z,max-page-size=16384" in vec and "sha256sum -c" in vec
    assert "PAGE_16K = 0x4000" in PACK.read_text(encoding="utf-8")


# --- the packer, against a made-up apt repository ---------------------------------------------


def fake_elf(needed: list[str], align: int = 0x4000, machine: int = 183) -> bytes:
    """A minimal ELF64 with one PT_LOAD, a PT_DYNAMIC and the given DT_NEEDED names."""
    strtab = b"\0"
    offsets = []
    for name in needed:
        offsets.append(len(strtab))
        strtab += name.encode() + b"\0"
    str_off = 64 + 2 * 56
    dyn_off = str_off + len(strtab)
    dyn = b"".join(struct.pack("<qQ", 1, off) for off in offsets) + struct.pack("<qQ", 5, str_off) + struct.pack("<qQ", 0, 0)
    size = dyn_off + len(dyn)
    header = b"\x7fELF" + bytes([2, 1, 1, 0]) + b"\0" * 8
    header += struct.pack("<HHIQQQIHHHHHH", 3, machine, 1, 0, 64, 0, 0, 64, 56, 2, 0, 0, 0)
    load = struct.pack("<IIQQQQQQ", 1, 5, 0, 0, 0, size, size, align)
    dynamic = struct.pack("<IIQQQQQQ", 2, 6, dyn_off, dyn_off, dyn_off, len(dyn), len(dyn), 8)
    return header + load + dynamic + strtab + dyn


def fake_deb(files: dict[str, bytes], links: dict[str, str] | None = None) -> bytes:
    """A .deb whose data.tar.xz holds `files` under Termux's prefix."""
    raw = io.BytesIO()
    with tarfile.open(fileobj=raw, mode="w") as tar:
        for rel, content in files.items():
            info = tarfile.TarInfo(f"./{pack.PREFIX}/{rel}")
            info.size = len(content)
            tar.addfile(info, io.BytesIO(content))
        for rel, target in (links or {}).items():
            info = tarfile.TarInfo(f"./{pack.PREFIX}/{rel}")
            info.type = tarfile.SYMTYPE
            info.linkname = target
            tar.addfile(info)
    members = [("debian-binary", b"2.0\n"), ("control.tar.xz", lzma.compress(b"")), ("data.tar.xz", lzma.compress(raw.getvalue()))]
    out = b"!<arch>\n"
    for name, body in members:
        out += f"{name:<16}{0:<12}{0:<6}{0:<6}{'100644':<8}{len(body):<10}`\n".encode()
        out += body + (b"\n" if len(body) % 2 else b"")
    return out


def fake_repo(root: Path, node_needs: list[str], align: int = 0x4000) -> str:
    """dists/stable/main/binary-aarch64/Packages and the .debs it names; the repo's file:// URL."""
    debs = {
        "nodejs-lts": ("24.24.0-1", "libc++, openssl (>= 1:3), zlib", fake_deb(
            {"bin/node": fake_elf(node_needs, align), "share/doc/nodejs-lts/copyright": b"MIT\n", "include/node/node.h": b"//\n"},
        )),
        "libc++": ("30", "", fake_deb({"lib/libc++_shared.so": fake_elf(["libc.so"], align)})),
        "openssl": ("1:4.1.1", "ca-certificates, zlib", fake_deb(
            {"lib/libssl.so.4": fake_elf(["libcrypto.so.4", "libc.so"], align), "lib/libcrypto.so.4": fake_elf(["libc.so", "libdl.so"], align)},
            {"lib/libssl.so": "libssl.so.4"},
        )),
        "zlib": ("1.4", "", fake_deb({"lib/libz.so.1.4": fake_elf(["libc.so"], align)}, {"lib/libz.so.1": "libz.so.1.4", "lib/libz.so": "libz.so.1.4"})),
        "ca-certificates": ("1:2026.12.03", "", fake_deb({"etc/tls/cert.pem": b"-----BEGIN CERTIFICATE-----\n"})),
    }
    index = []
    for name, (version, deps, body) in debs.items():
        # (the real index keeps the epoch's colon in the file name; a Windows temp dir cannot)
        rel = f"pool/main/{name[0]}/{name}/{name}_{version.replace(':', '.')}_aarch64.deb"
        path = root / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(body)
        stanza = [f"Package: {name}", f"Version: {version}", f"Filename: {rel}", f"SHA256: {hashlib.sha256(body).hexdigest()}"]
        if deps:
            stanza.insert(2, f"Depends: {deps}")
        index.append("\n".join(stanza))
    packages = root / "dists" / "stable" / "main" / "binary-aarch64" / "Packages"
    packages.parent.mkdir(parents=True)
    packages.write_text("\n\n".join(index) + "\n", encoding="utf-8")
    return root.as_uri()


def fake_mind(path: Path) -> Path:
    with tarfile.open(path, "w:gz") as tar:
        for rel, content in {
            "package/package.json": json.dumps({"name": "xanima-server", "version": "0.8.0"}).encode(),
            "package/dist/cli.js": b"// xanima-server\n",
        }.items():
            info = tarfile.TarInfo(rel)
            info.size = len(content)
            tar.addfile(info, io.BytesIO(content))
    return path


def test_pack_takes_node_and_exactly_the_libraries_it_needs_and_writes_what_the_app_unpacks(tmp_path):
    repo = fake_repo(tmp_path / "repo", ["libc++_shared.so", "libssl.so.4", "libz.so.1", "libc.so", "libm.so", "libdl.so", "liblog.so"])
    mind = fake_mind(tmp_path / "caelza-mind-0.9.0.tgz")
    vec0 = tmp_path / "vec0.so"
    vec0.write_bytes(fake_elf(["libm.so", "libc.so"]))
    out = tmp_path / "out"
    assert pack.main(["--mind", str(mind), "--version", "0.9.0", "--out", str(out), "--repo", repo, "--vec0", str(vec0)]) == 0

    archive = out / "caelza-mind-android-arm64-0.9.0.tar.gz"
    digest, name = (out / (archive.name + ".sha256")).read_text().split()
    assert name == archive.name and digest == hashlib.sha256(archive.read_bytes()).hexdigest()
    with tarfile.open(archive) as tar:
        members = {m.name: m for m in tar.getmembers()}
        manifest = json.load(tar.extractfile("MANIFEST.json"))
    files = {n for n, m in members.items() if m.isfile()}
    # What MindRuntime.kt runs and what its environment points at.
    assert "bin/node" in files and members["bin/node"].mode == 0o755
    assert "mind/node_modules/xanima-server/dist/cli.js" in files and "const val CLI = \"mind/node_modules/xanima-server/dist/cli.js\"" in MIND_KT
    assert "etc/cert.pem" in files and "etc/openssl.cnf" in files
    assert members["etc/certs"].isdir()
    assert manifest["env"]["OPENSSL_CONF"] == "<root>/etc/openssl.cnf" and set(manifest["env"]) == set(pack.BUNDLE_ENV)
    # The closure of node's libraries: the ones a package brought (a symlinked soname followed), none of Android's own.
    # libz.so is the one name opened at run time (OpenSSL's zlib-dynamic): it travels too, so the lookup never reaches Termux.
    assert {f for f in files if f.startswith("lib/")} == {"lib/libc++_shared.so", "lib/libssl.so.4", "lib/libcrypto.so.4", "lib/libz.so.1", "lib/libz.so"}
    # No native addon: the shim stands where better-sqlite3 would be, vec0 beside sqlite-vec's.
    assert {"mind/node_modules/better-sqlite3/index.mjs", "mind/node_modules/better-sqlite3/package.json"} <= files
    assert {"mind/node_modules/sqlite-vec/index.mjs", "mind/node_modules/sqlite-vec/vec0.so"} <= files
    assert not any(f.endswith(".node") for f in files)
    assert "licenses/nodejs-lts/copyright" in files and not any(f.startswith("include/") for f in files)
    assert manifest["service_version"] == "0.8.0" and manifest["node"] == "24.24.0-1" and manifest["vec0"] is True
    assert manifest["min_page_align"] == 0x4000 and manifest["ca_bundle"] is True
    assert [p["package"] for p in manifest["packages"]] == ["nodejs-lts", "libc++", "openssl", "zlib", "ca-certificates"]
    assert all(len(p["sha256"]) == 64 for p in manifest["packages"])


def test_pack_refuses_what_would_not_run_on_a_phone(tmp_path, capsys):
    mind = fake_mind(tmp_path / "caelza-mind-0.9.0.tgz")
    # A library no package brings: the app would start node and the linker would refuse it.
    repo = fake_repo(tmp_path / "missing", ["libc++_shared.so", "libnghttp2.so"])
    with pytest.raises(SystemExit):
        pack.main(["--mind", str(mind), "--version", "0.9.0", "--out", str(tmp_path / "o1"), "--repo", repo])
    assert "libnghttp2.so is needed and no package brought it" in capsys.readouterr().err
    # 4 KB alignment: an Android 15+ phone on 16 KB pages would not load it.
    repo = fake_repo(tmp_path / "small", ["libc++_shared.so"], align=0x1000)
    with pytest.raises(SystemExit):
        pack.main(["--mind", str(mind), "--version", "0.9.0", "--out", str(tmp_path / "o2"), "--repo", repo])
    assert "aligned to less than 16 KB pages" in capsys.readouterr().err
    assert pack.main(["--mind", str(mind), "--version", "0.9.0", "--out", str(tmp_path / "o2"), "--repo", repo, "--allow-4k"]) == 0
    # A tampered package: the index's sha256 is the check.
    repo_dir = tmp_path / "tampered"
    repo = fake_repo(repo_dir, ["libc++_shared.so"])
    deb = next(repo_dir.rglob("zlib_*.deb"))
    deb.write_bytes(deb.read_bytes() + b"x")
    with pytest.raises(SystemExit):
        pack.main(["--mind", str(mind), "--version", "0.9.0", "--out", str(tmp_path / "o3"), "--repo", repo])
    assert "checksum mismatch" in capsys.readouterr().err
    # Not the Mind's tarball.
    bogus = tmp_path / "bogus.tgz"
    with tarfile.open(bogus, "w:gz"):
        pass
    with pytest.raises(SystemExit):
        pack.main(["--mind", str(bogus), "--version", "0.9.0", "--out", str(tmp_path / "o4"), "--repo", fake_repo(tmp_path / "ok", ["libc.so"])])
    assert "not a caelza-mind tarball" in capsys.readouterr().err


def test_the_index_parser_reads_depends_the_way_apt_writes_them():
    index = pack.parse_packages(
        "Package: a\nVersion: 1\nDepends: b (>= 2), c | d, e:any\nDescription: one\n two\n\nPackage: b\nVersion: 2\n\nPackage: c\nVersion: 3\n\nPackage: e\nVersion: 4\n"
    )
    assert pack.depends(index["a"]) == ["b", "c", "e"]
    assert pack.closure(index, "a") == ["a", "b", "c", "e"]
    assert index["a"]["Description"] == "one\ntwo"


# --- the shim under this machine's Node ------------------------------------------------------

SHIM_CHECK = r"""
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const { default: Database, SqliteError } = await import(pathToFileURL(process.argv[2]).href);
const dir = mkdtempSync(join(tmpdir(), "caelza-shim-"));
const file = join(dir, "t.db");

assert.throws(() => new Database(join(dir, "absent.db"), { fileMustExist: true }), (e) => e instanceof SqliteError && e.code === "SQLITE_CANTOPEN");

const db = new Database(file, { timeout: 2000 });
assert.equal(db.open, true);
assert.equal(db.pragma("journal_mode = WAL", { simple: true }), "wal");
assert.deepEqual(db.pragma("foreign_keys"), [{ foreign_keys: 1 }]);
db.exec("CREATE TABLE t (id INTEGER PRIMARY KEY, name TEXT UNIQUE, n INTEGER, v BLOB, flag INTEGER)");
db.exec("CREATE VIRTUAL TABLE f USING fts5(body)");

// Positional values, an array of them, a named object with a key the statement does not use, undefined and booleans.
const ins = db.prepare("INSERT INTO t (name, n, v, flag) VALUES (?, ?, ?, ?)");
const first = ins.run("a", 1, Buffer.from([1, 2, 3]), true);
assert.equal(first.changes, 1);
assert.equal(Number(first.lastInsertRowid), 1);
ins.run(["b", undefined, new Float32Array([0.5, 1.5]), false]);
db.prepare("INSERT INTO t (name, n) VALUES (@name, @n)").run({ name: "c", n: 3, extra: "ignored" });
db.prepare("INSERT INTO t (name, n) VALUES ($name, :n)").run({ name: "d", n: 4 });

const a = db.prepare("SELECT * FROM t WHERE name = ?").get("a");
assert.ok(Buffer.isBuffer(a.v) && a.v.equals(Buffer.from([1, 2, 3])));
assert.equal(a.flag, 1);
const b = db.prepare("SELECT * FROM t WHERE name = ?").get("b");
assert.equal(b.n, null);
assert.equal(b.flag, 0);
assert.deepEqual(Array.from(new Float32Array(b.v.buffer, b.v.byteOffset, 2)), [0.5, 1.5]);
assert.equal(db.prepare("SELECT 1 FROM t WHERE name = ?").get("nobody"), undefined);
assert.deepEqual(db.prepare("SELECT name FROM t ORDER BY id").all().map((r) => r.name), ["a", "b", "c", "d"]);
assert.deepEqual([...db.prepare("SELECT name FROM t WHERE n >= ? ORDER BY id").iterate(3)].map((r) => r.name), ["c", "d"]);
assert.equal(db.prepare("UPDATE t SET n = 0 WHERE n IS NULL").run().changes, 1);

// Errors carry SQLite's own name for them, which is what the service tests for.
assert.throws(() => ins.run("a", 1, null, 0), (e) => e instanceof SqliteError && e.code === "SQLITE_CONSTRAINT_UNIQUE");
assert.throws(() => db.prepare("SELECT * FROM nowhere"), (e) => e.code === "SQLITE_ERROR");

// A transaction commits, rolls back on a throw, and nests.
const add = db.transaction((names) => { for (const name of names) db.prepare("INSERT INTO t (name) VALUES (?)").run(name); return names.length; });
assert.equal(add(["e", "f"]), 2);
assert.throws(() => add(["g", "a"]), (e) => e.code === "SQLITE_CONSTRAINT_UNIQUE");
assert.equal(db.prepare("SELECT count(*) AS c FROM t WHERE name = 'g'").get().c, 0);
assert.equal(db.inTransaction, false);
const outer = db.transaction(() => {
  db.prepare("INSERT INTO t (name) VALUES ('h')").run();
  try { add(["i", "a"]); } catch { /* the inner one rolled back to its savepoint */ }
  assert.equal(db.inTransaction, true);
});
outer();
assert.deepEqual(db.prepare("SELECT name FROM t WHERE name IN ('h','i')").all().map((r) => r.name), ["h"]);
assert.equal(typeof db.transaction(() => 1).immediate, "function");

// Full text search and VACUUM INTO, both of which the service leans on.
db.prepare("INSERT INTO f (body) VALUES (?)").run("the blue kettle is called Marlow");
assert.equal(db.prepare("SELECT count(*) AS c FROM f WHERE f MATCH ?").get("kettle").c, 1);
const copy = join(dir, "copy.db");
db.prepare("VACUUM INTO ?").run(copy);
const ro = new Database(copy, { readonly: true, fileMustExist: true });
assert.equal(ro.prepare("SELECT count(*) AS c FROM t").get().c, 7);
assert.throws(() => ro.exec("DELETE FROM t"), (e) => e.code === "SQLITE_READONLY");
ro.close();

// No vec0 beside the shim: load() throws, which the service treats as "no vector index".
const vec = await import(pathToFileURL(process.argv[3]).href);
delete process.env.CAELZA_VEC0;
assert.throws(() => vec.load(db), /no vec0/);

db.close();
assert.equal(db.open, false);
rmSync(dir, { recursive: true, force: true });
console.log("shim ok");
"""


@needs_node_sqlite
def test_the_shim_answers_better_sqlite3s_calls_with_node_sqlite(tmp_path):
    script = tmp_path / "check.mjs"
    script.write_text(SHIM_CHECK, encoding="utf-8")
    env = {**os.environ, "NODE_NO_WARNINGS": "1"}
    r = subprocess.run(
        ["node", str(script), str(SHIM / "better-sqlite3" / "index.mjs"), str(SHIM / "sqlite-vec" / "index.mjs")],
        capture_output=True, text=True, env=env, timeout=120,
    )
    assert r.returncode == 0, r.stderr[-3000:]
    assert r.stdout.strip() == "shim ok"


def test_the_shim_is_a_package_node_resolves_in_better_sqlite3s_place():
    for name in ("better-sqlite3", "sqlite-vec"):
        meta = json.loads((SHIM / name / "package.json").read_text(encoding="utf-8"))
        assert meta["name"] == name and meta["type"] == "module" and meta["exports"] == "./index.mjs"
        assert (SHIM / name / "index.mjs").is_file()
    shim = (SHIM / "better-sqlite3" / "index.mjs").read_text(encoding="utf-8")
    assert 'from "node:sqlite"' in shim and "allowExtension: true" in shim
    assert "export default class Database" in shim and "export function load(db)" in (SHIM / "sqlite-vec" / "index.mjs").read_text(encoding="utf-8")


@needs_node_sqlite
@pytest.mark.skipif(not os.environ.get("CAELZA_MIND_TGZ"), reason="CAELZA_MIND_TGZ=<caelza-mind-*.tgz> runs the real service through the shim")
def test_the_real_service_runs_through_the_shim(tmp_path):
    node_modules = tmp_path / "mind" / "node_modules"
    node_modules.mkdir(parents=True)
    pack.unpack_mind(Path(os.environ["CAELZA_MIND_TGZ"]), node_modules)
    pack.copy_shims(node_modules, None)
    r = subprocess.run(
        ["node", str(SMOKE), "--cli", str(node_modules / "xanima-server" / "dist" / "cli.js")],
        capture_output=True, text=True, timeout=300,
    )
    assert r.returncode == 0, (r.stdout + r.stderr)[-3000:]
    for step in ("brain_write", "brain_episode_append", "brain_query recalls the fact", "brain_turn_context", "the fact survives a restart"):
        assert f"ok   {step}" in r.stdout
