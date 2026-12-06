"""The tool guide: TOOLS.md opens with a short map of the tools the agent really has.

Hailey, 2026-12-05: a new agent's TOOLS.md should say, in plain words, which of
Caelza's tools are for what (the phone, memory and diary, Ether Hollow and RC,
the web, files and shell, asking) and when to reach for each, built from the
agent's own tools so a phone, a PC and an agent without memory each get theirs.
The overlay's agent/tools_guide.rs renders it and keeps it current; patch 0056
calls it where the owner's own session assembles its tools. Its behaviour is
under the module's Rust tests; these pins keep the starter texts it recognises
in step with patch 0046 and the dashboard's (lib/starter.logic.ts), and the
hooks where they are.
"""
from __future__ import annotations

import json
import re
import tomllib
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[1]
PATCHES = REPO_ROOT / "runtime" / "patches"
PATCH = (PATCHES / "0056-tools-guide.patch").read_text(encoding="utf-8")
GUIDE = (REPO_ROOT / "runtime" / "overlay" / "crates" / "caelza-runtime" / "src" / "agent" / "tools_guide.rs").read_text(encoding="utf-8")
LOGIC = (REPO_ROOT / "runtime" / "overlay" / "web" / "src" / "lib" / "starter.logic.ts").read_text(encoding="utf-8")
MANIFEST = tomllib.loads((REPO_ROOT / "bundle" / "manifest.toml").read_text(encoding="utf-8"))


def rust_str(name: str) -> str:
    """A `const NAME: &str = "...";` from tools_guide.rs, unescaped."""
    m = re.search(rf'const {name}: &str =\s*"((?:[^"\\]|\\.)*)";', GUIDE)
    assert m, name
    raw = m.group(1)
    raw = re.sub(r"\\u\{([0-9a-fA-F]+)\}", lambda u: chr(int(u.group(1), 16)), raw)
    return raw.replace("\\n", "\n").replace('\\"', '"').replace("\\\\", "\\")


def web_starter_tools() -> str:
    block = LOGIC.split("export const STARTERS: Record<string, string> = {\n", 1)[1].split("\n};", 1)[0]
    return json.loads(re.search(r'^  "TOOLS\.md": (".*"),$', block, flags=re.M).group(1))


def web_stock_tools() -> list[str]:
    block = LOGIC.split("export const STOCK", 1)[1].split("\n];", 1)[0]
    return [json.loads(t) for t in re.findall(r'^  \{ file: "TOOLS\.md", text: (".*") \},$', block, flags=re.M)]


def test_the_guide_knows_the_starter_tools_md_word_for_word():
    # 0046's TOOLS.md (what the Runtime seeds, the dashboard's STARTERS) is title + notes.
    assert f"{rust_str('STARTER_TITLE')}\n\n{rust_str('STARTER_NOTES')}\n" == web_starter_tools()
    # Upstream's cheat sheet, which agents from 0.8.5 and older still have, is a starter too.
    assert rust_str("UPSTREAM_STARTER") + "\n" in web_stock_tools()


def test_the_guide_keeps_the_one_promise_and_says_when_not_how():
    assert "I ask before buying, sending, posting or deleting anything." in rust_str("PROMISE")
    for group in ("My phone (my Body)", "Memory and diary", "Ether Hollow and RC", "The web", "Files and shell", "Asking, sending, reminders"):
        assert f'"{group}"' in GUIDE, group
    # RC is money: the town line says so and asks first.
    assert "100 RC = $1): ask before buying or renting" in GUIDE
    # A phone's small model reads it with every prompt: the Rust test measures it.
    assert "assert!(n < 2_500" in GUIDE


def test_nothing_anyone_wrote_is_rewritten():
    # A guide is Caelza's only while its fingerprint matches; an edited TOOLS.md gets it once.
    assert "fn block_is_ours(" in GUIDE and "return None; // the owner or the agent wrote in it: theirs now" in GUIDE
    assert 'pub const GUIDE_ADDED_FILE: &str = ".caelza-tools-guide";' in GUIDE
    assert "return None; // it was there and someone took it out" in GUIDE


def test_the_patch_hooks_the_owners_sessions_only():
    files = re.findall(r"^\+\+\+ b/(.+)$", PATCH, flags=re.M)
    assert files == [
        "crates/caelza-channels/src/orchestrator/mod.rs",
        "crates/caelza-runtime/src/agent/agent.rs",
        "crates/caelza-runtime/src/agent/mod.rs",
    ], files
    assert "+pub mod tools_guide;" in PATCH
    # The dashboard chat's Agent: only the owner's full session writes it.
    assert "+        if principal_allowed_tools.is_none() && !exclude_memory && session_cwd.is_none() && initialize_mcp {" in PATCH
    assert "+            crate::agent::tools_guide::refresh_for_agent(&agent_workspace, agent_alias, &names);" in PATCH
    # Telegram and the other channels.
    assert "+    caelza_runtime::agent::tools_guide::refresh_for_agent(" in PATCH
    assert PATCH.count("+        mcp_tool_names,") + PATCH.count("+            mcp_tool_names,") == 2
    assert "\r" not in PATCH, "patches are LF only"
    numbers = sorted(p.name[:4] for p in PATCHES.glob("*.patch"))
    assert numbers.count("0056") == 1
    assert MANIFEST["components"]["runtime"]["tools_guide_patch"] == "runtime/patches/0056-tools-guide.patch"


def test_the_dashboard_upgrade_leaves_a_guided_tools_md_alone():
    # starter.logic.ts upgrades only word-for-word starters; its test pins a guided TOOLS.md.
    test = (REPO_ROOT / "runtime" / "overlay" / "web" / "src" / "lib" / "starter.logic.test.ts").read_text(encoding="utf-8")
    assert "a TOOLS.md with the tool guide is not a starter" in test
