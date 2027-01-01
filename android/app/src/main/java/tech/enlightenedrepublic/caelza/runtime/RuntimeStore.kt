package tech.enlightenedrepublic.caelza.runtime

import tech.enlightenedrepublic.caelza.body.BodyTools
import java.io.File
import java.nio.file.Files
import java.nio.file.StandardCopyOption

/**
 * Where the Runtime lives inside the app, the way the Body's guard lays it
 * out on a Termux phone (`caelza_body/runtime_guard.py`):
 *
 * ```
 * <home>/runtime/<version>/caelza      one release, unpacked
 * <home>/runtime/current               the version the service runs (a pointer file)
 * <home>/runtime/last-good             what a crash loop falls back to
 * <home>/.caelza/config.toml           the Runtime's config (HOME is <home>)
 * <home>/.local/share/caelza/web/dist  the dashboard, where the gateway looks
 * <home>/logs/daemon.log               the Runtime's output
 * ```
 *
 * The pointers are small files holding a version name, not symlinks: the same
 * on every filesystem and on the JVM the tests run on.
 */
class RuntimeStore(val home: File) {
    val root: File get() = File(home, "runtime")
    val configDir: File get() = File(home, ".caelza")
    val webDist: File get() = File(home, ".local/share/caelza/web/dist")
    val logsDir: File get() = File(home, "logs")

    private val currentFile: File get() = File(root, CURRENT)
    private val lastGoodFile: File get() = File(root, LAST_GOOD)

    fun versionDir(version: String): File = File(root, version)
    fun binary(version: String): File = File(versionDir(version), "caelza")

    /** The version `current` names, whether or not its binary still exists. */
    val current: String? get() = read(currentFile)
    val lastGood: String? get() = read(lastGoodFile)

    /** The binary the service should run, or null when none is installed. */
    val currentBinary: File?
        get() = current?.let { binary(it) }?.takeIf { it.isFile }

    fun installed(): List<String> =
        root.listFiles().orEmpty()
            .filter { it.isDirectory && File(it, "caelza").isFile }
            .map { it.name }
            .sortedWith(VERSION_ORDER)

    fun switch(version: String) {
        require(binary(version).isFile) { "no installed runtime '$version' under $root" }
        point(currentFile, version)
    }

    /** Make `version` current and the last good one (the first install, or one that held). */
    fun promote(version: String) {
        switch(version)
        point(lastGoodFile, version)
    }

    /** Point `current` back at `last-good`; the version, or null when there is nothing to fall back to. */
    fun rollback(): String? {
        val good = lastGood ?: return null
        if (good == current || !binary(good).isFile) return null
        point(currentFile, good)
        return good
    }

    /** Drop versions beyond the newest `keep`, oldest first; never current, last-good or `pin`. */
    fun prune(keep: Int = 3, pin: Set<String> = emptySet()): List<String> {
        val pinned = setOfNotNull(current, lastGood) + pin
        val versions = installed()
        val removable = versions.filter { it !in pinned }.toMutableList()
        val removed = mutableListOf<String>()
        while (versions.size - removed.size > keep && removable.isNotEmpty()) {
            val v = removable.removeAt(0)
            versionDir(v).deleteRecursively()
            removed += v
        }
        return removed
    }

    /** Move an extracted (and probed) release into `runtime/<version>`, swapping a previous copy whole. */
    fun installVersion(version: String, extracted: File): File {
        root.mkdirs()
        val dest = versionDir(version)
        val old = File(root, "$version.old")
        if (old.exists()) old.deleteRecursively()
        if (dest.exists()) check(dest.renameTo(old)) { "could not set aside $dest" }
        if (!extracted.renameTo(dest)) {
            extracted.copyRecursively(dest, overwrite = true)
            extracted.deleteRecursively()
        }
        File(dest, "caelza").setExecutable(true, false)
        if (old.exists()) old.deleteRecursively()
        return dest
    }

    /** The dashboard from a release goes where the gateway looks for it. */
    fun installWebDist(from: File) {
        if (!from.isDirectory) return
        webDist.deleteRecursively()
        webDist.parentFile?.mkdirs()
        from.copyRecursively(webDist, overwrite = true)
    }

