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
