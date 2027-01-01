"""Skills from ClawHub on the Skills page, each behind a review and the owner's yes.

The gateway's api_clawhub.rs talks to ClawHub (the dashboard's CSP keeps the
browser on the gateway), caches the catalog for offline, reviews a skill and
holds the install gate; components/SkillsHub.tsx is the shelf, the review and
Cael's safety talk; lib/clawhub.logic.ts is the plain-words part, under node's
test runner here. The gate's Rust tests run in CI (`cargo test -p
caelza-gateway --lib api_clawhub::`). These pins keep the pieces saying the
same thing: no install without the owner's yes, flagged skills never install,
Cael says it in plain words and his corpus can answer follow-ups.
"""
from __future__ import annotations

import json
import re
import shutil
import subprocess
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parents[1]
OVERLAY = REPO_ROOT / "runtime" / "overlay"
WEB = OVERLAY / "web" / "src"
GATEWAY = (OVERLAY / "crates" / "caelza-gateway" / "src" / "api_clawhub.rs").read_text(encoding="utf-8")
PATCH = (REPO_ROOT / "runtime" / "patches" / "0052-skills-clawhub.patch").read_text(encoding="utf-8")
HUB = (WEB / "components" / "SkillsHub.tsx").read_text(encoding="utf-8")
CLIENT = (WEB / "lib" / "clawhub.ts").read_text(encoding="utf-8")
LOGIC = (WEB / "lib" / "clawhub.logic.ts").read_text(encoding="utf-8")
FAQ = (REPO_ROOT / "guide" / "FAQ.md").read_text(encoding="utf-8")
CORPUS = REPO_ROOT / "guide" / "corpus.jsonl"
CI = (REPO_ROOT / ".github" / "workflows" / "ci.yml").read_text(encoding="utf-8")


def test_the_patch_registers_the_module_and_the_page_only():
    files = re.findall(r"^\+\+\+ b/(.+)$", PATCH, flags=re.M)
    assert files == ["crates/caelza-gateway/src/lib.rs", "web/src/pages/Skills.tsx"], files
    assert "+pub mod api_clawhub;" in PATCH
    for route, handler in [
        ("/api/clawhub/browse", "get(api_clawhub::handle_browse)"),
        ("/api/clawhub/review", "get(api_clawhub::handle_review)"),
        ("/api/clawhub/install", "post(api_clawhub::handle_install)"),
    ]:
        assert f'+        .route("{route}", {handler})' in PATCH
    assert "get(api_clawhub::handle_installed).delete(api_clawhub::handle_remove)" in PATCH
    assert "+import { SkillsHub } from '@/components/SkillsHub';" in PATCH
    assert "<SkillsHub agent={selectedAlias} onChanged={handleReload} />" in PATCH
    # Every handler the patch names exists, behind the dashboard's auth.
    for h in ("handle_browse", "handle_review", "handle_install", "handle_installed", "handle_remove"):
        assert f"pub async fn {h}(" in GATEWAY
    assert GATEWAY.count("require_auth(&state, &headers)") == 5


def test_the_install_is_refused_without_the_owners_yes_before_anything_is_fetched():
    body = GATEWAY.split("pub async fn handle_install(", 1)[1].split("\npub ", 1)[0]
    refuse = body.index("if !req.confirm {")
    assert refuse < body.index("live_review("), "the yes is checked before ClawHub is asked"
    assert body.index("check_install(&req, &review.token, &review.gate, review.official)") < body.index("std::fs::write(&dest")
    # What was reviewed is what installs: fetched again, the token compared, every file's hash checked.
    assert "if sha256_hex(&bytes) != f.sha256" in body
    assert "audit_skill_directory_with_options(&staging, opts)" in body
    assert body.index("audit_skill_directory_with_options") < body.index("std::fs::rename(&staging, &target)")


def test_flagged_skills_are_blocked_and_unverified_ones_need_the_extra_tick():
    gate = GATEWAY.split("pub fn gate(", 1)[1].split("\npub fn ", 1)[0]
    for blocked in ('scan.status == "malicious"', 'scan.status == "suspicious"', 'scan.status == "pending"',
                    "moderation.malware_blocked", "moderation.removed || moderation.hidden", "moderation.suspicious",
                    "looks_like_script"):
        assert blocked in gate, blocked
    assert "if !official {" in gate and "Level::Danger" in gate
    assert "let needs_extra_ok = level != Level::Ok;" in gate
    check = GATEWAY.split("pub fn check_install(", 1)[1].split("\n}\n", 1)[0]
    assert "if gate.needs_extra_ok && !req.accept_risk" in check
    assert "StatusCode::FORBIDDEN" in check and "StatusCode::CONFLICT" in check


