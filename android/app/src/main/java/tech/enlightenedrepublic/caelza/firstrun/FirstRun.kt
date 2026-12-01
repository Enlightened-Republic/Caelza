package tech.enlightenedrepublic.caelza.firstrun

import tech.enlightenedrepublic.caelza.model.ModelLadder

/**
 * The first run's shape, with nothing Android in it so the tests can walk
 * it: the steps in order, the two doors to a brain (design §5, vision §3.4),
 * the `caelza config set` entries each door writes (the same ones
 * `scripts/model-setup.sh` and `caelza quickstart` write on Termux), and
 * Cael's line about what this phone can run. The Activity renders it; the
 * key door's providers and picks come from ModelCatalog (bundle/models.json).
 */
object FirstRun {
    const val PREFS = "caelza"
    const val DONE = "first_run_done"

    enum class Step { HELLO, RUNTIME, BRAIN, SHIZUKU, PERMISSIONS, BATTERY, HUB, START }

    enum class Door { LOCAL, KEY }

    fun next(step: Step): Step? = Step.values().getOrNull(step.ordinal + 1)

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

    /** Cael's one tool: he gives the owner's agent who it is when they first meet (RuntimeStore.GUIDE_TOOL). */
    const val GUIDE_TOOL = "shape_agent"

    /**
     * Cael on the local guide model with the guide profile: supervised, and the one tool allowed and
     * auto-approved (an empty allow-list would mean unrestricted; `deny_all_tools` would take it away).
     */
    fun caelConfig(provider: String): List<Pair<String, String>> = listOf(
        "agents.cael.model_provider" to provider,
        "agents.cael.risk_profile" to "guide",
        "risk_profiles.guide.level" to "supervised",
        "risk_profiles.guide.deny_all_tools" to "false",
        "risk_profiles.guide.allowed_tools" to "[\"$GUIDE_TOOL\"]",
        "risk_profiles.guide.auto_approve" to "[\"$GUIDE_TOOL\"]",
    )

    /** The free, local door: the pick's models behind the llamacpp aliases, the agent on the big one, Cael on the 1.5B. */
    fun localConfig(pick: ModelLadder.Pick): List<Pair<String, String>> = listOf(
        "providers.models.llamacpp.local.model" to pick.agent.name,
        "providers.models.llamacpp.guide.model" to pick.guide.name,
        "agents.main.model_provider" to pick.providerAgent,
    ) + caelConfig(pick.providerGuide)

    /**
     * Bring your own: the key and model under `<provider>.default`, the agent and Cael on it.
     * The provider comes from the curated catalog (ModelCatalog, bundle/models.json); an empty
     * model means its best pick.
     */
    fun keyConfig(provider: ModelCatalog.Provider, model: String, key: String): List<Pair<String, String>> = listOf(
        "providers.models.${provider.id}.default.api_key" to key.trim(),
        "providers.models.${provider.id}.default.model" to model.trim().ifEmpty { provider.best.id },
        "agents.main.model_provider" to provider.alias,
    ) + caelConfig(provider.alias)

    /** A key is one word of some length; the provider says the rest when it is wrong. */
    fun keyLooksRight(key: String): Boolean {
        val k = key.trim()
        return k.length >= 16 && k.none { it.isWhitespace() }
    }

    /** Cael's line about the pick, in his voice. */
    fun pickLine(pick: ModelLadder.Pick): String {
        val gb = "%.1f".format(pick.ramMb / 1024.0)
        val what = if (pick.agent.tier == pick.guide.tier) {
            "one model, ${pick.agent.name} (${pick.agent.mib} MiB), for the agent and for me"
        } else {
            "${pick.agent.name} (${pick.agent.mib} MiB) for the agent and the 1.5B (${pick.guide.mib} MiB) for me"
        }
        val honest = if (pick.agent.tier == GUIDE_TIER_SHORT) {
            "It is good at chat and explanations, less so at long tool-using jobs; for those, bring a key later and keep me local."
        } else {
            "It is tight on a phone, so the agent keeps its context short."
        }
        return "This phone has about $gb GB of RAM, so you'd get $what. $honest"
    }

    private const val GUIDE_TIER_SHORT = ModelLadder.GUIDE_TIER
}
