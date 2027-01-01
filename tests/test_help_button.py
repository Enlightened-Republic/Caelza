"""Help in the top bar: "explain this screen" on every page (vision §3.4).

Cael's button stood here. Caelza no longer makes a second character, so the
panel is plain Help: what the screen is, the next step, and written answers to
the common questions, with no model and no agent behind it. These tests keep
the strings complete for every screen the logic names, and keep Cael from
being made again.
"""
from __future__ import annotations

import json
import re
import tomllib
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[1]
OVERLAY = REPO_ROOT / "runtime" / "overlay" / "web" / "src"
LOGIC = (OVERLAY / "guide" / "guide.logic.ts").read_text()
BUTTON = (OVERLAY / "guide" / "HelpButton.tsx").read_text()
PATCH = (REPO_ROOT / "runtime" / "patches" / "0080-living-in-the-new-town.patch").read_text()
# A later page brings its own screen words in its own patch (0015's Connect, for one).
ALL_PATCHES = "".join(p.read_text() for p in sorted((REPO_ROOT / "runtime" / "patches").glob("*.patch")))
BRAND_CSS = (OVERLAY / "caelza-brand.css").read_text()
MANIFEST = tomllib.loads((REPO_ROOT / "bundle" / "manifest.toml").read_text())
WEB_SOURCES = {p: p.read_text(encoding="utf-8") for p in OVERLAY.rglob("*.ts*") if ".test." not in p.name}

SCREENS = re.findall(r'^  \| "([a-z-]+)"$', LOGIC.split("export type Screen =")[1].split(";")[0], re.M)


def test_every_screen_has_its_words_and_a_next_step():
    assert len(SCREENS) >= 25 and "home" in SCREENS and "other" in SCREENS
    # Later patches win; a string 0080 only removes is gone.
    dropped = set(re.findall(r"^-    '(guide\.[a-z_]+)': ", PATCH, re.M)) - set(re.findall(r"^\+    '(guide\.[a-z_]+)': ", PATCH, re.M))
    added = dict(re.findall(r"^\+    '(guide\.[a-z_]+)': (.*),$", ALL_PATCHES, re.M))
    added = {k: v for k, v in added.items() if k not in dropped}
    for screen in SCREENS:
        key = screen.replace("-", "_")
        for prefix in ("guide.screen_", "guide.next_"):
            assert f"{prefix}{key}" in added, f"{prefix}{key}"
            text = json.loads(added[f"{prefix}{key}"])
            assert 20 <= len(text) <= 400, (prefix, key, len(text))
    # The panel's own strings.
    for key in ("guide.open", "guide.title", "guide.this_screen", "guide.ask_placeholder", "guide.send", "guide.no_answer", "guide.ask_agent", "guide.go", "guide.close"):
        assert key in added, key
    used = set(re.findall(r'"(guide\.[a-z_]+)"', BUTTON))
    assert used <= set(added), sorted(used - set(added))
    # It is nobody: it never speaks as Cael.
    for key, value in added.items():
        text = json.loads(value).lower()
        assert "zeroclaw" not in text, key
        assert not re.search(r"\bcael\b", text), key
    assert "nothing here is a trick question" in json.loads(added["guide.screen_setup"]).lower()


def test_the_routes_map_to_screens_the_top_bar_names():
    for route in ("bodies", "memory", "procedures", "agents", "agent", "looks", "shop", "setup", "quickstart", "config", "tools", "skills", "sops", "runs", "integrations", "plugins", "cron", "dashboard", "logs", "pairing", "doctor", "canvas"):
        assert f'  {route}: "{route}",' in LOGIC, route
    assert '"acp-console": "acp",' in LOGIC
    assert 'if (first === "setup" && segments.length > 1) return "config";' in LOGIC, "the config explorer's deep link stays config"
    for screen in SCREENS:
        assert f'  {screen.replace("-", "_") if screen != "acp" else "acp"}: "nav.' in BUTTON or screen == "other", screen


