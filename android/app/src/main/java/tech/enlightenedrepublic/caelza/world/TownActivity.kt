package tech.enlightenedrepublic.caelza.world

import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.Process
import android.util.Log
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

    // Only the bridge (TownApp.kt) starts this, and only once TownPack.ready(): the engine is never started without a pack.
    override fun onCreate(savedInstanceState: Bundle?) {
        Log.i(TAG, "town opening (pack ${TownPack.pack(this).length() / 1048576} MB)")
        super.onCreate(savedInstanceState)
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
