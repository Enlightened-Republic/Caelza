"""The neck: a layer of its own, so a choker or a scarf is worn with shades.

The layer sits between the outfit and the accessory: the first detail layer,
drawn over the collar and any hair past the chin, under the face and the
accessory. Every default wears a bare neck and is dealt as it was before the
neck existed; a look saved before it keeps working (no neck is a bare one,
a choker or a scarf saved as the accessory moves onto the neck and looks
exactly as it did). The rule is written three times (looks/parts.py,
web/src/looks/looks.logic.ts, crates/caelza-tools/src/look.rs) and pinned
here; the gateway (api_looks.rs) takes a look without a neck; patch 0040 adds
the Looks page's tab name.
"""
from __future__ import annotations

import json
import sys
import tomllib
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parents[1]
OVERLAY = REPO_ROOT / "runtime" / "overlay"
LOGIC = (OVERLAY / "web" / "src" / "looks" / "looks.logic.ts").read_text(encoding="utf-8")
BUDDY = (OVERLAY / "web" / "src" / "lib" / "buddy.logic.ts").read_text(encoding="utf-8")
LOOK_RS = (OVERLAY / "crates" / "caelza-tools" / "src" / "look.rs").read_text(encoding="utf-8")
API_RS = (OVERLAY / "crates" / "caelza-gateway" / "src" / "api_looks.rs").read_text(encoding="utf-8")
PATCH = (REPO_ROOT / "runtime" / "patches" / "0040-looks-neck.patch").read_text(encoding="utf-8")
PARTS_DIR = OVERLAY / "web" / "public" / "looks" / "parts"
MANIFEST = tomllib.loads((REPO_ROOT / "bundle" / "manifest.toml").read_text(encoding="utf-8"))

sys.path.insert(0, str(REPO_ROOT / "looks"))
sys.path.insert(0, str(REPO_ROOT / "scripts"))
import parts as lib  # noqa: E402
import looks_store as store  # noqa: E402

catalog = lib.load_catalog(REPO_ROOT / "looks" / "catalog.json")

#: The deals made before the neck layer existed (looks/parts.py at #102), which must not change.
BEFORE_THE_NECK = {
    "main": {"backdrop": "backdrop.none", "body": "body.sprout", "outfit": "outfit.jacket", "hair": "hair.bob",
             "hat": "hat.none", "face": "face.happy", "accessory": "accessory.blush"},
    "niba": {"backdrop": "backdrop.space", "body": "body.sprout", "outfit": "outfit.tee", "hair": "hair.spikes",
             "hat": "hat.halo", "face": "face.dot", "accessory": "accessory.visor"},
}


def test_the_neck_is_the_first_detail_layer_between_the_outfit_and_the_accessory():
    order = lib.LAYER_ORDER
    assert order.index("outfit") < order.index("neck") < order.index("accessory")
    assert dict(lib.LAYERS)["neck"] == "detail", "unoutlined, over the silhouette"
    assert order.index("neck") < order.index("face"), "under the face and the accessory"
    assert catalog["layers"] == order
    assert '"hat", "neck", "face", "accessory"]' in LOGIC and "neck: \"detail\"," in LOGIC
    assert 'pub const LAYERS: [&str; 8] = ["backdrop", "body", "outfit", "hair", "hat", "neck", "face", "accessory"];' in LOOK_RS
    assert 'pub const LAYERS: [&str; 8] = ["backdrop", "body", "outfit", "hair", "hat", "neck", "face", "accessory"];' in API_RS


def test_every_default_wears_a_bare_neck_and_is_dealt_as_before():
    assert lib.PARTS[lib.NECK_NONE].pack == "starter" and lib.PARTS[lib.NECK_NONE].layer == "neck"
    assert list(lib.DEALT) == [layer for layer in lib.LAYER_ORDER if layer != "neck"]
    for alias, before in BEFORE_THE_NECK.items():
        look = lib.default_look(alias, catalog)
        assert look["parts"] == {**before, "neck": lib.NECK_NONE}, alias
        assert list(look["parts"]) == lib.LAYER_ORDER
    assert lib.CAEL_LOOK["parts"]["neck"] == lib.NECK_NONE == catalog["cael"]["parts"]["neck"]
    # The same deal on the dashboard and in the agent's tool: over DEALT, the neck set apart.
    assert 'export const DEALT: readonly Layer[] = ["backdrop", "body", "outfit", "hair", "hat", "face", "accessory"];' in LOGIC
    assert "DEALT.forEach((layer, i) =>" in LOGIC and "for (i, layer) in DEALT.iter().enumerate()" in LOOK_RS


