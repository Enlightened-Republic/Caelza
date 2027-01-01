"""Phone navigation and small breakage (QA problems 7 to 11 on 0.8.15).

7.  The bug report form was squeezed under the top bar with the header's
    buttons on top of it: it was drawn inside the bar, which is its own layer.
    It is now drawn on the page (a portal) as a full-height sheet on a phone.
8.  The strip's Update button gave no feedback: its progress text is on the
    first-run screen, hidden behind the dashboard. The strip has its own small
    line now, and in Simple that line shows the version.
9.  Android's Back left the page with a sheet or the search box still open.
    The app now asks the page to close what is open first.
10. "Chat" in the Simple menu opened the Agents list. It opens the chat with
    the owner's agent.
11. Cael was listed as "disabled" and answered anyway, and while he answered
    the other chat tab was relabelled "main".

The rules are in the web suites (`*.logic.test.ts`) and the app's JVM tests
(BackPressTest.kt, UpdateNoteTest.kt); this file checks the wiring.
"""
import shutil
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
RUNTIME = ROOT / "runtime"
PATCH_FILE = RUNTIME / "patches" / "0069-phone-nav-small-fixes.patch"
PATCH = PATCH_FILE.read_text(encoding="utf-8")
WEB = RUNTIME / "overlay" / "web" / "src"
ANDROID = ROOT / "android" / "app" / "src"
KT = ANDROID / "main" / "java" / "tech" / "enlightenedrepublic" / "caelza"
KT_TEST = ANDROID / "test" / "java" / "tech" / "enlightenedrepublic" / "caelza"


def read(path: Path) -> str:
    return path.read_text(encoding="utf-8")


MAIN = read(KT / "MainActivity.kt")
LAYOUT = read(ANDROID / "main" / "res" / "layout" / "activity_main.xml")
BACK_KT = read(KT / "web" / "BackPress.kt")
NOTE_KT = read(KT / "web" / "UpdateNote.kt")
BACK_TS = read(WEB / "lib" / "backClose.ts")
BACK_LOGIC = read(WEB / "lib" / "backClose.logic.ts")
REPORT = read(WEB / "components" / "ReportProblem.tsx")
SKILLS = read(WEB / "components" / "SkillsHub.tsx")
CAEL_BUTTON = read(WEB / "guide" / "CaelButton.tsx")
NAMES = read(WEB / "lib" / "agentName.tsx")
NAMES_LOGIC = read(WEB / "lib" / "agentName.logic.ts")
STATUS_LOGIC = read(WEB / "lib" / "agentStatus.logic.ts")
DOOR_LOGIC = read(WEB / "lib" / "chatDoor.logic.ts")
DOOR = read(WEB / "pages" / "ChatDoor.tsx")
SIMPLE = read(WEB / "lib" / "simple.logic.ts")
HOME = read(WEB / "pages" / "Home.tsx")

# The patch opens with its description; the diff starts at "diff --git".
DIFF = PATCH[PATCH.index("diff --git "):]
ADDED = [line[1:].strip() for line in DIFF.splitlines() if line.startswith("+") and not line.startswith("+++")]
REMOVED = [line[1:].strip() for line in DIFF.splitlines() if line.startswith("-") and not line.startswith("---")]


def hunks_of(path: str) -> str:
    """The patch's part for one file."""
    part = DIFF.split(f"diff --git a/{path} b/{path}")[1]
    return part.split("diff --git ")[0]


def test_the_patch_is_plain_text_and_small():
    raw = PATCH_FILE.read_bytes()
    assert b"\r" not in raw and not raw.startswith(b"\xef\xbb\xbf")
    files = [line[6:] for line in DIFF.splitlines() if line.startswith("+++ b/")]
    assert files == [
        "web/src/components/AgentCard.tsx",
        "web/src/components/AgentDrawer.tsx",
        "web/src/components/CommandPalette.tsx",
        "web/src/components/SettingsModal.tsx",
        "web/src/components/ui/ConfirmDialog.tsx",
        "web/src/hooks/useFocusTrap.ts",
        "web/src/router/router.tsx",
    ], files
    # No new lines in the upstream string table or the dashboard's test list.
    assert "i18n.ts" not in DIFF and "package.json" not in DIFF


# --- 7. the bug report form ---------------------------------------------------

def test_the_bug_report_form_is_drawn_on_the_page_not_inside_the_top_bar():
    assert "import { createPortal } from 'react-dom';" in REPORT
    assert "createPortal(<ReportProblemDialog onClose={() => setOpen(false)} />, document.body)" in REPORT
    # The old way: rendered where the button is, inside the bar.
    assert "{open && <ReportProblemDialog onClose={() => setOpen(false)} />}" not in REPORT


