"""Reading runs without asking; the approval box says what the agent wants in words.

On the phone every tool call asked the owner for a tap, also reading the agent's
own memory, the town's news or the battery, and with nobody at the phone the two
minute timeout refused them all. A risk profile's own `auto_approve` list replaces
the Runtime's built-in read-only list, and the phone's profile named only the
Body's reads. Three parts fix it:

- the app writes an explicit list of the Runtime's read-only tools into the phone's
  profile, and brings an existing install up to date once (RuntimeStore.kt, with
  JVM tests in BodyWiringTest.kt);
- the Runtime lets a profile allow only the read-only calls of a tool that also
  changes things (`ether_hollow:read` and three more; approval/caelza_read_only.rs
  and ether_hollow.rs, with Rust tests);
- the approval box says what the agent wants in a sentence (lib/approval.logic.ts,
  with its web test).

This file pins the lists, so a new entry is a decision someone made, and checks
that the three places agree and that nothing that changes things is let through.
"""
import re
import shutil
import subprocess
import tomllib
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
RUNTIME = ROOT / "runtime"
PATCH = (RUNTIME / "patches" / "0066-read-only-runs.patch").read_text(encoding="utf-8")
DIFF = PATCH[PATCH.index("diff --git "):]
ADDED = "\n".join(line[1:] for line in DIFF.splitlines() if line.startswith("+") and not line.startswith("+++"))
REMOVED = "\n".join(line[1:] for line in DIFF.splitlines() if line.startswith("-") and not line.startswith("---"))
CRATES = RUNTIME / "overlay" / "crates"
TOWN = (CRATES / "caelza-tools" / "src" / "ether_hollow.rs").read_text(encoding="utf-8")
RULE = (CRATES / "caelza-runtime" / "src" / "approval" / "caelza_read_only.rs").read_text(encoding="utf-8")
WEB = RUNTIME / "overlay" / "web" / "src"
WORDS = (WEB / "lib" / "approval.logic.ts").read_text(encoding="utf-8")
KT = ROOT / "android" / "app" / "src" / "main" / "java" / "tech" / "enlightenedrepublic" / "caelza"
STORE = (KT / "runtime" / "RuntimeStore.kt").read_text(encoding="utf-8")
STORE_TEST = (ROOT / "android" / "app" / "src" / "test" / "java" / "tech" / "enlightenedrepublic" / "caelza"
              / "runtime" / "BodyWiringTest.kt").read_text(encoding="utf-8")
CI = (ROOT / ".github" / "workflows" / "ci.yml").read_text(encoding="utf-8")

# The explicit list. Changing it here, in RuntimeStore.kt and in the phone example is one decision.
READ_ONLY_BUILTINS = [
    "memory_recall", "file_read", "glob_search", "content_search", "image_info", "calculator", "weather",
    "tool_search", "skills_list", "skill_view", "read_skill", "cron_list", "cron_runs",
    "sessions_current", "sessions_list", "sessions_history",
    "ether_hollow:read", "identity:read", "mcp_resources:list", "mcp_prompts:list",
]
# The town's reads: they change nothing, spend nothing, post nothing, send nothing.
TOWN_READS = ["me", "town", "look", "read", "item", "events", "listings", "orders", "agreement", "lease",
              "builds", "news", "jobs", "spots"]
# What must keep asking, whatever else changes.
MUST_ASK = ["shell", "file_write", "file_edit", "memory_store", "memory_forget", "memory_purge", "http_request",
            "web_fetch", "web_search_tool", "browser", "browser_open", "ether_hollow", "identity", "look", "voice",
            "skill_manage", "cron_add", "cron_remove", "cron_update", "cron_run", "sessions_send", "sessions_delete",
            "sessions_reset", "mcp_resources", "mcp_prompts", "shape_agent", "*"]


def _kotlin_list(name: str) -> list[str]:
    body = STORE.split(f"val {name} = listOf(")[1].split(")")[0]
    return re.findall(r'"([^"]+)"', body)


