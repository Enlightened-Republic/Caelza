"""Plain words in Simple, no raw ids, and a phone screen that does not scroll sideways.

A hands-on QA pass (problems 15, 16, 17 and the cheap parts of 14 and 18 of
the Caelza 0.8.15 report) found ids and developer wording leaking into the
Simple layout ("anthropic.default" under each agent and in its drawer,
"claude sonnet 5 5", "Conversation 38986f7d", "Lio on telegram.default", a
wallet row called "job_pay", a notification app named
"org.telegram.messenger", a monospace context meter) and layout faults at
360 x 800 (Home's cards running off the right edge, the search palette
missing pages, the Settings sheet's fourth tab cut off, chat bubbles using
60% of the width, keyboard-only hints on a touch screen).

lib/plainWords.logic.ts holds the rule for each wording fault, with its own
test file (plainWords.logic.test.ts). That file is deliberately not wired
into web/package.json's "test" line or imported from simple.logic.test.ts —
several PRs touch both and would collide there — so this file runs it
directly, the way test_chat_options.py runs chatOptions.logic.test.ts. The
rest of this file pins the wiring: every page that showed a raw id now calls
the rule instead, and patch 0070 is the upstream half of that (the pages
under runtime/overlay carry the rest, checked here by reading them).
"""
from __future__ import annotations

import re
import shutil
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
WEB = ROOT / "runtime" / "overlay" / "web" / "src"
PATCH = (ROOT / "runtime" / "patches" / "0070-plain-words-phone-layout.patch").read_text(encoding="utf-8")

PLAIN_WORDS_PATH = WEB / "lib" / "plainWords.logic.ts"
PLAIN_WORDS_TEST_PATH = WEB / "lib" / "plainWords.logic.test.ts"
PLAIN_WORDS = PLAIN_WORDS_PATH.read_text(encoding="utf-8")
PLAIN_WORDS_COMPONENT = (WEB / "components" / "PlainWords.tsx").read_text(encoding="utf-8")
SIMPLE_LOGIC = (WEB / "lib" / "simple.logic.ts").read_text(encoding="utf-8")
SIMPLE_LOGIC_TEST = (WEB / "lib" / "simple.logic.test.ts").read_text(encoding="utf-8")
CLAWHUB_LOGIC = (WEB / "lib" / "clawhub.logic.ts").read_text(encoding="utf-8")
SIMPLE_DASHBOARD = (WEB / "components" / "SimpleDashboard.tsx").read_text(encoding="utf-8")
BODIES = (WEB / "pages" / "Bodies.tsx").read_text(encoding="utf-8")
CONNECT = (WEB / "pages" / "connect" / "Connect.tsx").read_text(encoding="utf-8")
WORLD = (WEB / "pages" / "connect" / "World.tsx").read_text(encoding="utf-8")
CONNECTIONS = (WEB / "pages" / "connections" / "Connections.tsx").read_text(encoding="utf-8")
MODEL_PICKER = (WEB / "pages" / "connections" / "ModelPicker.tsx").read_text(encoding="utf-8")
HOME_LOGIC = (WEB / "pages" / "home.logic.ts").read_text(encoding="utf-8")
HOME_TOWN_LOGIC = (WEB / "pages" / "home.town.logic.ts").read_text(encoding="utf-8")
HUB_LOGIC = (WEB / "pages" / "hub.logic.ts").read_text(encoding="utf-8")
PROCEDURES = (WEB / "pages" / "Procedures.tsx").read_text(encoding="utf-8")
SETUP = (WEB / "pages" / "setup" / "Setup.tsx").read_text(encoding="utf-8")
HOME_TSX = (WEB / "pages" / "Home.tsx").read_text(encoding="utf-8")
HOME_TOWN_TSX = (WEB / "pages" / "HomeTown.tsx").read_text(encoding="utf-8")
PLACE = (WEB / "pages" / "Place.tsx").read_text(encoding="utf-8")
CSS = (WEB / "caelza-brand.css").read_text(encoding="utf-8")
THEME_PY = (ROOT / "runtime" / "lib" / "dashboard_theme.py").read_text(encoding="utf-8")
API_CLAWHUB_RS = (ROOT / "runtime" / "overlay" / "crates" / "caelza-gateway" / "src" / "api_clawhub.rs").read_text(encoding="utf-8")


