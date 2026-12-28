"""The starter set: every file a new agent starts with says it is a buddy, briefly.

Hailey's phone, 2026-12-01: the owner's agent answered "welcome aboard" with
"Of course, I'm here to help with all kinds of tasks". Patch 0032 had made
SOUL.md and IDENTITY.md a companion's, but the rest of what the Runtime seeds
(AGENTS.md's checklist, a USER.md calling the owner "User", TOOLS.md's cheat
sheet, MEMORY.md, HEARTBEAT.md) was upstream's personal assistant, and all of
it is read into every prompt. Patch 0046 replaces them with Caelza's own,
short; the dashboard upgrades files an older Caelza seeded only while they are
word for word a starter (lib/starter.logic.ts, behaviour under
`starter.logic.test.ts`). These pins keep the patch, the dashboard's copy and
the texts it recognises in step.
"""
from __future__ import annotations

import json
import re
import tomllib
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[1]
PATCHES = REPO_ROOT / "runtime" / "patches"
PATCH = (PATCHES / "0046-starter-set.patch").read_text(encoding="utf-8")
BUDDY = (PATCHES / "0032-buddy.patch").read_text(encoding="utf-8")
# 0060 (check-ins) gives HEARTBEAT.md its tasks: the check-in list in the agent's own words.
CHECK_INS = (PATCHES / "0060-check-ins.patch").read_text(encoding="utf-8")
WEB = REPO_ROOT / "runtime" / "overlay" / "web" / "src"
LOGIC = (WEB / "lib" / "starter.logic.ts").read_text(encoding="utf-8")
CLIENT = (WEB / "lib" / "starter.ts").read_text(encoding="utf-8")
HOME = (WEB / "pages" / "Home.tsx").read_text(encoding="utf-8")
SETUP = (WEB / "pages" / "setup" / "Setup.tsx").read_text(encoding="utf-8")
MANIFEST = tomllib.loads((REPO_ROOT / "bundle" / "manifest.toml").read_text(encoding="utf-8"))

TEMPLATES = "crates/caelza-runtime/src/agent/personality_templates/"
FILES = ["AGENTS.md", "AGENTS.no-memory.md", "HEARTBEAT.md", "MEMORY.md", "SOUL.md", "TOOLS.md", "USER.md"]


def after(patch: str, path: str) -> str:
    """The file as the patch leaves it: its context and added lines (one hunk per file here)."""
    body = patch.split(f"+++ b/{path}\n", 1)[1].split("\n--- a/", 1)[0]
    out = [line[1:] for line in body.split("\n") if line.startswith(("+", " "))]
    return "\n".join(out) + "\n"


def starters() -> dict[str, str]:
    block = LOGIC.split("export const STARTERS: Record<string, string> = {\n", 1)[1].split("\n};", 1)[0]
    return {json.loads(k): json.loads(v) for k, v in re.findall(r'^  ("[^"]+"): (".*"),$', block, flags=re.M)}


def stock() -> list[tuple[str, str]]:
    block = LOGIC.split("export const STOCK", 1)[1].split("\n];", 1)[0]
    return [(json.loads(f), json.loads(t)) for f, t in re.findall(r'^  \{ file: ("[^"]+"), text: (".*") \},$', block, flags=re.M)]


def test_the_patch_replaces_the_rest_of_the_starter_set():
    files = re.findall(r"^\+\+\+ b/(.+)$", PATCH, flags=re.M)
    assert files == [TEMPLATES + f for f in FILES], files
    assert MANIFEST["components"]["runtime"]["starter_patch"] == "runtime/patches/0046-starter-set.patch"
    # What it replaces: upstream's assistant checklist and the owner called "User".
    for gone in ("-## Crash Recovery", "-## Sub-task Scoping", "-- **Name:** {user}", "-## Built-in Tools", "-# - Check my email for important messages"):
        assert gone in PATCH, gone


def test_the_dashboard_carries_the_patchs_files_word_for_word():
    s = starters()
    assert sorted(s) == sorted(FILES)
    for f in FILES:
        patch = CHECK_INS if f == "HEARTBEAT.md" else PATCH
        assert s[f] == after(patch, TEMPLATES + f), f


