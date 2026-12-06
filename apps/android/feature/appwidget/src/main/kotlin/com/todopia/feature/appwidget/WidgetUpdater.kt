// No web twin: when and how the widgets are re-rendered (spec §9 "Updates"): the app asks after store changes, the system
// at placement, a resize, midnight, a time or zone change and the 30-minute safety net; every path ends in [update].
package com.todopia.feature.appwidget

import android.appwidget.AppWidgetManager
import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.res.Configuration
import com.todopia.core.Faults
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.coroutines.cancellation.CancellationException
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull

/** Re-renders the placed widgets from the app's store. */
object WidgetUpdater {
    /** A `goAsync()` receiver has about ten seconds. */
    private const val RECEIVER_BUDGET_MS = 9_000L

    private val running = AtomicBoolean(false)
    private val dirty = AtomicBoolean(false)

    /**
     * One update at a time, from its read to its hand-off: two overlapping passes (the app's request and a header tap's
     * receiver) would otherwise hand off in any order, and the one that read the older state could land last.
     */
    private val passes = Mutex()

    /**
     * Asks for every placed widget to be re-rendered; the app calls it debounced (500 ms) after store changes and when it
     * starts. Cheap when no widget is placed (no data is read) and coalesced: a request during a run runs once more after it.
     */
    fun requestUpdate(context: Context) {
        val wiring = WidgetHost.current() ?: return
        val app = context.applicationContext
        dirty.set(true)
        if (!running.compareAndSet(false, true)) return
        wiring.scope.launch {
            do {
                try {
                    while (dirty.getAndSet(false)) update(app, wiring, null)
                } finally {
                    running.set(false)
                }
            } while (dirty.get() && running.compareAndSet(false, true))
        }
    }

    /**
     * Updates from a broadcast receiver: [only] widgets (null: all), within the receiver's time budget, finishing [pending]
     * when done. In a cold process the data source hydrates the store first (it is the app's `load`).
     */
    internal fun updateFromReceiver(context: Context, only: Set<Int>?, pending: BroadcastReceiver.PendingResult?) {
        val wiring = WidgetHost.current()
        if (wiring == null) {
            pending?.finish()
            return
        }
        val app = context.applicationContext
        wiring.scope.launch {
            try {
                withTimeoutOrNull(RECEIVER_BUDGET_MS) { update(app, wiring, only) }
            } finally {
                pending?.finish()
            }
        }
    }

    /** Updates the widgets now (the toggle receiver re-renders at once, not debounced). */
    internal suspend fun updateNow(context: Context) {
        val wiring = WidgetHost.current() ?: return
        update(context.applicationContext, wiring, null)
    }

    /**
     * A widget refresh must never take the app down: a failure (a store that cannot be read, say) is reported (the crash
     * journal) and the widgets keep what they show.
     */
    private suspend fun update(context: Context, wiring: WidgetHost.Wiring, only: Set<Int>?) {
        try {
            passes.withLock { render(context, wiring, only) }
        } catch (e: CancellationException) {
            throw e
        } catch (e: RuntimeException) {
            Faults.report("${WidgetHost.AREA}.update", e)
        }
    }

    private suspend fun render(context: Context, wiring: WidgetHost.Wiring, only: Set<Int>?) {
        val manager = AppWidgetManager.getInstance(context) ?: return
        val placed = WidgetProviders.placed(context, manager, only)
        if (placed.isEmpty()) return
        val started = WidgetLog.now()
        // The store is main-thread confined: the data is read, and every widget's content built, in this one synchronous run
        // after load() returns; only the RemoteViews hand-off to the launcher follows.
        val data = wiring.dataSource.load()
        val read = WidgetLog.ms(started)
        val building = WidgetLog.now()
        val now = wiring.clock.now()
        val configs = WidgetConfigStore(context)
        val states = WidgetStateStore(context)
        val device = context.resources.configuration
        val base = WidgetEnv.of(
            data,
            now,
            systemDark = device.uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES,
            fontScale = device.fontScale,
            strings = AndroidWidgetStrings(context)
        )
        val jobs = placed.map { widget ->
            val state = if (widget.kind == WidgetKind.CALENDAR) states.load(widget.id) else WidgetState.NONE
            val env = base.sized(WidgetProviders.sizeOf(context, manager, widget.id))
            val config = configs.load(widget.id, widget.kind)
            Job(widget, config, env, state, WidgetModel.span(config, env, state))
        }
        val window = WidgetWindow.of(
            data.reader,
            jobs.minOf {
                it.span.first
            },
            jobs.maxOf { it.span.last },
            data.zone,
            now
        )
        val contents = mutableListOf<Pair<PlacedWidget, WidgetContent>>()
        for (job in jobs) {
            try {
                contents += job.widget to WidgetModel.build(job.config, job.env, window, job.state)
            } catch (e: RuntimeException) {
                // One widget that cannot build must not stop the others; the launcher keeps its last views.
                Faults.report("${WidgetHost.AREA}.build.${job.widget.kind}", e)
            }
        }
        WidgetLog.i(
            "pass ${if (only == null) "all" else "only=$only"} widgets=${placed.size} read=${read}ms " +
                "build=${WidgetLog.ms(building)}ms"
        )
        WidgetSchedule.armMidnight(context, now, data.zone)
        // The now line moves: a Calendar widget that shows today is redrawn every quarter hour while the device is awake.
        // A pass over some widgets knows only those: it may arm the tick, and cancels it only when it saw every Calendar.
        val showsToday = jobs.any { it.widget.kind == WidgetKind.CALENDAR && base.today in it.span }
        val sawEveryCalendar = only == null ||
            WidgetProviders.placed(context, manager, null).none { it.kind == WidgetKind.CALENDAR && it.id !in only }
        if (showsToday || sawEveryCalendar) WidgetSchedule.armTick(context, now, showsToday)
        // The content is plain data now: the RemoteViews (rows, ring bitmaps) and the launcher hand-off (one binder call per
        // widget) leave the main thread.
        withContext(wiring.renderDispatcher) {
            for ((widget, content) in contents) handOff(context, manager, widget, content)
        }
    }

