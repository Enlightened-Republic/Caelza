"""The app's status strip folds its detail while the dashboard is on screen.

In Advanced the strip above the dashboard has three lines (Runtime, Body,
Sensors). With the dashboard showing, the Body and Sensors lines fold under
the Runtime line so the page below, the chat most of all, has the room. A tap
on the Runtime line opens them and a second tap folds them; a line that still
needs the owner never folds. The rule is web/StripFold.kt with its JVM test
(StripFoldTest.kt); this file checks the wiring in the shell. The dashboard's
side of the same change is tests/test_chat_options.py.
"""
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
ANDROID = ROOT / "android" / "app" / "src"
KT = ANDROID / "main" / "java" / "tech" / "enlightenedrepublic" / "caelza"
MAIN = (KT / "MainActivity.kt").read_text(encoding="utf-8")
FOLD = (KT / "web" / "StripFold.kt").read_text(encoding="utf-8")
LAYOUT = (ANDROID / "main" / "res" / "layout" / "activity_main.xml").read_text(encoding="utf-8")


def test_the_apps_strip_folds_its_detail_lines_while_the_dashboard_shows():
    # The rule is plain Kotlin with its own JVM test.
    assert "fun rows(dashboard: Boolean, open: Boolean, bodyReady: Boolean, sensorsReady: Boolean): Rows" in FOLD
    assert (ANDROID / "test" / "java" / "tech" / "enlightenedrepublic" / "caelza" / "web" / "StripFoldTest.kt").is_file()
    # Without the dashboard the strip is whole; a line that needs the owner never folds.
    assert '!dashboard -> Rows(body = true, sensors = true, hint = "")' in FOLD
    assert "else -> Rows(body = !bodyReady, sensors = !sensorsReady, hint = FOLDED_HINT)" in FOLD
    # The shell asks the rule, keyed on the dashboard actually being on screen.
    assert "dashboard = binding.dashboard.visibility == View.VISIBLE," in MAIN
    assert "bodyReady = RuntimeService.body.value.serving && ShizukuStatus.state() == ShizukuStatus.State.READY," in MAIN
    assert "binding.bodyRow.visibility = if (simple || !rows.body) View.GONE else View.VISIBLE" in MAIN
    assert "binding.sensorsRow.visibility = if (simple || rows.sensors) View.VISIBLE else View.GONE" in MAIN


def test_a_tap_on_the_runtime_line_opens_the_strip_and_the_choice_is_kept():
    tap = MAIN.split("binding.runtimeStatus.setOnClickListener {")[1].split("\n        }\n")[0]
    # Advanced only, and only with the dashboard on screen.
    assert "if (shell?.simple != false || binding.dashboard.visibility != View.VISIBLE) return@setOnClickListener" in tap
    assert "stripOpen = !stripOpen" in tap and "renderStrip()" in tap
    assert "putBoolean(StripFold.KEY_OPEN, stripOpen)" in tap
    assert "getSharedPreferences(StripFold.PREFS, MODE_PRIVATE).getBoolean(StripFold.KEY_OPEN, false)" in MAIN
    # The Runtime line carries the mark that says there is more, and is tall enough to tap.
    assert 'val hint = if (shell?.simple == false) stripRows().hint else ""' in MAIN
    line = LAYOUT.split('android:id="@+id/runtimeStatus"')[1].split("/>")[0]
    assert 'android:minHeight="36dp"' in line
    # Stop stays on the Runtime line; Logs and Update are on the Body line, one tap away.
    assert 'android:id="@+id/toggleButton"' in LAYOUT.split('android:id="@+id/bodyRow"')[0]
    body_row = LAYOUT.split('android:id="@+id/bodyRow"')[1].split('android:id="@+id/sensorsRow"')[0]
    assert 'android:id="@+id/logsButton"' in body_row and 'android:id="@+id/updateButton"' in body_row
    # Showing or hiding the dashboard draws the strip again.
    show = MAIN.split("private fun showDashboard(show: Boolean) {")[1].split("\n    }\n")[0]
    assert "renderStrip()" in show
