package tech.enlightenedrepublic.caelza.web

/**
 * The Advanced status strip while the dashboard is on screen. Its three lines
 * (Runtime, Body, Sensors) sat above every page, and on a phone they took room
 * the chat needs. With the dashboard showing, the Body and Sensors lines now
 * fold under the Runtime line: a tap on that line opens them, a second tap
 * folds them, and the choice is kept. A line that still needs the owner (the
 * Body not serving or Shizuku not ready; a sensor not granted) never folds, so
 * its button stays in reach. Without the dashboard (first run, a stopped
 * Runtime) the strip is whole, as it was. Simple has its own one line
 * ([SimpleStrip]). Plain Kotlin, no Android, so the JVM tests cover it.
 */
object StripFold {
    /** Where the owner's choice is kept in the app. */
    const val PREFS = "status_strip"
    const val KEY_OPEN = "open"

    /** The mark at the end of the Runtime line: there is more under it, or it is open. */
    const val FOLDED_HINT = " ▾"
    const val OPEN_HINT = " ▴"

    /** Which detail lines show, and the mark on the Runtime line ("" when nothing can fold). */
    data class Rows(val body: Boolean, val sensors: Boolean, val hint: String)

    fun rows(dashboard: Boolean, open: Boolean, bodyReady: Boolean, sensorsReady: Boolean): Rows = when {
        !dashboard -> Rows(body = true, sensors = true, hint = "")
        open -> Rows(body = true, sensors = true, hint = OPEN_HINT)
        else -> Rows(body = !bodyReady, sensors = !sensorsReady, hint = FOLDED_HINT)
    }
}
