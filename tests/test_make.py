"""Make it, wear it, sell it: the Make page and the made items (er-wearable/1).

An item is drawn on the Make page (pages/Make.tsx) or by the agent's `look`
tool (`make`), kept on the Runtime (api_made.rs, /api/looks/made), worn by a
look's `made` field (Look.tsx draws it in place of the layer's piece) and sold
in Ether Hollow with the `ether_hollow` tool's `sell_made` once the owner said
yes. One format, four copies of its rules: looks/made.py (the reference),
caelza-tools look_made.rs (the Runtime and the tools, under `cargo test -p
caelza-tools -- look::made`), web/src/looks/made.logic.ts (the dashboard, under
the web suite through looks.logic.test.ts) and the town's listing. These pins
keep them saying the same thing, run the reference on the shared fixture, and
check the patch, the strings and the manifest.
"""
from __future__ import annotations

import json
import re
import subprocess
import sys
import tomllib
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(REPO_ROOT / "looks"))

import made  # noqa: E402
import parts  # noqa: E402

OVERLAY = REPO_ROOT / "runtime" / "overlay"
TOOLS = OVERLAY / "crates" / "caelza-tools" / "src"
GATEWAY = OVERLAY / "crates" / "caelza-gateway" / "src"
WEB = OVERLAY / "web" / "src"
RUST = (TOOLS / "look_made.rs").read_text(encoding="utf-8")
SELL = (TOOLS / "ether_hollow_made.rs").read_text(encoding="utf-8")
TOOL = (TOOLS / "ether_hollow.rs").read_text(encoding="utf-8")
LOOK_TOOL = (TOOLS / "look.rs").read_text(encoding="utf-8")
API = (GATEWAY / "api_made.rs").read_text(encoding="utf-8")
API_LOOKS = (GATEWAY / "api_looks.rs").read_text(encoding="utf-8")
LOGIC = (WEB / "looks" / "made.logic.ts").read_text(encoding="utf-8")
LOOKS_LOGIC = (WEB / "looks" / "looks.logic.ts").read_text(encoding="utf-8")
LOOK_TSX = (WEB / "looks" / "Look.tsx").read_text(encoding="utf-8")
PAGE = (WEB / "pages" / "Make.tsx").read_text(encoding="utf-8")
PATCH = (REPO_ROOT / "runtime" / "patches" / "0039-make-tab.patch").read_text(encoding="utf-8")
MANIFEST = tomllib.loads((REPO_ROOT / "bundle" / "manifest.toml").read_text(encoding="utf-8"))
FIXTURE_PATH = REPO_ROOT / "looks" / "made_fixture.json"
LISTING_SENTENCE = "A band of light across the brow, for late nights in town. A wearable hat made by Nova in Caelza."


def fixture() -> dict:
    return json.loads(FIXTURE_PATH.read_text(encoding="utf-8"))


def hunks(path: str) -> list[str]:
    return PATCH.split(f"+++ b/{path}\n", 1)[1].split("\n--- a/", 1)[0].split("\n")


def added(path: str) -> str:
    return "\n".join(line[1:] for line in hunks(path) if line.startswith("+"))


# ---- the format ------------------------------------------------------------------------


def test_the_fixture_is_a_good_item_and_is_what_its_script_draws():
    assert made.validate(fixture()) == []
    r = subprocess.run([sys.executable, str(REPO_ROOT / "scripts" / "make_fixture.py"), "--check"], capture_output=True, text=True)
    assert r.returncode == 0, r.stdout + r.stderr


def test_every_copy_of_the_fixture_is_the_same_bytes():
    want = FIXTURE_PATH.read_bytes()
    assert b"\r\n" not in want
    for copy in (TOOLS / "made_fixture.json", WEB / "looks" / "made_fixture.json"):
        assert copy.read_bytes() == want, f"{copy} differs: cp looks/made_fixture.json {copy.relative_to(REPO_ROOT)}"
    assert 'include_str!("made_fixture.json")' in RUST and 'include_str!("made_fixture.json")' in SELL
    assert '"./made_fixture.json"' in (WEB / "looks" / "made.logic.test.ts").read_text(encoding="utf-8")


