package tech.enlightenedrepublic.caelza.firstrun

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import tech.enlightenedrepublic.caelza.body.Repo
import tech.enlightenedrepublic.caelza.model.ModelLadder
import java.io.File

/** The first run's shape: the steps, what each door writes, the line about this phone. */
class FirstRunTest {
    private val providers by lazy { ModelCatalog.parse(File(Repo.root, "bundle/models.json").readText()) }

    @Test
    fun the_steps_run_in_order_and_end() {
        var step: FirstRun.Step? = FirstRun.Step.HELLO
        val walked = mutableListOf<FirstRun.Step>()
        while (step != null) {
            walked += step
            step = FirstRun.next(step)
        }
        assertEquals(FirstRun.Step.values().toList(), walked)
        assertNull(FirstRun.next(FirstRun.Step.START))
    }

    @Test
    fun the_wizard_resumes_where_the_owner_left_it() {
        // Nothing saved, or a name this app does not know: the start.
        assertEquals(FirstRun.Step.HELLO, FirstRun.resume(null))
        assertEquals(FirstRun.Step.HELLO, FirstRun.resume(""))
        assertEquals(FirstRun.Step.HELLO, FirstRun.resume("MEET_THE_AGENT_FROM_THE_FUTURE"))
        // Every step comes back as itself (the Shizuku round trip lands on Shizuku, not on Hello).
        for (s in FirstRun.Step.values()) assertEquals(s, FirstRun.resume(s.name))
    }

    @Test
    fun back_from_shizuku_it_moves_on_once_shizuku_is_ready() {
        val shizuku = FirstRun.Step.SHIZUKU
        assertEquals(FirstRun.Step.PERMISSIONS, FirstRun.afterShizuku(shizuku, ready = true, wentAway = true))
        // Not ready yet: the same step, so the owner can try again.
        assertEquals(shizuku, FirstRun.afterShizuku(shizuku, ready = false, wentAway = true))
        // Arriving at the step with Shizuku ready already: shown, not skipped past unseen.
        assertEquals(shizuku, FirstRun.afterShizuku(shizuku, ready = true, wentAway = false))
        // Any other step stays put.
        for (s in FirstRun.Step.values().filter { it != shizuku }) {
            assertEquals(s, FirstRun.afterShizuku(s, ready = true, wentAway = true))
        }
    }

    @Test
    fun the_local_door_writes_what_model_setup_sh_writes() {
        val pick = ModelLadder.pick(7_600)
        assertEquals(
            listOf(
                "providers.models.llamacpp.local.model" to "Qwen3-1.7B-Q4_0",
                "providers.models.llamacpp.local.context_window" to "6144",
                "providers.models.llamacpp.local.max_tokens" to "1024",
                "providers.models.llamacpp.local.timeout_secs" to "900",
                "agents.main.model_provider" to "llamacpp.local",
                // A small prompt for the phone's model: a few tools, a short history (RuntimeStore.localRiskBlock).
                "agents.main.risk_profile" to "phone_chat",
                "agents.main.runtime_profile" to "phone_chat",
            ),
            FirstRun.localConfig(pick),
        )
        // The thinker's room to think.
        val thinker = FirstRun.localConfig(ModelLadder.pick(7_600, thinker = true)).toMap()
        assertEquals("DeepSeek-R1-Distill-Qwen-7B-Q4_K_M", thinker["providers.models.llamacpp.local.model"])
        assertEquals("8192", thinker["providers.models.llamacpp.local.context_window"])
    }

