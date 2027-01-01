package tech.enlightenedrepublic.caelza.web

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.webkit.JavascriptInterface

/**
 * The dashboard tells the shell its layout and the owner's agent's name and
 * pronoun (`window.caelzaShell.setLayout`, web components/ShellSync.tsx), so
 * the status strip can speak Simple ([SimpleStrip]). Kept in prefs so the
 * strip is right before the dashboard loads next time. Only the gateway's own
 * pages load in this WebView (MainActivity.TokenHandoff).
 */
class ShellBridge(
    context: Context,
    private val onOpenSetup: (door: String) -> Unit = {},
    private val onUpdate: (version: String?) -> Unit = {},
    private val onMindInstall: () -> Unit = {},
    private val mindReport: () -> String = { "" },
    private val onChange: () -> Unit,
) {
    private val prefs = context.applicationContext.getSharedPreferences(SimpleStrip.PREFS, Context.MODE_PRIVATE)
    private val main = Handler(Looper.getMainLooper())

    @JavascriptInterface
    fun setLayout(mode: String?, name: String?, pronoun: String?) {
        prefs.edit()
            .putString(SimpleStrip.KEY_MODE, SimpleStrip.mode(mode))
            .putString(SimpleStrip.KEY_NAME, name?.trim()?.take(MAX_NAME) ?: "")
            .putString(SimpleStrip.KEY_PRONOUN, SimpleStrip.pronoun(pronoun))
            .apply()
        main.post(onChange)
    }

    /**
     * The dashboard's brain cards (web lib/brain.ts): Set up with Cael straight at a door
     * (`key` or `local`) for the agent that is there, on top of the dashboard.
     */
    @JavascriptInterface
    fun openSetup(door: String?) {
        val d = door?.trim()?.lowercase()?.takeIf { it == "key" || it == "local" } ?: return
        main.post { onOpenSetup(d) }
    }

    /**
     * The dashboard's Update now inside the app (web lib/update.ts): the shell updates the app,
     * and with it the Runtime ([tech.enlightenedrepublic.caelza.update.UpdateJob]). `version` is
     * the release the dialog offers (informational; the feed's latest is what installs).
     */
    @JavascriptInterface
    fun updateApp(version: String?) {
        val v = version?.trim()?.take(MAX_VERSION)?.takeIf { it.isNotEmpty() }
        main.post { onUpdate(v) }
    }

    /** Where the update is, as `/api/update` would answer it (JSON). */
    @JavascriptInterface
    fun updateStatus(): String = tech.enlightenedrepublic.caelza.update.UpdateJob.json()

    /**
     * The Memory page's Turn on memory inside the app (web lib/mind.ts): the app unpacks the Mind
     * it can run itself and starts it ([tech.enlightenedrepublic.caelza.mind.MindSetup]). Nothing
     * happens in a build without the Mind (the page then offers to join one on another device).
     */
    @JavascriptInterface
    fun mindInstall() {
        main.post(onMindInstall)
    }

    /** Where that is, as `/api/mind/install` would answer it (JSON); empty when this build runs no Mind. */
    @JavascriptInterface
    fun mindStatus(): String = mindReport()

    val simple: Boolean get() = SimpleStrip.mode(prefs.getString(SimpleStrip.KEY_MODE, null)) == SimpleStrip.SIMPLE
    val name: String get() = prefs.getString(SimpleStrip.KEY_NAME, "") ?: ""
    val pronoun: String get() = SimpleStrip.pronoun(prefs.getString(SimpleStrip.KEY_PRONOUN, null))

    companion object {
        const val JS_NAME = "caelzaShell"
        private const val MAX_NAME = 40
        private const val MAX_VERSION = 40
    }
}
