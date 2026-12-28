package tech.enlightenedrepublic.caelza.mind

import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

/**
 * The agent's personality as its traits in the Mind, on a phone.
 *
 * The inner life (moods, needs, wants, bonds) follows who the agent is: the
 * personality the owner picked on the first run becomes
 * `brain.innerLife.traitsByAgent.<agent>` in the service's `config.json`. On
 * a PC the Memory page's install writes it (api_mind_install.rs, its `config`
 * stage); the phone app installs the Mind itself, so it asks the gateway for
 * the same thing: `POST /api/mind/traits`, which reads each agent's files and
 * leaves an entry the owner edited alone.
 *
 * The service reads `config.json` when it starts, so traits written while it
 * runs need one restart of the Mind; `written` says whether that is so.
 */
class MindTraits(
    private val http: (url: String, token: String?) -> Reply = ::post,
) {
    data class Reply(val code: Int, val body: String)

    /** `written`: something new went into the Mind's config. `detail`: one line for the log. */
    data class Result(val ok: Boolean, val written: Boolean, val detail: String)

    fun sync(gatewayPort: Int, token: String?): Result {
        val reply = try {
            http("http://127.0.0.1:$gatewayPort/api/mind/traits", token)
        } catch (e: Exception) {
            return Result(false, false, "the gateway did not answer: ${e.message ?: e.javaClass.simpleName}")
        }
        if (reply.code !in 200..299) return Result(false, false, "HTTP ${reply.code} from the gateway's traits route")
        return try {
            val json = JSONObject(reply.body)
            val agents = json.optJSONArray("agents")
            val lines = mutableListOf<String>()
            if (agents != null) for (i in 0 until agents.length()) {
                val a = agents.optJSONObject(i) ?: continue
                val traits = a.optJSONArray("traits")
                val words = if (traits == null) "" else (0 until traits.length()).joinToString(", ") { traits.optString(it) }
                lines += "${a.optString("agent")}: ${words.ifEmpty { "none" }} (${a.optString("outcome")})"
            }
            Result(true, json.optBoolean("written", false), "traits: " + lines.joinToString("; ").ifEmpty { "no agents" })
        } catch (e: Exception) {
            Result(false, false, "the traits answer was not understood: ${e.message}")
        }
    }

    companion object {
        fun post(url: String, token: String?): Reply {
            val conn = URL(url).openConnection() as HttpURLConnection
            try {
                conn.connectTimeout = 10_000
                conn.readTimeout = 30_000
                conn.requestMethod = "POST"
                conn.doOutput = true
                conn.setRequestProperty("Content-Type", "application/json")
                if (!token.isNullOrEmpty()) conn.setRequestProperty("Authorization", "Bearer $token")
                conn.outputStream.use { it.write("{}".toByteArray()) }
                val code = conn.responseCode
                val stream = if (code in 200..299) conn.inputStream else conn.errorStream
                return Reply(code, stream?.bufferedReader()?.use { it.readText() } ?: "")
            } finally {
                conn.disconnect()
            }
        }
    }
}
