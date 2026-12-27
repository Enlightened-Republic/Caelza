package tech.enlightenedrepublic.caelza.mind

import org.json.JSONArray
import org.json.JSONObject
import tech.enlightenedrepublic.caelza.runtime.Fetch
import tech.enlightenedrepublic.caelza.runtime.Processes
import java.io.File

/**
 * Where "Turn on memory on this phone" is, for the Memory page to poll
 * (`window.caelzaShell.mindStatus`). The fields and stage names are the
 * gateway's `/api/mind/install` ones (api_mind_install.rs), so the page's
 * install card shows the same steps on a phone as on a PC.
 */
object MindJob {
    data class Status(
        val running: Boolean = false,
        val finished: Boolean = false,
        val ok: Boolean = false,
        /** `release`, `install`, `tokens`, `config`, `start`, `done`. */
        val stage: String = "",
        val detail: String = "",
        val log: List<String> = emptyList(),
        val error: String? = null,
    )

    private const val LOG_KEEP = 80

    @Volatile var status: Status = Status()
        private set

    /** Start a job; false when one is already running. */
    @Synchronized
    fun begin(): Boolean {
        if (status.running) return false
        status = Status(running = true, stage = "release", detail = "starting")
        return true
    }

    @Synchronized
    fun stage(stage: String, detail: String) {
        status = status.copy(stage = stage, detail = detail, log = (status.log + "[$stage] $detail").takeLast(LOG_KEEP))
    }

    @Synchronized
    fun log(line: String) {
        status = status.copy(log = (status.log + "[${status.stage}] $line").takeLast(LOG_KEEP))
    }

    @Synchronized
    fun done(detail: String) {
        status = status.copy(running = false, finished = true, ok = true, stage = "done", detail = detail, error = null)
    }

    @Synchronized
    fun fail(message: String) {
        status = status.copy(running = false, finished = true, ok = false, error = message, log = (status.log + "failed: $message").takeLast(LOG_KEEP))
    }

    /** What `/api/mind/install` answers, for the page. */
    fun json(mind: MindRuntime, version: String, healthy: Boolean, s: Status = status, port: Int = mind.port): String = JSONObject()
        .put("can_install", true)
        .put("via", "app")
        .put("reason", "")
        .put("installed", mind.installed)
        .put("healthy", healthy)
        .put("mind_dir", mind.root.path)
        .put("launcher", "")
        .put("launcher_present", mind.installed)
        .put("tokens_dir", mind.tokensDir.path)
        .put("node_version", "")
        .put("caelza_version", version)
        .put("port", port)
        .put("running", s.running)
        .put("finished", s.finished)
        .put("ok", s.ok)
        .put("stage", s.stage)
        .put("detail", s.detail)
        .put("done", 0)
        .put("total", 0)
        .put("log", JSONArray(s.log))
        .put("error", s.error ?: JSONObject.NULL)
        .put("started_at", JSONObject.NULL)
        .put("finished_at", JSONObject.NULL)
        .toString()
}

/**
 * What the Memory page's *Turn on memory* does on a PC (api_mind_install.rs),
 * done by the app for the Mind it carries: unpack the release's Mind for this
 * phone, mint one token per agent into `.xanima/tokens`, turn on the inner
 * life in the service's `config.json`, and flip the owner's switch so the
 * service runs it. Starting it and waiting for `/health` is the service's
 * part ([tech.enlightenedrepublic.caelza.RuntimeService]); pointing the
 * Runtime at it (`memory.backend = "xanima"`) is the page's, as on a PC.
 */
