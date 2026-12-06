package com.todopia.app.wiring

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.net.ConnectivityManager
import android.net.Network
import android.os.Handler
import android.os.Looper
import android.view.Choreographer
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.mutableStateOf
import androidx.core.content.ContextCompat
import androidx.core.content.edit
import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.ProcessLifecycleOwner
import androidx.sqlite.driver.AndroidSQLiteDriver
import com.todopia.appmands.Closed
import com.todopia.appmands.CommandEnvironment
import com.todopia.appmands.Detached
import com.todopia.appmands.RunOutcome
import com.todopia.appmands.Runner
import com.todopia.appmands.SettingsCommands
import com.todopia.appmands.Subject
import com.todopia.appmands.TaskCloseCommands
import com.todopia.appmands.TaskCreate
import com.todopia.appmands.TaskDeleteRepeat
import com.todopia.appmands.TaskEditCommands
import com.todopia.appmands.TaskSchedule
import com.todopia.appmands.TaskScheduleCommands
import com.todopia.appponents.PlannerSnapshot
import com.todopia.auth.StoredAccount
import com.todopia.core.Clock
import com.todopia.core.Faults
import com.todopia.core.Ids
import com.todopia.feature.appwidget.WidgetUpdater
import com.todopia.feature.capture.Capture
import com.todopia.feature.capture.CaptureEntry
import com.todopia.feature.reminders.Reminders
import com.todopia.model.repeat.DeleteScope
import com.todopia.model.schedule.Schedule
import com.todopia.model.settings.ThemeScheme
import com.todopia.model.settings.preferences
import com.todopia.model.store.StorePlannerReader
import com.todopia.model.task.isClosed
import com.todopia.sync.Access
import com.todopia.sync.Engine
import com.todopia.sync.EngineConfig
import com.todopia.sync.OkHttpNetwork
import com.todopia.sync.Persistence
import com.todopia.sync.SqlitePersistence
import com.todopia.sync.SyncStatus
import com.todopia.sync.accessOf
import com.todopia.ui.theme.ThemeId
import com.todopia.ui.theme.ThemeScheme as UiScheme
import java.time.Instant
import java.time.ZoneId
import java.util.Locale
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * One signed-in account's planner: the engine (the store), the model's view of it, and the snapshot screens read.
 * Main thread only. Created by [AppGraph] when an account signs in; closed on sign-out or account switch.
 */
class PlannerSession(private val graph: AppGraph, account: StoredAccount, store: Persistence = persistence(graph.app)) {
    @Volatile
    var account: StoredAccount = account
        private set

    val engine: Engine = Engine(
        config = EngineConfig(graph.serverUrl, account.workspaceId, account.userId) { this.account.token },
        persistence = store,
        network = OkHttpNetwork.create(graph.okHttp),
        main = Dispatchers.Main.immediate,
        io = Dispatchers.IO
    )

    val reader = StorePlannerReader(engine)

    /**
     * The Tasks screen's "hide scheduled" (a device view state the shell keeps): the sidebar's order commands
     * (`task.move`'s drop index, Move up / down, Make subtask) count the rows that screen shows, so they must hide what it
     * hides. Main thread.
     */
    var hideScheduled: Boolean = true

    /** Every data change goes through it (apps/android/AGENTS.md invariant 3); one command = one undo step. */
    val runner = Runner(
        sink = engine::mutate,
        reader = { reader },
        rejections = engine::addRejectListener,
        clock = Clock.System,
        environment = {
            CommandEnvironment(
                zone = ZoneId.systemDefault(),
                locale = Locale.getDefault(),
                themeScheme = { id ->
                    when (ThemeId.byId(id)?.scheme) {
                        UiScheme.Light -> ThemeScheme.LIGHT
                        UiScheme.Dark -> ThemeScheme.DARK
                        null -> null
                    }
                },
                hideScheduled = hideScheduled
            )
        },
        access = ::currentAccess
    )