    /**
     * A first config when there is none: the gateway on loopback with pairing
     * off, since only this phone's apps can reach it. Everything else is the
     * Runtime's own default; the dashboard's settings and `caelza config set`
     * fill the rest in.
     */
    fun ensureConfig(): File {
        val config = File(configDir, "config.toml")
        if (!config.isFile) {
            configDir.mkdirs()
            config.writeText(DEFAULT_CONFIG)
        }
        ensurePairingOn(config)
        return config
    }

    /**
     * The app's gateway keeps pairing on (GatewayPairing pairs the shell itself), also for a
     * config this app wrote before it could pair: `require_pairing = false` becomes `true`.
     * It is re-asserted at every start, so turning it off by hand does not hold.
     */
    fun ensurePairingOn(config: File) {
        val text = config.readText()
        val on = PAIRING_OFF.replace(text) { "${it.groupValues[1]}require_pairing = true" }
        if (on != text) config.writeText(on)
    }

    /**
     * Point the Runtime at the app's Body (M7b): the `body` MCP server over
     * HTTP on loopback with its bearer token, the bundle, an agent that
     * carries it and the phone risk profile (the Body's reads run without a
     * prompt, everything else asks the owner). Only what the config lacks is
     * appended, so a config the dashboard already shaped keeps its own
     * `[agents.main]`; true when something was added.
     */
    fun ensureBodyWiring(token: String, port: Int = BODY_PORT): Boolean {
        val config = ensureConfig()
        var text = config.readText()
        var changed = false
        // An `[agents.main]` another writer made first (the app's own first run sets its model with
        // `caelza config set` before the Body is wired) gets the two lines it lacks; without them the
        // Runtime refuses to start the agent ("risk_profile does not name a configured risk_profiles entry").
        // An agent the local door set up before the local profiles moves to them (appended below, same write).
        val repaired = repairProviderWindows(repairLocalRuntimeProfile(localDoorProfiles(repairGuideProfile(repairMainAgent(text)))))
        if (repaired != text) {
            text = repaired
            changed = true
        }
        // Once per install: a phone profile from before the read-only list gains it (see repairPhoneReads).
        // After that the list is the owner's: taking a tool off it by hand holds.
        val readsDone = readsMark.isFile
        if (!readsDone) {
            val reads = repairPhoneReads(text)
            if (reads != text) {
                text = reads
                changed = true
            }
        }
        val add = StringBuilder()
        if (!BODY_SERVER_LINE.containsMatchIn(text)) add.append(bodyServerBlock(token, port))
        if (!text.contains("[mcp_bundles.body]")) add.append(BODY_BUNDLE)
        if (!AGENTS_MAIN.containsMatchIn(text)) add.append(AGENT_MAIN)
        if (!RISK_PHONE.containsMatchIn(text)) add.append(riskProfileBlock())
        add.append(missingLocalProfiles(text))
        if (add.isNotEmpty()) {
            text = text + (if (text.endsWith("\n") || text.isEmpty()) "" else "\n") + add
            changed = true
        }
        if (changed) config.writeText(text)
        if (!readsDone) {
            root.mkdirs()
            readsMark.writeText("$READS_VERSION\n")
        }
        return changed
    }

    /** Says the phone profile's read-only list was brought up to date once ([repairPhoneReads]). */
    private val readsMark: File get() = File(root, READS_MARK)

    /**
     * The profiles the local door names ([LOCAL_PROFILE]) and the key door goes back to
     * ([KEY_PROFILE]), appended when the config lacks them; the first run calls this before it
     * points the agent at them, since the Runtime refuses a profile name with no section.
     */
    fun ensureLocalProfiles(): Boolean {
        val config = ensureConfig()
        val before = config.readText()
        val text = repairProviderWindows(repairLocalRuntimeProfile(before))
        val add = missingLocalProfiles(text)
        if (add.isEmpty() && text == before) return false
        config.writeText(text + (if (add.isEmpty() || text.endsWith("\n") || text.isEmpty()) "" else "\n") + add)
        return true
    }

    private fun read(pointer: File): String? =
        pointer.takeIf { it.isFile }?.readText()?.trim()?.takeIf { it.isNotEmpty() }

    private fun point(pointer: File, version: String) {
        root.mkdirs()
        val tmp = File(root, ".${pointer.name}.tmp")
        tmp.writeText(version + "\n")
        Files.move(tmp.toPath(), pointer.toPath(), StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE)
    }