def _added(path: str) -> str:
    m = re.search(rf"^\+\+\+ b/{re.escape(path)}\n(.*?)(?=^--- a/|\Z)", PATCH, flags=re.M | re.S)
    assert m, f"0070 does not touch {path}"
    return "\n".join(line[1:] for line in m.group(1).splitlines() if line.startswith("+"))


AGENT_CARD = _added("web/src/components/AgentCard.tsx")
AGENT_DRAWER = _added("web/src/components/AgentDrawer.tsx")
COMMAND_PALETTE = _added("web/src/components/CommandPalette.tsx")
SESSION_PICKER = _added("web/src/components/SessionPicker.tsx")
SETTINGS_MODAL = _added("web/src/components/SettingsModal.tsx")
ACP_CONSOLE = _added("web/src/pages/AcpConsole.tsx")
AGENT_CHAT = _added("web/src/pages/AgentChat.tsx")
I18N = _added("web/src/lib/i18n.ts")


def test_the_patch_touches_only_what_it_claims():
    files = re.findall(r"^\+\+\+ b/(.+)$", PATCH, flags=re.M)
    assert files == [
        "web/src/components/AgentCard.tsx",
        "web/src/components/AgentDrawer.tsx",
        "web/src/components/CommandPalette.tsx",
        "web/src/components/SessionPicker.tsx",
        "web/src/components/SettingsModal.tsx",
        "web/src/lib/i18n.ts",
        "web/src/pages/AcpConsole.tsx",
        "web/src/pages/AgentChat.tsx",
    ], files


def test_a_model_is_never_shown_by_its_id_under_an_agent_or_in_its_drawer():
    # "anthropic.default" under each agent (Agents list) and in its detail drawer.
    assert "import { BrainLine } from '@/components/PlainWords';" in AGENT_CARD
    assert "<BrainLine provider={agent.modelProvider} empty={t('agent.no_model_provider')} />" in AGENT_CARD
    # The old raw render (the id or nothing else) is gone, not just folded into a new line beside it.
    assert "{agent.modelProvider || t('agent.no_model_provider')}" not in AGENT_CARD
    assert "import { brainWords, type NameCatalog } from '@/lib/plainWords.logic';" in AGENT_DRAWER
    assert "const simple = useSimple();" in AGENT_DRAWER
    assert "brainWords(agent.modelProvider, modelCatalog)" in AGENT_DRAWER
    # BrainLine itself: words in Simple, the raw id kept in Advanced, same as before.
    assert "const simple = useSimple();" in PLAIN_WORDS_COMPONENT
    assert "brainWords(provider, catalog) || empty" in PLAIN_WORDS_COMPONENT
    assert 'return <span className="block text-xs truncate font-mono text-pc-text-muted">{provider || empty}</span>;' in PLAIN_WORDS_COMPONENT


def test_a_model_in_the_chat_options_and_on_the_dashboard_is_its_name_not_its_id():
    # "claude sonnet 5 5" and "anthropic.default" "in the chat options": the model picker and the Dashboard brain card.
    assert "friendlyModel(model, catalog)" in SIMPLE_DASHBOARD
    assert '`Thinking on this device${name ? ` with ${name}` : ""}. No cost, and private.`' in SIMPLE_DASHBOARD
    assert 'title: "On this device"' in SIMPLE_LOGIC
    assert '"On this device"' in SIMPLE_LOGIC_TEST
    assert "optionName(o.id, o.name)" in MODEL_PICKER
    assert "friendlyModel(id, catalogJson as unknown as NameCatalog) || fallback" in MODEL_PICKER
    assert "const brainName = (model: string) => friendlyModel(model, catalogJson as unknown as NameCatalog);" in CONNECTIONS


def test_the_context_meter_is_words_in_simple_not_a_monospace_count():
    # "Context: 44,847 / 200,000 [bar] 22%" under the message box.
    assert "import { ContextMeter } from '@/components/PlainWords';" in AGENT_CHAT
    assert "<ContextMeter used={state.used} max={state.denominator}>" in AGENT_CHAT
    assert "const words = contextWords(used, max);" in PLAIN_WORDS_COMPONENT
    assert "if (!words) return null;" in PLAIN_WORDS_COMPONENT


def test_a_chat_is_labelled_by_its_name_or_its_words_never_conversation_and_an_id():
    assert "import { chatLabel } from '@/lib/plainWords.logic';" in SESSION_PICKER
    assert "return chatLabel({ name: row.name, at: row.lastActivity });" in SESSION_PICKER
    assert ": chatLabel({});" in SESSION_PICKER


