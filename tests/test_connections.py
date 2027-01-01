"""Connections, Caelza Free and the model picker.

Connections is a Simple place with every key in one spot (overlay
pages/connections/Connections.tsx, its rules in lib/connections.logic.ts): the
brain, Maton and ElevenLabs, each saved where the existing pages already keep
that key, tested, removable, and never shown again. Caelza Free (lib/freeTier*)
points the agent at ER's relay (relay/), which holds our provider keys on the
server; turning it on needs crash and error reports on (lib/errorReports*). The
model picker (pages/connections/ModelPicker.tsx, lib/modelPicker.logic.ts)
writes the agent's model through lib/brain.ts giveBrain, the path Set up uses.
Patch 0054 wires the page, the menu icon and the error listener.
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
PAGE_DIR = WEB / "pages" / "connections"
RELAY = REPO_ROOT / "relay"
PATCH = (REPO_ROOT / "runtime" / "patches" / "0054-connections.patch").read_text(encoding="utf-8")


def read(p: Path) -> str:
    return p.read_text(encoding="utf-8")


PAGE = read(PAGE_DIR / "Connections.tsx")
PICKER = read(PAGE_DIR / "ModelPicker.tsx")
CONN = read(LIB / "connections.ts")
FREE = read(LIB / "freeTier.ts")
FREE_LOGIC = read(LIB / "freeTier.logic.ts")
REPORTS = read(LIB / "errorReports.ts")
SIMPLE = read(LIB / "simple.logic.ts")

SUITES = [
    LIB / "connections.logic.test.ts",
    LIB / "freeTier.logic.test.ts",
    LIB / "errorReports.logic.test.ts",
    LIB / "modelPicker.logic.test.ts",
    LIB / "plus.logic.test.ts",
    LIB / "brainScreen.logic.test.ts",
    LIB / "openrouterOauth.logic.test.ts",
]


def test_connections_is_a_simple_place_and_the_patch_wires_it():
    assert '{ to: "/connections", label: "Connections"' in SIMPLE
    files = re.findall(r"^\+\+\+ b/(.+)$", PATCH, flags=re.M)
    assert files == [
        "web/src/components/layout/Sidebar.tsx",
        "web/src/main.tsx",
        "web/src/router/lazyPages.tsx",
        "web/src/router/router.tsx",
    ], files
    assert "+  connections: KeyRound," in PATCH
    assert '+        <Route path="/connections" element={<Connections />} />' in PATCH
    assert "+installErrorReports();" in PATCH
    assert "\r" not in PATCH, "patches are LF only"
    numbers = sorted(p.name[:4] for p in (REPO_ROOT / "runtime" / "patches").glob("*.patch"))
    assert numbers.count("0054") == 1


def test_a_saved_key_is_never_read_back_or_shown():
    # Reads ask only whether a secret is populated; no value of an api_key or Authorization is read.
    assert ".populated === true" in CONN
    for line in CONN.splitlines():
        if "api_key" in line or "Authorization" in line:
            assert ".value" not in line, line
    # The page shows the status line, never the key or a piece of it (no slice / keyEcho of a saved key).
    assert "keyStatus(isSet)" in PAGE
    assert "keyEcho" not in PAGE and ".slice(-4)" not in PAGE
    # The box empties before the save runs.
    save = PAGE[PAGE.index("const save = async"):PAGE.index("const runTest = async")]
    assert save.index('setKey("")') < save.index("await saveKey(")


def test_keys_go_where_the_existing_pages_keep_them():
    assert 'giveBrain(st.agent, "key", { provider_type: brain.kind, alias: KEY_ALIAS' in CONN
    assert "serverOps(MATON.name, MATON.url, MATON.timeout, bearer(k), st.agent, st.bundles)" in CONN
    assert "patchConfig(elevenOps(k))" in CONN
    assert "quickstartApply" not in CONN


def test_the_test_button_states():
    run = PAGE[PAGE.index("const runTest = async"):PAGE.index("const remove = async")]
    assert 'setTest({ kind: "testing" })' in run
    assert 'setTest({ kind: "ok" })' in run
    assert 'setTest({ kind: "error", message: words(e) })' in run
    assert "disabled={!canTest(isSet, test)}" in PAGE


def test_a_model_change_goes_to_the_agent_it_was_picked_for():
    # One list per agent: a pick moves that agent only (its own copy of a shared brain when its model
    # differs, lib/ownBrain.ts), through Set up's own write, with no key in it.
    assert "await pointAgent(agent, provider, plan.model, doorFor(agent, source), st);" in PICKER
    assert "await giveBrain(agent, door, modelStaged(target, model));" in read(LIB / "ownBrain.ts")
    assert "st.agents.map((a) => <AgentModelRow" in PICKER
    assert "quickstartApply" not in PICKER
    assert "getCatalogModels(kind, alias)" in PICKER
    model_logic = read(LIB / "modelPicker.logic.ts")
    assert 'door: source === "local" ? "local" : "key"' in model_logic
    assert 'if (agent === GUIDE || source === "local") return "local";' in model_logic


def test_caelza_free_is_gated_on_error_reports_and_off_by_default():
    assert 'export const FREE_RELAY_DEFAULT = "https://caelza-free-relay.vercel.app/v1";' in FREE_LOGIC
    assert "freeBlock({ relay, errorReports: reports, accepted })" in PAGE
    assert "disabled={busy || block !== null || !st}" in PAGE
    assert "{FREE_DISCLAIMER}" in PAGE
    assert 'reportsOn(localStorage.getItem(REPORTS_KEY))' in REPORTS
    assert "if (!errorReportsOn()) return;" in REPORTS


def test_the_relay_never_needs_a_key_in_the_app():
    app_side = [WEB, REPO_ROOT / "android" / "app" / "src" / "main"]
    for root in app_side:
        for f in root.rglob("*"):
            if f.suffix not in {".ts", ".tsx", ".kt", ".json"}:
                continue
            text = f.read_text(encoding="utf-8", errors="ignore")
            for name in ("OPENROUTER_API_KEY", "NVIDIA_NIM_API_KEY", "UPSTASH_REDIS_REST_TOKEN"):
                assert name not in text, f"{f}: {name}"
    # The provider Caelza Free writes is an address and nothing else.
    assert "fields: { uri: base }" in FREE_LOGIC
    # The relay reads its keys from the environment only.
    relay = read(RELAY / "lib" / "relay.mjs")
    assert "e.OPENROUTER_API_KEY" in relay and "e.NVIDIA_NIM_API_KEY" in relay
    assert "request.headers.get(\"authorization\")" not in relay.lower()


def test_no_real_key_is_written_into_the_repo():
    shapes = re.compile(r"sk-or-v1-[0-9a-f]{20,}|nvapi-[A-Za-z0-9_-]{30,}|sk-(?:proj|ant)-[A-Za-z0-9_-]{30,}")
    mine = [*PAGE_DIR.glob("*"), *LIB.glob("connections*"), *LIB.glob("freeTier*"), *LIB.glob("errorReports*"), *LIB.glob("modelPicker*"), *LIB.glob("plus*")]
    mine += [f for f in RELAY.rglob("*") if f.is_file()] + [Path(__file__)]
    for f in mine:
        assert not shapes.search(f.read_text(encoding="utf-8", errors="ignore")), f


@pytest.mark.skipif(shutil.which("node") is None, reason="node not installed")
@pytest.mark.parametrize("suite", SUITES, ids=lambda p: p.name)
def test_the_logic_suites_pass(suite: Path):
    out = subprocess.run(["node", "--experimental-strip-types", "--test", str(suite)], capture_output=True, text=True, timeout=120)
    assert out.returncode == 0, out.stdout + out.stderr


@pytest.mark.skipif(shutil.which("node") is None, reason="node not installed")
def test_the_relay_suite_passes():
    out = subprocess.run(["node", "--test", str(RELAY / "test" / "relay.test.mjs")], capture_output=True, text=True, timeout=120)
    assert out.returncode == 0, out.stdout + out.stderr
