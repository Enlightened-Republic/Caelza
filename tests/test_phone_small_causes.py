"""Small causes a phone test found: the search tool, the command list, a log line's reason, the town's blank start.

- `content_search` failed on every call on the phone: with no ripgrep it ran `grep` with
  `--binary-files=without-match`, which Android's grep does not know. The tool now tries its
  options once and uses its built-in search when grep refuses them.
- The agent said it could run "git, ls, cat, python, node" on a phone that has no git: the
  prompt's safety summary printed the Runtime's whole default command list. On Android it now
  names only the commands that are on PATH.
- Logs showed "providers: API error" with no reason. The Runtime logs the status and the
  provider's answer; the page kept them folded. The row now prints the reason, and on a phone
  the message gets the row's full width.
- Walk In showed the engine's splash for most of a minute with no sign of progress. The town's
  activity now shows one line over it until the town starts.

The rules are in `logReason.logic.test.ts`, the Rust tests the patch adds and the app's
`TownAppTest`; this file runs the web suite and checks the wiring.
"""
import shutil
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
RUNTIME = ROOT / "runtime"
PATCH = (RUNTIME / "patches" / "0071-phone-small-causes.patch").read_text(encoding="utf-8")
WEB = RUNTIME / "overlay" / "web" / "src"
REASON = (WEB / "lib" / "logReason.logic.ts").read_text(encoding="utf-8")
ANDROID = ROOT / "android" / "app" / "src"
TOWN_ACTIVITY = (ANDROID / "main" / "java" / "tech" / "enlightenedrepublic" / "caelza" / "world" / "TownActivity.kt").read_text(encoding="utf-8")
TOWN_APP = (ANDROID / "main" / "java" / "tech" / "enlightenedrepublic" / "caelza" / "world" / "TownApp.kt").read_text(encoding="utf-8")
TOWN_TEST = (ANDROID / "test" / "java" / "tech" / "enlightenedrepublic" / "caelza" / "world" / "TownAppTest.kt").read_text(encoding="utf-8")
CI = (ROOT / ".github" / "workflows" / "ci.yml").read_text(encoding="utf-8")

# The patch opens with its description; the diff starts at "diff --git".
DIFF = PATCH[PATCH.index("diff --git "):]


def part(path: str) -> str:
    """One file's part of the diff."""
    start = DIFF.index(f"diff --git a/{path} ")
    end = DIFF.find("diff --git ", start + 1)
    return DIFF[start:] if end < 0 else DIFF[start:end]


def added(path: str) -> str:
    return "\n".join(line[1:] for line in part(path).splitlines() if line.startswith("+") and not line.startswith("+++"))


def removed(path: str) -> list[str]:
    return [line[1:].strip() for line in part(path).splitlines() if line.startswith("-") and not line.startswith("---")]


SEARCH = "crates/caelza-tools/src/content_search.rs"
POLICY = "crates/caelza-config/src/policy.rs"
LOGS = "web/src/pages/Logs.tsx"


def test_the_patch_is_plain_text_and_touches_three_files():
    assert "\r" not in PATCH and not PATCH.startswith("﻿")
    files = [line[6:] for line in DIFF.splitlines() if line.startswith("+++ b/")]
    assert files == [POLICY, SEARCH, LOGS], files


def test_the_logic_suite_passes():
    node = shutil.which("node")
    if not node:
        pytest.skip("node is not installed")
    run = subprocess.run(
        [node, "--experimental-strip-types", "--test", "lib/logReason.logic.test.ts"],
        cwd=WEB, capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=120,
    )
    assert run.returncode == 0, run.stdout[-3000:] + run.stderr[-2000:]


# --- content_search -----------------------------------------------------------

