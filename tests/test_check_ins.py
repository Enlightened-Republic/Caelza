"""Check-ins: agents text their person.

The Rust behaviour (the gate, the two phases' prompts and parsing, the
outbox, the daily update, the settings' rules) is tested in check_in.rs's
and api_check_in.rs's own unit tests (CI's "The check-ins' tests" step), the
settings form's logic under the web suite (`checkIn.logic.test.ts`) and the
phone's side in CheckInNoteTest.kt; this file checks the wiring that ties
them together and the promises the FAQ makes.
"""
import re
import tomllib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
RUNTIME = ROOT / "runtime"
OVERLAY = RUNTIME / "overlay"
PATCHES = RUNTIME / "patches"
PATCH = (PATCHES / "0060-check-ins.patch").read_text(encoding="utf-8")
CLEAR_PATCH = (PATCHES / "0063-clear-this-chat.patch").read_text(encoding="utf-8")
CHECK_IN_RS = (OVERLAY / "crates" / "caelza-runtime" / "src" / "check_in.rs").read_text(encoding="utf-8")
API_RS = (OVERLAY / "crates" / "caelza-gateway" / "src" / "api_check_in.rs").read_text(encoding="utf-8")
WEB = OVERLAY / "web" / "src"
LOGIC = (WEB / "lib" / "checkIn.logic.ts").read_text(encoding="utf-8")
NOTES_TSX = (WEB / "components" / "CheckInNotes.tsx").read_text(encoding="utf-8")
APP = ROOT / "android" / "app" / "src" / "main"
KT = APP / "java" / "tech" / "enlightenedrepublic" / "caelza"
SERVICE = (KT / "RuntimeService.kt").read_text(encoding="utf-8")
ACTIVITY = (KT / "MainActivity.kt").read_text(encoding="utf-8")
CAELZA_APP = (KT / "CaelzaApp.kt").read_text(encoding="utf-8")
NOTE_KT = (KT / "checkin" / "CheckInNote.kt").read_text(encoding="utf-8")
FAQ = (ROOT / "guide" / "FAQ.md").read_text(encoding="utf-8")
CI = (ROOT / ".github" / "workflows" / "ci.yml").read_text(encoding="utf-8")
MANIFEST = tomllib.loads((ROOT / "bundle" / "manifest.toml").read_text(encoding="utf-8"))


def added(path: str) -> str:
    out, on = [], False
    for line in PATCH.splitlines():
        if line.startswith("+++ "):
            on = line == f"+++ b/{path}"
        elif on and line.startswith("+") and not line.startswith("+++"):
            out.append(line[1:])
    return "\n".join(out)


def test_the_patch_only_wires_the_overlay_in():
    files = re.findall(r"^\+\+\+ b/(.+)$", PATCH, flags=re.M)
    assert files == [
        "crates/caelza-gateway/src/lib.rs",
        "crates/caelza-runtime/src/agent/personality_templates/HEARTBEAT.md",
        "crates/caelza-runtime/src/cron/scheduler.rs",
        "crates/caelza-runtime/src/lib.rs",
        "web/src/pages/AgentChat.tsx",
    ], files
    assert "\r" not in PATCH, "patches are LF only"
    numbers = sorted(p.name[:4] for p in PATCHES.glob("*.patch"))
    assert numbers.count("0060") == 1
    assert MANIFEST["components"]["runtime"]["check_in_patch"] == "runtime/patches/0060-check-ins.patch"
    assert "pub mod check_in;" in added("crates/caelza-runtime/src/lib.rs")
    assert "crate::check_in::tick(config, execution_capability.clone());" in added("crates/caelza-runtime/src/cron/scheduler.rs")
    gw = added("crates/caelza-gateway/src/lib.rs")
    assert "pub mod api_check_in;" in gw
    assert '.route("/api/check-in", get(api_check_in::handle_check_in_get).put(api_check_in::handle_check_in_put))' in gw
    assert '.route("/api/check-in/messages", get(api_check_in::handle_check_in_messages))' in gw
    chat = added("web/src/pages/AgentChat.tsx")
    assert "{agentAlias !== GUIDE && <CheckInNotes alias={agentAlias} name={agentLabel} />}" in chat


