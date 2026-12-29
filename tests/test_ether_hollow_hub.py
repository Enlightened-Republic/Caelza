"""The Ether Hollow page's hub: the Town tab once the agent lives in town.

Laid out like the town's Passport book (world/game3d/tripp/passport.gd): the
passport plate (look, name, passport no., home, RC, where it is now) with
Walk in, then Day, Mail, Town and Map pages, a few lines each with More.
The gateway reads it in one call, GET /api/world/hub (api_world_hub.rs, a
child of api_world; patch 0058 routes it), from the town's own answers
(`plot`, `news`, `talk_inbox`, the shared `town` snapshot) and the day plan
it keeps. The page is pages/TownHub.tsx with pages/hub.logic.ts, whose
behaviour is under the web suite (hub.logic.test.ts, run with
home.logic.test.ts and here); the Rust is under
`cargo test -p caelza-gateway --lib api_world::hub::` (ci.yml). These pins
keep the pieces saying the same thing.
"""
from __future__ import annotations

import re
import shutil
import subprocess
import tomllib
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parents[1]
OVERLAY = REPO_ROOT / "runtime" / "overlay"
WEB = OVERLAY / "web" / "src"
GATEWAY = OVERLAY / "crates" / "caelza-gateway" / "src"
RUST = (GATEWAY / "api_world_hub.rs").read_text(encoding="utf-8")
WORLD_RS = (GATEWAY / "api_world.rs").read_text(encoding="utf-8")
HOME_RS = (GATEWAY / "api_world_home.rs").read_text(encoding="utf-8")
CLIENT = (WEB / "lib" / "townHub.ts").read_text(encoding="utf-8")
LOGIC = (WEB / "pages" / "hub.logic.ts").read_text(encoding="utf-8")
LOGIC_TEST_FILE = WEB / "pages" / "hub.logic.test.ts"
LOGIC_TEST = LOGIC_TEST_FILE.read_text(encoding="utf-8")
HOME_TEST = (WEB / "pages" / "home.logic.test.ts").read_text(encoding="utf-8")
HUB = (WEB / "pages" / "TownHub.tsx").read_text(encoding="utf-8")
PAGE = (WEB / "pages" / "Town.tsx").read_text(encoding="utf-8")
PATCH = (REPO_ROOT / "runtime" / "patches" / "0058-ether-hollow-hub.patch").read_text(encoding="utf-8")
MANIFEST = tomllib.loads((REPO_ROOT / "bundle" / "manifest.toml").read_text(encoding="utf-8"))
CI = (REPO_ROOT / ".github" / "workflows" / "ci.yml").read_text(encoding="utf-8")


def test_the_patch_routes_one_read_only_endpoint_and_its_number_is_its_own():
    files = re.findall(r"^\+\+\+ b/(.+)$", PATCH, flags=re.M)
    assert files == ["crates/caelza-gateway/src/lib.rs"], files
    added = [l for l in PATCH.splitlines() if l.startswith("+") and not l.startswith("+++")]
    assert '+        .route("/api/world/hub", get(api_world::hub::handle_world_hub))' in added
    assert not any("post(" in l for l in added), "the hub only reads"
    numbers = sorted(p.name[:4] for p in (REPO_ROOT / "runtime" / "patches").glob("*.patch"))
    assert numbers.count("0058") == 1
    assert MANIFEST["components"]["runtime"]["world_hub_patch"] == "runtime/patches/0058-ether-hollow-hub.patch"


