package tech.enlightenedrepublic.caelza.mind

import org.apache.commons.compress.archivers.tar.TarArchiveEntry
import org.apache.commons.compress.archivers.tar.TarArchiveOutputStream
import org.apache.commons.compress.compressors.gzip.GzipCompressorOutputStream
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import tech.enlightenedrepublic.caelza.runtime.Fetch
import tech.enlightenedrepublic.caelza.runtime.ReleaseInstaller
import java.io.ByteArrayOutputStream
import java.io.File
import java.security.MessageDigest

/**
 * The Mind inside the app: the release's Mind for this phone pulled, checked and laid out
 * beside the Runtime's versions, the agents' tokens minted through it, the inner life turned
 * on, the owner's switch. `bin/node` here is a shell script standing in for Node, the way the
 * release installer's tests stand a script in for `caelza`.
 */
class MindRuntimeTest {
    @get:Rule
    val tmp = TemporaryFolder()

    private fun sha256Hex(bytes: ByteArray): String = MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }

    /** The archive the way mind/android/pack.py lays it out; `node` answers `token mint` and records how it was called. */
    private fun archive(withCli: Boolean = true, mintWorks: Boolean = true): ByteArray {
        val d = '$'
        // The arguments are `cli.js token mint --agent <alias> ...`: the fake token carries the alias (the fifth word) back.
        val answer = if (mintWorks) """echo "{\"tokenId\":\"t1\",\"token\":\"swt_${d}5\"}"""" else """echo '{"error":"nope"}'"""
        val script = """
            #!/bin/sh
            echo "${d}LD_LIBRARY_PATH|${d}XANIMA_HOME_OVERRIDE|${d}OPENSSL_CONF|${d}*" >> "${d}HOME/node-calls.txt"
            if [ "${d}2" = token ] && [ "${d}3" = list ]; then cat "${d}HOME/token-list.json" 2>/dev/null; exit 0; fi
            if [ "${d}2" = token ]; then echo "note: a line before the answer"; $answer; fi
        """.trimIndent() + "\n"
        val out = ByteArrayOutputStream()
        TarArchiveOutputStream(GzipCompressorOutputStream(out)).use { tar ->
            fun add(path: String, content: String, mode: Int) {
                val bytes = content.toByteArray()
                tar.putArchiveEntry(TarArchiveEntry(path).apply { size = bytes.size.toLong(); this.mode = mode })
                tar.write(bytes)
                tar.closeArchiveEntry()
            }
            add("bin/node", script, 0b111_101_101)
            add("lib/libc++_shared.so", "not really a library", 0b110_100_100)
            add("etc/cert.pem", "-----BEGIN CERTIFICATE-----\n", 0b110_100_100)
            if (withCli) add(MindRuntime.CLI, "// xanima-server\n", 0b110_100_100)
            add("mind/node_modules/better-sqlite3/index.mjs", "// the node:sqlite shim\n", 0b110_100_100)
            add("MANIFEST.json", "{}\n", 0b110_100_100)
        }
        return out.toByteArray()
    }

    /** A release that holds the Mind's archive and its `.sha256`, and counts what was asked for. */
    private class Canned(version: String, bytes: ByteArray, sha: String?) : Fetch {
        val calls = mutableListOf<String>()
        private val url = MindRuntime.assetUrl(ReleaseInstaller.DEFAULT_REPO, version)
        private val urls = buildMap {
            put(url, bytes)
            if (sha != null) put("$url.sha256", "$sha  ${MindRuntime.assetName(version)}\n".toByteArray())
        }

        override fun get(url: String, accept: String): ByteArray {
            calls += url
            return urls[url] ?: throw IllegalStateException("HTTP 404 for $url")
        }
    }

    @Test
    fun the_asset_is_named_so_it_is_never_taken_for_the_runtime() {
        assertEquals("caelza-mind-android-arm64-0.9.0.tar.gz", MindRuntime.assetName("0.9.0"))
        assertEquals(
            "https://github.com/Enlightened-Republic/Caelza/releases/download/v0.9.0/caelza-mind-android-arm64-0.9.0.tar.gz",
            MindRuntime.assetUrl(ReleaseInstaller.DEFAULT_REPO, "0.9.0"),
        )
        // The Runtime is found as the asset ending in -<target>.tar.gz (ReleaseInstaller.parseRelease); the Mind's name must not.
        assertFalse(MindRuntime.assetName("0.9.0").endsWith("-${ReleaseInstaller.TARGET}.tar.gz"))
        assertNull(ReleaseInstaller.versionFromName(MindRuntime.assetName("0.9.0"), ReleaseInstaller.TARGET))
        assertEquals(18790, MindRuntime.PORT)
    }

    @Test
    fun install_pulls_the_release_asset_checks_it_and_points_current_at_it() {
        val bytes = archive()
        val mind = MindRuntime(tmp.root)
        assertFalse(mind.installed)
        assertFalse(mind.enabled)
        val gh = Canned("0.9.0", bytes, sha256Hex(bytes))
        val dir = mind.install("0.9.0", gh)
        assertEquals(File(tmp.root, "runtime/mind/0.9.0"), dir)
        assertTrue(mind.node("0.9.0").isFile && mind.node("0.9.0").canExecute())
        assertTrue(mind.cli("0.9.0").isFile)
        assertEquals("0.9.0", mind.current)
        assertEquals("0.9.0", mind.currentVersion)
        assertTrue(mind.installed)
        assertFalse("installing does not turn it on", mind.enabled)
        assertFalse(File(tmp.root, "tmp").listFiles().orEmpty().any { it.name.startsWith("mind-install") })
        // Installed already: nothing is fetched again.
        val before = gh.calls.size
        mind.install("0.9.0", gh)
        assertEquals(before, gh.calls.size)
        assertEquals(
            listOf(mind.node("0.9.0").path, mind.cli("0.9.0").path, "serve"),
            mind.command("0.9.0", "serve"),
        )
    }

    @Test
    fun a_tampered_archive_or_a_release_without_the_mind_changes_nothing() {
        val bytes = archive()
        val mind = MindRuntime(tmp.root)
        val tampered = assertThrows(IllegalStateException::class.java) { mind.install("0.9.0", Canned("0.9.0", bytes, "0".repeat(64))) }
        assertTrue(tampered.message!!.contains("checksum mismatch"))
        val none = assertThrows(IllegalStateException::class.java) { mind.install("0.9.0", Canned("0.9.0", bytes, null)) }
        assertTrue(none.message!!.contains("has no Mind for this phone yet"))
        val notAMind = archive(withCli = false)
        val wrong = assertThrows(IllegalArgumentException::class.java) { mind.install("0.9.0", Canned("0.9.0", notAMind, sha256Hex(notAMind))) }
        assertTrue(wrong.message!!.contains("not a Caelza Mind"))
        assertFalse(mind.installed)
        assertNull(mind.current)
    }

    @Test
    fun an_archive_already_on_the_phone_is_checked_against_the_sum_beside_it() {
        val bytes = archive()
        val dir = File(tmp.root, "cache/bundled-mind").apply { mkdirs() }
        val file = File(dir, MindRuntime.assetName("0.8.15-mind.3")).apply { writeBytes(bytes) }
        val sum = File(dir, file.name + ".sha256")
        val never = Fetch { url, _ -> throw AssertionError("a local archive needs no network: $url") }
        val mind = MindRuntime(tmp.root)
        // A sum that does not match: nothing is laid out.
        sum.writeText("${"0".repeat(64)}  ${file.name}\n")
        val e = assertThrows(IllegalStateException::class.java) { mind.install("0.8.15-mind.3", never, archive = file) }
        assertTrue(e.message!!.contains("checksum mismatch"))
        assertFalse(mind.installed)
        // The right sum (a bundled archive carries one): installed under its own version.
        sum.writeText("${sha256Hex(bytes)}  ${file.name}\n")
        mind.install("0.8.15-mind.3", never, archive = file)
        assertEquals("0.8.15-mind.3", mind.currentVersion)
        // No sum beside it (a developer's own pack): taken as it is.
        sum.delete()
        mind.install("sideload", never, archive = file)
        assertEquals("sideload", mind.currentVersion)
    }

    @Test
    fun the_environment_keeps_node_inside_the_apps_files_and_the_switch_is_a_file() {
        val bytes = archive()
        val mind = MindRuntime(tmp.root)
        mind.install("0.9.0", Canned("0.9.0", bytes, sha256Hex(bytes)))
        val env = mind.environment("0.9.0", File(tmp.root, "cache"))
        assertEquals(tmp.root.path, env["HOME"])
        assertEquals(tmp.root.path, env["XANIMA_HOME_OVERRIDE"])
        assertEquals(File(tmp.root, "runtime/mind/0.9.0/lib").path, env["LD_LIBRARY_PATH"])
        assertEquals(File(tmp.root, "runtime/mind/0.9.0/etc/cert.pem").path, env["SSL_CERT_FILE"])
        // Termux's openssl.cnf is compiled into this Node; unreadable (Termux installed, another uid) it is fatal.
        // This archive carries no openssl.cnf (an older pack): the install wrote an empty one for OPENSSL_CONF to name.
        assertEquals(File(tmp.root, "runtime/mind/0.9.0/etc/openssl.cnf").path, env["OPENSSL_CONF"])
        assertTrue(File(env["OPENSSL_CONF"]!!).isFile)
        assertEquals(File(tmp.root, "runtime/mind/0.9.0/etc/certs").path, env["SSL_CERT_DIR"])
        assertEquals(File(tmp.root, "runtime/mind/0.9.0/lib/ossl-modules").path, env["OPENSSL_MODULES"])
        assertFalse("nothing in the environment points into Termux", env.values.any { it.contains("com.termux") })
        assertEquals(File(tmp.root, "cache").path, env["TMPDIR"])
        assertEquals(File(tmp.root, ".xanima/tokens"), mind.tokensDir)
        assertEquals(File(tmp.root, ".xanima/service/config.json"), mind.serviceConfig)
        mind.enabled = true
        assertTrue(mind.enabled && File(tmp.root, "runtime/mind/enabled").isFile)
        mind.enabled = false
        assertFalse(mind.enabled)
        // A second version, then prune: only current stays, the brains are elsewhere.
        mind.install("0.9.1", Canned("0.9.1", bytes, sha256Hex(bytes)))
        assertEquals("0.9.1", mind.current)
        assertEquals(listOf("0.9.0"), mind.prune())
        assertTrue(mind.dir("0.9.1").isDirectory && !mind.dir("0.9.0").exists())
    }

    @Test
    fun setup_mints_one_token_per_agent_once_turns_on_the_inner_life_and_flips_the_switch() {
        val bytes = archive()
        val mind = MindRuntime(tmp.root)
        val stages = mutableListOf<String>()
        val setup = MindSetup(mind, Canned("0.9.0", bytes, sha256Hex(bytes)), File(tmp.root, "cache").apply { mkdirs() }, stage = { s, _ -> stages += s })
        // The owner's own setting in the service's config stays; the inner life is added beside it.
        mind.serviceConfig.parentFile!!.mkdirs()
        mind.serviceConfig.writeText("""{"tailnetHosts": ["100.64.0.7"], "brain": {"sleep": {"enabled": true}}}""")

        setup.run("0.9.0", listOf("main", "cael", "not an alias"))

        assertEquals(listOf("release", "tokens", "config"), stages)
        assertTrue(mind.enabled)
        assertEquals("swt_main", File(mind.tokensDir, "main.token").readText().trim())
        assertEquals("swt_cael", File(mind.tokensDir, "cael.token").readText().trim())
        assertEquals("swt_provisioner", File(mind.tokensDir, "provision.token").readText().trim())
        assertFalse(File(mind.tokensDir, "not an alias.token").exists())
        val calls = File(tmp.root, "node-calls.txt").readLines()
        assertEquals(4, calls.size)
        assertTrue(calls[0].startsWith("${mind.dir("0.9.0").path}/lib|${tmp.root.path}|${mind.dir("0.9.0").path}/etc/openssl.cnf|"))
        assertTrue("the keys there are looked at first", calls[0].endsWith("token list --json"))
        assertTrue(calls[1].endsWith("token mint --agent main --scopes read,write --json"))
        // On the phone Cael's key can write: his manual lives in his own brain once the Mind is the memory.
        assertTrue(calls[2].endsWith("token mint --agent cael --scopes read,write --json"))
        assertTrue(calls[3].endsWith("token mint --agent provisioner --scopes provision --json"))

        val cfg = JSONObject(mind.serviceConfig.readText())
        assertEquals("100.64.0.7", cfg.getJSONArray("tailnetHosts").getString(0))
        assertTrue(cfg.getJSONObject("brain").getJSONObject("sleep").getBoolean("enabled"))
        assertEquals("cael", cfg.getJSONObject("brain").getJSONObject("innerLife").getJSONArray("excludeAgents").getString(0))

        // Again: the tokens that are there are kept (no new mint), and an innerLife the owner turned off stays off.
        mind.serviceConfig.writeText("""{"brain": {"innerLife": false}}""")
        setup.run("0.9.0", listOf("main", "cael"))
        assertEquals("one look at the keys, no mint", 5, File(tmp.root, "node-calls.txt").readLines().size)
        assertFalse(JSONObject(mind.serviceConfig.readText()).getJSONObject("brain").getBoolean("innerLife"))
        assertFalse(MindSetup.ensureInnerLife(mind.serviceConfig))
    }

    @Test
    fun an_agent_whose_key_could_only_read_gets_one_that_can_write() {
        val bytes = archive()
        val mind = MindRuntime(tmp.root)
        val setup = MindSetup(mind, Canned("0.9.0", bytes, sha256Hex(bytes)), File(tmp.root, "cache").apply { mkdirs() })
        mind.install("0.9.0", Canned("0.9.0", bytes, sha256Hex(bytes)))
        // An earlier build minted Cael a key that only reads; main's can write.
        mind.tokensDir.mkdirs()
        File(mind.tokensDir, "main.token").writeText("swt_old_main\n")
        File(mind.tokensDir, "cael.token").writeText("swt_old_cael\n")
        File(mind.tokensDir, "provision.token").writeText("swt_old_provision\n")
        File(tmp.root, "token-list.json").writeText(
            """[{"id":"tok_1","agentId":"main","scopes":["read","write"]},
               {"id":"tok_2","agentId":"cael","scopes":["read"]},
               {"id":"tok_3","agentId":"provisioner","scopes":["provision"]}]""",
        )
        assertEquals(listOf("cael"), setup.mintTokens("0.9.0", listOf("main", "cael")))
        assertEquals("swt_cael", File(mind.tokensDir, "cael.token").readText().trim())
        assertEquals("swt_old_main", File(mind.tokensDir, "main.token").readText().trim())
        assertEquals("swt_old_provision", File(mind.tokensDir, "provision.token").readText().trim())
        assertTrue(File(tmp.root, "node-calls.txt").readLines().last().endsWith("token mint --agent cael --scopes read,write --json"))
        assertEquals(mapOf("main" to "swt_old_main", "cael" to "swt_cael"), mind.tokens())

        // What the list says: an agent is a reader only when none of its live keys can write.
        assertEquals(setOf("cael"), MindSetup.readOnlyAgents(File(tmp.root, "token-list.json").readText()))
        assertEquals(
            emptySet<String>(),
            MindSetup.readOnlyAgents("""note [{"agentId":"cael","scopes":["read"]},{"agentId":"cael","scopes":["read","write"]}]"""),
        )
        assertEquals(
            setOf("cael"),
            MindSetup.readOnlyAgents("""[{"agentId":"cael","scopes":["read"]},{"agentId":"cael","scopes":["read","write"],"revokedAt":"2026-12-26T00:00:00Z"}]"""),
        )
        assertEquals(emptySet<String>(), MindSetup.readOnlyAgents(""))
        assertEquals(emptySet<String>(), MindSetup.readOnlyAgents("not json ["))
    }

    @Test
    fun the_inner_life_keeps_cael_out_even_when_the_traits_were_written_first() {
        val mind = MindRuntime(tmp.root)
        mind.serviceConfig.parentFile!!.mkdirs()
        // The gateway's traits route ran before the setup: an innerLife with traits and nobody left out.
        mind.serviceConfig.writeText("""{"brain": {"innerLife": {"traitsByAgent": {"main": ["curious", "warm"]}}}}""")
        assertTrue(MindSetup.ensureInnerLife(mind.serviceConfig))
        val inner = JSONObject(mind.serviceConfig.readText()).getJSONObject("brain").getJSONObject("innerLife")
        assertEquals("cael", inner.getJSONArray("excludeAgents").getString(0))
        assertEquals("curious", inner.getJSONObject("traitsByAgent").getJSONArray("main").getString(0))
        // An innerLife the owner shaped (no traits of ours, their own list) is theirs.
        mind.serviceConfig.writeText("""{"brain": {"innerLife": {"excludeAgents": []}}}""")
        assertFalse(MindSetup.ensureInnerLife(mind.serviceConfig))
        mind.serviceConfig.writeText("""{"brain": {"innerLife": {"header": false}}}""")
        assertFalse(MindSetup.ensureInnerLife(mind.serviceConfig))
    }

    @Test
    fun the_mind_says_where_it_listens_and_remembers_a_port_it_moved_to() {
        val mind = MindRuntime(tmp.root)
        assertEquals(18790, mind.port)
        mind.port = 41237
        assertEquals(41237, MindRuntime(tmp.root).port)
        File(tmp.root, "runtime/mind/port").writeText("80\n")
        assertEquals("a port that is no user port is not believed", 18790, mind.port)
        mind.publishUrl(41237)
        // The file the Runtime's memory backend reads on every call (LIVE_URL_FILE in xanima.rs).
        assertEquals(File(tmp.root, ".xanima/caelza-mind-url"), mind.urlFile)
        assertEquals("http://127.0.0.1:41237\n", mind.urlFile.readText())
        mind.install("0.9.0", archive().let { Canned("0.9.0", it, sha256Hex(it)) })
        assertEquals(
            listOf(mind.node("0.9.0").path, mind.cli("0.9.0").path, "serve", "--port", "41237"),
            mind.serveCommand("0.9.0", 41237),
        )
        assertTrue(mind.tokens().isEmpty())
    }

    @Test
    fun a_mint_that_answers_no_token_fails_and_leaves_no_token_file() {
        val bytes = archive(mintWorks = false)
        val mind = MindRuntime(tmp.root)
        val setup = MindSetup(mind, Canned("0.9.0", bytes, sha256Hex(bytes)), File(tmp.root, "cache").apply { mkdirs() })
        val e = assertThrows(IllegalStateException::class.java) { setup.run("0.9.0", listOf("main")) }
        assertTrue(e.message!!.contains("answered no token"))
        assertFalse(File(mind.tokensDir, "main.token").exists())
        assertFalse("a failed setup does not turn the Mind on", mind.enabled)
    }

    @Test
    fun the_job_answers_the_page_in_the_gateways_shape() {
        val mind = MindRuntime(tmp.root)
        val idle = JSONObject(MindJob.json(mind, "0.9.0", healthy = false, s = MindJob.Status()))
        assertTrue(idle.getBoolean("can_install"))
        assertEquals("app", idle.getString("via"))
        assertFalse(idle.getBoolean("installed"))
        assertFalse(idle.getBoolean("running"))
        assertTrue(idle.isNull("error"))
        assertEquals(18790, idle.getInt("port"))
        val failed = JSONObject(
            MindJob.json(mind, "0.9.0", healthy = false, s = MindJob.Status(finished = true, stage = "release", error = "no network", log = listOf("[release] starting"))),
        )
        assertEquals("no network", failed.getString("error"))
        assertEquals("[release] starting", failed.getJSONArray("log").getString(0))
        for (key in listOf("reason", "healthy", "mind_dir", "tokens_dir", "caelza_version", "finished", "ok", "stage", "detail", "done", "total")) {
            assertTrue(key, failed.has(key))
        }
        assertEquals(listOf("cael", "main"), run {
            File(tmp.root, ".caelza/agents/main").mkdirs()
            File(tmp.root, ".caelza/agents/cael").mkdirs()
            File(tmp.root, ".caelza/agents/readme.txt").writeText("x")
            MindSetup.agentsIn(File(tmp.root, ".caelza"))
        })
    }
}
