"""Phone chat: the options above the chat fold away so the conversation has the screen.

At phone width the chat page stacked the conversation picker and voice switch,
the model picker, the check-in line with its buttons and the Compact / tool
activity / Clear toolbar above the conversation, which left it a strip above
the message box. They now fold behind one button on the agent's title row.
The rules are in the web suite (`chatOptions.logic.test.ts`); this file checks
the wiring: what folds, the button, the count for unread notes, the remembered
choice, and that a wide screen is as it was.
"""
import shutil
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
RUNTIME = ROOT / "runtime"
PATCHES = RUNTIME / "patches"
PATCH = (PATCHES / "0064-phone-chat-options.patch").read_text(encoding="utf-8")
CLEAR_PATCH = (PATCHES / "0063-clear-this-chat.patch").read_text(encoding="utf-8")
WEB = RUNTIME / "overlay" / "web" / "src"
LOGIC = (WEB / "lib" / "chatOptions.logic.ts").read_text(encoding="utf-8")
HOOKS = (WEB / "lib" / "chatOptions.ts").read_text(encoding="utf-8")
NOTES_TSX = (WEB / "components" / "CheckInNotes.tsx").read_text(encoding="utf-8")
CSS = (WEB / "caelza-brand.css").read_text(encoding="utf-8")

# The patch opens with its description; the diff starts at "diff --git".
DIFF = PATCH[PATCH.index("diff --git "):]
ADDED = [line[1:].strip() for line in DIFF.splitlines() if line.startswith("+") and not line.startswith("+++")]
REMOVED = [line[1:].strip() for line in DIFF.splitlines() if line.startswith("-") and not line.startswith("---")]
ADDED_TEXT = "\n".join(ADDED)


def test_the_patch_touches_only_the_chat_page():
    files = [line[6:] for line in DIFF.splitlines() if line.startswith("+++ b/")]
    assert files == ["web/src/pages/AgentChat.tsx"], files


def test_one_button_on_the_title_row_only_on_a_phone():
    # Rendered only at phone width, so a wide screen has no new control.
    assert "{narrow && (" in ADDED_TEXT
    assert "const narrow = useNarrowScreen();" in ADDED_TEXT
    assert "data-chat-options-toggle" in ADDED_TEXT
    # A real button that says what it does and whether the rows are open.
    assert 'type="button"' in ADDED_TEXT and "onClick={toggleOptions}" in ADDED_TEXT
    assert "aria-expanded={optionsOpen}" in ADDED_TEXT
    assert "aria-label={optionsLabel(optionsOpen, waitingNotes)}" in ADDED_TEXT
    # Thumb sized: 36 px high, the phone pass's minimum.
    assert "h-9" in ADDED_TEXT
    # The phone width is the one the phone-first stylesheet already uses.
    assert 'export const NARROW_QUERY = "(max-width: 640px)";' in LOGIC
    assert "@media (max-width: 640px)" in CSS
    assert "window.matchMedia(NARROW_QUERY)" in HOOKS and "mq.addEventListener('change', onChange)" in HOOKS


def test_the_pickers_the_check_in_card_and_the_toolbar_fold_together():
    # The conversation picker, the voice switch and the model picker.
    assert "<div className={`flex items-center gap-2 flex-wrap min-w-0 ${optionsAreFolded ? 'hidden' : ''}`} data-chat-option>" in ADDED
    assert '<div className="flex items-center gap-2 flex-wrap min-w-0">' in REMOVED
    # The check-in card: told it is folded, and asked how many notes wait.
    assert "<CheckInNotes alias={agentAlias} name={agentLabel} folded={optionsAreFolded} onUnread={setUnreadNotes} />" in ADDED_TEXT
    assert "${folded ? 'hidden' : ''}" in NOTES_TSX
    # The Compact / tool activity / Clear toolbar.
    assert "className={`flex items-center justify-end gap-2 px-4 py-2 border-b border-pc-border bg-pc-surface ${optionsAreFolded ? 'hidden' : ''}`}" in ADDED_TEXT
    # Folded only at phone width and only until the owner opens them.
    assert "const optionsAreFolded = optionsFolded(narrow, optionsOpen);" in ADDED_TEXT
    assert "return narrow && !open;" in LOGIC


def test_nothing_is_removed_only_folded():
    # The patch takes away no control: every removed line comes back with the fold on it.
    gone = REMOVED
    assert gone == [
        "import { Send, Square, User, AlertCircle, Copy, Check, X, Trash2, Minimize2, Maximize2, ChevronDown, Wrench, BarChart2, FolderOpen, ImagePlus, Loader2 } from 'lucide-react';",
        '<div className="flex items-center gap-2 flex-wrap min-w-0">',
        "{agentAlias !== GUIDE && <CheckInNotes alias={agentAlias} name={agentLabel} />}",
        '<div className="flex items-center justify-end gap-2 px-4 py-2 border-b border-pc-border bg-pc-surface">',
    ], gone
    # The card keeps its own dismiss, its folded line and its settings (PR #159).
    for kept in ("data-check-in-dismiss", "Got it", "earlierLabel(earlier.length)", "When I message you", "overflow-y-auto max-h-[26vh]"):
        assert kept in NOTES_TSX, kept
    # Clearing still asks first.
    assert "+    const yes = await askConfirm({" in CLEAR_PATCH


def test_an_unread_note_is_never_hidden_silently():
    # The count sits on the button while the rows are folded.
    assert "const optionsCount = optionsBadge(waitingNotes, optionsOpen);" in ADDED_TEXT
    assert "data-chat-options-badge" in ADDED_TEXT and "{optionsCount}" in ADDED_TEXT
    # Cael, the guide, has no check-in card, so no count either.
    assert "const waitingNotes = agentAlias !== GUIDE ? unreadNotes : 0;" in ADDED_TEXT
    # The card reports the notes still to read, from the same split it shows.
    assert "const unread = known ? splitNotes(notes, readUpTo(seen, dismissed)).fresh.length : 0;" in NOTES_TSX
    assert "onUnread?.(unread);" in NOTES_TSX
    # A note that was never on screen is not marked read: the folded card skips the mark.
    seen_effect = NOTES_TSX.split("// What is on screen now counts as read next time.")[1].split("}, [notes, alias, folded]);")[0]
    assert seen_effect.index("if (folded) return;") < seen_effect.index("storeId(SEEN_PREFIX, alias, newest)")


def test_the_choice_is_remembered_like_the_other_chat_switches():
    assert 'export const OPTIONS_KEY = "caelza_chat_options_open";' in LOGIC
    assert "parseOptionsOpen(localStorage.getItem(OPTIONS_KEY))" in HOOKS
    assert "localStorage.setItem(OPTIONS_KEY, storedOptionsOpen(next))" in HOOKS
    # Storage that throws (private mode) never breaks the chat.
    assert HOOKS.count("try {") >= 3 and HOOKS.count("catch") >= 3
    assert "const [optionsOpen, toggleOptions] = useChatOptionsOpen();" in ADDED_TEXT


def test_the_rules_run_with_the_web_suite():
    assert 'import "./chatOptions.logic.test.ts";' in (WEB / "lib" / "simple.logic.test.ts").read_text(encoding="utf-8")


@pytest.mark.skipif(shutil.which("node") is None, reason="node not installed")
def test_the_logic_suite_passes():
    out = subprocess.run(
        ["node", "--experimental-strip-types", "--test", str(WEB / "lib" / "chatOptions.logic.test.ts")],
        capture_output=True, text=True, timeout=120,
    )
    assert out.returncode == 0, out.stdout + out.stderr