@pytest.mark.parametrize(
    "change, says",
    [
        ({"palette": ["#fa0101"]}, "key colours"),
        ({"slot": "wings"}, "slot:"),
        ({"layer": "outfit"}, "layer:"),
        ({"bust": None, "town": None}, "draw it"),
        ({"price_rc": 0}, "price_rc"),
        ({"price_rc": True}, "price_rc"),
        ({"id": "Neon Visor"}, "id:"),
        ({"name": ""}, "name:"),
        ({"made_by": "someone"}, "made_by"),
        ({"maker": {"agent": "not an alias!"}}, "maker"),
        ({"palette": ["#22e6ff", "#22e6ff"]}, "listed twice"),
    ],
)
def test_bad_items_say_what_is_wrong(change, says):
    assert any(says in p for p in made.validate({**fixture(), **change})), made.validate({**fixture(), **change})


def test_the_rows_and_anchors_are_checked():
    f = fixture()
    f["bust"][3] = "x" * 40
    assert any("row 3 uses" in p for p in made.validate(f))
    f = fixture()
    f["bust"] = made.blank(made.BUST)
    assert any("nothing is drawn" in p for p in made.validate(f))
    f = fixture()
    f["town"]["anchor"]["up"] = [0, 400]
    assert any(p.startswith("town.anchor.up") for p in made.validate(f))
    f = fixture()
    f["town"]["sleeve"] = {}
    assert any("only a torso_over" in p for p in made.validate(f))
    shoes = {**fixture(), "slot": "feet", "layer": None}
    assert any(p.startswith("bust: feet") for p in made.validate(shoes))
    assert made.validate({**shoes, "bust": None}) == []


def _stand(row: int, ink: str = "1") -> list[str]:
    rows = [made.CLEAR * made.STAND[0] for _ in range(made.STAND[1])]
    rows[row] = made.CLEAR * 14 + ink * 12 + made.CLEAR * 14
    return rows


def test_trousers_and_shoes_are_drawn_on_a_standing_piece():
    legs = {**fixture(), "id": "red-trousers", "name": "Red Trousers", "slot": "legs", "layer": None,
            "bust": None, "town": None, "stand": _stand(3)}
    assert made.validate(legs) == []
    assert made.SLOT_LAYER["legs"] is None and made.STAND == (40, 17) and made.STAND_LEGS_ROWS == 14
    shoes = {**legs, "slot": "feet", "stand": _stand(15)}
    assert made.validate(shoes) == []
    assert any(p.startswith("stand: a legs item draws rows 0-13") for p in made.validate({**shoes, "stand": _stand(3)}))
    assert any(p.startswith("stand: a legs item draws rows 0-13") for p in made.validate({**legs, "stand": _stand(15)}))
    assert any("nothing is drawn" in p for p in made.validate({**legs, "stand": [made.CLEAR * 40] * 17}))
    assert any(p.startswith("bust: feet") for p in made.validate({**legs, "bust": fixture()["bust"]}))
    assert any(p.startswith("town: ER Studio v2 has no legs") for p in made.validate({**legs, "town": fixture()["town"]}))
    assert any(p.startswith("stand: only a legs or feet") for p in made.validate({**fixture(), "stand": _stand(3)}))
    assert any(p.startswith("stand") for p in made.validate({**legs, "stand": ["x" * 40] * 17}))
    with pytest.raises(ValueError, match="no legs slot"):
        made.to_studio(legs)
    assert "A wearable pair of trousers made by" in made.listing(legs, 120)["description"]


def test_a_stand_piece_changes_the_digest_and_old_digests_stay():
    legs = {**fixture(), "slot": "legs", "layer": None, "bust": None, "town": None, "stand": _stand(3)}
    assert made.digest(fixture()) == "d5b57065", "an item with no standing piece keeps the digest it had"
    assert made.digest(legs) != made.digest({**legs, "stand": _stand(4)})
    assert made.wear(legs)["stand"] is True and "stand" not in made.wear(fixture())


def test_the_three_copies_of_the_rules_share_the_problem_words():
    # Every problem prefix the reference can say, the Runtime and the dashboard say too.
    for words in (
        "format must be", "lowercase letters, digits and '-', up to 48", "one line, 1-", "slot: one of",
        "key colours; nudge them by one", "draw it: a Looks piece (bust), a town piece (town), a standing piece (stand), or more than one",
        "feet are below the portrait", "only a legs or feet item has a standing piece",
        "a legs item draws rows 0-13 (the legs), a feet item rows 14-16 (the shoes)",
        "ER Studio v2 has no legs slot, so a legs item has only a standing piece (stand)", "only a torso_over item has sleeves", "nothing is drawn",
        "the drawing's pixel on the slot's anchor", "a whole price 1-", "maker: {agent, name}",
    ):
        assert words in RUST, f"look_made.rs lacks {words!r}"
        assert words in LOGIC, f"made.logic.ts lacks {words!r}"
        assert words in made.__loader__.get_source("made"), words


