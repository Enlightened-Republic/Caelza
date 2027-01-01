package tech.enlightenedrepublic.caelza.mind

import tech.enlightenedrepublic.caelza.runtime.Fetch
import tech.enlightenedrepublic.caelza.runtime.ReleaseInstaller
import java.io.File
import java.nio.file.Files
import java.nio.file.StandardCopyOption

/**
 * The Mind inside the app: xanima-server, the brain service the Runtime's
 * `xanima` memory backend talks to, run from the app's own files with nothing
 * else installed (no Termux, no PC). One release asset holds all of it
 * (`mind/android/pack.py`): Node for Android arm64 with the shared libraries
 * it needs, the service, and a `better-sqlite3` answered by Node's own
 * `node:sqlite`, so nothing is compiled on the phone.
 *
 * ```
 * <home>/runtime/mind/<version>/bin/node
 * <home>/runtime/mind/<version>/lib/                 libc++_shared.so, libssl, libicu…
 * <home>/runtime/mind/<version>/etc/cert.pem         the certificate authorities
 * <home>/runtime/mind/<version>/mind/node_modules/xanima-server/dist/cli.js
 * <home>/runtime/mind/current                        the version the service runs (a pointer file)
 * <home>/runtime/mind/enabled                        the owner turned memory on on this phone
 * <home>/.xanima/                                    the brains, the tokens and the service's config
 * ```
 *
 * The brains live outside the versioned directory, so a new Mind never
 * touches them. It is laid out beside the Runtime's versions and llama.cpp's,
 * with the same pointer file ([tech.enlightenedrepublic.caelza.model.LlamaRuntime]).
 */
class MindRuntime(val home: File) {
    val root: File get() = File(home, "runtime/mind")
    private val currentFile: File get() = File(root, "current")
    private val enabledFile: File get() = File(root, "enabled")

    val current: String? get() = currentFile.takeIf { it.isFile }?.readText()?.trim()?.takeIf { it.isNotEmpty() }

    fun dir(version: String): File = File(root, version)
    fun node(version: String): File = File(dir(version), "bin/$NODE")
    fun cli(version: String): File = File(dir(version), CLI)

    /** The version the service should run, or null when none is whole. */
    val currentVersion: String? get() = current?.takeIf { node(it).isFile && cli(it).isFile }

    val installed: Boolean get() = currentVersion != null

    /** The owner's switch: the service starts the Mind only when it is installed and this is on. */
    var enabled: Boolean
        get() = enabledFile.isFile
        set(on) {
            if (on) {
                root.mkdirs()
                enabledFile.writeText("on\n")
            } else {
                enabledFile.delete()
            }
        }

    private val portFile: File get() = File(root, "port")

    /** The loopback port the Mind uses: the usual one until it had to move ([MindPort]). */
    var port: Int
        get() = portFile.takeIf { it.isFile }?.readText()?.trim()?.toIntOrNull()?.takeIf { it in 1024..65535 } ?: PORT
        set(value) {
            root.mkdirs()
            portFile.writeText("$value\n")
        }

    /** Where the Runtime's memory backend reads the Mind's address from on every call (`LIVE_URL_FILE` in xanima.rs). */
    val urlFile: File get() = File(xanimaHome, URL_FILE)

    /** Say where the Mind listens, so the Runtime finds it without a config change or a restart. */
    fun publishUrl(port: Int) {
        xanimaHome.mkdirs()
        val tmp = File(xanimaHome, ".$URL_FILE.tmp")
        tmp.writeText("http://127.0.0.1:$port\n")
        Files.move(tmp.toPath(), urlFile.toPath(), StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE)
    }

    /** The agents' keys this app minted (alias to key); the provisioner's is not an agent's. */
    fun tokens(): Map<String, String> =
        tokensDir.listFiles()?.filter { it.isFile && it.name.endsWith(".token") && it.name != "provision.token" }
            ?.mapNotNull { f -> f.readText().trim().takeIf { it.isNotEmpty() }?.let { f.name.removeSuffix(".token") to it } }
            ?.toMap() ?: emptyMap()

    /** Where the service keeps everything it owns (`~/.xanima` with HOME the app's files dir). */
    val xanimaHome: File get() = File(home, ".xanima")
    val tokensDir: File get() = File(xanimaHome, "tokens")
    val serviceConfig: File get() = File(xanimaHome, "service/config.json")

