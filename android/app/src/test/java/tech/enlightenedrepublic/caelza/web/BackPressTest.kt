package tech.enlightenedrepublic.caelza.web

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class BackPressTest {
    @Test
    fun anOpenSheetClosesAndThePageStays() {
        assertEquals(BackPress.Then.STAY, BackPress.then(closed = true, canGoBack = true))
        assertEquals(BackPress.Then.STAY, BackPress.then(closed = true, canGoBack = false))
    }

    @Test
    fun withNothingOpenBackGoesToThePageBefore() {
        assertEquals(BackPress.Then.PAGE_BACK, BackPress.then(closed = false, canGoBack = true))
    }

    @Test
    fun onTheFirstPageWithNothingOpenBackLeavesTheApp() {
        assertEquals(BackPress.Then.LEAVE, BackPress.then(closed = false, canGoBack = false))
    }

    @Test
    fun onlyAPlainTrueFromThePageCountsAsClosed() {
        assertTrue(BackPress.closed("true"))
        assertTrue(BackPress.closed(" true\n"))
        assertFalse(BackPress.closed("false"))
        assertFalse(BackPress.closed("null"))
        assertFalse(BackPress.closed("\"true\""))
        assertFalse(BackPress.closed(""))
        assertFalse(BackPress.closed(null))
    }

    @Test
    fun theScriptAsksThePagesHelperAndNeverThrows() {
        assertTrue("window.caelzaBack&&window.caelzaBack()" in BackPress.SCRIPT)
        assertTrue("catch(e){return false;}" in BackPress.SCRIPT)
    }
}