    @Test
    fun the_key_door_writes_the_dotted_alias_quickstart_creates() {
        val anthropic = providers.first { it.id == "anthropic" }
        // An empty model means the catalog's best pick for that provider.
        val entries = FirstRun.keyConfig(anthropic, "  ", " sk-ant-abcdefghijklmnopqrstuvwxyz ")
        assertEquals("providers.models.anthropic.default.api_key" to "sk-ant-abcdefghijklmnopqrstuvwxyz", entries[0])
        assertEquals("providers.models.anthropic.default.model" to "claude-sonnet-5-5", entries[1])
        assertEquals("agents.main.model_provider" to "anthropic.default", entries[2])
        // A provider's model gets every tool and the Runtime's defaults back.
        assertEquals("agents.main.risk_profile" to "phone", entries[3])
        assertEquals("agents.main.runtime_profile" to "phone", entries[4])
        assertEquals("the agent, and nobody else", 5, entries.size)
        val openrouter = providers.first { it.id == "openrouter" }
        assertEquals(
            "providers.models.openrouter.default.model" to "google/gemini-2.5-pro",
            FirstRun.keyConfig(openrouter, " google/gemini-2.5-pro ", "sk-or-v1-0123456789abcdef")[1],
        )
        assertEquals(8, providers.size)
        assertTrue(providers.all { it.alias == "${it.id}.default" })
    }

    /** A phone an earlier version made Cael on: he follows the brain, still with no tools. A new phone never gets him. */
    @Test
    fun only_a_phone_that_has_cael_configures_him() {
        val pick = ModelLadder.pick(7_600)
        val anthropic = providers.first { it.id == "anthropic" }
        val key = "sk-ant-abcdefghijklmnopqrstuvwxyz"
        for (fresh in listOf(FirstRun.localConfig(pick), FirstRun.keyConfig(anthropic, "", key))) {
            assertTrue(fresh.toString(), fresh.none { "cael" in it.first || "guide" in it.first })
        }
        val local = FirstRun.localConfig(pick, hasCael = true)
        assertEquals(FirstRun.localConfig(pick), local.take(FirstRun.localConfig(pick).size))
        assertEquals("Qwen3-1.7B-Q4_0", local.toMap()["providers.models.llamacpp.guide.model"])
        assertEquals("6144", local.toMap()["providers.models.llamacpp.guide.context_window"])
        assertEquals("llamacpp.guide", local.toMap()["agents.cael.model_provider"])
        val keyed = FirstRun.keyConfig(anthropic, "", key, hasCael = true)
        assertEquals("anthropic.default", keyed.toMap()["agents.cael.model_provider"])
        for (his in listOf(local.toMap(), keyed.toMap())) {
            assertEquals("guide", his["agents.cael.risk_profile"])
            assertEquals("readonly", his["risk_profiles.guide.level"])
            assertEquals("true", his["risk_profiles.guide.deny_all_tools"])
            assertEquals("[]", his["risk_profiles.guide.allowed_tools"])
            assertEquals("[]", his["risk_profiles.guide.auto_approve"])
        }
    }

    @Test
    fun a_key_is_one_long_word() {
        assertTrue(FirstRun.keyLooksRight("sk-ant-api03-abcdefghijklmnop"))
        assertFalse(FirstRun.keyLooksRight("short"))
        assertFalse(FirstRun.keyLooksRight("sk-ant with a space inside it here"))
        assertFalse(FirstRun.keyLooksRight("   "))
    }

    @Test
    fun the_line_says_what_this_phone_gets_honestly() {
        val small = FirstRun.pickLine(ModelLadder.pick(3_500))
        assertTrue(small, small.startsWith("This phone has about 3.4 GB of RAM"))
        assertTrue(small, "one model, Qwen3-1.7B-Q4_0 (1174 MiB), for your agent" in small)
        assertTrue(small, "the very first reply takes a minute" in small)
        assertTrue(small, "bring a key later" in small)
        val thinker = FirstRun.pickLine(ModelLadder.pick(8 * 1024, thinker = true))
        assertTrue(thinker, "one model, DeepSeek-R1-Distill-Qwen-7B-Q4_K_M (4466 MiB), for your agent" in thinker)
        assertTrue(thinker, "every reply takes minutes on a phone" in thinker)
    }

    @Test
    fun the_dashboards_brain_cards_open_the_wizard_at_their_door() {
        assertEquals(FirstRun.Door.KEY, FirstRun.doorFrom("key"))
        assertEquals(FirstRun.Door.LOCAL, FirstRun.doorFrom(" Local "))
        // "plus" is not offered yet, and no extra at all is the full first run.
        assertNull(FirstRun.doorFrom("plus"))
        assertNull(FirstRun.doorFrom(null))
        assertEquals("door", FirstRun.EXTRA_DOOR)
    }
}
