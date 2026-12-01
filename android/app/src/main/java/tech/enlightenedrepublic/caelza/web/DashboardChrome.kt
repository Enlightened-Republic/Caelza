package tech.enlightenedrepublic.caelza.web

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.util.Log
import android.webkit.JsPromptResult
import android.webkit.JsResult
import android.webkit.MimeTypeMap
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebView
import android.widget.EditText
import android.widget.FrameLayout
import androidx.appcompat.app.AlertDialog

/**
 * The dashboard WebView's chrome: without a WebChromeClient Android's WebView
 * answers `window.confirm` with false, `alert` / `prompt` with nothing, and an
 * `<input type="file">` never opens, so guarded buttons (Buy plot, Drop job,
 * Remove a character) looked dead and Import character opened no picker.
 *
 * The dashboard asks in its own dialog (lib/ask.ts in the Runtime's web), so
 * the JS-dialog handlers here are the safety net for anything that still
 * calls the browser's: a native dialog instead of a silent no. File inputs
 * open the system document picker, narrowed by the input's `accept` list
 * ([FileAccept]), several files when the input says `multiple`.
 *
 * [pick] starts the picker intent (an ActivityResultLauncher in the shell)
 * and answers false when it could not; the shell hands the result back to
 * [deliverFiles].
 */
class DashboardChrome(
    private val context: Context,
    private val pick: (Intent) -> Boolean,
) : WebChromeClient() {
    private var pendingFiles: ValueCallback<Array<Uri>>? = null

    /** A dialog over a shell that is going away would crash; the page gets "no" instead. */
    private fun gone(): Boolean = (context as? Activity)?.let { it.isFinishing || it.isDestroyed } ?: false

    override fun onJsAlert(view: WebView, url: String?, message: String?, result: JsResult): Boolean {
        if (gone()) { result.cancel(); return true }
        dialog(message)
            .setPositiveButton(android.R.string.ok) { _, _ -> result.confirm() }
            .setOnCancelListener { result.confirm() }
            .show()
        return true
    }

    override fun onJsConfirm(view: WebView, url: String?, message: String?, result: JsResult): Boolean {
        if (gone()) { result.cancel(); return true }
        dialog(message)
            .setPositiveButton(android.R.string.ok) { _, _ -> result.confirm() }
            .setNegativeButton(android.R.string.cancel) { _, _ -> result.cancel() }
            .setOnCancelListener { result.cancel() }
            .show()
        return true
    }

    override fun onJsPrompt(view: WebView, url: String?, message: String?, defaultValue: String?, result: JsPromptResult): Boolean {
        if (gone()) { result.cancel(); return true }
        val input = EditText(context).apply {
            setText(defaultValue.orEmpty())
            setSelectAllOnFocus(true)
        }
        val pad = (20 * context.resources.displayMetrics.density).toInt()
        val frame = FrameLayout(context).apply {
            setPadding(pad, pad / 2, pad, 0)
            addView(input)
        }
        dialog(message)
            .setView(frame)
            .setPositiveButton(android.R.string.ok) { _, _ -> result.confirm(input.text.toString()) }
            .setNegativeButton(android.R.string.cancel) { _, _ -> result.cancel() }
            .setOnCancelListener { result.cancel() }
            .show()
        return true
    }

    override fun onShowFileChooser(view: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
        // One picker at a time: a chooser left open is answered "nothing" so the page is not stuck.
        pendingFiles?.onReceiveValue(null)
        pendingFiles = callback
        val mimes = FileAccept.mimeTypes(params.acceptTypes) { ext -> MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext) }
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = FileAccept.intentType(mimes)
            if (mimes.size > 1) putExtra(Intent.EXTRA_MIME_TYPES, mimes.toTypedArray())
            putExtra(Intent.EXTRA_ALLOW_MULTIPLE, params.mode == FileChooserParams.MODE_OPEN_MULTIPLE)
        }
        val started = try {
            pick(intent)
        } catch (e: ActivityNotFoundException) {
            Log.w("caelza", "no document picker on this phone", e)
            false
        }
        if (!started) {
            pendingFiles = null
            callback.onReceiveValue(null)
        }
        return true
    }

    /** The picker's answer: the chosen documents (one or several), or none when it was backed out of. */
    fun deliverFiles(resultCode: Int, data: Intent?) {
        val callback = pendingFiles ?: return
        pendingFiles = null
        callback.onReceiveValue(if (resultCode == Activity.RESULT_OK) chosen(data) else null)
    }

    private fun chosen(data: Intent?): Array<Uri>? {
        if (data == null) return null
        val clip = data.clipData
        val uris = if (clip != null && clip.itemCount > 0) {
            (0 until clip.itemCount).mapNotNull { clip.getItemAt(it).uri }
        } else {
            listOfNotNull(data.data)
        }
        return uris.takeIf { it.isNotEmpty() }?.toTypedArray()
    }

    private fun dialog(message: String?): AlertDialog.Builder =
        AlertDialog.Builder(context).setMessage(message.orEmpty()).setCancelable(true)
}
