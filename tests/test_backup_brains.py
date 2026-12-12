"""Backup brains (0059): an agent carries on when its brain runs out of credit.

The Runtime already walks a per-brain list (`[providers.models.<kind>.<alias>]
fallback = [...]`). Caelza adds three things on top, pinned here: an ordinary
bad request stops the walk instead of quietly switching; the chat says one plain
line when the agent switches and when it's back (in place of the Runtime's own
notice, across providers); and Connections has a Backup brains card with the
list we recommend for the owner's setup, a hand-edited list, and a slot for a
future Caelza credit subscription.
"""
import shutil
import subprocess
import tomllib
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parents[1]
PATCHES = REPO_ROOT / "runtime" / "patches"
PATCH = (PATCHES / "0059-backup-brains.patch").read_text(encoding="utf-8")
OVERLAY = REPO_ROOT / "runtime" / "overlay"
MODULE = (OVERLAY / "crates/caelza-providers/src/caelza_fallback.rs").read_text(encoding="utf-8")
WEB = OVERLAY / "web" / "src"
LOGIC = (WEB / "lib/backupBrains.logic.ts").read_text(encoding="utf-8")
IO = (WEB / "lib/backupBrains.ts").read_text(encoding="utf-8")
CARD = (WEB / "pages/connections/BackupBrains.tsx").read_text(encoding="utf-8")
CONNECTIONS = (WEB / "pages/connections/Connections.tsx").read_text(encoding="utf-8")
CONNECTIONS_IO = (WEB / "lib/connections.ts").read_text(encoding="utf-8")
MANIFEST = tomllib.loads((REPO_ROOT / "bundle" / "manifest.toml").read_text(encoding="utf-8"))
FAQ = (REPO_ROOT / "guide" / "FAQ.md").read_text(encoding="utf-8")
CI = (REPO_ROOT / ".github" / "workflows" / "ci.yml").read_text(encoding="utf-8")


def _hunk(path: str) -> str:
    return PATCH.split(f"+++ b/{path}")[1].split("+++ b/")[0]


def test_the_patch_touches_the_registry_the_walk_the_turn_and_the_web_list_only():
    files = [line[len("+++ b/"):] for line in PATCH.splitlines() if line.startswith("+++ b/")]
    assert files == [
        "crates/caelza-providers/src/lib.rs",
        "crates/caelza-providers/src/reliable.rs",
        "crates/caelza-runtime/src/agent/agent.rs",
        "web/package.json",
    ], files
    assert "\r" not in PATCH, "patches are LF only"
    numbers = sorted(p.name[:4] for p in PATCHES.glob("*.patch"))
    assert numbers.count("0059") == 1
    assert MANIFEST["components"]["runtime"]["backup_brains_patch"] == "runtime/patches/0059-backup-brains.patch"


def test_an_ordinary_bad_request_stops_the_walk_and_the_reason_is_kept():
    assert "+pub mod caelza_fallback;" in _hunk("crates/caelza-providers/src/lib.rs")
    walk = _hunk("crates/caelza-providers/src/reliable.rs")
    assert "+        let mut caelza_chain_stopped = false;" in walk
    assert "+                if caelza_chain_stopped {" in walk
    assert "+                                if crate::caelza_fallback::stops_the_chain(&e) {" in walk
    assert "+                    crate::caelza_fallback::remember_failure(provider_name, cause);" in walk
    # Only additions: the Runtime's own walk is otherwise as upstream has it.
    assert not [l for l in walk.splitlines() if l.startswith("-") and not l.startswith("---")]


def test_the_classifier_knows_credit_busy_and_a_refused_key():
    for words in ('"credit balance"', '"insufficient_quota"', '"exceeded your current quota"', '"payment required"'):
        assert words in MODULE, words
    for words in ('"pool_empty"', '"upstream_busy"', '"too many requests"'):
        assert words in MODULE, words
    assert "const BAD_REQUEST_STATUSES: &[u16] = &[400, 405, 409, 413, 415, 422];" in MODULE
    assert "pub fn stops_the_chain(err: &anyhow::Error) -> bool {" in MODULE
    # The Runtime's own safeguard fallback (a model refusal) keeps moving on.
    assert "AnthropicRefusalError" in MODULE


def test_the_chat_says_one_plain_line_on_the_switch_and_on_the_way_back():
    assert '"Switched to {}: {}."' in MODULE
    assert '"Back on {}."' in MODULE
    assert 'format!("your {name} credits ran out")' in MODULE
    assert '"Caelza Free".into()' in MODULE and '"the model on this phone".into()' in MODULE
    turn = _hunk("crates/caelza-runtime/src/agent/agent.rs")
    assert "+    async fn append_switch_note(" in turn
    assert "caelza_providers::caelza_fallback::switch_note(" in turn
    assert "if !caelza_providers::caelza_fallback::runtime_notice_wanted(fallback) {" in turn
    # Both the plain turn and the streamed turn get it.
    assert turn.count(".append_switch_note(") == 2
    assert not [l for l in turn.splitlines() if l.startswith("-") and not l.startswith("---")]


def test_the_notes_never_carry_a_key():
    # "invalid_api_key" is an error a provider sends back, not a key: nothing here reads a key's value.
    for src in (MODULE, LOGIC, IO, CARD):
        assert ".api_key" not in src and "api_key =" not in src


def test_connections_has_the_card_with_the_recommendation_and_the_hand_edited_list():
    assert "import BackupBrains from \"./BackupBrains\";" in CONNECTIONS
    assert "<BackupBrains st={st} freeTick={freeTick}" in CONNECTIONS
    assert "Recommended for you" in CARD and "Use recommended" in CARD
    assert "Change the list" in CARD and "Save list" in CARD
    assert "data-backup-add" in CARD


def test_the_subscription_slot_is_marked_and_empty():
    assert "SUBSCRIPTION SLOT" in LOGIC
    assert "export const SUBSCRIPTION: { ref: string; label: string } | null = null;" in LOGIC


def test_removing_a_key_takes_it_out_of_every_list_first():
    remove = CONNECTIONS_IO.split("export async function removeKey(")[1]
    assert remove.index("await pruneBrain(ref);") < remove.index("await deleteProp(keyPath(ref));")


def test_the_logic_suite_is_in_the_web_list():
    package = _hunk("web/package.json")
    assert "src/lib/backupBrains.logic.test.ts" in package


@pytest.mark.skipif(shutil.which("node") is None, reason="node not installed")
def test_the_logic_suite_passes():
    suite = WEB / "lib" / "backupBrains.logic.test.ts"
    out = subprocess.run(["node", "--experimental-strip-types", "--test", str(suite)], capture_output=True, text=True, timeout=120)
    assert out.returncode == 0, out.stdout + out.stderr


def test_the_faq_answers_running_out_of_credit():
    assert "## What happens when my key runs out of credit?" in FAQ
    assert "## What are backup brains, and which should I pick?" in FAQ
    assert "Switched to Caelza Free: your Anthropic" in FAQ


def test_ci_runs_the_rust_tests():
    assert 'cargo test --locked -p caelza-providers --lib caelza_fallback::' in CI
