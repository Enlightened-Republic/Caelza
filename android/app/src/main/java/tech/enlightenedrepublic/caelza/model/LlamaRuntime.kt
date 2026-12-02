package tech.enlightenedrepublic.caelza.model

import tech.enlightenedrepublic.caelza.runtime.ReleaseInstaller
import java.io.File
import java.nio.file.Files
import java.nio.file.StandardCopyOption

/**
 * The llama.cpp build the app runs: the project's own prebuilt Android arm64
 * release (`llama-<tag>-bin-android-arm64.tar.gz`, `llama-server` with its
 * shared libraries beside it, RPATH `$ORIGIN`, CPU variants picked at run
 * time). Pinned by tag and sha256 and moved deliberately, the way the GGUFs
 * are; the sha256 was taken from the archive on 2026-10-31.
 */
data class LlamaPin(val tag: String, val sha256: String, val bytes: Long) {
    val asset: String get() = "llama-$tag-bin-android-arm64.tar.gz"
    val url: String get() = "https://github.com/ggml-org/llama.cpp/releases/download/$tag/$asset"

    companion object {
        val CURRENT = LlamaPin("b11960", "77d9f19fad41d6d8efbc29bcc1c1ab60a605018564cfc32203892eb1973ba4b9", 78_624_092L)
    }
}

/**
 * Where the local model server lives inside the app, beside the Runtime's
 * own versions and with the same pointer file:
 *
 * ```
 * <home>/runtime/llama/<tag>/llama-server   one release, unpacked (its .so files beside it)
 * <home>/runtime/llama/current              the tag the service runs (a pointer file)
 * ```
 *
 * `command()` is `serve.sh`'s line on Termux: `llama-server -m <gguf> --host
 * 127.0.0.1 --port 8080 --threads N --threads-batch N` and the ladder's
 * flags for the model's kind ([ModelLadder.serveArgs]).
 */
class LlamaRuntime(val home: File) {
    val root: File get() = File(home, "runtime/llama")
    private val currentFile: File get() = File(root, "current")

    val current: String? get() = currentFile.takeIf { it.isFile }?.readText()?.trim()?.takeIf { it.isNotEmpty() }

    fun server(tag: String): File = File(root, "$tag/llama-server")

    /** The server the service should run, or null when none is installed. */
    val currentServer: File? get() = current?.let { server(it) }?.takeIf { it.isFile }

    val installed: Boolean get() = currentServer != null

    /** Download the pinned build (verified against its pinned sha256), unpack it, point `current` at it. */
    fun install(downloader: Downloader, progress: (Long, Long) -> Unit = { _, _ -> }, pin: LlamaPin = LlamaPin.CURRENT): File {
        if (server(pin.tag).isFile) {
            point(pin.tag)
            progress(pin.bytes, pin.bytes)
            return server(pin.tag)
        }
        val work = File(home, "tmp/llama-install-${System.nanoTime()}").apply { mkdirs() }
        try {
            val archive = File(work, pin.asset)
            VerifiedDownload.fetch(pin.url, pin.sha256, pin.bytes, archive, downloader, progress)
            val extracted = ReleaseInstaller.unpack(archive, File(work, "x"), BINARY)
            root.mkdirs()
            val dest = File(root, pin.tag)
            if (dest.exists()) dest.deleteRecursively()
            if (!extracted.renameTo(dest)) {
                extracted.copyRecursively(dest, overwrite = true)
                extracted.deleteRecursively()
            }
            File(dest, BINARY).setExecutable(true, false)
            point(pin.tag)
            return server(pin.tag)
        } finally {
            work.deleteRecursively()
        }
    }

    /** Drop every installed tag but `current`. */
    fun prune(): List<String> {
        val keep = current
        val removed = mutableListOf<String>()
        root.listFiles()?.filter { it.isDirectory && it.name != keep }?.forEach {
            it.deleteRecursively()
            removed += it.name
        }
        return removed
    }

    private fun point(tag: String) {
        root.mkdirs()
        val tmp = File(root, ".current.tmp")
        tmp.writeText(tag + "\n")
        Files.move(tmp.toPath(), currentFile.toPath(), StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE)
    }

    companion object {
        const val BINARY = "llama-server"

        /** `serve.sh`'s command line for what `serve.json` says. */
        fun command(server: File, model: File, serve: ModelServe, threads: Int = cpuThreads()): List<String> =
            listOf(
                server.path, "-m", model.path, "--host", "127.0.0.1", "--port", serve.port.toString(),
                "--threads", threads.toString(), "--threads-batch", threads.toString(),
            ) + ModelLadder.serveArgs(serve.ctx, serve.thinker)

        /** The phone's performance cores (see [performanceCores]), read from the kernel's cpufreq table. */
        fun cpuThreads(): Int {
            val n = Runtime.getRuntime().availableProcessors().coerceAtLeast(1)
            val freqs = (0 until n).map { cpu ->
                try {
                    File("/sys/devices/system/cpu/cpu$cpu/cpufreq/cpuinfo_max_freq").readText().trim().toLong()
                } catch (_: Exception) {
                    0L
                }
            }
            return performanceCores(freqs, n)
        }

        /**
         * How many threads llama.cpp should use: the cores outside the slowest cluster. A phone's
         * CPU is big.LITTLE (say 1 prime, 3 or 4 performance and 3 or 4 efficiency cores); every
         * thread waits for the slowest one at each step, so running on all of them, as `nproc`
         * did, is slower than leaving the little cores out. One kind of core: all of them, at most 8.
         * Unreadable frequencies (zeros): half the cores, at least 2, at most 4.
         */
        fun performanceCores(maxFreqs: List<Long>, available: Int = maxFreqs.size): Int {
            val known = maxFreqs.filter { it > 0 }
            if (known.size != maxFreqs.size || known.isEmpty()) return (available / 2).coerceIn(minOf(2, available.coerceAtLeast(1)), 4)
            val slowest = known.min()
            val fast = known.count { it > slowest }
            return (if (fast == 0) known.size else fast).coerceIn(1, 8)
        }
    }
}
