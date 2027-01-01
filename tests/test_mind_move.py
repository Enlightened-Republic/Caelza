"""The memory mover: what an agent already remembers comes along when the Mind is turned on.

Turning the Mind on switches the Runtime's memory to it, and what the agent
kept in the Runtime's own store would be left behind. The gateway copies it
(`runtime/overlay/crates/caelza-gateway/src/api_mind_move.rs`,
`GET|POST /api/mind/move`): read the way `/api/memory` reads, written through
`XanimaMemory::import_entry` with the calls the backend makes for a live
turn, recorded per agent in a ledger so a second run sends nothing and a
failed one resumes. The source store is never changed.

The behaviour is tested in Rust against a canned Mind (ci.yml runs
`api_mind_move::`) and in the page's logic suite. These tests pin the wiring
between the pieces.
"""
from __future__ import annotations

import re
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[1]
OVERLAY = REPO_ROOT / "runtime" / "overlay"
MOVE = (OVERLAY / "crates" / "caelza-gateway" / "src" / "api_mind_move.rs").read_text(encoding="utf-8")
XANIMA = (OVERLAY / "crates" / "caelza-memory" / "src" / "xanima.rs").read_text(encoding="utf-8")
PATCH = (REPO_ROOT / "runtime" / "patches" / "0065-mind-move.patch").read_text(encoding="utf-8")
PAGE = (OVERLAY / "web" / "src" / "pages" / "Memory.tsx").read_text(encoding="utf-8")
LIB = (OVERLAY / "web" / "src" / "lib" / "mind.ts").read_text(encoding="utf-8")
LOGIC = (OVERLAY / "web" / "src" / "pages" / "mind.install.logic.ts").read_text(encoding="utf-8")
LOGIC_TEST = (OVERLAY / "web" / "src" / "pages" / "mind.install.logic.test.ts").read_text(encoding="utf-8")
CI = (REPO_ROOT / ".github" / "workflows" / "ci.yml").read_text(encoding="utf-8")


def test_the_patch_registers_the_module_and_the_route_and_ci_runs_the_tests():
    assert "+pub mod api_mind_move;" in PATCH
    assert '+            "/api/mind/move",' in PATCH
    assert "+            get(api_mind_move::handle_move_get).post(api_mind_move::handle_move_post)," in PATCH
    for handler in ("pub async fn handle_move_get(", "pub async fn handle_move_post("):
        assert handler in MOVE
        body = MOVE[MOVE.index(handler):]
        assert "require_auth(&state, &headers)" in body[:400], "behind the dashboard's pairing like the other Mind routes"
    assert 'cargo test --locked -p caelza-gateway --lib api_mind_move::' in CI
    # Every hunk's counts add up (patch(1) refuses a hunk whose header lies).
    for header, old, new, body in re.findall(r"^(@@ -\d+,(\d+) \+\d+,(\d+) @@.*)\n((?:[ +-].*\n)+)", PATCH, flags=re.M):
        lines = body.splitlines()
        assert sum(1 for l in lines if l[:1] in (" ", "-")) == int(old), header
        assert sum(1 for l in lines if l[:1] in (" ", "+")) == int(new), header


def test_it_reads_the_agents_own_store_and_never_writes_to_it():
    source = MOVE[MOVE.index("async fn source_entries("):MOVE.index("fn mind_settings(")]
    assert "caelza_memory::create_memory_for_agent(&cfg, alias, None)" in source, "opened the way /api/memory opens it"
    assert ".list(None, None)" in source, "listed in full: /api/memory itself cuts long content"
    assert "cfg.memory.backend = backend.to_string();" in source, "the store the agent was on, whatever the config says now"
    assert 'e.agent_alias.as_deref().map_or(true, |a| a == alias)' in source, "only the agent's own rows"
    # The only calls on the source handle are reads; the only files written are the ledgers.
    for write in (".store(", ".store_with", ".forget(", ".purge", ".supersede(", "remove_file", "remove_dir"):
        assert write not in MOVE, write
    assert MOVE.count("write_json(path, &value, false)") == 1 and "fn save_ledger(" in MOVE, "one writer, and it writes the ledger"
    assert 'data_dir.join("mind-move").join(format!("{safe}.json"))' in MOVE
    # Which store: the ledger's record, else the backend in use, else the Runtime's default.
    assert 'pub const DEFAULT_SOURCE: &str = "sqlite";' in MOVE
    assert 'backend_kind_from_dotted(current) == "xanima"' in MOVE


