"""The chat is still there when you come back, and each message shows when it was sent.

On the phone (0.8.15) the chat showed only the last message and its answer
after leaving the page and coming back, with nothing earlier to scroll to, and
every message read the time the chat was opened. The Runtime keeps only what
the model still holds in its context and re-stamps those rows after every
turn; the dashboard showed exactly that and made up the times.

Now the device keeps its own copy of the conversation and lays what the
Runtime still has over the end of it, the chat opens on the newest messages
with the earlier ones one tap away, and a message shows the time it was sent
or no time at all. The rules are in the web suite
(`chatHistory.logic.test.ts`); this file checks the wiring in patch 0067.
"""
import shutil
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
RUNTIME = ROOT / "runtime"
PATCH = (RUNTIME / "patches" / "0067-chat-history-stays.patch").read_text(encoding="utf-8")
WEB = RUNTIME / "overlay" / "web" / "src"
LOGIC = (WEB / "lib" / "chatHistory.logic.ts").read_text(encoding="utf-8")
EARLIER = (WEB / "components" / "EarlierMessages.tsx").read_text(encoding="utf-8")

# The patch opens with its description; the diff starts at "diff --git".
DIFF = PATCH[PATCH.index("diff --git "):]
ADDED = [line[1:].strip() for line in DIFF.splitlines() if line.startswith("+") and not line.startswith("+++")]
REMOVED = [line[1:].strip() for line in DIFF.splitlines() if line.startswith("-") and not line.startswith("---")]
ADDED_TEXT = "\n".join(ADDED)


def test_the_patch_is_plain_text_and_touches_only_the_chat():
    raw = (RUNTIME / "patches" / "0067-chat-history-stays.patch").read_bytes()
    assert b"\r" not in raw and not raw.startswith(b"\xef\xbb\xbf")
    files = [line[6:] for line in DIFF.splitlines() if line.startswith("+++ b/")]
    assert files == [
        "web/src/contexts/AgentContext.tsx",
        "web/src/contexts/sessionLifecycle.test.ts",
        "web/src/lib/chatHistoryStorage.ts",
        "web/src/pages/AgentChat.tsx",
    ], files


def test_opening_the_chat_lays_the_runtimes_rows_over_the_devices_copy():
    # Before: the Runtime's (trimmed) list replaced everything on screen.
    assert "setMessages(persistedToUiMessages(mapServerMessagesToPersisted(res.messages)));" in REMOVED
    assert (
        "setMessages(persistedToUiMessages(mergeHistory(loadChatHistory(sid), mapServerMessagesToPersisted(res.messages), trimmed)));"
        in ADDED
    )
    assert "import { mergeHistory } from '@/lib/chatHistory.logic';" in ADDED
    # Still behind the guard that stops a late answer from overwriting a chat the owner just changed.
    hunk = DIFF.split("setMessages(persistedToUiMessages(mergeHistory(")[0]
    assert "if (localMessageMutationVersionRef.current === hydrationStartedAtMutationVersion) {" in hunk[-900:]


def test_a_cleared_chat_stays_cleared():
    # Nothing from the Runtime means nothing on screen, whatever the device still holds.
    assert "if (server.length === 0) return [];" in LOGIC
    # A device copy that lines up nowhere with the Runtime's is not used.
    # unless the Runtime left its note that it trimmed the chat: then the device's part is kept.
    assert "if (paired === 0) return trimmed ? [...local, ...server] : server.slice();" in LOGIC
    assert "const trimmed = res.messages.some((row) => row.role === 'user' && isTrimBreadcrumb(row.content));" in ADDED
    # The patch leaves Clear (patch 0063) and the removal of a deleted conversation's copy alone.
    assert not any("clearAllMessages" in line or "removeChatHistory" in line or "resetTranscriptState" in line for line in ADDED + REMOVED)


