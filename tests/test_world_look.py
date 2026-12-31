"""One look everywhere: the agent's look is its body in Ether Hollow and its passport photo.

The dashboard draws the town's copy of a look (looks/townSheet.ts: closed, open,
blink side by side, no backdrop, each frame at most 128 px, at most 48 KB), the
gateway keeps it and sends it to the town's `appearance` action with the
resident's key (api_world_look.rs, under `cargo test -p caelza-gateway --
api_world_look::`), and TownLookSync sends it again whenever the gateway says
the town's copy is behind the look. These pins keep the three halves saying the
same numbers, and run the logic's node tests when a Node with type stripping is
on the PATH (the web suite is not in CI otherwise).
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
RUST = (OVERLAY / "crates" / "caelza-gateway" / "src" / "api_world_look.rs").read_text(encoding="utf-8")
LOGIC = (WEB / "looks" / "townSheet.logic.ts").read_text(encoding="utf-8")
SHEET = (WEB / "looks" / "townSheet.ts").read_text(encoding="utf-8")
CLIENT = (WEB / "lib" / "townLook.ts").read_text(encoding="utf-8")
SYNC = (WEB / "components" / "TownLookSync.tsx").read_text(encoding="utf-8")
CARD = (WEB / "pages" / "connect" / "WorldLook.tsx").read_text(encoding="utf-8")
WORLD = (WEB / "pages" / "connect" / "World.tsx").read_text(encoding="utf-8")
TOP_BAR = (REPO_ROOT / "runtime" / "patches" / "0074-living-in-the-new-town.patch").read_text(encoding="utf-8")
LOOK = (WEB / "looks" / "Look.tsx").read_text(encoding="utf-8")
PATCH = (REPO_ROOT / "runtime" / "patches" / "0037-one-look.patch").read_text(encoding="utf-8")
MANIFEST = tomllib.loads((REPO_ROOT / "bundle" / "manifest.toml").read_text(encoding="utf-8"))


def added(path: str) -> str:
    part = PATCH.split(f"+++ b/{path}\n", 1)[1].split("\n--- a/", 1)[0]
    return "\n".join(line[1:] for line in part.split("\n") if line.startswith("+"))


def test_the_patch_routes_the_handlers_and_adds_the_strings_only():
    files = re.findall(r"^\+\+\+ b/(.+)$", PATCH, flags=re.M)
    assert files == ["crates/caelza-gateway/src/lib.rs", "web/src/lib/i18n.ts"], files
    lib = added("crates/caelza-gateway/src/lib.rs")
    assert "pub mod api_world_look;" in lib
    for route, handler in [
        ('"/api/world/looks"', "handle_looks_list"),
        ('"/api/world/look"', "handle_look_get"),
        ('"/api/world/look"', "handle_look_put"),
        ('"/api/world/look/share"', "handle_look_share"),
        ('"/api/world/look/sheet"', "handle_look_sheet"),
    ]:
        assert route in lib and f"api_world_look::{handler}" in lib, (route, handler)
        assert f"pub async fn {handler}(" in RUST, handler
    patch = MANIFEST["components"]["runtime"]["world_look_patch"]
    assert (REPO_ROOT / patch).is_file() and patch.endswith("0037-one-look.patch")


def test_every_look_string_the_card_uses_is_added():
    strings = dict(re.findall(r"^\+    '(world\.look_[a-z_]+)': (.*),$", PATCH, flags=re.M))
    used = set(re.findall(r't\("(world\.look_[a-z_]+)"\)', CARD))
    assert used and not sorted(k for k in used if k not in strings), sorted(used - set(strings))
    assert "{when}" in strings["world.look_in_town"] and "{reason}" in strings["world.look_error"]


def ts_const(name: str) -> str:
    return re.search(rf"export const {name} = ([^;]+);", LOGIC).group(1).strip()


def rust_const(name: str) -> str:
    return re.search(rf"pub const {name}: \w+ = ([^;]+);", RUST).group(1).strip()


def test_the_dashboard_and_the_gateway_agree_on_the_sheet():
    assert ts_const("FRAME_MAX") == rust_const("FRAME_MAX") == "128"
    assert ts_const("FRAME_MIN") == rust_const("FRAME_MIN") == "8"
    assert ts_const("SHEET_MAX_BYTES") == rust_const("SHEET_MAX_BYTES") == "48 * 1024"
    assert rust_const("FRAMES_MAX") == "3"
    assert 'SHEET_FRAMES: readonly Frame[] = ["closed", "open", "blink"]' in LOGIC
    assert '"backdrop.none"' in LOGIC, "the town wears the look with no backdrop behind it"
    assert '"action": "appearance"' in RUST and '"clear": true' in RUST, "the town's action, both ways"


def test_the_sheet_is_drawn_by_the_one_renderer():
    assert "export async function compose(" in LOOK, "Look.tsx's composition, shared with the town's sheet"
    assert 'import { compose } from "./Look"' in SHEET
    assert "characterImage(" in SHEET, "a look that wears a character sends the character"


def test_in_town_the_agent_stands_and_a_new_drawing_or_a_redrawn_item_sends_it_again():
    # The Looks grid is a bust; the town's copy is the whole figure (standUp), and the town stands a
    # frame much taller than wide at a visitor's 1.7 m (tripp/visitor_ghosts.gd face_height).
    assert "standUp(p.data.data, GRID.width, GRID.height, look.colors, lower)" in SHEET
    assert "export function standUp(" in LOGIC and "export const STAND_ROWS = 26;" in LOGIC
    assert 44 + 26 <= 128, "a standing frame is still one the town takes"
    # One version, both sides: a new way of drawing makes every town copy stale on its own.
    web = re.search(r'export const SHEET_VERSION = "([^"]+)";', LOGIC).group(1)
    rust = re.search(r'pub const SHEET_VERSION: &str = "([^"]+)";', RUST).group(1)
    assert web == rust == "town-sheet/2"
    assert "fnv(&mut h, SHEET_VERSION.as_bytes());" in RUST
    # A worn Make item redrawn changes the look without touching look.json: its file is in the fingerprint.
    assert 'caelza_tools::look::made::MADE_DIR).join(format!("{id}.json"))' in RUST
    assert "fn the_fingerprint_follows_a_worn_made_item_redrawn_on_the_make_tab()" in RUST


def test_it_syncs_on_register_on_a_save_and_while_a_dashboard_is_open():
    assert "townLookChanged(picked)" in WORLD and "<WorldLook agent={picked}" in WORLD
    assert "+          <TownLookSync />" in TOP_BAR, "one per page, in the top bar"
    assert "LOOK_CHANGED_EVENT" in SYNC and "SYNC_EVERY_MS" in SYNC and "SYNC_EVENT" in SYNC
    assert 'LOOK_CHANGED_EVENT = "caelza-look-changed"' in LOGIC
    assert 'const EVENT = "caelza-look-changed";' in LOOK, "a Looks save (rememberLook) is the event TownLookSync hears"
    assert '"/api/world/looks"' in CLIENT and "image/png" in CLIENT


def test_the_owner_can_turn_it_off():
    assert "setTownLookShare(agent, !state.share)" in CARD
    assert "data-world-look-share" in CARD
    assert "impl Default for TownLook" in RUST and "share: true" in RUST, "on unless the owner turns it off"
    assert "appearance_body(None)" in RUST, "off takes the picture down in town"


def node_with_type_stripping() -> str | None:
    node = shutil.which("node")
    if not node:
        return None
    out = subprocess.run([node, "--version"], capture_output=True, text=True).stdout.strip().lstrip("v")
    try:
        major, minor = (int(x) for x in out.split(".")[:2])
    except ValueError:
        return None
    return node if (major, minor) >= (22, 6) else None


def test_the_sheet_logic_passes_its_node_tests():
    node = node_with_type_stripping()
    if not node:
        pytest.skip("needs Node 22.6+ on the PATH")
    r = subprocess.run(
        [node, "--experimental-strip-types", "--test", str(WEB / "looks" / "townSheet.logic.test.ts")],
        capture_output=True,
        text=True,
        cwd=REPO_ROOT,
    )
    assert r.returncode == 0, r.stdout[-2000:] + r.stderr[-2000:]
