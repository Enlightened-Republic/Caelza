"""The dashboard asks in its own dialog, never the browser's.

window.confirm / window.prompt / window.alert do nothing in the Android app's
WebView unless the shell wires a WebChromeClient: confirm() answered false, so
Buy plot, paid house styles, Drop job, Report job and Remove (an item, a
character) looked dead on the phone. Every question goes through lib/ask.ts
(askConfirm / askText / tell), shown by components/AskHost.tsx, which patch
0045 mounts at the app's root; the Android shell's DashboardChrome is the
safety net (native dialogs, the document picker for file inputs).

These checks fail the build when a native dialog creeps back: in the overlay,
in what any patch adds, and (when the rebranded tree is staged, as in CI's
runtime job) anywhere in the dashboard's source.
"""
from __future__ import annotations

import re
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parents[1]
WEB = REPO_ROOT / "runtime" / "overlay" / "web" / "src"
PATCHES = REPO_ROOT / "runtime" / "patches"
STAGED_WEB = REPO_ROOT / "runtime" / ".build" / "src" / "web" / "src"
PATCH = (PATCHES / "0045-ask-dialog.patch").read_text(encoding="utf-8")
ANDROID = REPO_ROOT / "android" / "app" / "src" / "main" / "java" / "tech" / "enlightenedrepublic" / "caelza"

# window.confirm(…), globalThis.alert(…), self.prompt(…), or a bare confirm(…) / alert(…) / prompt(…)
# call (not a method like dialog.confirm() and not an identifier like onConfirm()).
NATIVE = re.compile(r"(?:\b(?:window|globalThis|self)\s*\.\s*|(?<![\w.$]))(confirm|alert|prompt)\s*\(")
# Upstream files that define a local function named confirm (not the browser's); the qualified
# window.* form is still caught there.
LOCAL_CONFIRM = {"components/AliasPromptDialog.tsx"}
QUALIFIED = re.compile(r"\b(?:window|globalThis|self)\s*\.\s*(confirm|alert|prompt)\s*\(")


def _code(text: str) -> str:
    """The text with // and /* */ comments and string literals blanked (a test's 'javascript:alert(1)')."""
    text = re.sub(r"/\*.*?\*/", " ", text, flags=re.S)
    text = re.sub(r"(?m)//.*$", " ", text)
    return re.sub(r"'(?:\\.|[^'\\\n])*'|\"(?:\\.|[^\"\\\n])*\"", "''", text)


def _sources(root: Path):
    for p in sorted(root.rglob("*")):
        if p.suffix in (".ts", ".tsx", ".js", ".jsx") and p.is_file():
            yield p


def _hits(root: Path) -> list[str]:
    out = []
    for p in _sources(root):
        rel = p.relative_to(root).as_posix()
        pattern = QUALIFIED if rel in LOCAL_CONFIRM else NATIVE
        for n, line in enumerate(_code(p.read_text(encoding="utf-8")).splitlines(), 1):
            if pattern.search(line):
                out.append(f"{rel}:{n}: {line.strip()}")
    return out


def test_the_overlay_never_calls_the_browsers_dialogs():
    hits = _hits(WEB)
    assert not hits, "use askConfirm / askText / tell from @/lib/ask instead:\n" + "\n".join(hits)


def test_no_patch_adds_a_browser_dialog():
    hits = []
    for p in sorted(PATCHES.glob("*.patch")):
        for n, line in enumerate(p.read_text(encoding="utf-8").splitlines(), 1):
            if line.startswith("+") and not line.startswith("+++") and QUALIFIED.search(_code(line[1:])):
                hits.append(f"{p.name}:{n}: {line}")
    assert not hits, "use askConfirm / askText / tell from @/lib/ask instead:\n" + "\n".join(hits)


@pytest.mark.skipif(not STAGED_WEB.is_dir(), reason="the rebranded tree is not staged (runtime/build.sh --no-build)")
def test_the_staged_dashboard_never_calls_the_browsers_dialogs():
    hits = [h for h in _hits(STAGED_WEB) if not h.split(":", 1)[0].endswith((".test.ts", ".test.tsx"))]
    assert not hits, "use askConfirm / askText / tell from @/lib/ask instead:\n" + "\n".join(hits)


