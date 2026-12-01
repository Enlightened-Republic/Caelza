package tech.enlightenedrepublic.caelza.web

/**
 * An `<input type="file" accept="...">` as the phone's document picker wants it.
 *
 * The WebView hands the shell the page's accept list as it is written, e.g.
 * `.zip,.png,image/png,application/zip` (the Looks page's character import), and
 * the stock `FileChooserParams.createIntent()` puts only the first entry in the
 * intent's type, so ".zip" offered no file at all. This turns the list into MIME
 * types (extensions looked up, wildcards kept, duplicates dropped) for
 * `Intent.EXTRA_MIME_TYPES`; an empty answer means any file.
 */
object FileAccept {
    /** The extensions the dashboard's pickers use, so the answer does not depend on the phone's MIME table. */
    private val KNOWN = mapOf(
        "zip" to "application/zip",
        "png" to "image/png",
        "jpg" to "image/jpeg",
        "jpeg" to "image/jpeg",
        "gif" to "image/gif",
        "webp" to "image/webp",
        "svg" to "image/svg+xml",
        "json" to "application/json",
        "txt" to "text/plain",
        "md" to "text/markdown",
        "csv" to "text/csv",
        "pdf" to "application/pdf",
        "mp3" to "audio/mpeg",
        "wav" to "audio/wav",
        "ogg" to "audio/ogg",
        "mp4" to "video/mp4",
        "webm" to "video/webm",
    )

    /**
     * The MIME types for [accept] (each entry may itself be a comma list). [lookup] is the
     * phone's own table (`MimeTypeMap`) for an extension this map does not know; an
     * extension neither knows widens the picker to any file rather than hiding the one
     * the owner wants, as does a bare `*` or an empty list.
     */
    fun mimeTypes(accept: Array<String>?, lookup: (String) -> String? = { null }): List<String> {
        val entries = accept.orEmpty().flatMap { it.split(',') }.map { it.trim().lowercase() }.filter { it.isNotEmpty() }
        if (entries.isEmpty()) return emptyList()
        val out = LinkedHashSet<String>()
        for (e in entries) {
            val mime = when {
                e == "*" || e == "*/*" -> return emptyList()
                e.startsWith(".") -> {
                    val ext = e.removePrefix(".")
                    KNOWN[ext] ?: lookup(ext) ?: return emptyList()
                }
                e.contains('/') -> e
                else -> return emptyList()
            }
            out += mime
            // Some phones' providers label a zip as the older x- type; offer both.
            if (mime == "application/zip") out += "application/x-zip-compressed"
        }
        return out.toList()
    }

    /** The intent's single type: the one MIME type when there is exactly one, else any file (EXTRA_MIME_TYPES narrows it). */
    fun intentType(mimes: List<String>): String = mimes.singleOrNull() ?: "*/*"
}
