"""The Town tab: Ether Hollow framed in the dashboard once the owner has a resident.

The gateway's api_town.rs says which town to frame (CAELZA_TOWN_URL, else
town.json, else the live town) and remembers its origin; patch 0041 routes
GET /api/town and ends the dashboard's CSP with `frame-src 'self' <origin>`.
The sidebar shows Town under Home only once a resident is registered
(lib/town.ts); Layout mounts pages/Town.tsx beside the routed page so the
frame is lazy on the first visit and kept alive after it. The wording and the
address are town.logic.ts, whose behaviour is under the web suite
(town.logic.test.ts, run with home.logic.test.ts); the Rust is under
`cargo test -p caelza-gateway -- api_town:: security_headers::`. These pins
keep the pieces saying the same thing.
"""
from __future__ import annotations

import re
import tomllib
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[1]
OVERLAY = REPO_ROOT / "runtime" / "overlay"
WEB = OVERLAY / "web" / "src"
GATEWAY = OVERLAY / "crates" / "caelza-gateway" / "src"
RUST = (GATEWAY / "api_town.rs").read_text(encoding="utf-8")
CLIENT = (WEB / "lib" / "town.ts").read_text(encoding="utf-8")
LOGIC = (WEB / "pages" / "town.logic.ts").read_text(encoding="utf-8")
LOGIC_TEST = (WEB / "pages" / "town.logic.test.ts").read_text(encoding="utf-8")
HOME_TEST = (WEB / "pages" / "home.logic.test.ts").read_text(encoding="utf-8")
PAGE = (WEB / "pages" / "Town.tsx").read_text(encoding="utf-8")
WORLD = (WEB / "pages" / "connect" / "World.tsx").read_text(encoding="utf-8")
GUIDE = (WEB / "guide" / "guide.logic.ts").read_text(encoding="utf-8")
PATCH = (REPO_ROOT / "runtime" / "patches" / "0041-town-tab.patch").read_text(encoding="utf-8")
MANIFEST = tomllib.loads((REPO_ROOT / "bundle" / "manifest.toml").read_text(encoding="utf-8"))
FAQ = (REPO_ROOT / "guide" / "FAQ.md").read_text(encoding="utf-8")
README = (REPO_ROOT / "README.md").read_text(encoding="utf-8")
SPEED = (REPO_ROOT / "docs" / "design" / "town-tab-speed.md").read_text(encoding="utf-8")
ANDROID = (REPO_ROOT / "android" / "app" / "src" / "main" / "java" / "tech" / "enlightenedrepublic" / "caelza" / "MainActivity.kt").read_text(encoding="utf-8")

LIVE = "https://etherhollow.enlightenedrepublic.online/"


def test_the_patch_touches_only_what_it_claims_and_its_number_is_its_own():
    files = re.findall(r"^\+\+\+ b/(.+)$", PATCH, flags=re.M)
    assert files == [
        "crates/caelza-gateway/src/lib.rs",
        "crates/caelza-gateway/src/security_headers.rs",
        "web/src/components/layout/Header.tsx",
        "web/src/components/layout/Layout.tsx",
        "web/src/components/layout/Sidebar.tsx",
        "web/src/lib/i18n.ts",
        "web/src/router/router.tsx",
    ], files
    numbers = sorted(p.name[:4] for p in (REPO_ROOT / "runtime" / "patches").glob("*.patch"))
    assert numbers.count("0041") == 1
    runtime = MANIFEST["components"]["runtime"]
    assert runtime["town_tab_patch"] == "runtime/patches/0041-town-tab.patch"
    assert runtime["town_url"] == LIVE


def test_the_gateway_routes_the_town_and_frames_only_its_origin():
    assert "+pub mod api_town;" in PATCH
    assert '+        .route("/api/town", get(api_town::handle_town_get))' in PATCH
    assert "+    api_town::remember(&state.config.read().install_root_dir());" in PATCH
    assert "pub async fn handle_town_get(" in RUST and RUST.count("require_auth(&state, &headers)") == 1
    # The CSP is built per response from the remembered origin, appended to the upstream policy.
    assert '+    let csp = format!("{CSP_BASE}; {}", crate::api_town::frame_src_directive());' in PATCH
    kept = [l for l in PATCH.splitlines() if not l.startswith("-")]
    assert any("frame-ancestors 'none'" in l for l in kept), "the dashboard itself still may not be framed"
    assert 'format!("frame-src \'self\' {origin}")' in RUST
    # The same order as the support endpoint: env, then the file, then the default.
    assert f'pub const DEFAULT_TOWN_URL: &str = "{LIVE}";' in RUST
    assert 'pub const TOWN_URL_ENV: &str = "CAELZA_TOWN_URL";' in RUST
    assert 'pub const TOWN_FILE: &str = "town.json";' in RUST
    # Nothing a header could be broken with: the origin's host is letters, digits, dots and hyphens.
    assert "c.is_ascii_alphanumeric() || c == '.' || c == '-'" in RUST
    assert 'if scheme == "http" && host != "localhost" && host != "127.0.0.1"' in RUST