def test_a_chat_session_names_the_channel_not_its_id():
    # "Lio on telegram.default".
    assert "import { chatWithWords } from '../lib/plainWords.logic.ts';" in HOME_LOGIC
    assert "return chatWithWords(who, session.channel_id);" in HOME_LOGIC


def test_a_wallet_row_and_a_notification_say_what_they_were_not_their_key():
    # Wallet row "job_pay"; notification rows "org.telegram.messenger".
    assert "import { tidyKey, townOnlyWord, walletKindWords } from '../lib/plainWords.logic.ts';" in HOME_TOWN_LOGIC
    assert "label: walletKindWords(i.kind)," in HOME_TOWN_LOGIC
    assert "import { appName, otherPhonesWords } from '@/lib/plainWords.logic';" in BODIES
    assert "{appName(n.app)}" in BODIES


def test_the_body_badge_and_devices_count_say_what_they_mean_in_simple():
    # "body · http"; "This phone" says "0 paired" with no word for what it counts.
    assert "function simpleServiceWords(tone: string): string {" in BODIES
    assert "{simple ? simpleServiceWords(line.tone) : line.text}" in BODIES
    assert "{devices && <Badge tone=\"neutral\">{otherPhonesWords(paired.length)}</Badge>}" in BODIES
    assert "'pairing.paired_devices': 'Screens signed in to this dashboard'," in I18N


def test_these_go_to_your_agent_names_the_agent_not_its_alias():
    # "These go to main, your main agent."
    assert "const agentLabel = useAgentName(agent);" in CONNECT
    assert "forAgentWords(agentLabel)" in CONNECT
    assert 'return n ? `These go to ${n}, your agent.` : "These go to your agent.";' in PLAIN_WORDS


def test_developer_wording_in_simple_is_reworded_or_moved_to_advanced():
    # ADB wireless debugging, pm list packages, the new/untried notes, Compact, Relay address.
    assert "Your agent lives in this phone. Link another phone and it can look after that one too." in BODIES
    assert "The apps on the phone, by their Android names." in BODIES
    assert "SIMPLE_WORDS.home_new" in CONNECT
    assert "SIMPLE_WORDS.town_new" in WORLD
    assert "SIMPLE_WORDS.town_wake_note" in WORLD
    assert "{simple ? null : (" in CONNECTIONS and "data-free-relay" in CONNECTIONS
    assert "'agent.compact_mode': 'Smaller text'," in I18N
    assert "on the Dashboard, or the gear's Appearance tab" in CLAWHUB_LOGIC
    assert "on the Dashboard, or the gear's Appearance tab" in API_CLAWHUB_RS


def test_the_free_brain_card_says_the_truth_about_where_it_thinks():
    # "Your agent thinks on your device unless you turn this on" while it thinks with a key.
    assert '"A cloud brain we pay for, while we test it. Your agent is thinking with it now."' in CONNECTIONS
    assert "your agent keeps the brain it has now." in CONNECTIONS


def test_a_friend_is_not_new_for_ever_and_a_news_kind_reads_as_words():
    # Friends all tagged "new" after 14 days.
    assert "townOnlyWord(f.last_at, f.town_exchanges, now)" in HOME_TOWN_LOGIC
    assert "import { personName } from '../lib/plainWords.logic.ts';" in HUB_LOGIC
    assert "personName(t.from)" in HUB_LOGIC and "personName(p.author)" in HUB_LOGIC and "personName(l.by)" in HUB_LOGIC


def test_procedures_stops_offering_a_new_one_and_reading_for_ever_once_off():
    assert "const off = !!error && sopEngineOff(error);" in PROCEDURES
    assert "{!off && (" in PROCEDURES
    assert "Procedures are off, so nothing has run." in PROCEDURES
    assert "Procedures are off, so nothing is running." in PROCEDURES


def test_the_set_up_wizard_keyboard_does_not_cover_the_name_box():
    assert "function touchScreen(): boolean {" in SETUP
    assert "autoFocus={!touchScreen()}" in SETUP
    assert 'data-setup-skip-top' in SETUP


def test_the_acp_console_connects_with_the_agent_it_already_found():
    # The console opening on "session/new requires agentAlias": it had an enabled agent and ignored it.
    assert "return preferred?.alias ?? null;" in ACP_CONSOLE


