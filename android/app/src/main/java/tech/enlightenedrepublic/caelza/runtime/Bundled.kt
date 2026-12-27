package tech.enlightenedrepublic.caelza.runtime

import tech.enlightenedrepublic.caelza.mind.MindRuntime
import tech.enlightenedrepublic.caelza.update.AppUpdater
import java.io.File
import java.io.InputStream

/**
 * A Runtime and a Mind carried inside the APK (`assets/bundled/`), for a test
 * build made from a branch: such a build has no release to download from, so
 * what it needs travels with it. A released app carries nothing here and
 * every function answers "none".
 *
 * ```
 * assets/bundled/caelza-<version>-aarch64-linux-android.tar.gz.bin   (+ …tar.gz.sha256)
 * assets/bundled/caelza-mind-android-arm64-<version>.tar.gz.bin      (+ …tar.gz.sha256)
 * ```
 *
 * The `.bin` is there because the Android build unpacks a `.gz` it finds among
 * the assets and drops the extension: the archive would arrive as a bare `.tar`
 * that matches neither its name nor its checksum. With another last extension
 * it is stored as it is. Everything here speaks of the archive's own name; the
 * `.bin` is added only where the asset is opened.
 *
 * The build puts them there with `-PcaelzaBundleDir=<dir>` (app/build.gradle.kts);
 * release.yml's `app_mind_test` job is the one caller.
 */
object Bundled {
    const val DIR = "bundled"
    /** What the build appends to an archive's name so the Android build stores it untouched. */
    const val STORED = ".bin"
    private const val RUNTIME_PREFIX = "caelza-"
    private const val RUNTIME_SUFFIX = "-${ReleaseInstaller.TARGET}.tar.gz"
    private const val MIND_SUFFIX = ".tar.gz"

    /** The Runtime archive among the bundled assets, by its own name (no `.bin`), or null. */
    fun runtimeAsset(names: List<String>): String? =
        names.map { it.removeSuffix(STORED) }.firstOrNull { runtimeVersion(it) != null }

    /** The Mind archive among the bundled assets, by its own name (no `.bin`), or null. */
    fun mindAsset(names: List<String>): String? =
        names.map { it.removeSuffix(STORED) }.firstOrNull { mindVersion(it) != null }

    /** `caelza-0.8.15-mind.3-aarch64-linux-android.tar.gz` gives `0.8.15-mind.3`. */
    fun runtimeVersion(name: String): String? =
        name.takeIf { it.startsWith(RUNTIME_PREFIX) && it.endsWith(RUNTIME_SUFFIX) && !it.startsWith(MindRuntime.ASSET_PREFIX) }
            ?.let { ReleaseInstaller.versionFromName(it, ReleaseInstaller.TARGET) }

    /** `caelza-mind-android-arm64-0.8.15-mind.3.tar.gz` gives `0.8.15-mind.3`. */
    fun mindVersion(name: String): String? {
        if (!name.startsWith(MindRuntime.ASSET_PREFIX) || !name.endsWith(MIND_SUFFIX)) return null
        return name.substring(MindRuntime.ASSET_PREFIX.length, name.length - MIND_SUFFIX.length).takeIf { it.isNotEmpty() }
    }

    /**
     * Whether the bundled Runtime should replace the one that is installed: there
     * is none, or it is another build of the same or an older release. A Runtime
     * from a newer release stays (a later real update is never undone), and so
     * does one that is not a release version at all (a developer's own).
     */
    fun shouldInstall(bundled: String, current: String?): Boolean {
        val have = current?.trim()?.takeIf { it.isNotEmpty() } ?: return true
        if (have == bundled) return false
        val bundledCode = AppUpdater.versionCode(base(bundled)) ?: return false
        val haveCode = AppUpdater.versionCode(base(have)) ?: return false
        return haveCode <= bundledCode
    }

    private fun base(version: String): String = version.substringBefore('+').substringBefore('-')

    /**
     * Copy a bundled asset (and the `.sha256` beside it, when there is one) into
     * `dir` under its own name, so the installers can take it as a local archive
     * and check it the way they check a download.
     */
    fun extract(name: String, names: List<String>, open: (String) -> InputStream, dir: File): File {
        dir.mkdirs()
        val out = File(dir, name)
        val asset = if ("$name$STORED" in names) "$name$STORED" else name
        open("$DIR/$asset").use { input -> out.outputStream().use { input.copyTo(it) } }
        val sum = "$name.sha256"
        if (sum in names) open("$DIR/$sum").use { input -> File(dir, sum).outputStream().use { input.copyTo(it) } }
        return out
    }
}