def test_on_a_phone_the_form_is_a_full_height_sheet_above_the_header():
    backdrop = REPORT.split("const REPORT_BACKDROP = '")[1].split("'")[0]
    panel = REPORT.split("const REPORT_PANEL =")[1].split(";")[0]
    # Above the top bar (its z-index is 100, and the sheet comes later on the page).
    assert "fixed inset-0 z-[100]" in backdrop
    # Edge to edge and full height on a phone; the centred box from `sm` up.
    assert "items-stretch" in backdrop and "sm:items-center" in backdrop
    assert "w-full h-[100dvh] max-h-[100dvh]" in panel
    assert "sm:h-auto sm:max-h-[90vh] sm:max-w-lg sm:mx-4" in panel
    assert "className={REPORT_BACKDROP}" in REPORT and "className={REPORT_PANEL}" in REPORT
    # The title row and the buttons stay put; the fields between them scroll.
    assert REPORT.count("flex-shrink-0") >= 2
    assert '<div className="flex-1 min-h-0 px-6 py-4 overflow-y-auto text-sm space-y-3">' in REPORT


# --- 8. the Update button -----------------------------------------------------

def test_the_strip_has_its_own_line_for_what_update_answers():
    strip = LAYOUT.split('android:id="@+id/statusStrip"')[1].split("<!-- The dashboard")[0]
    assert 'android:id="@+id/updateNote"' in strip, "the note is in the strip, which stays on screen"
    note = strip.split('android:id="@+id/updateNote"')[1].split("/>")[0]
    assert 'android:visibility="gone"' in note and 'android:textSize="12sp"' in note
    # The old progress text is on the first-run screen, which the dashboard hides.
    assert 'android:id="@+id/progress"' in LAYOUT.split('android:id="@+id/emptyState"')[1]


def test_a_tap_on_update_always_says_something():
    install = MAIN.split("private fun install() {")[1].split("\n    }\n")[0]
    assert "sayUpdate(UpdateNote.CHECKING)" in install
    assert "UpdateNote.progress(line)?.let { sayUpdate(it) }" in install
    assert "sayUpdate(UpdateNote.done(r.version, r.promoted, r.detail, BuildConfig.VERSION_NAME), finished = true)" in install
    assert "sayUpdate(UpdateNote.failed(e.message ?: e.javaClass.simpleName), finished = true)" in install
    # The words are plain Kotlin with their own JVM test.
    assert '"You are up to date ($v)."' in NOTE_KT
    assert 'const val CHECKING = "Looking for a newer version..."' in NOTE_KT
    assert (KT_TEST / "web" / "UpdateNoteTest.kt").is_file()
    # A failed check never shows a web address or an exception name.
    failed = NOTE_KT.split("fun failed(message: String?): String {")[1].split("\n    }\n")[0]
    assert "$m" not in failed and "$message" not in failed


def test_simple_shows_the_version_in_one_small_line():
    render = MAIN.split("private fun renderUpdateNote() {")[1].split("\n    }\n")[0]
    assert "updateSaid ?: if (shell?.simple == true) {" in render
    assert "UpdateNote.version(BuildConfig.VERSION_NAME, RuntimeService.state.value.version ?: store.current)" in render
    assert "binding.updateNote.visibility = if (text == null) View.GONE else View.VISIBLE" in render
    # Drawn with the rest of the strip, so a layout switch shows or hides it at once.
    simple = MAIN.split("private fun renderSimple() {")[1].split("\n    }\n")[0]
    assert simple.lstrip().startswith("renderUpdateNote()")
    assert 'if (e.isEmpty() || e == a) "Caelza $a" else "Caelza $a (engine $e)"' in NOTE_KT


# --- 9. Back ------------------------------------------------------------------

def test_back_asks_the_page_to_close_what_is_open_first():
    back = MAIN.split("onBackPressedDispatcher.addCallback(this) {")[1].split("\n        }\n")[0]
    assert "binding.dashboard.evaluateJavascript(BackPress.SCRIPT) { answer ->" in back
    assert "when (BackPress.then(BackPress.closed(answer), binding.dashboard.canGoBack())) {" in back
    assert "BackPress.Then.STAY -> Unit" in back
    assert "BackPress.Then.PAGE_BACK -> binding.dashboard.goBack()" in back
    assert "BackPress.Then.LEAVE -> finish()" in back
    # Without the dashboard on screen Back leaves, as before.
    assert "if (binding.dashboard.visibility != View.VISIBLE) {" in back
    # The rule and the script are plain Kotlin with their own JVM test.
    assert "window.caelzaBack&&window.caelzaBack()" in BACK_KT
    assert (KT_TEST / "web" / "BackPressTest.kt").is_file()


def test_the_page_answers_back_with_the_newest_open_thing():
    assert "window.caelzaBack = () => {" in BACK_TS
    assert "if (stack.back()) {" in BACK_TS and "return escapeOpenDialog();" in BACK_TS
    assert "export function useBackCloses(open: boolean, close: () => void): void {" in BACK_TS
    assert "const top = layers.pop();" in BACK_LOGIC
    # A dialog this was not wired into gets one Escape, and cannot trap Back.
    assert "return found != null && found !== lastTried;" in BACK_LOGIC