    /**
     * What the account may do (billing spec §5.4), as the shell shows it: re-read on every store change (a new entitlement
     * row), at the instant access ends ([AccessEndTimer]), each minute and when the app comes to the foreground. The runner
     * reads [currentAccess] itself on every run; the strip and the editor read this.
     */
    val access: MutableState<Access> = mutableStateOf(currentAccess())

    /** Lock-screen captures waiting in the queue because editing is paused (the strip's "N captures are saved"). */
    val heldCaptures: MutableState<Int> = mutableStateOf(0)

    /** What the account may do at this instant, from the store's entitlement row (none: it can edit). */
    fun currentAccess(): Access = accessOf(engine.entitlement(), Instant.now())

    /** Lock-screen captures become Inbox tasks with the id they were given at capture; held while editing is paused. */
    private val captureIntake = CaptureIntake(
        ready = { !closed && engine.isHydrated },
        canEdit = { currentAccess().canEdit },
        has = { reader.tasks.containsKey(it) },
        create = { e -> runner.run(TaskEditCommands.create, TaskCreate(title = e.title, id = e.id)) }
    )

    private val locale: Locale get() = Locale.getDefault()

    /** The store's revision the last snapshot was made at. */
    private var publishedRevision = -1L

    /** What every screen reads; republished at most once per frame after a store change, each minute, on a zone change. */
    val snapshot: MutableState<PlannerSnapshot> = mutableStateOf(makeSnapshot())

    private val main = Handler(Looper.getMainLooper())

    /** The exact check at the end of access (the minute ticker would lag it by up to a minute). */
    private val accessEnd = AccessEndTimer(
        clock = Instant::now,
        schedule = { ms, block ->
            val r = Runnable { block() }
            main.postDelayed(r, ms)
            ({ main.removeCallbacks(r) })
        },
        onEnd = { checkAccess() }
    )
    private var framePosted = false
    private val frameCallback = Choreographer.FrameCallback {
        framePosted = false
        snapshot.value = makeSnapshot()
    }
    private val readerSubscription = reader.addListener {
        schedulePublish()
        scheduleWidgetUpdate()
        checkAccess()
    }
    private val hydrated = CompletableDeferred<Unit>()

    /** True once the store holds the device's rows: the shell is shown only then (a command needs a hydrated store). */
    val ready: MutableState<Boolean> = mutableStateOf(false)

