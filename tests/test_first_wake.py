"""First wake: a new agent meets its owner (patch 0050).

The Runtime reads BOOTSTRAP.md into the prompt while the workspace has one;
0050 seeds Caelza's (overlay personality_templates/BOOTSTRAP.md) into a new
agent's workspace only, and it goes once the agent saves a first diary entry
(`memory_store`), fills in USER.md (the `identity` tool) or deletes it. The
behaviour is under `cargo test -p caelza-tools` and `-p caelza-runtime`; these
pins keep the note, the tool, the patch and the dashboard's USER.md in step.
"""
from __future__ import annotations

import re
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[1]
OVERLAY = REPO_ROOT / "runtime" / "overlay"
PATCHES = REPO_ROOT / "runtime" / "patches"
PATCH = (PATCHES / "0050-first-wake.patch").read_text(encoding="utf-8")
NOTE = (OVERLAY / "crates" / "caelza-runtime" / "src" / "agent" / "personality_templates" / "BOOTSTRAP.md").read_text(
    encoding="utf-8"
)
IDENTITY = (OVERLAY / "crates" / "caelza-tools" / "src" / "identity.rs").read_text(encoding="utf-8")
IDENTITY_LOGIC = (OVERLAY / "web" / "src" / "lib" / "identity.logic.ts").read_text(encoding="utf-8")
STARTER_PATCH = (PATCHES / "0046-starter-set.patch").read_text(encoding="utf-8")


def _added(path: str) -> str:
    m = re.search(rf"^\+\+\+ b/{re.escape(path)}\n(.*?)(?=^--- a/|\Z)", PATCH, flags=re.M | re.S)
    assert m, f"0050 does not touch {path}"
    return "\n".join(l[1:] for l in m.group(1).splitlines() if l.startswith("+"))


def _rust_str(name: str) -> str:
    m = re.search(rf'pub const {name}: &str = "((?:[^"\\]|\\.)*)";', IDENTITY)
    assert m, name
    return m.group(1).encode().decode("unicode_escape")


def test_the_patch_touches_only_what_it_claims_and_its_number_is_its_own():
    files = re.findall(r"^\+\+\+ b/(.+)$", PATCH, flags=re.M)
    assert files == [
        "crates/caelza-runtime/src/agent/personality_templates/mod.rs",
        "crates/caelza-runtime/src/agent/personality.rs",
        "crates/caelza-runtime/src/agent/system_prompt.rs",
        "crates/caelza-tools/src/memory_store.rs",
        "crates/caelza-gateway/src/api_personality.rs",
    ], files
    numbers = sorted(p.name[:4] for p in PATCHES.glob("*.patch"))
    assert numbers.count("0050") == 1
    assert "\r" not in PATCH and "\r" not in NOTE, "LF only"


def test_the_note_is_short_and_starts_with_the_meeting():
    assert NOTE.startswith("# BOOTSTRAP.md - First Wake-Up\n")
    assert NOTE.startswith(_rust_str("FIRST_WAKE_HEADING"))
    # A phone's small model (Qwen3 1.7B) reads it with every prompt of the first conversations.
    assert len(NOTE) < 2800, len(NOTE)
    assert "already picked your name, your look and your personality" in NOTE, "Set up did that part"
    assert '"What should I call you?" (You already have yours.)' in NOTE, "their name, not its own"
    assert "help with that first" in NOTE, "a real request comes first"
    for jargon in ("runtime", "Runtime"):
        assert jargon not in NOTE


def test_the_done_steps_use_tools_the_phone_agent_has():
    # The phone's own model keeps only these built-ins (RuntimeStore.LOCAL_TOOLS).
    store = (REPO_ROOT / "android" / "app" / "src" / "main" / "java" / "tech" / "enlightenedrepublic" / "caelza"
             / "runtime" / "RuntimeStore.kt").read_text(encoding="utf-8")
    assert 'val LOCAL_TOOLS = listOf("memory_recall", "memory_store", "memory_forget", "look", "identity")' in store
    done = NOTE.split("## Done", 1)[1]
    assert "`identity` tool" in done and "file `USER.md`" in done
    assert "`memory_store`" in done
    assert "goes away by itself" in done
    # And the identity tool writes USER.md without the Looks page's yes.
    assert 'pub const FILES: [&str; 3] = ["IDENTITY.md", "SOUL.md", "USER.md"];' in IDENTITY
    assert "if file != NOTES_FILE && !self.gate.is_free() {" in IDENTITY


def test_it_is_seeded_for_new_agents_only_and_retired_when_met():
    templates = _added("crates/caelza-runtime/src/agent/personality_templates/mod.rs")
    assert 'const FIRST_WAKE: &str = include_str!("BOOTSTRAP.md");' in templates
    assert '&& written.contains(&"AGENTS.md")' in templates
    assert "&& !caelza_tools::identity::user_file_filled(workspace_dir)" in templates
    personality = _added("crates/caelza-runtime/src/agent/personality.rs")
    assert 'pub const FIRST_WAKE_SKIP: &str = "cael";' in personality
    assert "first_wake: alias != FIRST_WAKE_SKIP," in personality
    assert "caelza_tools::identity::retire_first_wake_if_met(workspace_dir);" in personality
    assert "caelza_tools::identity::retire_first_wake_if_met(workspace_dir);" in _added(
        "crates/caelza-runtime/src/agent/system_prompt.rs"
    )
    assert "crate::identity::retire_first_wake(&self.security.workspace_dir);" in _added(
        "crates/caelza-tools/src/memory_store.rs"
    )
    # Only Caelza's own note is ever removed.
    assert "has_first_wake(workspace) && std::fs::remove_file" in IDENTITY


def test_the_starter_user_md_is_the_same_in_the_tool_the_runtime_and_the_dashboard():
    starter = _rust_str("STARTER_USER")
    # The dashboard's userTemplate(), line by line.
    body = re.search(r"export function userTemplate\(\): string \{\n  return \[\n(.*?)\n  \]", IDENTITY_LOGIC, re.S)
    assert body, "userTemplate"
    lines = [eval(l.strip().rstrip(",")) for l in body.group(1).splitlines() if l.strip()]  # noqa: S307 - our own TS string literals
    ts = "\n".join(lines)
    norm = lambda s: " ".join(s.replace("—", "-").split())  # noqa: E731
    assert norm(ts) == norm(starter)
    # The Runtime's template (0046) as the patch leaves it.
    m = re.search(r"^\+\+\+ b/crates/caelza-runtime/src/agent/personality_templates/USER\.md\n(.*?)(?=^--- a/|\Z)",
                  STARTER_PATCH, re.M | re.S)
    assert m
    runtime = "\n".join(l[1:] for l in m.group(1).splitlines() if l[:1] in "+ " and not l.startswith("@@"))
    assert norm(runtime) == norm(starter)
