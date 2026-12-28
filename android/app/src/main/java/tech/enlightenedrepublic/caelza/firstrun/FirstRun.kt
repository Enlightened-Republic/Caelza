package tech.enlightenedrepublic.caelza.firstrun

import tech.enlightenedrepublic.caelza.model.ModelLadder
import tech.enlightenedrepublic.caelza.runtime.RuntimeStore

/**
 * The first run's shape, with nothing Android in it so the tests can walk
 * it: the steps in order, the two doors to a brain (design §5, vision §3.4),
 * the `caelza config set` entries each door writes (the same ones
 * `scripts/model-setup.sh` and `caelza quickstart` write on Termux), and
 * the line about what this phone can run. The Activity renders it; the
 * key door's providers and picks come from ModelCatalog (bundle/models.json).
 */
object FirstRun {
    const val PREFS = "caelza"
    const val DONE = "first_run_done"

    enum class Step { HELLO, RUNTIME, BRAIN, SHIZUKU, PERMISSIONS, BATTERY, HUB, START }

    enum class Door { LOCAL, KEY }

    fun next(step: Step): Step? = Step.values().getOrNull(step.ordinal + 1)

    /**
     * Opened from the dashboard to change the brain (`window.caelzaShell.openSetup`, the Simple
     * Dashboard's brain cards): this intent extra names the door, and the wizard opens on it for
     * the agent that is there, saves, restarts the Runtime so it uses the new brain, and closes.
     */
    const val EXTRA_DOOR = "door"

    /** `key` or `local` (any case) from the dashboard; anything else opens the wizard from the top. */
    fun doorFrom(extra: String?): Door? = when (extra?.trim()?.lowercase()) {
        "key" -> Door.KEY
        "local" -> Door.LOCAL
        else -> null
    }

    /** Where the owner is in the first run, kept in [PREFS] so leaving for Shizuku (or Android killing the app meanwhile) never starts it over. */
    const val STEP = "first_run_step"

    /** Set while the owner is away in Shizuku's app or its permission prompt for this step. */
    const val SHIZUKU_AWAY = "first_run_shizuku_away"

    /** The step to resume at: the saved one, else the start. A name from an older or newer app falls back to the start. */
    fun resume(saved: String?): Step =
        saved?.let { s -> Step.values().firstOrNull { it.name == s } } ?: Step.HELLO

    /**
     * Back from Shizuku: once it is ready, the wizard goes on to the next step by itself
     * instead of leaving the owner on a screen that is done. Only when the owner went
     * there from this step; arriving at the step with Shizuku already ready shows it.
     */
    fun afterShizuku(step: Step, ready: Boolean, wentAway: Boolean): Step =
        if (step == Step.SHIZUKU && ready && wentAway) next(step) ?: step else step

    /**
     * Only for a phone where an earlier version made Cael: he follows the brain the owner picks, so his
     * chat keeps answering. A new phone gets no Cael; the owner's agent is the only one here.
     * He has the guide profile: read-only, every tool denied. He only
     * explains and shows the owner where to tap (`deny_all_tools` is what takes the tools away; an
     * empty allow-list alone would mean unrestricted).
     */
    fun caelConfig(provider: String): List<Pair<String, String>> = listOf(
        "agents.cael.model_provider" to provider,
        "agents.cael.risk_profile" to "guide",
        "risk_profiles.guide.level" to "readonly",
        "risk_profiles.guide.deny_all_tools" to "true",
        "risk_profiles.guide.allowed_tools" to "[]",
        "risk_profiles.guide.auto_approve" to "[]",
    )

    /** Longest answer on the phone's model, thinking included: a runaway reply stops instead of running for minutes. */
    const val LOCAL_MAX_TOKENS = 1024

    /** Seconds the Runtime waits on the phone's model: a first, uncached prompt can take a few minutes on a slow phone. */
    const val LOCAL_TIMEOUT_S = 900

    /**
     * The free, local door: the pick's model behind the llamacpp alias (and behind an earlier
     * Cael's, [hasCael]; one server serves both), its context so the Runtime trims history before the server overflows, a
     * cap on the answer, room for a slow first prompt, and the agent on the local profiles (a
     * few tools, a short history: RuntimeStore.localRiskBlock).
     */
    fun localConfig(pick: ModelLadder.Pick, hasCael: Boolean = false): List<Pair<String, String>> = listOf(
        "providers.models.llamacpp.local.model" to pick.agent.name,
        "providers.models.llamacpp.local.context_window" to pick.ctx.toString(),
        "providers.models.llamacpp.local.max_tokens" to LOCAL_MAX_TOKENS.toString(),
        "providers.models.llamacpp.local.timeout_secs" to LOCAL_TIMEOUT_S.toString(),
        "agents.main.model_provider" to pick.providerAgent,
        "agents.main.risk_profile" to RuntimeStore.LOCAL_PROFILE,
        "agents.main.runtime_profile" to RuntimeStore.LOCAL_PROFILE,
    ) + if (!hasCael) emptyList() else listOf(
        "providers.models.llamacpp.guide.model" to pick.guide.name,
        "providers.models.llamacpp.guide.context_window" to pick.ctx.toString(),
        "providers.models.llamacpp.guide.max_tokens" to LOCAL_MAX_TOKENS.toString(),
        "providers.models.llamacpp.guide.timeout_secs" to LOCAL_TIMEOUT_S.toString(),
    ) + caelConfig(pick.providerGuide)

    /**
     * Bring your own: the key and model under `<provider>.default`, the agent on it (and an earlier Cael, [hasCael]).
     * The provider comes from the curated catalog (ModelCatalog, bundle/models.json); an empty
     * model means its best pick.
     */
    fun keyConfig(provider: ModelCatalog.Provider, model: String, key: String, hasCael: Boolean = false): List<Pair<String, String>> = listOf(
        "providers.models.${provider.id}.default.api_key" to key.trim(),
        "providers.models.${provider.id}.default.model" to model.trim().ifEmpty { provider.best.id },
        "agents.main.model_provider" to provider.alias,
        // A provider's model reads a full prompt in a moment: every tool and the Runtime's defaults again.
        "agents.main.risk_profile" to RuntimeStore.KEY_PROFILE,
        "agents.main.runtime_profile" to RuntimeStore.KEY_PROFILE,
    ) + if (hasCael) caelConfig(provider.alias) else emptyList()

    /** A key is one word of some length; the provider says the rest when it is wrong. */
    fun keyLooksRight(key: String): Boolean {
        val k = key.trim()
        return k.length >= 16 && k.none { it.isWhitespace() }
    }

    /** The line about the pick. */
    fun pickLine(pick: ModelLadder.Pick): String {
        val gb = "%.1f".format(pick.ramMb / 1024.0)
        val what = "one model, ${pick.agent.name} (${pick.agent.mib} MiB), for your agent"
        val honest = if (!pick.thinker) {
            "It answers in seconds once it has warmed up; the very first reply takes a minute while it reads who it is. " +
                "It is good at chat, less so at long tool-using jobs; for those, bring a key later."
        } else {
            "It thinks before it answers, so every reply takes minutes on a phone. Untick the thinker for quick answers."
        }
        return "This phone has about $gb GB of RAM, so you'd get $what. $honest"
    }
}
