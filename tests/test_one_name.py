"""One name everywhere, and only lived memories in the counts.

The help pages Cael reads are loaded into his memory at first run
(scripts/cael_corpus.py: category `core`, keys `docs/<page>#<n>`). They are his
book, not something that happened, so the dashboard's getMemory drops them as it
reads (overlay lib/guideDocs.logic.ts, wired by patch 0048): the Dashboard's
MEMORIES count, its Memories list and the Delete buttons only see lived rows,
and installs seeded before this are fixed without a migration.

The owner's agent shows the name it was given (lib/agentName.tsx) on the agent
rows, the drawer, the Dashboard's rows, Home's recent chats and the Skills
picker, and Skills opens on the owner's agent rather than on Cael. The logic is
under the web suite (guideDocs.logic.test.ts, home.logic.test.ts); these pins
keep the pieces saying the same thing.
"""
from __future__ import annotations

import re
import shutil
import subprocess
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parents[1]
WEB = REPO_ROOT / "runtime" / "overlay" / "web" / "src"
PATCHES = REPO_ROOT / "runtime" / "patches"
PATCH = (PATCHES / "0048-one-name-lived-memories.patch").read_text(encoding="utf-8")
LOGIC = (WEB / "lib" / "guideDocs.logic.ts").read_text(encoding="utf-8")
CORPUS = (REPO_ROOT / "scripts" / "cael_corpus.py").read_text(encoding="utf-8")


def _added(path: str) -> str:
    """The lines patch 0048 adds to one file."""
    m = re.search(rf"^\+\+\+ b/{re.escape(path)}\n(.*?)(?=^--- a/|\Z)", PATCH, flags=re.M | re.S)
    assert m, f"0048 does not touch {path}"
    return "\n".join(l[1:] for l in m.group(1).splitlines() if l.startswith("+"))


def test_the_patch_touches_only_what_it_claims_and_its_number_is_its_own():
    files = re.findall(r"^\+\+\+ b/(.+)$", PATCH, flags=re.M)
    assert files == [
        "web/src/lib/api.ts",
        "web/src/pages/Skills.tsx",
        "web/src/components/AgentCard.tsx",
        "web/src/components/AgentDrawer.tsx",
        "web/src/pages/Dashboard.tsx",
        "web/package.json",
    ], files
    numbers = sorted(p.name[:4] for p in PATCHES.glob("*.patch"))
    assert numbers.count("0048") == 1
    assert "\r" not in PATCH, "patches are LF only"


def test_the_filter_matches_what_the_corpus_writes():
    prefix = re.search(r'^KEY_PREFIX = "([^"]+)"', CORPUS, flags=re.M).group(1)
    category = re.search(r'^CATEGORY = "([^"]+)"', CORPUS, flags=re.M).group(1)
    assert f'GUIDE_DOC_PREFIX = "{prefix}"' in LOGIC
    assert f'GUIDE_DOC_CATEGORY = "{category}"' in LOGIC


def test_get_memory_reads_only_lived_rows():
    api = _added("web/src/lib/api.ts")
    assert 'import { livedMemories } from "./guideDocs.logic";' in api
    assert "livedMemories(result)" in api
    # The guide's corpus loader talks to the HTTP API itself and still sees its rows to prune.
    assert "getMemory" not in CORPUS


def test_the_agent_is_called_by_its_name():
    assert "useAgentName(agent.alias)" in _added("web/src/components/AgentCard.tsx")
    assert "<AgentNameText alias={agent.alias} />" in _added("web/src/components/AgentDrawer.tsx")
    dash = _added("web/src/pages/Dashboard.tsx")
    for alias in ("session.agent_alias", "inspect.session.agent_alias", "entry.agent_alias"):
        assert f"<AgentNameText alias={{{alias}}} />" in dash, alias
    home = (WEB / "pages" / "Home.tsx").read_text(encoding="utf-8")
    assert "<SessionLabel session={s} />" in home and "sessionLabel(session, name)" in home
    assert "export function useAgentNames(" in (WEB / "lib" / "agentName.tsx").read_text(encoding="utf-8")


def test_skills_open_on_the_owners_agent_with_its_name():
    skills = _added("web/src/pages/Skills.tsx")
    assert "existingAgent(as) || as[0]" in skills
    assert "useAgentNames(agents)" in skills and "{agentNames[a] ?? a}" in skills


def test_the_web_suite_runs_the_logic_test():
    assert "src/lib/guideDocs.logic.test.ts" in _added("web/package.json")
    assert "from \"./guideDocs.logic.ts\"" in (WEB / "lib" / "guideDocs.logic.test.ts").read_text(encoding="utf-8")


@pytest.mark.skipif(shutil.which("node") is None, reason="node not installed")
def test_the_logic_suite_passes():
    out = subprocess.run(
        ["node", "--experimental-strip-types", "--test", str(WEB / "lib" / "guideDocs.logic.test.ts")],
        capture_output=True, text=True, timeout=120,
    )
    assert out.returncode == 0, out.stdout + out.stderr