def test_it_writes_with_the_backends_own_calls_and_keeps_the_time_and_the_source():
    fn = XANIMA[XANIMA.index("pub async fn import_entry("):XANIMA.index("    /// One MCP `tools/call` round trip as `agent`.")]
    assert 'self.call_tool(agent, "brain_episode_append", args)' in fn and 'self.call_tool(agent, "brain_write", args)' in fn
    assert "node_type_for(&entry.category, entry.kind.as_ref())" in fn, "the category and the kind decide the node type as they do live"
    assert '"original_timestamp": entry.timestamp' in fn and '"source": marker' in fn
    assert 'brain_tag("at:", &truncate(entry.timestamp.trim(), 19))' in fn and 'brain_tag("category:", &entry.category.to_string())' in fn
    assert "entry.pinned.then_some(1.0)" in fn, "a pinned entry keeps its weight"
    assert 'pub const MARKER: &str = "moved:device-memory";' in MOVE
    assert "mind.import_entry(alias, entry, MARKER)" in MOVE
    # The service's tag rule, which brain_tag keeps to (parseScopeTags in xanima-server 0.8.0).
    assert ".take(48)" in XANIMA and "matches!(c, ' ' | '_' | '.' | ':' | '/' | '-')" in XANIMA


def test_it_is_idempotent_resumable_and_says_a_read_only_brain():
    run = MOVE[MOVE.index("pub async fn move_entries("):MOVE.index("pub fn source_backend(")]
    assert "if settled(&ledger, &key, &sha) {\n            continue;" in run, "what the ledger has is not sent again"
    assert run.count("save_ledger(path, &ledger)?;") == 2, "after every entry, and when the move is finished"
    assert "pub const STOP_AFTER: usize = 3;" in MOVE and "if streak >= STOP_AFTER {" in run
    assert "ledger.read_only = true;" in run and "if ledger.read_only || tried >= limit {" in run
    for name in (
        "each_entry_moves_once_with_its_time_and_source_and_a_second_run_sends_nothing",
        "a_failure_part_way_keeps_what_was_moved_and_the_next_run_carries_on",
        "an_entry_the_mind_refuses_is_counted_and_the_rest_still_move_within_the_limit",
        "a_read_only_brain_is_said_once_and_left_alone",
        "the_source_is_the_store_the_agent_was_on_before_the_mind",
    ):
        assert f"fn {name}()" in MOVE, name
    for field in ("found", "moved", "skipped", "failed", "remaining", "done", "read_only", "stopped"):
        assert f"pub {field}:" in MOVE and f"  {field}:" in LOGIC, field


def test_the_card_answers_every_tap_and_speaks_of_each_agent_by_name():
    card = PAGE[PAGE.index("function MoveCard("):PAGE.index("function InnerCard(")]
    assert "setOutcome((prev) => ({ ...moveOutcome(done), n: (prev?.n ?? 0) + 1 }));" in card, "a result every time"
    assert "setError(errorText(reason));" in card and '{!busy && error && <Notice tone="error">{error}</Notice>}' in card, "or an error"
    assert 'data-mind-move="progress"' in card and "{busy ? 'Moving\u2026' : outcome || error ? 'Try again' : 'Move them'}" in card
    assert "const rows = moveRows(report, names);" in card and "useAgentNames(report ? report.agents.map((a) => a.agent) : [])" in card
    assert "import { errorText } from '@/lib/gatewayError';" in PAGE, "the gateway's plain words, not the JSON around them"
    # The owner's names in the picker, the pill and the errors; the service's own words go to the console.
    assert "label: agentLabel(names[a], a)" in PAGE and "serviceLine(status, currentLabel)" in PAGE
    assert "plainMindErrors(status.errors, currentLabel)" in PAGE and "console.warn('the Mind:', status.errors)" in PAGE
    assert "{status.errors.map(" not in PAGE
    for name in (
        "the move card says each agent on its own line, with its count and its reason",
        "every tap on Move them answers: what moved, or why nothing did",
        "an agent is called by its name, never by a bare alias",
    ):
        assert name in LOGIC_TEST, name
    # A brain that was read-only is asked again: on the next run, and before the page offers the move.
    assert "ledger.read_only = false;" in MOVE and "can_write(mind, &alias).await == Some(true)" in MOVE


def test_the_page_moves_after_the_mind_answers_and_before_the_backend_is_switched():
    use_it = PAGE[PAGE.index("const useIt = useCallback("):PAGE.index("// The job this page started finished well")]
    assert use_it.index("await moveMemories(setMoving)") < use_it.index("await patchConfig(installBackendOps())"), \
        "a Mind that does not answer throws before the backend is touched"
    assert "moveNote(moved, named)" in use_it
    assert "apiFetch<MindMove>('/api/mind/move', { method: 'POST'" in LIB and "apiFetch<MindMove>('/api/mind/move')" in LIB
    assert "for (let rounds = 1; moveGoesOn(report, rounds); rounds++)" in LIB
    assert "return !report.done && report.moved_now > 0 && rounds < MOVE_ROUNDS_MAX;" in LOGIC
    # A move left part-way is offered again once the Mind is on.
    assert "{status.healthy && <MoveCard onChanged={refresh} />}" in PAGE and 'data-mind-move="start"' in PAGE
    assert "if (left === 0 && !outcome && !error && !busy) return null;" in PAGE, "nothing to move, nothing shown"
    for name in ("the mover is called until it is done or a call moves nothing", "the page says what came along, what did not, and whose brain takes none"):
        assert name in LOGIC_TEST