def test_the_device_keeps_more_than_the_last_hundred_and_marks_its_copy():
    assert "const MAX_MESSAGES = 100;" in REMOVED
    assert "const slice = messages.slice(-MAX_MESSAGES);" in REMOVED
    assert "localStorage.setItem(storageKey(sessionId), JSON.stringify({ v: STORE_VERSION, messages: forStorage(messages) }));" in ADDED
    assert "export const KEEP_MESSAGES = 400;" in LOGIC
    # A full store keeps the newest part rather than nothing.
    assert "forStorage(messages, KEEP_CHARS / 8)" in ADDED_TEXT
    # A copy from an older version carries made-up times: they are dropped when it is read.
    assert "return parsed.v === STORE_VERSION ? parsed.messages : dropMadeUpTimes(parsed.messages);" in ADDED


def test_a_row_keeps_the_time_it_was_sent_or_none():
    # No more "now minus a second each" as a time anyone reads.
    assert "const ts = new Date(base + idx * 1000).toISOString();" in REMOVED
    assert "const sent = sentTimes(rows);" in ADDED
    assert "const known = sent[at] ?? null;" in ADDED
    assert "const ts = known ?? new Date(base + idx * 1000).toISOString();" in ADDED
    assert "if (!known) out[out.length - 1]!.timeUnknown = true;" in ADDED
    # The mark travels with the bubble: stored, read back, and on the message the page draws.
    assert ADDED.count("timeUnknown?: boolean;") == 4
    assert "timeUnknown: m.timeUnknown," in ADDED
    # The owner's turn carries the Runtime's stamp; a time shared by every row is the rewrite's.
    assert "const MODEL_STAMP = /^\\s*\\[CURRENT DATE & TIME: ([^\\]]*)\\]\\s*/;" in LOGIC
    assert "if (!at || (seen.get(at) ?? 0) > 1) return null;" in LOGIC


def test_the_bubble_shows_the_sent_time_and_nothing_when_it_is_not_known():
    assert "{msg.timestamp.toLocaleTimeString()}" in REMOVED
    assert "{!compact && !msg.timeUnknown && (" in ADDED
    assert "{timeCaption(msg.timestamp, new Date())}" in ADDED
    assert "import { timeCaption } from '@/lib/chatHistory.logic';" in ADDED


def test_the_chat_opens_on_the_newest_messages_with_the_earlier_ones_one_tap_away():
    assert "import { EarlierMessages, useEarlierMessages } from '@/components/EarlierMessages';" in ADDED
    assert "const earlier = useEarlierMessages(messages.filter((msg) => showToolActivity || !msg.toolCall), sessionId);" in ADDED
    assert "<EarlierMessages hidden={earlier.hidden} onMore={earlier.more} />" in ADDED
    assert "{earlier.shown" in ADDED
    # The control is a real button, thumb sized, and gone when nothing is folded away.
    assert "if (hidden <= 0) return null;" in EARLIER
    assert 'type="button"' in EARLIER and "min-h-[44px]" in EARLIER and "{earlierLabel(hidden)}" in EARLIER
    # Another conversation starts from its newest messages again.
    assert "}, [conversation]);" in EARLIER
    assert "export const PAGE = 40;" in LOGIC


def test_new_words_are_plain_and_in_the_overlay():
    # No new lines in the upstream string table, no em dashes in what the owner reads.
    assert "i18n.ts" not in DIFF
    for text in (LOGIC, EARLIER):
        assert "—" not in text
    assert "Show 1 earlier message" in LOGIC and "earlier messages (" in LOGIC


def test_the_logic_suite_passes():
    node = shutil.which("node")
    if node is None:
        pytest.skip("node is not installed")
    out = subprocess.run(
        [node, "--experimental-strip-types", "--test", str(WEB / "lib" / "chatHistory.logic.test.ts")],
        capture_output=True, text=True, timeout=180,
    )
    assert out.returncode == 0, out.stdout + out.stderr