def test_simple_blocks_unverified_makers_on_the_gateway_and_the_page():
    # The gateway decides from the layout the request names; anything but "advanced" is Simple.
    assert '!layout.map(str::trim).is_some_and(|l| l.eq_ignore_ascii_case("advanced"))' in GATEWAY
    check = GATEWAY.split("pub fn check_install(", 1)[1].split("\n}\n", 1)[0]
    assert "gate_for_layout(gate.clone(), official, is_simple(req.layout.as_deref()))" in check
    assert check.index("gate_for_layout(") < check.index("if gate.level == Level::Blocked")
    assert "pub layout: Option<String>," in GATEWAY.split("pub struct InstallRequest", 1)[1].split("}", 1)[0]
    # The review shows Simple its block (fresh and saved copies), and Simple's catalog is verified only.
    review = GATEWAY.split("pub async fn handle_review(", 1)[1].split("\npub ", 1)[0]
    assert review.count("gate_for_layout(") == 2
    assert "let official_only = is_simple(q.layout.as_deref()) ||" in GATEWAY
    # The page names its layout on every call and hides the switch in Simple.
    for call in ("browseClawHub(query, officialOnly, layout)", "reviewClawHubSkill(item.owner, item.slug, layout)",
                 "installClawHubSkill(review, agent, consent, layout)", "installGate(review, consent, layout)",
                 "gateFor(review, layout)"):
        assert call in HUB, call
    assert "const officialOnly = simple || officialChoice;" in HUB
    switch = HUB.index("Verified makers only\n")
    assert HUB.rfind("{!simple && (", 0, switch) > HUB.rfind("</Button>", 0, switch)
    assert "layout," in LOGIC.split("export function installBody(", 1)[1].split("\n}\n", 1)[0]
    # Cael and the FAQ say the same.
    assert "In Simple, Caelza only installs skills from verified makers." in LOGIC
    assert "In Simple, only skills from verified makers can be\ninstalled" in FAQ
    # Listings that live on another site stay listed (a link, not installable).
    assert "Lives on another site" in LOGIC and "it.installable ?" in HUB


def test_the_catalog_is_cached_respects_clawhub_and_links_back():
    assert 'pub const CLAWHUB: &str = "https://clawhub.ai";' in GATEWAY
    assert "Fetch::Slow" in GATEWAY and '"retry-after"' in GATEWAY, "429 and Retry-After are honoured"
    assert "CACHE_FRESH_SECS" in GATEWAY and '"offline": offline' in GATEWAY
    assert 'format!("{CLAWHUB}/{owner}/skills/{slug}")' in GATEWAY, "the canonical page"
    assert "nonSuspiciousOnly=true" in GATEWAY
    # No endorsement claimed; the page says ClawHub is run by others.
    assert "isn't a promise it's safe" in HUB
    assert "On ClawHub" in HUB and "Full safety report on ClawHub" in HUB


def test_the_browser_never_talks_to_clawhub_and_installs_only_from_the_review():
    assert "clawhub.ai" not in CLIENT and "fetch(" not in CLIENT.replace("apiFetch(", "")
    assert HUB.count("installClawHubSkill(") == 1
    install = HUB.split("const install = async () => {", 1)[1].split("};", 1)[0]
    assert "if (!review || !gate.ok || busy) return;" in install
    assert "I understand, install" in HUB
    assert "window.confirm" not in HUB and "confirm(" not in HUB.replace("askConfirm(", "")
    assert "askConfirm({" in HUB, "Remove asks first, in the app's own dialog"


def test_the_skills_talk_shows_once_and_on_the_button():
    assert "if (skillsTalkDue(storage())) setTalk(true);" in HUB
    assert "What should I know?" in HUB and "onClick={() => setTalk(true)}" in HUB
    assert "markSkillsTalkSeen(storage())" in HUB
    assert 'export const SKILLS_TALK_SEEN = "caelza_skills_cael_seen";' in LOGIC, "the old key, so nobody sees it twice"


FAQ_SECTIONS = (
    "What is a skill, and where do new ones come from?",
    "Are skills from ClawHub safe?",
    "What does Caelza check before installing a skill?",
    "How do I tell what a skill will do?",
    "What do the warnings on a skill mean?",
    "How do I remove a skill I installed?",
    "Does the skills list work offline?",
)


def test_cael_can_answer_follow_ups_from_his_corpus():
    rows = [json.loads(l) for l in CORPUS.read_text(encoding="utf-8").splitlines() if l.strip()]
    for title in FAQ_SECTIONS:
        assert f"## {title}" in FAQ, title
        hits = [r for r in rows if title in r["title"]]
        assert hits, f"{title} is not in the corpus (python3 scripts/cael_corpus.py build)"
        # Small enough for the phone's model beside his prompt (CHUNK_CHARS).
        assert all(len(r["content"]) <= 900 for r in hits)
    asset = REPO_ROOT / "android" / "app" / "src" / "main" / "assets" / "cael-corpus.jsonl"
    assert asset.read_bytes() == CORPUS.read_bytes()


def test_ci_runs_the_gates_rust_tests():
    assert 'run: "cargo test --locked -p caelza-gateway --lib api_clawhub::"' in CI


@pytest.mark.skipif(shutil.which("node") is None, reason="node not installed")
def test_the_logic_suite_passes():
    out = subprocess.run(
        ["node", "--experimental-strip-types", "--test", str(WEB / "lib" / "clawhub.logic.test.ts")],
        capture_output=True,
        text=True,
    )
    assert out.returncode == 0, out.stdout + out.stderr
