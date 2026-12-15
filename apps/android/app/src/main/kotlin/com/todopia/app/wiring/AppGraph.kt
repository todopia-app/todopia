package com.todopia.app.wiring

import android.app.Application
import androidx.lifecycle.ProcessLifecycleOwner
import com.todopia.app.BuildConfig
import com.todopia.app.journal.Journal
import com.todopia.appponents.cover.CoverImages
import com.todopia.auth.AuthApi
import com.todopia.auth.StoredAccount
import com.todopia.core.Faults
import com.todopia.feature.account.AccountController
import com.todopia.feature.account.AccountState
import com.todopia.feature.account.ErrorJournal
import com.todopia.feature.account.JournalEntry
import com.todopia.feature.account.PrefsAccountStores
import com.todopia.feature.appwidget.WidgetActions
import com.todopia.feature.appwidget.WidgetData
import com.todopia.feature.appwidget.WidgetHost
import com.todopia.feature.appwidget.WidgetUpdater
import com.todopia.feature.capture.Capture
import com.todopia.feature.reminders.ReminderHook
import com.todopia.feature.reminders.Reminders
import com.todopia.feature.reminders.TaskInfo
import com.todopia.model.reminders.Fire
import com.todopia.model.repeat.DeleteScope
import com.todopia.model.schedule.Schedule
import com.todopia.model.settings.preferences
import com.todopia.model.store.MapPlannerReader
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.util.Locale
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.CoroutineExceptionHandler
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient

/**
 * The process's object graph (no DI framework, ADR 0043 §8): everything is created lazily on first use so a cold start
 * for a widget or the capture window pays only for what it touches. Main thread unless a member says otherwise.
 */
class AppGraph(val app: Application, val journal: Journal) {
    /**
     * The graph's and the session's background jobs on the main thread (the account, the session's hydrate, ticker and
     * watchers, the cover download trigger): supervised, and a job that fails is reported (reliability spec §B) and
     * ends alone, the app going on without it.
     */
    val mainScope = CoroutineScope(
        SupervisorJob() + Dispatchers.Main.immediate +
            CoroutineExceptionHandler { _, e -> Faults.isolate("app.main", e) }
    )

    val serverUrl: String = BuildConfig.SERVER_URL

    val okHttp: OkHttpClient by lazy {
        OkHttpClient.Builder()
            .connectTimeout(10, TimeUnit.SECONDS)
            .readTimeout(30, TimeUnit.SECONDS)
            .writeTimeout(30, TimeUnit.SECONDS)
            .build()
    }

    val sessionStore by lazy { PrefsSessionStore(app) }

    /** The covers' photos (one bitmap per rendition, shared by every surface; fetched through OkHttp's disk cache). */
    val coverImages: CoverImages by lazy { CoverImages(CoverFetch(okHttp, app.cacheDir)::bytes) }

    val themeState by lazy { ThemeState(app) }

    val account: AccountController by lazy {
        AccountController(
            api = AuthApi(serverUrl, okHttp),
            sessions = sessionStore,
            scope = mainScope,
            wipeLocalData = { wipeLocalData() },
            stores = PrefsAccountStores(app)
        )
    }

    val deepLinks = DeepLinks()

    private val sessionFlow = MutableStateFlow<PlannerSession?>(null)

    /** The open session of the signed-in account, or null while signed out. */
    val session: StateFlow<PlannerSession?> = sessionFlow

    /** Where background work of the graph runs (the prepared store's read and close, the journal's reads). */
    private val ioScope = CoroutineScope(
        SupervisorJob() + Dispatchers.IO + CoroutineExceptionHandler { _, e -> Faults.isolate("app.io", e) }
    )

    private val crashNoticeFlow = MutableStateFlow(false)

    /** True when the last process ended in a crash the user has not been told about (the shell's quiet notice). */
    val crashNotice: StateFlow<Boolean> = crashNoticeFlow

    /** The notice was shown: once. */
    fun crashNoticeShown() {
        crashNoticeFlow.value = false
        ioScope.launch { journal.consumeCrashNotice() }
    }

    /** The journal for the settings' journal screen (reads and clears on the IO thread). */
    val errorJournal: ErrorJournal = object : ErrorJournal {
        override suspend fun entries(): List<JournalEntry> = withContext(Dispatchers.IO) {
            journal.entries().map { JournalEntry(it.name, it.at, it.crash, it.area, it.summary, it.text) }
        }

        override suspend fun clear() = withContext(Dispatchers.IO) {
            journal.clear()
            crashNoticeFlow.value = false
        }
    }

    private val preparedStores = PreparedStores()

    /** The launcher icon's style on this device (app icons spec §5 "Android"; not synced, Standard by default). */
    val launcherIcon by lazy { LauncherIconPrefs(app) }

    /** The launcher icon follows the device's style and the theme once the app is in the background (app icons spec §5). */
    private val appIcons by lazy { AppIconSwitcher(app, launcherIcon::style) { session.value?.engine?.settings } }

