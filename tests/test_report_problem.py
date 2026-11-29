"""Report a problem: a ticket from the dashboard to the support desk.

The top bar's life-ring button and the settings dialog's Help tab open one
form (components/ReportProblem.tsx). It says what leaves the device, takes
diagnostics only when ticked (redacted in lib/support.logic.ts, whose
behaviour is under the web suite, `support.logic.test.ts`), shows the ticket
id, and offers the same report as an email or a copy when sending fails. The
gateway forwards the ticket server to server (api_support.rs, under
`cargo test -p caelza-gateway -- api_support::`) so the dashboard's CSP stays
`connect-src 'self'`. These pins keep the pieces saying the same thing.
"""
from __future__ import annotations

import json
import re
import tomllib
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[1]
OVERLAY = REPO_ROOT / "runtime" / "overlay"
WEB = OVERLAY / "web" / "src"
RUST = (OVERLAY / "crates" / "caelza-gateway" / "src" / "api_support.rs").read_text(encoding="utf-8")
LOGIC = (WEB / "lib" / "support.logic.ts").read_text(encoding="utf-8")
LOGIC_TEST = (WEB / "lib" / "support.logic.test.ts").read_text(encoding="utf-8")
CLIENT = (WEB / "lib" / "support.ts").read_text(encoding="utf-8")
DIALOG = (WEB / "components" / "ReportProblem.tsx").read_text(encoding="utf-8")
PATCH = (REPO_ROOT / "runtime" / "patches" / "0034-report-a-problem.patch").read_text(encoding="utf-8")
MANIFEST = tomllib.loads((REPO_ROOT / "bundle" / "manifest.toml").read_text(encoding="utf-8"))


def hunks(path: str) -> list[str]:
    return PATCH.split(f"+++ b/{path}\n", 1)[1].split("\n--- a/", 1)[0].split("\n")


def added(path: str) -> str:
    return "\n".join(line[1:] for line in hunks(path) if line.startswith("+"))


def rust_const(name: str) -> str:
    return re.search(rf'pub const {name}: &str = "([^"]*)";', RUST).group(1)


def test_the_patch_routes_the_api_and_mounts_the_form_in_two_places():
    files = re.findall(r"^\+\+\+ b/(.+)$", PATCH, flags=re.M)
    assert files == [
        "crates/caelza-gateway/src/lib.rs",
        "web/package.json",
        "web/src/components/SettingsModal.tsx",
        "web/src/components/layout/Header.tsx",
        "web/src/lib/i18n.ts",
    ], files
    lib = added("crates/caelza-gateway/src/lib.rs")
    assert "pub mod api_support;" in lib
    assert '"/api/support"' in lib and "api_support::handle_support_get" in lib and "api_support::handle_support_post" in lib
    assert "<ReportProblemButton />" in added("web/src/components/layout/Header.tsx")
    settings = added("web/src/components/SettingsModal.tsx")
    assert "'help'" in settings and "openReportProblem()" in settings
    assert "src/lib/support.logic.test.ts" in added("web/package.json")
    patch = MANIFEST["components"]["runtime"]["support_patch"]
    assert (REPO_ROOT / patch).is_file() and patch.endswith("0034-report-a-problem.patch")


def test_every_support_string_the_form_uses_is_added():
    strings = dict(re.findall(r"^\+    '((?:support|settings)\.[a-z_.]+)': (.*),$", PATCH, flags=re.M))
    used = set(re.findall(r"t\('((?:support|settings)\.[a-z_.]+)'\)", DIALOG + added("web/src/components/SettingsModal.tsx")))
    used |= {f"support.category_{c}" for c in ("bug", "crash", "idea", "other")}
    used |= set(re.findall(r'"(support\.err_[a-z_]+)"', LOGIC))
    missing = sorted(k for k in used if k not in strings)
    assert not missing, missing
    what = json.loads(strings["support.what_is_sent"])
    assert "{host}" in what and "diagnostics only if ticked" in what and "no chats" in what


def test_the_limits_and_categories_match_the_endpoint():
    assert re.search(r'CATEGORIES = \["bug", "crash", "idea", "other"\] as const', LOGIC)
    assert 'pub const CATEGORIES: [&str; 4] = ["bug", "crash", "idea", "other"];' in RUST
    for name, value in (("MAX_SUMMARY", "140"), ("MAX_DETAILS", "5000"), ("MAX_DIAGNOSTICS", "20 * 1024")):
        assert f"export const {name} = {value};" in LOGIC, name
        assert f"pub const {name}: usize = {value};" in RUST, name


def test_the_endpoint_is_configurable_and_the_default_is_the_manifests():
    default = rust_const("DEFAULT_ENDPOINT")
    assert default == MANIFEST["components"]["runtime"]["support_endpoint"]
    assert default.startswith("https://") and default.endswith("/api/support/")
    assert rust_const("ENDPOINT_ENV") == "CAELZA_SUPPORT_URL"
    assert 'root.join("support.json")' in RUST


def test_no_support_address_is_built_in():
    # The mailto fallback's address is the owner's to set (CAELZA_SUPPORT_EMAIL or
    # support.json's email); without one the form copies the report and links the page.
    assert rust_const("EMAIL_ENV") == "CAELZA_SUPPORT_EMAIL"
    # Tests use example addresses; no real mailbox (the project's own domains included) is in the code.
    email = re.compile(r"[A-Za-z0-9._%+-]+@(?!(?:[a-z]\.(?:de|co|cd)|example\.com|desk\.example|b)\b)[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}")
    for name, text in (("api_support.rs", RUST), ("support.logic.ts", LOGIC), ("support.ts", CLIENT),
                       ("ReportProblem.tsx", DIALOG), ("the patch", PATCH)):
        assert not email.search(text), (name, email.search(text).group(0))
    assert "info?.email ?" in DIALOG and "mailtoFor(phase.ticket, info.email)" in DIALOG


def test_diagnostics_are_opt_in_and_redacted_before_they_are_shown():
    assert "useState(false)" in DIALOG.split("includeDiagnostics, setIncludeDiagnostics", 1)[1][:30]
    assert "if (form.includeDiagnostics && diagnostics) t.diagnostics = diagnostics;" in LOGIC
    assert "redact(" in LOGIC.split("export function logLine", 1)[1].split("\n}\n", 1)[0]
    assert "attributes" not in LOGIC.split("export function logLine", 1)[1].split("\n}\n", 1)[0].replace("Attributes are left out", "")
    for case in ("Bearer", "api_key=", "C:\\\\Users\\\\hailey", "/home/alice", "someone@example.com"):
        assert case in LOGIC_TEST, case


def test_the_gateway_forwards_without_loosening_anything():
    assert "require_auth(&state, &headers)" in RUST.split("pub async fn handle_support_post", 1)[1]
    assert "check_ticket(&body)" in RUST and "fn endpoint_ok" in RUST and "fn ticket_ok" in RUST
    assert "connect-src" not in PATCH.replace("connect-src 'self'", "")
