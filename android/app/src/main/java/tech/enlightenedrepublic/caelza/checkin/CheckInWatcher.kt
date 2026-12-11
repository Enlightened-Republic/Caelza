package tech.enlightenedrepublic.caelza.checkin

import android.content.Context
import android.os.FileObserver
import android.util.Log
import java.io.File

/**
 * Tells the owner when an agent writes to them on its own (check-ins). The
 * Runtime appends each message to `check-in/outbox.jsonl` under its config
 * dir; this watches that folder and hands each message newer than the last
 * one shown, and meant for the phone, to [onNote], which posts the
 * notification. The newest id shown is kept in the app's preferences, so a
 * restart repeats nothing; the first start shows nothing old (only what
 * arrives after). Reads only: the file is the Runtime's.
 */
class CheckInWatcher(context: Context, private val configDir: File, private val onNote: (CheckInNote) -> Unit) {
    private val prefs = context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    private var observer: FileObserver? = null

    fun start() {
        if (observer != null) return
        val dir = CheckInNote.dir(configDir)
        dir.mkdirs()
        // First run: what is already there is old news.
        if (!prefs.contains(KEY_SHOWN_ID)) {
            val newest = CheckInNote.read(configDir).maxOfOrNull { it.id } ?: 0L
            prefs.edit().putLong(KEY_SHOWN_ID, newest).apply()
        }
        @Suppress("DEPRECATION") // the File constructor is API 29; this app runs from 28
        observer = object : FileObserver(dir.path, CLOSE_WRITE or MOVED_TO or MODIFY) {
            override fun onEvent(event: Int, path: String?) {
                if (path == CheckInNote.FILE) check()
            }
        }.also { it.startWatching() }
        // A message that landed while the watcher was off.
        check()
    }

    fun stop() {
        observer?.stopWatching()
        observer = null
    }

    /** The file as it is now; each new message is told once. */
    @Synchronized
    fun check() {
        val notes = try {
            CheckInNote.read(configDir)
        } catch (e: Exception) {
            Log.w(TAG, "the agents' messages could not be read", e)
            return
        }
        val shown = prefs.getLong(KEY_SHOWN_ID, 0L)
        val fresh = CheckInNote.newFor(notes, shown)
        val newest = notes.maxOfOrNull { it.id } ?: shown
        if (newest > shown) prefs.edit().putLong(KEY_SHOWN_ID, newest).apply()
        fresh.forEach(onNote)
    }

    companion object {
        private const val TAG = "CheckInWatcher"
        const val PREFS = "check_in"
        const val KEY_SHOWN_ID = "shown_id"
    }
}
