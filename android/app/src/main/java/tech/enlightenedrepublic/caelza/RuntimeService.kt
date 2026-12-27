package tech.enlightenedrepublic.caelza

import android.app.Notification
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.os.IBinder
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineExceptionHandler
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import tech.enlightenedrepublic.caelza.body.AndroidSensors
import tech.enlightenedrepublic.caelza.body.BodyHome
import tech.enlightenedrepublic.caelza.body.BodyServer
import tech.enlightenedrepublic.caelza.body.BodyShell
import tech.enlightenedrepublic.caelza.body.BodyTools
import tech.enlightenedrepublic.caelza.body.BodyVoice
import tech.enlightenedrepublic.caelza.body.ShizukuShell
import tech.enlightenedrepublic.caelza.checkin.CheckInNote
import tech.enlightenedrepublic.caelza.checkin.CheckInWatcher
import tech.enlightenedrepublic.caelza.guide.CaelCorpus
import tech.enlightenedrepublic.caelza.mind.MindPort
import tech.enlightenedrepublic.caelza.mind.MindProbe
import tech.enlightenedrepublic.caelza.mind.MindRuntime
import tech.enlightenedrepublic.caelza.mind.MindSetup
import tech.enlightenedrepublic.caelza.mind.MindTraits
import tech.enlightenedrepublic.caelza.runtime.CaelzaCli
import tech.enlightenedrepublic.caelza.model.LlamaRuntime
import tech.enlightenedrepublic.caelza.model.ModelServe
import tech.enlightenedrepublic.caelza.model.ModelStore
import tech.enlightenedrepublic.caelza.runtime.Bundled
import tech.enlightenedrepublic.caelza.runtime.CrashLoop
import tech.enlightenedrepublic.caelza.runtime.GatewayPairing
import tech.enlightenedrepublic.caelza.runtime.HttpFetch
import tech.enlightenedrepublic.caelza.runtime.ProcessProber
import tech.enlightenedrepublic.caelza.runtime.ReleaseInstaller
import tech.enlightenedrepublic.caelza.runtime.Gateway
import tech.enlightenedrepublic.caelza.runtime.RuntimeStore
import tech.enlightenedrepublic.caelza.update.RuntimeSync
import tech.enlightenedrepublic.caelza.logs.BugReport
import tech.enlightenedrepublic.caelza.world.TownWake
import tech.enlightenedrepublic.caelza.world.TownWatcher
import java.io.File
import java.util.concurrent.TimeUnit

/**
 * The Runtime (`caelza daemon`) as a foreground service, with the supervisor's
 * ladder (`caelza_body/supervisor.py`): run the `current` binary, restart it
 * when it exits, on a crash loop point `current` back at `last-good` and
 * restart, halt when last-good itself loops or when another Runtime already
 * holds the gateway port. The installer asks for a restart after a new
 * version probed ok.
 *
 * It also hosts the Body (M7b): the phone's device tools over Shizuku as an
 * MCP server on loopback (`BodyServer`), started before the daemon so the
 * Runtime's `body` MCP server is there when it connects, and wired into the
 * config (`RuntimeStore.ensureBodyWiring`) with the token the Body created.
 */
class RuntimeService : Service() {
    enum class Phase { STOPPED, STARTING, RUNNING, HALTED }

    data class RuntimeState(
        val phase: Phase = Phase.STOPPED,
        val version: String? = null,
        val detail: String = "",
    )

    data class BodyState(
        val serving: Boolean = false,
        val port: Int = RuntimeStore.BODY_PORT,
        val tools: Int = 0,
        val detail: String = "",
    )

    /** The local model server (M7d): what `serve.json` names, whether llama-server answers on its port. */
    data class ModelState(
        val configured: Boolean = false,
        val serving: Boolean = false,
        val model: String? = null,
        val detail: String = "",
    )

    /** The Mind inside the app (off unless the build allows it and the owner turned it on): whether the brain service answers on its port. */
    data class MindState(
        val enabled: Boolean = false,
        val serving: Boolean = false,
        val version: String? = null,
        val port: Int = MindRuntime.PORT,
        val detail: String = "",
    )

