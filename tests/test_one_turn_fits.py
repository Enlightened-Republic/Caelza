"""One turn always fits (0057, the town tool's cap, the phone's provider windows).

Lio stopped answering after joining Ether Hollow: `me` then `town` (about 43,000
characters) plus the system prompt came to about 52,300 tokens against the 32,000 the
Runtime falls back to when a provider has no `context_window`. Four layers keep that
from happening again; these tests pin each one.
"""
import tomllib
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[1]
PATCHES = REPO_ROOT / "runtime" / "patches"
PATCH = (PATCHES / "0057-one-turn-fits.patch").read_text(encoding="utf-8")
TOOL = (REPO_ROOT / "runtime/overlay/crates/caelza-tools/src/ether_hollow.rs").read_text(encoding="utf-8")
STORE = (REPO_ROOT / "android/app/src/main/java/tech/enlightenedrepublic/caelza/runtime/RuntimeStore.kt").read_text(encoding="utf-8")
MANIFEST = tomllib.loads((REPO_ROOT / "bundle" / "manifest.toml").read_text(encoding="utf-8"))


def test_the_patch_touches_the_trimmer_the_turn_and_the_chat_only():
    files = [line[len("+++ b/"):] for line in PATCH.splitlines() if line.startswith("+++ b/")]
    assert files == [
        "crates/caelza-runtime/src/agent/history_trim.rs",
        "crates/caelza-runtime/src/agent/turn/mod.rs",
        "web/src/contexts/AgentContext.tsx",
        "web/src/lib/chatHistoryStorage.ts",
        "web/src/pages/AgentChat.tsx",
    ], files
    assert "\r" not in PATCH, "patches are LF only"
    numbers = sorted(p.name[:4] for p in PATCHES.glob("*.patch"))
    assert numbers.count("0057") == 1
    assert MANIFEST["components"]["runtime"]["one_turn_fits_patch"] == "runtime/patches/0057-one-turn-fits.patch"


def test_the_newest_turn_is_shrunk_before_the_turn_fails():
    assert "+pub fn fit_newest_turn_tool_results(" in PATCH
    assert "+pub fn cap_newest_turn_tool_results(" in PATCH
    assert "+pub const MIN_TOOL_RESULT_KEEP: usize = 2_000;" in PATCH
    # The shrink sits right before the context-window error, and the stored history gets the same cut.
    turn = PATCH.split("+++ b/crates/caelza-runtime/src/agent/turn/mod.rs")[1].split("+++ b/")[0]
    assert "fit_newest_turn_tool_results(" in turn and "cap_newest_turn_tool_results(turn_state.history, cap)" in turn
    assert " let retained_tokens = dispatch_tokens(reported_population_estimated);" in turn
    assert "were left out so the turn fits the model's context window" in PATCH


def test_the_chat_hides_the_models_stamps_and_trim_notes_and_says_too_big_plainly():
    assert "+const MODEL_TIMESTAMP_RE = /^\\s*\\[CURRENT DATE & TIME: [^\\]]*\\]\\s*/;" in PATCH
    assert "[earlier turns omitted to fit the context window]" in PATCH
    assert "+const SHOW_TRIM_NOTICES = false;" in PATCH
    assert "That was more than your agent can read at once" in PATCH


def test_the_town_tool_never_hands_back_a_whole_town():
    assert "pub const MAX_ANSWER_CHARS: usize = 8_000;" in TOOL
    assert "ToolOutput::json(fit_answer(answer, MAX_ANSWER_CHARS))" in TOOL
    assert "_shortened" in TOOL


def test_the_phone_knows_its_providers_windows_and_caps_tool_answers():
    assert '"anthropic" to 200_000' in STORE
    assert "const val KEY_TOOL_RESULT_CHARS = 12000" in STORE
    assert "repairProviderWindows(repairLocalRuntimeProfile(" in STORE
