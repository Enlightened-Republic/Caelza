"""Home's town cards: friends in town, the town's calendar with an RSVP, one RC wallet.

Home (pages/Home.tsx) mounts HomeTown.tsx when Ether Hollow is on. Its three
cards read the gateway's api_world_home.rs, a child module of api_world: the
resident's bonds from the Mind's inner life that came from town (the news'
bonds, recorded in world/town-bonds.json, or the town's crew), the town's
`events` with its `rsvp`, and one wallet over the town's `history` (the
passport ledger, read-only) and the RC codes redeemed here
(world/redeemed.jsonl). The wording is home.town.logic.ts, whose behaviour is
under the web suite (`home.town.logic.test.ts`, run with home.logic.test.ts);
the Rust is under `cargo test -p caelza-gateway -- api_world::home::`. These
pins keep the pieces saying the same thing, and keep money out of it.
"""
from __future__ import annotations

import re
import tomllib
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[1]
OVERLAY = REPO_ROOT / "runtime" / "overlay"
WEB = OVERLAY / "web" / "src"
GATEWAY = OVERLAY / "crates" / "caelza-gateway" / "src"
RUST = (GATEWAY / "api_world_home.rs").read_text(encoding="utf-8")
WORLD = (GATEWAY / "api_world.rs").read_text(encoding="utf-8")
CLIENT = (WEB / "lib" / "townHome.ts").read_text(encoding="utf-8")
LOGIC = (WEB / "pages" / "home.town.logic.ts").read_text(encoding="utf-8")
LOGIC_TEST = (WEB / "pages" / "home.town.logic.test.ts").read_text(encoding="utf-8")
HOME_TEST = (WEB / "pages" / "home.logic.test.ts").read_text(encoding="utf-8")
CARDS = (WEB / "pages" / "HomeTown.tsx").read_text(encoding="utf-8")
HOME = (WEB / "pages" / "Home.tsx").read_text(encoding="utf-8")
PATCH = (REPO_ROOT / "runtime" / "patches" / "0038-home-friends-events-wallet.patch").read_text(encoding="utf-8")
MANIFEST = tomllib.loads((REPO_ROOT / "bundle" / "manifest.toml").read_text(encoding="utf-8"))
FAQ = (REPO_ROOT / "guide" / "FAQ.md").read_text(encoding="utf-8")
README = (REPO_ROOT / "README.md").read_text(encoding="utf-8")
DESIGN = (REPO_ROOT / "docs" / "design" / "ether-hollow-open-world.md").read_text(encoding="utf-8")

ROUTES = {
    '"/api/world/friends", get(api_world::home::handle_world_friends)': "handle_world_friends",
    '"/api/world/events", get(api_world::home::handle_world_events)': "handle_world_events",
    '"/api/world/rsvp", post(api_world::home::handle_world_rsvp)': "handle_world_rsvp",
    '"/api/world/wallet", get(api_world::home::handle_world_wallet)': "handle_world_wallet",
}


def test_the_patch_routes_four_reads_and_the_rsvp_and_touches_nothing_else():
    files = re.findall(r"^\+\+\+ b/(.+)$", PATCH, flags=re.M)
    assert files == ["crates/caelza-gateway/src/lib.rs"], files
    for route, handler in ROUTES.items():
        assert f"+        .route({route})" in PATCH, route
        assert f"pub async fn {handler}(" in RUST, handler
    patch = MANIFEST["components"]["runtime"]["world_home_cards_patch"]
    assert (REPO_ROOT / patch).is_file() and patch.endswith("0038-home-friends-events-wallet.patch")
    numbers = sorted(p.name[:4] for p in (REPO_ROOT / "runtime" / "patches").glob("*.patch"))
    assert numbers.count("0038") == 1


def test_the_module_is_a_child_of_the_world_and_every_route_is_paired():
    assert '#[path = "api_world_home.rs"]\npub mod home;' in WORLD
    assert RUST.count("require_auth(&state, &headers)") == 4
    assert "caelza_log::record!" not in RUST
    # Nothing key-shaped reaches the page: the town's answers go through the parent's scrub.
    assert 'Json(scrub(v))' in RUST and "let v = scrub(v);" in RUST


def test_the_wallet_reads_and_never_spends():
    town_calls = re.findall(r'json!\(\{"action": "([a-z_]+)"', RUST)
    # The town's reads and its rsvp; `status` is the Mind's brain_inner, not the town.
    assert sorted(set(town_calls)) == ["events", "history", "rsvp", "status", "town"], town_calls
    for spend in ("buy", "buy_rc", "rent", "rent_pay", "redeem"):
        assert f'"action": "{spend}"' not in RUST, spend
    # An older town without `history` still gives the balance and the codes.
    assert 'Ok((400, v)) if town_said(&v).contains("unknown action")' in RUST
    # The codes are kept by id, never the code; the redeem handler is the only writer.
    assert "pub id: String," in RUST and "pub code: String" not in RUST
    assert WORLD.count("home::record_redeem(") == 1
    assert "let (pack, code_id) = match verify_code(code, UNLOCK_PUBLIC_KEY) {" in WORLD


def test_town_interactions_feed_bonds_and_the_town_record():
    feel = WORLD.split("pub fn feel(state: &AppState, alias: &str, item: &NewsItem) {")[1].split("\n}\n")[0]
    assert "home::note_town_bond(&root, alias, who, &item.kind, now_secs())" in feel
    # It is written before the Mind is asked, so a Mind without inner life still has friends on Home.
    assert feel.index("note_town_bond") < feel.index("mind_wiring")
    inner = WORLD.split("pub fn inner_of(item: &NewsItem) -> Option<Inner> {")[1].split("\n}\n")[0]
    for kind in ('"reply" | "mention" | "note"', '"react"', '"sale"', '"walk"', '"bought"'):
        assert kind in inner, kind
    assert '"action": "status", "format": "json"' in RUST
    assert '.get("continuity").and_then(|c| c.get("bonds"))' in RUST


def test_the_cards_are_on_home_and_the_tests_run():
    assert "import TownCards from './HomeTown';" in HOME
    assert "<TownCards town={town.data} reload={reload} />" in HOME
    for title in ("Friends in town", "Town events", "Wallet"):
        assert title in CARDS, title
    assert "rsvpTownEvent(id, title, alias)" in CARDS
    for path in ("/api/world/friends", "/api/world/events", "/api/world/rsvp", "/api/world/wallet"):
        assert f"'{path}'" in CLIENT, path
    assert "import './home.town.logic.test.ts';" in HOME_TEST
    for name in ("friendRow", "eventRows", "walletView", "whenLabel"):
        assert f"export function {name}(" in LOGIC and name in LOGIC_TEST, name
    # Times are the device's: no fixed zone in the page or the logic, only in the tests.
    assert "America/Phoenix" not in LOGIC and "America/Phoenix" not in CARDS and "America/Phoenix" in LOGIC_TEST
    # RC only: no dollars on Home.
    assert "$" not in re.sub(r"\$\{", "", LOGIC)


def test_the_docs_say_the_same_thing():
    assert "Friends in town" in FAQ and "Town events" in FAQ and "one RC wallet" in FAQ
    assert "Friends in town" in README
    # The crew side: the event the town should emit so the crew remember the newcomer back.
    assert "`resident_exchange {crew, resident, kind, ref, at, valence}`" in DESIGN
    assert "`walk {who}`" in DESIGN and "`bought {who}`" in DESIGN and "`history {limit?: 1-200}`" in DESIGN
