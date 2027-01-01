"""The Cat Crew: Gion's four PNGtuber cats as customizable look pieces, sold in RC.

Gamer Cat, Knight Cat, Cowboy Cat and Chef Cat (looks/parts.py "the Cat Crew"): each a pack of a cat
head (the fur is the `skin` key, so any fur colour) and that cat's costume on the other layers, plus a
bundle that opens all four. These tests pin the catalog entries, that the pieces recolour and mix,
that a signed unlock code works for each pack, the bundle's rule in the Runtime and on the dashboard,
and that the design doc says what the town must do. `looks.py check` keeps the PNGs current.
"""
from __future__ import annotations

import itertools
import json
import re
import sys
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parents[1]
CATALOG = json.loads((REPO_ROOT / "looks" / "catalog.json").read_text(encoding="utf-8"))
sys.path.insert(0, str(REPO_ROOT / "looks"))
sys.path.insert(0, str(REPO_ROOT / "scripts"))
import parts as lib  # noqa: E402
import unlock_codes as uc  # noqa: E402

DESIGN = (REPO_ROOT / "docs" / "design" / "cat-crew-looks.md").read_text(encoding="utf-8")
LOOK_RS = (REPO_ROOT / "runtime" / "overlay" / "crates" / "caelza-tools" / "src" / "look.rs").read_text(encoding="utf-8")
LOGIC_TS = (REPO_ROOT / "runtime" / "overlay" / "web" / "src" / "looks" / "looks.logic.ts").read_text(encoding="utf-8")
SHOP_TSX = (REPO_ROOT / "runtime" / "overlay" / "web" / "src" / "pages" / "Shop.tsx").read_text(encoding="utf-8")

CATS = ("gamer", "knight", "cowboy", "chef")
def pixels(im) -> list:
    return list(im.get_flattened_data()) if hasattr(im, "get_flattened_data") else list(im.getdata())


PACKS = {p["id"]: p for p in CATALOG["packs"]}
STORE = CATALOG["stores"]["cat-crew"]
PRICE = 500
BUNDLE = 1750


def parts_of(pack: str) -> list[dict]:
    return [p for p in CATALOG["parts"] if p["pack"] == pack]


def test_the_shelf_is_four_cats_and_a_bundle_by_gion_in_rc():
    assert STORE["rarity"] == "rare" and "Rare Collection" in STORE["name"]
    assert STORE["maker"] == "gion" and STORE["bay"] == "bay_gion_cats", "its own bay: the clothing shelf's sync never touches it"
    shelf = [p["id"] for p in CATALOG["packs"] if p.get("store") == "cat-crew"]
    assert shelf == [f"eh_cat_{c}" for c in CATS] + ["eh_cat_crew"]
    for pid in shelf:
        p = PACKS[pid]
        assert p["maker"] == "gion" and p["unlock"] == "rc" and p["status"] == "available"
        assert p["town"] == {"bay": STORE["bay"], "item": pid[3:]}, "the town item is the pack without eh_"
        assert set(p["price"]) == {"rc"}, "RC only, as the clothing shelf"
        assert p["rarity"] == "rare" and p["blurb"].startswith("Rare."), "a rare collection, said in the data and in the words"
    assert [PACKS[f"eh_cat_{c}"]["price"] for c in CATS] == [{"rc": PRICE}] * 4
    assert PACKS["eh_cat_crew"]["price"] == {"rc": BUNDLE} and BUNDLE < PRICE * 4
    assert not re.search(r'"usd"|\$\d', json.dumps([PACKS[p] for p in shelf]))


