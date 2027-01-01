package tech.enlightenedrepublic.caelza

import android.annotation.SuppressLint
import android.content.Intent
import android.os.Bundle
import android.util.Log
import android.view.View
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.addCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import rikka.shizuku.Shizuku
import tech.enlightenedrepublic.caelza.body.SensorPermissions
import tech.enlightenedrepublic.caelza.databinding.ActivityMainBinding
import tech.enlightenedrepublic.caelza.firstrun.FirstRun
import tech.enlightenedrepublic.caelza.firstrun.FirstRunActivity
import tech.enlightenedrepublic.caelza.logs.BugReport
import tech.enlightenedrepublic.caelza.logs.LogsActivity
import tech.enlightenedrepublic.caelza.mind.MindJob
import tech.enlightenedrepublic.caelza.mind.MindProbe
import tech.enlightenedrepublic.caelza.mind.MindTraits
import tech.enlightenedrepublic.caelza.mind.MindRuntime
import tech.enlightenedrepublic.caelza.mind.MindSetup
import tech.enlightenedrepublic.caelza.runtime.Bundled
import tech.enlightenedrepublic.caelza.runtime.Gateway
import tech.enlightenedrepublic.caelza.runtime.GatewayPairing
import tech.enlightenedrepublic.caelza.runtime.HttpFetch
import tech.enlightenedrepublic.caelza.runtime.ProcessProber
import tech.enlightenedrepublic.caelza.runtime.ReleaseInstaller
import tech.enlightenedrepublic.caelza.runtime.RuntimeStore
import tech.enlightenedrepublic.caelza.shizuku.ShizukuStatus
import tech.enlightenedrepublic.caelza.update.AppUpdater
import tech.enlightenedrepublic.caelza.update.RuntimeSync
import tech.enlightenedrepublic.caelza.update.UpdateJob
import tech.enlightenedrepublic.caelza.voice.VoiceBridge
import tech.enlightenedrepublic.caelza.web.BackPress
import tech.enlightenedrepublic.caelza.web.DashboardChrome
import tech.enlightenedrepublic.caelza.web.ShellBridge
import tech.enlightenedrepublic.caelza.web.SimpleStrip
import tech.enlightenedrepublic.caelza.web.StripFold
import tech.enlightenedrepublic.caelza.web.UpdateNote
import tech.enlightenedrepublic.caelza.world.TownAppBridge
import java.io.File

/**
 * The shell: a status strip (the Runtime, Shizuku, start/stop, update) over
 * the dashboard, which is the Runtime's own web app served by its gateway on
 * loopback. Until the gateway answers, the shell says what to do next.
 */
class MainActivity : AppCompatActivity() {
    private lateinit var binding: ActivityMainBinding
    private lateinit var store: RuntimeStore
    private var dashboardShown = false
    private var installing = false
    /** The dashboard's way to the phone's text-to-speech voices (`window.caelzaVoice`). */
    private var voiceBridge: VoiceBridge? = null
    /** The dashboard's JS dialogs and file inputs (DashboardChrome); its picker answers come back through [pickFiles]. */
    private var chrome: DashboardChrome? = null
    /** The dashboard's layout and the owner's agent's name (`window.caelzaShell`): Simple speaks one plain line. */
    private var shell: ShellBridge? = null
    /** What Simple's one button asks for right now. */
    private var simpleAsk: SimpleStrip.Ask? = null
    /** Advanced, with the dashboard on screen: the owner opened the Body and Sensors lines ([StripFold]). */
    private var stripOpen = false
    private val pickFiles = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { r ->
        chrome?.deliverFiles(r.resultCode, r.data)
    }

    private val shizukuListener = Shizuku.OnRequestPermissionResultListener { _, _ -> renderShizuku() }
    private val binderListener = Shizuku.OnBinderReceivedListener { renderShizuku() }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        binding = ActivityMainBinding.inflate(layoutInflater)
        openPath = openPathOf(intent)
        setContentView(binding.root)
        store = RuntimeStore(filesDir)

