"""The Ether Hollow clothing store in Caelza's Shop (patch 0036).

scripts/looks_store.py syncs the shelf: the town's clothing_items.json (ids,
names, prices in RC, pixel rows) and ER Studio v2's accessory catalog (a
checkout's renderer/accessories, or a running Forge's /api/v2/accessories)
become one pack per item in looks/catalog.json and the pieces in
looks/store/ether-hollow.json. These tests run the converter on a fixture
(a small town file and a v2 folder written here, with PNGs drawn from
rows), check the committed shelf against the rules (prices in RC only, the
pack names the town item, Gion is the maker), and pin the gateway's routes,
the patch, the strings and the manifest line. The town's own clothing file
is not in this repo, so the live sync is the converter's one command
(docs/design/looks-store-rc.md).
"""
from __future__ import annotations

import json
import re
import sys
import tomllib
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(REPO_ROOT / "scripts"))
sys.path.insert(0, str(REPO_ROOT / "looks"))
import looks_store as store  # noqa: E402
import parts as lib  # noqa: E402

CATALOG = json.loads((REPO_ROOT / "looks" / "catalog.json").read_text(encoding="utf-8"))
SHELF = json.loads((REPO_ROOT / "looks" / "store" / "ether-hollow.json").read_text(encoding="utf-8"))
OVERLAY = REPO_ROOT / "runtime" / "overlay"
LOOKS_RS = (OVERLAY / "crates" / "caelza-gateway" / "src" / "api_looks.rs").read_text(encoding="utf-8")
WORLD_RS = (OVERLAY / "crates" / "caelza-gateway" / "src" / "api_world.rs").read_text(encoding="utf-8")
SHOP = (OVERLAY / "web" / "src" / "pages" / "Shop.tsx").read_text(encoding="utf-8")
CLIENT = (OVERLAY / "web" / "src" / "looks" / "store.ts").read_text(encoding="utf-8")
PATCH = (REPO_ROOT / "runtime" / "patches" / "0036-looks-store-rc.patch").read_text(encoding="utf-8")
MANIFEST = tomllib.loads((REPO_ROOT / "bundle" / "manifest.toml").read_text(encoding="utf-8"))
DOC = (REPO_ROOT / "docs" / "design" / "looks-store-rc.md").read_text(encoding="utf-8")

#: A town shelf in the town file's shape: one of each kind of slot, and one item v2 has no art for.
TOWN = {
    "store": "Ether Hollow Clothing Store",
    "items": [
        {"id": "backwards-snapback", "name": "Backwards Snapback", "slot": "head_top", "vibe": "streetwear", "blurb": "Bill to the back.",
         "price_rc": 120, "palette": ["#f58a94", "#d9404f"], "rows": ["..aaaa..", ".abbbba.", "bbbbbbbb"]},
        {"id": "punk-mohawk", "name": "Liberty Spikes Mohawk", "slot": "head_top", "vibe": "punk", "blurb": "Pink.", "price_rc": 180,
         "tags": ["hair", "mohawk"], "palette": ["#ff4f9a"], "rows": ["..a..", ".aaa.", "aaaaa"]},
        {"id": "studded-leather-jacket", "name": "Studded Leather Jacket", "slot": "torso_over", "vibe": "punk", "blurb": "Studs.",
         "price_rc": 320, "palette": ["#352c4d", "#f0f2ff"], "rows": ["aabbaa", "aaaaaa", "aaaaaa", "aaaaaa"]},
        {"id": "spiked-choker", "name": "Spiked Choker", "slot": "neck", "vibe": "punk", "blurb": "Bite.", "price_rc": 90,
         "palette": ["#8a7ab8", "#fa0101"], "rows": ["aaaa", ".bb."]},
        {"id": "combat-boots", "name": "Cherry Combat Boots", "slot": "feet", "vibe": "punk", "blurb": "Stomp.", "price_rc": 240,
         "palette": ["#561a28"], "rows": ["aaa", "aaa"]},
        {"id": "pom-beanie", "name": "Pom Pom Beanie", "slot": "head_top", "vibe": "winter", "blurb": "Warm.", "price_rc": 130,
         "palette": ["#c9404f"], "rows": [".aa.", "aaaa"]},
    ],
}


def png_of(rows: list[str], palette: list[str]) -> bytes:
    from PIL import Image
    import io

    w, h = max(len(r) for r in rows), len(rows)
    im = Image.new("RGBA", (w + 4, h + 4), (0, 0, 0, 0))
    for y, r in enumerate(rows):
        for x, ch in enumerate(r):
            if ch != ".":
                im.putpixel((x + 2, y + 2), (*store.hex_rgb(palette[ord(ch) - 97]), 255))
    buf = io.BytesIO()
    im.save(buf, "PNG")
    return buf.getvalue()