def test_each_cat_is_a_recolourable_head_and_a_costume_on_the_other_layers():
    expected = {
        "gamer": {"body.cat_gamer", "hat.cat_gamer_ears", "accessory.cat_gamer_headset", "outfit.cat_gamer_hoodie", "neck.cat_gamer_pendant"},
        "knight": {"body.cat_knight", "hat.cat_knight_helm", "outfit.cat_knight_armor", "neck.cat_knight_gorget"},
        "cowboy": {"body.cat_cowboy", "hat.cat_cowboy_hat", "outfit.cat_cowboy_vest", "neck.cat_cowboy_bandana"},
        "chef": {"body.cat_chef", "hat.cat_chef_toque", "outfit.cat_chef_jacket", "neck.cat_chef_neckerchief"},
    }
    for cat, ids in expected.items():
        own = parts_of(f"eh_cat_{cat}")
        assert {p["id"] for p in own} == ids, cat
        head = next(p for p in own if p["layer"] == "body")
        assert head["slots"] == ["skin"], "the fur is the skin key"
        assert PACKS[f"eh_cat_{cat}"]["together"] is True
        # The catalog and parts.py agree on each piece (`looks.py check` pins the PNGs).
        for p in own:
            lp = lib.PARTS[p["id"]]
            assert (p["layer"], p["name"], p["pack"], tuple(p["slots"])) == (lp.layer, lp.name, lp.pack, lp.slots), p["id"]
    assert sum(len(parts_of(f"eh_cat_{c}")) for c in CATS) == 17 and not parts_of("eh_cat_crew")


def test_the_bundle_holds_the_four_and_check_refuses_a_bad_one():
    pytest.importorskip("PIL")
    import looks as cli

    crew = PACKS["eh_cat_crew"]
    assert crew["includes"] == [f"eh_cat_{c}" for c in CATS]
    assert cli.check(CATALOG) == []
    def broken(change) -> list[str]:
        cat = json.loads(json.dumps(CATALOG))
        change(next(p for p in cat["packs"] if p["id"] == "eh_cat_crew"), cat)
        return [x for x in cli.check(cat) if "eh_cat_crew" in x]

    assert any("costs less" in x for x in broken(lambda p, _c: p.update(price={"rc": PRICE * 4})))
    assert any("not a pack of its own" in x for x in broken(lambda p, _c: p.update(includes=["eh_cat_crew"])))
    assert any("not a pack of its own" in x for x in broken(lambda p, _c: p.update(includes=["eh_cat_gamer", "nope"])))
    assert any("each once" in x for x in broken(lambda p, _c: p.update(includes=["eh_cat_gamer", "eh_cat_gamer"])))
    assert any("not an RC item of the same store" in x for x in broken(lambda p, _c: p.update(includes=["eh_cat_gamer", "arcade"])))
    assert any("no parts of its own" in x for x in broken(lambda _p, c: c["parts"].append({"id": "hat.cat_gamer_ears", "layer": "hat", "name": "x", "pack": "eh_cat_crew", "slots": []})))


def test_a_cat_head_takes_any_fur_and_every_costume_piece_mixes_with_any_head():
    pytest.importorskip("PIL")
    base = {"backdrop": "backdrop.none", "body": "body.sprout", "outfit": "outfit.hoodie", "hair": "hair.none", "hat": "hat.none", "neck": "neck.none", "face": "face.round", "accessory": "accessory.none"}
    colours = {"skin": "#e0a98a", "hair": "#7b6bff", "outfit": "#1a1250", "accent": "#22e6ff", "eyes": "#22e6ff"}
    keys = {rgb for tones in lib.KEYS.values() for rgb in tones.values()}
    for cat in CATS:
        # Drawn in the key palette: the head holds the skin keys, nothing else recolourable but the skin.
        raw = {px[:3] for px in pixels(lib.render_part(f"body.cat_{cat}")) if px[3]}
        assert {lib.KEYS["skin"]["m"], lib.KEYS["skin"]["d"]} <= raw, f"{cat}: fur and its shade"
        assert (lib.KEYS["skin"]["l"] in raw) == (cat != "chef"), f"{cat}: a lit muzzle, but the Chef's is white"
        assert not raw & {rgb for slot in ("hair", "outfit", "accent", "eyes") for rgb in lib.KEYS[slot].values()}
        # Ears: opaque pixels above the head box (row 10) on both sides of the middle.
        head = lib.render_part(f"body.cat_{cat}")
        assert any(head.getpixel((x, y))[3] for y in range(4, 10) for x in range(11, 17)) and any(head.getpixel((x, y))[3] for y in range(4, 10) for x in range(23, 29)), f"{cat}: ears"
        # Any fur colour: a different colour changes the head, and no key colour survives.
        looks = {}
        for fur in ("#e0a98a", "#8c93a8", "#ff7a1a", "#2b1b4a"):
            im = lib.compose({**base, "body": f"body.cat_{cat}"}, "closed", {**colours, "skin": fur})
            px = {p[:3] for p in pixels(im) if p[3]}
            assert lib.ramp(fur)["m"] in px and not px & keys, (cat, fur)
            looks[fur] = im.tobytes()
        assert len(set(looks.values())) == 4
    # Every head with every cat's headgear, clothes and neck piece: they compose, and no two mixes are the same picture.
    heads = [f"body.cat_{c}" for c in CATS]
    costumes = [p["id"] for c in CATS for p in parts_of(f"eh_cat_{c}") if p["layer"] != "body"]
    seen = set()
    for head, piece in itertools.product(heads, costumes):
        layer = piece.split(".", 1)[0]
        im = lib.compose({**base, "body": head, layer: piece}, "open", colours)
        seen.add(im.tobytes())
    assert len(seen) == len(heads) * len(costumes)
    # And with a piece from the other shelves, and a whole mixed look: the Cowboy hat on the Chef head in the Knight's armour.
    mixed = lib.compose({**base, "body": "body.cat_chef", "hat": "hat.cat_cowboy_hat", "outfit": "outfit.cat_knight_armor", "neck": "neck.cat_gamer_pendant", "accessory": "accessory.shades"}, "closed", colours)
    assert mixed.size == (lib.W, lib.H)