        binding.dashboard.apply {
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.mediaPlaybackRequiresUserGesture = false
            webViewClient = TokenHandoff()
            // Without a chrome client confirm() answers false, alert() / prompt() do nothing and
            // <input type="file"> never opens; the dashboard asks in its own dialog, this is the net.
            webChromeClient = DashboardChrome(this@MainActivity) { intent -> pickFiles.launch(intent); true }
                .also { chrome = it }
            WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)
            // The WebView has no speechSynthesis; the dashboard speaks through the phone's engine instead.
            voiceBridge = VoiceBridge(this@MainActivity, this).also { addJavascriptInterface(it, VoiceBridge.JS_NAME) }
            shell = ShellBridge(
                this@MainActivity,
                onOpenSetup = { door -> openSetup(door) },
                onUpdate = { v -> oneUpdate(v) },
                onMindInstall = { mindInstall() },
                mindReport = { mindReport() },
            ) { renderStrip() }
                .also { addJavascriptInterface(it, ShellBridge.JS_NAME) }
        }
        // The Town tab on a phone opens Ether Hollow's own app (`window.caelzaTown`) instead of framing the web town.
        binding.dashboard.addJavascriptInterface(TownAppBridge(this), TownAppBridge.JS_NAME)
        onBackPressedDispatcher.addCallback(this) {
            if (binding.dashboard.visibility != View.VISIBLE) {
                finish()
                return@addCallback
            }
            // An open sheet, dialog or the search box closes first; only then the page before ([BackPress]).
            binding.dashboard.evaluateJavascript(BackPress.SCRIPT) { answer ->
                when (BackPress.then(BackPress.closed(answer), binding.dashboard.canGoBack())) {
                    BackPress.Then.STAY -> Unit
                    BackPress.Then.PAGE_BACK -> binding.dashboard.goBack()
                    BackPress.Then.LEAVE -> finish()
                }
            }
        }

        binding.toggleButton.setOnClickListener {
            when (RuntimeService.state.value.phase) {
                RuntimeService.Phase.RUNNING, RuntimeService.Phase.STARTING -> RuntimeService.stop(this)
                else -> if (store.currentBinary != null) RuntimeService.start(this) else install()
            }
        }
        binding.updateButton.setOnClickListener { install() }
        // Advanced, with the dashboard on screen: a tap on the Runtime line opens or folds the detail under it.
        stripOpen = getSharedPreferences(StripFold.PREFS, MODE_PRIVATE).getBoolean(StripFold.KEY_OPEN, false)
        binding.runtimeStatus.setOnClickListener {
            if (shell?.simple != false || binding.dashboard.visibility != View.VISIBLE) return@setOnClickListener
            stripOpen = !stripOpen
            getSharedPreferences(StripFold.PREFS, MODE_PRIVATE).edit().putBoolean(StripFold.KEY_OPEN, stripOpen).apply()
            renderStrip()
        }
        binding.primaryAction.setOnClickListener {
            if (store.currentBinary == null) install() else RuntimeService.start(this)
        }
        binding.shizukuAction.setOnClickListener {
            if (!ShizukuStatus.request()) renderShizuku()
        }
        binding.sensorsAction.setOnClickListener {
            // Simple's "Let them" asks for the phone (Shizuku) first, then the sensors.
            if (shell?.simple == true && simpleAsk == SimpleStrip.Ask.PHONE) {
                if (!ShizukuStatus.request()) renderShizuku()
            } else if (!SensorPermissions.request(this)) {
                renderSensors()
            }
        }
        binding.setupAction.setOnClickListener { startActivity(Intent(this, FirstRunActivity::class.java)) }
        binding.logsButton.setOnClickListener { startActivity(LogsActivity.intent(this)) }
        binding.logsAction.setOnClickListener { startActivity(LogsActivity.intent(this, "daemon")) }
        // The first run, until Cael has walked the owner through it once.
        if (savedInstanceState == null && !getSharedPreferences(FirstRun.PREFS, MODE_PRIVATE).getBoolean(FirstRun.DONE, false)) {
            startActivity(Intent(this, FirstRunActivity::class.java))
        }

        try {
            Shizuku.addRequestPermissionResultListener(shizukuListener)
            Shizuku.addBinderReceivedListenerSticky(binderListener)
        } catch (_: Throwable) {
            // Shizuku not installed: the status says so.
        }

        lifecycleScope.launch {
            repeatOnLifecycle(Lifecycle.State.STARTED) {
                launch { RuntimeService.state.collect { render(it) } }
                launch { RuntimeService.body.collect { renderShizuku() } }
                launch { RuntimeService.model.collect { render(RuntimeService.state.value) } }
                launch { watchGateway() }
            }
        }
    }

    /**
     * The app's own update (the Runtime updates through the guard). At most every six hours, and only
     * after the first run is done so Cael's screens are not interrupted: ask the release feed, and if a
     * newer APK is there offer it. The system installer still asks the owner to confirm.
     */
    private fun checkForAppUpdate() {
        val prefs = getSharedPreferences(UPDATE_PREFS, MODE_PRIVATE)
        if (!getSharedPreferences(FirstRun.PREFS, MODE_PRIVATE).getBoolean(FirstRun.DONE, false)) return
        val now = System.currentTimeMillis()
        if (now - prefs.getLong(UPDATE_LAST_CHECK, 0L) < AppUpdater.CHECK_INTERVAL_MS) return
        lifecycleScope.launch {
            val update = withContext(Dispatchers.IO) {
                try {
                    AppUpdater().check(BuildConfig.VERSION_CODE.toLong())
                } catch (e: Exception) {
                    Log.w("CaelzaUpdate", "update check failed: ${e.message}")
                    return@withContext null
                }
            }
            prefs.edit().putLong(UPDATE_LAST_CHECK, now).apply()
            if (update == null || update.tag == prefs.getString(UPDATE_DECLINED, null)) return@launch
            androidx.appcompat.app.AlertDialog.Builder(this@MainActivity)
                .setTitle("Caelza ${update.version} is ready")
                .setMessage("A new version of the app is available. It downloads, is checked, and Android asks you to confirm the install.")
                .setPositiveButton("Update") { _, _ -> oneUpdate(update.version) }
                .setNegativeButton("Later") { _, _ -> prefs.edit().putString(UPDATE_DECLINED, update.tag).apply() }
                .show()
        }
    }

    /** Set when Update had to send the owner to Allow from this source: coming back with it on carries on. */
    private var resumeUpdateAfterAllow = false

    /**
     * The one Update (the dashboard's Update now, the popup's Update): the app first when the release
     * feed has a newer APK (downloaded, checked against its sha256, handed to Android's installer; the
     * new app brings the Runtime up to its own version when it starts, RuntimeSync), else the Runtime
     * (installed through the guard's pipeline and restarted; the dashboard loads fresh on it). The agent,
     * its workspaces and the config are not touched. Where it is goes to [UpdateJob], which the page polls.
     */
    private fun oneUpdate(offered: String?) {
        val current = RuntimeService.state.value.version ?: store.current ?: BuildConfig.VERSION_NAME
        if (!UpdateJob.begin(current, offered)) return
        lifecycleScope.launch {
            try {
                runOneUpdate()
            } catch (e: Exception) {
                Log.w("CaelzaUpdate", "update failed: ${e.message}")
                UpdateJob.fail("The update did not happen and nothing was changed: ${e.message ?: e.javaClass.simpleName}")
            }
        }
    }

    private suspend fun runOneUpdate() {
        UpdateJob.stage("release", "looking up the newest release")
        val app = withContext(Dispatchers.IO) { AppUpdater().check(BuildConfig.VERSION_CODE.toLong()) }
        if (app != null) {
            if (!AppUpdater.canInstall(this)) {
                // Android asks once whether Caelza may install its own updates; onResume carries on.
                resumeUpdateAfterAllow = true
                UpdateJob.fail(UpdateJob.NEEDS_ALLOW)
                android.widget.Toast.makeText(this, UpdateJob.NEEDS_ALLOW, android.widget.Toast.LENGTH_LONG).show()
                startActivity(AppUpdater.allowInstallsIntent(this))
                return
            }
            UpdateJob.stage("download", "downloading Caelza ${app.version}", app.version)
            val apk = withContext(Dispatchers.IO) {
                AppUpdater().download(app, File(cacheDir, "app-update")) {
                    UpdateJob.stage("verify", "checking the download against the release's sha256")
                }
            }
            UpdateJob.stage("install", "handing it to Android's installer")
            withContext(Dispatchers.IO) { AppUpdater.install(this@MainActivity, apk) }
            // InstallResultReceiver carries it from here: the confirm prompt, then the new app starts.
            return
        }

        // The app is current: the Runtime (the engine and its screens) is what is behind.
        UpdateJob.stage("download", "downloading the new engine")
        val installLog = File(store.logsDir, BugReport.INSTALL_LOG)
        val r = withContext(Dispatchers.IO) {
            synchronized(RuntimeSync.LOCK) {
                BugReport.append(installLog, "== update from the dashboard")
                ReleaseInstaller(
                    store,
                    prober = ProcessProber(home = filesDir),
                    log = { line ->
                        BugReport.append(installLog, line)
                        when {
                            line.startsWith("found ") -> UpdateJob.stage("download", "downloading the new engine", line.removePrefix("found ").substringBefore(':').removePrefix("v"))
                            line.startsWith("checksum ok") || line.startsWith("no checksum") -> UpdateJob.stage("verify", "checking the new engine starts before switching to it")
                        }
                    },
                ).update().also { BugReport.append(installLog, if (it.promoted) "installed ${it.version}" else "${it.version}: ${it.detail}") }
            }
        }
        if (!r.promoted) {
            UpdateJob.fail(
                if (r.detail == "already current") UpdateJob.UP_TO_DATE
                else "The new engine did not start, so the one you have stays. ${r.detail}".trim(),
            )
            return
        }
        UpdateJob.stage("install", "switching to the new engine", r.version)
        UpdateJob.handedOff("restarting", "the engine restarts on ${r.version}")
        RuntimeService.restart(this)
        reloadDashboardOnNewRuntime()
    }

    /**
     * The Memory page's Turn on memory on this phone (`window.caelzaShell.mindInstall`): unpack the
     * release's Mind for this phone, mint the agents' tokens, turn on the inner life, and have the
     * service start it ([MindSetup]); the page watches [MindJob] and then points the Runtime at it.
     * Only in a build that carries the switch (BuildConfig.MIND_ON_PHONE); the brains under
     * `.xanima` are never touched by an install.
     */
    private fun mindInstall() {
        if (!BuildConfig.MIND_ON_PHONE || !MindJob.begin()) return
        val installLog = File(store.logsDir, BugReport.INSTALL_LOG)
        lifecycleScope.launch {
            try {
                withContext(Dispatchers.IO) {
                    BugReport.append(installLog, "== the Mind on this phone")
                    val mind = MindRuntime(filesDir)
                    // A developer's own pack, pushed into a debug build's files dir, installs without a release.
                    val sideload = File(filesDir, MIND_SIDELOAD).takeIf { BuildConfig.DEBUG && it.isFile }
                    // A test build made from a branch carries its Mind (assets/bundled): no release holds one for it.
                    val bundledNames = try {
                        assets.list(Bundled.DIR)?.toList().orEmpty()
                    } catch (_: Exception) {
                        emptyList()
                    }
                    val bundledName = if (sideload == null) Bundled.mindAsset(bundledNames) else null
                    val bundledDir = File(cacheDir, "bundled-mind")
                    val archive = sideload ?: bundledName?.let { Bundled.extract(it, bundledNames, { path -> assets.open(path) }, bundledDir) }
                    val version = when {
                        sideload != null -> "sideload"
                        bundledName != null -> Bundled.mindVersion(bundledName) ?: "bundled"
                        else -> BuildConfig.VERSION_NAME.substringBefore('+')
                    }
                    try {
                        MindSetup(
                            mind, HttpFetch(), cacheDir,
                            log = { line -> MindJob.log(line); BugReport.append(installLog, line) },
                            stage = { stage, detail -> MindJob.stage(stage, detail) },
                        ).run(version, MindSetup.agentsIn(store.configDir), archive = archive)
                    } finally {
                        bundledDir.deleteRecursively()
                    }
                    // The agent's personality as its traits, before the Mind starts and reads its config:
                    // the inner life (moods, needs, wants) follows who the agent is.
                    val gatewayPort = Gateway.port(store.configDir)
                    val gatewayToken = when (val paired = GatewayPairing.forStore(store).ensureToken(gatewayPort)) {
                        is GatewayPairing.Outcome.Paired -> paired.token
                        else -> null
                    }
                    val traits = MindTraits().sync(gatewayPort, gatewayToken)
                    MindJob.log(traits.detail)
                    BugReport.append(installLog, traits.detail)
                    MindJob.stage("start", "starting the Mind")
                }
                RuntimeService.start(this@MainActivity)
                // Up means this app's own Mind: it serves, and it accepts the key of every agent that will use it.
                // Something else answering on the port (another app's Mind) is not that, and nothing is switched.
                val mind = MindRuntime(filesDir)
                var refused: List<String> = emptyList()
                val up = withContext(Dispatchers.IO) {
                    var ok = false
                    for (i in 0 until MIND_HEALTH_TRIES) {
                        val state = RuntimeService.mind.value
                        if (state.serving) {
                            refused = MindProbe.refused(state.port, mind.tokens())
                            if (refused.isEmpty()) {
                                ok = true
                                break
                            }
                        }
                        delay(1_000)
                    }
                    ok
                }
                val port = RuntimeService.mind.value.port
                if (up) {
                    BugReport.append(installLog, "the Mind serves on port $port and accepts every agent's key")
                    MindJob.done("the Mind is installed and running on this phone")
                } else if (refused.isNotEmpty()) {
                    BugReport.append(installLog, "port $port: the keys of ${refused.joinToString(", ")} were refused")
                    MindJob.fail(MindProbe.notOurs(port, refused))
                } else {
                    MindJob.fail("The Mind did not start within $MIND_HEALTH_TRIES seconds, so memory was not turned on and nothing was changed. ${RuntimeService.mind.value.detail}".trim())
                }
            } catch (e: Exception) {
                Log.w("CaelzaMind", "the Mind was not turned on: ${e.message}")
                BugReport.append(installLog, "failed: ${e.message ?: e.javaClass.simpleName}")
                MindJob.fail("Memory was not turned on and nothing was changed: ${e.message ?: e.javaClass.simpleName}")
            }
        }
    }

    /** What `window.caelzaShell.mindStatus` answers: empty in a build without the Mind, so the page keeps the gateway's word. */
    private fun mindReport(): String {
        if (!BuildConfig.MIND_ON_PHONE) return ""
        val state = RuntimeService.mind.value
        return MindJob.json(MindRuntime(filesDir), BuildConfig.VERSION_NAME, state.serving, port = state.port)
    }

    /** The dashboard comes from the Runtime: after a new one, drop the old screens and load them again once it answers. */
    private fun reloadDashboardOnNewRuntime() {
        binding.dashboard.clearCache(true)
        if (dashboardShown) showDashboard(false)
    }

    override fun onResume() {
        super.onResume()
        if (resumeUpdateAfterAllow && AppUpdater.canInstall(this)) {
            resumeUpdateAfterAllow = false
            oneUpdate(null)
        }
        checkForAppUpdate()
        renderShizuku()
        renderSensors()
        render(RuntimeService.state.value)
    }

    @Deprecated("Deprecated in Java")
    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        renderSensors()
    }

    override fun onDestroy() {
        try {
            Shizuku.removeRequestPermissionResultListener(shizukuListener)
            Shizuku.removeBinderReceivedListener(binderListener)
        } catch (_: Throwable) {
        }
        voiceBridge?.shutdown()
        voiceBridge = null
        super.onDestroy()
    }

    private fun render(state: RuntimeService.RuntimeState) {
        val installed = store.currentBinary != null
        val label = when (state.phase) {
            RuntimeService.Phase.STOPPED -> if (installed) getString(R.string.status_stopped) else getString(R.string.status_not_installed)
            RuntimeService.Phase.STARTING -> getString(R.string.status_starting)
            RuntimeService.Phase.RUNNING -> getString(R.string.status_running, state.version ?: "")
            RuntimeService.Phase.HALTED -> getString(R.string.status_halted)
        }
        val model = RuntimeService.model.value
        val modelLine = if (model.configured) " · " + getString(R.string.status_model, model.model?.substringBefore("-Q4") ?: "", model.detail) else ""
        val hint = if (shell?.simple == false) stripRows().hint else ""
        binding.runtimeStatus.text = "${getString(R.string.status_runtime_prefix)} · $label$modelLine$hint"
        val running = state.phase == RuntimeService.Phase.RUNNING || state.phase == RuntimeService.Phase.STARTING
        binding.toggleButton.text = getString(if (running) R.string.action_stop else R.string.action_start)
        binding.toggleButton.isEnabled = !installing
        binding.updateButton.text = getString(if (installed) R.string.action_update else R.string.action_install)
        binding.updateButton.isEnabled = !installing
        binding.primaryAction.text = getString(if (installed) R.string.action_start else R.string.action_install)
        binding.primaryAction.isEnabled = !installing && !running
        binding.emptyBody.text = when {
            !installed -> getString(R.string.empty_body)
            running -> getString(R.string.waiting_body)
            state.detail.isNotEmpty() -> state.detail
            else -> getString(R.string.empty_body)
        }
        binding.logsAction.visibility = if (state.phase == RuntimeService.Phase.HALTED) View.VISIBLE else View.GONE
        if (!running && dashboardShown) showDashboard(false)
        renderSimple()
    }

    /** Set up with Cael at one door (the dashboard's brain cards): change the brain of the agent that is there. */
    private fun openSetup(door: String) {
        startActivity(Intent(this, FirstRunActivity::class.java).putExtra(FirstRun.EXTRA_DOOR, door))
    }

    /** Everything in the strip again: the layout or the agent's name changed. */
    private fun renderStrip() {
        render(RuntimeService.state.value)
        renderShizuku()
        renderSensors()
    }

    /**
     * Simple (the dashboard's default layout): one plain line about the owner's agent and one
     * "Let them" button; the Body / Shizuku / Sensors detail, Logs and Update are Advanced.
     */
    private fun renderSimple() {
        renderUpdateNote()
        val bridge = shell ?: return
        val simple = bridge.simple
        // Advanced folds the Body and Sensors lines while the dashboard is on screen and nothing needs the owner.
        val rows = stripRows()
        binding.bodyRow.visibility = if (simple || !rows.body) View.GONE else View.VISIBLE
        binding.sensorsRow.visibility = if (simple || rows.sensors) View.VISIBLE else View.GONE
        binding.sensorsStatus.visibility = if (simple) View.GONE else View.VISIBLE
        if (!simple) {
            simpleAsk = null
            binding.sensorsAction.text = getString(R.string.action_grant)
            binding.sensorsAction.visibility = if (SensorPermissions.missing(this).isEmpty()) View.GONE else View.VISIBLE
            return
        }
        val awake = when (RuntimeService.state.value.phase) {
            RuntimeService.Phase.RUNNING -> SimpleStrip.Awake.AWAKE
            RuntimeService.Phase.STARTING -> SimpleStrip.Awake.WAKING
            RuntimeService.Phase.STOPPED -> SimpleStrip.Awake.ASLEEP
            RuntimeService.Phase.HALTED -> SimpleStrip.Awake.NEEDS_A_HAND
        }
        val line = SimpleStrip.line(
            bridge.name,
            awake,
            phoneReady = ShizukuStatus.state() == ShizukuStatus.State.READY,
            missing = SensorPermissions.missing(this),
            pronoun = bridge.pronoun,
        )
        simpleAsk = line.ask
        binding.runtimeStatus.text = line.text
        binding.sensorsAction.text = line.button ?: ""
        binding.sensorsAction.visibility = if (line.button == null) View.GONE else View.VISIBLE
    }

    /** What the strip's Update last answered, until it fades ([UpdateNote]); null when it has nothing to say. */
    private var updateSaid: String? = null
    private val clearUpdateNote = Runnable {
        updateSaid = null
        renderUpdateNote()
    }

    /** Say where Update is in the strip's small line; a finished note fades after a while. */
    private fun sayUpdate(text: String, finished: Boolean = false) {
        updateSaid = text
        binding.updateNote.removeCallbacks(clearUpdateNote)
        if (finished) binding.updateNote.postDelayed(clearUpdateNote, UpdateNote.SHOW_MS)
        renderUpdateNote()
    }

    /** The strip's small line: what Update answered, else (in Simple, which has no Update button) the version. */
    private fun renderUpdateNote() {
        val text = updateSaid ?: if (shell?.simple == true) {
            UpdateNote.version(BuildConfig.VERSION_NAME, RuntimeService.state.value.version ?: store.current)
        } else {
            null
        }
        binding.updateNote.text = text ?: ""
        binding.updateNote.visibility = if (text == null) View.GONE else View.VISIBLE
    }

    /** Which of the strip's detail lines show right now, and the mark on the Runtime line ([StripFold]). */
    private fun stripRows(): StripFold.Rows = StripFold.rows(
        dashboard = binding.dashboard.visibility == View.VISIBLE,
        open = stripOpen,
        bodyReady = RuntimeService.body.value.serving && ShizukuStatus.state() == ShizukuStatus.State.READY,
        sensorsReady = SensorPermissions.missing(this).isEmpty(),
    )

    /** The Body line: whether it serves (tools, port) and where Shizuku, its privilege, stands. */
    private fun renderShizuku() {
        val state = ShizukuStatus.state()
        val body = RuntimeService.body.value
        val serving = when {
            body.serving -> getString(R.string.status_body_serving, body.tools, body.port)
            body.detail.isNotEmpty() -> body.detail
            else -> getString(R.string.status_body_off)
        }
        binding.shizukuStatus.text =
            "${getString(R.string.status_body_prefix)} · $serving · ${getString(R.string.status_shizuku_prefix)} ${ShizukuStatus.label(state)}"
        binding.shizukuAction.visibility = if (state == ShizukuStatus.State.READY) View.GONE else View.VISIBLE
        renderSimple()
    }

    /** The sensors line: which of camera, microphone, location and notification access the owner has granted. */
    private fun renderSensors() {
        val missing = SensorPermissions.missing(this)
        val state = if (missing.isEmpty()) getString(R.string.status_sensors_ready) else getString(R.string.status_sensors_missing, missing.joinToString(", "))
        binding.sensorsStatus.text = "${getString(R.string.status_sensors_prefix)} · $state"
        binding.sensorsAction.visibility = if (missing.isEmpty()) View.GONE else View.VISIBLE
        renderSimple()
    }

    /** Show the dashboard as soon as the gateway answers; drop back to the shell when it stops. */
    private suspend fun watchGateway() {
        while (currentCoroutineContextIsActive()) {
            val phase = RuntimeService.state.value.phase
            val running = phase == RuntimeService.Phase.RUNNING || phase == RuntimeService.Phase.STARTING
            if (running) {
                val port = Gateway.port(store.configDir)
                val healthy = withContext(Dispatchers.IO) { Gateway.healthy(port) }
                if (healthy && !dashboardShown) {
                    when (val outcome = withContext(Dispatchers.IO) { GatewayPairing.forStore(store).ensureToken(port) }) {
                        is GatewayPairing.Outcome.Paired -> loadDashboard(port, outcome.token)
                        is GatewayPairing.Outcome.Off -> loadDashboard(port, null)
                        is GatewayPairing.Outcome.Failed -> {
                            // Not shown yet, so the next tick pairs again (the gateway may have been
                            // mid-start, or the service may have held the one pending code).
                            Log.w("caelza", "gateway pairing: ${outcome.detail}")
                            binding.progress.text = outcome.detail
                        }
                    }
                } else if (!healthy && dashboardShown) {
                    showDashboard(false)
                }
            }
            delay(if (dashboardShown) 5_000 else 1_500)
        }
    }

    private suspend fun currentCoroutineContextIsActive(): Boolean = kotlinx.coroutines.currentCoroutineContext().isActive

    private fun showDashboard(show: Boolean) {
        dashboardShown = show
        binding.dashboard.visibility = if (show) View.VISIBLE else View.GONE
        binding.emptyState.visibility = if (show) View.GONE else View.VISIBLE
        // The strip folds its detail lines while the dashboard is on screen.
        renderStrip()
    }

    /** Where the dashboard opens next: an agent's chat when a check-in notification was tapped. */
    private var openPath: String? = null

    private fun openPathOf(intent: Intent?): String? =
        intent?.getStringExtra(EXTRA_OPEN_PATH)?.takeIf { it.startsWith("/agent/") && !it.contains("..") }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        val path = openPathOf(intent) ?: return
        if (dashboardShown) binding.dashboard.loadUrl(Gateway.url(dashboardPort, path)) else openPath = path
    }

    private var handoffToken: String? = null
    private var handoffTarget: String? = null
    /** The gateway's port the shell is showing: the one origin the WebView stays on and the token goes to. */
    private var dashboardPort: Int = RuntimeStore.GATEWAY_PORT

    /**
     * The dashboard, paired: with a token the shell first opens /health on the gateway's
     * origin, drops the token into localStorage there (TokenHandoff), then navigates to the
     * dashboard, which finds itself paired; the view shows once the dashboard has loaded.
     */
    private fun loadDashboard(port: Int, token: String?) {
        dashboardPort = port
        val runtime = RuntimeService.state.value.version ?: store.current
        val seen = getSharedPreferences(UPDATE_PREFS, MODE_PRIVATE)
        if (runtime != null && seen.getString(DASHBOARD_RUNTIME, null) != runtime) {
            binding.dashboard.clearCache(true)
            seen.edit().putString(DASHBOARD_RUNTIME, runtime).apply()
        }
        // A check-in notification opens its agent's chat; otherwise Home.
        val target = Gateway.url(port, openPath?.also { openPath = null } ?: "/")
        if (token == null) {
            binding.dashboard.loadUrl(target)
            showDashboard(true)
            return
        }
        handoffToken = token
        handoffTarget = target
        dashboardShown = true
        binding.dashboard.loadUrl(Gateway.url(port, "/health"))
    }

    /**
     * The WebView is the gateway's and nothing else's: the token is injected only on the
     * gateway's own /health (scheme, host and port compared, not a path suffix), and a link
     * to any other origin (a URL in a chat, a docs link) opens in the browser instead of
     * taking the shell, and with it the next handoff, somewhere else.
     */
    private inner class TokenHandoff : WebViewClient() {
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            if (Gateway.own(request.url.toString(), dashboardPort)) return false
            try {
                startActivity(Intent(Intent.ACTION_VIEW, request.url))
            } catch (e: Exception) {
                Log.w("caelza", "no app for ${request.url}", e)
            }
            return true
        }

        /**
         * The Town tab frames Ether Hollow, a large WebGL + WASM page; on a phone short of
         * memory the system may kill the WebView's renderer. Without this the whole app
         * would crash; instead the shell is recreated and the dashboard loads again.
         */
        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            Log.w("caelza", "the dashboard's renderer is gone (crashed: ${detail.didCrash()}); recreating the shell")
            recreate()
            return true
        }

        override fun onPageFinished(view: WebView, url: String?) {
            val token = handoffToken
            val target = handoffTarget
            if (token != null && target != null && url == Gateway.url(dashboardPort, "/health")) {
                handoffToken = null
                view.evaluateJavascript(GatewayPairing.tokenScript(token)) { view.loadUrl(target) }
                return
            }
            if (target != null && Gateway.own(url, dashboardPort)) {
                handoffTarget = null
                // The handoff's /health page is behind the dashboard now; without this, Back on
                // Home showed the gateway's raw JSON instead of leaving the app.
                view.clearHistory()
                showDashboard(true)
            }
        }
    }

    /** Pull the latest release through the guard's pipeline, then restart the Runtime on it. */
    private fun install() {
        if (installing) return
        installing = true
        render(RuntimeService.state.value)
        binding.progress.text = getString(R.string.install_progress)
        // The progress text is on the first-run screen, hidden behind the dashboard: the strip says it too.
        sayUpdate(UpdateNote.CHECKING)
        // The installer's lines go to logs/install.log as well, so a failed install is in a bug report (LogsActivity).
        val installLog = File(store.logsDir, BugReport.INSTALL_LOG)
        lifecycleScope.launch {
            val lines = mutableListOf<String>()
            val result = withContext(Dispatchers.IO) {
                BugReport.append(installLog, "== update from the shell")
                try {
                    val installer = ReleaseInstaller(
                        store,
                        prober = ProcessProber(home = filesDir),
                        log = { line ->
                            lines += line
                            BugReport.append(installLog, line)
                            runOnUiThread {
                                binding.progress.text = lines.takeLast(6).joinToString("\n")
                                UpdateNote.progress(line)?.let { sayUpdate(it) }
                            }
                        },
                    )
                    val r = synchronized(RuntimeSync.LOCK) { installer.update() }
                    BugReport.append(installLog, if (r.promoted) "installed ${r.version}" else "${r.version}: ${r.detail}")
                    Result.success(r)
                } catch (e: Exception) {
                    BugReport.append(installLog, "failed: ${e.message ?: e.javaClass.simpleName}")
                    Result.failure(e)
                }
            }
            installing = false
            result.fold(
                onSuccess = { r ->
                    binding.progress.text = if (r.promoted) getString(R.string.install_done, r.version) else "${r.version}: ${r.detail}"
                    sayUpdate(UpdateNote.done(r.version, r.promoted, r.detail, BuildConfig.VERSION_NAME), finished = true)
                    if (r.promoted) {
                        RuntimeService.restart(this@MainActivity)
                        reloadDashboardOnNewRuntime()
                    }
                },
                onFailure = { e ->
                    binding.progress.text = getString(R.string.install_failed, e.message ?: e.javaClass.simpleName)
                    sayUpdate(UpdateNote.failed(e.message ?: e.javaClass.simpleName), finished = true)
                },
            )
            render(RuntimeService.state.value)
        }
    }

    companion object {
        /** A dashboard path to open (`/agent/<alias>`): the check-in notification's tap. */
        const val EXTRA_OPEN_PATH = "tech.enlightenedrepublic.caelza.OPEN_PATH"
        private const val UPDATE_PREFS = "app_update"
        private const val UPDATE_LAST_CHECK = "last_check"
        private const val UPDATE_DECLINED = "declined_tag"
        /** The Runtime whose dashboard the WebView last loaded. */
        private const val DASHBOARD_RUNTIME = "dashboard_runtime"
        /** A Mind archive a developer pushed into a debug build's files dir (`adb shell run-as`), installed instead of the release's. */
        private const val MIND_SIDELOAD = "caelza-mind-android-arm64.tar.gz"
        /** How long Turn on memory waits for the Mind's /health, in seconds. */
        private const val MIND_HEALTH_TRIES = 60
    }
}