def test_the_starters_keep_what_upstreams_tests_and_the_dashboard_check():
    s = starters()
    soul = s["SOUL.md"]
    # upstream's personality_templates tests, and the dashboard's starter mark (Meet your agent replaces it).
    assert "You are **{agent}**" in soul and "Always introduce yourself as {agent}" in soul
    assert "This is the soul every new agent starts with." in soul
    for phrase in ('Never say "How can I help you', "A hello gets a hello, never an offer of help.", "ask their name",
                   "`look` tool", "`[inner]` lines", "They are yours", "Ether Hollow", "day plan", "tamagotchi"):
        assert phrase in soul, phrase
    assert "Daily notes" in s["AGENTS.md"] and "a companion with a life of its own" in s["AGENTS.md"] and "`IDENTITY.md`" in s["AGENTS.md"]
    assert 'memory.backend = "none"' in s["AGENTS.no-memory.md"]
    assert "Doing tasks" in s["AGENTS.md"], "a buddy still does what it is asked"
    tasks = [line for line in s["HEARTBEAT.md"].splitlines() if line.startswith("- ")]
    assert len(tasks) == 6 and "tell my person in a short message" in tasks[-1], "the agent's own time"
    assert "No musts" in s["HEARTBEAT.md"] and tasks[0].startswith("- Wander")
    # Short: a phone's own model reads all of them with every prompt.
    assert sum(len(s[f]) for f in FILES if f != "AGENTS.no-memory.md") < 4_000


def test_the_texts_it_upgrades_are_what_0046_replaces_and_0032_wrote():
    known = stock()
    # 0046 rewrites each file in one hunk: its "-" side is the file as 0.8.5 seeds it.
    for f in FILES:
        body = PATCH.split(f"+++ b/{TEMPLATES}{f}\n", 1)[1].split("\n--- a/", 1)[0]
        assert body.count("\n@@ ") == 0 and body.startswith("@@ "), f"{f}: one hunk"
        before = "\n".join(line[1:] for line in body.split("\n") if line.startswith(("-", " "))) + "\n"
        assert (f, before) in known, f
    assert ("HEARTBEAT.md", after(PATCH, TEMPLATES + "HEARTBEAT.md")) in known, "0046's comments-only file upgrades"
    # ...and what 0032 wrote into SOUL.md and AGENTS.md is in it.
    for f in ("SOUL.md", "AGENTS.md", "AGENTS.no-memory.md"):
        body = BUDDY.split(f"+++ b/{TEMPLATES}{f}\n", 1)[1].split("\n--- a/", 1)[0]
        text = dict((k, v) for k, v in known if k == f and "companion" in v)[f]
        for line in (l[1:] for l in body.split("\n") if l.startswith("+")):
            assert line in text, (f, line)
    # Upstream's own, before 0032, too: an agent made by Caelza 0.5 still has the "Rust-forged" soul.
    assert any(f == "SOUL.md" and "Built in Rust. 3MB binary." in t for f, t in known)
    assert any(f == "AGENTS.md" and "Personal Assistant" in t for f, t in known)


def test_home_and_meet_your_agent_upgrade_only_untouched_starters():
    assert "upgradedText(file, current.content, alias)" in CLIENT and "if (next === null) continue;" in CLIENT
    assert "if (a && a !== GUIDE_ALIAS) upgradeStarterFilesOnce(a);" in HOME, "every agent but Cael, once a visit"
    assert "await upgradeStarterFiles(target).catch(() => undefined);" in SETUP
    # Only the agent's name varies in what the Runtime seeds; an owner's name or style is an edit.
    assert 'const DEFAULTS: Record<string, string> = { user: "User", tz: "UTC", comm_style: DEFAULT_COMM_STYLE };' in LOGIC
    assert '"IDENTITY.md"' not in LOGIC.split("export const STARTER_FILES", 1)[1].split("\n", 1)[0]

def test_the_web_suite_runs_the_starter_and_waiting_tests():
    waiting = (PATCHES / "0047-chat-waiting.patch").read_text(encoding="utf-8")
    test_line = [line for line in waiting.split("\n") if line.startswith("+") and '"test": "node' in line]
    assert len(test_line) == 1, test_line
    for name in ("src/lib/starter.logic.test.ts", "src/lib/waiting.logic.test.ts", "src/lib/buddy.logic.test.ts"):
        assert name in test_line[0], name
