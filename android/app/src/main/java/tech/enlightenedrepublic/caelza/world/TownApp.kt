package tech.enlightenedrepublic.caelza.world

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.util.Log
import android.webkit.JavascriptInterface
import android.widget.LinearLayout
import android.widget.TextView
import androidx.appcompat.app.AlertDialog
import com.google.android.material.dialog.MaterialAlertDialogBuilder
import com.google.android.material.progressindicator.LinearProgressIndicator
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Ether Hollow on a phone. The town's web build is more than the WebView can hold ("WebGL context lost"), so the
 * dashboard's Town tab never frames it here. Since the embedded town (2026-12-10) the town opens inside Caelza:
 * [TownActivity], the Godot engine as a library in its own process, running the town's .pck ([TownPack]) that the
 * first open fetches. The dashboard asks this bridge (`window.caelzaTown`, web pages/town.logic.ts) whether the town
 * can open, to open it, or to get it; the bridge's answers kept their meaning, so the web side needs no change.
 *
 * The standalone town app (package below) is the fallback for a phone where the embedded one is switched off
 * ([EMBEDDED] false); the manifest's `<queries>` lets the shell see that package on Android 11+.
 */
object TownApp {
    /** The town opens inside Caelza. False brings back the separate town app (the 0.8.10 behaviour). */
    const val EMBEDDED = true

    const val PACKAGE = "online.enlightenedrepublic.etherhollow"
    const val ACTIVITY = "com.godot.game.GodotApp"
    /** The town app's APK (a GitHub release asset); the same address as web TOWN_APP_URL. */
    const val DOWNLOAD_URL =
        "https://github.com/Enlightened-Republic/Caelza/releases/download/town-android-latest/ether-hollow-town.apk"

    /** Intent extras: who to watch (its name in town) and which plot to stand at. */
    const val EXTRA_FOLLOW = "follow"
    const val EXTRA_VISIT = "visit"
    private const val MAX_FOLLOW = 24

    /** The line over the engine's splash while the town loads (TownActivity): what is happening, and that it takes a while. */
    const val LOADING_LINE = "Loading Ether Hollow. This can take about a minute."
    /** The line is taken down after this long even if the town never said it started, so it cannot stay over the town. */
    const val LOADING_MAX_MS = 180_000L

    /** The extras the town is opened with: a trimmed name, a plot id of 1-3 letters or digits; blanks dropped. */
    fun extras(follow: String?, visit: String?): Map<String, String> {
        val out = LinkedHashMap<String, String>()
        val f = follow?.trim()?.take(MAX_FOLLOW)?.filter { it >= ' ' }.orEmpty()
        if (f.isNotEmpty()) out[EXTRA_FOLLOW] = f
        val v = visit?.trim().orEmpty()
        if (Regex("^[A-Za-z0-9]{1,3}$").matches(v)) out[EXTRA_VISIT] = v
        return out
    }

    /** How to start the standalone town app: its launcher entry, else its Godot activity by name; null when it is not installed. */
    fun launchIntent(context: Context): Intent? {
        val pm = context.packageManager
        val launch = pm.getLaunchIntentForPackage(PACKAGE)
            ?: Intent(Intent.ACTION_MAIN).setClassName(PACKAGE, ACTIVITY).takeIf { pm.resolveActivity(it, 0) != null }
        return launch?.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    }
}

/** The dashboard's way to the town (`window.caelzaTown`). Only the gateway's own pages load in this WebView. */
class TownAppBridge(private val activity: Activity) {
    private val main = Handler(Looper.getMainLooper())
    private val fetching = AtomicBoolean(false)

    /** Whether Open works: always with the embedded town (the first open fetches it), else the standalone app. */
    @JavascriptInterface
    fun installed(): Boolean = TownApp.EMBEDDED || TownApp.launchIntent(activity) != null

    @JavascriptInterface
    fun open(follow: String?, visit: String?): Boolean = openWith(follow, visit, null)

    /** Open with the owner's passport code too (the town keeps it like a typed one). */
    @JavascriptInterface
    fun openWith(follow: String?, visit: String?, passport: String?): Boolean {
        if (!TownApp.EMBEDDED) return openStandalone(follow, visit)
        main.post {
            if (TownPack.ready(activity)) start(follow, visit, passport) else offerDownload(follow, visit, passport)
        }
        return true
    }

