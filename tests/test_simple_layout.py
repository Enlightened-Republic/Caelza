"""Simple and Advanced: two layouts over the same dashboard.

Simple is the default, for someone with no coding or AI background: nine places
in plain words (Home, Chat, Ether Hollow, Diary, Skills, Where I live, Style,
Connections, Dashboard), the
agent's face on Home, the Diary instead of the Mind's setup, the brain in plain
words on the Dashboard, and no "disabled" / "not active" notices. Advanced is
every page, as it always was. The choice lives in lib/simple.logic.ts (its rules,
under the web suite as simple.logic.test.ts) and lib/simple.ts (the hook); patch
0049 wires the sidebar, the routes, the gear, the Dashboard, Runs and the app's
root; the Android strip speaks the same Simple line (web/SimpleStrip.kt, its JVM
test). These pins keep the pieces saying the same thing.
"""
from __future__ import annotations

import re
import shutil
import subprocess
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parents[1]
WEB = REPO_ROOT / "runtime" / "overlay" / "web" / "src"
PATCHES = REPO_ROOT / "runtime" / "patches"
PATCH = (PATCHES / "0049-simple-advanced.patch").read_text(encoding="utf-8")
LOGIC = (WEB / "lib" / "simple.logic.ts").read_text(encoding="utf-8")
HOME = (WEB / "pages" / "Home.tsx").read_text(encoding="utf-8")
MEMORY = (WEB / "pages" / "Memory.tsx").read_text(encoding="utf-8")
DIARY = (WEB / "pages" / "Diary.tsx").read_text(encoding="utf-8")
PLACE = (WEB / "pages" / "Place.tsx").read_text(encoding="utf-8")
ANDROID = REPO_ROOT / "android" / "app" / "src"
APP_PKG = ANDROID / "main" / "java" / "tech" / "enlightenedrepublic" / "caelza"
STRIP = (APP_PKG / "web" / "SimpleStrip.kt").read_text(encoding="utf-8")
BRIDGE = (APP_PKG / "web" / "ShellBridge.kt").read_text(encoding="utf-8")
MAIN = (APP_PKG / "MainActivity.kt").read_text(encoding="utf-8")


def _added(path: str) -> str:
    m = re.search(rf"^\+\+\+ b/{re.escape(path)}\n(.*?)(?=^--- a/|\Z)", PATCH, flags=re.M | re.S)
    assert m, f"0049 does not touch {path}"
    return "\n".join(l[1:] for l in m.group(1).splitlines() if l.startswith("+"))


def test_the_patch_touches_only_what_it_claims_and_its_number_is_its_own():
    files = re.findall(r"^\+\+\+ b/(.+)$", PATCH, flags=re.M)
    assert files == [
        "web/src/App.tsx",
        "web/src/components/layout/Sidebar.tsx",
        "web/src/components/SettingsModal.tsx",
        "web/src/router/lazyPages.tsx",
        "web/src/router/router.tsx",
        "web/src/pages/Dashboard.tsx",
        "web/src/pages/Runs.tsx",
        "web/package.json",
    ], files
    numbers = sorted(p.name[:4] for p in PATCHES.glob("*.patch"))
    assert numbers.count("0049") == 1
    assert "\r" not in PATCH, "patches are LF only"


def test_simple_is_the_default_and_the_storage_key_is_shared():
    assert 'export const LAYOUT_KEY = "caelza.layout";' in LOGIC
    assert '=== "advanced" ? "advanced" : "simple"' in LOGIC
    assert 'const val ADVANCED = "advanced"' in STRIP and "else SIMPLE" in STRIP


def test_the_simple_menu_is_the_nine_places_and_advanced_keeps_every_page():
    labels = re.findall(r'\{ to: "([^"]+)", label: "([^"]+)"', LOGIC)
    assert labels == [
        ("/", "Home"), ("/agent", "Chat"), ("/town", "Ether Hollow"), ("/memory", "Diary"), ("/skills", "Skills"),
        ("/where", "Where I live"), ("/style", "Style"), ("/connections", "Connections"), ("/dashboard", "Dashboard"),
    ], labels
    side = _added("web/src/components/layout/Sidebar.tsx")
    assert "(simple ? simpleGroups : navGroups)" in side
    assert "SIMPLE_PLACES.map(" in side
    # Ether Hollow is in Simple even before anyone moved in; Advanced shows Town once a resident is registered.
    assert "town: MapPin," in side
    assert "i.to !== '/town' || townShown || simple" in side
    routes = _added("web/src/router/router.tsx")
    assert '<Route path="/where" element={<WhereILive />} />' in routes
    assert '<Route path="/style" element={<Style />} />' in routes
    assert "PLACE_TABS" in PLACE
    for page in ("Bodies", "Pairing", "Connect", "Looks", "Shop", "Make"):
        assert re.search(rf"\b{page}\b", PLACE), page