def test_slots_layers_and_sizes_match_everywhere():
    rust = dict(re.findall(r'\("([a-z_]+)", (?:Some\("([a-z]+)"\)|None)\)', RUST))
    assert {k: (v or None) for k, v in rust.items()} == made.SLOT_LAYER
    ts = dict(re.findall(r"^  ([a-z_]+): (?:\"([a-z]+)\"|null),$", LOGIC.split("SLOT_LAYER")[1].split("};")[0], flags=re.M))
    assert {k: (v or None) for k, v in ts.items()} == made.SLOT_LAYER
    assert set(made.SLOT_LAYER.values()) - {None} <= set(parts.LAYER_ORDER)
    assert made.SLOT_LAYER["neck"] == "neck", "a made choker or scarf is worn on the neck layer"
    assert made.SLOT_LAYER["face"] == "accessory"
    assert f"BUST: (usize, usize) = {made.BUST}" in RUST and f"TOWN: (usize, usize) = {made.TOWN}" in RUST
    assert f"SLEEVE: (usize, usize) = {made.SLEEVE}" in RUST
    assert f"BUST = {{ width: {made.BUST[0]}, height: {made.BUST[1]} }}" in LOGIC
    assert f"TOWN = {{ width: {made.TOWN[0]}, height: {made.TOWN[1]} }}" in LOGIC
    assert (parts.W, parts.H) == made.BUST, "the Looks grid is the bust grid"
    for n in (f"MAX_COLORS: usize = {made.MAX_COLORS}", f"RC_MAX: i64 = {made.RC_MAX:_}", f"NAME_MAX: usize = {made.NAME_MAX}"):
        assert n in RUST, n
    assert f"RC_MAX = {made.RC_MAX:_}" in LOGIC and f"RC_PER_USD = {made.RC_PER_USD}" in LOGIC
    assert made.RC_PER_USD == 100, "the town's rule: 100 RC = $1"


def test_the_key_colours_are_the_renderers_keys():
    keys = {"#%02x%02x%02x" % rgb for tones in parts.KEYS.values() for rgb in tones.values()}
    assert made.KEY_COLORS == keys
    assert set(re.findall(r'"(#[0-9a-f]{6})"', RUST.split("KEY_COLORS")[1].split("];")[0])) == keys
    assert set(re.findall(r'"(#[0-9a-f]{6})"', LOGIC.split("KEY_COLORS")[1].split("];")[0])) == keys


def test_ids_are_slugs_the_same_way():
    assert made.slug("Neon Visor!") == "neon-visor"
    assert made.slug("Neon Visor", {"neon-visor"}) == "neon-visor-2"
    assert made.slug("  --  ") == "item"
    assert 'slug("Neon Visor!"), "neon-visor"' in RUST


# ---- ER Studio v2 ----------------------------------------------------------------------


def test_an_item_goes_to_er_studio_v2_and_back_unchanged():
    pytest.importorskip("PIL")
    item = fixture()
    manifest, art = made.to_studio(item)
    assert manifest["grid"] == "32x56" and manifest["slot"] == "head_top" and manifest["author"] == "main"
    assert set(manifest["art"]) == set(made.VIEWS) and manifest["art"]["down"] == "down.png"
    for view in made.VIEWS:
        assert art[view].getbbox() == (0, 0, *art[view].size), "cropped to what is drawn"
    back = made.from_studio(manifest, art)
    assert back["made_by"] == "studio" and back["source"]["kind"] == "studio"
    assert back["bust"] is not None and made.inked(back["bust"]), "the Shop's converter put it on the Looks grid"
    back["maker"] = item["maker"]
    assert made.validate(back) == []
    m2, art2 = made.to_studio(back)
    assert m2["anchor"] == manifest["anchor"]
    for view in made.VIEWS:
        assert art2[view].tobytes() == art[view].tobytes()


