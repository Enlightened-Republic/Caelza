package tech.enlightenedrepublic.caelza.update

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The one Update: the Runtime catching up with the app, the job the page polls, where downloads may come from. */
class OneUpdateTest {
    @Test
    fun aNewAppBringsTheRuntimeUpToItsOwnVersion() {
        // The 2026-12-05 bug: the 0.8.9 APK went in, files/runtime/0.8.8 kept running.
        assertEquals("0.8.9", RuntimeSync.wanted("0.8.9", "0.8.8"))
        assertEquals("0.9.0", RuntimeSync.wanted("0.9.0", "0.8.10"))
        assertEquals("0.8.10", RuntimeSync.wanted("0.8.10", "0.8.9"))     // numbers, not text: 10 > 9
        assertEquals("0.9.0", RuntimeSync.wanted("0.9.0", "0.8.15"))
        assertEquals(9_000L, AppUpdater.versionCode("v0.9.0"))
        assertTrue(AppUpdater.versionCode("0.9.0")!! > AppUpdater.versionCode("0.8.15")!!)
        assertEquals("0.9.1", RuntimeSync.wanted("0.9.1", "0.9.0"))
        assertEquals(9_001L, AppUpdater.versionCode("v0.9.1"))
        assertTrue(AppUpdater.versionCode("0.9.1")!! > AppUpdater.versionCode("0.9.0")!!)
        assertEquals("0.8.15", RuntimeSync.wanted("0.8.15", "0.8.14"))
        assertEquals(8_015L, AppUpdater.versionCode("v0.8.15"))
        assertTrue(AppUpdater.versionCode("0.8.15")!! > AppUpdater.versionCode("0.8.14")!!)
        assertEquals("0.8.14", RuntimeSync.wanted("0.8.14", "0.8.13"))
        assertEquals(8_014L, AppUpdater.versionCode("v0.8.14"))
        assertTrue(AppUpdater.versionCode("0.8.14")!! > AppUpdater.versionCode("0.8.13")!!)
        assertEquals("0.8.13", RuntimeSync.wanted("0.8.13", "0.8.12"))
        assertEquals(8_013L, AppUpdater.versionCode("v0.8.13"))
        assertTrue(AppUpdater.versionCode("0.8.13")!! > AppUpdater.versionCode("0.8.12")!!)
        assertEquals("0.8.12", RuntimeSync.wanted("0.8.12", "0.8.11"))
        assertEquals(8_012L, AppUpdater.versionCode("v0.8.12"))
        assertTrue(AppUpdater.versionCode("0.8.12")!! > AppUpdater.versionCode("0.8.11")!!)
        assertEquals("0.8.11", RuntimeSync.wanted("0.8.11", "0.8.10"))
        assertEquals(8_011L, AppUpdater.versionCode("v0.8.11"))
        assertTrue(AppUpdater.versionCode("0.8.11")!! > AppUpdater.versionCode("0.8.10")!!)
        assertEquals(8_010L, AppUpdater.versionCode("v0.8.10"))
        assertTrue(AppUpdater.versionCode("0.8.10")!! > AppUpdater.versionCode("0.8.9")!!)
        assertEquals("0.9.0", RuntimeSync.wanted("0.9.0+build", "0.8.9+zeroclaw.c473221313"))
    }

    @Test
    fun theRuntimeIsLeftAloneWhenItIsCurrentAheadOrNotARelease() {
        assertNull(RuntimeSync.wanted("0.8.9", "0.8.9"))
        assertNull(RuntimeSync.wanted("0.8.9", "0.9.0"))                 // the Advanced Update ran ahead: never a downgrade
        assertNull(RuntimeSync.wanted("0.8.9", "0.8.10"))
        assertNull(RuntimeSync.wanted("0.0.0-dev", "0.8.8"))             // a dev APK pins nothing
        assertNull(RuntimeSync.wanted("0.8.9", null))                    // no Runtime yet: the first run installs it
        assertNull(RuntimeSync.wanted("0.8.9", " "))
        assertNull(RuntimeSync.wanted("0.8.9", "dev-abc12345"))          // a developer's own build
    }

    @Test
    fun theJobAnswersTheWayTheGatewaysUpdateRouteDoes() {
        UpdateJob.fail("reset")
        assertTrue(UpdateJob.begin("0.8.9", "0.9.0"))
        assertFalse("one job at a time", UpdateJob.begin("0.8.9", "0.9.0"))
        UpdateJob.stage("download", "downloading the app")
        var j = JSONObject(UpdateJob.json())
        assertEquals("app", j.getString("via"))
        assertTrue(j.getBoolean("supported"))
        assertTrue(j.getBoolean("running"))
        assertEquals("download", j.getString("stage"))
        assertEquals("0.8.9", j.getString("current_version"))
        assertEquals("0.9.0", j.getString("target_version"))
        assertTrue(j.isNull("error"))

        UpdateJob.handedOff("restarting", "installed")
        j = JSONObject(UpdateJob.json())
        assertTrue("the page keeps waiting for the new version", j.getBoolean("running"))
        assertTrue(j.getBoolean("ok"))
        assertEquals("restarting", j.getString("stage"))

        UpdateJob.fail(UpdateJob.CANCELLED)
        j = JSONObject(UpdateJob.json())
        assertFalse(j.getBoolean("running"))
        assertEquals(UpdateJob.CANCELLED, j.getString("error"))
        assertTrue("a new job can start after a failure", UpdateJob.begin("0.8.9", null))
        assertTrue(JSONObject(UpdateJob.json()).isNull("target_version"))
        UpdateJob.fail("done")
    }

    @Test
    fun onlyThisReposReleaseDownloadsAreOffered() {
        val ours = "https://github.com/Enlightened-Republic/Caelza/releases/download/v0.9.0/caelza-app-0.9.0.apk"
        assertTrue(AppUpdater.isOurDownload(ours))
        assertTrue(AppUpdater.isOurDownload(ours.lowercase()))
        assertFalse(AppUpdater.isOurDownload("https://github.com/someone/Caelza/releases/download/v0.9.0/caelza-app-0.9.0.apk"))
        assertFalse(AppUpdater.isOurDownload(ours.replace("https://", "http://")))
        assertFalse(AppUpdater.isOurDownload("https://github.com/Enlightened-Republic/Caelza/releases/download/../../x/caelza-app-0.9.0.apk"))

        fun asset(name: String, url: String) = JSONObject().put("name", name).put("browser_download_url", url)
        val elsewhere = JSONObject()
            .put("tag_name", "v0.9.0")
            .put("assets", JSONArray(listOf(
                asset("caelza-app-0.9.0.apk", "https://evil.example/caelza-app-0.9.0.apk"),
                asset("caelza-app-0.9.0.apk.sha256", "$ours.sha256"),
            )))
        assertNull(AppUpdater.parse(elsewhere.toString()))
    }
}
