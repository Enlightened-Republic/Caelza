"""Telegram in Connections: pair it from the app, no terminal.

The Telegram card (overlay pages/connections/TelegramCard.tsx, lib/telegram.ts,
rules in lib/telegram.logic.ts) walks a person through it in three steps: paste
the token BotFather gave you, send the bot any message, tap "that's me" on the
name the card shows. Nobody looks up a numeric id and nobody opens a terminal.

The config writes are the Runtime's own routes: the bot under
`[channels.telegram.<alias>]` (kept switched off until its owner is bound), one
allowed sender under `[peer_groups.telegram_<alias>]`, and the agent's
`channels`. Talking to Telegram (is this token real, who wrote, the test line)
is the Runtime's job (api_caelza_telegram.rs, wired by patch 0062), so the token
never comes back to the page and the dashboard's CSP stays connect-src 'self'.

The Rust rules are tested in api_caelza_telegram.rs's own unit tests (CI's "The
Telegram card's tests" step) and the card's logic under the web suite
(telegram.logic.test.ts, run from connections.logic.test.ts); this file checks
the wiring and the promises: the token is never read back, never logged, and
only the bound owner is ever allowed.
"""
from __future__ import annotations

import re
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[1]
WEB = REPO_ROOT / "runtime" / "overlay" / "web" / "src"
LIB = WEB / "lib"
PAGES = WEB / "pages" / "connections"
GATEWAY = REPO_ROOT / "runtime" / "overlay" / "crates" / "caelza-gateway" / "src"
PATCH_PATH = REPO_ROOT / "runtime" / "patches" / "0062-telegram-card.patch"


def read(p: Path) -> str:
    return p.read_text(encoding="utf-8")


CARD = read(PAGES / "TelegramCard.tsx")
TG = read(LIB / "telegram.ts")
LOGIC = read(LIB / "telegram.logic.ts")
LOGIC_TEST = read(LIB / "telegram.logic.test.ts")
PAGE = read(PAGES / "Connections.tsx")
RUST = read(GATEWAY / "api_caelza_telegram.rs")
PATCH = PATCH_PATH.read_bytes().decode("utf-8")
CI = read(REPO_ROOT / ".github" / "workflows" / "ci.yml")


def test_the_patch_only_wires_the_route_and_rewords_the_bots_notice():
    files = re.findall(r"^\+\+\+ b/(.+)$", PATCH, flags=re.M)
    assert files == ["crates/caelza-channels/src/telegram.rs", "crates/caelza-gateway/src/lib.rs"], files
    assert "+pub mod api_caelza_telegram;" in PATCH
    assert '"/api/caelza/telegram"' in PATCH
    assert "get(api_caelza_telegram::handle_telegram_get).post(api_caelza_telegram::handle_telegram_post)" in PATCH
    # A sender the bot doesn't know is told where to connect it, before any terminal command;
    # the words upstream's own tests look for stay.
    added = [line for line in PATCH.splitlines() if line.startswith("+") and "operator approval" in line]
    assert len(added) == 1
    notice = added[0]
    assert "This bot requires operator approval." in notice
    assert notice.index("open Caelza, go to Connections, then Telegram") < notice.index("{bind_command}")
    assert "\r" not in PATCH
    numbers = sorted(p.name[:4] for p in PATCH_PATH.parent.glob("*.patch"))
    assert numbers.count("0062") == 1


def test_the_card_is_on_the_connections_page_with_the_other_keys():
    assert "<TelegramCard st={st} />" in PAGE
    assert PAGE.index("<TelegramCard st={st} />") < PAGE.index("<PlusCard st={st} onChanged={refresh} />")
    assert 'data-connection="telegram"' in CARD
    for words in ("Step 1 · Make a bot", "Step 2 · Say hello to your bot", "Step 3 · Is this you?", "Yes, that's me",
                  "Send me a test message", "Disconnect"):
        assert words in CARD, words
    assert '"Connected"' in LOGIC and '"Not connected"' in LOGIC


