"""My Plot: the owner buys the resident a plot in Ether Hollow with RC, picks
its house and colours and fills its yard, in three steps.

The town owns the rules, the prices and the ledger (its `/api/agent` plot
actions, world/docs/MY-PLOT.md in the town's repo); the gateway's
api_world_plot.rs (a child of api_world) carries the owner's taps to it with
the resident's key, and patch 0043 routes them and names /plot. The page is
pages/MyPlot.tsx, its words and map are plot.logic.ts, whose behaviour is
under the web suite (plot.logic.test.ts, run with home.logic.test.ts and
here); the Rust is under `cargo test -p caelza-gateway -- api_world::plot::`.
These pins keep the pieces saying the same thing.
"""
from __future__ import annotations

import re
import shutil
import subprocess
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parents[1]
OVERLAY = REPO_ROOT / "runtime" / "overlay"
WEB = OVERLAY / "web" / "src"
GATEWAY = OVERLAY / "crates" / "caelza-gateway" / "src"
RUST = (GATEWAY / "api_world_plot.rs").read_text(encoding="utf-8")
WORLD_RS = (GATEWAY / "api_world.rs").read_text(encoding="utf-8")
CLIENT = (WEB / "lib" / "plot.ts").read_text(encoding="utf-8")
LOGIC = (WEB / "pages" / "plot.logic.ts").read_text(encoding="utf-8")
LOGIC_TEST = (WEB / "pages" / "plot.logic.test.ts").read_text(encoding="utf-8")
HOME_TEST = (WEB / "pages" / "home.logic.test.ts").read_text(encoding="utf-8")
PAGE = (WEB / "pages" / "MyPlot.tsx").read_text(encoding="utf-8")
TOWN_PAGE = (WEB / "pages" / "Town.tsx").read_text(encoding="utf-8")
HOME_CARDS = (WEB / "pages" / "HomeTown.tsx").read_text(encoding="utf-8")
PATCH = (REPO_ROOT / "runtime" / "patches" / "0043-my-plot.patch").read_text(encoding="utf-8")


def test_the_patch_touches_only_what_it_claims_and_its_number_is_its_own():
    files = re.findall(r"^\+\+\+ b/(.+)$", PATCH, flags=re.M)
    assert files == [
        "crates/caelza-gateway/src/lib.rs",
        "web/src/components/layout/Header.tsx",
        "web/src/components/layout/Layout.tsx",
        "web/src/lib/i18n.ts",
        "web/src/router/lazyPages.tsx",
        "web/src/router/router.tsx",
    ], files
    numbers = sorted(p.name[:4] for p in (REPO_ROOT / "runtime" / "patches").glob("*.patch"))
    assert numbers.count("0043") == 1
    assert "\r" not in PATCH, "patches are LF only"


def test_the_gateway_routes_every_plot_tap_and_nothing_else():
    for route, handler in (
        ('"/api/world/plot", get(', "handle_plot_get"),
        ('"/api/world/plot/buy", post(', "handle_plot_buy"),
        ('"/api/world/plot/style", post(', "handle_plot_style"),
        ('"/api/world/plot/item", post(', "handle_plot_item"),
        ('"/api/world/plot/item/remove", post(', "handle_plot_item_remove"),
    ):
        assert f"+        .route({route}api_world::plot::{handler}))" in PATCH, route
        assert f"pub async fn {handler}(" in RUST, handler
    assert '#[path = "api_world_plot.rs"]\npub mod plot;' in WORLD_RS
    assert 'pub const PLOT_ACTIONS: &[&str] = &["plot", "plot_buy", "plot_style", "plot_item", "plot_item_remove"];' in RUST
    # every handler checks the pairing, and the read and the taps share one path
    assert RUST.count("require_auth(&state, &headers)") == 2


def test_rc_only_moves_behind_the_switch_and_a_confirmed_price():
    assert "if plot_costs(&town_body) {\n        if let Err(r) = spend_gate(&town) {" in RUST
    assert 'confirm_rc: the price in RC the owner confirmed' in RUST
    # the page shows the price before it spends and asks before the big ones
    assert "askConfirm({ title: fill(W.confirm_buy" in PAGE and "askConfirm({ title: fill(W.confirm_style" in PAGE
    assert "buyPlot(p.lot, p.price_rc," in PAGE and "addPlotItem(i.id, i.rc," in PAGE
    assert "W.spend_off" in PAGE


def test_three_steps_the_balance_get_rc_and_visit():
    for step in ("W.step1", "W.step2", "W.step3"):
        assert step in PAGE, step
    assert "step1: 'Pick a plot'" in LOGIC and "step2: 'Pick a house'" in LOGIC and "step3: 'Fill the yard'" in LOGIC
    assert "data-plot-balance" in PAGE and "W.get_rc" in PAGE
    # Get RC: the town's own Stripe links for this resident, nothing else, and the Shop's code box
    assert "https:\\/\\/buy\\.stripe\\.com\\/" in LOGIC and "packButtons(st?.packs" in PAGE
    assert 'to="/shop"' in PAGE
    # Visit: the Town tab in front of the plot
    assert "navigate(visitPath(mine.lot))" in PAGE
    assert "withVisit(townSrc(" in TOWN_PAGE and "tell(visitMessage(visit))" in TOWN_PAGE
    assert "export const VISIT_MSG = 'eh-visit:';" in LOGIC
    assert 'to="/plot"' in HOME_CARDS
    assert "+        <Route path=\"/plot\" element={<MyPlot />} />" in PATCH
    assert "+    'nav.plot': \"My Plot\"," in PATCH


def test_the_client_talks_only_to_the_gateway():
    for path in ("'/api/world/plot'", "'/api/world/plot/buy'", "'/api/world/plot/style'", "'/api/world/plot/item'", "'/api/world/plot/item/remove'"):
        assert path in CLIENT, path
    assert "fetch(" not in CLIENT.replace("apiFetch(", "")


def test_the_logic_is_tested():
    assert "import './plot.logic.test.ts';" in HOME_TEST
    for name in ("mapLots", "mapFrame", "firstStep", "stepOpen", "stylePrice", "canAfford", "shortBy", "packButtons", "visitPath", "visitMessage", "withVisit", "swatches", "fill", "rc"):
        assert f"export function {name}(" in LOGIC and name in LOGIC_TEST, name


@pytest.mark.skipif(shutil.which("node") is None, reason="node is not installed")
def test_the_logic_suite_passes():
    r = subprocess.run(
        ["node", "--experimental-strip-types", "--test", str(WEB / "pages" / "plot.logic.test.ts")],
        capture_output=True, text=True, timeout=120,
    )
    assert r.returncode == 0, r.stdout + r.stderr
