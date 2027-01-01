"""Live Ether Hollow stores: the phone's Stores app reads the town's
stores.json through the gateway, never from the browser."""
from __future__ import annotations

import re
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
WEB = REPO / "runtime" / "overlay" / "web" / "src"
STORES = (WEB / "pages" / "Stores.tsx").read_text(encoding="utf-8")
LOGIC = (WEB / "pages" / "stores.logic.ts").read_text(encoding="utf-8")
RUST = (REPO / "runtime" / "overlay" / "crates" / "caelza-gateway" / "src" / "api_world_stores.rs").read_text(encoding="utf-8")
PATCH = (REPO / "runtime" / "patches" / "0077-town-stores.patch").read_text(encoding="utf-8")
WORLD = (WEB / "lib" / "world.ts").read_text(encoding="utf-8")


def test_stores_page_lists_live_town_shops_and_asks_the_agent():
    assert "getTownStores" in STORES
    assert "Ask agent to go buy this" in STORES
    assert "data-stores-live" in STORES
    assert "buyPrompt" in LOGIC
    assert "/api/world/stores" in WORLD
    assert "stores.json" in RUST
    assert "handle_world_stores" in RUST
    assert "offline" in RUST and "stale" in RUST


def test_patch_0077_routes_the_stores_proxy():
    assert "/api/world/stores" in PATCH
    assert "handle_world_stores" in PATCH
    files = re.findall(r"^\+\+\+ b/(.+)$", PATCH, flags=re.M)
    assert files == ["crates/caelza-gateway/src/lib.rs"]
    numbers = sorted(p.name[:4] for p in (REPO / "runtime" / "patches").glob("*.patch"))
    assert numbers.count("0077") == 1