    private val widgetUpdate = Runnable {
        WidgetUpdater.requestUpdate(graph.app)
        Reminders.reschedule(graph.app)
        // Made while the app is not on screen (a widget, a notification, the capture window): push it in a short job.
        if (engine.pending.value > 0 && !isForeground()) SyncPushJob.schedule(graph.app)
    }
    private val systemChanges = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            publishNow()
            if (intent.action == Intent.ACTION_TIMEZONE_CHANGED) syncReminderZone()
        }
    }
    private var minuteTicker: Job? = null
    private var statusWatcher: Job? = null
    private var closed = false

    private val lifecycleObserver = object : DefaultLifecycleObserver {
        override fun onStart(owner: LifecycleOwner) {
            engine.setForeground(true)
            // The minute ticker and the store's changes keep the snapshot current in the background too: a new one
            // here only when the minute, the zone, the locale or the store moved (each one recomposes every screen).
            if (isStale()) publishNow()
            // A timer of the main looper does not run while the phone sleeps: the end may have passed meanwhile.
            checkAccess()
        }

        override fun onStop(owner: LifecycleOwner) {
            engine.setForeground(false)
            graph.mainScope.launch { engine.flush() }
        }
    }

    private var defaultNetwork: Network? = null

    private val networkCallback = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(network: Network) {
            main.post {
                if (closed) return@post
                val previous = defaultNetwork
                defaultNetwork = network
                engine.onConnectivity(true)
                // Wi-Fi to cellular may come as a new default without a loss: restart the link at once.
                if (previous != null && previous != network) engine.onNetworkChanged()
            }
        }

        override fun onLost(network: Network) {
            main.post {
                if (closed) return@post
                if (defaultNetwork == network) defaultNetwork = null
                engine.onConnectivity(false)
            }
        }
    }

    fun open() {
        graph.mainScope.launch {
            val loaded = Faults.guard("session.hydrate", { false }) {
                engine.hydrate()
                true
            }
            if (!loaded) {
                // An unreadable database: the server is the authority — drop it and bootstrap again.
                graph.recreateSession(this@PlannerSession)
                return@launch
            }
            hydrated.complete(Unit)
            if (closed) return@launch
            traced(Sections.SESSION_READY) {
                ready.value = true
                publishNow()
                checkAccess()
            }
            afterFirstFrame {
                if (closed) return@afterFirstFrame
                traced(Sections.SESSION_START) {
                    // A process a receiver started never reaches STARTED: tell the transport so it pauses when idle.
                    engine.setForeground(isForeground())
                    engine.start()
                    WidgetUpdater.requestUpdate(graph.app)
                    Reminders.reschedule(graph.app)
                    Capture.install(::takeCaptured)
                    Capture.drain(graph.app)
                    if (!access.value.canEdit) countHeldCaptures()
                }
            }
        }
        ProcessLifecycleOwner.get().lifecycle.addObserver(lifecycleObserver)
        connectivity()?.registerDefaultNetworkCallback(networkCallback)
        minuteTicker = graph.mainScope.launch {
            while (true) {
                val now = System.currentTimeMillis()
                delay(MINUTE_MS - now % MINUTE_MS + 50)
                publishNow()
                checkAccess()
            }
        }
        statusWatcher = graph.mainScope.launch {
            engine.status.collect {
                if (it == SyncStatus.SessionLost) graph.account.onSessionLost()
                if (it == SyncStatus.Synced) syncReminderZone()
            }
        }
        ContextCompat.registerReceiver(
            graph.app,
            systemChanges,
            IntentFilter().apply {
                addAction(Intent.ACTION_TIMEZONE_CHANGED)
                addAction(Intent.ACTION_LOCALE_CHANGED)
                addAction(Intent.ACTION_TIME_CHANGED)
            },
            ContextCompat.RECEIVER_NOT_EXPORTED
        )
    }

    /**
     * Runs [block] on the main thread once the frame after now has been drawn, when the app is on screen: the shell's
     * first frame (composed as soon as [ready] turns true) is then not held back by work nobody sees (the link, the
     * widgets' and the alarms' IPC, the capture drain), which runs while the render thread draws it. Off screen (a
     * receiver's process, the display off: no frames come) it runs at once; a frame that never comes is covered by a
     * fallback delay. Runs once.
     */
    private fun afterFirstFrame(block: () -> Unit) {
        if (!isForeground()) {
            block()
            return
        }
        var done = false
        val once = Runnable {
            if (!done) {
                done = true
                block()
            }
        }
        Choreographer.getInstance().postFrameCallback { main.post(once) }
        main.postDelayed(once, FIRST_FRAME_FALLBACK_MS)
    }

    private fun isForeground(): Boolean =
        ProcessLifecycleOwner.get().lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED)

    /**
     * All-day reminders fire on the user's zone (ADR 0018): the device writes its zone to `user_settings.timezone` when
     * it has reminders and the stored zone differs, as a notifying browser does (spec §11).
     */
    fun syncReminderZone() {
        if (closed || !engine.isHydrated) return
        val settings = engine.settings ?: return
        val zone = ZoneId.systemDefault().id
        // Only when this device's zone changed since it last wrote it: two devices in two zones must not keep
        // overwriting each other, and a zone chosen on the web stays until this device moves.
        val prefs = graph.app.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        if (settings.timezone == zone || prefs.getString(KEY_ZONE_WRITTEN, null) == zone) return
        if (reader.tasks.values.none { it.reminders.isNotEmpty() && it.deleted_at == null }) return
        runner.run(SettingsCommands.timeZone, zone)
        prefs.edit { putString(KEY_ZONE_WRITTEN, zone) }
    }

    /** Flushes the store's queued writes (memory pressure, the app leaving the screen). */
    fun flushSoon() {
        if (!closed) graph.mainScope.launch { engine.flush() }
    }

    /** Suspends until the store holds the device's rows (the widgets read it in a cold process). */
    suspend fun awaitHydrated() = hydrated.await()

    /**
     * A widget's checkbox: completes or reopens unless the task already is in that state (a stale widget). Returns the task
     * that now shows that state — the closed copy an occurrence's completion made, else [taskId] — or null when nothing
     * ran (a task gone, a stale occurrence).
     */
    fun setDone(taskId: String, occurrence: String?, done: Boolean): String? {
        val task = reader.tasks[taskId] ?: return null
        if (occurrence == null && task.isClosed == done) return taskId
        return when (val outcome = runner.execute(TaskCloseCommands.toggleDone, Subject(taskId, occurrence))) {
            is RunOutcome.Ran -> (outcome.info as? Closed)?.select ?: taskId
            else -> null
        }
    }

    /**
     * The Calendar widget's sheet: a new [schedule] for a task or one of its occurrences, by the calendar's own drop
     * command (one undo step each; an occurrence is detached by the command's rule). Returns the task that now holds the
     * schedule (an occurrence's detached copy, else [taskId]), or null when nothing changed (a task deleted meanwhile).
     */
    fun reschedule(taskId: String, occurrence: String?, schedule: Schedule): String? {
        if (reader.tasks[taskId] == null) return null
        val outcome = runner.execute(
            TaskScheduleCommands.setSchedule,
            TaskSchedule(taskId, schedule, session = Ids.uuidv7(), occurrence = occurrence)
        )
        return when (outcome) {
            is RunOutcome.Ran -> (outcome.info as? Detached)?.holder ?: taskId
            else -> null
        }
    }

    /**
     * The Calendar widget's sheet: the task to the trash (`task.delete`), or — [scope] given — the occurrence
     * [occurrence] of a repeating task by the delete question's answer (`task.deleteRepeat`). True when it ran.
     */
    fun deleteTask(taskId: String, occurrence: String?, scope: DeleteScope?): Boolean {
        if (reader.tasks[taskId] == null) return false
        val outcome = if (scope != null && occurrence != null) {
            runner.execute(TaskCloseCommands.deleteRepeat, TaskDeleteRepeat(taskId, scope, occurrence))
        } else {
            runner.execute(TaskCloseCommands.delete, Subject(taskId, null))
        }
        return outcome is RunOutcome.Ran
    }

    /** The Calendar widget's sheet: a new task in the Inbox at [schedule]. */
    fun createScheduled(title: String, schedule: Schedule) {
        runner.run(TaskEditCommands.create, TaskCreate(title = title, schedule = schedule))
    }

    /** A new token for the same user (signed in again after the session was lost). */
    fun updateAccount(account: StoredAccount) {
        this.account = account
    }

    /** Re-publish now (zone or locale changed, the app came to the front). */
    fun publishNow() {
        if (closed) return
        snapshot.value = makeSnapshot()
    }

    /** Re-publish when the snapshot is behind (the activity came back in a new app language: the locale moved). */
    fun catchUp() {
        if (!closed && isStale()) publishNow()
    }

    /** Whether the snapshot on screen is behind the store, the minute, the zone or the locale. */
    private fun isStale(): Boolean {
        val shown = snapshot.value
        return publishedRevision != reader.revision ||
            shown.zone != ZoneId.systemDefault() ||
            shown.locale != locale ||
            shown.now.epochSecond / MINUTE_S != Instant.now().epochSecond / MINUTE_S
    }

    suspend fun wipe() {
        engine.stop()
        engine.wipe()
        close()
    }

    /** The capture queue's sink: a refusal leaves the captures queued, and the strip counts them. */
    private fun takeCaptured(entries: List<CaptureEntry>): Boolean {
        val taken = captureIntake.accept(entries)
        if (!taken && engine.isHydrated) main.post(::countHeldCaptures)
        return taken
    }

    /**
     * Re-reads [access]; when editing pauses or resumes (billing spec §5.4) the reminders are asked for again (none while
     * paused, all of them once it resumes) and, on resuming, the captures held in the queue are drained into the Inbox.
     * Posted: a store listener runs inside the engine's change, where no command may run.
     */
    private fun checkAccess() {
        if (closed) return
        val now = currentAccess()
        accessEnd.arm(now)
        val was = access.value
        if (now == was) return
        access.value = now
        if (now.canEdit == was.canEdit) return
        main.post {
            if (closed) return@post
            Reminders.reschedule(graph.app)
            if (now.canEdit) Capture.drain(graph.app)
            countHeldCaptures()
        }
    }

    /** Counts the queued captures off the main thread (the strip shows them while editing is paused). */
    private fun countHeldCaptures() {
        if (closed) return
        graph.mainScope.launch {
            // An unreadable queue (reported by `Capture.queued`) shows no count.
            val n = withContext(Dispatchers.IO) { Capture.queued(graph.app) } ?: 0
            if (!closed) heldCaptures.value = n
        }
    }

    fun close() {
        if (closed) return
        closed = true
        Capture.uninstall()
        runner.close()
        minuteTicker?.cancel()
        accessEnd.stop()
        statusWatcher?.cancel()
        readerSubscription.close()
        reader.close()
        ProcessLifecycleOwner.get().lifecycle.removeObserver(lifecycleObserver)
        runCatching { connectivity()?.unregisterNetworkCallback(networkCallback) }
        Choreographer.getInstance().removeFrameCallback(frameCallback)
        main.removeCallbacks(widgetUpdate)
        runCatching { graph.app.unregisterReceiver(systemChanges) }
        engine.stop()
        // Flush and release the database connection (a wipe already closed it).
        graph.mainScope.launch { engine.close() }
    }

    private fun scheduleWidgetUpdate() {
        main.removeCallbacks(widgetUpdate)
        main.postDelayed(widgetUpdate, WIDGET_DEBOUNCE_MS)
    }

    private fun schedulePublish() {
        if (framePosted || closed) return
        framePosted = true
        Choreographer.getInstance().postFrameCallback(frameCallback)
    }

    private fun makeSnapshot(): PlannerSnapshot = traced(Sections.SNAPSHOT) {
        publishedRevision = reader.revision
        PlannerSnapshot(
            reader = reader,
            prefs = preferences(engine.settings, locale),
            zone = ZoneId.systemDefault(),
            locale = locale,
            now = Instant.now()
        )
    }

    private fun connectivity(): ConnectivityManager? = graph.app.getSystemService(ConnectivityManager::class.java)

    companion object {
        private const val MINUTE_MS = 60_000L
        private const val MINUTE_S = 60L
        private const val FIRST_FRAME_FALLBACK_MS = 500L
        private const val WIDGET_DEBOUNCE_MS = 500L
        private const val PREFS = "session"
        private const val KEY_ZONE_WRITTEN = "zone_written"
        const val DATABASE = "todopia.db"

        /** The device's database (one per install: it holds the signed-in account's rows). */
        fun persistence(context: Context) = SqlitePersistence(
            driver = AndroidSQLiteDriver(),
            fileName = context.getDatabasePath(DATABASE).also { it.parentFile?.mkdirs() }.absolutePath,
            io = Dispatchers.IO,
            // A write the store could not make (it retries, then re-bootstraps): recorded (reliability spec §B).
            onError = { Faults.report("sync.persistence", it) }
        )

        /** Deletes the local database when no session is open (a sign-out retried before any session started). */
        fun forWipe(graph: AppGraph): WipeOnly = WipeOnly(persistence(graph.app))
    }

    /** A database handle that can only be wiped. */
    class WipeOnly(private val persistence: SqlitePersistence) {
        suspend fun wipe() {
            try {
                persistence.wipe()
            } finally {
                persistence.close()
            }
        }
    }
}