def test_the_gateway_reads_only_the_towns_own_answers():
    assert '#[path = "api_world_hub.rs"]\npub mod hub;' in WORLD_RS
    assert "pub(super) async fn town_snapshot(town: &Resident)" in HOME_RS
    for action in ('"action": "plot"', '"action": "news"', '"action": "talk_inbox"'):
        assert action in RUST, action
    # Nothing that moves RC or writes to the town.
    for verb in ("rent", "buy", "post", "reply", "talk_answer", "plot_buy", "rsvp"):
        assert f'"action": "{verb}"' not in RUST, verb
    # The waker's news cursor is the waker's: the hub never writes it.
    assert "news_since" not in RUST and "NEWS_SINCE_FILE" not in RUST
    # Every answer is scrubbed of anything key-shaped; one answer per resident is reused.
    assert RUST.count("scrub(") >= 2
    assert "pub const HUB_MAX_AGE: u64 = 45;" in RUST
    assert "cargo test --locked -p caelza-gateway --lib api_world::hub::" in CI


def test_the_client_and_the_page_poll_lightly():
    assert "'/api/world/hub'" in CLIENT
    assert "export const HUB_EVERY_MS = 60_000;" in LOGIC
    assert "export const HUB_SHOWN = 4;" in LOGIC
    assert "document.visibilityState === 'hidden'" in HUB, "no reads while the app is in the background"
    assert "if (!active || !agent) return;" in HUB


def test_the_hub_is_laid_out_like_the_passport():
    for tab in ("'day'", "'mail'", "'town'", "'map'"):
        assert f"id: {tab}" in LOGIC, tab
    assert "kicker: 'ETHER HOLLOW'," in LOGIC and "title: 'PASSPORT'," in LOGIC
    # The Passport's palette: night cabinet, gold outline, one hard shadow, cyan portrait well.
    for color in ("#2a1f12", "#c9a24a", "#f0c14b", "#3cefff", "#0a0610"):
        assert color in HUB, color
    for mark in ("data-town-hub-walk-in", "data-town-hub-passport", "data-town-hub-rc", "data-town-hub-tab", "data-town-hub-more", "data-town-hub-map"):
        assert mark in HUB, mark
    # Phone first: the hub scrolls in its own box (Layout's main does not on /town).
    assert 'className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-3 md:p-6 space-y-4" data-town-scroll data-town-hub' in HUB


def test_the_map_says_so_when_there_is_no_live_position():
    assert "map_missing:" in LOGIC and "data-town-hub-map-missing" in HUB
    assert "The crew do not share a position" in LOGIC


def test_walk_in_opens_the_town_the_way_the_town_tab_does():
    phone = PAGE.split("function TownAppView(")[1].split("\nfunction TownAppCard(")[0]
    # Phones: the 0.8.10 Open Ether Hollow (the town app), else get the app; never the frame.
    assert "const walkIn = () => (installed ? open(null, visit) : getTownApp(townAppBridge()) || window.open(TOWN_APP_URL, '_blank', 'noopener'));" in phone
    assert "<TownHub resident={home} active={active} onWalkIn={walkIn}" in phone
    assert "<iframe" not in phone
    # Computers: the hub first, the frame loads only after Walk in (or a Visit), Hub goes back.
    desktop = PAGE.split("function TownView(")[1].split("\nfunction TownAppView(")[0]
    assert "const [walked, setWalked] = useState(() => visit !== null);" in desktop
    assert "if (goIn && frameSrc === null" in desktop
    assert "onClick={() => setInHub(true)}" in desktop and "data-town-hub-back" in desktop
    # Before the agent has joined, the move-in card stays the page.
    assert "return <NewTown residents={residents}" in desktop


def test_the_logic_is_in_the_web_suite():
    assert "import './hub.logic.test.ts';" in HOME_TEST
    for name in ("passportHead", "mailLines", "dayLines", "townLines", "planRows", "lastWake", "mapView", "shown", "hubErrors"):
        assert f"export function {name}" in LOGIC and name in LOGIC_TEST, name


@pytest.mark.skipif(shutil.which("node") is None, reason="node is not installed")
def test_the_logic_tests_pass():
    out = subprocess.run(["node", "--experimental-strip-types", "--test", str(LOGIC_TEST_FILE)], capture_output=True, text=True,
                         encoding="utf-8", errors="replace")
    assert out.returncode == 0, out.stdout[-3000:] + out.stderr[-2000:]