class MindSetup(
    private val mind: MindRuntime,
    private val fetch: Fetch,
    private val tmp: File,
    private val log: (String) -> Unit = {},
    private val stage: (String, String) -> Unit = { _, _ -> },
) {
    /**
     * Install and prepare `version`; the version directory. `agents` are the
     * aliases to mint a token for (the provisioner's is always minted, so an
     * agent made later gets a brain on its first turn).
     */
    fun run(version: String, agents: List<String>, archive: File? = null): File {
        stage("release", "getting the Mind for this phone")
        val dir = mind.install(version, fetch, archive = archive, log = log)

        stage("tokens", "minting the agent's keys")
        val minted = mintTokens(version, agents)
        log(if (minted.isEmpty()) "tokens already in ${mind.tokensDir.path}" else "tokens: ${minted.joinToString(", ")}")

        stage("config", "turning on the agent's inner life")
        log(if (ensureInnerLife(mind.serviceConfig)) "inner life on (brain.innerLife, Cael left out)" else "inner life: the config already says, kept")

        mind.enabled = true
        mind.prune()
        return dir
    }

    /**
     * One token file per agent, minted once: a file with a token in it is kept, unless the
     * agent's keys can only read (an earlier build gave Cael such a one), in which case it gets
     * a new key that can write. The files that were written.
     */
    fun mintTokens(version: String, agents: List<String>): List<String> {
        val wanted = LinkedHashMap<String, Pair<String, String>>()
        for (a in agents) if (ALIAS.matches(a)) wanted[a] = a to scopesFor(a)
        if ("main" !in wanted) wanted["main"] = "main" to "read,write"
        wanted["provision"] = "provisioner" to "provision"
        val minted = mutableListOf<String>()
        mind.tokensDir.mkdirs()
        val readers = readOnlyAgents(tokenList(version)).filter { it in wanted && it != "provision" }.toSet()
        for ((file, who) in wanted) {
            val path = File(mind.tokensDir, "$file.token")
            if (file !in readers && path.isFile && path.readText().trim().isNotEmpty()) continue
            val (agent, scopes) = who
            val pb = ProcessBuilder(mind.command(version, "token", "mint", "--agent", agent, "--scopes", scopes, "--json"))
                .directory(mind.dir(version))
            pb.environment().putAll(mind.environment(version, tmp))
            val out = Processes.run(pb, MINT_TIMEOUT_MS)
            // The reply is the token itself: it goes to the file and never into a log.
            if (out.exitCode != 0) {
                throw IllegalStateException("token mint for $agent ${if (out.exitCode == null) "timed out" else "exited ${out.exitCode}"}: ${lastLine(out.output)}")
            }
            val start = out.output.indexOf('{')
            val end = out.output.lastIndexOf('}')
            val token = if (start < 0 || end < start) "" else try {
                JSONObject(out.output.substring(start, end + 1)).optString("token", "")
            } catch (_: Exception) {
                ""
            }
            if (token.isEmpty()) throw IllegalStateException("token mint for $agent answered no token")
            writeOwnerOnly(path, token + "\n")
            minted += file
        }
        return minted
    }

    /** `token list --json` as the service answers it, or "" when it does not (no token was ever minted). */
    private fun tokenList(version: String): String {
        val pb = ProcessBuilder(mind.command(version, "token", "list", "--json")).directory(mind.dir(version))
        pb.environment().putAll(mind.environment(version, tmp))
        val out = Processes.run(pb, MINT_TIMEOUT_MS)
        return if (out.exitCode == 0) out.output else ""
    }

    companion object {
        const val MINT_TIMEOUT_MS = 60_000L
        private val ALIAS = Regex("""^[A-Za-z0-9_-]{1,64}$""")

        /**
         * The scopes each agent's token carries on a phone that runs its own Mind: read and write,
         * Cael's too. On a PC Cael's key only reads (`scopes_for` in api_mind_install.rs, unchanged),
         * and with the Mind on his manual then has nowhere to live: the Runtime's memory is the
         * Mind, and his brain there cannot be written. Here his manual goes into his own private
         * brain. He still has no inner life (the service's `excludeAgents`).
         */
        @Suppress("UNUSED_PARAMETER")
        fun scopesFor(agent: String): String = "read,write"

        /**
         * The agents in `token list --json` (`[{"agentId", "scopes": [...], "revokedAt"?}]`) that
         * have keys and none of them live with the write scope.
         */
        fun readOnlyAgents(listJson: String): Set<String> {
            val start = listJson.indexOf('[')
            val end = listJson.lastIndexOf(']')
            if (start < 0 || end < start) return emptySet()
            val list = try {
                JSONArray(listJson.substring(start, end + 1))
            } catch (_: Exception) {
                return emptySet()
            }
            val seen = mutableSetOf<String>()
            val writers = mutableSetOf<String>()
            for (i in 0 until list.length()) {
                val t = list.optJSONObject(i) ?: continue
                val agent = t.optString("agentId", "")
                if (agent.isEmpty() || !t.isNull("revokedAt")) continue
                val scopes = t.optJSONArray("scopes")
                val have = if (scopes == null) emptyList() else (0 until scopes.length()).map { scopes.optString(it) }
                // The provisioner's key is not an agent's: it makes brains, it has none of its own.
                if ("provision" in have) continue
                seen += agent
                if ("write" in have || "admin" in have) writers += agent
            }
            return seen - writers
        }

        /**
         * `brain.innerLife = {excludeAgents: ["cael"]}` in the service's config.json
         * (`with_inner_life` in api_mind_install.rs): an `innerLife` already there,
         * on or off, is the owner's and stays, as does everything else in the file.
         * True when it was written.
         */
        fun ensureInnerLife(config: File): Boolean {
            val cfg = if (config.isFile) JSONObject(config.readText().removePrefix("﻿")) else JSONObject()
            val brain = cfg.optJSONObject("brain") ?: JSONObject().also { cfg.put("brain", it) }
            if (brain.has("innerLife")) {
                // The owner's word stays. One case is not the owner's: the traits were written before this
                // (an object with traitsByAgent and no excludeAgents), which would give Cael an inner life.
                val inner = brain.optJSONObject("innerLife") ?: return false
                if (inner.has("excludeAgents") || !inner.has("traitsByAgent")) return false
                inner.put("excludeAgents", JSONArray(listOf("cael")))
            } else {
                brain.put("innerLife", JSONObject().put("excludeAgents", JSONArray(listOf("cael"))))
            }
            config.parentFile?.mkdirs()
            val tmp = File(config.parentFile, config.name + ".tmp")
            tmp.writeText(cfg.toString(2) + "\n")
            if (!tmp.renameTo(config)) {
                config.writeText(tmp.readText())
                tmp.delete()
            }
            return true
        }

        private fun writeOwnerOnly(path: File, text: String) {
            path.parentFile?.mkdirs()
            path.writeText(text)
            path.setReadable(false, false)
            path.setReadable(true, true)
            path.setWritable(false, false)
            path.setWritable(true, true)
        }

        private fun lastLine(output: String): String = output.trim().lines().lastOrNull()?.take(200) ?: ""

        /** The agents the Runtime has a directory for (`.caelza/agents/<alias>`), which is who gets a token. */
        fun agentsIn(configDir: File): List<String> =
            File(configDir, "agents").listFiles()?.filter { it.isDirectory && ALIAS.matches(it.name) }?.map { it.name }?.sorted() ?: emptyList()
    }
}
