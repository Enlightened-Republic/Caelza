package tech.enlightenedrepublic.caelza.world

import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.Process
import android.util.Log
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.TextView
import org.godotengine.godot.Godot
import org.godotengine.godot.GodotActivity

/**
 * Ether Hollow inside Caelza: the Godot engine as a library (org.godotengine:godot), running the town's .pck
 * ([TownPack], fetched on first open) full screen. The manifest puts it in its own process (`:town`):
 *  - the town's memory never sits in the chat's process, and the chat keeps running while the town is open;
 *  - Godot allows one engine per process and ends its process when the town quits.
 * Back (Godot's go-back request quits the town, the project's default) ends this activity and its process, and the
 * chat (MainActivity, the main process) is in front again.
 *
 * What the Town tab asked for goes to the town as user arguments after "--" (the town reads them with
 * tripp/native_app.gd launch_param): --host=caelza, --follow=<name in town>, --visit=<plot>, --passport=<code>.
 */
class TownActivity : GodotActivity() {
    private val main = Handler(Looper.getMainLooper())
    private var loading: View? = null

    // Only the bridge (TownApp.kt) starts this, and only once TownPack.ready(): the engine is never started without a pack.
    override fun onCreate(savedInstanceState: Bundle?) {
        Log.i(TAG, "town opening (pack ${TownPack.pack(this).length() / 1048576} MB)")
        super.onCreate(savedInstanceState)
        showLoading()
    }

    /**
     * The engine's own splash sits for most of a minute on a phone with no sign that anything is happening.
     * One line over it says the town is loading; it goes when the town's main loop starts ([onGodotMainLoopStarted]),
     * and after [TownApp.LOADING_MAX_MS] at the latest, so it can never stay over the town.
     */
    private fun showLoading() {
        try {
            val pad = (16 * resources.displayMetrics.density).toInt()
            val line = TextView(this).apply {
                text = TownApp.LOADING_LINE
                setTextColor(0xFFE8E0D0.toInt())
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
                gravity = Gravity.CENTER
                setPadding(pad, pad, pad, pad * 2)
                isClickable = false
                isFocusable = false
            }
            addContentView(
                line,
                FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM),
            )
            loading = line
            main.postDelayed({ hideLoading() }, TownApp.LOADING_MAX_MS)
        } catch (e: Exception) {
            Log.w(TAG, "no loading line over the town: ${e.message}")
        }
    }

    private fun hideLoading() {
        val line = loading ?: return
        loading = null
        try {
            (line.parent as? ViewGroup)?.removeView(line)
        } catch (e: Exception) {
            Log.w(TAG, "the loading line did not go: ${e.message}")
        }
    }

    /** The town is up and drawing: the loading line goes. Godot calls this off the UI thread. */
    override fun onGodotMainLoopStarted() {
        super.onGodotMainLoopStarted()
        runOnUiThread { hideLoading() }
    }

    override fun onDestroy() {
        main.removeCallbacksAndMessages(null)
        loading = null
        super.onDestroy()
    }

    override fun getCommandLine(): MutableList<String> {
        val args = mutableListOf("--main-pack", TownPack.pack(this).absolutePath, "--", "--host=caelza")
        TownApp.extras(intent?.getStringExtra(TownApp.EXTRA_FOLLOW), intent?.getStringExtra(TownApp.EXTRA_VISIT))
            .forEach { (k, v) -> args += "--$k=$v" }
        intent?.getStringExtra(EXTRA_PASSPORT)?.trim()?.takeIf { PASSPORT.matches(it) }?.let { args += "--passport=$it" }
        return args
    }

    /**
     * Godot's own quit kills the process and removes the whole task (which would close the chat too, it shares the
     * task). Here only the town closes: finish, then end the `:town` process once the chat is in front.
     */
    override fun onGodotForceQuit(instance: Godot) {
        runOnUiThread {
            finish()
            Handler(Looper.getMainLooper()).postDelayed({ Process.killProcess(Process.myPid()) }, 400)
        }
    }

    companion object {
        private const val TAG = "caelza-town"
        const val EXTRA_PASSPORT = "passport"
        /** A passport code as the town hands them out: letters, digits and dashes, short. */
        private val PASSPORT = Regex("^[A-Za-z0-9-]{4,64}$")

        fun intent(context: Context, follow: String?, visit: String?, passport: String?): Intent =
            Intent(context, TownActivity::class.java).apply {
                TownApp.extras(follow, visit).forEach { (k, v) -> putExtra(k, v) }
                passport?.trim()?.takeIf { it.isNotEmpty() }?.let { putExtra(EXTRA_PASSPORT, it) }
            }
    }
}