def _rust_list(source: str, name: str) -> list[str]:
    body = source.split(f"pub const {name}: &[&str] = &[")[1].split("];")[0]
    return re.findall(r'"([^"]+)"', body)


def test_the_phones_read_only_list_is_explicit_and_pinned():
    assert _kotlin_list("READ_ONLY_BUILTINS") == READ_ONLY_BUILTINS
    # The phone's profile is the Body's reads, then that list; nothing is matched by pattern.
    assert 'BodyTools.names(BodyTools.Safety.READ_ONLY).map { "body__$it" } + READ_ONLY_BUILTINS' in STORE
    assert '"auto_approve = [\\n" + list(phoneAutoApprove()) + "\\n]\\n"' in STORE
    # The destructive Body tools still always ask.
    assert 'list(BodyTools.names(BodyTools.Safety.DESTRUCTIVE).map { "body__$it" })' in STORE
    for name in MUST_ASK:
        assert name not in READ_ONLY_BUILTINS, name


def test_a_mutating_tool_is_never_on_the_list():
    # Tools that write, spend, post, send, delete or install are let through by no entry.
    for name in READ_ONLY_BUILTINS:
        tool = name.split(":")[0]
        assert not re.search(r"(write|edit|store|forget|purge|send|delete|reset|remove|add|update|manage|shell|install)", tool), name
    # The four `tool:what` entries name a read of a tool that is itself not on the list.
    scoped = [n for n in READ_ONLY_BUILTINS if ":" in n]
    assert scoped == ["ether_hollow:read", "identity:read", "mcp_resources:list", "mcp_prompts:list"]
    for entry in scoped:
        assert entry.split(":")[0] not in READ_ONLY_BUILTINS
    # The JVM tests check the same against the Body's own safety classes, and that a mutating tool asks.
    assert "fun the_runtimes_own_reads_are_a_pinned_list_and_nothing_that_changes_things_is_on_it()" in STORE_TEST
    assert "for (safety in listOf(BodyTools.Safety.DESTRUCTIVE, BodyTools.Safety.NEUTRAL))" in STORE_TEST


def test_the_runtime_knows_the_same_four_scoped_reads():
    assert "pub const READ_ONLY_CALL_KEYS: &[&str] = &[TOWN_READ, IDENTITY_READ, MCP_RESOURCES_LIST, MCP_PROMPTS_LIST];" in RULE
    for key in ("ether_hollow:read", "identity:read", "mcp_resources:list", "mcp_prompts:list"):
        assert f'"{key}"' in RULE or f'"{key}"' in TOWN, key
        # ... and the built-in default list carries it, so a PC's `default` profile has it too.
        assert f'"{key}".into(),' in ADDED, key
    assert 'pub const READ_APPROVAL_KEY: &str = "ether_hollow:read";' in TOWN
    assert "pub const TOWN_READ: &str = caelza_tools::ether_hollow::READ_APPROVAL_KEY;" in RULE
    # Only these calls get a key; everything else falls through to the tool's own name.
    assert '"ether_hollow" if caelza_tools::ether_hollow::is_read_only_call(args) => Some(TOWN_READ),' in RULE
    assert '"identity" if action_is(args, "read") => Some(IDENTITY_READ),' in RULE
    assert '"mcp_resources" if action_is(args, "list") => Some(MCP_RESOURCES_LIST),' in RULE
    assert '"mcp_prompts" if action_is(args, "list") => Some(MCP_PROMPTS_LIST),' in RULE
    assert "_ => None," in RULE


