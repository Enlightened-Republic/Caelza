"""One Update, on every download.

The dashboard's upgrade dialog has one Update now. On Windows the gateway runs
it (api_update.rs: Caelza-Setup.exe, checked and run silently). Inside the
Android app the app runs it (window.caelzaShell.updateApp, MainActivity's one
Update): the newer release-signed APK from this repo's release, checked against
its sha256 and handed to Android's installer; the new app then brings the
Runtime up to its own version before the daemon starts (RuntimeService) and
loads the dashboard fresh, so the engine and its screens update with the app.
Everywhere else the dialog says in plain words how to update, beside View
release; upstream's "Self-upgrade is disabled on this gateway" is never shown.
These pins keep the pieces saying the same thing; the JVM tests (OneUpdateTest,
AppUpdaterTest), the gateway's api_update tests and update.logic.test.ts test
the behaviour.
"""
from __future__ import annotations

import re
import shutil
import subprocess
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parents[1]
WEB = REPO_ROOT / "runtime" / "overlay" / "web" / "src"
PATCH = (REPO_ROOT / "runtime" / "patches" / "0042-update-now.patch").read_text(encoding="utf-8")
GATEWAY = (REPO_ROOT / "runtime" / "overlay" / "crates" / "caelza-gateway" / "src" / "api_update.rs").read_text(encoding="utf-8")
LOGIC = (WEB / "lib" / "update.logic.ts").read_text(encoding="utf-8")
HOOK = (WEB / "lib" / "update.ts").read_text(encoding="utf-8")
APP = REPO_ROOT / "android" / "app" / "src" / "main"
KT = APP / "java" / "tech" / "enlightenedrepublic" / "caelza"
MAIN = (KT / "MainActivity.kt").read_text(encoding="utf-8")
SERVICE = (KT / "RuntimeService.kt").read_text(encoding="utf-8")
BRIDGE = (KT / "web" / "ShellBridge.kt").read_text(encoding="utf-8")
BOOT = (KT / "BootReceiver.kt").read_text(encoding="utf-8")
UPDATER = (KT / "update" / "AppUpdater.kt").read_text(encoding="utf-8")
MANIFEST = (APP / "AndroidManifest.xml").read_text(encoding="utf-8")
STAGED_WEB = REPO_ROOT / "runtime" / ".build" / "src" / "web"


def _added(path: str) -> str:
    m = re.search(rf"^\+\+\+ b/{re.escape(path)}\n(.*?)(?=^--- a/|\Z)", PATCH, flags=re.M | re.S)
    assert m, f"0042 does not touch {path}"
    return "\n".join(l[1:] for l in m.group(1).splitlines() if l.startswith("+"))


def test_the_dialog_never_shows_upstreams_disabled_line():
    dialog = _added("web/src/components/UpgradeDialog.tsx")
    assert "upgrade.disabled" not in dialog
    assert "-                  <div className=\"text-xs text-pc-text-muted\">{t('upgrade.disabled')}</div>" in PATCH
    assert "{isNewer && !upstreamUpgrade && <UpdateManualLine u={update} />}" in dialog
    for why in re.findall(r'"([^"]{20,})"\.to_string\(\)', GATEWAY):
        assert "self-upgrade" not in why.lower(), why


def test_every_string_the_button_uses_is_in_the_patch():
    keys = re.findall(r"'(update_now\.[a-z_]+)'", LOGIC[LOGIC.index("export const STRING_KEYS"):])
    strings = _added("web/src/lib/i18n.ts")
    assert len(keys) > 20
    for key in keys:
        assert f"'{key}':" in strings, key


def test_inside_the_app_the_button_is_the_apps_own():
    # The gateway says so (the app starts it with CAELZA_APP=android) ...
    assert 'env["CAELZA_APP"] = "android"' in SERVICE
    assert 'std::env::var("CAELZA_APP")' in GATEWAY and '"app"' in GATEWAY
    # ... the page hands the button to the shell ...
    assert "s.updateApp(version ?? '')" in HOOK and "updateStatus" in HOOK
    assert re.search(r"@JavascriptInterface\s+fun updateApp\(version: String\?\)", BRIDGE)
    assert re.search(r"@JavascriptInterface\s+fun updateStatus\(\): String", BRIDGE)
    assert "onUpdate = { v -> oneUpdate(v) }" in MAIN
    # ... and the shell's own popup goes the same way.
    assert '.setPositiveButton("Update") { _, _ -> oneUpdate(update.version) }' in MAIN


def test_the_app_updates_from_this_repos_release_only_and_checks_the_sum():
    assert "isOurDownload(it, repo)" in UPDATER
    assert 'startsWith("https://github.com/${repo.lowercase()}/releases/download/")' in UPDATER
    assert "ReleaseInstaller.verifySha256(apk" in UPDATER
    assert "android.permission.REQUEST_INSTALL_PACKAGES" in MANIFEST
    # Allow from this source, in plain words, and the update carries on when the owner comes back.
    assert "UpdateJob.NEEDS_ALLOW" in MAIN and "resumeUpdateAfterAllow && AppUpdater.canInstall(this)" in MAIN


def test_a_new_app_brings_the_runtime_and_its_screens_with_it():
    # Before the daemon starts, an older Runtime is brought up to the app's own version.
    supervise = SERVICE[SERVICE.index("private suspend fun supervise()"):]
    assert supervise.index("catchUpWithTheApp()") < supervise.index("launchDaemon(binary)")
    assert "RuntimeSync.wanted(app, store.current)" in SERVICE and ".update(tag = want)" in SERVICE
    # The agent comes back by itself after Android replaced the app.
    assert 'android.intent.action.MY_PACKAGE_REPLACED' in MANIFEST
    assert "Intent.ACTION_MY_PACKAGE_REPLACED" in BOOT
    # The screens come from the Runtime: a new one is loaded fresh, not from the WebView's cache.
    assert "binding.dashboard.clearCache(true)" in MAIN and "DASHBOARD_RUNTIME" in MAIN
    # One install at a time between the shell and the service.
    assert MAIN.count("synchronized(RuntimeSync.LOCK)") == 2 and "synchronized(RuntimeSync.LOCK)" in SERVICE


@pytest.mark.skipif(
    shutil.which("node") is None or not (STAGED_WEB / "src" / "lib" / "i18n.ts").is_file(),
    reason="node or the staged tree (./runtime/build.sh --no-build) is missing",
)
def test_the_logic_suite_passes_on_the_staged_dashboard():
    out = subprocess.run(
        ["node", "--experimental-strip-types", "--test", "src/lib/update.logic.test.ts"],
        cwd=STAGED_WEB, capture_output=True, text=True, timeout=120,
    )
    assert out.returncode == 0, out.stdout + out.stderr
