package tech.enlightenedrepublic.caelza.checkin

import org.json.JSONObject
import java.io.File

/**
 * One message an agent wrote its person on its own (the Runtime's check_in.rs):
 * a line of `<install root>/check-in/outbox.jsonl`. The Runtime appends one
 * whenever the agent decides something is worth telling; the phone watches
 * the file ([CheckInWatcher]) and posts each new one as a notification that
 * opens the agent's chat. Pure, so the JVM tests cover it.
 */
data class CheckInNote(
    val id: Long,
    val at: Long,
    val agent: String,
    val name: String,
    val text: String,
    val kind: String,
    val held: Boolean,
    val to: List<String>,
) {
    /** The phone tells the owner: it went to the app and is not waiting for the daily update. */
    fun forPhone(): Boolean = !held && "app" in to && text.isNotBlank()

    /** The notification's title: the agent's name, or the daily update's. */
    fun title(fallback: String): String {
        val who = name.ifBlank { agent.ifBlank { fallback } }
        return if (kind == "digest") "$who's day" else who
    }

    /** The dashboard's chat for this agent: where tapping the notification goes. */
    fun chatPath(): String? = chatPathFor(agent)

    companion object {
        const val DIR = "check-in"
        const val FILE = "outbox.jsonl"

        /** An agent alias the chat route can carry: letters, digits, `_`, `-`, `.`; up to 64. */
        fun aliasOk(alias: String): Boolean =
            alias.isNotEmpty() && alias.length <= 64 && alias.all { it.isLetterOrDigit() || it == '_' || it == '-' || it == '.' } && alias != "." && alias != ".."

        fun chatPathFor(alias: String): String? = if (aliasOk(alias)) "/agent/$alias" else null

        fun parse(line: String): CheckInNote? {
            val o = try {
                JSONObject(line.trim())
            } catch (_: Exception) {
                return null
            }
            val id = o.optLong("id", 0)
            val text = o.optString("text", "").trim()
            if (id <= 0 || text.isEmpty()) return null
            val to = o.optJSONArray("to")?.let { a -> (0 until a.length()).map { a.optString(it) } } ?: emptyList()
            return CheckInNote(
                id = id,
                at = o.optLong("at", 0),
                agent = o.optString("agent", "").trim(),
                name = o.optString("name", "").trim(),
                text = text,
                kind = o.optString("kind", "note").ifBlank { "note" },
                held = o.optBoolean("held", false),
                to = to,
            )
        }

        fun parseAll(text: String): List<CheckInNote> = text.lineSequence().mapNotNull { parse(it) }.toList()

        /** The notes the phone has not told the owner about yet, oldest first. */
        fun newFor(notes: List<CheckInNote>, shownId: Long): List<CheckInNote> =
            notes.filter { it.id > shownId && it.forPhone() }.sortedBy { it.id }

        fun dir(configDir: File): File = File(configDir, DIR)

        fun file(configDir: File): File = File(dir(configDir), FILE)

        fun read(configDir: File): List<CheckInNote> {
            val f = file(configDir)
            if (!f.isFile) return emptyList()
            return try {
                parseAll(f.readText())
            } catch (_: Exception) {
                emptyList()
            }
        }
    }
}
