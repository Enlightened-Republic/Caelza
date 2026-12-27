package tech.enlightenedrepublic.caelza.web

/**
 * What the strip's Update button says back. The button used to write the
 * installer's lines into the first-run screen, which is hidden while the
 * dashboard is on screen, so a tap looked like nothing happened. Now the strip
 * has its own small line: "Looking for a newer version", then either "You are
 * up to date (0.8.15)", the steps of an update, or what went wrong in plain
 * words. Simple has no Update button, and gets the version in the same small
 * line ([version]). Plain Kotlin, no Android, so the JVM tests cover it.
 */
object UpdateNote {
    /** Shown the moment Update is tapped, before the release feed answers. */
    const val CHECKING = "Looking for a newer version..."

    /** How long a finished note stays in the strip. */
    const val SHOW_MS = 20_000L

    /** A version as the owner reads it: no leading "v", no build suffix ("0.8.15+zeroclaw.abc" is "0.8.15"). */
    fun plain(version: String?): String = (version ?: "").trim().removePrefix("v").substringBefore('+').trim()

    /**
     * One of the installer's lines (runtime/ReleaseInstaller.kt `log`) in plain words, or null
     * for a line that says nothing new to the owner (the note keeps what it showed).
     */
    fun progress(line: String): String? {
        val l = line.trim()
        return when {
            l.startsWith("found ") -> {
                val v = plain(l.removePrefix("found ").substringBefore(':'))
                if (v.isEmpty()) "Downloading the update..." else "Downloading $v..."
            }
            l.startsWith("installing from ") -> "Unpacking the update..."
            l.startsWith("checksum ok") || l.startsWith("no checksum") -> "Checking that the new version starts..."
            l.startsWith("installed ") -> "Switching to the new version..."
            else -> null
        }
    }

    /**
     * The end of an update that did not throw. `promoted` is the installer's "the new version is
     * in place"; `detail` is its reason when it is not ("already current", or why the new engine
     * did not hold). `app` is the app's own version: when the engine is current but the app is
     * older than it, the note does not claim everything is up to date.
     */
    fun done(version: String, promoted: Boolean, detail: String, app: String): String {
        val v = plain(version)
        val a = plain(app)
        return when {
            promoted -> "Updated to $v. Restarting..."
            detail.trim() == "already current" ->
                if (a.isNotEmpty() && a != v && older(a, v)) {
                    "The engine is up to date ($v). The app itself is still $a: open the menu and tap the version to update it."
                } else {
                    "You are up to date ($v)."
                }
            else -> "The update to $v did not start properly, so nothing was changed. You are still on the version you had."
        }
    }

    /** A failed check or download in plain words; the raw reason goes to the install log, not the strip. */
    fun failed(message: String?): String {
        val m = (message ?: "").lowercase()
        return when {
            "unable to resolve host" in m || "unknownhost" in m || "no address associated" in m ||
                "failed to connect" in m || "network is unreachable" in m || "enetunreach" in m ->
                "Could not check for an update: there is no internet connection right now. Nothing was changed."
            "timeout" in m || "timed out" in m ->
                "Could not check for an update: the connection was too slow. Try again in a moment. Nothing was changed."
            "http 403" in m || "http 429" in m ->
                "Could not check for an update: the download site is asking to wait a while. Try again in an hour. Nothing was changed."
            "http 404" in m || "has no" in m ->
                "Could not find an update for this phone yet. Nothing was changed."
            "checksum" in m ->
                "The download did not arrive whole, so it was thrown away. Try again. Nothing was changed."
            "no space" in m || "enospc" in m ->
                "There is not enough free space on this phone for the update. Nothing was changed."
            else -> "The update did not go through. Nothing was changed. The reason is in Logs."
        }
    }

    /** Simple's small line: the app's version, and the engine's when it differs. */
    fun version(app: String, engine: String?): String {
        val a = plain(app)
        val e = plain(engine)
        return if (e.isEmpty() || e == a) "Caelza $a" else "Caelza $a (engine $e)"
    }

    /** Whether release version `a` is older than `b` ("0.8.9" is older than "0.8.15"); false when either is not a plain x.y.z. */
    fun older(a: String, b: String): Boolean {
        val x = parts(a) ?: return false
        val y = parts(b) ?: return false
        for (i in 0 until 3) if (x[i] != y[i]) return x[i] < y[i]
        return false
    }

    private fun parts(v: String): List<Int>? {
        val p = plain(v).substringBefore('-').split('.')
        if (p.size != 3) return null
        return p.map { it.toIntOrNull() ?: return null }
    }
}