def test_the_starter_list_is_the_agents_own_and_the_runtimes_default():
    md = added("crates/caelza-runtime/src/agent/personality_templates/HEARTBEAT.md")
    tasks = [line[2:] for line in md.splitlines() if line.startswith("- ")]
    defaults = re.findall(r'^    "(.+)",$', CHECK_IN_RS.split("pub const DEFAULT_TASKS", 1)[1].split("];", 1)[0], flags=re.M)
    assert tasks == defaults
    assert any("tell my person in a short message" in t for t in tasks)
    assert all(t.startswith(("Wander", "See", "Make", "Glance", "If")) for t in tasks), "first person, short"
    assert tasks[0].startswith("Wander") and any("tool or skill of my own" in t for t in tasks), "its own time, not chores"


def test_the_agent_decides_and_the_owner_may_limit():
    # No cap by default; the agent's reply is the message or NO_REPLY.
    assert "cap_per_day: None," in CHECK_IN_RS
    assert "exactly NO_REPLY. I decide." in CHECK_IN_RS
    assert "cap_per_day: null," in LOGIC
    # Quiet hours, the interval, the daily update and where it goes are settings.
    for field in ("quiet_from", "quiet_to", "every_minutes", "digest_at", "app", "channel", "to", "off"):
        assert f"pub {field}:" in CHECK_IN_RS, field
        assert f"  {field}:" in LOGIC, field
    assert 'DEFAULT_QUIET_FROM: &str = "22:00"' in CHECK_IN_RS and 'DEFAULT_QUIET_TO: &str = "08:00"' in CHECK_IN_RS
    assert "EVERY_CHOICES: &[u32] = &[30, 60, 120, 240, 480]" in CHECK_IN_RS
    # Only once the first meeting is over (0051's BOOTSTRAP.md is gone), never Cael.
    assert 'workspace.join("SOUL.md").is_file() && !workspace.join("BOOTSTRAP.md").exists()' in CHECK_IN_RS
    assert 'NO_CHECK_IN_AGENTS: &[&str] = &["cael"]' in CHECK_IN_RS


def test_cost_care_two_phases_and_caelza_free():
    assert "two_phase: true," in CHECK_IN_RS
    assert "HeartbeatEngine::parse_decision_response" in CHECK_IN_RS, "phase 1 parsed like upstream's heartbeat"
    assert "if new_notes.is_empty() {\n            return Ok(false);" in CHECK_IN_RS, "phase 0: no model call when nothing is new"
    assert 'FREE_PROVIDER: &str = "custom.caelza_free"' in CHECK_IN_RS
    assert 'FREE_ALIAS = "caelza_free"' in (WEB / "lib" / "freeTier.logic.ts").read_text(encoding="utf-8")
    assert "FREE_MIN_EVERY: u32 = 240" in CHECK_IN_RS
    assert "st.paused_until = Some(next_utc_midnight(" in CHECK_IN_RS, "a used-up pool waits for the pool's next day"
    # The daily update joins the held messages without another model call.
    digest = CHECK_IN_RS.split("async fn send_digests", 1)[1].split("\n}\n", 1)[0]
    assert "digest_text(" in digest and "chat_with_system" not in digest and "agent::run" not in digest