def test_every_sheet_dialog_and_the_search_box_says_when_it_is_open():
    # The shared focus trap: the agent drawer, the Doctor fix, the name prompt, the ask dialog.
    trap = hunks_of("web/src/hooks/useFocusTrap.ts")
    assert "+  useBackCloses(enabled, onClose);" in trap
    # The shared confirm dialog, the search box and the settings.
    assert "+  useBackCloses(open, onClose);" in hunks_of("web/src/components/ui/ConfirmDialog.tsx")
    assert "+  useBackCloses(open, onClose);" in hunks_of("web/src/components/CommandPalette.tsx")
    assert "+  useBackCloses(open, onClose);" in hunks_of("web/src/components/SettingsModal.tsx")
    assert ADDED.count("import { useBackCloses } from '@/lib/backClose';") == 4
    # Overlay: the Skills sheets, Cael's panel, the bug report form.
    assert SKILLS.count("useBackCloses(true, onClose);") == 2
    assert "useBackCloses(true, onClose);" in CAEL_BUTTON
    assert "useBackCloses(true, onClose);" in REPORT
    # The ask dialog goes through the shared trap.
    assert "useFocusTrap(panelRef, { onClose: cancel" in read(WEB / "components" / "AskHost.tsx")


# --- 10. Chat -----------------------------------------------------------------

def test_chat_in_the_simple_menu_opens_the_owners_agents_chat():
    assert '{ to: "/agent", label: "Chat", hint: "talk together", icon: "chat", also: ["/agents"] },' in SIMPLE
    assert 'export const CHAT_DOOR = "/agent";' in DOOR_LOGIC
    router = hunks_of("web/src/router/router.tsx")
    assert '-        <Route path="/agent" element={<Navigate to="/agents" replace />} />' in router
    assert '+        <Route path="/agent" element={<ChatDoor />} />' in router
    assert "+import ChatDoor from '../pages/ChatDoor';" in router
    # The door reads the agents and goes on, replacing itself so Back does not loop.
    assert "getMapKeys('agents')" in DOOR and ".then((r) => chatDoorPath(r.keys))" in DOOR
    assert "if (to) return <Navigate to={to} replace />;" in DOOR
    # Home's Messages app goes the same way.
    assert 'to: "/agent"' in (ROOT / "runtime" / "overlay" / "web" / "src" / "lib" / "phone.logic.ts").read_text()


def test_the_agents_list_is_still_reachable():
    # The route is untouched, and Advanced keeps its Agents entry.
    assert '<Route path="/agents" element={<AgentsList />} />' in hunks_of("web/src/router/router.tsx")
    assert not any('path="/agents"' in line for line in REMOVED)
    assert 'if (!aliases) return "/agents";' in DOOR_LOGIC


# --- 11. the agent's name and "disabled" --------------------------------------

def test_the_other_tab_keeps_its_name_while_the_guide_answers():
    # Before: every name was forgotten when Cael replied, and the tab fell back to the alias.
    assert "names.clear();" not in NAMES
    assert "void cache.refreshAll();" in NAMES
    assert "const cache = createNameCache((alias) => getIdentity(alias).then((f) => parseName(f.content) ?? null));" in NAMES
    # A failed read is not kept as the name, and the alias `main` is never what shows.
    assert 'if (alias === "main") return "Your agent";' in NAMES_LOGIC
    assert "// Not read: what is on screen stays, and the next ask tries again." in NAMES_LOGIC
    assert "displayName(null, alias)" not in NAMES


def test_disabled_is_said_in_plain_words_where_it_is_shown():
    for path in ("web/src/components/AgentCard.tsx", "web/src/components/AgentDrawer.tsx"):
        part = hunks_of(path)
        assert "-" in part and "t('agent.enabled') : t('agent.disabled')}" in part
        assert "+import { agentStatusWords } from '@/lib/agentStatus.logic';" in part
        assert "data-agent-status-note" in part
    assert 'if (alias === "cael") return { badge: "guide", note: GUIDE_NOTE, tone: "neutral" };' in STATUS_LOGIC
    assert 'return { badge: "chat only", note: CHAT_ONLY_NOTE, tone: "neutral" };' in STATUS_LOGIC
    assert "He explains the app when you ask and does nothing on his own." in STATUS_LOGIC


def test_no_em_dashes_in_what_the_owner_reads():
    for text in (NOTE_KT, STATUS_LOGIC, DOOR, read(WEB / "lib" / "chatDoor.logic.ts")):
        assert "—" not in text


@pytest.mark.parametrize("suite", ["backClose", "chatDoor", "agentName", "agentStatus", "simple"])
def test_the_logic_suites_pass(suite):
    node = shutil.which("node")
    if node is None:
        pytest.skip("node is not installed")
    out = subprocess.run(
        [node, "--experimental-strip-types", "--test", str(WEB / "lib" / f"{suite}.logic.test.ts")],
        capture_output=True, text=True, timeout=180,
    )
    assert out.returncode == 0, out.stdout + out.stderr
