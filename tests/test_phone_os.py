"""Phase 1 of the Ether Hollow Phone OS: warm tokens, the Home grid, the
phone chrome patch, and the new app routes."""
from __future__ import annotations

import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
WEB = ROOT / "runtime" / "overlay" / "web" / "src"
PATCH = (ROOT / "runtime" / "patches" / "0073-ether-hollow-phone-os.patch").read_text(encoding="utf-8")
TOKENS = json.loads((ROOT / "brand" / "tokens.json").read_text(encoding="utf-8"))
HOME = (WEB / "pages" / "Home.tsx").read_text(encoding="utf-8")
LOGIC = (WEB / "lib" / "phone.logic.ts").read_text(encoding="utf-8")
CSS = (WEB / "caelza-brand.css").read_text(encoding="utf-8")


def test_tokens_are_the_warm_phone():
    assert TOKENS["color"]["light"]["base"] == "#fbf9f6"
    assert TOKENS["color"]["pet"] == "#fff6e4"
    assert TOKENS["color"]["light"]["text"] == "#1c1a22"
    assert TOKENS["color"]["light"]["primary"] == "#c42a49"
    assert TOKENS["color"]["dark"]["base"] == "#26232e"
    assert TOKENS["color"]["dark"]["surface"] == "#322e3d"
    assert TOKENS["color"]["dark"]["text"] == "#f1edf6"
    assert "Fredoka" in TOKENS["font"]["display"]
    assert "Figtree" in TOKENS["font"]["body"]


def test_home_is_the_phone_grid():
    assert "data-phone-home" in HOME
    assert "PHONE_APPS" in HOME
    assert "Waiting on you" in LOGIC or "waitingLabel" in HOME
    for label in ("Messages", "Phone", "Town", "Diary", "Bank", "Stores", "Find My", "Jobs", "Calendar", "Mail", "Settings"):
        assert f'label: "{label}"' in LOGIC, label


def test_patch_0073_wires_the_shell_and_routes():
    files = re.findall(r"^\+\+\+ b/(.+)$", PATCH, flags=re.M)
    assert files == [
        "web/src/components/layout/Layout.tsx",
        "web/src/router/lazyPages.tsx",
        "web/src/router/router.tsx",
        "web/src/contexts/ThemeContext.tsx",
        "web/index.html",
        "web/package.json",
    ], files
    assert "PhoneChrome" in PATCH
    assert 'path="/bank"' in PATCH and 'path="/settings"' in PATCH
    assert "theme: 'light'" in PATCH
    assert "#fbf9f6" in PATCH
    assert "src/lib/phone.logic.test.ts" in PATCH
    numbers = sorted(p.name[:4] for p in (ROOT / "runtime" / "patches").glob("*.patch"))
    assert numbers.count("0073") == 1
    assert "0072" not in numbers


def test_phone_css_carries_the_grid_and_dock():
    assert ".eh-grid" in CSS and ".eh-dock" in CSS and ".eh-pet" in CSS
    assert "#fff6e4" in CSS or "var(--cz-pet" in CSS


def test_the_phone_frame_keeps_what_the_top_bar_did():
    # The top bar is hidden here: without these a new agent never gets its Mind and looks never reach the town.
    chrome = (WEB / "components" / "phone" / "PhoneChrome.tsx").read_text(encoding="utf-8")
    for part in ("<MindKeeper />", "<TownLookSync />", "<HelpButton />"):
        assert part in chrome, part
    assert "<HelpButton />" in HOME


def test_the_agents_own_card_sits_above_the_apps():
    pet = (WEB / "pages" / "HomePet.tsx").read_text(encoding="utf-8")
    assert "<HomePet " in HOME and "{apps}" in HOME
    assert pet.index("data-pet-meters") < pet.index("{children}") < pet.index("data-pet-place")