def test_help_needs_no_model_and_no_agent():
    for gone in ("WebSocketClient", "cael", "AgentLook", "getQuickstartState"):
        assert gone not in BUTTON, gone
    assert 'import { instantAnswer, type Instant } from "./instant.logic";' in BUTTON
    assert "answer: instantAnswer(text)" in BUTTON
    # A question with no written answer goes to the owner's own agent.
    assert '{ to: "/agents", label: t("guide.ask_agent") }' in BUTTON and '{asked.answer?.text ?? t("guide.no_answer")}' in BUTTON
    # An app route in an answer opens that screen in place; anything else leaves the page under the panel.
    assert 'href?.startsWith("/") && !href.startsWith("//")' in BUTTON and "data-guide-answer-link" in BUTTON
    assert 'target="_blank" rel="noopener noreferrer"' in BUTTON
    assert 'if (e.key === "Escape") onClose();' in BUTTON


def test_the_top_bar_has_help_the_town_look_and_the_memory_keeper():
    header = PATCH.split("+++ b/web/src/components/layout/Header.tsx\n")[1].split("\n--- a/")[0]
    for tag in ("+          <HelpButton />", "+          <TownLookSync />", "+          <MindKeeper />", "-          <CaelButton />"):
        assert tag in header, tag
    for cls in (".cz-help-btn {", ".cz-guide-panel {", ".cz-guide-backdrop {", ".cz-guide-a {"):
        assert cls in BRAND_CSS, cls


def test_nothing_in_the_dashboard_makes_cael():
    for gone in ("guide/CaelButton.tsx", "lib/cael.ts", "lib/cael.logic.ts"):
        assert not (OVERLAY / gone).exists(), gone
    for path, text in WEB_SOURCES.items():
        for made in ("createCael", "guideProfileOps", "cael.system.md", "/risk_profiles/guide"):
            assert made not in text, (path.name, made)
    assert "cael.system.md" not in (REPO_ROOT / "runtime" / "build.sh").read_text()
    # A device that already has him keeps him: his name stays reserved and his chats open.
    identity = (OVERLAY / "lib" / "identity.logic.ts").read_text()
    assert 'export const RESERVED = ["cael", ' in identity


def test_manifest_points_at_the_help_button():
    rt = MANIFEST["components"]["runtime"]
    assert rt["guide_button"] == "runtime/overlay/web/src/guide/HelpButton.tsx"
    assert (REPO_ROOT / rt["guide_button"]).is_file() and (REPO_ROOT / rt["guide_patch"]).is_file()


def test_the_app_makes_no_cael_on_a_new_phone():
    app = REPO_ROOT / "android" / "app" / "src" / "main"
    kt = app / "java" / "tech" / "enlightenedrepublic" / "caelza"
    activity = (kt / "firstrun" / "FirstRunActivity.kt").read_text(encoding="utf-8")
    assert "writeCaelPersona" not in activity and activity.count("CaelzaCli.hasCael(store.configDir)") == 2
    service = (kt / "RuntimeService.kt").read_text(encoding="utf-8")
    assert service.count("if (!CaelzaCli.hasCael(store.configDir)) return") == 2, "his files and his manual, only where he is"
    strings = (app / "res" / "values" / "strings.xml").read_text(encoding="utf-8")
    assert not re.search(r"\bcael\b", strings, re.I), "no screen of the app speaks as him or names him"


def test_the_hub_setup_makes_no_cael_and_touches_none():
    setup = (REPO_ROOT / "scripts" / "model-setup.sh").read_text()
    for gone in ("agents.cael", "agents/cael", "risk_profiles.guide", "GUIDE_", ".guide."):
        assert gone not in setup, gone
    example = (REPO_ROOT / "runtime" / "caelza.local-model.example.toml").read_text()
    assert "cael" not in example.lower().replace("caelza", "")
