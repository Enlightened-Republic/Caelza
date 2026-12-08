package tech.enlightenedrepublic.caelza.model

import org.json.JSONArray
import org.json.JSONObject

/**
 * The free local model ladder (vision §3.4), `scripts/model_ladder.py`'s phone
 * branch in Kotlin: which model this phone gets. By default a quick chat
 * model, Qwen3 1.7B with its thinking off, one 1.2 GB file that the owner's
 * agent and Cael share (one llama-server serves them both). On a phone's CPU
 * the slow part is reading the prompt, not writing the answer, so a small
 * model that answers straight away beats a reasoning model that writes a long
 * hidden think block first: DeepSeek R1 7B took about ten minutes over a hello
 * on an 8 GB phone. R1 stays as the opt-in thinker, sized by RAM (7B from
 * 6 GB, else 1.5B), its thinking capped by the server.
 *
 * The GGUF pins (bartowski's conversions; Qwen3 Apache-2.0, R1 MIT; sha256 is
 * the Hugging Face LFS oid, bytes the LFS size: `scripts/model_ladder.py
 * --check-online` compares both with the files' headers) are the Python
 * module's, and `export()` and every pick are compared against its output in
 * both test suites so the two cannot drift. A byte count off by one is fatal
 * here, where the Termux installer checks only the hash: the store refuses a
 * size the server disagrees with.
 */
object ModelLadder {
    const val HF = "https://huggingface.co"
    /** Cael's model on a hub (Ollama); on a phone he shares the one server's model. */
    const val GUIDE_TIER = "1.5b"
    /** The phone's default, for the agent and for Cael. */
    const val PHONE_TIER = "chat"
    const val RUNNER = "llamacpp"
    const val PROVIDER_AGENT = "llamacpp.local"
    const val PROVIDER_GUIDE = "llamacpp.guide"
    /** Where the Runtime's llamacpp provider looks (http://localhost:8080/v1), as `serve.sh` serves it on Termux. */
    const val SERVER_PORT = 8080
    /** llama-server's `-c` for the chat model; the provider's `context_window` says the same. */
    const val CONTEXT = 6144
    /** The thinker needs room for its think block. */
    const val CONTEXT_THINKER = 8192
    /** The most tokens R1 may think on a phone before it has to answer (`--reasoning-budget`). */
    const val REASONING_BUDGET = 512
    /** Prompt states llama-server keeps in RAM between turns (MiB), so the agent's survives Cael's in between. */
    const val CACHE_RAM_MB = 512

    data class Gguf(val tier: String, val name: String, val file: String, val repo: String, val sha256: String, val bytes: Long) {
        val url: String get() = "$HF/$repo/resolve/main/$file"
        val mib: Long get() = bytes / 1024 / 1024

        /** DeepSeek R1, which thinks before it answers. */
        val thinker: Boolean get() = tier != PHONE_TIER
    }

    val GGUF: Map<String, Gguf> = linkedMapOf(
        "chat" to Gguf(
            "chat", "Qwen3-1.7B-Q4_0", "Qwen_Qwen3-1.7B-Q4_0.gguf",
            "bartowski/Qwen_Qwen3-1.7B-GGUF",
            "c470091d31c4ada174ee5c2547daa020e930593cbca5ca8ca385ce8ff59a2fdf", 1_231_813_024L,
        ),
        "1.5b" to Gguf(
            "1.5b", "DeepSeek-R1-Distill-Qwen-1.5B-Q4_K_M", "DeepSeek-R1-Distill-Qwen-1.5B-Q4_K_M.gguf",
            "bartowski/DeepSeek-R1-Distill-Qwen-1.5B-GGUF",
            "1741e5b2d062b07acf048bf0d2c514dadf2a48f94e2b4aa0cfe069af3838ee2f", 1_117_320_800L,
        ),
        "7b" to Gguf(
            "7b", "DeepSeek-R1-Distill-Qwen-7B-Q4_K_M", "DeepSeek-R1-Distill-Qwen-7B-Q4_K_M.gguf",
            "bartowski/DeepSeek-R1-Distill-Qwen-7B-GGUF",
            "731ece8d06dc7eda6f6572997feb9ee1258db0784827e642909d9b565641937b", 4_683_073_504L,
        ),
    )

    /** The pins by file name, for a `serve.json` written before the ladder said which kind of model it serves. */
    fun byFile(file: String): Gguf? = GGUF.values.firstOrNull { it.file == file }

    data class Pick(val ramMb: Int, val agent: Gguf, val guide: Gguf, val notes: List<String>, val thinker: Boolean = false) {
        val providerAgent: String get() = PROVIDER_AGENT
        val providerGuide: String get() = PROVIDER_GUIDE