def test_the_token_is_never_read_back_shown_or_logged():
    # Only "populated" is asked of the token.
    assert "e.path === `${prefix}bot_token` && e.populated === true" in LOGIC
    for src in (TG, CARD, LOGIC):
        for line in src.splitlines():
            if "bot_token" in line:
                assert ".value" not in line or "value: t" in line, line
        assert "console." not in src
        assert "localStorage" not in src and "sessionStorage" not in src
    # The box empties before the save runs, and Telegram is asked before anything is written.
    save = CARD[CARD.index("const save = () =>"):CARD.index("const find = () =>")]
    assert save.index('setToken("")') < save.index("await saveToken(")
    saving = TG[TG.index("export async function saveToken"):TG.index("export async function findSenders")]
    assert saving.index('op: "check"') < saving.index("tokenOps(alias, token)")
    # The Runtime logs nothing here, and a transport error (whose text names the address) is never passed on.
    assert "caelza_log" not in RUST and "println!" not in RUST and "eprintln!" not in RUST and "dbg!" not in RUST
    assert "let Ok(response) = sent else {\n        return Err(words(method, None, &Value::Null, token));" in RUST
    assert ".map(|d| short(&scrub(d, token)))" in RUST


def test_the_runtime_asks_telegram_so_the_dashboard_csp_stays_self():
    assert 'const ROUTE = "/api/caelza/telegram";' in TG
    assert "fetch(" not in CARD and "fetch(" not in TG.replace("apiFetch(", "")
    assert "api.telegram.org" not in CARD and "api.telegram.org" not in TG and "api.telegram.org" not in LOGIC
    assert 'Some(format!("{base}/bot{token}/{method}"))' in RUST
    for op in ('"check"', '"who"', '"test"'):
        assert op in RUST and f"op: {op}" in TG, op
    # Every route asks for the dashboard's own authorization first.
    assert RUST.count("if let Err(e) = require_auth(&state, &headers) {") == 2


def test_only_the_bound_owner_is_ever_allowed():
    bind = LOGIC[LOGIC.index("export function bindOps"):LOGIC.index("export function disconnectOps")]
    # One numeric id, never a name or a wildcard; everyone else is taken off the bot.
    assert 'if (!isUserId(id)) throw new Error("not a Telegram id");' in bind
    assert "value: [id] }" in bind
    assert "value: [] });" in bind
    # The group's channel is written as its own line: without it the group lets nobody in after a restart.
    assert "path: `peer_groups.${key}.channel`, value: channelRef(alias)" in bind
    # A new bot stays switched off until its owner is bound, so nobody can pair with it meanwhile.
    token = LOGIC[LOGIC.index("export function tokenOps"):LOGIC.index("export function pauseOps")]
    assert "path: `channels.telegram.${alias}.enabled`, value: false" in token
    # The app only offers people who wrote in a private chat, and the test line goes to the owner alone.
    assert 'message.pointer("/chat/type").and_then(Value::as_str) != Some("private")' in RUST
    assert 'json!({"chat_id": id, "text": TEST_TEXT})' in RUST
    assert "body.get(\"text\")" not in RUST
    # The card never binds through the Runtime's own bind route: at this pin it saves the group
    # without its channel line.
    assert "bindChannelIdentity" not in TG and "/api/channels/bind" not in TG


def test_who_wrote_is_asked_only_while_the_bot_is_off():
    assert "if saved.enabled {" in RUST and '"code": "busy"' in RUST
    find = TG[TG.index("export async function findSenders"):TG.index("export async function bindOwner")]
    assert find.index("pauseOps(alias)") < find.index('op: "who"')
    # Nothing is confirmed, so the hello is still there for the agent once the channel starts.
    assert 'json!({"timeout": 0, "limit": 100, "allowed_updates": ["message"]})' in RUST
    assert '"offset"' not in RUST


def test_disconnect_takes_the_bot_and_its_token_out_of_the_config():
    off = TG[TG.index("export async function disconnect"):]
    assert off.index("disconnectOps(alias, lists)") < off.index('deleteMapKey("peer_groups", g.key)') < off.index("deleteMapKey(CHANNELS, alias)")


def test_the_tests_run_and_use_no_real_names_or_tokens():
    assert 'import "./telegram.logic.test.ts";' in read(LIB / "connections.logic.test.ts")
    assert "cargo test --locked -p caelza-gateway --lib api_caelza_telegram::" in CI
    for src in (LOGIC_TEST, RUST):
        assert "AAFakeFakeFake" in src
        for token in re.findall(r"\b\d{5,15}:[A-Za-z0-9_-]{30,}", src):
            assert "Fake" in token or "Other" in token, token