def test_costume_pieces_stay_inside_the_grid_and_on_their_layer_zones():
    pytest.importorskip("PIL")
    for cat in CATS:
        for p in parts_of(f"eh_cat_{cat}"):
            im = lib.render_part(p["id"])
            box = im.getbbox()
            assert box is not None, f"{p['id']} draws something"
            x0, y0, x1, y1 = box
            assert x0 >= 0 and x1 <= lib.W and y0 >= 0 and y1 <= lib.H
            if p["layer"] == "hat":
                assert y1 <= 22, f"{p['id']}: headgear stays above the chin"
            elif p["layer"] == "outfit":
                assert y0 >= 29, f"{p['id']}: clothes start at the collar"
            elif p["layer"] == "neck":
                assert y0 >= 28 and y1 <= 40, f"{p['id']}: a neck piece sits on the neck and chest"
            elif p["layer"] == "body":
                assert y0 <= 5, f"{p['id']}: the ears reach row 4"


def test_a_signed_unlock_code_opens_each_cat_and_the_bundle_without_a_resident():
    seed = bytes(range(32))
    pk = uc.public_key(seed)
    for pid in (f"eh_cat_{c}" for c in CATS):
        code = uc.mint(seed, pid, "TEST2345")
        assert code.startswith(pid.upper() + "-TEST2345-")
        assert uc.check(code, pk) == (pid, "TEST2345")
        assert uc.check(code.replace(pid.upper(), "EH_CAT_CREW", 1), pk) is None, "a code is for its own pack"
    crew = uc.mint(seed, "eh_cat_crew", "TEST2345")
    assert uc.check(crew, pk) == ("eh_cat_crew", "TEST2345")
    assert all(uc.pack_ok(p["id"]) for p in CATALOG["packs"])


def test_the_runtime_and_the_dashboard_open_a_bundles_packs_by_the_same_rule():
    # looks.logic.ts ownedPacks / buyState and look.rs owned_packs: owned bundle -> owned packs it holds.
    assert "includes?: string[];" in LOGIC_TS and "for (const id of pack.includes) owned.add(id);" in LOGIC_TS
    assert "!p.town_only && !p.includes" in LOGIC_TS, "Looks lists the cats, not the empty bundle"
    assert "bundle.includes?.includes(pack.id)" in LOGIC_TS
    assert "owned.extend(pack.includes.iter().cloned());" in LOOK_RS and "includes: p[\"includes\"]" in LOOK_RS
    assert "buyState(pack, wardrobe, buyer, catalog)" in SHOP_TSX
    assert 'gridColumn: "span 2"' in SHOP_TSX


def test_the_design_doc_says_what_the_town_must_do_and_what_hailey_decides():
    for needed in ("cat_gamer", "cat_knight", "cat_cowboy", "cat_chef", "cat_crew", "bay_gion_cats", "cat_crew_items.json",
                   "sync_town.mjs", "500 RC", "1,750 RC", "Open decisions", "eh_cat_crew", "unlock", "contact sheet"):
        assert needed in DESIGN, needed
    assert (REPO_ROOT / "docs" / "design" / "screens" / "cat-crew-contact-sheet.png").is_file()
