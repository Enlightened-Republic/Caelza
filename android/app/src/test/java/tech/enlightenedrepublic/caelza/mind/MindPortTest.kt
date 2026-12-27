package tech.enlightenedrepublic.caelza.mind

import com.sun.net.httpserver.HttpServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.ServerSocket

/**
 * Whose Mind is on the port. A phone can have another Mind on the usual port (one in Termux,
 * another app's): it answers `/health` like ours and refuses our keys. The first test build
 * took it for its own and switched the agent's memory to it. Here a foreign listener stands on
 * the port and the app has to tell it from its own and move.
 */
class MindPortTest {
    private val servers = mutableListOf<HttpServer>()

    @After
    fun stop() = servers.forEach { it.stop(0) }

    /** A Mind that accepts exactly `key` (null: none, a stranger's): `/health` open, `/mcp` behind the bearer. */
    private fun mind(key: String?, toolError: Boolean = false): Int {
        val server = HttpServer.create(InetSocketAddress(InetAddress.getByName("127.0.0.1"), 0), 0)
        server.createContext("/health") { ex ->
            val body = """{"status":"ok","version":"0.8.0"}""".toByteArray()
            ex.sendResponseHeaders(200, body.size.toLong())
            ex.responseBody.use { it.write(body) }
        }
        server.createContext("/mcp") { ex ->
            ex.requestBody.readBytes()
            val ok = key != null && ex.requestHeaders.getFirst("Authorization") == "Bearer $key"
            val body = when {
                !ok -> """{"error":"unauthorized"}"""
                toolError -> """{"jsonrpc":"2.0","id":1,"result":{"content":[{"type":"text","text":"Error: nope"}],"isError":true}}"""
                else -> """{"jsonrpc":"2.0","id":1,"result":{"content":[{"type":"text","text":"{\"brains\":[]}"}]}}"""
            }.toByteArray()
            ex.sendResponseHeaders(if (ok) 200 else 401, body.size.toLong())
            ex.responseBody.use { it.write(body) }
        }
        server.start()
        servers += server
        return server.address.port
    }

    @Test
    fun a_mind_is_ours_only_when_it_accepts_our_key() {
        val ours = mind("swt_ours")
        assertTrue(MindProbe.accepts(ours, "swt_ours"))
        // Another app's Mind: it is there and healthy, and it refuses our key.
        val foreign = mind("swt_theirs")
        assertFalse(MindProbe.accepts(foreign, "swt_ours"))
        assertFalse(MindProbe.accepts(mind(null), "swt_ours"))
        // An answer that is a tool error is not an acceptance, and neither is silence.
        assertFalse(MindProbe.accepts(mind("swt_ours", toolError = true), "swt_ours"))
        assertFalse(MindProbe.accepts(MindPort.free(), "swt_ours", timeoutMs = 500))

        // Every agent's key is tried: the ones refused are named, and the owner reads plain words.
        val keys = mapOf("main" to "swt_ours", "cael" to "swt_other")
        assertEquals(listOf("cael"), MindProbe.refused(ours, keys))
        assertEquals(listOf("cael", "main"), MindProbe.refused(foreign, keys))
        val said = MindProbe.notOurs(18790, listOf("cael", "main"))
        assertTrue(said.contains("did not accept cael, main's key") && said.contains("not Caelza's own") && said.contains("nothing was changed"))
        assertFalse("no command line for the owner", said.contains("token mint") || said.contains("xanima-server"))
    }

    @Test
    fun a_foreign_listener_on_the_minds_port_moves_the_mind_and_ours_is_used_as_it_is() {
        val key = "swt_ours"
        val taken = { port: Int -> MindPort.taken(port) }
        val oursAt = { port: Int -> MindProbe.accepts(port, key) }
        var asked = 0
        val free = { asked++; 45_678 }

        // Nothing on the port: start there.
        val idle = MindPort.free()
        assertEquals(MindPort.Choice(idle, adopt = false, moved = false), MindPort.choose(idle, taken, oursAt, free))

        // Another app's Mind is there (the first phone test): move to a free port, never adopt it.
        val foreign = mind("swt_theirs")
        assertEquals(MindPort.Choice(45_678, adopt = false, moved = true), MindPort.choose(foreign, taken, oursAt, free))
        assertEquals(1, asked)

        // A Mind of ours is there already (it outlived a restart of the app): use it.
        val ours = mind(key)
        assertEquals(MindPort.Choice(ours, adopt = true, moved = false), MindPort.choose(ours, taken, oursAt, free))

        // Something that is no Mind at all holds the port: also a move.
        ServerSocket(0, 1, InetAddress.getByName("127.0.0.1")).use { other ->
            assertTrue(MindPort.taken(other.localPort))
            assertEquals(MindPort.Choice(45_678, adopt = false, moved = true), MindPort.choose(other.localPort, taken, oursAt, free))
        }
        assertFalse(MindPort.taken(MindPort.free()))
    }

    @Test
    fun the_traits_are_asked_of_the_gateway_and_a_restart_follows_only_when_something_was_written() {
        val seen = mutableListOf<Pair<String, String?>>()
        val written = MindTraits { url, token ->
            seen += url to token
            MindTraits.Reply(200, """{"agents":[{"agent":"main","traits":["curious","warm","playful"],"outcome":"written"},{"agent":"cael","traits":[],"outcome":"no personality the Mind knows"}],"written":true,"restart_needed":false}""")
        }.sync(42617, "paired")
        assertEquals(listOf("http://127.0.0.1:42617/api/mind/traits" to "paired"), seen)
        assertTrue(written.ok && written.written)
        assertEquals("traits: main: curious, warm, playful (written); cael: none (no personality the Mind knows)", written.detail)

        val unchanged = MindTraits { _, _ -> MindTraits.Reply(200, """{"agents":[{"agent":"main","traits":["curious"],"outcome":"unchanged"}],"written":false}""") }.sync(42617, null)
        assertTrue(unchanged.ok && !unchanged.written)
        // A gateway that says no, or nothing: no restart, and a line for the log.
        val refused = MindTraits { _, _ -> MindTraits.Reply(401, "") }.sync(42617, null)
        assertFalse(refused.ok || refused.written)
        assertTrue(refused.detail.contains("HTTP 401"))
        val down = MindTraits { _, _ -> throw java.io.IOException("connection refused") }.sync(42617, null)
        assertFalse(down.ok || down.written)
        assertTrue(down.detail.contains("connection refused"))
        assertFalse(MindTraits { _, _ -> MindTraits.Reply(200, "not json") }.sync(42617, null).ok)
    }
}