@pytest.fixture()
def v2_checkout(tmp_path: Path) -> Path:
    """A v2 checkout's renderer/accessories: CATALOG.json and one folder per item, as batch 1 lays them out."""
    pytest.importorskip("PIL")
    acc = tmp_path / "ER-Studio-v2" / "renderer" / "accessories"
    acc.mkdir(parents=True)
    listed = []
    for it in TOWN["items"][:5]:
        price = 999 if it["id"] == "spiked-choker" else it["price_rc"]
        listed.append({"id": it["id"], "name": it["name"], "slot": it["slot"], "price_rc": price, "tags": it.get("tags", [])})
        d = acc / it["id"]
        d.mkdir()
        (d / "down.png").write_bytes(png_of(it["rows"], it["palette"]))
        (d / "manifest.json").write_text(json.dumps({"id": it["id"], "slot": it["slot"], "author": "gion", "grid": "32x56",
                                                    "art": {"down": "down.png"}}), encoding="utf-8")
    listed.append({"id": "test-flask", "name": "Test Flask", "slot": "hand_r", "price_rc": 10})
    (acc / "test-flask").mkdir()
    (acc / "CATALOG.json").write_text(json.dumps({"store": "Ether Hollow Clothing Store", "items": listed}), encoding="utf-8")
    return tmp_path / "ER-Studio-v2"


def test_the_converter_maps_v2_slots_to_caelza_layers_and_sells_at_the_towns_price(v2_checkout: Path):
    v2 = store.load_v2_dir(v2_checkout)
    assert set(v2) == {"backwards-snapback", "punk-mohawk", "studded-leather-jacket", "spiked-choker", "combat-boots", "test-flask"}
    shelf, report = store.convert(TOWN["items"], v2)
    by = {it["id"]: it for it in shelf["items"]}
    assert [it["pack"] for it in shelf["items"]] == ["eh_backwards_snapback", "eh_punk_mohawk", "eh_studded_leather_jacket", "eh_spiked_choker",
                                                      "eh_combat_boots", "eh_pom_beanie"], "the town's order, every town item"
    assert {k: by[k]["layer"] for k in by} == {"backwards-snapback": "hat", "punk-mohawk": "hair", "studded-leather-jacket": "outfit",
                                              "spiked-choker": "neck", "combat-boots": None, "pom-beanie": "hat"}
    assert by["spiked-choker"]["part"] == "neck.eh_spiked_choker", "v2's neck slot is Caelza's neck layer, worn with shades"
    assert by["combat-boots"]["town_only"] and by["combat-boots"]["preview"]["rows"], "feet: owned, worn in town, previewed"
    assert by["spiked-choker"]["price_rc"] == 90, "the town's price, not v2's 999"
    assert any("spiked-choker: v2 says 999 RC, the town 90 RC" in line for line in report)
    assert any("test-flask: in v2 but not on the town shelf" in line for line in report), "no town price: not sold"
    assert by["pom-beanie"]["art_from"] == "town:rows" and by["backwards-snapback"]["art_from"] == "v2:down"
    for it in shelf["items"]:
        assert it["maker"] == "gion" and it["town"] == {"bay": "bay_gion_clothing", "item": it["pack"][3:]}
    # The jacket is scaled to the torso (24 wide, from row 30, cut at the grid's bottom), centred.
    jacket = by["studded-leather-jacket"]
    assert (jacket["x"], jacket["y"], len(jacket["rows"][0])) == (8, 30, 24)
    assert jacket["y"] + len(jacket["rows"]) <= 44
    # The hat ends on the brim row (12), 22 wide over the 18-wide head.
    hat = by["backwards-snapback"]
    assert hat["y"] + len(hat["rows"]) - 1 == 12 and len(hat["rows"][0]) == 22 and hat["x"] == 9
    # A colour Caelza's renderer would swap (the skin key, 250,1,1) is moved off it, and said so.
    assert "#fa0101" not in by["spiked-choker"]["palette"] and "#fa0102" in by["spiked-choker"]["palette"]
    assert any("#fa0101 is a colour Caelza's renderer swaps" in line for line in report)


def test_a_caelza_grid_view_from_v2_is_used_as_drawn(v2_checkout: Path):
    from PIL import Image
    import io

    d = v2_checkout / "renderer" / "accessories" / "backwards-snapback"
    im = Image.new("RGBA", (40, 44), (0, 0, 0, 0))
    for x in range(10, 30):
        im.putpixel((x, 9), (200, 60, 70, 255))
    buf = io.BytesIO()
    im.save(buf, "PNG")
    (d / "caelza.png").write_bytes(buf.getvalue())
    man = json.loads((d / "manifest.json").read_text(encoding="utf-8"))
    man["art"]["caelza"] = "caelza.png"
    (d / "manifest.json").write_text(json.dumps(man), encoding="utf-8")
    shelf, _ = store.convert(TOWN["items"], store.load_v2_dir(v2_checkout))
    hat = next(it for it in shelf["items"] if it["id"] == "backwards-snapback")
    assert hat["art_from"] == "v2:caelza" and (hat["x"], hat["y"], len(hat["rows"])) == (0, 0, 44)
    assert hat["rows"][9] == "." * 10 + "a" * 20 + "." * 10


