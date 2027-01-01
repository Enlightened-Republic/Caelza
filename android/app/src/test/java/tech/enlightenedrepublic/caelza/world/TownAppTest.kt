package tech.enlightenedrepublic.caelza.world

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/** The town app the Town tab opens on a phone: its package, its download, the extras it gets. */
class TownAppTest {
    @Test
    fun the_extras_are_a_name_and_a_plot_and_nothing_else() {
        assertEquals(mapOf("follow" to "Tripp"), TownApp.extras("  Tripp ", null))
        assertEquals(mapOf("visit" to "B"), TownApp.extras("", "B"))
        assertEquals(mapOf("follow" to "x".repeat(24), "visit" to "A12"), TownApp.extras("x".repeat(40), "A12"))
        assertEquals(emptyMap<String, String>(), TownApp.extras(null, "ABCD"))
        assertEquals(emptyMap<String, String>(), TownApp.extras("   ", "B/1"))
        assertEquals(mapOf("follow" to "ab"), TownApp.extras("a\u0000b", null))
    }

    @Test
    fun the_loading_line_says_what_is_happening_and_always_goes_away() {
        assertTrue(TownApp.LOADING_LINE.startsWith("Loading Ether Hollow"))
        assertTrue("it says the wait is long, so a blank minute is not a hang", TownApp.LOADING_LINE.contains("about a minute"))
        // Longer than the slowest load seen on a phone (75 s), short enough that it never sits over the town for good.
        assertTrue(TownApp.LOADING_MAX_MS in 90_000L..300_000L)
        val activity = sequenceOf("src/main/java/tech/enlightenedrepublic/caelza/world/TownActivity.kt", "app/src/main/java/tech/enlightenedrepublic/caelza/world/TownActivity.kt")
            .map { File(it) }.firstOrNull { it.isFile }
        if (activity != null) {
            val text = activity.readText()
            assertTrue("the line is shown when the town opens", text.contains("text = TownApp.LOADING_LINE"))
            assertTrue("it goes when the town's main loop starts", text.contains("override fun onGodotMainLoopStarted()") && text.contains("runOnUiThread { hideLoading() }"))
            assertTrue("and after a while at the latest", text.contains("main.postDelayed({ hideLoading() }, TownApp.LOADING_MAX_MS)"))
        }
    }

    @Test
    fun the_package_and_download_match_the_dashboard_and_the_manifest() {
        assertEquals("online.enlightenedrepublic.etherhollow", TownApp.PACKAGE)
        assertEquals("com.godot.game.GodotApp", TownApp.ACTIVITY)
        assertTrue(TownApp.DOWNLOAD_URL.startsWith("https://github.com/Enlightened-Republic/Caelza/releases/download/"))
        val web = sequenceOf("../runtime/overlay/web/src/pages/town.logic.ts", "../../runtime/overlay/web/src/pages/town.logic.ts")
            .map { File(it) }.firstOrNull { it.isFile }
        if (web != null) assertTrue("web TOWN_APP_URL is the same APK", web.readText().contains(TownApp.DOWNLOAD_URL))
        val manifest = sequenceOf("src/main/AndroidManifest.xml", "app/src/main/AndroidManifest.xml")
            .map { File(it) }.firstOrNull { it.isFile }
        if (manifest != null) {
            assertTrue("the shell may see the town's package", manifest.readText().contains("<package android:name=\"${TownApp.PACKAGE}\" />"))
        }
    }
}