        /** llama-server's context for this pick. */
        val ctx: Int get() = if (thinker) CONTEXT_THINKER else CONTEXT

        /** What to download: one file, since one server serves the agent and Cael. */
        val files: List<Gguf> get() = if (agent.tier == guide.tier) listOf(agent) else listOf(guide, agent)

        val downloadBytes: Long get() = files.sumOf { it.bytes }
    }

    /**
     * The phone ladder: the chat model, or with [thinker] DeepSeek R1 (7B from 6 GB of RAM, else
     * the 1.5B). Cael shares whichever it is: one llama-server on :8080 serves both.
     */
    fun pick(ramMb: Int, thinker: Boolean = false): Pick {
        val agent = when {
            !thinker -> GGUF.getValue(PHONE_TIER)
            ramMb >= 6 * 1024 -> GGUF.getValue("7b")
            else -> GGUF.getValue("1.5b")
        }
        val note = when {
            !thinker -> "Qwen3 1.7B with its thinking off: quick answers on a phone's CPU once its " +
                "prompt is cached; good at chat, so-so at long tool-using jobs. Bring a " +
                "provider key for those"
            agent.tier == "7b" -> "the thinker: DeepSeek R1 7B thinks before it answers, which takes minutes " +
                "on a phone; the server caps its thinking at $REASONING_BUDGET tokens"
            else -> "the thinker: DeepSeek R1 1.5B thinks before it answers; the server caps its " +
                "thinking at $REASONING_BUDGET tokens. <= 5 GB RAM: not reliable for " +
                "multi-step tool calls"
        }
        return Pick(ramMb, agent, agent, listOf(note), thinker)
    }

    /**
     * llama-server's flags after `-m`, `--host`, `--port` and the thread counts (`serve_args` in
     * the Python module): the context, the chat template's own tool and reasoning handling, the
     * thinking off for the chat model or capped for the thinker (its thoughts go to
     * `reasoning_content`, which the dashboard shows as "Thinking"), one request at a time, and
     * the prompt cache kept in RAM between turns. Prompt caching itself is the server's default.
     * One slot: on a phone's CPU two requests at once (the Runtime's memory step beside the next
     * turn) only halve each other's speed, and the agent's cached prompt comes back from RAM
     * after the other request instead of being read again.
     */
    fun serveArgs(ctx: Int, thinker: Boolean): List<String> {
        val args = mutableListOf("-c", ctx.toString(), "--jinja")
        args += if (thinker) {
            listOf("--reasoning-format", "deepseek", "--reasoning-budget", REASONING_BUDGET.toString())
        } else {
            listOf("--reasoning", "off")
        }
        return args + listOf("-np", "1", "--cache-ram", CACHE_RAM_MB.toString())
    }

    /** Total RAM in MiB from `ActivityManager.MemoryInfo.totalMem`. */
    fun ramMb(totalBytes: Long): Int = (totalBytes / (1024L * 1024L)).toInt()

    // --- parity with scripts/model_ladder.py ---------------------------------------

    private fun ggufJson(g: Gguf): JSONObject = JSONObject()
        .put("name", g.name).put("file", g.file).put("repo", g.repo).put("sha256", g.sha256).put("bytes", g.bytes)

    /** `Model` as `dataclasses.asdict` prints it. */
    private fun modelJson(g: Gguf): JSONObject = JSONObject()
        .put("tier", g.tier).put("runner", RUNNER).put("name", g.name).put("file", g.file).put("url", g.url)
        .put("sha256", g.sha256).put("bytes", g.bytes).put("pull", "")

    /** `Pick` as `dataclasses.asdict` prints it for `platform = "termux"`. */
    fun pickJson(p: Pick): JSONObject = JSONObject()
        .put("platform", "termux").put("ram_mb", p.ramMb).put("runner", RUNNER)
        .put("agent", modelJson(p.agent)).put("guide", modelJson(p.guide))
        .put("provider_alias_agent", p.providerAgent).put("provider_alias_guide", p.providerGuide)
        .put("notes", JSONArray(p.notes))
        .put("thinker", p.thinker).put("ctx", p.ctx).put("serve_args", JSONArray(serveArgs(p.ctx, p.thinker)))

    /** The pins and the guide tier, the keys `scripts/android_body_fixtures.py` writes beside the picks. */
    fun export(): JSONObject = JSONObject()
        .put("gguf", JSONObject().also { o -> for ((tier, g) in GGUF) o.put(tier, ggufJson(g)) })
        .put("guide_tier", GUIDE_TIER)
        .put("phone_tier", PHONE_TIER)
        .put("hf", HF)
}
