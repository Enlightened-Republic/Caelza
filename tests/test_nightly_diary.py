"""The nightly diary: every agent writes a first-person entry each night.

The Rust behaviour (the prompt, the reply parser, the day's notes) is tested
in diary.rs's own unit tests (CI's "The nightly diary's tests" step) and the
page's logic under the web suite (`diary.logic.test.ts`); this file checks the
wiring that ties them together.
"""
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
RUNTIME = ROOT / "runtime"
DIARY_RS = (RUNTIME / "overlay" / "crates" / "caelza-runtime" / "src" / "diary.rs").read_text(encoding="utf-8")
PATCH = (RUNTIME / "patches" / "0050-nightly-diary.patch").read_text(encoding="utf-8")
WEB = RUNTIME / "overlay" / "web" / "src"
PAGE = (WEB / "pages" / "Diary.tsx").read_text(encoding="utf-8")


def added(path: str) -> str:
    out, on = [], False
    for line in PATCH.splitlines():
        if line.startswith("+++ "):
            on = line == f"+++ b/{path}"
        elif on and line.startswith("+") and not line.startswith("+++"):
            out.append(line[1:])
    return "\n".join(out)


def test_every_agent_gets_the_job_by_default_and_once():
    assert 'DIARY_DEFAULT_CRON: &str = "0 22 * * *"' in DIARY_RS
    assert 'NO_DIARY_AGENTS: &[&str] = &["cael"]' in DIARY_RS
    assert "marker.exists()" in DIARY_RS, "a job the owner deleted stays deleted"
    sched = added("crates/caelza-runtime/src/cron/scheduler.rs")
    assert sched.count("crate::diary::ensure_nightly_jobs(") == 2, "at start and on every tick"
    assert "JobType::Agent if crate::diary::is_diary_job(job)" in sched
    assert "pub mod diary;" in added("crates/caelza-runtime/src/lib.rs")


def test_the_entry_is_the_agents_own_voice_and_small():
    assert "Never write \\\"the assistant\\\" or \\\"the user\\\"" in DIARY_RS
    assert "MAX_MATERIAL_CHARS: usize = 2400" in DIARY_RS
    assert "/no_think" in DIARY_RS
    cons = added("crates/caelza-memory/src/consolidation.rs")
    assert cons.count("in the first person") == 2
    assert cons.count('Never write "the assistant" or "the user"') == 2


def test_the_page_shows_entries_and_what_was_kept():
    assert "getDiary(me)" in PAGE
    # Listed by category; the Mind lists nothing, so its pages are recalled and known by their key.
    source = (WEB / "lib" / "diary.ts").read_text(encoding="utf-8")
    assert "getMemory(undefined, DIARY_CATEGORY, agent)" in source and "recalledPages(await getMemory(DIARY_CATEGORY, undefined, agent))" in source
    assert "What I kept" in PAGE and "data-diary-kept" in PAGE
    assert 'KEPT_HEADING: &str = "What I kept:"' in DIARY_RS
    assert 'KEPT_HEADING = "What I kept:"' in (WEB / "lib" / "diary.logic.ts").read_text(encoding="utf-8")
    assert 'import "./diary.logic.test.ts";' in (WEB / "lib" / "simple.logic.test.ts").read_text(encoding="utf-8")
