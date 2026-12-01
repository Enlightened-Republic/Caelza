"""Jobs: the resident earns RC doing small jobs on Ether Hollow's Job Board.

The town owns the board, the rules and the money (its `/api/agent` job
actions, world/docs/JOB-BOARD.md in the town's repo); the gateway's
api_world_jobs.rs (a child of api_world) carries the owner's taps to it with
the resident's key, and patch 0044 routes them and names /jobs. The page is
pages/Jobs.tsx, its words and checks are jobs.logic.ts, whose behaviour is
under the web suite (jobs.logic.test.ts, run with home.logic.test.ts and
here); the Rust is under `cargo test -p caelza-gateway -- api_world::jobs::`.
These pins keep the pieces saying the same thing.
"""
from __future__ import annotations

import re
import shutil
import subprocess
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parents[1]
OVERLAY = REPO_ROOT / "runtime" / "overlay"
WEB = OVERLAY / "web" / "src"
GATEWAY = OVERLAY / "crates" / "caelza-gateway" / "src"
RUST = (GATEWAY / "api_world_jobs.rs").read_text(encoding="utf-8")
WORLD_RS = (GATEWAY / "api_world.rs").read_text(encoding="utf-8")
CLIENT = (WEB / "lib" / "jobs.ts").read_text(encoding="utf-8")
LOGIC = (WEB / "pages" / "jobs.logic.ts").read_text(encoding="utf-8")
LOGIC_TEST = (WEB / "pages" / "jobs.logic.test.ts").read_text(encoding="utf-8")
HOME_TEST = (WEB / "pages" / "home.logic.test.ts").read_text(encoding="utf-8")
PAGE = (WEB / "pages" / "Jobs.tsx").read_text(encoding="utf-8")
HOME_CARDS = (WEB / "pages" / "HomeTown.tsx").read_text(encoding="utf-8")
PATCH = (REPO_ROOT / "runtime" / "patches" / "0044-jobs.patch").read_text(encoding="utf-8")


def test_the_patch_touches_only_what_it_claims_and_its_number_is_its_own():
    files = re.findall(r"^\+\+\+ b/(.+)$", PATCH, flags=re.M)
    assert files == [
        "crates/caelza-gateway/src/lib.rs",
        "web/src/components/layout/Header.tsx",
        "web/src/components/layout/Layout.tsx",
        "web/src/lib/i18n.ts",
        "web/src/router/lazyPages.tsx",
        "web/src/router/router.tsx",
    ], files
    numbers = sorted(p.name[:4] for p in (REPO_ROOT / "runtime" / "patches").glob("*.patch"))
    assert numbers.count("0044") == 1
    assert "\r" not in PATCH, "patches are LF only"


def test_the_gateway_routes_every_job_tap_and_nothing_else():
    for route, handler in (
        ('"/api/world/jobs", get(', "handle_jobs_get"),
        ('"/api/world/jobs/claim", post(', "handle_jobs_claim"),
        ('"/api/world/jobs/submit", post(', "handle_jobs_submit"),
        ('"/api/world/jobs/drop", post(', "handle_jobs_drop"),
        ('"/api/world/jobs/report", post(', "handle_jobs_report"),
    ):
        assert f"+        .route({route}api_world::jobs::{handler}))" in PATCH, route
        assert f"pub async fn {handler}(" in RUST, handler
    assert '#[path = "api_world_jobs.rs"]\npub mod jobs;' in WORLD_RS
    assert 'pub const JOB_ACTIONS: &[&str] = &["jobs", "job_claim", "job_submit", "job_drop", "job_report"];' in RUST
    assert RUST.count("require_auth(&state, &headers)") == 2


def test_nothing_spends_rc_and_anything_that_would_sits_behind_the_switch():
    # posting holds RC: it is not carried, and if it ever is, the switch guards it
    assert '"job_post"' not in RUST.split("pub const JOB_ACTIONS")[1].split(";")[0]
    assert 'matches!(town_body.get("action").and_then(Value::as_str), Some("job_post"))' in RUST
    assert "if jobs_cost(&town_body) {\n        if let Err(r) = spend_gate(&town) {" in RUST


def test_the_card_has_the_list_claim_hand_in_drop_report_mine_and_the_balance():
    for mark in ("data-jobs-balance", "data-jobs-list", "data-jobs-claim=", "data-jobs-current", "data-jobs-proof",
                 "data-jobs-where", "data-jobs-steps", "data-jobs-submit", "data-jobs-drop", "data-jobs-report=", "data-jobs-mine"):
        assert mark in PAGE, mark
    for call in ("claimJob(j.id, who)", "submitJob(h.body, who)", "dropJob(who)", "reportJob(j.id, why, who)"):
        assert call in PAGE, call
    assert "askConfirm({ title: fill(W.confirm_drop" in PAGE and "askText({ title: fill(W.report_ask" in PAGE
    assert 'to="/jobs"' in HOME_CARDS
    assert '+        <Route path="/jobs" element={<Jobs />} />' in PATCH
    assert "+    'nav.jobs': \"Jobs\"," in PATCH


def test_the_client_talks_only_to_the_gateway():
    for path in ("'/api/world/jobs'", "'/api/world/jobs/claim'", "'/api/world/jobs/submit'", "'/api/world/jobs/drop'", "'/api/world/jobs/report'"):
        assert path in CLIENT, path
    assert "fetch(" not in CLIENT.replace("apiFetch(", "")


def test_the_logic_is_tested():
    assert "import './jobs.logic.test.ts';" in HOME_TEST
    for name in ("fill", "rc", "isBounty", "reward", "claimBlock", "claimStatus", "handInBody", "currentJob", "dueText"):
        assert f"export function {name}(" in LOGIC and name in LOGIC_TEST, name


@pytest.mark.skipif(shutil.which("node") is None, reason="node is not installed")
def test_the_logic_suite_passes():
    r = subprocess.run(
        ["node", "--experimental-strip-types", "--test", str(WEB / "pages" / "jobs.logic.test.ts")],
        capture_output=True, text=True, timeout=120,
    )
    assert r.returncode == 0, r.stdout + r.stderr