def test_the_message_reaches_the_phone_the_chat_and_a_channel():
    assert 'OUTBOX_FILE: &str = "outbox.jsonl"' in CHECK_IN_RS and 'pub const DIR: &str = "check-in";' in CHECK_IN_RS
    assert 'const val DIR = "check-in"' in NOTE_KT and 'const val FILE = "outbox.jsonl"' in NOTE_KT
    assert "crate::cron::scheduler::deliver_announcement(config, channel, target, None, text)" in CHECK_IN_RS
    assert 'format!("I messaged {}: \\"{}\\"", person(&persona), text)' in CHECK_IN_RS, "it remembers what it said"
    # The phone: its own channel, a notification per agent, the tap opens that agent's chat.
    assert "RuntimeService.MESSAGES_CHANNEL_ID" in CAELZA_APP
    assert "startCheckInWatcher()" in SERVICE and "checkInWatcher?.stop()" in SERVICE
    assert "putExtra(MainActivity.EXTRA_OPEN_PATH, it)" in SERVICE
    assert "override fun onNewIntent(intent: Intent)" in ACTIVITY and 'it.startsWith("/agent/")' in ACTIVITY
    assert 'fun chatPathFor(alias: String): String? = if (aliasOk(alias)) "/agent/$alias" else null' in NOTE_KT
    strings = (APP / "res" / "values" / "strings.xml").read_text(encoding="utf-8")
    assert '<string name="messages_channel_name">Messages from your agent</string>' in strings
    # The dashboard: above the chat, with the settings one tap away.
    assert "getCheckInMessages(alias, SHOWN)" in NOTES_TSX and "When I message you" in NOTES_TSX
    assert "pub async fn handle_check_in_messages" in API_RS and "MAX_MESSAGES: usize = 50" in API_RS
    assert 'import "./checkIn.logic.test.ts";' in (WEB / "lib" / "simple.logic.test.ts").read_text(encoding="utf-8")


def test_the_notes_card_has_its_own_dismiss_and_stays_small():
    # A real button on the card; what it dismisses stays dismissed on the next visit.
    assert "data-check-in-dismiss" in NOTES_TSX and "Got it" in NOTES_TSX
    assert "storeId(DISMISSED_PREFIX, alias, newest)" in NOTES_TSX
    # Read notes fold into one line, and the notes scroll inside their own box.
    assert "splitNotes(notes, readId)" in NOTES_TSX and "earlierLabel(earlier.length)" in NOTES_TSX
    assert "overflow-y-auto max-h-[26vh]" in NOTES_TSX
    for fn in ("newestId", "readUpTo", "splitNotes", "earlierLabel"):
        assert f"export function {fn}(" in LOGIC, fn
    # The settings are still one tap away.
    assert "When I message you" in NOTES_TSX


def test_clearing_the_chat_says_what_it_does_and_asks_first():
    assert "+    'agent.clear_all': 'Clear this chat'," in CLEAR_PATCH
    assert "+    const yes = await askConfirm({" in CLEAR_PATCH and "+      danger: true," in CLEAR_PATCH
    assert "+    if (yes) clearAllMessages();" in CLEAR_PATCH
    # No longer the one filled red button beside harmless controls.
    assert '-            variant="danger"' in CLEAR_PATCH and '+            variant="ghost"' in CLEAR_PATCH
    files = [line[6:] for line in CLEAR_PATCH.splitlines() if line.startswith("+++ b/")]
    assert files == ["web/src/lib/i18n.ts", "web/src/pages/AgentChat.tsx"], files


def test_ci_runs_the_rust_tests_and_the_faq_answers():
    assert 'cargo test --locked -p caelza-runtime --lib check_in::' in CI
    assert 'cargo test --locked -p caelza-gateway --lib api_check_in::' in CI
    entry = " ".join(FAQ.split("## Will my agent message me?\n", 1)[1].split("\n## ", 1)[0].split())
    for phrase in ("Messages from your agent", "When I message you", "quiet hours", "daily update",
                   "Telegram", "Caelza Free", "every 4 hours", "HEARTBEAT.md", "it decides"):
        assert phrase in entry, phrase
    corpus = (ROOT / "guide" / "corpus.jsonl").read_text(encoding="utf-8")
    assert "Will my agent message me?" in corpus