def test_the_switch_is_under_the_gear_and_on_the_dashboard():
    assert "<LayoutSwitch compact />" in _added("web/src/components/SettingsModal.tsx")
    dash = _added("web/src/pages/Dashboard.tsx")
    assert "<LayoutSwitch compact />" in dash
    assert 'if (simple && !searchParams.get("tab"))' in dash
    assert "<SimpleDashboard provider={status.model_provider} model={status.model} />" in dash
    simple_dash = (WEB / "components" / "SimpleDashboard.tsx").read_text(encoding="utf-8")
    assert "<LayoutSwitch />" in simple_dash
    for jargon in ("uptime", "gateway_port", "rss_bytes", "ProcessRamCard"):
        assert jargon not in simple_dash, jargon


def test_switched_off_features_say_nothing_in_simple():
    assert "simple ? null : <p className=\"text-sm text-pc-text-muted\">{SOP_OFF_TEXT}</p>" in HOME
    assert "(!simple || waitingCount > 0)" in HOME
    assert "simple && !(mind.data?.enabled && mind.data.healthy)" in HOME
    assert "useSimple() ? <Diary /> : <MindMemory />" in MEMORY
    for notice in ("Not active", "memory.backend", "not the active"):
        assert notice not in DIARY, notice
    assert "simple ? 'Nothing has run here yet.' : t('runs.disabled')" in _added("web/src/pages/Runs.tsx")
    dash = _added("web/src/pages/Dashboard.tsx")
    assert "const showSpend = !simple || trackedSpend.length > 0;" in dash
    assert "{showSpend && <StatCard" in dash, "Simple hides the Spend tile that only says tracking is off"


def test_back_on_home_leaves_the_app_not_the_pairing_page():
    # The token handoff opens /health first; once the dashboard is up, that page leaves the history.
    finished = MAIN[MAIN.index("override fun onPageFinished"):]
    assert finished.index("view.clearHistory()") < finished.index("showDashboard(true)")


def test_home_opens_on_the_agents_face():
    assert "<Face alias={mine} name={mineName} sessions={sessions.data ?? []} />" in HOME
    assert "moodFor(last, now)" in HOME and "upToLine(name, last, now)" in HOME
    assert "<TownCards" in HOME, "the town cards stay"


def test_the_app_strip_follows_the_layout_with_the_agents_name():
    app = _added("web/src/App.tsx")
    assert "<ShellSync />" in app
    sync = (WEB / "components" / "ShellSync.tsx").read_text(encoding="utf-8")
    assert "tellShell(mode, name, pronoun)" in sync and "objectPronoun(" in sync
    # An unnamed agent is "Your agent" in the strip, never its alias ("main is awake").
    assert 'const name = named && named !== mine ? named : "";' in sync
    assert '?: "Your agent"' in STRIP
    assert 'const val JS_NAME = "caelzaShell"' in BRIDGE
    assert "fun setLayout(mode: String?, name: String?, pronoun: String?)" in BRIDGE
    assert "caelzaShell" in (WEB / "lib" / "simple.ts").read_text(encoding="utf-8")
    assert "addJavascriptInterface(it, ShellBridge.JS_NAME)" in MAIN
    assert "binding.bodyRow.visibility" in MAIN
    assert '"Let ${pronoun(pronoun)}"' in STRIP
    assert (ANDROID / "test" / "java" / "tech" / "enlightenedrepublic" / "caelza" / "web" / "SimpleStripTest.kt").is_file()


def test_simple_words_have_no_jargon():
    places = re.findall(r'label: "([^"]+)", hint: "([^"]+)"', LOGIC)
    assert places
    for label, hint in places:
        assert not re.search(r"\b(SOP|runtime|config|gateway|backend|provider|MCP|Shizuku)\b", label + " " + hint, re.I), label
    assert not re.search(r"\b(Runtime|Shizuku|port|Sensors)\b", re.search(r'fun line\(.*?\n    \}\n', STRIP, re.S).group(0))


def test_the_web_suite_runs_the_logic_test():
    assert "src/lib/simple.logic.test.ts" in _added("web/package.json")


@pytest.mark.skipif(shutil.which("node") is None, reason="node not installed")
def test_the_logic_suite_passes():
    out = subprocess.run(
        ["node", "--experimental-strip-types", "--test", str(WEB / "lib" / "simple.logic.test.ts")],
        capture_output=True, text=True, timeout=120,
    )
    assert out.returncode == 0, out.stdout + out.stderr


def test_ether_hollow_without_a_resident_is_the_way_in():
    town = (WEB / "pages" / "Town.tsx").read_text(encoding="utf-8")
    words = (WEB / "pages" / "town.logic.ts").read_text(encoding="utf-8")
    assert "if (home && onlyNewTown(residents)) return <NewTown residents={residents}" in town
    assert "const WorldCard = lazy(() => import('./connect/World'));" in town
    assert "<WorldCard agent={agent} agents={agents} disabled={false} />" in town
    assert "move_title: 'Move into Ether Hollow'," in words
