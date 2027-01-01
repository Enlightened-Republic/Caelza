package tech.enlightenedrepublic.caelza.web

/**
 * Android's Back over the dashboard. Back used to go straight to the page
 * before, even with a sheet, a dialog or the search box open on top: with the
 * Skills "Before you install" sheet open it left the Skills page, and with
 * search open it changed the page behind the search box. Now the shell first
 * asks the page to close whatever is open on top (`window.caelzaBack`, web
 * lib/backClose.ts); only when nothing was open does Back go to the page
 * before, and on the first page it leaves the app as it always did. Plain
 * Kotlin, no Android, so the JVM tests cover it.
 */
object BackPress {
    /**
     * Run in the dashboard: true when the page closed something. A page without the helper (an
     * older Runtime's dashboard, the gateway's own /health) answers false, so Back works as before.
     */
    const val SCRIPT =
        "(function(){try{return !!(window.caelzaBack&&window.caelzaBack());}catch(e){return false;}})()"

    enum class Then { STAY, PAGE_BACK, LEAVE }

    /** The page's answer to [SCRIPT] as the WebView hands it back (JSON text). */
    fun closed(answer: String?): Boolean = answer?.trim() == "true"

    /** What Back does next. */
    fun then(closed: Boolean, canGoBack: Boolean): Then = when {
        closed -> Then.STAY
        canGoBack -> Then.PAGE_BACK
        else -> Then.LEAVE
    }
}
