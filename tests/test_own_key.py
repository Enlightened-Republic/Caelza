"""Your own key on the agent you already have.

The full wizard (/quickstart, "Advanced setup") only makes a NEW agent: with the
phone's `main` there it refused ("agent `main` already exists") or made a second
agent with the key, so the owner's own agent never got it and its model list
never showed it. The Simple Dashboard's three brain cards did nothing when
tapped, and /setup, with an agent there, had no way to its brain at all.

Now changing the brain writes onto the agent that is there (web lib/brain.ts,
its rules in lib/brain.logic.ts, the same config keys as the app's
FirstRun.keyConfig), reloads the Runtime and reads the agent back; the cards are
buttons (the app's own Set up with Cael at that door through
window.caelzaShell.openSetup, else /setup?brain=<door>); "soon" is disabled.
"""
from __future__ import annotations

import re
import shutil
import subprocess
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parents[1]
WEB = REPO_ROOT / "runtime" / "overlay" / "web" / "src"
SETUP = (WEB / "pages" / "setup" / "Setup.tsx").read_text(encoding="utf-8")
SETUP_TEST = (WEB / "pages" / "setup" / "setup.logic.test.ts").read_text(encoding="utf-8")
BRAIN = (WEB / "lib" / "brain.ts").read_text(encoding="utf-8")
BRAIN_LOGIC = (WEB / "lib" / "brain.logic.ts").read_text(encoding="utf-8")
DASH = (WEB / "components" / "SimpleDashboard.tsx").read_text(encoding="utf-8")
APP = REPO_ROOT / "android" / "app" / "src" / "main" / "java" / "tech" / "enlightenedrepublic" / "caelza"
BRIDGE = (APP / "web" / "ShellBridge.kt").read_text(encoding="utf-8")
MAIN = (APP / "MainActivity.kt").read_text(encoding="utf-8")
FIRST_RUN = (APP / "firstrun" / "FirstRun.kt").read_text(encoding="utf-8")
FIRST_RUN_ACTIVITY = (APP / "firstrun" / "FirstRunActivity.kt").read_text(encoding="utf-8")


def test_changing_the_brain_never_goes_through_the_wizard_that_makes_a_new_agent():
    # The writes: provider entry, one patch, a reload, the agent read back.
    assert "createMapKey(`providers.models.${staged.provider_type}`, staged.alias)" in BRAIN
    assert "await patchConfig([...ops, ...extra])" in BRAIN
    assert "await reloadDaemon()" in BRAIN
    assert "brainTook(readBack, staged)" in BRAIN
    assert "quickstartApply" not in BRAIN
    # The page: a brain change on the agent that is there goes to giveBrain before any create.
    rebrain = SETUP[SETUP.index("const rebrainTo = async"):SETUP.index("const apply = async")]
    assert "giveBrain(target, door, staged)" in rebrain and "quickstartApply" not in rebrain
    apply = SETUP[SETUP.index("const apply = async"):]
    assert apply.index("if (rebrain)") < apply.index("quickstartApply(")


def test_the_web_writes_the_same_keys_as_the_app():
    # FirstRun.keyConfig: providers.models.<id>.default.api_key / .model, agents.main.model_provider.
    assert '"providers.models.${provider.id}.default.api_key"' in FIRST_RUN
    assert '"agents.main.model_provider" to provider.alias' in FIRST_RUN
    assert "`providers.models.${staged.provider_type}.${staged.alias}`" in BRAIN_LOGIC
    assert "`agents.${agent}.model_provider`" in BRAIN_LOGIC


def test_setup_with_an_agent_there_has_a_way_to_its_brain():
    assert 'brainDoor(params.get("brain"))' in SETUP
    assert "data-setup-change-brain" in SETUP, "Meet your agent offers Change its brain"
    assert "data-setup-give-brain" in SETUP, "an agent with no brain gets a button, not directions elsewhere"
    # The copy that sent phone owners away to the app and computer owners to the wizard is gone.
    assert "on a computer, use Advanced setup below" not in SETUP
    assert "(makes a separate, new agent)" in SETUP
    # The key box keeps the keyboard helper.
    assert "keepFocusedFieldInView()" in SETUP


def test_every_brain_card_is_a_button_and_soon_is_disabled():
    cards = DASH[DASH.index("BRAIN_CHOICES.map"):]
    assert "<button" in cards and 'type="button"' in cards and "onClick={choose}" in cards
    assert 'role="listitem"' not in DASH, "the cards were display-only list items"
    assert "disabled={disabled}" in cards and 'aria-disabled={disabled ? "true" : undefined}' in cards
    assert "brainCardAction(b.kind, !!b.soon, shellCanOpenSetup())" in cards
    assert "shellOpenSetup(action.door)" in cards and "navigate(action.to)" in cards


def test_the_app_opens_set_up_with_cael_at_a_door():
    assert "fun openSetup(door: String?)" in BRIDGE and "@JavascriptInterface\n    fun openSetup" in BRIDGE
    assert "putExtra(FirstRun.EXTRA_DOOR, door)" in MAIN
    assert "FirstRun.doorFrom(intent.getStringExtra(FirstRun.EXTRA_DOOR))" in FIRST_RUN_ACTIVITY
    # From the cards: saved, then the Runtime restarts on it and the dashboard comes back.
    after = FIRST_RUN_ACTIVITY[FIRST_RUN_ACTIVITY.index("private fun afterBrain()"):]
    after = after[: after.index("\n    }\n") + 6]
    assert "RuntimeService.restart(this)" in after and "finish()" in after
    assert FIRST_RUN_ACTIVITY.count("runOnUiThread { afterBrain() }") == 2, "both doors"
    assert "openSetup" in BRAIN


def test_the_web_suite_runs_the_brain_logic_test():
    assert 'import "../../lib/brain.logic.test.ts";' in SETUP_TEST


def test_no_key_is_written_into_the_repo():
    for text in (BRAIN_LOGIC, (WEB / "lib" / "brain.logic.test.ts").read_text(encoding="utf-8")):
        assert not re.search(r"sk-(ant|proj|or)-[A-Za-z0-9_-]{8,}", text)


@pytest.mark.skipif(shutil.which("node") is None, reason="node not installed")
def test_the_brain_logic_suite_passes():
    out = subprocess.run(
        ["node", "--experimental-strip-types", "--test", str(WEB / "lib" / "brain.logic.test.ts")],
        capture_output=True, text=True, timeout=120,
    )
    assert out.returncode == 0, out.stdout + out.stderr
