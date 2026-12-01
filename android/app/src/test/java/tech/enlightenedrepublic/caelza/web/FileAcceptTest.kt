package tech.enlightenedrepublic.caelza.web

import org.junit.Assert.assertEquals
import org.junit.Test

class FileAcceptTest {
    @Test
    fun theCharacterImportOffersZipsAndPngs() {
        // The Looks page's Import character input, as the WebView passes it.
        val accept = arrayOf(".zip,.png,image/png,application/zip,application/x-zip-compressed")
        val mimes = FileAccept.mimeTypes(accept)
        assertEquals(listOf("application/zip", "application/x-zip-compressed", "image/png"), mimes)
        assertEquals("*/*", FileAccept.intentType(mimes))
    }

    @Test
    fun separateEntriesAndCaseAreTheSame() {
        assertEquals(FileAccept.mimeTypes(arrayOf(".ZIP", " .png ")), FileAccept.mimeTypes(arrayOf(".zip,.png")))
    }

    @Test
    fun oneTypeIsTheIntentsType() {
        val mimes = FileAccept.mimeTypes(arrayOf("image/png"))
        assertEquals(listOf("image/png"), mimes)
        assertEquals("image/png", FileAccept.intentType(mimes))
    }

    @Test
    fun wildcardsAndEmptyMeanAnyFile() {
        assertEquals(emptyList<String>(), FileAccept.mimeTypes(null))
        assertEquals(emptyList<String>(), FileAccept.mimeTypes(arrayOf("")))
        assertEquals(emptyList<String>(), FileAccept.mimeTypes(arrayOf("*/*")))
        assertEquals(listOf("image/*"), FileAccept.mimeTypes(arrayOf("image/*")))
        assertEquals("*/*", FileAccept.intentType(emptyList()))
    }

    @Test
    fun anUnknownExtensionAsksThePhoneThenWidens() {
        assertEquals(listOf("application/x-thing"), FileAccept.mimeTypes(arrayOf(".thing")) { if (it == "thing") "application/x-thing" else null })
        // Neither table knows it: any file, rather than a picker that hides the one wanted.
        assertEquals(emptyList<String>(), FileAccept.mimeTypes(arrayOf(".png,.nope")))
    }
}
