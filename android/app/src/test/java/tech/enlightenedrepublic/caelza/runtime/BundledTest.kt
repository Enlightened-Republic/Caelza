package tech.enlightenedrepublic.caelza.runtime

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import tech.enlightenedrepublic.caelza.update.RuntimeSync
import java.io.ByteArrayInputStream
import java.io.File

/**
 * A test build made from a branch carries its Runtime and its Mind (`assets/bundled`): which
 * asset is which, when the bundled Runtime replaces the installed one, and that a released
 * app (nothing bundled) is left exactly as it was.
 */
class BundledTest {
    @get:Rule
    val tmp = TemporaryFolder()

    private val runtime = "caelza-0.8.15-mind.3-aarch64-linux-android.tar.gz"
    private val mind = "caelza-mind-android-arm64-0.8.15-mind.3.tar.gz"
    /** As the APK holds them: each archive under `.bin` (the Android build unpacks a bare `.gz`), its checksum beside it. */
    private val names = listOf("$mind.bin", "$mind.sha256", "$runtime.bin", "$runtime.sha256")

    @Test
    fun each_archive_is_found_by_its_release_name_and_a_released_app_carries_none() {
        assertEquals(runtime, Bundled.runtimeAsset(names))
        assertEquals(mind, Bundled.mindAsset(names))
        assertEquals("0.8.15-mind.3", Bundled.runtimeVersion(runtime))
        assertEquals("0.8.15-mind.3", Bundled.mindVersion(mind))
        // The Mind's archive is never taken for the Runtime, nor a checksum for an archive.
        assertNull(Bundled.runtimeVersion(mind))
        assertNull(Bundled.mindVersion(runtime))
        assertNull(Bundled.mindVersion("$mind.sha256"))
        assertNull(Bundled.runtimeVersion("$runtime.sha256"))
        // What the Android build makes of a `.gz` left bare among the assets: a `.tar`, which is not the archive.
        assertNull(Bundled.runtimeAsset(listOf(runtime.removeSuffix(".gz"), "$runtime.sha256")))
        assertNull(Bundled.mindAsset(listOf(mind.removeSuffix(".gz"), "$mind.sha256")))
        // A released app: no assets/bundled at all.
        assertNull(Bundled.runtimeAsset(emptyList()))
        assertNull(Bundled.mindAsset(emptyList()))
    }

    @Test
    fun the_bundled_runtime_replaces_the_same_or_an_older_release_and_never_a_newer_one() {
        val bundled = "0.8.15-mind.3"
        assertTrue("nothing installed yet", Bundled.shouldInstall(bundled, null))
        assertTrue("the release it was built on", Bundled.shouldInstall(bundled, "0.8.15"))
        assertTrue("an earlier test build", Bundled.shouldInstall(bundled, "0.8.15-mind.2"))
        assertTrue("an older release", Bundled.shouldInstall(bundled, "0.8.14"))
        assertFalse("itself", Bundled.shouldInstall(bundled, "0.8.15-mind.3"))
        assertFalse("a later real release is never undone", Bundled.shouldInstall(bundled, "0.8.16"))
        assertFalse("a developer's own Runtime is left alone", Bundled.shouldInstall(bundled, "dev-1a2b3c4d"))
        // The test app's own version is no release tag, so the app never goes looking for a release of
        // that name; a real app released later (0.8.16) still brings its own Runtime over the test one.
        assertNull(RuntimeSync.wanted("0.8.15-mind.3", "0.8.15-mind.3"))
        assertNull(RuntimeSync.wanted("0.8.15-mind.3", "0.8.15"))
        assertEquals("0.8.16", RuntimeSync.wanted("0.8.16", "0.8.15-mind.3"))
    }

    @Test
    fun extract_copies_the_archive_and_its_checksum_under_their_own_names() {
        val content = mapOf("bundled/$runtime.bin" to "the runtime", "bundled/$runtime.sha256" to "abc  $runtime\n", "bundled/$mind" to "the mind")
        val opened = mutableListOf<String>()
        val open = { path: String -> opened += path; ByteArrayInputStream(content.getValue(path).toByteArray()) }
        val dir = File(tmp.root, "cache/bundled-runtime")
        val out = Bundled.extract(runtime, names.filter { it.startsWith("caelza-0") }, open, dir)
        assertEquals(File(dir, runtime), out)
        assertEquals("the runtime", out.readText())
        assertEquals("abc  $runtime\n", File(dir, "$runtime.sha256").readText())
        // The name is what ReleaseInstaller.update(archive = ...) reads the version from.
        assertEquals("0.8.15-mind.3", ReleaseInstaller.versionFromName(out.name, ReleaseInstaller.TARGET))
        // No checksum bundled beside it, and stored under its own name: only the archive is opened.
        opened.clear()
        Bundled.extract(mind, listOf(mind), open, File(tmp.root, "cache/bundled-mind"))
        assertEquals(listOf("bundled/$mind"), opened)
    }
}