def test_a_running_forge_is_read_through_its_api(v2_checkout: Path):
    acc = v2_checkout / "renderer" / "accessories"
    listing = {"items": [{"id": "backwards-snapback", "slot": "head_top", "priceRc": 120, "tags": ["hat"],
                          "art": {"down": "/accessories-art/backwards-snapback/down.png"}}]}
    asked: list[str] = []

    def fetch(url: str) -> bytes:
        asked.append(url)
        if url.endswith("/api/v2/accessories?store=1"):
            return json.dumps(listing).encode()
        return (acc / "backwards-snapback" / "down.png").read_bytes()

    v2 = store.load_v2_api("http://127.0.0.1:3100/", fetch)
    assert asked == ["http://127.0.0.1:3100/api/v2/accessories?store=1", "http://127.0.0.1:3100/accessories-art/backwards-snapback/down.png"]
    shelf, _ = store.convert(TOWN["items"][:1], v2)
    assert shelf["items"][0]["art_from"] == "v2:down"


def test_sync_replaces_only_the_stores_block_and_is_the_same_twice(tmp_path: Path, v2_checkout: Path):
    town = tmp_path / "clothing_items.json"
    town.write_text(json.dumps(TOWN), encoding="utf-8")
    cat = tmp_path / "catalog.json"
    cat.write_text(json.dumps(CATALOG), encoding="utf-8")
    out = tmp_path / "store" / "ether-hollow.json"
    store.sync(town, store.load_v2_dir(v2_checkout), cat, out)
    first = (cat.read_text(encoding="utf-8"), out.read_text(encoding="utf-8"))
    merged = json.loads(first[0])
    assert [p["id"] for p in merged["packs"] if not p.get("store")] == ["starter", "cosmic", "arcade"], "the drawn packs stay, in order"
    assert [p["id"] for p in merged["packs"] if p.get("store") == "ether-hollow"] == [it["pack"] for it in json.loads(first[1])["items"]]
    # Another store's packs (the Cat Crew) are not the clothing store's: a sync leaves them and their parts alone, in their place.
    crew = [p for p in CATALOG["packs"] if p.get("store") == "cat-crew"]
    assert crew and [p for p in merged["packs"] if p.get("store") == "cat-crew"] == crew
    assert [p["id"] for p in merged["packs"]][-len(crew):] == [p["id"] for p in crew], "after the clothing shelf, as committed"
    assert [p for p in merged["parts"] if p["pack"].startswith("eh_cat_")] == [p for p in CATALOG["parts"] if p["pack"].startswith("eh_cat_")]
    assert not any(p["pack"] == "eh_studded_leather_jacket" and p["layer"] == "hat" for p in merged["parts"])
    assert {p["id"] for p in merged["parts"] if p["pack"].startswith("eh_") and not p["pack"].startswith("eh_cat_")} == {
        "hat.eh_backwards_snapback", "hair.eh_punk_mohawk", "outfit.eh_studded_leather_jacket", "neck.eh_spiked_choker", "hat.eh_pom_beanie"}
    store.sync(town, store.load_v2_dir(v2_checkout), cat, out)
    assert (cat.read_text(encoding="utf-8"), out.read_text(encoding="utf-8")) == first, "a second sync changes nothing"
    # An item the town drops leaves the Shop with it; a price the town changes changes here.
    less = dict(TOWN, items=[dict(TOWN["items"][0], price_rc=150)])
    town.write_text(json.dumps(less), encoding="utf-8")
    store.sync(town, None, cat, out)
    again = json.loads(cat.read_text(encoding="utf-8"))
    assert [(p["id"], p["price"]) for p in again["packs"] if p.get("store") == "ether-hollow"] == [("eh_backwards_snapback", {"rc": 150})]
    assert not any(p["pack"].startswith("eh_") and not p["pack"].startswith("eh_cat_") and p["pack"] != "eh_backwards_snapback" for p in again["parts"])
    assert [p for p in again["packs"] if p.get("store") == "cat-crew"] == crew, "the clothing shelf shrinking leaves the cats"


