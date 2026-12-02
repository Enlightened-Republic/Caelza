package tech.enlightenedrepublic.caelza.web

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class SimpleStripTest {
    @Test
    fun theOneLineSaysTheAgentsNameAndWhatItStillNeeds() {
        val line = SimpleStrip.line("Lio", SimpleStrip.Awake.AWAKE, phoneReady = true, missing = listOf("notifications"), pronoun = null)
        assertEquals("🟢 Lio is awake · can use your phone · can't see notifications yet", line.text)
        assertEquals(SimpleStrip.Ask.SENSORS, line.ask)
        assertEquals("Let them", line.button)
    }

    @Test
    fun thePronounComesFromTheAgentAndIsNeutralByDefault() {
        val him = SimpleStrip.line("Cael", SimpleStrip.Awake.AWAKE, phoneReady = false, missing = emptyList(), pronoun = "him")
        assertEquals("🟢 Cael is awake · can't use your phone yet", him.text)
        assertEquals(SimpleStrip.Ask.PHONE, him.ask)
        assertEquals("Let him", him.button)
        assertEquals("Let her", SimpleStrip.line("Ivy", SimpleStrip.Awake.AWAKE, false, emptyList(), "her").button)
        assertEquals("Let them", SimpleStrip.line("Ivy", SimpleStrip.Awake.AWAKE, false, emptyList(), "it").button)
    }

    @Test
    fun allSetMeansNoButton() {
        val line = SimpleStrip.line("Lio", SimpleStrip.Awake.AWAKE, phoneReady = true, missing = emptyList(), pronoun = "them")
        assertEquals("🟢 Lio is awake · can use your phone", line.text)
        assertNull(line.ask)
        assertNull(line.button)
    }

    @Test
    fun sleepWakingAndTroubleAreSaidPlainly() {
        assertEquals("⚪ Your agent is asleep · can use your phone", SimpleStrip.line(" ", SimpleStrip.Awake.ASLEEP, true, emptyList(), null).text)
        assertEquals("🟡 Lio is waking up · can use your phone", SimpleStrip.line("Lio", SimpleStrip.Awake.WAKING, true, emptyList(), null).text)
        assertEquals(
            "🔴 Lio needs a hand · can use your phone · can't use the camera or hear you yet",
            SimpleStrip.line("Lio", SimpleStrip.Awake.NEEDS_A_HAND, true, listOf("camera", "microphone"), null).text,
        )
    }

    @Test
    fun theLayoutDefaultsToSimple() {
        assertEquals(SimpleStrip.SIMPLE, SimpleStrip.mode(null))
        assertEquals(SimpleStrip.SIMPLE, SimpleStrip.mode("whatever"))
        assertEquals(SimpleStrip.ADVANCED, SimpleStrip.mode(" Advanced "))
    }
}
