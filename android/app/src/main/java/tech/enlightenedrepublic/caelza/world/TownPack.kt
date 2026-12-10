package tech.enlightenedrepublic.caelza.world

import android.content.Context
import tech.enlightenedrepublic.caelza.runtime.ReleaseInstaller
import java.io.File
import java.net.HttpURLConnection
import java.net.URL

/**
 * The embedded town's content (Ether Hollow's Godot .pck): not in the APK, fetched the first time someone opens
 * the town, so a phone that never visits never pays for it. It lives in the app's own files (`files/town/`), which
 * both the chat's process and the town's (`:town`) see. A `.sha256` sidecar on the same release checks it; the
 * sidecar's text is kept beside the pack, so a later open can tell a newer town from the one it has.
 *
 * The engine itself (Godot, org.godotengine:godot in build.gradle.kts) is in the APK and must be the same version
 * the pack was exported with (world/_tools/android/build_android.mjs --pck).
 */
object TownPack {
    const val ENGINE = "4.3.0.stable"
    /** The pack and its checksum: assets of the moving town-android-latest pre-release, beside the standalone APK. */
    const val URL = "https://github.com/Enlightened-Republic/Caelza/releases/download/town-android-latest/ether-hollow-town.pck"
    const val SHA_URL = "$URL.sha256"

    fun dir(context: Context): File = File(context.filesDir, "town")
    fun pack(context: Context): File = File(dir(context), "ether-hollow-town.pck")
    private fun shaFile(context: Context): File = File(dir(context), "ether-hollow-town.pck.sha256")
    /** A newer town fetched while one was open: Godot reads the pack by path all session, so it waits here. */
    private fun next(context: Context): File = File(dir(context), "next.pck")
    private fun nextSha(context: Context): File = File(dir(context), "next.pck.sha256")

    /** Put a waiting newer town in place. Only call while no town process is running. */
    fun promoteNext(context: Context) {
        val n = next(context)
        val s = nextSha(context)
        if (!n.isFile || !s.isFile) return
        pack(context).delete()
        if (n.renameTo(pack(context))) s.renameTo(shaFile(context)) else n.delete()
    }

    /** Whether the town's process (`:town`) is alive (the town is open, or was left without quitting). */
    fun townRunning(context: Context): Boolean {
        val am = context.getSystemService(Context.ACTIVITY_SERVICE) as android.app.ActivityManager
        val name = context.packageName + ":town"
        return am.runningAppProcesses?.any { it.processName == name } == true
    }

    /** A pack is on the phone (checked when it was fetched). */
    fun ready(context: Context): Boolean = pack(context).isFile && shaFile(context).isFile

    /** The checksum the release has now, or null offline: differs from ours when the town was updated. */
    fun remoteSha(): String? = try {
        get(SHA_URL).decodeToString().trim().split(Regex("\\s+")).firstOrNull()?.lowercase()
    } catch (_: Exception) {
        null
    }

    fun localSha(context: Context): String? =
        (nextSha(context).takeIf { it.isFile } ?: shaFile(context).takeIf { it.isFile })
            ?.readText()?.trim()?.split(Regex("\\s+"))?.firstOrNull()?.lowercase()

    /** The pack's size in bytes as the release serves it, or -1 when it cannot tell (offline). */
    fun remoteSize(): Long = try {
        val c = conn(URL, "HEAD")
        try { c.contentLengthLong } finally { c.disconnect() }
    } catch (_: Exception) {
        -1L
    }

    /**
     * Download, check against the sidecar, then swap in. [progress] gets (bytes so far, total or -1) on the calling
     * thread; [cancelled] is asked between chunks. Throws on any failure and leaves the old pack (if any) in place.
     */
    fun fetch(context: Context, progress: (Long, Long) -> Unit, cancelled: () -> Boolean, asNext: Boolean = false) {
        val d = dir(context).apply { mkdirs() }
        val shaText = get(SHA_URL).decodeToString()
        val part = File(d, "ether-hollow-town.pck.part")
        val c = conn(URL, "GET")
        try {
            if (c.responseCode !in 200..299) throw IllegalStateException("town download answered ${c.responseCode}")
            val total = c.contentLengthLong
            var got = 0L
            c.inputStream.use { input ->
                part.outputStream().use { out ->
                    val buf = ByteArray(1 shl 16)
                    var last = 0L
                    while (true) {
                        if (cancelled()) throw InterruptedException("cancelled")
                        val n = input.read(buf)
                        if (n < 0) break
                        out.write(buf, 0, n)
                        got += n
                        if (got - last >= (1 shl 20)) { last = got; progress(got, total) }
                    }
                }
            }
            progress(got, total)
        } catch (e: Exception) {
            part.delete()
            throw e
        } finally {
            c.disconnect()
        }
        try {
            ReleaseInstaller.verifySha256(part, shaText)
        } catch (e: Exception) {
            part.delete()
            throw e
        }
        val dest = if (asNext) next(context) else pack(context)
        if (dest.exists() && !dest.delete()) throw IllegalStateException("could not replace the old town")
        if (!part.renameTo(dest)) throw IllegalStateException("could not keep the town")
        (if (asNext) nextSha(context) else shaFile(context)).writeText(shaText.trim() + "\n")
    }

    private fun get(url: String): ByteArray {
        val c = conn(url, "GET")
        try {
            if (c.responseCode !in 200..299) throw IllegalStateException("$url answered ${c.responseCode}")
            return c.inputStream.use { it.readBytes() }
        } finally {
            c.disconnect()
        }
    }

    private fun conn(url: String, method: String): HttpURLConnection =
        (URL(url).openConnection() as HttpURLConnection).apply {
            requestMethod = method
            instanceFollowRedirects = true
            connectTimeout = 15_000
            readTimeout = 30_000
            setRequestProperty("User-Agent", "Caelza-Android")
        }
}
