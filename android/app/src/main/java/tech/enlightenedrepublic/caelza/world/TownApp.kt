package tech.enlightenedrepublic.caelza.world

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.util.Log
import android.webkit.JavascriptInterface

/**
 * Ether Hollow on a phone is its own app (the Godot Android build): the town's web build is
 * more than the WebView can hold ("WebGL context lost"), so the dashboard's Town tab never
 * frames it here. Instead it asks this bridge (`window.caelzaTown`, web pages/town.logic.ts)
 * whether the town app is installed, to open it, or to open its download in the browser
 * (Android's own installer takes the APK from there). The manifest's `<queries>` lets the
 * shell see the town's package on Android 11+.
 */
object TownApp {
    const val PACKAGE = "online.enlightenedrepublic.etherhollow"
    const val ACTIVITY = "com.godot.game.GodotApp"
    /** The town app's APK (a GitHub release asset); the same address as web TOWN_APP_URL. */
    const val DOWNLOAD_URL =
        "https://github.com/Enlightened-Republic/Caelza/releases/download/town-android-v0.1.0-test/ether-hollow-town-debug.apk"

    /** Intent extras: who to watch (its name in town) and which plot to stand at. The town may read them. */
    const val EXTRA_FOLLOW = "follow"
    const val EXTRA_VISIT = "visit"
    private const val MAX_FOLLOW = 24

    /** The extras the town app is opened with: a trimmed name, a plot id of 1-3 letters or digits; blanks dropped. */
    fun extras(follow: String?, visit: String?): Map<String, String> {
        val out = LinkedHashMap<String, String>()
        val f = follow?.trim()?.take(MAX_FOLLOW)?.filter { it >= ' ' }.orEmpty()
        if (f.isNotEmpty()) out[EXTRA_FOLLOW] = f
        val v = visit?.trim().orEmpty()
        if (Regex("^[A-Za-z0-9]{1,3}$").matches(v)) out[EXTRA_VISIT] = v
        return out
    }

    /** How to start the town app: its launcher entry, else its Godot activity by name; null when it is not installed. */
    fun launchIntent(context: Context): Intent? {
        val pm = context.packageManager
        val launch = pm.getLaunchIntentForPackage(PACKAGE)
            ?: Intent(Intent.ACTION_MAIN).setClassName(PACKAGE, ACTIVITY).takeIf { pm.resolveActivity(it, 0) != null }
        return launch?.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    }
}

/** The dashboard's way to the town app (`window.caelzaTown`). Only the gateway's own pages load in this WebView. */
class TownAppBridge(private val activity: Activity) {
    private val main = Handler(Looper.getMainLooper())

    @JavascriptInterface
    fun installed(): Boolean = TownApp.launchIntent(activity) != null

    @JavascriptInterface
    fun open(follow: String?, visit: String?): Boolean {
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

    @JavascriptInterface
    fun getApp() {
        main.post {
            try {
                activity.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(TownApp.DOWNLOAD_URL)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            } catch (e: Exception) {
                Log.w("caelza", "no browser for the town app's download", e)
            }
        }
    }

    companion object {
        const val JS_NAME = "caelzaTown"
    }
}
