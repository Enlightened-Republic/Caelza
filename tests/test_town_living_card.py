"""The Ether Hollow card: a budget of 0 is said once, places by name, one reading of the RC.

A QA pass on a phone found the card contradicting itself. "Lives here" was on with a
monthly budget of 0, and the card said "About 1440 check-ins a month at this pace. The
budget is 0, so it never checks in on its own", "0 turns the day plan off" right above
"No plan for today yet. On its first hour your agent is asked to write one.", and
"Lio · RC unknown · at at the_pond." while the passport showed 76 RC.

0 still means off (nothing spends the owner's model credits unasked). The card now says
that once, offers a budget worked out from its own arithmetic as one tap, and no other
line promises a check-in or a plan the budget rules out. A place is shown by name through
one helper, and the RC is read one way everywhere. The rules are in the web suites
(`townPlace.logic.test.ts`, `townBudget.logic.test.ts`); this file runs them and checks
the wiring.
"""
import re
import shutil
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
WEB = ROOT / "runtime" / "overlay" / "web" / "src"


def read(rel: str) -> str:
    return (WEB / rel).read_text(encoding="utf-8")


PLACE = read("lib/townPlace.logic.ts")
BUDGET = read("lib/townBudget.logic.ts")
CARD = read("pages/connect/World.tsx")
CARD_LOGIC = read("pages/connect/world.logic.ts")
HUB = read("pages/hub.logic.ts")
HUB_PAGE = read("pages/TownHub.tsx")
HUB_API = read("lib/townHub.ts")
HOME = read("pages/home.logic.ts")
HOME_TOWN = read("pages/home.town.logic.ts")
TOWN = read("pages/town.logic.ts")
CHECK_IN = read("lib/checkIn.logic.ts")

SUITES = [
    "lib/townPlace.logic.test.ts",
    "lib/townBudget.logic.test.ts",
    "lib/checkIn.logic.test.ts",
    "pages/home.logic.test.ts",
    "pages/home.town.logic.test.ts",
    "pages/hub.logic.test.ts",
    "pages/town.logic.test.ts",
    "pages/connect/world.logic.test.ts",
]


def test_the_logic_suites_pass():
    node = shutil.which("node")
    if not node:
        pytest.skip("node is not installed")
    run = subprocess.run(
        [node, "--experimental-strip-types", "--test", *SUITES],
        cwd=WEB, capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=300,
    )
    assert run.returncode == 0, run.stdout[-4000:] + run.stderr[-2000:]


# --- A budget of 0 ---------------------------------------------------------

def test_zero_still_means_off_and_nothing_is_written_without_a_tap():
    # The budget is only written by the owner's Save or by the suggestion's button.
    assert CARD.count("budgetOps(") == 1
    assert "onClick={() => void takeBudget(livesView.suggest!.visits, livesView.suggest!.every)}" in CARD
    assert 'data-world-action="budget"' in CARD
    # No effect sets a budget on its own: takeBudget is called from that one button.
    assert CARD.count("takeBudget(") == 1
    assert "const takeBudget = async (visits: number, pace: number) => {" in CARD
    # The write is the budget alone, capped the way the typed one is.
    assert "value: Math.min(1000, Math.max(0, Math.floor(visitsMonth)))" in CARD_LOGIC


def test_the_card_says_it_once_and_drops_the_pace_line_at_zero():
    # At 0 the plain sentence replaces the "at this pace" line; it is not printed beside it.
    assert "{livesView.budget <= 0 ? (" in CARD
    assert "{noBudgetLine(me?.agent?.name ?? state.name, livesView.lives.on)}" in CARD
    assert CARD.count("noBudgetLine(") == 1
    zero, rest = CARD.split("{livesView.budget <= 0 ? (", 1)[1].split(") : (", 1)
    assert "livesView.cost.line" not in zero
    assert "livesView.cost.line" in rest
    # The suggestion is offered where the problem is: Lives here on, budget 0.
    assert "{livesView.lives.on && livesView.suggest ? (" in CARD
    # It comes from the card's own arithmetic, at the slowest pace it offers.
    assert "const slowest = CHECKIN_CHOICES[CHECKIN_CHOICES.length - 1]!;" in CARD
    assert "suggestBudget(checkinsPerWeek(hoursGrid, slowest), checkinsPerMonth(hoursGrid, slowest)" in CARD


def test_the_words_promise_nothing_at_zero_and_name_no_price():
    assert "until you set a monthly budget. The budget is 0, which means off." in BUDGET
    assert "No day plan: the budget is 0, which turns it off." in BUDGET
    # The card does not know what a run costs: no price anywhere in these words.
    assert not re.search(r"[$€£]\s?\d|\d\s?(cents?|dollars?)\b", BUDGET)


