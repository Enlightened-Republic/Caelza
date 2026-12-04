"""Cael only explains (Hailey, 2026-12-03).

On the Revvl, "tell me about Caelza" took ten minutes and never got an
answer: Cael read the question as a request to name the agent, called his
shaping tool ten times on a slow phone model, leaked a stray `</think>` and
stopped at the tool limit. Now:

- Cael has no tools anywhere he is made (the app, the hub installer, the PC
  dashboard), and an existing install loses his old tool at the next start.
- His prompt is short and tells him to give steps with the real buttons and
  never act; the common questions are answered at once from written text with
  no model call, in his panel and in his chat.
- No reply, Cael's or an agent's, shows a model's thinking.

The logic's own behaviour is under node (`instant.logic.test.ts`,
`think.logic.test.ts`), run here and in the web suite.
"""
from __future__ import annotations

import re
import shutil
import subprocess
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parents[1]
WEB = REPO_ROOT / "runtime" / "overlay" / "web" / "src"
APP = REPO_ROOT / "android" / "app" / "src" / "main"
KT = APP / "java" / "tech" / "enlightenedrepublic" / "caelza"
PATCH = (REPO_ROOT / "runtime" / "patches" / "0053-cael-info-only.patch").read_text(encoding="utf-8")


def read(p: Path) -> str:
    return p.read_text(encoding="utf-8")


# --- no action tools -------------------------------------------------------------------------

def test_cael_has_no_action_tools_on_any_installer():
    first_run = read(KT / "firstrun" / "FirstRun.kt")
    cael_block = first_run.split("fun caelConfig(provider: String)")[1].split(")\n")[0]
    for line in ('"risk_profiles.guide.level" to "readonly"', '"risk_profiles.guide.deny_all_tools" to "true"',
                 '"risk_profiles.guide.allowed_tools" to "[]"', '"risk_profiles.guide.auto_approve" to "[]"'):
        assert line in cael_block, line
    setup = read(REPO_ROOT / "scripts" / "model-setup.sh")
    assert "cset risk_profiles.guide.deny_all_tools true" in setup
    logic = read(WEB / "lib" / "cael.logic.ts")
    assert 'value: "readonly"' in logic and "deny_all_tools`, value: true" in logic
    for text in (first_run, setup, logic, read(REPO_ROOT / "guide" / "cael.system.md"), read(APP / "assets" / "cael.system.md")):
        assert "shape_agent" not in text.split("# --- Cael's persona")[0] if text is setup else "shape_agent" not in text


def test_an_existing_install_loses_the_tool_at_its_next_start():
    store = read(KT / "runtime" / "RuntimeStore.kt")
    repair = store.split("fun repairGuideProfile(text: String): String")[1].split("\n        }\n")[0]
    assert "GUIDE_LINES" in repair
    assert '"level" to "\\"readonly\\""' in store and '"deny_all_tools" to "true"' in store
    assert '"allowed_tools" to "[]"' in store and '"auto_approve" to "[]"' in store
    # ...and his old files (soul, card, AGENTS.md) are refreshed from this version's texts.
    service = read(KT / "RuntimeService.kt")
    assert "refreshCaelPersona()\n            corpusJob?.cancel()" in service
    cli = read(KT / "runtime" / "CaelzaCli.kt")
    assert '!text.contains("You have no tools")' in cli


def test_the_soul_says_he_only_explains_and_stays_small():
    soul = read(REPO_ROOT / "guide" / "cael.system.md")
    assert soul == read(APP / "assets" / "cael.system.md")
    assert "You only explain. You have no tools:" in soul
    assert "short numbered steps with the exact button" in soul and "Never pretend you did something." in soul
    assert "Home, Chat, Diary, Skills, Where I live, Style and\n  Dashboard" in soul
    assert len(soul) < 2200


# --- instant answers and think stripping, wired ------------------------------------------------

def test_the_panel_answers_common_questions_without_the_model():
    button = read(WEB / "guide" / "CaelButton.tsx")
    ask = button.split("const ask = () => {")[1].split("const ws = new WebSocketClient")[0]
    assert "instantAnswer(q)" in ask and "return;" in ask
    assert 'stripThink(reply.text)' in button


def test_the_chat_strips_thinking_and_answers_caels_common_questions():
    assert "+import { stripThink } from '@/lib/think.logic';" in PATCH
    assert "+        ? stripThink(stripServerTimestamp(msg.content))" in PATCH
    assert "{stripThink(streamingContent)}" in PATCH
    assert "+    const instant = agentAlias === GUIDE && !isSlashCommand(trimmed) ? instantAnswer(trimmed) : null;" in PATCH
    assert "+      addLocalExchange(trimmed, instantMarkdown(instant));" in PATCH
    files = re.findall(r"^\+\+\+ b/(.+)$", PATCH, flags=re.M)
    assert files == ["web/src/contexts/AgentContext.tsx", "web/src/pages/AgentChat.tsx"], files


def test_the_web_suite_runs_the_new_logic_tests():
    guide_test = read(WEB / "guide" / "guide.logic.test.ts")
    assert 'import "./instant.logic.test.ts";' in guide_test
    assert 'import "../lib/think.logic.test.ts";' in guide_test


@pytest.mark.skipif(shutil.which("node") is None, reason="node is not installed")
@pytest.mark.parametrize("test_file", [WEB / "guide" / "instant.logic.test.ts", WEB / "lib" / "think.logic.test.ts"])
def test_the_logic_tests_pass(test_file: Path):
    out = subprocess.run(["node", "--experimental-strip-types", "--test", str(test_file)], capture_output=True, text=True,
                         encoding="utf-8", errors="replace")
    assert out.returncode == 0, out.stdout[-3000:] + out.stderr[-2000:]
