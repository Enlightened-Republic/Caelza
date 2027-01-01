"""The 3D Ether Hollow body: the town's own drawing, the Looks customizer, and
the look line saved with the agent. Overlay files plus patch 0076."""
from __future__ import annotations

import re
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
WEB = REPO / "runtime" / "overlay" / "web" / "src"
LOOKS = (WEB / "pages" / "Looks.tsx").read_text(encoding="utf-8")
LOOK = (WEB / "looks" / "Look.tsx").read_text(encoding="utf-8")
EDITOR = (WEB / "looks" / "TownBodyEditor.tsx").read_text(encoding="utf-8")
PATCH = (REPO / "runtime" / "patches" / "0076-town-bodies.patch").read_text(encoding="utf-8")
HOME = (WEB / "pages" / "Home.tsx").read_text(encoding="utf-8")


def test_the_looks_page_is_the_town_body_editor():
    assert "TownBodyEditor" in LOOKS
    assert "data-town-body" in EDITOR
    assert "townLine" in LOOKS and "sendTownLook" in LOOKS
    assert 'data-body={body ? "town" : "pixel"}' in LOOK
    assert "drawTown" in LOOK
    assert "size={148}" in HOME
    for name in ("features.js", "looks.js", "wear.js", "crew.js", "residents.js", "legends.js", "savage.js"):
        assert (WEB / "looks" / "town" / name).is_file(), name
    assert (WEB / "looks" / "booth.js").is_file()
    assert (REPO / "runtime" / "overlay" / "crates" / "caelza-tools" / "src" / "look_town.rs").is_file()


def test_patch_0076_adds_three_and_the_look_route():
    files = re.findall(r"^\+\+\+ b/(.+)$", PATCH, flags=re.M)
    assert "web/package.json" in files
    assert "web/package-lock.json" in files
    assert "crates/caelza-gateway/src/lib.rs" in files
    assert '"three": "0.187.0"' in PATCH
    assert "townBody.logic.test.ts" in PATCH and "townMenu.logic.test.ts" in PATCH
    assert "/api/world/look/body" in PATCH
    numbers = sorted(p.name[:4] for p in (REPO / "runtime" / "patches").glob("*.patch"))
    assert numbers.count("0076") == 1
    assert "0075" in numbers