    /** Starts the account and follows it: a signed-in account gets its session, sign-out closes it. */
    fun start() {
        // Before anything else: a receiver (an alarm, boot) may be what started this process.
        Reminders.install(reminderHook)
        prepareStore()
        ioScope.launch { if (journal.hasCrashNotice()) crashNoticeFlow.value = true }
        account.start()
        ProcessLifecycleOwner.get().lifecycle.addObserver(appIcons)
        WidgetHost.install(
            dataSource = {
                val s = if (account.state.value is AccountState.SignedOut) null else session.filterNotNull().first()
                s?.awaitHydrated()
                if (s == null) {
                    WidgetData(MapPlannerReader(), preferences(null, Locale.getDefault()), ZoneId.systemDefault())
                } else {
                    WidgetData(s.reader, preferences(s.engine.settings, Locale.getDefault()), ZoneId.systemDefault())
                }
            },
            // A cold process (the widget woke it) waits for the session and its store before writing.
            actions = object : WidgetActions {
                override suspend fun toggleDone(taskId: String, occurrenceDate: String?, done: Boolean): String? =
                    activeSession()?.setDone(taskId, occurrenceDate, done)

                override suspend fun reschedule(taskId: String, occurrenceDate: String?, schedule: Schedule): String? =
                    activeSession()?.reschedule(taskId, occurrenceDate, schedule)

                override suspend fun create(title: String, schedule: Schedule) {
                    activeSession()?.createScheduled(title, schedule)
                }

                override suspend fun delete(taskId: String, occurrenceDate: String?, scope: DeleteScope?): Boolean =
                    activeSession()?.deleteTask(taskId, occurrenceDate, scope) == true

                override suspend fun canEdit(): Boolean = activeSession()?.currentAccess()?.canEdit != false
            }
        )
        mainScope.launch {
            account.state.collect { state ->
                when (state) {
                    is AccountState.SignedIn -> openSession(state.account)
                    is AccountState.SessionLost -> sessionFlow.value?.engine?.stop()
                    AccountState.SignedOut -> closeSession()
                    AccountState.Loading -> Unit
                }
            }
        }
    }

    /** Local reminders read the open session's store (hydrated first, in a cold receiver process too). */
    private val reminderHook = object : ReminderHook {
        override suspend fun computeFires(now: Instant): List<Fire> {
            val s = activeSession() ?: return emptyList()
            val zone = ZoneId.systemDefault()
            // None while editing is paused (billing spec §5.4); the session asks again when it resumes.
            return traced(Sections.REMINDER_FIRES) {
                reminderFires(s.reader.tasks.values, s.engine.entitlement(), zone, now)
            }
        }

        // Refused while editing is paused (billing spec §5.4): the notification stays rather than go as if done.
        override suspend fun complete(taskId: String, occurrenceDate: LocalDate?): Boolean {
            val s = activeSession() ?: return true
            if (!s.currentAccess().canEdit) return false
            s.setDone(taskId, occurrenceDate?.toString(), true)
            return true
        }

        override fun taskInfo(taskId: String): TaskInfo? {
            val s = session.value ?: return null
            val task = s.reader.tasks[taskId] ?: return null
            return TaskInfo(task.title, s.reader.lists[task.list_id]?.name)
        }

        // The synced time format, as the server's push reads it: 24-hour unless the user chose 12-hour.
        override fun hour12(): Boolean? {
            val row = session.value?.engine?.settings ?: return null
            return preferences(row, Locale.getDefault()).hour12
        }
    }

    /** The signed-in session once its store is loaded; null while signed out. */
    private suspend fun activeSession(): PlannerSession? {
        if (account.state.value is AccountState.SignedOut) return null
        val s = session.filterNotNull().first()
        s.awaitHydrated()
        return s
    }

    /**
     * Reads the stored account's database on the IO thread now, while the main thread starts the activity: the account
     * is confirmed (and its session opened) only once the main thread is free, and hydrating then waits for nothing.
     */
    private fun prepareStore() {
        ioScope.launch {
            val stored = runCatching { sessionStore.load() }.getOrNull() ?: return@launch
            val store = PreparedStore(stored.workspaceId, PlannerSession.persistence(app), ioScope)
            preparedStores.offer(store, ::closeUnused)
        }
    }

    private fun closeUnused(store: PreparedStore) {
        ioScope.launch { runCatching { store.close() } }
    }

    private fun openSession(account: StoredAccount) {
        val current = sessionFlow.value
        if (current != null && current.account.userId == account.userId) {
            current.updateAccount(account)
            current.engine.start()
            return
        }
        current?.close()
        traced(Sections.SESSION_OPEN) {
            val prepared = preparedStores.claim(account.workspaceId, ::closeUnused)
            val next = if (prepared != null) PlannerSession(this, account, prepared) else PlannerSession(this, account)
            sessionFlow.value = next
            next.open()
        }
    }

    /** A session whose store could not be read: delete the database and open the account afresh (it bootstraps). */
    fun recreateSession(broken: PlannerSession) {
        if (sessionFlow.value !== broken) return
        broken.close()
        app.deleteDatabase(PlannerSession.DATABASE)
        val next = PlannerSession(this, broken.account)
        sessionFlow.value = next
        next.open()
    }

    private fun closeSession() {
        sessionFlow.value?.close()
        sessionFlow.value = null
    }

    /** Stops sync and deletes every local row of the account (ADR 0003: before the server hears of the sign-out). */
    private suspend fun wipeLocalData() {
        // A read made at the start holds the rows this deletes: it must never hydrate a session.
        preparedStores.discard()?.let { runCatching { it.close() } }
        Reminders.clear(app)
        // Undrained lock-screen captures belong to the account that leaves (held ones too: Settings asked first,
        // `AccountSection`'s queued captures).
        Capture.uninstall()
        Capture.clear(app)
        val s = sessionFlow.value
        if (s != null) {
            sessionFlow.value = null
            s.wipe()
        } else {
            PlannerSession.forWipe(this).wipe()
        }
        // The widgets must not keep showing the signed-out account's plan.
        WidgetUpdater.requestUpdate(app)
    }
}