    /**
     * What each widget was last handed (this process): the launcher keeps a widget's views, so the same content again is
     * not sent — a launcher re-inflates every view of what it gets on its main thread, and a placement, a resize or the
     * configuration's Done each ask for updates in bursts.
     */
    private val sent = ConcurrentHashMap<Int, WidgetContent>()

    private fun handOff(context: Context, manager: AppWidgetManager, widget: PlacedWidget, content: WidgetContent) {
        if (sent[widget.id] == content) {
            WidgetLog.i("skip ${widget.kind} id=${widget.id}: unchanged")
            return
        }
        try {
            val rendering = WidgetLog.now()
            val views = WidgetRenderer.render(context, content, widget.id)
            val rendered = WidgetLog.ms(rendering)
            val size = if (WidgetLog.measuring) " bytes=${WidgetLog.bytes(views)}" else ""
            val sending = WidgetLog.now()
            manager.updateAppWidget(widget.id, views)
            sent[widget.id] = content
            WidgetLog.i(
                "update ${widget.kind} id=${widget.id} render=${rendered}ms send=${WidgetLog.ms(sending)}ms$size"
            )
        } catch (e: RuntimeException) {
            sent.remove(widget.id)
            WidgetLog.w("update ${widget.kind} id=${widget.id} failed", e)
            Faults.report("${WidgetHost.AREA}.render.${widget.kind}", e)
        }
    }

    /** Forgets what [ids] were handed (deleted, restored under new ids): their next update is sent whatever it is. */
    internal fun forget(ids: IntArray) {
        for (id in ids) sent.remove(id)
    }

    internal fun forgetAll() = sent.clear()
}

/** A placed widget. */
internal class PlacedWidget(val id: Int, val kind: WidgetKind)

/** What one widget's build of an update pass reads. */
private class Job(
    val widget: PlacedWidget,
    val config: WidgetConfig,
    val env: WidgetEnv,
    val state: WidgetState,
    val span: IntRange
)

internal object WidgetProviders {
    private val PROVIDERS: List<Pair<Class<*>, WidgetKind>> = listOf(
        DayWidgetProvider::class.java to WidgetKind.DAY,
        DaysWidgetProvider::class.java to WidgetKind.DAYS,
        WeekWidgetProvider::class.java to WidgetKind.WEEK,
        CalendarWidgetProvider::class.java to WidgetKind.CALENDAR
    )

    fun placed(context: Context, manager: AppWidgetManager, only: Set<Int>?): List<PlacedWidget> =
        PROVIDERS.flatMap { (provider, kind) ->
            manager.getAppWidgetIds(ComponentName(context, provider))
                .filter { only == null || it in only }
                .map { PlacedWidget(it, kind) }
        }

    /** The placed widgets of [kind]. */
    fun idsOf(context: Context, manager: AppWidgetManager, kind: WidgetKind): Set<Int> =
        placed(context, manager, null).filter { it.kind == kind }.mapTo(HashSet()) { it.id }

    /** The kind of the placed widget [id], or null when it is not one of ours. */
    fun kindOf(context: Context, manager: AppWidgetManager, id: Int): WidgetKind? =
        placed(context, manager, setOf(id)).firstOrNull()?.kind

    /** The widget's size in dp as the launcher reports it for the current orientation; null before it has. */
    fun sizeOf(context: Context, manager: AppWidgetManager, id: Int): WidgetSize? {
        val options = manager.getAppWidgetOptions(id)
        val portrait = context.resources.configuration.orientation != Configuration.ORIENTATION_LANDSCAPE
        val width = options.getInt(
            if (portrait) AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH else AppWidgetManager.OPTION_APPWIDGET_MAX_WIDTH
        )
        val height = options.getInt(
            if (portrait) AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT else AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT
        )
        return if (width > 0 && height > 0) WidgetSize(width, height) else null
    }
}