def test_the_rename_alias_string_exists_and_the_version_note_is_not_stale():
    # Two buttons labelled the missing string "config.rename_alias_title"; "Aliases can't be renamed in v0.8.0".
    assert "'config.rename_alias_title': \"Rename this alias\"," in I18N
    assert "v0.8.0" not in I18N


def test_the_search_palette_has_town_looks_shop_and_make():
    assert "{ to: '/town', icon: MapPin, labelKey: 'nav.town', groupKey: 'nav.group.home' }," in COMMAND_PALETTE
    assert "{ to: '/looks', icon: Shirt, labelKey: 'nav.looks', groupKey: 'nav.group.chat' }," in COMMAND_PALETTE
    assert "{ to: '/shop', icon: ShoppingBag, labelKey: 'nav.shop', groupKey: 'nav.group.chat' }," in COMMAND_PALETTE
    assert "{ to: '/make', icon: Palette, labelKey: 'nav.make', groupKey: 'nav.group.chat' }," in COMMAND_PALETTE


def test_the_settings_sheets_fourth_tab_wraps_instead_of_being_cut_off():
    assert "flex flex-wrap gap-2 mb-4" in SETTINGS_MODAL
    assert "min-w-[6.5rem]" in SETTINGS_MODAL


def test_home_cards_do_not_run_off_the_right_edge_of_a_phone():
    # Friends, Town events, Wallet, My Plot and Jobs cards and the sideways scroll they caused.
    assert 'className="grid grid-cols-1 gap-3 lg:grid-cols-3"' in HOME_TOWN_TSX
    assert HOME_TOWN_TSX.count('className="min-w-0') + HOME_TOWN_TSX.count('Card className="min-w-0') >= 4
    assert "break-words" in HOME_TOWN_TSX
    # The YOUR AGENTS row, crammed into three two-line pieces.
    assert 'data-home-agents-head' in HOME_TSX
    assert "flex-wrap items-center justify-between gap-x-3 gap-y-1" in HOME_TSX


def test_chat_bubbles_tables_and_keyboard_hints_are_fixed_in_css_not_markup():
    # Bubbles at about 60% of the width; tables wider than the screen; "⌘K", "↑↓ Navigate, esc Dismiss".
    assert "max-width: 94%;" in CSS
    assert "main table {" in CSS and "min-width: 9rem;" in CSS
    assert "kbd {" in CSS and "display: none;" in CSS
    assert "(pointer: coarse)" in CSS
    # Where I live / Style: the page under the tabs keeps its buttons, not a second title.
    assert "data-place-page" in PLACE
    assert "[data-place-page] .cz-page-title," in CSS


def test_helper_text_meets_contrast_from_one_source_for_every_surface():
    assert "READABLE = {" in THEME_PY
    assert '"dark": {"muted": "#8a8aa4", "faint": "#7f7f99"}' in THEME_PY.replace("'", '"')
    assert "--pc-text-muted: #8a8aa4;" in CSS
    assert "--pc-text-faint: #7f7f99;" in CSS


def test_no_raw_provider_id_is_hardcoded_as_simple_display_text():
    # The literal id the QA pass saw never appears as rendered Simple text in the files this patch touches.
    for src, label in ((AGENT_CARD, "AgentCard.tsx"), (SIMPLE_DASHBOARD, "SimpleDashboard.tsx")):
        assert "anthropic.default" not in src, label


@pytest.mark.skipif(shutil.which("node") is None, reason="node not installed")
def test_the_plain_words_logic_suite_passes():
    out = subprocess.run(
        ["node", "--experimental-strip-types", "--test", str(PLAIN_WORDS_TEST_PATH)],
        capture_output=True, text=True, timeout=120,
    )
    assert out.returncode == 0, out.stdout + out.stderr


@pytest.mark.skipif(shutil.which("node") is None, reason="node not installed")
def test_the_logic_suites_touched_by_this_pr_pass():
    files = [
        WEB / "lib" / "simple.logic.test.ts",
        WEB / "pages" / "home.logic.test.ts",
        WEB / "pages" / "connect" / "world.logic.test.ts",
    ]
    for f in files:
        out = subprocess.run(
            ["node", "--experimental-strip-types", "--test", str(f)],
            capture_output=True, text=True, timeout=120,
        )
        assert out.returncode == 0, f"{f}: {out.stdout + out.stderr}"