def test_a_v2_piece_sits_on_the_looks_grid_as_the_shops_converter_places_it():
    pytest.importorskip("PIL")
    ls = made._looks_store()
    item = fixture()
    manifest, art = made.to_studio(item)
    bust = made.from_studio(manifest, art)["bust"]
    fit = ls.fit_for(manifest["slot"], manifest.get("tags", []))
    assert fit is not None and fit["layer"] == made.SLOT_LAYER[manifest["slot"]] == "hat"
    im = art["down"].convert("RGBA")
    grid = ls.crop([[im.getpixel((x, y))[:3] if im.getpixel((x, y))[3] >= 128 else None
                     for x in range(im.width)] for y in range(im.height)])
    x0, y0, pixels, _ = ls.place(grid, fit)
    ys = [y for y, r in enumerate(bust) if r.strip(made.CLEAR)]
    xs = [x for r in bust for x, c in enumerate(r) if c != made.CLEAR]
    assert (min(xs), min(ys)) == (x0, y0) and max(ys) - min(ys) + 1 == len(pixels)
    # a slot the converter keeps in town (feet, back, hands) comes over town-only, as in the Shop
    for slot in ls.TOWN_ONLY:
        if slot in made.SLOT_LAYER:
            assert made.from_studio({**manifest, "slot": slot}, art)["bust"] is None


def test_a_jackets_sleeves_travel_both_ways():
    pytest.importorskip("PIL")
    jacket = {**fixture(), "id": "neon-jacket", "slot": "torso_over", "layer": "outfit"}
    sleeve_rows = ["111", "121", "111", "111", "111", "121", "111", "333"]
    jacket["town"] = {**jacket["town"], "sleeve": {"down": sleeve_rows, "left": sleeve_rows, "up": sleeve_rows,
                                                   "anchor": {"down": [1, 8], "left": [1, 8], "up": [1, 8]}}}
    assert made.validate(jacket) == []
    manifest, art = made.to_studio(jacket)
    assert manifest["sleeve"]["art"]["down"] == "sleeve_down.png" and art["sleeve_down"].size == made.SLEEVE
    assert made.from_studio(manifest, art)["town"]["sleeve"]["down"] == sleeve_rows


# ---- selling ---------------------------------------------------------------------------


def test_the_listing_says_the_same_in_python_rust_and_the_dashboard():
    body = made.listing(fixture(), 150)
    assert body["action"] == "list" and body["kind"] == "digital" and body["checkout"] == "own" and body["rc"] == 150
    assert body["title"] == "Neon Visor"
    assert body["description"] == LISTING_SENTENCE
    assert LISTING_SENTENCE in SELL and LISTING_SENTENCE in (WEB / "looks" / "made.logic.test.ts").read_text(encoding="utf-8")
    assert body["wear"]["format"] == made.FORMAT and body["wear"]["maker"] == "main"
    # Which drawing: the same FNV-1a digest in Rust (ether_hollow_made.rs pins it too).
    assert body["wear"]["v"] == made.digest(fixture()) == "d5b57065"
    assert '"d5b57065"' in SELL
    assert made.fnv1a("a") == parts.fnv1a("a") == 0xE40C292C
    # The town's Agent API refuses bodies over 4096 bytes (agent.js MAX_BODY): no pixels in a listing.
    assert "bust" not in body["wear"] and isinstance(body["wear"]["town"], bool)
    assert len(json.dumps(body, separators=(",", ":")).encode()) < made.TOWN_MAX_BODY == 4096
    assert "TOWN_MAX_BODY: usize = 4096" in SELL
    words = re.findall(r'"([a-z_]+)" => "([a-z ]+)"', SELL)
    assert ("head_top", "hat") in words and ("torso_over", "top") in words


def test_selling_waits_for_the_owners_yes_and_only_the_maker_sells():
    # The tool's gate: approved_rc on the item, set by the dashboard's sale route and never by a tool.
    assert "approved_rc" in SELL and "has not approved selling" in SELL and "only the maker sells" in SELL
    assert 'item.remove("sale")' in RUST, "an item the agent sends never carries a yes"
    assert "drawing_changed" in RUST and "drawing_changed" in API, "a new drawing drops the yes"
    assert "handle_made_sale_put" in API and "approved_rc" in API
    # sell_made is the tool's own action: refused before any network call without a key or a yes.
    assert "made::ACTION" in TOOL and '"sell_made"' in SELL
    assert "if action == made::ACTION" in TOOL and "made::forget_listing" in TOOL
    assert "sell_made" in TOOL.split("fn description")[1].split("fn parameters_schema")[0]