    companion object {
        const val CURRENT = "current"
        const val LAST_GOOD = "last-good"
        const val GATEWAY_PORT = 42617
        /** Where the app serves the Body (`fleet.DEFAULT_PORT`). */
        const val BODY_PORT = 42618

        private val BODY_SERVER_LINE = Regex("""^\s*name\s*=\s*"body"\s*$""", RegexOption.MULTILINE)
        private val PAIRING_OFF = Regex("""^([ \t]*)require_pairing\s*=\s*false[ \t]*$""", RegexOption.MULTILINE)
        private val AGENTS_MAIN = Regex("""^\s*\[agents\.main]""", RegexOption.MULTILINE)
        private val RISK_PHONE = Regex("""^\s*\[risk_profiles\.phone]""", RegexOption.MULTILINE)
        private val NEXT_TABLE = Regex("""^\s*\[""", RegexOption.MULTILINE)
        private val KEY_RISK = Regex("""^\s*risk_profile\s*=""", RegexOption.MULTILINE)
        private val KEY_BUNDLES = Regex("""^\s*mcp_bundles\s*=""", RegexOption.MULTILINE)

        /**
         * An `[agents.main]` with no `risk_profile` or no `mcp_bundles` gets the phone's two lines,
         * right under its header; everything else in the section stays. The section runs to the
         * next `[...]` header (TOML tables, which is how the Runtime and `caelza config set` write).
         */
        fun repairMainAgent(text: String): String {
            val header = AGENTS_MAIN.find(text) ?: return text
            val lineEnd = text.indexOf('\n', header.range.last + 1).let { if (it < 0) text.length else it }
            val sectionEnd = NEXT_TABLE.find(text, lineEnd + 1)?.range?.first ?: text.length
            val section = text.substring(lineEnd, sectionEnd)
            val missing = StringBuilder()
            if (!KEY_RISK.containsMatchIn(section)) missing.append("\nrisk_profile = \"phone\"")
            if (!KEY_BUNDLES.containsMatchIn(section)) missing.append("\nmcp_bundles = [\"body\"]")
            if (missing.isEmpty()) return text
            return text.substring(0, lineEnd) + missing + text.substring(lineEnd)
        }

        /**
         * The Runtime's own tools that only read, by name: the agent's memory, its files, its
         * skills, its schedule and its chats, a sum, the weather, and the read-only calls of
         * tools that also change things (`ether_hollow:read` is the town's news, feed, mail and
         * map; `identity:read` its own identity files; the two `mcp_*:list` entries the lists of
         * what a connected server offers; the Runtime's `approval/caelza_read_only.rs` has the
         * rule). These run without asking. The list is explicit on purpose: a tool that is not
         * here asks the owner, and so does everything that changes the phone, spends RC or money,
         * posts, sends, deletes or installs. Tools that reach the web (`web_fetch`,
         * `web_search_tool`, `http_request`, `browser_open`) are left out: they still ask.
         *
         * A profile's own `auto_approve` replaces the Runtime's built-in list rather than adding
         * to it, which is why the phone's profile has to name these itself: up to v0.8.15 it
         * named only the Body's reads, so reading its own memory asked for a tap every time.
         */
        val READ_ONLY_BUILTINS = listOf(
            "memory_recall",
            "file_read",
            "glob_search",
            "content_search",
            "image_info",
            "calculator",
            "weather",
            "tool_search",
            "skills_list",
            "skill_view",
            "read_skill",
            "cron_list",
            "cron_runs",
            "sessions_current",
            "sessions_list",
            "sessions_history",
            "ether_hollow:read",
            "identity:read",
            "mcp_resources:list",
            "mcp_prompts:list",
        )

        /** What the phone's profile lets run without asking: the Body's reads, then [READ_ONLY_BUILTINS]. */
        fun phoneAutoApprove(): List<String> =
            BodyTools.names(BodyTools.Safety.READ_ONLY).map { "body__$it" } + READ_ONLY_BUILTINS

        /**
         * Entries the dashboard's own switches add to the list (the town's wake switch, "Let it be
         * itself"): the owner's yes through the app, kept as they are by [repairPhoneReads].
         */
        val SWITCH_TOOLS = listOf("ether_hollow", "memory_recall", "memory_store", "look", "identity", "voice")

        /** The marker file under the runtime's root, and what it holds. */
        const val READS_MARK = "phone-reads"
        const val READS_VERSION = 1

        // The list may be written over several lines (this app) or on one (the Runtime, after a save).
        private val AUTO_APPROVE_LIST = Regex("""^([ \t]*)auto_approve[ \t]*=[ \t]*\[([^\]]*)]""", RegexOption.MULTILINE)
        private val LIST_ENTRY = Regex(""""([^"\\]*)"""")
        private val LIST_NOISE = Regex("""[\s,]+""")

        /**
         * A `[risk_profiles.phone]` this app (or the dashboard's switches) wrote gains the reads it
         * lacks: [phoneAutoApprove] less what is already there, added at the end. Up to v0.8.15 the
         * list held only the Body's reads as they were when the profile was first written, so the
         * agent's own memory, the town's news and a sensor added later (the battery) all asked.
         *
         * A list the owner changed by hand is left exactly as it is: one that holds anything this
         * app never writes (a tool of her own, `*`), an empty one (she wants every tool to ask),
         * or one this method cannot read. So is a profile with no list. `always_ask` is never
         * touched, and it wins over this list.
         */
        fun repairPhoneReads(text: String): String {
            val header = RISK_PHONE.find(text) ?: return text
            val lineEnd = text.indexOf('\n', header.range.last + 1).let { if (it < 0) text.length else it }
            val sectionEnd = NEXT_TABLE.find(text, lineEnd + 1)?.range?.first ?: text.length
            val section = text.substring(lineEnd, sectionEnd)
            val found = AUTO_APPROVE_LIST.find(section) ?: return text
            val inner = found.groupValues[2]
            val current = LIST_ENTRY.findAll(inner).map { it.groupValues[1] }.toList()
            // Anything between the brackets that is not a plain quoted name: not ours to rewrite.
            if (LIST_NOISE.replace(LIST_ENTRY.replace(inner, ""), "").isNotEmpty()) return text
            val ours = phoneAutoApprove()
            val known = (ours + SWITCH_TOOLS).toSet()
            if (current.isEmpty() || current.any { it !in known }) return text
            val missing = ours.filter { it !in current }
            if (missing.isEmpty()) return text
            val indent = found.groupValues[1]
            val list = (current + missing).joinToString("\n") { "$indent  \"$it\"," }
            val rewritten = section.replaceRange(found.range, "${indent}auto_approve = [\n$list\n$indent]")
            return text.substring(0, lineEnd) + rewritten + text.substring(sectionEnd)
        }

        /** The Body's own classes as the Runtime's gate: READ_ONLY auto-approved, DESTRUCTIVE always asked. */
        fun riskProfileBlock(): String {
            fun list(names: List<String>) = names.joinToString("\n") { "  \"$it\"," }
            return "\n# The Body requires a `reason` on its DANGEROUS ops and audit-logs them; this is the\n" +
                "# Runtime's second gate: reads run without a prompt, the rest asks the owner first.\n" +
                "[risk_profiles.phone]\nlevel = \"supervised\"\nrequire_approval_for_medium_risk = true\nblock_high_risk_commands = true\n" +
                "auto_approve = [\n" + list(phoneAutoApprove()) + "\n]\n" +
                "always_ask = [\n" + list(BodyTools.names(BodyTools.Safety.DESTRUCTIVE).map { "body__$it" }) + "\n]\n"
        }

        /** The local door's profiles: a small model gets a small prompt. */
        const val LOCAL_PROFILE = "phone_chat"
        /** What the key door points the agent back at: the phone's own risk profile, and a runtime profile with room for a long task. */
        const val KEY_PROFILE = "phone"

        /**
         * The built-in tools the owner's agent keeps on the phone's own model: its memory, its look
         * and its identity. Every tool's schema is read again with each prompt on a phone's CPU;
         * the Runtime's full set (47 tools) is about 17,000 tokens, which no phone model reads in
         * reasonable time, and the Body's 25 tools are another 5,000. A provider key (the key
         * door) gives the agent all of them back.
         */
        val LOCAL_TOOLS = listOf("memory_recall", "memory_store", "memory_forget", "look", "identity")

        /** History kept per chat on the phone's model, and memories recalled per turn. */
        const val LOCAL_HISTORY = 12
        const val LOCAL_RECALL = 2

        /**
         * The longest tool result the phone's model reads back (characters). A tool's answer goes
         * into the next prompt whole; one large answer (the look tool's whole wardrobe was about
         * 12,000 characters) took a first hello past the 6,144-token window.
         */
        const val LOCAL_TOOL_RESULT_CHARS = 2000

        /**
         * The prompt budget the Runtime trims the history to on the phone's model: the window
         * ([tech.enlightenedrepublic.caelza.model.ModelLadder.CONTEXT]) less the reply's
         * `max_tokens` (1,024), so a long chat drops its oldest turns before llama.cpp runs out
         * of room for the answer.
         */
        const val LOCAL_CONTEXT_TOKENS = 5120

        private val RISK_LOCAL = Regex("""^\s*\[risk_profiles\.$LOCAL_PROFILE]""", RegexOption.MULTILINE)
        private val RUNTIME_LOCAL = Regex("""^\s*\[runtime_profiles\.$LOCAL_PROFILE]""", RegexOption.MULTILINE)
        private val RUNTIME_KEY = Regex("""^\s*\[runtime_profiles\.$KEY_PROFILE]""", RegexOption.MULTILINE)

        /**
         * `[risk_profiles.phone_chat]`: supervised like the phone's profile, the built-ins narrowed to
         * [LOCAL_TOOLS] and the Body's tools left out (an allow-list lets every MCP tool through, so
         * they are excluded by name; the denylist wins). `[runtime_profiles.phone_chat]`: a short
         * history and two recalled memories per turn.
         */
        fun localRiskBlock(): String {
            val body = BodyTools.Safety.values().flatMap { BodyTools.names(it) }.sorted().map { "body__$it" }
            return "\n# The phone's own model reads its whole prompt on the CPU every turn: a few tools, a short history.\n" +
                "[risk_profiles.$LOCAL_PROFILE]\nlevel = \"supervised\"\nrequire_approval_for_medium_risk = true\nblock_high_risk_commands = true\n" +
                "allowed_tools = [${LOCAL_TOOLS.joinToString(", ") { "\"$it\"" }}]\n" +
                "excluded_tools = [\n" + body.joinToString("\n") { "  \"$it\"," } + "\n]\n"
        }

        /** The lines of `[runtime_profiles.phone_chat]`, in the order they are written. */
        private val LOCAL_RUNTIME_LINES = listOf(
            "max_history_messages" to "$LOCAL_HISTORY",
            "memory_recall_limit" to "$LOCAL_RECALL",
            "max_tool_result_chars" to "$LOCAL_TOOL_RESULT_CHARS",
            "max_context_tokens" to "$LOCAL_CONTEXT_TOKENS",
        )

        val LOCAL_RUNTIME_BLOCK = "\n[runtime_profiles.$LOCAL_PROFILE]\n" + LOCAL_RUNTIME_LINES.joinToString("") { (k, v) -> "$k = $v\n" }

        /**
         * A `[runtime_profiles.phone_chat]` written before a line existed (v0.8.6 and earlier had only
         * the history and the recall) gets the lines it lacks, right under its header, on the next
         * start; a value set by hand stays. Without the tool-result cap a first hello could fail
         * with "This request exceeds the selected model's context window".
         */
        fun repairLocalRuntimeProfile(text: String): String =
            repairKeyRuntimeProfile(addMissingLines(text, RUNTIME_LOCAL, LOCAL_RUNTIME_LINES))

        /**
         * The section under the first match of [header] gets the [lines] it lacks, right under
         * its header; a value already there (set by hand) stays. No section, nothing to do.
         */
        private fun addMissingLines(text: String, header: Regex, lines: List<Pair<String, String>>): String {
            val found = header.find(text) ?: return text
            val lineEnd = text.indexOf('\n', found.range.last + 1).let { if (it < 0) text.length else it }
            val sectionEnd = NEXT_TABLE.find(text, lineEnd + 1)?.range?.first ?: text.length
            val section = text.substring(lineEnd, sectionEnd)
            val missing = lines.filter { (k, _) ->
                !Regex("""^[ \t]*${Regex.escape(k)}[ \t]*=""", RegexOption.MULTILINE).containsMatchIn(section)
            }
            if (missing.isEmpty()) return text
            val add = missing.joinToString("") { (k, v) -> "\n$k = $v" }
            return text.substring(0, lineEnd) + add + text.substring(lineEnd)
        }

        /**
         * The longest tool result a provider's model reads back (characters). The Runtime's own
         * default is 50,000, and one turn may call several tools: a first look around Ether Hollow
         * (`me`, then `town`) came to about 52,000 tokens with the system prompt and took the turn
         * past its budget. 12,000 characters (about 3,000 tokens) keeps a whole town answer's
         * gist; the tool says what it left out.
         */
        const val KEY_TOOL_RESULT_CHARS = 12000

        /**
         * The tool rounds one turn may take on a provider's model. `0` is not "no limit": the
         * Runtime reads it as unset and stops the turn after 10 rounds (it asks the model for a
         * closing summary, so a long task ends half done), and a channel's turn gets one
         * `message_timeout_secs` (300 s) instead of up to four. 60 rounds is room for a real task;
         * a channel's turn gets the full four (1,200 s).
         */
        const val KEY_TOOL_ITERATIONS = 60

        /**
         * The built-in tool calls (shell, files, search, web) one hour may take on a provider's
         * model. The Runtime's own default is 20, two per round of its 10; past it every such call
         * answers "Rate limit exceeded: too many actions in the last hour", which would end a
         * 60-round task a third of the way in. The same two per round, for 60.
         */
        const val KEY_ACTIONS_PER_HOUR = 120

        /** The lines of `[runtime_profiles.phone]`, in the order they are written. */
        private val KEY_RUNTIME_LINES = listOf(
            "max_tool_iterations" to "$KEY_TOOL_ITERATIONS",
            "max_actions_per_hour" to "$KEY_ACTIONS_PER_HOUR",
            "max_tool_result_chars" to "$KEY_TOOL_RESULT_CHARS",
        )

        /** The line v0.8.12 and earlier wrote, meaning "no limit"; the Runtime read it as 10 rounds. */
        private val KEY_ITERATIONS_ZERO = Regex("""^([ \t]*)max_tool_iterations[ \t]*=[ \t]*0[ \t]*$""", RegexOption.MULTILINE)

        /**
         * A `[runtime_profiles.phone]` from before gets the lines it lacks on the next start, and
         * the `max_tool_iterations = 0` this app wrote becomes [KEY_TOOL_ITERATIONS]; any other
         * number (set by hand) stays.
         */
        fun repairKeyRuntimeProfile(text: String): String = addMissingLines(raiseKeyToolRounds(text), RUNTIME_KEY, KEY_RUNTIME_LINES)

        /** Under `[runtime_profiles.phone]` only: `max_tool_iterations = 0` becomes [KEY_TOOL_ITERATIONS]. */
        private fun raiseKeyToolRounds(text: String): String {
            val found = RUNTIME_KEY.find(text) ?: return text
            val lineEnd = text.indexOf('\n', found.range.last + 1).let { if (it < 0) text.length else it }
            val sectionEnd = NEXT_TABLE.find(text, lineEnd + 1)?.range?.first ?: text.length
            val section = text.substring(lineEnd, sectionEnd)
            val raised = KEY_ITERATIONS_ZERO.replace(section) { "${it.groupValues[1]}max_tool_iterations = $KEY_TOOL_ITERATIONS" }
            return if (raised == section) text else text.substring(0, lineEnd) + raised + text.substring(sectionEnd)
        }

        /** A provider's model under a name the key door can point at: room for a long task, less a whole 50,000-character tool answer. */
        val KEY_RUNTIME_BLOCK = "\n# A provider's model: 60 tool rounds a turn, tool answers capped.\n[runtime_profiles.$KEY_PROFILE]\n" +
            KEY_RUNTIME_LINES.joinToString("") { (k, v) -> "$k = $v\n" }

        /**
         * The real input window of each provider kind the setup offers, in tokens. A
         * `[providers.models.<kind>.<alias>]` with no `context_window` makes the Runtime fall back to
         * 32,000 for budget and capacity alike, which a key-door agent with the Body's and the
         * Mind's tools passes on an ordinary turn ("the most recent turn still needs approximately
         * 52300 tokens (configured budget: 32000)"). The numbers are each kind's smallest current
         * window, so the Runtime never plans for more room than the model has. llama.cpp is the
         * phone's own model: its window is set by [LOCAL_CONTEXT_TOKENS], not here.
         */
        val PROVIDER_WINDOWS = mapOf(
            "anthropic" to 200_000,
            "openai" to 128_000,
            "gemini" to 1_000_000,
            "openrouter" to 128_000,
            "groq" to 128_000,
            "deepseek" to 128_000,
            "mistral" to 128_000,
            "xai" to 128_000,
        )

        private val PROVIDER_HEADER = Regex("""^[ \t]*\[providers\.models\.([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)][ \t]*$""", RegexOption.MULTILINE)
        private val CONTEXT_WINDOW_LINE = Regex("""^[ \t]*context_window[ \t]*=""", RegexOption.MULTILINE)

        /**
         * Every provider section of a kind in [PROVIDER_WINDOWS] with no `context_window` gets its
         * kind's window under its header; a window set by hand (or by the dashboard) stays.
         */
        fun repairProviderWindows(text: String): String {
            var out = text
            var from = 0
            while (true) {
                val header = PROVIDER_HEADER.find(out, from) ?: return out
                val window = PROVIDER_WINDOWS[header.groupValues[1]]
                val lineEnd = out.indexOf('\n', header.range.last + 1).let { if (it < 0) out.length else it }
                val sectionEnd = NEXT_TABLE.find(out, lineEnd + 1)?.range?.first ?: out.length
                from = sectionEnd
                if (window == null || CONTEXT_WINDOW_LINE.containsMatchIn(out.substring(lineEnd, sectionEnd))) continue
                val add = "\ncontext_window = $window"
                out = out.substring(0, lineEnd) + add + out.substring(lineEnd)
                from = sectionEnd + add.length
            }
        }

        /** What of [localRiskBlock], [LOCAL_RUNTIME_BLOCK] and [KEY_RUNTIME_BLOCK] the config lacks. */
        fun missingLocalProfiles(text: String): String {
            val add = StringBuilder()
            if (!RISK_LOCAL.containsMatchIn(text)) add.append(localRiskBlock())
            if (!RUNTIME_LOCAL.containsMatchIn(text)) add.append(LOCAL_RUNTIME_BLOCK)
            if (!RUNTIME_KEY.containsMatchIn(text)) add.append(KEY_RUNTIME_BLOCK)
            return add.toString()
        }

        // Horizontal space only around a line: `\s` would run over the blank line before the next table.
        private val KEY_PROVIDER_LOCAL = Regex("""^[ \t]*model_provider[ \t]*=[ \t]*"llamacpp\.local"[ \t]*$""", RegexOption.MULTILINE)
        private val KEY_RISK_PHONE = Regex("""^([ \t]*)risk_profile[ \t]*=[ \t]*"phone"[ \t]*$""", RegexOption.MULTILINE)
        private val KEY_RUNTIME = Regex("""^\s*runtime_profile\s*=""", RegexOption.MULTILINE)

        /**
         * An agent the local door set up before the local profiles existed (v0.8.5 and earlier: on
         * llama.cpp with the phone's profile and no runtime profile) moves to them, so its prompt
         * shrinks on the next start without a new download (R1's chat template carried no tools
         * anyway). The caller makes sure the sections exist ([missingLocalProfiles]). Anything set
         * by hand, or on a key, stays.
         */
        fun localDoorProfiles(text: String): String {
            val header = AGENTS_MAIN.find(text) ?: return text
            val lineEnd = text.indexOf('\n', header.range.last + 1).let { if (it < 0) text.length else it }
            val sectionEnd = NEXT_TABLE.find(text, lineEnd + 1)?.range?.first ?: text.length
            var section = text.substring(lineEnd, sectionEnd)
            if (!KEY_PROVIDER_LOCAL.containsMatchIn(section) || !KEY_RISK_PHONE.containsMatchIn(section) || KEY_RUNTIME.containsMatchIn(section)) return text
            section = KEY_RISK_PHONE.replace(section) { "${it.groupValues[1]}risk_profile = \"$LOCAL_PROFILE\"\nruntime_profile = \"$LOCAL_PROFILE\"" }
            return text.substring(0, lineEnd) + section + text.substring(sectionEnd)
        }

        private val RISK_GUIDE = Regex("""^\s*\[risk_profiles\.guide]""", RegexOption.MULTILINE)
        private val GUIDE_DENY_ALL = Regex("""^(\s*)deny_all_tools\s*=.*$""", RegexOption.MULTILINE)
        private val GUIDE_LEVEL = Regex("""^(\s*)level\s*=.*$""", RegexOption.MULTILINE)
        private val GUIDE_ALLOWED = Regex("""^(\s*)allowed_tools\s*=.*$""", RegexOption.MULTILINE)
        private val GUIDE_AUTO = Regex("""^(\s*)auto_approve\s*=.*$""", RegexOption.MULTILINE)

        /**
         * Cael only explains: his profile is read-only with every tool denied, whatever an earlier
         * version wrote (v0.7.0 to v0.8.7 gave him `shape_agent`, supervised and auto-approved).
         * `level`, `deny_all_tools`, `allowed_tools` and `auto_approve` are set (added when missing,
         * one line each); everything else, in this section and the rest of the file, stays.
         */
        fun repairGuideProfile(text: String): String {
            val header = RISK_GUIDE.find(text) ?: return text
            val lineEnd = text.indexOf('\n', header.range.last + 1).let { if (it < 0) text.length else it }
            val sectionEnd = NEXT_TABLE.find(text, lineEnd + 1)?.range?.first ?: text.length
            var section = text.substring(lineEnd, sectionEnd)
            val missing = StringBuilder()
            for ((key, value) in GUIDE_LINES) {
                val re = when (key) {
                    "level" -> GUIDE_LEVEL
                    "deny_all_tools" -> GUIDE_DENY_ALL
                    "allowed_tools" -> GUIDE_ALLOWED
                    else -> GUIDE_AUTO
                }
                if (re.containsMatchIn(section)) {
                    section = re.replace(section) { "${it.groupValues[1]}$key = $value" }
                } else {
                    missing.append("\n$key = $value")
                }
            }
            return text.substring(0, lineEnd) + missing + section + text.substring(sectionEnd)
        }

        /** Cael's profile, line by line: read-only, every tool denied, nothing pre-approved. */
        private val GUIDE_LINES = listOf(
            "level" to "\"readonly\"",
            "deny_all_tools" to "true",
            "allowed_tools" to "[]",
            "auto_approve" to "[]",
        )

        fun bodyServerBlock(token: String, port: Int = BODY_PORT): String = """
            |
            |# The app's Body: this phone's device tools over Shizuku, served on loopback
            |# behind the token in .caelza-body/run/http-token (body/README.md lists the tools).
            |[[mcp.servers]]
            |name = "body"
            |transport = "http"
            |url = "http://127.0.0.1:$port/mcp"
            |headers = { Authorization = "Bearer $token" }
            |tool_timeout_secs = 120
            |""".trimMargin()

        const val BODY_BUNDLE = "\n[mcp_bundles.body]\nservers = [\"body\"]\n"

        const val AGENT_MAIN = "\n# The agent that carries the Body; the dashboard's quickstart adds the model and channels.\n" +
            "[agents.main]\nmcp_bundles = [\"body\"]\nrisk_profile = \"phone\"\n"

        val DEFAULT_CONFIG = """
            |# Written by the Caelza app on first start. The gateway listens on loopback
            |# only, behind pairing: the app pairs its own dashboard shell with the
            |# gateway's admin token, so no other app on this phone can use the API.
            |schema_version = 3
            |
            |[gateway]
            |host = "127.0.0.1"
            |port = $GATEWAY_PORT
            |require_pairing = true
            |""".trimMargin()

        private val SEMVER = Regex("""^(\d+)\.(\d+)\.(\d+)(.*)$""")

        /** 0.10.0 after 0.9.0, not between 0.1.0 and 0.2.0. */
        fun versionKey(version: String): Comparable<*> {
            val m = SEMVER.find(version) ?: return listOf(0, 0, 0, version).joinToString("\u0000")
            return "%08d.%08d.%08d%s".format(m.groupValues[1].toInt(), m.groupValues[2].toInt(), m.groupValues[3].toInt(), m.groupValues[4])
        }

        val VERSION_ORDER: Comparator<String> = compareBy { versionKey(it).toString() }
    }
}
