package tech.enlightenedrepublic.caelza.web

import org.junit.Assert.assertEquals
import org.junit.Test

class StripFoldTest {
    @Test
    fun withTheDashboardOnScreenTheDetailFoldsUnderTheRuntimeLine() {
        val rows = StripFold.rows(dashboard = true, open = false, bodyReady = true, sensorsReady = true)
        assertEquals(StripFold.Rows(body = false, sensors = false, hint = StripFold.FOLDED_HINT), rows)
    }

    @Test
    fun aTapOpensBothLinesAndASecondTapFoldsThem() {
        val open = StripFold.rows(dashboard = true, open = true, bodyReady = true, sensorsReady = true)
        assertEquals(StripFold.Rows(body = true, sensors = true, hint = StripFold.OPEN_HINT), open)
        val again = StripFold.rows(dashboard = true, open = false, bodyReady = true, sensorsReady = true)
        assertEquals(false, again.body)
        assertEquals(false, again.sensors)
    }

    @Test
    fun aLineThatStillNeedsTheOwnerNeverFolds() {
        val noPhone = StripFold.rows(dashboard = true, open = false, bodyReady = false, sensorsReady = true)
        assertEquals(StripFold.Rows(body = true, sensors = false, hint = StripFold.FOLDED_HINT), noPhone)
        val noSensor = StripFold.rows(dashboard = true, open = false, bodyReady = true, sensorsReady = false)
        assertEquals(StripFold.Rows(body = false, sensors = true, hint = StripFold.FOLDED_HINT), noSensor)
    }

    @Test
    fun withoutTheDashboardTheStripIsWholeAndHasNoMark() {
        for (open in listOf(false, true)) {
            val rows = StripFold.rows(dashboard = false, open = open, bodyReady = true, sensorsReady = true)
            assertEquals(StripFold.Rows(body = true, sensors = true, hint = ""), rows)
        }
    }
}