def test_the_committed_shelf_is_gions_sixteen_items_in_rc():
    items = SHELF["items"]
    assert len(items) == 16 and SHELF["maker"] == "gion" and SHELF["bay"] == "bay_gion_clothing"
    price = {it["id"]: it["price_rc"] for it in items}
    # The town's prices as clothing_items.json has them (batch 1 and the winter four).
    assert price == {
        "backwards-snapback": 120, "punk-mohawk": 180, "bucket-hat-90s": 140, "studded-leather-jacket": 320, "varsity-bomber": 300,
        "grunge-flannel": 200, "graphic-hoodie": 260, "spiked-choker": 90, "wayfarer-shades": 110, "chunky-hightops": 220,
        "combat-boots": 240, "mint-backpack": 180, "pom-beanie": 130, "cable-scarf": 110, "ugly-sweater": 280, "snow-boots": 230,
    }
    packs = {p["id"]: p for p in CATALOG["packs"] if p.get("store") == "ether-hollow"}
    assert list(packs) == [it["pack"] for it in items], "the catalog's store block is the shelf, in order"
    for it in items:
        p = packs[it["pack"]]
        assert p["price"] == {"rc": it["price_rc"]} and p["unlock"] == "rc" and p["maker"] == "gion", p
        assert p.get("town_only", False) == bool(it.get("town_only"))
    assert sorted(it["id"] for it in items if it.get("town_only")) == ["chunky-hightops", "combat-boots", "mint-backpack", "snow-boots"]
    # No real-money price anywhere in the store.
    assert not re.search(r'"usd"|\$\d', json.dumps(SHELF) + json.dumps(list(packs.values())))
    for it in items:
        if it.get("part"):
            assert lib.PARTS[it["part"]].pack == it["pack"] and lib.PARTS[it["part"]].palette, it["part"]


def test_the_gateway_buys_in_town_through_the_towns_own_buy_behind_the_spending_switch():
    body = WORLD_RS.split("pub async fn handle_wardrobe_buy", 1)[1].split("pub async fn handle_wardrobe_town", 1)[0]
    assert "spend_gate(&town)" in body, "nothing costs RC without the switch"
    order = [body.index(s) for s in ('"action": "me"', '"action": "item"', "Some(price) if price == confirmed", '"action": "move"', '"action": "buy"')]
    assert order == sorted(order), "the bag first, then the town's price against the confirmed one, then walk and buy"
    assert '"order_id": item.order_id()' in body, "one order id per item: a retry is never a second charge"
    assert "StatusCode::CONFLICT" in body and "price_rc" in body
    town = WORLD_RS.split("pub async fn handle_wardrobe_town", 1)[1].split("#[cfg(test)]", 1)[0]
    assert "spend_gate" not in town and "town.key.is_none()" in town, "reading the bag costs nothing"
    assert 'format!("{}_{}", self.maker, self.item)' in LOOKS_RS, "the bag id is api/agent.js buy's <maker>_<item>"
    assert 'format!("cz_{}", self.pack)' in LOOKS_RS
    assert 'pub(crate) const STORE_PACK_PREFIX: &str = "eh_";' in LOOKS_RS
    assert "/api/looks/wardrobe/buy" in CLIENT and "/api/looks/wardrobe/town" in CLIENT and "confirm_rc" in CLIENT
    assert "setConfirming(pack.id)" in SHOP and "buyStoreItem(pack, price)" in SHOP, "a first tap asks, the second pays"


def test_the_patch_routes_the_store_and_adds_every_string_the_shop_uses():
    files = re.findall(r"^\+\+\+ b/(.+)$", PATCH, flags=re.M)
    assert files == ["crates/caelza-gateway/src/lib.rs", "web/src/lib/i18n.ts"], files
    assert '.route("/api/looks/wardrobe/buy", post(api_world::handle_wardrobe_buy))' in PATCH
    assert '.route("/api/looks/wardrobe/town", post(api_world::handle_wardrobe_town))' in PATCH
    strings = dict(re.findall(r"^\+    '(shop\.store_[a-z_]+)': (.*),$", PATCH, flags=re.M))
    used = set(re.findall(r't\("(shop\.store_[a-z_]+)"\)', SHOP))
    assert used and not sorted(used - set(strings)), sorted(used - set(strings))
    assert not re.search(r"\$\d|USD|dollar", " ".join(strings.values()), flags=re.I), "RC only"
    patch = MANIFEST["components"]["runtime"]["looks_store_patch"]
    assert (REPO_ROOT / patch).is_file() and patch.endswith("0036-looks-store-rc.patch")
    assert MANIFEST["components"]["runtime"]["looks_store"] == "scripts/looks_store.py"


def test_the_design_doc_says_what_the_town_must_do_and_what_gion_exports():
    for needed in ("bay_gion_clothing", "sync_town.mjs", "order_id", "rc.js", "visitor_rollup", "Refunds", "caelza.png", "| `feet`"):
        assert needed in DOC, needed
