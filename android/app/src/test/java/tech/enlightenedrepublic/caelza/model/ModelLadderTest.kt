package tech.enlightenedrepublic.caelza.model

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import tech.enlightenedrepublic.caelza.body.Repo
import tech.enlightenedrepublic.caelza.body.canon
import java.io.File

/** The phone ladder is `scripts/model_ladder.py`'s: the pins, the tiers by RAM, the notes, the server flags, word for word. */
class ModelLadderTest {
    private val fixture: JSONObject by lazy { JSONObject(File(Repo.appFixtures, "model-ladder.json").readText()) }

    @Test
    fun the_pins_and_the_tiers_are_the_python_modules() {
        val export = ModelLadder.export()
        for (key in listOf("gguf", "guide_tier", "phone_tier", "hf")) {
            assertEquals(key, canon(fixture.get(key)), canon(export.get(key)))
        }
    }

    @Test
    fun every_sample_pick_matches_the_python_pick() {
        val picks = fixture.getJSONArray("picks")
        assertTrue(picks.length() >= 10)
        for (i in 0 until picks.length()) {
            val expected = picks.getJSONObject(i)
            val ram = expected.getInt("ram_mb")
            val thinker = expected.getBoolean("thinker")
            assertEquals("ram $ram thinker $thinker", canon(expected), canon(ModelLadder.pickJson(ModelLadder.pick(ram, thinker))))
        }
    }

    @Test
    fun every_phone_gets_the_quick_chat_model_by_default_one_file_for_the_agent_and_cael() {
        for (ram in listOf(3_500, 6 * 1024, 12 * 1024)) {
            val p = ModelLadder.pick(ram)
            assertEquals("chat", p.agent.tier)
            assertEquals(p.agent, p.guide)
            assertEquals(listOf(p.agent), p.files)
            assertFalse(p.thinker)
            assertFalse(p.agent.thinker)
            assertEquals(ModelLadder.CONTEXT, p.ctx)
        }
        val chat = ModelLadder.pick(8 * 1024)
        // A reasonable download for a phone: about 1.2 GB, where the 7B R1 and the 1.5B were 5.8 GB.
        assertTrue(chat.downloadBytes < 1_300_000_000L)
        assertTrue(chat.agent.url.startsWith("https://huggingface.co/bartowski/Qwen_Qwen3-1.7B-GGUF/") && chat.agent.url.endsWith(chat.agent.file))
        assertEquals("llamacpp.local", chat.providerAgent)
        assertEquals("llamacpp.guide", chat.providerGuide)
        assertEquals(3_500, ModelLadder.ramMb(3_500L * 1024 * 1024))
    }

    @Test
    fun the_thinker_is_r1_by_ram_with_its_thinking_capped() {
        val small = ModelLadder.pick(5_000, thinker = true)
        assertEquals("1.5b", small.agent.tier)
        assertTrue(small.notes.single().contains("not reliable for"))
        val big = ModelLadder.pick(6 * 1024, thinker = true)
        assertEquals("7b", big.agent.tier)
        assertEquals(big.agent, big.guide)
        assertEquals(listOf(big.agent), big.files)
        assertTrue(big.agent.thinker)
        assertEquals(ModelLadder.CONTEXT_THINKER, big.ctx)
        val args = ModelLadder.serveArgs(big.ctx, thinker = true)
        assertEquals(listOf("--reasoning-budget", "512"), args.subList(args.indexOf("--reasoning-budget"), args.indexOf("--reasoning-budget") + 2))
        assertFalse(args.contains("off"))
    }

    @Test
    fun the_chat_model_runs_with_its_thinking_off_and_the_prompt_cache_kept() {
        val args = ModelLadder.serveArgs(ModelLadder.CONTEXT, thinker = false)
        assertEquals(listOf("-c", "6144", "--jinja", "--reasoning", "off", "-np", "1", "--cache-ram", "512"), args)
    }

    @Test
    fun a_serve_file_names_its_model_kind_by_its_pin() {
        assertFalse(ModelLadder.byFile("Qwen_Qwen3-1.7B-Q4_0.gguf")!!.thinker)
        assertTrue(ModelLadder.byFile("DeepSeek-R1-Distill-Qwen-7B-Q4_K_M.gguf")!!.thinker)
        assertEquals(null, ModelLadder.byFile("something-else.gguf"))
    }
}