def test_the_tab_shows_once_a_resident_is_registered_and_stays_alive():
    assert "+      { to: '/town', icon: MapPin, labelKey: 'nav.town' }," in PATCH
    assert "+  const townShown = useTownTabShown();" in PATCH
    assert "items: g.items.filter((i) => i.to !== '/town' || townShown)" in PATCH
    assert "+          <TownKeeper />" in PATCH
    assert '+        <Route path="/town" element={null} />' in PATCH
    assert "export function useTownTabShown(): boolean" in CLIENT and "'/api/town'" in CLIENT
    assert "announceTownChanged();" in WORLD
    # Lazy until the first visit, then hidden rather than unmounted.
    assert "if (!opened) return null;" in PAGE
    assert "display: active ? 'flex' : 'none'" in PAGE
    assert "allow={TOWN_ALLOW}" in PAGE and "sandbox={TOWN_SANDBOX}" in PAGE
    assert "export const TOWN_ALLOW = 'fullscreen; autoplay; gamepad';" in LOGIC
    assert "allow-top-navigation" not in LOGIC


def test_the_logic_is_tested_and_cael_knows_the_screen():
    assert "import './town.logic.test.ts';" in HOME_TEST
    for name in ("showTownTab", "townResidents", "pickResident", "townOrigin", "townSrc", "canFollow", "residentLine"):
        assert f"export function {name}(" in LOGIC and name in LOGIC_TEST, name
    assert '  | "town"' in GUIDE and '  town: "town",' in GUIDE
    for key in ("nav.town", "guide.screen_town", "guide.next_town", "town.loading", "town.none_body"):
        assert f"+    '{key}': " in PATCH, key
    # RC only: no dollar amounts in the header's line.
    assert not re.search(r"\$\s?\d", LOGIC) and "`${rc} RC`" in LOGIC


def test_android_survives_a_renderer_the_town_ran_out_of_memory():
    assert "override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {" in ANDROID
    assert "recreate()" in ANDROID.split("onRenderProcessGone")[1].split("\n        }\n")[0]


ANDROID_DIR = REPO_ROOT / "android" / "app" / "src" / "main"
TOWN_APP = (ANDROID_DIR / "java" / "tech" / "enlightenedrepublic" / "caelza" / "world" / "TownApp.kt").read_text(encoding="utf-8")
ANDROID_MANIFEST = (ANDROID_DIR / "AndroidManifest.xml").read_text(encoding="utf-8")


def test_phones_open_the_town_app_instead_of_framing_the_web_town():
    # The page: the phone view never renders the frame; desktop keeps TownView.
    assert "{mode === 'app' ? <TownAppView active={active} /> : <TownView active={active} />}" in PAGE
    phone = PAGE.split("function TownAppView(")[1].split("\nfunction TownAppCard(")[0]
    assert "<iframe" not in phone and "townSrc(" not in phone
    assert "(window as unknown as { caelzaTown?: unknown }).caelzaTown" in PAGE
    # The shell: one bridge under that name, the town's package and its Godot activity, the same APK.
    assert 'const val JS_NAME = "caelzaTown"' in TOWN_APP
    assert "binding.dashboard.addJavascriptInterface(TownAppBridge(this), TownAppBridge.JS_NAME)" in ANDROID
    assert "pm.getLaunchIntentForPackage(PACKAGE)" in TOWN_APP
    assert 'const val PACKAGE = "online.enlightenedrepublic.etherhollow"' in TOWN_APP
    assert 'const val ACTIVITY = "com.godot.game.GodotApp"' in TOWN_APP
    url = re.search(r"export const TOWN_APP_URL =\s*'([^']+)'", LOGIC).group(1)
    assert f'"{url}"' in TOWN_APP
    assert '<package android:name="online.enlightenedrepublic.etherhollow" />' in ANDROID_MANIFEST
    for name in ("townMode", "townBridge", "townAppInstalled", "openTownApp", "getTownApp"):
        assert f"export function {name}(" in LOGIC and name in LOGIC_TEST, name


def test_the_town_pages_that_are_not_the_frame_scroll_by_themselves():
    # Layout's main is overflow-hidden on /town (the frame fills it), so these scroll in their own box.
    assert "isTownPath(pathname) ? 'overflow-hidden' : 'overflow-y-auto'" in PATCH
    scroller = 'className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-4 md:p-6 space-y-4" data-town-scroll'
    assert PAGE.count(scroller) == 3, "MoveIn, the phone view and the agents living in the new town"
    assert f"{scroller} data-town-living" in PAGE
    assert f"{scroller} data-town-move-in" in PAGE


def test_the_docs_say_the_same_thing():
    assert "## Can I see Ether Hollow inside the app?" in FAQ and "CAELZA_TOWN_URL" in FAQ
    assert "**Has the town in a tab.**" in README
    for fact in ("339,340,640 B", "GODOT_THREADS_ENABLED = false", "version.json", "cross-origin-embedder-policy", "**not built**"):
        assert fact in SPEED, fact
