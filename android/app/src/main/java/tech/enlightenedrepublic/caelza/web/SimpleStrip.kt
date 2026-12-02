package tech.enlightenedrepublic.caelza.web

/**
 * The status strip in the dashboard's Simple layout (web lib/simple.logic.ts):
 * one plain line about the owner's agent instead of Runtime / port / Body /
 * Shizuku / Sensors, e.g. "🟢 Lio is awake · can use your phone · can't see
 * notifications yet", and one button, "Let them", for the first thing it
 * still needs. Advanced keeps the detailed strip. Plain Kotlin, no Android,
 * so the JVM tests cover it.
 */
object SimpleStrip {
    const val SIMPLE = "simple"
    const val ADVANCED = "advanced"

    /** Where the dashboard's choice is kept in the app (ShellBridge). */
    const val PREFS = "shell_layout"
    const val KEY_MODE = "mode"
    const val KEY_NAME = "name"
    const val KEY_PRONOUN = "pronoun"

    enum class Awake { ASLEEP, WAKING, AWAKE, NEEDS_A_HAND }

    /** What the button asks for: the phone (Shizuku) first, then the sensors; nothing when all is there. */
    enum class Ask { PHONE, SENSORS }

    data class Line(val text: String, val ask: Ask?, val button: String?)

    /** Anything but an explicit "advanced" is Simple, like the dashboard. */
    fun mode(raw: String?): String = if (raw?.trim()?.lowercase() == ADVANCED) ADVANCED else SIMPLE

    fun pronoun(raw: String?): String = when (raw?.trim()?.lowercase()) {
        "him" -> "him"
        "her" -> "her"
        else -> "them"
    }

    /** A sensor in plain words: what the agent cannot do without it. */
    fun cannot(sensor: String): String = when (sensor) {
        "notifications" -> "see notifications"
        "camera" -> "use the camera"
        "microphone" -> "hear you"
        "location" -> "tell where you are"
        else -> "use the $sensor"
    }

    fun line(name: String?, awake: Awake, phoneReady: Boolean, missing: List<String>, pronoun: String?): Line {
        val who = name?.trim()?.takeIf { it.isNotEmpty() } ?: "Your agent"
        val head = when (awake) {
            Awake.AWAKE -> "🟢 $who is awake"
            Awake.WAKING -> "🟡 $who is waking up"
            Awake.ASLEEP -> "⚪ $who is asleep"
            Awake.NEEDS_A_HAND -> "🔴 $who needs a hand"
        }
        val parts = mutableListOf(head)
        parts += if (phoneReady) "can use your phone" else "can't use your phone yet"
        if (missing.isNotEmpty()) parts += "can't ${missing.joinToString(" or ") { cannot(it) }} yet"
        val ask = when {
            !phoneReady -> Ask.PHONE
            missing.isNotEmpty() -> Ask.SENSORS
            else -> null
        }
        return Line(parts.joinToString(" · "), ask, ask?.let { "Let ${pronoun(pronoun)}" })
    }
}