def test_the_choker_and_the_scarf_are_neck_pieces_and_the_shades_stay_an_accessory():
    layer = {p["id"]: p["layer"] for p in catalog["parts"]}
    assert layer["neck.eh_spiked_choker"] == layer["neck.eh_cable_scarf"] == "neck"
    assert layer["accessory.eh_wayfarer_shades"] == "accessory"
    assert "accessory.eh_spiked_choker" not in layer and "accessory.eh_cable_scarf" not in layer
    assert store.FIT["neck"]["layer"] == "neck" and store.FIT["face"]["layer"] == "accessory"
    shelf = json.loads((REPO_ROOT / "looks" / "store" / "ether-hollow.json").read_text(encoding="utf-8"))
    by = {it["id"]: it for it in shelf["items"]}
    assert by["spiked-choker"]["part"] == "neck.eh_spiked_choker" and by["cable-scarf"]["part"] == "neck.eh_cable_scarf"
    # The exports moved with them: nothing serves the old accessory PNGs.
    assert (PARTS_DIR / "neck" / "eh_spiked_choker.png").is_file() and (PARTS_DIR / "neck" / "none.png").is_file()
    assert not (PARTS_DIR / "accessory" / "eh_spiked_choker.png").exists()
    assert not (PARTS_DIR / "accessory" / "eh_cable_scarf.png").exists()


def test_a_look_from_before_the_neck_is_upgraded_the_same_way_everywhere():
    old = {"version": 1, "parts": dict(BEFORE_THE_NECK["main"]), "colors": {}}
    assert lib.upgrade_look(old)["parts"] == {**BEFORE_THE_NECK["main"], "neck": lib.NECK_NONE}
    old["parts"]["accessory"] = "accessory.eh_spiked_choker"
    up = lib.upgrade_look(old)["parts"]
    assert (up["neck"], up["accessory"]) == ("neck.eh_spiked_choker", "accessory.none")
    assert old["parts"]["accessory"] == "accessory.eh_spiked_choker", "the saved look itself is not changed"
    # A neck already worn stays; an accessory that never existed is not moved.
    kept = lib.upgrade_look({"parts": {"neck": "neck.eh_cable_scarf", "accessory": "accessory.eh_spiked_choker"}})["parts"]
    assert kept == {"neck": "neck.eh_cable_scarf", "accessory": "accessory.eh_spiked_choker"}
    assert lib.upgrade_look({"parts": {"accessory": "accessory.wings"}})["parts"] == {"accessory": "accessory.wings", "neck": lib.NECK_NONE}
    # The dashboard and the agent's tool carry the same rule; the gateway takes a look without a neck.
    assert "export function upgradeParts(" in LOGIC and "upgradeParts(r.parts as Record<string, unknown>, catalog)" in LOGIC
    assert "pub fn upgrade_parts(parts: &mut Map<String, Value>, catalog: &Catalog)" in LOOK_RS
    assert "upgrade_parts(parts, catalog);" in LOOK_RS, "the tool reads an old look.json upgraded"
    assert 'None if layer == "neck" => NECK_NONE,' in API_RS
    assert 'pub const NECK_NONE: &str = "neck.none";' in API_RS and 'pub const NECK_NONE: &str = "neck.none";' in LOOK_RS


def test_an_upgraded_choker_looks_exactly_as_it_did_and_takes_shades_too():
    pytest.importorskip("PIL")
    base = dict(BEFORE_THE_NECK["main"], neck=lib.NECK_NONE)
    colors = {"skin": "#e0a98a", "hair": "#7b6bff", "outfit": "#1a1250", "accent": "#22e6ff", "eyes": "#22e6ff"}
    choker = lib.compose({**base, "neck": "neck.eh_spiked_choker"}, "closed", colors)
    shades = lib.compose({**base, "accessory": "accessory.eh_wayfarer_shades"}, "closed", colors)
    both = lib.compose({**base, "neck": "neck.eh_spiked_choker", "accessory": "accessory.eh_wayfarer_shades"}, "closed", colors)
    px, cpx, spx = both.load(), choker.load(), shades.load()
    # The neck's rows (y 28 on) come from the choker, the eyes' (y 15..21) from the shades: both are worn.
    assert all(px[x, y] == cpx[x, y] for x in range(lib.W) for y in range(28, lib.H))
    assert all(px[x, y] == spx[x, y] for x in range(lib.W) for y in range(15, 22))
    assert both.tobytes() not in (choker.tobytes(), shades.tobytes())
    # The avatar of a look saved before the neck, with the choker as its accessory, still shows the choker.
    old = {"version": 1, "parts": dict(BEFORE_THE_NECK["main"], accessory="accessory.eh_spiked_choker"), "colors": colors}
    assert lib.avatar(old, 44).tobytes() == lib.avatar({"version": 1, "parts": {**base, "neck": "neck.eh_spiked_choker", "accessory": "accessory.none"}, "colors": colors}, 44).tobytes()


def test_the_patch_adds_the_tab_name_only_and_the_manifest_names_it():
    touched = sorted({line.split()[1][2:] for line in PATCH.splitlines() if line.startswith("+++ b/")})
    assert touched == ["web/src/lib/i18n.ts"]
    added = [line for line in PATCH.splitlines() if line.startswith("+") and not line.startswith("+++")]
    assert added == ["+    'looks.layer_neck': \"Neck\","]
    assert MANIFEST["components"]["runtime"]["looks_neck_patch"] == "runtime/patches/0040-looks-neck.patch"
    # The agent's own picture of itself says what it wears at the neck.
    assert 'piece(catalog, look, "neck")' in BUDDY
    assert "neck, face, accessory" in LOOK_RS, "the look tool's description names the layer"