    /**
     * Install `version` from its release asset: download, check the `.sha256`
     * beside it, unpack, point `current` at it. `archive` installs a file
     * already on the phone (a developer's own pack) and skips the network.
     */
    fun install(
        version: String,
        fetch: Fetch,
        repo: String = ReleaseInstaller.DEFAULT_REPO,
        archive: File? = null,
        log: (String) -> Unit = {},
    ): File {
        if (node(version).isFile && cli(version).isFile && archive == null) {
            point(version)
            log("the Mind $version is already unpacked")
            return dir(version)
        }
        val work = File(home, "tmp/mind-install-${System.nanoTime()}").apply { mkdirs() }
        try {
            val tarball: File
            if (archive != null) {
                if (!archive.isFile) throw IllegalArgumentException("no such file: ${archive.path}")
                tarball = archive
                log("using ${archive.name}")
                // A sum beside it (a bundled archive carries one) is checked like a download's.
                File(archive.parentFile, archive.name + ".sha256").takeIf { it.isFile }?.let {
                    ReleaseInstaller.verifySha256(tarball, it.readText())
                    log("checksum ok")
                }
            } else {
                val name = assetName(version)
                val url = assetUrl(repo, version)
                tarball = File(work, name)
                log("downloading $name")
                val sha = try {
                    String(fetch.get("$url.sha256", "application/octet-stream"))
                } catch (e: Exception) {
                    throw IllegalStateException("release v$version has no Mind for this phone yet ($name): ${e.message}")
                }
                fetch.download(url, "application/octet-stream", tarball)
                ReleaseInstaller.verifySha256(tarball, sha)
                log("checksum ok")
            }
            val binDir = ReleaseInstaller.unpack(tarball, File(work, "x"), NODE)
            val unpacked = binDir.parentFile ?: throw IllegalArgumentException("the archive has no bin/$NODE")
            if (!File(unpacked, CLI).isFile) throw IllegalArgumentException("the archive is not a Caelza Mind (no $CLI inside)")
            File(unpacked, "bin/$NODE").setExecutable(true, false)
            // An archive packed before the bundle carried one: node must never fall back to Termux's openssl.cnf.
            File(unpacked, OPENSSL_CNF).let { if (!it.isFile) { it.parentFile?.mkdirs(); it.writeText("") } }
            root.mkdirs()
            val dest = dir(version)
            if (dest.exists()) dest.deleteRecursively()
            if (!unpacked.renameTo(dest)) {
                unpacked.copyRecursively(dest, overwrite = true)
                unpacked.deleteRecursively()
                node(version).setExecutable(true, false)
            }
            point(version)
            log("unpacked into ${dest.path}")
            return dest
        } finally {
            work.deleteRecursively()
        }
    }

    /** Drop every installed version but `current`. */
    fun prune(): List<String> {
        val keep = current
        val removed = mutableListOf<String>()
        root.listFiles()?.filter { it.isDirectory && it.name != keep }?.forEach {
            it.deleteRecursively()
            removed += it.name
        }
        return removed
    }

    /** `node cli.js <args>` for the installed version. */
    fun command(version: String, vararg args: String): List<String> = listOf(node(version).path, cli(version).path) + args

    /** `node cli.js serve` on `port`. */
    fun serveCommand(version: String, port: Int): List<String> = command(version, "serve", "--port", port.toString())

    /**
     * The environment the Mind runs in, for `serve` and for every CLI call
     * (token mint). Node is Termux's build: Termux's prefix is compiled into
     * it and its libraries as the place for the home, the temp dir, the
     * libraries, OpenSSL's configuration, its certificates and its modules.
     * On a phone that has Termux those paths exist but belong to another
     * app, and an unreadable openssl.cnf stops node at startup; each one is
     * named here instead (BUNDLE_ENV in mind/android/pack.py is the same list).
     */
    fun environment(version: String, tmp: File): Map<String, String> {
        val env = linkedMapOf(
            "HOME" to home.path,
            "TMPDIR" to tmp.path,
            "LD_LIBRARY_PATH" to File(dir(version), "lib").path,
            "XANIMA_HOME_OVERRIDE" to home.path,
            // node:sqlite was marked experimental in Node 22; its warning must not sit in front of a JSON answer.
            "NODE_NO_WARNINGS" to "1",
            "TERM" to "dumb",
        )
        val root = dir(version)
        env["OPENSSL_CONF"] = File(root, OPENSSL_CNF).path
        env["SSL_CERT_FILE"] = File(root, "etc/cert.pem").path
        env["SSL_CERT_DIR"] = File(root, "etc/certs").path
        env["OPENSSL_MODULES"] = File(root, "lib/ossl-modules").path
        return env
    }

    private fun point(version: String) {
        root.mkdirs()
        val tmp = File(root, ".current.tmp")
        tmp.writeText(version + "\n")
        Files.move(tmp.toPath(), currentFile.toPath(), StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE)
    }

    companion object {
        const val NODE = "node"
        const val CLI = "mind/node_modules/xanima-server/dist/cli.js"
        /** The bundle's OpenSSL configuration, which sets nothing; `OPENSSL_CONF` names it. */
        const val OPENSSL_CNF = "etc/openssl.cnf"
        /** The brain service's port (`MIND_PORT` in api_mind_install.rs, `service_url` in bundle/manifest.toml). */
        const val PORT = 18790
        const val ASSET_PREFIX = "caelza-mind-android-arm64-"
        /** `~/.xanima/caelza-mind-url`: one line, `http://127.0.0.1:<port>`. */
        const val URL_FILE = "caelza-mind-url"

        /** `caelza-mind-android-arm64-0.9.0.tar.gz`, the way release.yml names it (mind/android/pack.py). */
        fun assetName(version: String): String = "$ASSET_PREFIX$version.tar.gz"

        fun assetUrl(repo: String, version: String): String =
            "https://github.com/$repo/releases/download/v$version/${assetName(version)}"
    }
}
