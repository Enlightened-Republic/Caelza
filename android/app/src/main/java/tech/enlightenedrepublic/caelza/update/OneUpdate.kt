package tech.enlightenedrepublic.caelza.update

import org.json.JSONObject

/**
 * The one Update: the dashboard's Update now (web lib/update.ts) asks the shell through
 * `window.caelzaShell.updateApp`, and the shell updates whatever is behind, app first:
 *
 * - a newer release-signed APK on the release feed: download it, check its sha256, hand it to
 *   Android's installer (the owner confirms). The new app brings the Runtime up to its own
 *   version when it starts ([RuntimeSync]) and loads the dashboard fresh;
 * - the app is current but the Runtime is not: install the release's Runtime through the
 *   guard's pipeline (ReleaseInstaller) and restart it; the page reloads on the new engine.
 *
 * Where the job is lives here, in the app's process, so the page can poll it
 * (`window.caelzaShell.updateStatus`) and the installer's answer (InstallResultReceiver) can
 * end it. The fields and stage names are the gateway's `/api/update` ones (api_update.rs), so
 * the dialog shows the same steps on a phone as on a PC.
 */
object UpdateJob {
    data class Status(
        val running: Boolean = false,
        val finished: Boolean = false,
        val ok: Boolean = false,
        /** `release`, `download`, `verify`, `install`, `restarting`. */
        val stage: String = "",
        val detail: String = "",
        val currentVersion: String = "",
        val targetVersion: String? = null,
        val error: String? = null,
    )

    @Volatile var status: Status = Status()
        private set

    /** Start a job; false when one is already running. */
    @Synchronized
    fun begin(current: String, target: String?): Boolean {
        if (status.running) return false
        status = Status(running = true, stage = "release", detail = "starting", currentVersion = current, targetVersion = target)
        return true
    }

    @Synchronized
    fun stage(stage: String, detail: String, target: String? = null) {
        status = status.copy(stage = stage, detail = detail, targetVersion = target ?: status.targetVersion)
    }

    /** The job's end. Still `running` after a hand-off: the page waits for the new version. */
    @Synchronized
    fun handedOff(stage: String, detail: String) {
        status = status.copy(stage = stage, detail = detail, ok = true, finished = true)
    }

    @Synchronized
    fun fail(message: String) {
        status = status.copy(running = false, finished = true, ok = false, error = message)
    }

    /** What `/api/update` answers, for the page. */
    fun json(s: Status = status): String = JSONObject()
        .put("supported", true)
        .put("via", "app")
        .put("reason", "")
        .put("running", s.running)
        .put("finished", s.finished)
        .put("ok", s.ok)
        .put("stage", s.stage)
        .put("detail", s.detail)
        .put("done", 0)
        .put("total", 0)
        .put("current_version", s.currentVersion)
        .put("target_version", s.targetVersion ?: JSONObject.NULL)
        .put("error", s.error ?: JSONObject.NULL)
        .toString()

    /** Plain words the page maps to its strings (web update.logic.ts plainError). */
    const val NEEDS_ALLOW =
        "Android needs your OK first: on the screen that opened, turn on Allow from this source for Caelza, then come back. The update carries on by itself."
    const val CANCELLED = "Update cancelled."
    const val UP_TO_DATE = "Caelza is already up to date."
}

/**
 * The Runtime the app brings along. The APK and the Runtime ship in the same release under the
 * same version (release.yml), so an app at 0.9.0 wants the 0.9.0 Runtime: installing a new APK
 * replaces the app but leaves `files/runtime/<old>` running the old engine (and its old screens).
 * On start the service installs the release of the app's own version when the Runtime is older.
 */
object RuntimeSync {
    /** One install at a time: the shell's Update and the service's catch-up share the work dir and the probe port. */
    val LOCK = Any()

    /**
     * The version to install, or null: a dev build (no tag), no Runtime yet (the first run installs
     * one), a Runtime already at or past the app's version (the Advanced Update may run ahead), or
     * a Runtime that is not a release version.
     */
    fun wanted(appVersion: String, runtimeCurrent: String?): String? {
        val app = AppUpdater.versionCode(appVersion.substringBefore('+')) ?: return null
        val current = runtimeCurrent?.trim()?.takeIf { it.isNotEmpty() } ?: return null
        // A Runtime that is not a release version (a developer's own build) is left alone.
        val have = AppUpdater.versionCode(current.substringBefore('+').substringBefore('-')) ?: return null
        if (have >= app) return null
        return appVersion.substringBefore('+').trim().removePrefix("v")
    }
}