def test_the_day_plan_and_the_passport_page_use_the_same_empty_line():
    # The card: the old i18n line that promised a plan is no longer printed.
    assert 't("world.plan_none")' not in CARD
    assert "emptyPlanLine({ budget: state.plan.budget.visits_month, livesOn: state.plan.lives?.on === true, runs: state.plan.runs })" in CARD
    # "0 of 0 used this month, 0 left." is gone too.
    assert 't("world.plan_used")' not in CARD
    assert "usedLine(state.plan.budget.used, state.plan.budget.visits_month, state.plan.budget.left)" in CARD
    # The Ether Hollow page's Day tab.
    assert "{noPlanLine(hub)}" in HUB_PAGE
    assert "{HUB_WORDS.no_plan}" not in HUB_PAGE
    assert "return emptyPlanLine({ budget: p.budget.visits_month, livesOn: p.lives?.on === true, runs: p.runs === true });" in HUB


def test_saving_with_no_budget_does_not_say_it_checks_in():
    assert "const noBudget = on && state.plan.budget.visits_month <= 0;" in CARD
    assert "It does not check in on its own until you set a monthly budget." in CARD
    assert 'setNotice(visits > 0 ? t("world.plan_saved") : "Saved. The budget is 0, so nothing runs on its own.");' in CARD


# --- Places by name, one reading of the RC -----------------------------------

def test_the_passport_line_is_built_in_one_place():
    assert "passportLine(me.agent?.name ?? state.name, rcText(rc), place)" in CARD
    # The strings that made "RC unknown" and "at at" are not used any more.
    for key in ("world.passport\"", "world.rc_unknown", "world.at_place", "world.place_unknown"):
        assert key not in CARD, key
    assert "const rc = passportRc(me) ?? undefined;" in CARD
    assert "[name.trim(), rc.trim(), where ? `at ${where}` : ''].filter(Boolean).join(' · ') + '.'" in PLACE


def test_every_card_goes_through_the_one_helper():
    imp = "from '../lib/townPlace.logic.ts';"
    for name, text in (("hub", HUB), ("home", HOME), ("home.town", HOME_TOWN), ("town", TOWN)):
        assert imp in text, name
    assert 'from "../../lib/townPlace.logic.ts";' in CARD_LOGIC
    # The two older copies of the rule are gone: one re-exports the helper, one calls it.
    assert "export { placeName };" in HUB
    assert "export function placeName(" not in HUB
    assert "return placeName(place);" in HOME_TOWN
    assert PLACE.count("export function placeName(") == 1
    # Home's Town tile, the Town tab's two lines, the card's plan lines, a friend's "in town at".
    assert "const place = placeName(town.me?.agent?.place);" in HOME
    assert "return `at ${placeName(p.place)}: ${p.doing.trim()}" in HOME
    assert TOWN.count("placeName(r.me?.agent?.place)") == 2
    assert "${placeName(slot.place)}" in CARD_LOGIC and "${placeName(now.place)}" in CARD_LOGIC
    assert "return text.startsWith(lead) ? `${lead}${placeName(text.slice(lead.length))}` : text;" in HOME_TOWN
    assert "doing: doingNow(f.doing)," in HOME_TOWN
    # No card prints the passport's place or rc straight from the town's answer.
    for name, text in (("home", HOME), ("town", TOWN), ("card", CARD)):
        assert "passport?.rc;" not in text, name


def test_the_towns_own_names_are_learned_from_its_ground_plan():
    assert "learnPlaces(hub?.map?.places);" in HUB_API
    assert "const name = known.get(key(text));" in PLACE
    assert "if (name) return name;" in PLACE


# --- The chat page's check-in line -------------------------------------------

def test_the_check_in_line_does_not_claim_a_look_every_hour():
    assert "looks around ${everyText" not in CHECK_IN
    assert "checks what is new ${everyText(a.every_minutes)}, takes a longer look around ${a.free ? \"twice a day\" : \"a few times a day\"}" in CHECK_IN
    # What it rests on: the Runtime's own numbers for the longer look.
    rust = (ROOT / "runtime" / "overlay" / "crates" / "caelza-runtime" / "src" / "check_in.rs").read_text(encoding="utf-8")
    assert "pub const LOOK_EVERY_HOURS: i64 = 6;" in rust
    assert "pub const FREE_LOOK_EVERY_HOURS: i64 = 12;" in rust
