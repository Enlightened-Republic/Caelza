"""Caelza Plus / Pro in the app.

The Caelza Plus card in Connections (overlay pages/connections/PlusCard.tsx,
lib/plus.ts, rules in lib/plus.logic.ts) saves the `cz_` key from the person's
email (Stripe on the plans page is the only way to pay) as `custom.caelza_plus`: the relay's
/v1 address, the key in the Runtime's secret store, and a device id in
`extra_headers.X-Caelza-Device` (the relay holds a key to 3 devices). The card's
numbers come from the relay's GET /v1/me, asked by the Runtime
(api_caelza_plus.rs, wired by patch 0061) so a saved key never comes back to the
page. Every agent, Cael too, has the same Model list of every model there is
(pages/connections/ModelPicker.tsx) and its own model on any brain: on a brain
another agent is on with a different model it gets its own copy of the entry
(`<type>.<alias>__<agent>`, api_caelza_brains.rs, the key copied inside the
Runtime; lib/ownBrain.ts). Nothing ever switches by itself (Hailey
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
BRAINS = read(GATEWAY / "api_caelza_brains.rs")
OWN = read(LIB / "ownBrain.ts")
OWN_LOGIC = read(LIB / "ownBrain.logic.ts")
CONN = read(LIB / "connections.ts")
PATCH = PATCH_PATH.read_bytes().decode("utf-8")


def test_the_patch_only_wires_the_route_the_test_suite_and_the_chats_words():
    files = re.findall(r"^\+\+\+ b/(.+)$", PATCH, flags=re.M)
    assert files == [
        "crates/caelza-gateway/src/lib.rs",
        "web/package.json",
        "web/src/contexts/AgentContext.tsx",
    ], files
    assert "+pub mod api_caelza_plus;" in PATCH
    assert "+pub mod api_caelza_brains;" in PATCH
    assert "get(api_caelza_plus::handle_plus_get).post(api_caelza_plus::handle_plus_post)" in PATCH
    assert '"/api/caelza/plus"' in PATCH
    assert '.route("/api/caelza/brains", post(api_caelza_brains::handle_brains_post))' in PATCH
    assert "src/lib/plus.logic.test.ts" in PATCH
    assert "src/lib/ownBrain.logic.test.ts" in PATCH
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


def test_one_plans_page_and_manage_billing_always_goes_there():
    assert 'export const PLANS_URL = "https://www.enlightenedrepublic.tech/caelza/plans/";' in LOGIC
    assert "export const MANAGE_URL = `${PLANS_URL}#billing`;" in LOGIC
    assert "href={PLANS_URL}" in CARD
    assert "href={manageUrl()}" in CARD
    # Stripe is the only way to pay: no Whop link or Whop words anywhere on the card or in its rules.
    for src in (CARD, LOGIC):
        assert "whop.com" not in src.lower()
    assert "Whop" not in CARD
    assert "Paste the cz_ key from your email" in CARD


def test_nothing_switches_by_itself():
    assert "if (neverSwitches(primary)) return out;" in BACKUP
    assert "!neverSwitches(r)" in BACKUP
    assert "export const SUBSCRIPTION: { ref: string; label: string } | null = null;" in BACKUP
    # The Model list says so, and the chat's hint points back to it.
    assert "nothing switches by itself" in PICKER
    assert "Pick another model for this agent in Connections → Model, or get a credit pack" in LOGIC


def test_every_agent_cael_too_gets_the_same_list_and_cael_still_only_explains():
    model_logic = read(LIB / "modelPicker.logic.ts")
    for gone in ("sourcesFor", "groupsFor", "sharedWith"):
        assert gone not in model_logic and gone not in PICKER, gone
    assert "caelMayUsePlus" not in LOGIC
    assert "Shares this brain" not in PICKER
    assert "turnOffFree(GUIDE)" not in PICKER and "turnOffFree(GUIDE)" not in CARD
    # Cael stays on his short profiles whatever he thinks with.
    assert 'if (agent === GUIDE || source === "local") return "local";' in model_logic


def test_each_agent_its_own_model_through_its_own_copy_and_the_key_never_reaches_the_page():
    # The copy is made inside the Runtime; the page only names the brain, the agent and the model.
    assert 'JSON.stringify({ op: "own", base, agent, model })' in OWN
    assert "api_key" not in OWN and "api_key" not in OWN_LOGIC
    assert "clone_slot(models, family, alias, &copy)" in BRAINS
    assert "caelza_config::for_each_model_provider_slot!(emit_clone)" in BRAINS
    # Nothing in the answer carries a key: only refs.
    for answer in ('json!({"provider": provider})', 'json!({"updated": updated})', 'json!({"removed": removed})'):
        assert answer in BRAINS, answer
    # A copy only when another agent is on the brain with a different model.
    assert "if (others.length === 0) return b;" in OWN_LOGIC
    # A new key reaches the copies; copies no agent is on go, on every read and after a removal.
    assert "await syncCopies(PLUS_REF)" in CARD
    assert "await syncCopies(base)" in CONN
    assert "await tidyCopies();" in CARD and CONN.count("await tidyCopies();") >= 2
    # The Runtime writes through the gateway's own authorised, persisted path.
    assert "authorize_config_write(" in BRAINS and "persist_and_swap(" in BRAINS


def test_no_real_key_is_written_into_the_repo():
    shapes = re.compile(r"cz_[A-Za-z0-9_-]{40,}|ws_[A-Za-z0-9]{20,}|sk_live_[A-Za-z0-9]{10,}|apik_[A-Za-z0-9]{20,}")
    for f in [*PAGES.glob("*"), *LIB.glob("plus*"), *LIB.glob("ownBrain*"), GATEWAY / "api_caelza_plus.rs", GATEWAY / "api_caelza_brains.rs", PATCH_PATH, Path(__file__)]:
        assert not shapes.search(read(f)), f


@pytest.mark.skipif(shutil.which("node") is None, reason="node not installed")
def test_the_plus_logic_suite_passes():
    out = subprocess.run(
        ["node", "--experimental-strip-types", "--test", str(LIB / "plus.logic.test.ts"), str(LIB / "ownBrain.logic.test.ts")],
        capture_output=True,
        text=True,
        timeout=120,
    )
    assert out.returncode == 0, out.stdout + out.stderr