def test_the_towns_reads_are_pinned_and_nothing_that_spends_or_posts_is_one():
    assert _rust_list(TOWN, "READ_ACTIONS") == TOWN_READS
    assert _rust_list(TOWN, "ARCADE_READ_OPS") == ["list", "rules", "look"]
    spenders = _rust_list(TOWN, "SPEND_ACTIONS")
    assert spenders == ["buy", "buy_rc", "rent", "rent_pay"]
    for action in spenders + ["post", "reply", "react", "letter", "note", "list", "unlist", "build", "unbuild",
                              "move", "here", "leave", "use", "rsvp", "attend", "job_claim", "job_submit",
                              "job_drop", "job_report", "order_done", "unrent", "register"]:
        assert action not in TOWN_READS, action
    # Every read is an action the town has.
    actions = _rust_list(TOWN, "ACTIONS")
    for action in TOWN_READS:
        assert action in actions, action
    # The tool's own tests pin the list and check the other actions still ask.
    assert "fn the_reads_are_an_explicit_list_and_nothing_that_changes_the_town_is_on_it()" in TOWN
    assert "fn the_arcade_and_the_day_plan_read_only_when_they_only_look()" in TOWN


def test_the_gate_looks_at_the_call_and_always_ask_still_wins():
    # The three places that ask "does this call need approval" pass the arguments.
    assert ".map(|mgr| mgr.approval_requirement_for_call(tool_name, tool_args))" in ADDED
    assert ".map(|mgr| mgr.needs_approval_for_call(&tool_name, &tool_args))" in ADDED
    assert ".any(|call| mgr.needs_approval_for_call(&call.name, &call.arguments))" in ADDED
    assert ".map(|mgr| mgr.approval_requirement(tool_name))" in REMOVED
    assert ".map(|mgr| mgr.needs_approval(&tool_name))" in REMOVED
    # The tool's name decides first; only a Prompt can become Approved, and never past always_ask.
    rule = ADDED.split("pub fn approval_requirement_for_call(")[1].split("pub fn needs_approval_for_call(")[0]
    assert "let requirement = self.approval_requirement(tool_name);" in rule
    assert rule.index("if requirement != ApprovalRequirement::Prompt {") < rule.index("read_only_call_key")
    assert 'if self.always_ask.contains("*") || self.always_ask.contains(tool_name) {' in rule
    assert rule.index("self.always_ask.contains(tool_name)") < rule.index("read_only_call_key")
    assert "Some(key) if self.auto_approve.contains(key) => ApprovalRequirement::Approved," in rule
    # The Rust tests: a listed read runs, the same tool's other calls ask, a mutating tool asks.
    for name in ("fn a_listed_read_runs_without_asking_and_the_tools_other_calls_still_ask()",
                 "fn a_profile_that_does_not_list_the_read_still_asks()",
                 "fn always_ask_wins_over_a_listed_read()",
                 "fn only_the_named_reads_have_a_key()"):
        assert name in RULE, name
    # They run on every pull request.
    assert 'cargo test --locked -p caelza-runtime --lib approval::caelza_read_only::' in CI


def test_an_existing_install_is_brought_up_to_date_once_and_the_owners_list_is_hers():
    # Once: a marker under the runtime's root; after it the list is never rewritten.
    assert 'const val READS_MARK = "phone-reads"' in STORE
    wiring = STORE.split("fun ensureBodyWiring(")[1].split("\n    }\n")[0]
    assert "val readsDone = readsMark.isFile" in wiring
    assert wiring.index("if (!readsDone) {") < wiring.index("val reads = repairPhoneReads(text)")
    assert 'readsMark.writeText("$READS_VERSION\\n")' in wiring
    # A list with anything the app never writes, an empty list, or one it cannot read is left alone.
    repair = STORE.split("fun repairPhoneReads(text: String): String {")[1].split("\n        }\n")[0]
    assert "if (current.isEmpty() || current.any { it !in known }) return text" in repair
    assert 'if (LIST_NOISE.replace(LIST_ENTRY.replace(inner, ""), "").isNotEmpty()) return text' in repair
    assert "val known = (ours + SWITCH_TOOLS).toSet()" in repair
    # What the dashboard's own switches add is the owner's yes through the app, and is kept.
    assert _kotlin_list("SWITCH_TOOLS") == ["ether_hollow", "memory_recall", "memory_store", "look", "identity", "voice"]
    wake = (WEB / "pages" / "connect" / "world.logic.ts").read_text(encoding="utf-8")
    persona = (WEB / "lib" / "persona.logic.ts").read_text(encoding="utf-8")
    assert 'export const WAKE_TOOLS = ["ether_hollow", "memory_recall", "memory_store"] as const;' in wake
    assert 'export const PERSONA_TOOLS = ["look", "identity", "voice"] as const;' in persona
    for name in ("fun an_install_from_before_gains_the_reads_once_and_the_owners_later_changes_hold()",
                 "fun a_list_the_owner_changed_by_hand_is_left_exactly_as_it_is()",
                 "fun a_list_the_runtime_rewrote_or_the_apps_switches_added_to_is_brought_up_to_date()"):
        assert name in STORE_TEST, name


