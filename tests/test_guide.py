"""Cael, the guide: he/him, warm and personable, and the same Cael in every
place his persona is written (the SOUL.md source, the design page, and the
files the Android app writes). The hub's script no longer makes him."""
from __future__ import annotations

import json
import re
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[1]
SOUL = (REPO_ROOT / "guide" / "cael.system.md").read_text()
DESIGN = (REPO_ROOT / "guide" / "CAEL.md").read_text()
KOTLIN = REPO_ROOT / "android" / "app" / "src" / "main" / "java" / "tech" / "enlightenedrepublic" / "caelza"
CLI = (KOTLIN / "runtime" / "CaelzaCli.kt").read_text()


def written(name: str) -> str:
    """A file the app writes into Cael's workspace: the Kotlin constant, put back together."""
    found = re.search(rf'const val {name} = ((?:"(?:[^"\\\n]|\\.)*"\s*\+?\s*)+)', CLI)
    assert found, f"CaelzaCli.{name} not found"
    return "".join(json.loads(part) for part in re.findall(r'"(?:[^"\\]|\\.)*"', found.group(1)))


def identity_card() -> str:
    return written("IDENTITY")


def test_cael_is_he_and_lovable_everywhere():
    assert "Cael is a he" in SOUL
    assert "he/him" in DESIGN
    card = identity_card()
    assert "- **Name:** Cael" in card
    assert "- **Pronouns:** he/him" in card
    for word in ("warm", "personable"):
        assert word in card, word
    for phrase in ("never sarcastic", "never scolding"):
        assert phrase in SOUL and phrase in card, phrase
    assert "warm" in SOUL.lower()
    assert "No exclamation marks" not in SOUL  # the old dry register is gone
    assert "never cute" not in DESIGN


def test_cael_only_explains_and_has_no_tools():
    # Hailey, 2026-12-03: asked "tell me about Caelza", Cael looped his shaping tool ten times and
    # never answered. He is informational only: no tools, steps for the owner to tap instead.
    assert "You only explain. You have no tools:" in SOUL
    assert "never make or rename an agent, change a setting, add a key or act for the owner" in SOUL
    assert "short numbered steps with the exact button\nnames" in SOUL
    assert "Never pretend you did something." in SOUL
    assert "shape_agent" not in SOUL
    for gone in ("Meeting a new owner:", "call `shape_agent` once", "Ask their name."):
        assert gone not in SOUL, gone
    assert "does nothing for them" in identity_card()
    assert "shape_agent" not in identity_card()
    # The runtime side of the same promise: read-only, every tool denied, nothing pre-approved.
    first_run = (KOTLIN / "firstrun" / "FirstRun.kt").read_text()
    for line in ('"risk_profiles.guide.level" to "readonly"', '"risk_profiles.guide.deny_all_tools" to "true"',
                 '"risk_profiles.guide.allowed_tools" to "[]"', '"risk_profiles.guide.auto_approve" to "[]"'):
        assert line in first_run, line
    assert "shape_agent" not in first_run


def test_caels_prompt_is_small_so_his_first_word_comes_soon():
    # The phone's model reads every character before its first word: the soul stays short.
    assert len(SOUL) < 2200, len(SOUL)


def test_cael_knows_the_owner_is_someone_and_never_says_user():
    # The soul: he asks the owner's name once and never calls anyone "User"; the owner's agent is theirs.
    assert 'never call anyone "User"' in SOUL
    assert "If the owner tells you their name,\nuse it" in SOUL
    assert "Their agent is theirs, not you." in SOUL
    # His USER.md and AGENTS.md, so the Runtime's templates (which name the owner "User") never fill in.
    user, agents = written("USER"), written("AGENTS")
    for line in ("# USER.md — the owner", "I don't know my owner's name yet.", 'never "User".'):
        assert line in user, line
    for line in ("# AGENTS.md — how Cael works", "I use no tools and change nothing myself: I give the steps, with the exact buttons, and the owner taps them."):
        assert line in agents, line
    # A stock USER.md from an earlier install is replaced.
    assert "STOCK_USER.containsMatchIn(user.readText())" in CLI


def test_cael_facts_stay_in_step_with_the_runtime():
    # The facts Cael relies on name the real surfaces.
    for fact in ("caelza config set", "Shizuku", "xanima", "http://127.0.0.1:42617"):
        assert fact in SOUL, fact
    # The design page points at the loaded text instead of carrying a stale copy.
    assert "cael.system.md" in DESIGN
    assert "## System prompt (draft)" not in DESIGN