    /** Get the town: inside Caelza that is the first-open download; else the standalone APK in the browser. */
    @JavascriptInterface
    fun getApp() {
        if (TownApp.EMBEDDED) {
            main.post { if (!TownPack.ready(activity)) offerDownload(null, null, null) else start(null, null, null) }
            return
        }
        main.post {
            try {
                activity.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(TownApp.DOWNLOAD_URL)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            } catch (e: Exception) {
                Log.w("caelza", "no browser for the town app's download", e)
            }
        }
    }

    private fun start(follow: String?, visit: String?, passport: String?) {
        if (!TownPack.townRunning(activity)) TownPack.promoteNext(activity)   // a newer town fetched last time
        try {
            activity.startActivity(TownActivity.intent(activity, follow, visit, passport))
        } catch (e: Exception) {
            Log.w("caelza", "could not open the town", e)
        }
        // A newer town on the release is fetched quietly for the next open (never while this one loads it).
        Thread {
            val remote = TownPack.remoteSha() ?: return@Thread
            if (remote != TownPack.localSha(activity) && fetching.compareAndSet(false, true)) {
                try {
                    Thread.sleep(20_000)
                    TownPack.fetch(activity, { _, _ -> }, { false }, asNext = true)
                    Log.i("caelza", "a newer Ether Hollow is ready for the next open")
                } catch (e: Exception) {
                    Log.w("caelza", "town update not fetched: ${e.message}")
                } finally {
                    fetching.set(false)
                }
            }
        }.start()
    }

    /** First open: say how big the town is, then fetch it with a progress bar and open it. */
    private fun offerDownload(follow: String?, visit: String?, passport: String?) {
        if (!fetching.compareAndSet(false, true)) return
        Thread {
            val size = TownPack.remoteSize()
            main.post {
                val mb = if (size > 0) " (about ${(size + 524_288) / 1_048_576} MB, once)" else ""
                MaterialAlertDialogBuilder(activity)
                    .setTitle("Get Ether Hollow")
                    .setMessage("The town opens right here in Caelza. The first visit downloads it$mb. Wi-Fi is best.")
                    .setPositiveButton("Download") { _, _ -> download(follow, visit, passport) }
                    .setNegativeButton("Not now") { _, _ -> fetching.set(false) }
                    .setOnCancelListener { fetching.set(false) }
                    .show()
            }
        }.start()
    }

    private fun download(follow: String?, visit: String?, passport: String?) {
        val cancelled = AtomicBoolean(false)
        val pad = (20 * activity.resources.displayMetrics.density).toInt()
        val bar = LinearProgressIndicator(activity).apply { isIndeterminate = true }
        val words = TextView(activity).apply { text = "Starting..." }
        val box = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(pad, pad / 2, pad, 0)
            addView(bar)
            addView(words)
        }
        val dialog: AlertDialog = MaterialAlertDialogBuilder(activity)
            .setTitle("Getting Ether Hollow")
            .setView(box)
            .setCancelable(false)
            .setNegativeButton("Cancel") { _, _ -> cancelled.set(true) }
            .show()
        Thread {
            val err = try {
                TownPack.fetch(activity, { got, total ->
                    main.post {
                        if (total > 0) {
                            bar.isIndeterminate = false
                            bar.setProgressCompat((got * 100 / total).toInt(), true)
                            words.text = "${got / 1_048_576} of ${total / 1_048_576} MB"
                        } else {
                            words.text = "${got / 1_048_576} MB"
                        }
                    }
                }, { cancelled.get() })
                null
            } catch (e: Exception) {
                e
            } finally {
                fetching.set(false)
            }
            main.post {
                dialog.dismiss()
                when {
                    err == null -> start(follow, visit, passport)
                    cancelled.get() -> Unit
                    else -> MaterialAlertDialogBuilder(activity)
                        .setTitle("Ether Hollow didn't download")
                        .setMessage("Check the connection and tap Open again. (${err.message ?: err.javaClass.simpleName})")
                        .setPositiveButton("OK", null)
                        .show()
                }
            }
        }.start()
    }

    private fun openStandalone(follow: String?, visit: String?): Boolean {
        val intent = TownApp.launchIntent(activity) ?: return false
        TownApp.extras(follow, visit).forEach { (k, v) -> intent.putExtra(k, v) }
        main.post {
            try {
                activity.startActivity(intent)
            } catch (e: Exception) {
                Log.w("caelza", "could not open the town app", e)
            }
        }
        return true
    }

    companion object {
        const val JS_NAME = "caelzaTown"
    }
}
