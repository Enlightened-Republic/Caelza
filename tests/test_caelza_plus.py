"""Caelza Plus / Pro in the app.

The Caelza Plus card in Connections (overlay pages/connections/PlusCard.tsx,
lib/plus.ts, rules in lib/plus.logic.ts) saves the key from the person's email
(a Whop license key or a Stripe `cz_` key) as `custom.caelza_plus`: the relay's
/v1 address, the key in the Runtime's secret store, and a device id in
`extra_headers.X-Caelza-Device` (the relay holds a key to 3 devices). The card's
numbers come from the relay's GET /v1/me, asked by the Runtime
(api_caelza_plus.rs, wired by patch 0061) so a saved key never comes back to the
page. Each agent has its own Model list with a Caelza Plus group
(pages/connections/ModelPicker.tsx). Nothing ever switches by itself (Hailey
2026-12-17): Plus gets no backup list and is never one, and when its credits run
out the chat shows the relay's words plus a hint (patch 0061, friendlyAgentError).
"""
from __future__ import annotations

import re
import shutil
import subprocess
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parents[1]
WEB = REPO_ROOT / "runtime" / "overlay" / "web" / "src"
LIB = WEB / "lib"
PAGES = WEB / "pages" / "connections"
GATEWAY = REPO_ROOT / "runtime" / "overlay" / "crates" / "caelza-gateway" / "src"
PATCH_PATH = REPO_ROOT / "runtime" / "patches" / "0061-caelza-plus.patch"


def read(p: Path) -> str:
    return p.read_text(encoding="utf-8")


CARD = read(PAGES / "PlusCard.tsx")
PLUS = read(LIB / "plus.ts")
LOGIC = read(LIB / "plus.logic.ts")
PICKER = read(PAGES / "ModelPicker.tsx")
PAGE = read(PAGES / "Connections.tsx")
BACKUP = read(LIB / "backupBrains.logic.ts")
RUST = read(GATEWAY / "api_caelza_plus.rs")
PATCH = PATCH_PATH.read_bytes().decode("utf-8")


def test_the_patch_only_wires_the_route_the_test_suite_and_the_chats_words():
    files = re.findall(r"^\+\+\+ b/(.+)$", PATCH, flags=re.M)
    assert files == [
        "crates/caelza-gateway/src/lib.rs",
        "web/package.json",
        "web/src/contexts/AgentContext.tsx",
    ], files
    assert "+pub mod api_caelza_plus;" in PATCH
    assert "get(api_caelza_plus::handle_plus_get).post(api_caelza_plus::handle_plus_post)" in PATCH
    assert '"/api/caelza/plus"' in PATCH
    assert "src/lib/plus.logic.test.ts" in PATCH
    assert "+  const plus = plusChatWords(raw);" in PATCH
    numbers = sorted(p.name[:4] for p in (REPO_ROOT / "runtime" / "patches").glob("*.patch"))
    assert numbers.count("0061") == 1


def test_the_card_is_on_the_connections_page():
    assert "<PlusCard st={st} onChanged={refresh} />" in PAGE
    assert 'id="plus"' in CARD
    # The Simple dashboard's "Faster" card opens it.
    assert '"/connections#plus"' in read(LIB / "brain.logic.ts")


def test_a_saved_key_is_never_read_back_or_shown():
    for src in (PLUS, CARD):
        for line in src.splitlines():
            if "api_key" in line or "X-Caelza-Device" in line:
                assert ".value" not in line, line
    # Only "populated" is asked of the key.
    assert 'e.path === `${PLUS_PREFIX}.api_key` && e.populated === true' in LOGIC
    # The box empties before the save runs.
    save = CARD[CARD.index("const save = async"):CARD.index("const useForOwner = async")]
    assert save.index('setKey("")') < save.index("await savePlus(")
    # The numbers kept on this device have no key in them.
    assert "snapshotJson(me, Date.now())" in PLUS


def test_the_runtime_asks_the_relay_so_the_dashboard_csp_stays_self():
    assert '"/api/caelza/plus"' in PLUS
    assert "fetch(" not in CARD and "fetch(" not in PLUS.replace("apiFetch(", "")
    assert 'format!("{base}/me")' in RUST
    assert '.header("Authorization", format!("Bearer {key}"))' in RUST
    assert "req.header(DEVICE_HEADER, d)" in RUST
    # The error from a failed call is not passed back (it could hold the request).
    assert 'Err(_) => Json(json!({"configured": true, "status": Value::Null' in RUST


def test_save_writes_the_device_id_once_and_moves_no_agent():
    assert 'export const DEVICE_HEADER_PATH = `${PLUS_PREFIX}.extra_headers.${DEVICE_HEADER}`;' in LOGIC
    assert "if (!have.device)" in LOGIC
    ops = LOGIC[LOGIC.index("export function plusOps"):LOGIC.index("export function hasDevice")]
    assert "agents." not in ops
    # Remove keeps the device id, so saving a key again doesn't use up another device.
    remove = PLUS[PLUS.index("export async function removePlus"):]
    assert "deleteProp(`${PLUS_PREFIX}.api_key`)" in remove
    assert "deleteMapKey" not in remove


def test_one_plans_page_and_manage_billing_per_shop():
    assert 'export const PLANS_URL = "https://www.enlightenedrepublic.tech/caelza/plans/";' in LOGIC
    assert "href={PLANS_URL}" in CARD
    assert "href={manageUrl(billing)}" in CARD
    assert 'export const WHOP_MANAGE_URL = "https://whop.com/hub";' in LOGIC


def test_nothing_switches_by_itself():
    assert "if (neverSwitches(primary)) return out;" in BACKUP
    assert "!neverSwitches(r)" in BACKUP
    assert "export const SUBSCRIPTION: { ref: string; label: string } | null = null;" in BACKUP
    # The Model list says so, and the chat's hint points back to it.
    assert "nothing switches by itself" in PICKER
    assert "Pick another model for this agent in Connections → Model, or get a credit pack" in LOGIC


def test_cael_may_use_plus_through_the_same_list():
    model_logic = read(LIB / "modelPicker.logic.ts")
    assert 'return agent === GUIDE ? ["plus", "free", "local"] : ["key", "plus", "free", "local"];' in model_logic


def test_no_real_key_is_written_into_the_repo():
    shapes = re.compile(r"cz_[A-Za-z0-9_-]{40,}|ws_[A-Za-z0-9]{20,}|sk_live_[A-Za-z0-9]{10,}|apik_[A-Za-z0-9]{20,}")
    for f in [*PAGES.glob("*"), *LIB.glob("plus*"), GATEWAY / "api_caelza_plus.rs", PATCH_PATH, Path(__file__)]:
        assert not shapes.search(read(f)), f


@pytest.mark.skipif(shutil.which("node") is None, reason="node not installed")
def test_the_plus_logic_suite_passes():
    out = subprocess.run(["node", "--experimental-strip-types", "--test", str(LIB / "plus.logic.test.ts")], capture_output=True, text=True, timeout=120)
    assert out.returncode == 0, out.stdout + out.stderr
