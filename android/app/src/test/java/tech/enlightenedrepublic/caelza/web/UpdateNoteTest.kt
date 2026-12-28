package tech.enlightenedrepublic.caelza.web

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class UpdateNoteTest {
    @Test
    fun aTapThatFindsNothingNewerSaysSoWithTheVersion() {
        assertEquals("You are up to date (0.8.15).", UpdateNote.done("0.8.15", promoted = false, detail = "already current", app = "0.8.15"))
        // A build suffix and a leading v are not the owner's business.
        assertEquals("You are up to date (0.8.15).", UpdateNote.done("v0.8.15+zeroclaw.c473221313", false, "already current", "0.8.15"))
    }

    @Test
    fun anEngineThatIsCurrentUnderAnOlderAppDoesNotClaimEverythingIs() {
        val note = UpdateNote.done("0.8.16", promoted = false, detail = "already current", app = "0.8.15")
        assertTrue(note.startsWith("The engine is up to date (0.8.16). The app itself is still 0.8.15"))
        // An app ahead of the engine's release (a test build) is not "older".
        assertEquals("You are up to date (0.8.15).", UpdateNote.done("0.8.15", false, "already current", "0.9.0"))
    }

    @Test
    fun anUpdateThatWentInSaysWhichVersion() {
        assertEquals("Updated to 0.8.16. Restarting...", UpdateNote.done("0.8.16", promoted = true, detail = "ok", app = "0.8.15"))
    }

    @Test
    fun aNewEngineThatDidNotHoldLeavesTheOldOneAndSaysSo() {
        val note = UpdateNote.done("0.8.16", promoted = false, detail = "gateway never answered /health", app = "0.8.15")
        assertEquals("The update to 0.8.16 did not start properly, so nothing was changed. You are still on the version you had.", note)
        assertFalse("health" in note)
    }

    @Test
    fun theStepsOfAnUpdateArePlainWords() {
        assertEquals("Downloading 0.8.16...", UpdateNote.progress("found v0.8.16: caelza-0.8.16-aarch64-linux-android.tar.gz"))
        assertEquals("Checking that the new version starts...", UpdateNote.progress("checksum ok"))
        assertEquals("Checking that the new version starts...", UpdateNote.progress("no checksum published; trusting the archive"))
        assertEquals("Switching to the new version...", UpdateNote.progress("installed 0.8.16, current"))
        // A line with nothing new for the owner keeps what the note showed.
        assertNull(UpdateNote.progress("v0.8.15 is already current"))
        assertNull(UpdateNote.progress("probe failed; 0.8.16 discarded, 0.8.15 stays current"))
    }

    @Test
    fun aFailedCheckIsSaidInPlainWords() {
        assertTrue("no internet connection" in UpdateNote.failed("Unable to resolve host \"api.github.com\": No address associated with hostname"))
        assertTrue("too slow" in UpdateNote.failed("connect timed out"))
        assertTrue("wait a while" in UpdateNote.failed("HTTP 403 for https://api.github.com/repos/x/y/releases/latest"))
        assertTrue("Could not find an update for this phone" in UpdateNote.failed("release v0.8.16 has no -aarch64-linux-android.tar.gz asset"))
        assertTrue("did not arrive whole" in UpdateNote.failed("checksum mismatch for caelza.tar.gz: expected abc, got def"))
        assertTrue("not enough free space" in UpdateNote.failed("write failed: ENOSPC (No space left on device)"))
        assertEquals("The update did not go through. Nothing was changed. The reason is in Logs.", UpdateNote.failed(null))
        // Never the raw reason, never a web address.
        for (raw in listOf("HTTP 500 for https://api.github.com/x", "IllegalStateException", "connect timed out")) {
            val said = UpdateNote.failed(raw)
            assertFalse("http" in said.lowercase())
            assertTrue(said.endsWith("Nothing was changed.") || said.endsWith("The reason is in Logs."))
        }
    }

    @Test
    fun simpleShowsTheVersionInOneSmallLine() {
        assertEquals("Caelza 0.8.15", UpdateNote.version("0.8.15", "0.8.15"))
        assertEquals("Caelza 0.8.15", UpdateNote.version("0.8.15+zeroclaw.abc", "v0.8.15"))
        assertEquals("Caelza 0.8.15", UpdateNote.version("0.8.15", null))
        assertEquals("Caelza 0.8.15 (engine 0.8.14)", UpdateNote.version("0.8.15", "0.8.14"))
    }

    @Test
    fun olderComparesNumbersNotText() {
        assertTrue(UpdateNote.older("0.8.9", "0.8.15"))
        assertFalse(UpdateNote.older("0.8.15", "0.8.9"))
        assertFalse(UpdateNote.older("0.8.15", "0.8.15"))
        assertFalse(UpdateNote.older("dev", "0.8.15"))
    }
}
