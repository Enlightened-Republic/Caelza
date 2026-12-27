package tech.enlightenedrepublic.caelza.mind

import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.InetAddress
import java.net.ServerSocket
import java.net.URL

/**
 * Which loopback port the app's Mind listens on, and whether what listens
 * there is the app's own.
 *
 * The brain service's usual port is 18790, and a phone can have something
 * else on it: a Mind in Termux, another app's. That one answers `/health`
 * like ours and refuses our agents' keys, so "something answers" proves
 * nothing. The rule: a port is ours when a key this app minted is accepted
 * there. When the port the Mind used last is taken by something that is not
 * ours, the Mind moves to a free port and says where it is in a one-line file
 * the Runtime's memory backend reads on every call
 * ([MindRuntime.publishUrl], `LIVE_URL_FILE` in xanima.rs), so nothing has to
 * be reconfigured or restarted.
 */
object MindPort {
    /** What the supervisor does next: start the Mind on `port`, or use the one of ours already there. */
    data class Choice(val port: Int, val adopt: Boolean, val moved: Boolean)

    /**
     * - the saved port is free: start there;
     * - it is taken by a Mind that accepts our key (ours, from before the app was restarted): use it;
     * - it is taken by anything else: start on a free port.
     */
    fun choose(saved: Int, taken: (Int) -> Boolean, ours: (Int) -> Boolean, free: () -> Int): Choice = when {
        !taken(saved) -> Choice(saved, adopt = false, moved = false)
        ours(saved) -> Choice(saved, adopt = true, moved = false)
        else -> Choice(free(), adopt = false, moved = true)
    }

    private val loopback: InetAddress get() = InetAddress.getByName("127.0.0.1")

    /** Whether something holds `port` on loopback (anything: it need not speak HTTP). */
    fun taken(port: Int): Boolean = try {
        ServerSocket(port, 1, loopback).use { false }
    } catch (_: Exception) {
        true
    }

    /** A loopback port nothing holds right now. */
    fun free(): Int = ServerSocket(0, 1, loopback).use { it.localPort }
}

/** Asks the Mind on a port one thing with one key. */
object MindProbe {
    /**
     * Whether the service on `port` accepts `token`: one read (`brain_stats`)
     * over its MCP endpoint. Another app's Mind answers 401; nothing listening,
     * or something that is not a Mind, is a plain no.
     */
    fun accepts(port: Int, token: String, timeoutMs: Int = 4_000): Boolean {
        val body = JSONObject()
            .put("jsonrpc", "2.0").put("id", 1).put("method", "tools/call")
            .put("params", JSONObject().put("name", "brain_stats").put("arguments", JSONObject().put("format", "json")))
            .toString()
        return try {
            val conn = URL("http://127.0.0.1:$port/mcp").openConnection() as HttpURLConnection
            try {
                conn.connectTimeout = timeoutMs
                conn.readTimeout = timeoutMs
                conn.requestMethod = "POST"
                conn.doOutput = true
                conn.setRequestProperty("Authorization", "Bearer $token")
                conn.setRequestProperty("Accept", "application/json, text/event-stream")
                conn.setRequestProperty("Content-Type", "application/json")
                conn.outputStream.use { it.write(body.toByteArray()) }
                if (conn.responseCode != 200) return false
                val reply = conn.inputStream.bufferedReader().use { it.readText() }
                reply.contains("\"result\"") && !reply.contains("\"isError\":true")
            } finally {
                conn.disconnect()
            }
        } catch (_: Exception) {
            false
        }
    }

    /** The agents among `tokens` (alias to key) whose key the service on `port` does not accept. */
    fun refused(port: Int, tokens: Map<String, String>, check: (Int, String) -> Boolean = { p, t -> MindProbe.accepts(p, t) }): List<String> =
        tokens.filter { (_, token) -> !check(port, token) }.keys.sorted()

    /** What the owner reads when the Mind that answers is not this app's own. */
    fun notOurs(port: Int, agents: List<String>): String =
        "The memory service answering on this phone (port $port) did not accept ${agents.joinToString(", ")}'s key, " +
            "so it is not Caelza's own. Another app may be running one. Memory was not turned on and nothing was changed."
}