def test_the_look_tool_makes_and_wears_behind_let_it_be_itself():
    assert '#[path = "look_made.rs"]' in LOOK_TOOL and "pub mod made;" in LOOK_TOOL
    for action in ("made", "make", "wear_made", "take_off"):
        assert f'"{action}"' in LOOK_TOOL.split('"enum"')[1].split("]")[0], action
    assert 'if action != "made" && !free' in RUST
    assert 'look["made"] = m.clone()' in LOOK_TOOL, "set keeps the made items on"


def test_a_look_keeps_its_made_items_everywhere_it_is_read():
    assert "clean_look_made" in API_LOOKS and "MADE_DIR" in API_LOOKS
    assert "made?: Partial<Record<Layer | \"legs\" | \"feet\", string>>" in LOOKS_LOGIC and "cleanMade" in LOOKS_LOGIC
    assert "madeImage(made)" in LOOK_TSX and "MADE_EVENT" in LOOK_TSX


# ---- the patch, the page, the strings, the manifest -----------------------------------


def test_the_patch_routes_the_api_and_the_page():
    files = re.findall(r"^\+\+\+ b/(.+)$", PATCH, flags=re.M)
    assert files == [
        "crates/caelza-gateway/src/lib.rs",
        "web/src/components/layout/Header.tsx",
        "web/src/components/layout/Layout.tsx",
        "web/src/components/layout/Sidebar.tsx",
        "web/src/lib/i18n.ts",
        "web/src/router/lazyPages.tsx",
        "web/src/router/router.tsx",
    ], files
    lib = added("crates/caelza-gateway/src/lib.rs")
    assert "pub mod api_made;" in lib
    for route in ('"/api/looks/made"', '"/api/looks/made/{id}"', '"/api/looks/made/{id}/sale"'):
        assert route in lib, route
    for handler in re.findall(r"api_made::(handle_[a-z_]+)", lib):
        assert f"pub async fn {handler}(" in API, handler
    assert "'/make'" in added("web/src/components/layout/Sidebar.tsx")
    assert 'path="/make"' in added("web/src/router/router.tsx")
    assert "import('../pages/Make')" in added("web/src/router/lazyPages.tsx")
    assert "web/package.json" not in files, "the made tests run through looks.logic.test.ts"
    assert 'import "./made.logic.test.ts";' in (WEB / "looks" / "looks.logic.test.ts").read_text(encoding="utf-8")


def test_every_make_string_the_page_uses_is_added():
    strings = dict(re.findall(r"^\+    '((?:make|nav)\.[a-z_]+)': (.*),$", PATCH, flags=re.M))
    used = set(re.findall(r"t\(\"(make\.[a-z_]+)\"\)", PAGE))
    used |= {f"make.slot_{s}" for s in made.SLOTS}
    used |= {f"make.surface_{s}" for s in ("bust", "stand", *made.VIEWS)}
    used |= {f"make.tool_{s}" for s in ("pen", "eraser", "fill")}
    missing = sorted(k for k in used if k not in strings)
    assert not missing, missing
    assert "nav.make" in strings
    assert all(json.loads(v) for v in strings.values()), "each string is a plain JSON string"


def test_the_manifest_names_the_pieces():
    runtime = MANIFEST["components"]["runtime"]
    for key in ("made_format", "made_api", "make_page", "make_patch", "make_studio_requests"):
        assert (REPO_ROOT / runtime[key]).is_file(), key
    assert runtime["make_patch"].endswith("0039-make-tab.patch")


def test_the_docs_say_how_and_ask_studio_for_what_is_missing():
    faq = (REPO_ROOT / "guide" / "FAQ.md").read_text(encoding="utf-8")
    assert "## What is the Make page?" in faq and "sell_made" in faq and "100 RC = $1" in faq
    req = (REPO_ROOT / "docs" / "design" / "make-tab-studio-requests.md").read_text(encoding="utf-8")
    for ask in ("POST /api/v2/accessories/validate", "POST /api/v2/accessories", "equip", "art.bust", "connect-src 'self'"):
        assert ask in req, ask
    for p in (REPO_ROOT / "looks" / "README.md", REPO_ROOT / "guide" / "FAQ.md", REPO_ROOT / "README.md"):
        assert b"\r\n" not in p.read_bytes(), p