def test_the_guard_itself_catches_what_it_should():
    for bad in ("if (!window.confirm(x)) return;", "const why = window.prompt('Why?');", "alert(msg);",
                "globalThis.confirm(x)", "if (confirm('sure?'))"):
        assert NATIVE.search(_code(bad)), bad
    for fine in ("await askConfirm({ title })", "onConfirm()", "dialog.confirm()", "result.confirm()",
                 "const x = 'javascript:alert(1)';", "// window.confirm used to be here", "askText({ title: t('x') })"):
        assert not NATIVE.search(_code(fine)), fine


def test_the_dialog_is_mounted_once_at_the_root_and_the_upstream_confirms_use_it():
    files = re.findall(r"^\+\+\+ b/(.+)$", PATCH, flags=re.M)
    assert files == [
        "web/src/App.tsx",
        "web/src/components/layout/Header.tsx",
        "web/src/components/sections/PersonalityEditor.tsx",
    ], files
    assert '+import { AskHost } from "./components/AskHost";' in PATCH
    assert "+        <AskHost />" in PATCH
    assert "+    if (await askConfirm({ title: t('auth.logout_confirm'), confirmLabel: t('auth.logout') })) {" in PATCH
    assert "-                    window.confirm(" in PATCH and "+                    (await askConfirm({" in PATCH
    assert "\r" not in PATCH, "patches are LF only"
    numbers = sorted(p.name[:4] for p in PATCHES.glob("*.patch"))
    assert numbers.count("0045") == 1


def test_every_question_on_the_pages_goes_through_ask():
    ask = (WEB / "lib" / "ask.ts").read_text(encoding="utf-8")
    host = (WEB / "components" / "AskHost.tsx").read_text(encoding="utf-8")
    for fn in ("export async function askConfirm(", "export async function askText(", "export async function tell("):
        assert fn in ask, fn
    assert "useSyncExternalStore(askQueue.subscribe" in host and "useFocusTrap(panelRef" in host
    assert "min-h-11" in host, "44 px touch targets on a phone"
    pages = {name: (WEB / "pages" / name).read_text(encoding="utf-8") for name in ("Jobs.tsx", "MyPlot.tsx", "Make.tsx", "Looks.tsx")}
    assert "askConfirm({ title: fill(W.confirm_drop" in pages["Jobs.tsx"]
    assert "askText({ title: fill(W.report_ask" in pages["Jobs.tsx"]
    assert "askConfirm({ title: fill(W.confirm_buy" in pages["MyPlot.tsx"]
    assert "askConfirm({ title: fill(W.confirm_style" in pages["MyPlot.tsx"]
    assert 'askConfirm({ title: t("make.remove_confirm")' in pages["Make.tsx"]
    assert 'askConfirm({ title: t("looks.character_remove_confirm")' in pages["Looks.tsx"]
    # the logic test runs with the web suite (home.logic.test.ts imports it)
    assert "import '../lib/ask.logic.test.ts';" in (WEB / "pages" / "home.logic.test.ts").read_text(encoding="utf-8")


def test_the_android_shell_answers_js_dialogs_and_opens_the_picker():
    main = (ANDROID / "MainActivity.kt").read_text(encoding="utf-8")
    chrome = (ANDROID / "web" / "DashboardChrome.kt").read_text(encoding="utf-8")
    assert "webChromeClient = DashboardChrome(" in main
    assert "registerForActivityResult(ActivityResultContracts.StartActivityForResult())" in main
    assert "chrome?.deliverFiles(r.resultCode, r.data)" in main
    for override in ("override fun onJsAlert(", "override fun onJsConfirm(", "override fun onJsPrompt(", "override fun onShowFileChooser("):
        assert override in chrome, override
    assert "Intent.EXTRA_MIME_TYPES" in chrome and "Intent.EXTRA_ALLOW_MULTIPLE" in chrome
    assert "FileAccept.mimeTypes(params.acceptTypes)" in chrome
