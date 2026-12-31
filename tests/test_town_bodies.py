"""An agent is drawn here as it is in Ether Hollow, by the town's own code.

`scripts/town_body.py` copies the drawing and the list of choices; the dashboard draws with it
(looks/booth.js) and the Runtime reads the list as JSON (caelza-tools look_town.rs). These pins keep
the copies one thing and the two halves on the same rules.
"""
from __future__ import annotations

import json
import re
import shutil
from pathlib import Path

import pytest

from scripts import town_body

ROOT = Path(__file__).resolve().parents[1]
WEB = ROOT / "runtime/overlay/web/src"
CRATES = ROOT / "runtime/overlay/crates"
PATCH = (ROOT / "runtime/patches/0075-town-bodies.patch").read_text(encoding="utf-8")
FEATURES = json.loads(town_body.RUST.read_text(encoding="utf-8"))


def test_the_copied_drawing_is_whole_and_asks_for_nothing_else():
    names = {f"{n}.js" for n in town_body.DRAWING} | {"features.js"}
    assert {p.name for p in town_body.OUT.glob("*.js")} == names
    for name in names:
        text = (town_body.OUT / name).read_text(encoding="utf-8")
        assert text.startswith(town_body.NOTE), name
        imports = set(re.findall(r"^import .*?from '([^']+)'", text, flags=re.M))
        assert imports <= {"three"} | {f"./{n}" for n in names}, (name, imports)
        # Drawing only: it never reaches for the network, storage or the page around it.
        assert not re.search(r"\b(fetch|XMLHttpRequest|localStorage|eval|importScripts|innerHTML)\b", text), name


@pytest.mark.skipif(shutil.which("node") is None, reason="needs Node")
def test_the_runtime_reads_the_same_choices_the_page_shows():
    assert town_body.features_json(town_body.OUT) == town_body.RUST.read_text(encoding="utf-8")


def test_the_choices_are_the_towns():
    assert len(FEATURES) >= 37
    assert FEATURES["kd"]["options"][:3] == ["human", "robot", "alien"]
    assert FEATURES["lg"]["prices"]["11"] == 700 and FEATURES["ex"]["many"] is True
    assert all(len(f["colors"]) == len(f["options"]) for f in FEATURES.values() if "colors" in f)


def test_three_is_pinned_once_and_loaded_only_when_a_body_is_drawn():
    assert PATCH.count('+    "three": "0.187.0"') == 1 and '+        "three": "0.187.0"' in PATCH
    assert '"integrity": "sha512-' in PATCH
    assert 'import("./booth.js")' in (WEB / "looks/townDraw.ts").read_text(encoding="utf-8")
    users = [p for p in WEB.rglob("*.ts*") if re.search(r'^import (?!type).*from "\./booth', p.read_text(encoding="utf-8"), flags=re.M)]
    assert users == []


def test_a_new_look_goes_to_town_before_it_is_saved_and_a_line_is_checked_everywhere():
    looks = (WEB / "pages/Looks.tsx").read_text(encoding="utf-8")
    save = looks.split("const save = async", 1)[1].split("// The look on screen", 1)[0]
    assert save.index("sendTownLook(") < save.index("putLook(") and "sent.refused" in save
    assert '"/api/world/living/look", post(api_world::living::handle_world_living_look)' in PATCH
    for path in ("api_world_living.rs", "api_world_link.rs", "api_looks.rs"):
        assert "look::town::read_line(" in (CRATES / "caelza-gateway/src" / path).read_text(encoding="utf-8"), path


def test_the_owner_can_keep_the_pixel_character():
    looks = (WEB / "pages/Looks.tsx").read_text(encoding="utf-8")
    assert 'data-look-kind="pixel"' in looks and "Classic pixels" in looks