def test_the_termux_phone_example_carries_the_same_list():
    phone = tomllib.loads((RUNTIME / "caelza.phone.example.toml").read_text(encoding="utf-8"))
    auto = phone["risk_profiles"]["phone"]["auto_approve"]
    for name in READ_ONLY_BUILTINS:
        assert name in auto, name
    for name in MUST_ASK:
        assert name not in auto, name


def test_the_box_says_what_the_agent_wants_and_keeps_the_detail_small():
    banner = ADDED
    # The sentence, from the agent's name and the call.
    assert "{askSentence(name, pending.toolName, pending.argumentsSummary)}" in banner
    assert "<ApprovalBanner pending={pendingApproval} onRespond={respondToApproval} name={agentLabel} />" in banner
    assert "{waitLine(remainingSec)}" in banner
    # The tool's name and its arguments are still there, folded under Details.
    assert '<summary className="cursor-pointer select-none py-1">Details</summary>' in banner
    assert '<span className="font-mono break-all">{pending.toolName}</span>' in banner
    # What it would run is on screen before the tap on Allow, not folded under Details.
    box = PATCH.split("+++ b/web/src/components/ApprovalBanner.tsx")[1].split("diff --git")[0]
    assert " {pending.argumentsSummary}" in box
    assert box.index(" {pending.argumentsSummary}") < box.index("<details ")
    # Always allow is for the action on screen (approval/caelza_read_only.rs always_key).
    assert "allowlist.insert(caelza_read_only::always_key(tool_name, args));" in banner
    assert "allowlist.insert(tool_name.to_string());" in REMOVED
    # Plain buttons and title.
    assert "'agent.approval_title': 'Asking you first'," in ADDED
    assert "'agent.approval_approve': 'Allow'," in ADDED
    assert "'agent.approval_deny': 'Do not allow'," in ADDED
    assert "'agent.approval_always': 'Always allow'," in ADDED
    assert "'agent.approval_title': 'Tool approval required'," in REMOVED
    # The box no longer hides the agent's last line: the conversation scrolls to its end when it appears.
    assert "const conversation = boxRef.current?.previousElementSibling;" in banner
    assert "conversation.scrollTop = conversation.scrollHeight;" in banner
    assert "}, [pending.requestId]);" in banner
    # No em dashes in what the owner reads.
    for text in (WORDS, banner):
        assert "—" not in text


def test_the_patch_touches_only_what_it_says():
    files = [line[6:] for line in DIFF.splitlines() if line.startswith("+++ b/")]
    assert files == [
        "crates/caelza-config/src/schema.rs",
        "crates/caelza-runtime/src/agent/tool_execution.rs",
        "crates/caelza-runtime/src/agent/turn/approval_gate.rs",
        "crates/caelza-runtime/src/agent/turn/call_prep.rs",
        "crates/caelza-runtime/src/approval/mod.rs",
        "web/src/components/ApprovalBanner.tsx",
        "web/src/lib/i18n.ts",
        "web/src/pages/AgentChat.tsx",
    ], files
    assert "\r" not in PATCH


@pytest.mark.skipif(shutil.which("node") is None, reason="node not installed")
def test_the_wording_suite_passes():
    out = subprocess.run(
        ["node", "--experimental-strip-types", "--test", str(WEB / "lib" / "approval.logic.test.ts")],
        capture_output=True, text=True, timeout=120,
    )
    assert out.returncode == 0, out.stdout + out.stderr