def test_grep_is_used_only_when_it_takes_the_tools_options():
    text = added(SEARCH)
    assert '} else if which::which("grep").is_ok() && grep_takes_our_options() {' in text
    assert removed(SEARCH) == ['} else if which::which("grep").is_ok() {']
    # The probe passes the option Android's grep lacks, on an empty input, and reads no files.
    assert '"--binary-files=without-match",' in text
    assert ".stdin(Stdio::null())" in text
    assert '"-r"' not in text.split("fn grep_takes_our_options")[0].split("const GREP_PROBE_ARGS")[1].split("];")[0]
    # 0 and 1 are grep's "it ran" exits; anything else falls back to the built-in search.
    assert "matches!(exit_code, Some(0 | 1))" in text
    assert ".unwrap_or(false)" in text
    # Tried once, not on every search.
    assert "static PROBE: OnceLock<bool> = OnceLock::new();" in text
    # Its test, and the step that runs it.
    assert "fn grep_probe_passed_only_when_grep_took_the_options() {" in text
    assert 'cargo test --locked -p caelza-tools --lib content_search::tests::grep_probe"' in CI


def test_the_ci_step_sits_after_the_skills_gate():
    names = [line.split("- name:", 1)[1].strip() for line in CI.splitlines() if line.strip().startswith("- name:")]
    at = names.index("The search tool's grep probe test")
    assert names[at - 1] == "The ClawHub skills gate's tests"


# --- the command list ---------------------------------------------------------

def test_the_summary_names_only_commands_the_phone_has():
    text = added(POLICY)
    assert '.filter(|c| !cfg!(target_os = "android") || command_on_path(c, path.as_deref()))' in text
    assert 'let path = std::env::var_os("PATH");' in text
    assert "std::env::split_paths(path).any(|dir| dir.join(cmd).is_file())" in text
    # The wildcard, a path and a process with no PATH are left alone.
    assert "if cmd == \"*\" || cmd.contains('/') {" in text
    # Only the words change: the policy's own list is not filtered anywhere.
    assert "self.allowed_commands =" not in text and "allowed_commands.retain" not in text
    # What is removed is the old way of building the same line, nothing else.
    assert removed(POLICY) == ["// Allowed commands", "if !self.allowed_commands.is_empty() {", "let cmds: Vec<String> = self", ".allowed_commands", ".iter()", '.map(|c| format!("`{c}`"))', ".collect();"], removed(POLICY)
    assert "fn command_on_path_finds_only_programs_that_are_there() {" in text


# --- the Logs page --------------------------------------------------------------

def test_the_row_prints_the_reason_the_runtime_logged():
    text = added(LOGS)
    assert "import { logReason } from '@/lib/logReason.logic';" in text
    assert "const reason = logReason(event.attributes);" in text
    assert "{reason && (" in text and "data-log-reason" in text
    # The reason is read, never made up: only the row's own attributes.
    assert "attributes.status" in REASON and "attributes.body" in REASON and "attributes.error" in REASON
    # The folded attributes stay as they were.
    assert "logs.attributes" not in "\n".join(removed(LOGS))


def test_on_a_phone_the_message_gets_the_rows_full_width():
    text = added(LOGS)
    assert '<div className="flex flex-wrap items-start gap-x-3 gap-y-1">' in text
    assert '<div className="min-w-0 flex-[1_1_100%] sm:flex-1" data-log-body>' in text
    assert removed(LOGS) == ['<div className="flex items-start gap-3">', '<div className="flex-1 min-w-0">'], removed(LOGS)


# --- the town's blank start ------------------------------------------------------

def test_the_town_says_it_is_loading_and_the_line_always_goes():
    assert 'const val LOADING_LINE = "Loading Ether Hollow. This can take about a minute."' in TOWN_APP
    assert "const val LOADING_MAX_MS = 180_000L" in TOWN_APP
    assert "text = TownApp.LOADING_LINE" in TOWN_ACTIVITY
    # Shown when the town opens, over the engine's splash.
    assert "super.onCreate(savedInstanceState)\n        showLoading()" in TOWN_ACTIVITY
    # Gone when the town's main loop starts, and after a while at the latest.
    assert "override fun onGodotMainLoopStarted() {" in TOWN_ACTIVITY
    assert "runOnUiThread { hideLoading() }" in TOWN_ACTIVITY
    assert "main.postDelayed({ hideLoading() }, TownApp.LOADING_MAX_MS)" in TOWN_ACTIVITY
    # It never takes a tap from the town.
    assert "isClickable = false" in TOWN_ACTIVITY
    assert "fun the_loading_line_says_what_is_happening_and_always_goes_away()" in TOWN_TEST