    /** Nothing launched here may take the process down: an escaped exception is logged, not thrown at Android. */
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO + CoroutineExceptionHandler { _, e -> Log.e(TAG, "unhandled in the service", e) })
    private lateinit var store: RuntimeStore
    private var job: Job? = null
    private var corpusJob: Job? = null
    private var process: Process? = null
    /** Bumped by every stop: a `supervise()` loop whose generation has passed stands down instead of touching the new daemon's state. */
    @Volatile private var generation = 0
    /** A daemon told to stop whose exit the next launch waits for, so the port is free before the new one binds. */
    @Volatile private var retiring: Process? = null
    @Volatile private var retiringModel: Process? = null
    private var bodyServer: BodyServer? = null
    private var modelJob: Job? = null
    private var modelProcess: Process? = null
    private val modelCrashes = CrashLoop(n = 3, windowMs = 10 * 60_000)
    private var mindJob: Job? = null
    private var mindProcess: Process? = null
    @Volatile private var retiringMind: Process? = null
    @Volatile private var mindStopping = false
    private val mindCrashes = CrashLoop(n = 3, windowMs = 10 * 60_000)
    private val crashes = CrashLoop()
    private var lastGoodLooping = false
    @Volatile private var stopping = false
    @Volatile private var modelStopping = false

    override fun onCreate() {
        super.onCreate()
        store = RuntimeStore(filesDir)
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        startForeground(NOTIFICATION_ID, notification(getString(R.string.runtime_notification_title)))
        when (intent?.action) {
            ACTION_STOP -> {
                rememberStartAtBoot(false)
                stopRuntime()
                stopModel()
                stopMind()
                stopBody()
                _state.value = RuntimeState(Phase.STOPPED)
                stopForeground(STOP_FOREGROUND_REMOVE)
                stopSelf()
            }
            ACTION_RESTART -> {
                rememberStartAtBoot(true)
                stopRuntime()
                crashes.reset()
                lastGoodLooping = false
                startBody()
                startModel()
                startMind()
                startRuntime()
            }
            else -> {
                rememberStartAtBoot(true)
                if (_state.value.phase == Phase.HALTED) {
                    // A Start after a halt is a fresh try: the exits that halted it must not count against it.
                    crashes.reset()
                    lastGoodLooping = false
                }
                startBody()
                startModel()
                startMind()
                if (job?.isActive != true) startRuntime()
            }
        }
        return START_STICKY
    }

    /** What BootReceiver reads after a reboot: the owner's last word, Start or Stop. */
    private fun rememberStartAtBoot(on: Boolean) {
        getSharedPreferences(BootReceiver.PREFS, MODE_PRIVATE).edit().putBoolean(BootReceiver.KEY_START_AT_BOOT, on).apply()
    }

    override fun onDestroy() {
        stopRuntime()
        stopModel()
        stopMind()
        stopBody()
        scope.cancel()
        super.onDestroy()
    }

    /**
     * The local model server (the first run's free door): when `serve.json`
     * names a model, run llama-server on it the way `serve.sh` does on Termux,
     * before the daemon, restarting it when it exits and giving up after three
     * exits in ten minutes. Nothing configured, or nothing installed, is a
     * status line; the daemon runs either way.
     */
    private fun startModel() {
        if (modelJob?.isActive == true) return
        val models = ModelStore(File(store.configDir, ModelStore.DIR))
        val serve = models.serve()
        if (serve == null) {
            _model.value = ModelState()
            return
        }
        val server = LlamaRuntime(filesDir).currentServer
        val model = File(models.dir, serve.model)
        if (server == null || !model.isFile) {
            _model.value = ModelState(
                configured = true, model = serve.model,
                detail = if (server == null) "llama-server is not installed" else "${serve.model} is missing",
            )
            return
        }
        modelStopping = false
        modelCrashes.reset()
        modelJob = scope.launch { superviseModel(server, model, serve) }
    }

    private suspend fun superviseModel(server: File, model: File, serve: ModelServe) {
        retiringModel?.let { old ->
            if (old.isAlive) old.waitFor(5, TimeUnit.SECONDS)
            retiringModel = null
        }
        while (!modelStopping) {
            _model.value = ModelState(configured = true, model = model.name, detail = "loading")
            val proc = try {
                launchModel(server, model, serve)
            } catch (e: Exception) {
                _model.value = ModelState(configured = true, model = model.name, detail = "could not start llama-server: ${e.message}")
                return
            }
            modelProcess = proc
            while (proc.isAlive && !Gateway.healthy(serve.port, 1_000)) delay(1_000)
            if (proc.isAlive) _model.value = ModelState(configured = true, serving = true, model = model.name, detail = "serving on :${serve.port}")
            val code = proc.waitFor()
            modelProcess = null
            if (modelStopping) return
            val now = System.currentTimeMillis()
            modelCrashes.recordExit(now)
            if (modelCrashes.tripped(now)) {
                _model.value = ModelState(configured = true, model = model.name, detail = "llama-server exited $code three times; see logs/llama-server.log")
                return
            }
            _model.value = ModelState(configured = true, model = model.name, detail = "exited $code; restarting")
            delay(RESTART_DELAY_MS)
        }
    }

    private fun launchModel(server: File, model: File, serve: ModelServe): Process {
        store.logsDir.mkdirs()
        val log = File(store.logsDir, "llama-server.log")
        if (log.length() > LOG_ROTATE_BYTES) log.renameTo(File(store.logsDir, "llama-server.log.prev"))
        val pb = ProcessBuilder(LlamaRuntime.command(server, model, serve))
            .directory(server.parentFile)
            .redirectErrorStream(true)
            .redirectOutput(ProcessBuilder.Redirect.appendTo(log))
        val env = pb.environment()
        env["HOME"] = filesDir.path
        env["TMPDIR"] = cacheDir.path
        env["LD_LIBRARY_PATH"] = server.parentFile?.path ?: ""
        return pb.start()
    }

    private fun stopModel() {
        modelStopping = true
        modelJob?.cancel()
        modelJob = null
        modelProcess?.let { proc ->
            retiringModel = proc
            reap(proc)
        }
        modelProcess = null
        _model.value = ModelState()
    }

    /**
     * The Mind inside the app: xanima-server, the brain service, run from the app's own files
     * beside the Runtime ([MindRuntime]). Off unless this build allows it (BuildConfig.MIND_ON_PHONE)
     * and the owner turned memory on on this phone; then it starts before the daemon and is kept
     * running ([superviseMind]). The daemon runs either way: without the Mind the Runtime's
     * `xanima` backend says the service is not answering.
     */
    private fun startMind() {
        if (!BuildConfig.MIND_ON_PHONE) return
        if (mindJob?.isActive == true) return
        val mind = MindRuntime(filesDir)
        val version = mind.currentVersion
        if (!mind.enabled || version == null) {
            _mind.value = MindState(enabled = mind.enabled, detail = if (mind.enabled) "the Mind is not installed" else "")
            return
        }
        mindStopping = false
        mindCrashes.reset()
        mindJob = scope.launch { superviseMind(mind, version) }
    }

    /**
     * Keep the Mind running for as long as the service does.
     *
     * - **Whose port.** The Mind's usual port can be held by something else on the phone (a Mind
     *   in Termux, another app's): that one answers `/health` and refuses this app's keys. The
     *   port is ours only when our own key is accepted there ([MindProbe]). Taken by a stranger,
     *   the Mind moves to a free port and writes where it is for the Runtime ([MindRuntime.publishUrl]);
     *   taken by a Mind of ours that outlived a restart of the app, that one is used until it goes.
     * - **Its keys.** Before every start the agents' keys are made sure of ([MindSetup.mintTokens]):
     *   a new agent gets one, and an agent whose key could only read gets one that can write.
     * - **When it exits.** It is started again. Three exits in ten minutes is a pause of a few
     *   minutes, not the end: whatever was in the way may be gone by then.
     */
    private suspend fun superviseMind(mind: MindRuntime, version: String) {
        retiringMind?.let { old ->
            if (old.isAlive) old.waitFor(5, TimeUnit.SECONDS)
            retiringMind = null
        }
        while (!mindStopping) {
            try {
                MindSetup(mind, HttpFetch(), cacheDir).mintTokens(version, MindSetup.agentsIn(store.configDir))
            } catch (e: Exception) {
                Log.w(TAG, "the Mind's keys were not checked: ${e.message}")
            }
            val key = mind.tokens()["main"] ?: mind.tokens().values.firstOrNull()
            val choice = MindPort.choose(
                saved = mind.port,
                taken = { MindPort.taken(it) },
                ours = { key != null && MindProbe.accepts(it, key) },
                free = { MindPort.free() },
            )
            if (choice.moved) {
                Log.w(TAG, "port ${mind.port} is held by something that is not this app's Mind; the Mind moves to ${choice.port}")
                BugReport.append(File(store.logsDir, BugReport.INSTALL_LOG), "the Mind's port ${mind.port} is taken by another app; using ${choice.port}")
            }
            mind.port = choice.port
            mind.publishUrl(choice.port)
            if (choice.adopt) {
                _mind.value = MindState(enabled = true, serving = true, version = version, port = choice.port, detail = "serving on :${choice.port} (already running)")
                while (!mindStopping && key != null && MindProbe.accepts(choice.port, key)) delay(MIND_ADOPTED_POLL_MS)
                continue
            }
            _mind.value = MindState(enabled = true, version = version, port = choice.port, detail = "starting")
            val proc = try {
                launchMind(mind, version, choice.port)
            } catch (e: Exception) {
                _mind.value = MindState(enabled = true, version = version, port = choice.port, detail = "could not start the Mind: ${e.message}")
                delay(MIND_COOLDOWN_MS)
                continue
            }
            mindProcess = proc
            // Up means ours: our own key is accepted, not merely that something answers.
            while (proc.isAlive && !(if (key != null) MindProbe.accepts(choice.port, key, 1_500) else Gateway.healthy(choice.port, 1_000))) delay(1_000)
            if (proc.isAlive) _mind.value = MindState(enabled = true, serving = true, version = version, port = choice.port, detail = "serving on :${choice.port}")
            val code = proc.waitFor()
            mindProcess = null
            if (mindStopping) return
            val now = System.currentTimeMillis()
            mindCrashes.recordExit(now)
            if (mindCrashes.tripped(now)) {
                _mind.value = MindState(enabled = true, version = version, port = choice.port, detail = "the Mind exited $code three times; trying again in ${MIND_COOLDOWN_MS / 60_000} minutes (logs/$MIND_LOG)")
                delay(MIND_COOLDOWN_MS)
                mindCrashes.reset()
                continue
            }
            _mind.value = MindState(enabled = true, version = version, port = choice.port, detail = "exited $code; restarting")
            delay(RESTART_DELAY_MS)
        }
    }

    private fun launchMind(mind: MindRuntime, version: String, port: Int): Process {
        store.logsDir.mkdirs()
        val log = File(store.logsDir, MIND_LOG)
        if (log.length() > LOG_ROTATE_BYTES) log.renameTo(File(store.logsDir, "$MIND_LOG.prev"))
        val pb = ProcessBuilder(mind.serveCommand(version, port))
            .directory(mind.dir(version))
            .redirectErrorStream(true)
            .redirectOutput(ProcessBuilder.Redirect.appendTo(log))
        pb.environment().putAll(mind.environment(version, cacheDir))
        return pb.start()
    }

    /**
     * The agents' personalities as their traits in the Mind ([MindTraits]), once the gateway
     * answers: the inner life follows who the agent is. The Mind reads its config when it starts,
     * so when something new was written the Mind is started again, once.
     */
    private suspend fun syncMindTraits() {
        if (!BuildConfig.MIND_ON_PHONE || !MindRuntime(filesDir).enabled) return
        val port = Gateway.port(store.configDir)
        repeat(CORPUS_HEALTH_TRIES) {
            if (stopping) return
            if (Gateway.healthy(port)) {
                val token = when (val paired = GatewayPairing.forStore(store).ensureToken(port)) {
                    is GatewayPairing.Outcome.Paired -> paired.token
                    is GatewayPairing.Outcome.Off -> null
                    is GatewayPairing.Outcome.Failed -> return
                }
                val result = MindTraits().sync(port, token)
                Log.i(TAG, "the Mind's traits: ${result.detail}")
                if (result.written) {
                    BugReport.append(File(store.logsDir, BugReport.INSTALL_LOG), "${result.detail}; restarting the Mind so it reads them")
                    android.os.Handler(android.os.Looper.getMainLooper()).post {
                        if (!stopping) {
                            stopMind()
                            startMind()
                        }
                    }
                }
                return
            }
            delay(1_000)
        }
    }

    private fun stopMind() {
        mindStopping = true
        mindJob?.cancel()
        mindJob = null
        mindProcess?.let { proc ->
            retiringMind = proc
            reap(proc)
        }
        mindProcess = null
        _mind.value = MindState()
    }

    /**
     * The daemon reads its memory backend when it starts: give a Mind that is on its way up a
     * moment to answer first, so the first turn after a boot already has its memory.
     */
    private suspend fun awaitMind() {
        if (mindJob?.isActive != true) return
        repeat(MIND_WAIT_TRIES) {
            if (stopping || _mind.value.serving || mindJob?.isActive != true) return
            delay(500)
        }
    }

    /**
     * Ask a process to stop and, off the main thread, force it after a grace period. The
     * callers run on the main thread (onStartCommand, onDestroy), which must not sit in
     * `waitFor` while llama-server unmaps a 4 GB model; the next launch waits instead.
     */
    private fun reap(proc: Process) {
        proc.destroy()
        Thread {
            if (!proc.waitFor(5, TimeUnit.SECONDS)) proc.destroyForcibly()
        }.apply { isDaemon = true; name = "caelza-reap" }.start()
    }

    /**
     * Serve the Body on loopback and make sure the Runtime's config names it.
     * A port something else holds (a Termux Body on the same phone) is a
     * status line, not a crash: the Runtime then talks to that Body.
     */
    private fun startBody() {
        if (bodyServer?.isRunning == true) return
        val token: String
        try {
            val home = BodyHome(File(filesDir, BodyHome.DIR_NAME))
            home.prune()
            token = home.token()
            val voice = BodyVoice(store.configDir, port = { Gateway.port(store.configDir) }, token = ::gatewayToken)
            val tools = BodyTools(BodyShell(ShizukuShell()), home, AndroidSensors(applicationContext), voice = voice)
            val server = BodyServer(tools, token, log = { Log.w(TAG, it) })
            server.start()
            bodyServer = server
            _body.value = BodyState(serving = true, port = server.port, tools = tools.tools.size)
        } catch (e: Exception) {
            // The port held by another Body (Termux on the same phone): the Runtime keeps that
            // Body's own wiring; writing this app's token into the config would point it at a
            // server that answers 401 to it.
            Log.w(TAG, "Body not serving", e)
            _body.value = BodyState(detail = "not serving: ${e.message ?: e.javaClass.simpleName}")
            return
        }
        try {
            store.ensureBodyWiring(token)
        } catch (e: Exception) {
            Log.w(TAG, "Body wiring not written", e)
        }
    }

    private fun stopBody() {
        bodyServer?.stop()
        bodyServer = null
        _body.value = BodyState()
    }

    /**
     * The app's own paired token, for the Body to fetch the agent's ElevenLabs voice from the
     * gateway (BodyVoice): "" when the gateway needs none, null when there is none to be had
     * (the Body then speaks in the phone's own voice and says so).
     */
    private fun gatewayToken(): String? =
        when (val paired = GatewayPairing.forStore(store).ensureToken(Gateway.port(store.configDir))) {
            is GatewayPairing.Outcome.Paired -> paired.token
            is GatewayPairing.Outcome.Off -> ""
            is GatewayPairing.Outcome.Failed -> {
                Log.w(TAG, "gateway pairing for the Body's voice: ${paired.detail}")
                null
            }
        }

    /** The town woke the agent (vision M10, slice 5): the gateway's last-wake file, watched while the Runtime runs, becomes a notification. */
    private var townWatcher: TownWatcher? = null

    private fun startTownWatcher() {
        if (townWatcher != null) return
        townWatcher = try {
            TownWatcher(this, store.configDir) { wake -> notifyTownWake(wake) }.also { it.start() }
        } catch (e: Exception) {
            Log.w(TAG, "the town watcher did not start", e)
            null
        }
    }

    private fun stopTownWatcher() {
        townWatcher?.stop()
        townWatcher = null
        checkInWatcher?.stop()
        checkInWatcher = null
    }

    /**
     * An agent wrote its person on its own (check-ins, the Runtime's check_in.rs): each new
     * message in check-in/outbox.jsonl becomes a notification; tapping it opens that agent's chat.
     */
    private var checkInWatcher: CheckInWatcher? = null

    private fun startCheckInWatcher() {
        if (checkInWatcher != null) return
        checkInWatcher = try {
            CheckInWatcher(this, store.configDir) { note -> notifyCheckIn(note) }.also { it.start() }
        } catch (e: Exception) {
            Log.w(TAG, "the check-in watcher did not start", e)
            null
        }
    }

    private fun notifyCheckIn(note: CheckInNote) {
        val intent = Intent(this, MainActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP)
        note.chatPath()?.let { intent.putExtra(MainActivity.EXTRA_OPEN_PATH, it) }
        // One pending intent per agent, so each notification opens its own agent's chat.
        val open = PendingIntent.getActivity(
            this, CHECK_IN_NOTIFICATION_BASE + (note.agent.hashCode() and 0xffff), intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val notification = NotificationCompat.Builder(this, MESSAGES_CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_launcher_monochrome)
            .setContentTitle(note.title(getString(R.string.town_your_agent)))
            .setContentText(note.text)
            .setStyle(NotificationCompat.BigTextStyle().bigText(note.text))
            .setCategory(NotificationCompat.CATEGORY_MESSAGE)
            .setContentIntent(open)
            .setAutoCancel(true)
            .build()
        try {
            NotificationManagerCompat.from(this).notify(CHECK_IN_NOTIFICATION_BASE + (note.agent.hashCode() and 0xffff), notification)
        } catch (_: SecurityException) {
            // Notifications denied: the message still waits above the agent's chat.
        }
    }

    private fun notifyTownWake(wake: TownWake) {
        val open = PendingIntent.getActivity(
            this, 1, Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val who = wake.name.ifBlank { getString(R.string.town_your_agent) }
        val notification = NotificationCompat.Builder(this, TOWN_CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_launcher_monochrome)
            .setContentTitle(getString(R.string.town_woke_title, who))
            .setContentText(wake.reason)
            .setStyle(NotificationCompat.BigTextStyle().bigText("${wake.reason}\n${wake.outcome()}"))
            .setContentIntent(open)
            .setAutoCancel(true)
            .build()
        try {
            NotificationManagerCompat.from(this).notify(TOWN_NOTIFICATION_ID, notification)
        } catch (_: SecurityException) {
            // Notifications denied: Home's Town tile and the Connect card still show the wake.
        }
    }

    private fun startRuntime() {
        stopping = false
        startTownWatcher()
        startCheckInWatcher()
        job = scope.launch {
            try {
                supervise()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                // A full disk, a pointer that cannot be written: the ladder stops with a word
                // (the Python supervisor's try/except around the guard), the process stays up.
                Log.e(TAG, "supervisor stopped", e)
                halt("supervisor error: ${e.message ?: e.javaClass.simpleName}")
            }
        }
    }

    private fun stopRuntime() {
        stopping = true
        stopTownWatcher()
        generation++
        job?.cancel()
        job = null
        corpusJob?.cancel()
        corpusJob = null
        process?.let { proc ->
            retiring = proc
            reap(proc)
        }
        process = null
    }

    private suspend fun supervise() {
        // The daemon told to stop just before this one starts: let it release the port first.
        retiring?.let { old ->
            if (old.isAlive) old.waitFor(5, TimeUnit.SECONDS)
            retiring = null
        }
        val myGeneration = generation
        installBundledRuntime()
        catchUpWithTheApp()
        awaitMind()
        while (!stopping && myGeneration == generation) {
            val binary = store.currentBinary
            if (binary == null) {
                halt(getString(R.string.status_not_installed))
                return
            }
            store.ensureConfig()
            val version = store.current
            _state.value = RuntimeState(Phase.STARTING, version)
            val proc = try {
                launchDaemon(binary)
            } catch (e: Exception) {
                recordCrash("could not start $version: ${e.message}")
                if (_state.value.phase == Phase.HALTED) return
                delay(RESTART_DELAY_MS)
                continue
            }
            process = proc
            _state.value = RuntimeState(Phase.RUNNING, version)
            updateNotification(getString(R.string.status_running, version ?: ""))
            refreshCaelPersona()
            corpusJob?.cancel()
            corpusJob = scope.launch { loadCaelCorpus() }
            scope.launch { syncMindTraits() }
            scope.launch { promoteWhenStable(proc, version, myGeneration) }
            val code = withContextWait(proc)
            // A stop that happened while this waited has moved on: only this run's handle is ours to clear.
            if (process === proc) process = null
            if (stopping || myGeneration != generation) return
            recordCrash("$version exited $code")
            if (_state.value.phase == Phase.HALTED) return
            delay(RESTART_DELAY_MS)
        }
    }

    /** The bundled Runtime was looked at (and installed, or not) by this process already. */
    @Volatile private var bundledChecked = false

    /**
     * A test build made from a branch has no release to take its Runtime from, so it carries one
     * (`assets/bundled`, [Bundled]). Before the daemon starts, that Runtime replaces the installed
     * one when it is another build of the same or an older release, through the guard's pipeline:
     * its sha256 checked, a probe on a copy of the config, `last-good` kept. A released app
     * carries nothing and this does nothing. The agent, its workspaces and the config are not touched.
     */
    private fun installBundledRuntime() {
        if (bundledChecked) return
        bundledChecked = true
        val names = try {
            assets.list(Bundled.DIR)?.toList().orEmpty()
        } catch (_: Exception) {
            emptyList()
        }
        val name = Bundled.runtimeAsset(names) ?: return
        val version = Bundled.runtimeVersion(name) ?: return
        if (!Bundled.shouldInstall(version, store.current.takeIf { store.currentBinary != null })) return
        _state.value = RuntimeState(Phase.STARTING, store.current, getString(R.string.status_catching_up, version))
        updateNotification(getString(R.string.status_catching_up, version))
        val installLog = File(store.logsDir, BugReport.INSTALL_LOG)
        val dir = File(cacheDir, "bundled-runtime")
        try {
            synchronized(RuntimeSync.LOCK) {
                BugReport.append(installLog, "== this build carries the Runtime $version: installing it over ${store.current ?: "nothing"}")
                val archive = Bundled.extract(name, names, { assets.open(it) }, dir)
                val r = ReleaseInstaller(store, prober = ProcessProber(home = filesDir), log = { BugReport.append(installLog, it) }).update(archive = archive)
                BugReport.append(installLog, if (r.promoted) "installed ${r.version}" else "${r.version}: ${r.detail}")
            }
        } catch (e: Exception) {
            Log.w(TAG, "could not install the bundled Runtime $version: ${e.message}")
            BugReport.append(installLog, "failed: ${e.message ?: e.javaClass.simpleName}; ${store.current ?: "nothing"} starts")
        } finally {
            dir.deleteRecursively()
        }
    }

    /** The app version this service already brought the Runtime up to (or tried to): once per version per process. */
    @Volatile private var caughtUpFor: String? = null

    /**
     * A new APK replaces the app but not `files/runtime/<version>`: the old engine, and the old
     * screens it serves, would keep running. Before the daemon starts, a Runtime older than the
     * app is brought up to the app's own release (RuntimeSync), through the guard's pipeline: a
     * download checked against its sha256 and a probe on a copy of the config. Offline, or a
     * release that does not hold, and the Runtime that is installed starts as before. The agent,
     * its workspaces and the config are not touched.
     */
    private fun catchUpWithTheApp() {
        val app = BuildConfig.VERSION_NAME
        if (caughtUpFor == app || store.currentBinary == null) return
        val want = RuntimeSync.wanted(app, store.current) ?: return
        caughtUpFor = app
        _state.value = RuntimeState(Phase.STARTING, store.current, getString(R.string.status_catching_up, want))
        updateNotification(getString(R.string.status_catching_up, want))
        val installLog = File(store.logsDir, BugReport.INSTALL_LOG)
        try {
            synchronized(RuntimeSync.LOCK) {
                // The shell's Update may have done it while this waited.
                if (RuntimeSync.wanted(app, store.current) == null) return
                BugReport.append(installLog, "== the app is $app: bringing the Runtime ${store.current} up to it")
                val r = ReleaseInstaller(store, prober = ProcessProber(home = filesDir), log = { BugReport.append(installLog, it) }).update(tag = want)
                BugReport.append(installLog, if (r.promoted) "installed ${r.version}" else "${r.version}: ${r.detail}")
            }
        } catch (e: Exception) {
            Log.w(TAG, "could not bring the Runtime up to $app: ${e.message}")
            BugReport.append(installLog, "failed: ${e.message ?: e.javaClass.simpleName}; ${store.current} starts")
        }
    }

    /**
     * The supervisor's rule (`caelza_body/supervisor.py` RUNTIME_STABLE_AFTER): a version that
     * has run for ten minutes and still answers /health becomes `last-good`, so a later crash
     * loop rolls back to it and not to the first version ever installed.
     */
    private suspend fun promoteWhenStable(proc: Process, version: String?, gen: Int) {
        delay(STABLE_AFTER_MS)
        if (version == null || stopping || gen != generation || !proc.isAlive) return
        if (store.current != version || store.lastGood == version) return
        if (!Gateway.healthy(Gateway.port(store.configDir))) return
        try {
            store.promote(version)
            Log.i(TAG, "$version held for ${STABLE_AFTER_MS / 60_000} minutes: now last-good")
        } catch (e: Exception) {
            Log.w(TAG, "could not promote $version to last-good", e)
        }
    }

    /**
     * Cael's own files (SOUL.md, IDENTITY.md, AGENTS.md...) from this version's texts, when they
     * are still ours: an update reaches a Cael an earlier first run made (CaelzaCli.writeCaelPersona
     * leaves a file the owner rewrote alone). Nothing happens before the first run has made him.
     */
    private fun refreshCaelPersona() {
        if (!File(store.configDir, "agents/cael").isDirectory) return
        try {
            CaelzaCli.writeCaelPersona(store.configDir, assets.open(CaelzaCli.SOUL_ASSET).bufferedReader().readText())
        } catch (e: Exception) {
            Log.w(TAG, "Cael's files not refreshed", e)
        }
    }

    /**
     * Cael's manual into his memory once the gateway answers: the bundled corpus, one upsert
     * per chunk, remembered by fingerprint so each version goes in once (CaelCorpus). Before
     * the first run has created agents.cael the gateway says so and the next start tries again.
     */
    private suspend fun loadCaelCorpus() {
        val port = Gateway.port(store.configDir)
        repeat(CORPUS_HEALTH_TRIES) {
            if (stopping) return
            if (Gateway.healthy(port)) {
                val token = when (val paired = GatewayPairing.forStore(store).ensureToken(port)) {
                    is GatewayPairing.Outcome.Paired -> paired.token
                    is GatewayPairing.Outcome.Off -> null
                    is GatewayPairing.Outcome.Failed -> {
                        Log.w(TAG, "gateway pairing: ${paired.detail}")
                        return
                    }
                }
                val result = try {
                    val jsonl = assets.open(CaelCorpus.ASSET).bufferedReader().readText()
                    CaelCorpus(store.configDir).load(jsonl, port, token)
                } catch (e: Exception) {
                    Log.w(TAG, "Cael's corpus not loaded", e)
                    return
                }
                if (!result.skipped) Log.i(TAG, "Cael's corpus: ${result.detail}")
                return
            }
            delay(1_000)
        }
    }

    private suspend fun withContextWait(proc: Process): Int {
        // waitFor blocks this IO thread; cancellation destroys the process from stopRuntime().
        return proc.waitFor()
    }

    private fun recordCrash(reason: String) {
        val now = System.currentTimeMillis()
        crashes.recordExit(now)
        if (!crashes.tripped(now)) {
            _state.update { it.copy(phase = Phase.STARTING, detail = reason) }
            return
        }
        val port = Gateway.port(store.configDir)
        if (Gateway.healthy(port)) {
            halt("another Runtime already serves the gateway on port $port; not rolling back")
            return
        }
        if (lastGoodLooping) {
            halt(getString(R.string.status_halted))
            return
        }
        val rolled = store.rollback()
        crashes.reset()
        lastGoodLooping = true
        _state.update {
            it.copy(phase = Phase.STARTING, detail = if (rolled != null) "crash loop: rolled back to last-good $rolled" else "crash loop, no other last-good; one more try")
        }
    }

    private fun halt(reason: String) {
        _state.value = RuntimeState(Phase.HALTED, store.current, reason)
        updateNotification(getString(R.string.runtime_notification_stopped) + ": " + reason)
    }

    private fun launchDaemon(binary: File): Process {
        store.logsDir.mkdirs()
        val log = File(store.logsDir, "daemon.log")
        if (log.length() > LOG_ROTATE_BYTES) log.renameTo(File(store.logsDir, "daemon.log.prev"))
        val pb = ProcessBuilder(binary.path, "daemon")
            .directory(filesDir)
            .redirectErrorStream(true)
            .redirectOutput(ProcessBuilder.Redirect.appendTo(log))
        val env = pb.environment()
        env["HOME"] = filesDir.path
        env["TMPDIR"] = cacheDir.path
        env["CAELZA_SUPERVISED"] = "1"
        // The gateway's /api/update: inside the app, the app's Update is the way (api_update.rs).
        env["CAELZA_APP"] = "android"
        env["TERM"] = "dumb"
        return pb.start()
    }

    private fun notification(text: String): Notification {
        val open = PendingIntent.getActivity(
            this, 0, Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_launcher_monochrome)
            .setContentTitle(getString(R.string.app_name))
            .setContentText(text)
            .setContentIntent(open)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .build()
    }

    private fun updateNotification(text: String) {
        try {
            NotificationManagerCompat.from(this).notify(NOTIFICATION_ID, notification(text))
        } catch (_: SecurityException) {
            // Notifications denied: the status strip still shows the state.
        }
    }

    companion object {
        private const val TAG = "caelza"
        /** How long the corpus loader waits for `/health` after the daemon starts, in seconds. */
        private const val CORPUS_HEALTH_TRIES = 90
        const val CHANNEL_ID = "runtime"
        const val NOTIFICATION_ID = 1
        /** Ether Hollow woke the agent: its own channel, so the owner can mute it apart from the Runtime's. */
        const val TOWN_CHANNEL_ID = "town"
        const val TOWN_NOTIFICATION_ID = 2
        /** An agent's own message to its person (check-ins): its own channel, on by default. */
        const val MESSAGES_CHANNEL_ID = "messages"
        /** Check-in notifications are this plus a number per agent, so each agent keeps its newest. */
        const val CHECK_IN_NOTIFICATION_BASE = 0x10000
        const val ACTION_START = "tech.enlightenedrepublic.caelza.START"
        const val ACTION_STOP = "tech.enlightenedrepublic.caelza.STOP"
        const val ACTION_RESTART = "tech.enlightenedrepublic.caelza.RESTART"
        const val RESTART_DELAY_MS = 2_000L
        /** How long a version has to hold before it becomes `last-good` (the supervisor's RUNTIME_STABLE_AFTER, 600 s). */
        const val STABLE_AFTER_MS = 10 * 60_000L
        const val LOG_ROTATE_BYTES = 5L * 1024 * 1024
        /** The Mind's log, beside daemon.log and llama-server.log. */
        const val MIND_LOG = "mind.log"
        /** How long the daemon's start waits for a starting Mind to answer, in half seconds. */
        private const val MIND_WAIT_TRIES = 40
        /** After three exits in ten minutes the Mind is tried again after this long. */
        const val MIND_COOLDOWN_MS = 3 * 60_000L
        /** How often a Mind of ours that was already running is looked at. */
        private const val MIND_ADOPTED_POLL_MS = 5_000L

        private val _state = MutableStateFlow(RuntimeState())
        val state: StateFlow<RuntimeState> = _state
        private val _body = MutableStateFlow(BodyState())
        val body: StateFlow<BodyState> = _body
        private val _model = MutableStateFlow(ModelState())
        val model: StateFlow<ModelState> = _model
        private val _mind = MutableStateFlow(MindState())
        val mind: StateFlow<MindState> = _mind

        fun start(context: Context) = send(context, ACTION_START)
        fun stop(context: Context) = send(context, ACTION_STOP)
        fun restart(context: Context) = send(context, ACTION_RESTART)

        private fun send(context: Context, action: String) {
            val intent = Intent(context, RuntimeService::class.java).setAction(action)
            ContextCompat.startForegroundService(context, intent)
        }
    }
}
