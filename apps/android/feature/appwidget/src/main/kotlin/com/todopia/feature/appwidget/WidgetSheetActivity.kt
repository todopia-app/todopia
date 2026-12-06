// No web twin: the window of the Calendar widget's sheet (spec 2026-11-25 §5): transparent, over the home screen, a task of its
// own (never in the recents). Its first frame draws the seed the widget handed over; the store's data follows when the app's
// data source has it (a cold process hydrates first). Writes go through the app's [WidgetActions].
package com.todopia.feature.appwidget

import android.appwidget.AppWidgetManager
import android.content.res.Configuration
import android.os.Bundle
import android.text.format.DateFormat
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalLocale
import com.todopia.model.repeat.DeleteScope
import com.todopia.model.schedule.Schedule
import com.todopia.ui.sound.CompletionSound
import java.time.Instant

/** The sheet over the home screen. Not exported: only this app's widget intents start it. */
class WidgetSheetActivity : ComponentActivity() {
    /** The completions' voice in the sheet (the app's own player plays only while the app is on screen). */
    private var sound: CompletionSound? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge(
            statusBarStyle = SystemBarStyle.auto(TRANSPARENT, TRANSPARENT),
            navigationBarStyle = SystemBarStyle.auto(TRANSPARENT, TRANSPARENT)
        )
        val seed = SheetSeed.from(intent)
        val wiring = WidgetHost.current()
        if (seed == null || wiring == null) {
            WidgetLog.w("sheet closed: seed=${seed != null} wiring=${wiring != null}")
            finish()
            return
        }
        WidgetLog.i(
            "sheet open task=${seed.taskId} occurrence=${seed.occurrence} day=${seed.dayIso} start=${seed.startMin} " +
                "widget=${seed.widgetId}"
        )
        val io = HostSheetIo(this, seed, wiring)
        val hour12 = !DateFormat.is24HourFormat(this)
        val player = CompletionSound(this).also { sound = it }
        setContent {
            val state = remember { SheetState(seed, io) }
            LaunchedEffect(state) { state.start() }
            SheetScreen(
                state = state,
                hour12 = hour12,
                locale = LocalLocale.current.platformLocale,
                onClose = ::finish,
                onOpen = { taskId, occurrence ->
                    startActivity(WidgetIntents.openTask(this, taskId, occurrence))
                    finish()
                },
                edits = wiring.scope,
                sound = player
            )
        }
    }

    override fun onDestroy() {
        sound?.release()
        sound = null
        super.onDestroy()
    }

    override fun finish() {
        super.finish()
        // The window goes in the same frame: no closing animation over the home screen.
        @Suppress("DEPRECATION")
        overridePendingTransition(0, 0)
    }

    private companion object {
        const val TRANSPARENT = 0x00000000
    }
}

/**
 * The sheet's reads and writes through the app's wiring: a read builds the sheet's plain data in the same synchronous run
 * as `load()` (the reader is valid only there).
 */
private class HostSheetIo(
    private val activity: ComponentActivity,
    private val seed: SheetSeed,
    private val wiring: WidgetHost.Wiring
) : SheetIo {
    private val config: WidgetConfig =
        if (seed.widgetId == AppWidgetManager.INVALID_APPWIDGET_ID) {
            WidgetConfig.default(WidgetKind.CALENDAR)
        } else {
            WidgetConfigStore(activity).load(seed.widgetId, WidgetKind.CALENDAR)
        }

    override var weekStart: Int = DEFAULT_WEEK_START
        private set

    override suspend fun load(dayIso: String, taskId: String?, occurrence: String?): SheetData? {
        val started = WidgetLog.now()
        val data = wiring.dataSource.load()
        val read = WidgetLog.ms(started)
        val device = activity.resources.configuration
        weekStart = data.preferences.weekStart
        val env = WidgetEnv.of(
            data,
            now(),
            systemDark = device.uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES,
            fontScale = device.fontScale,
            strings = AndroidWidgetStrings(activity)
        )
        return SheetModel.of(dayIso, taskId, occurrence, env, config).also {
            WidgetLog.i(
                "sheet read task=$taskId day=$dayIso store=${read}ms total=${WidgetLog.ms(
                    started
                )}ms found=${it?.task != null}"
            )
        }
    }

    override suspend fun reschedule(taskId: String, occurrence: String?, schedule: Schedule): String? {
        val started = WidgetLog.now()
        return wiring.actions.reschedule(taskId, occurrence, schedule).also {
            WidgetLog.i(
                "sheet reschedule task=$taskId occurrence=$occurrence -> holder=$it in ${WidgetLog.ms(started)}ms"
            )
            WidgetUpdater.requestUpdate(activity)
        }
    }

    override suspend fun toggleDone(taskId: String, occurrence: String?, done: Boolean): String? {
        val started = WidgetLog.now()
        return wiring.actions.toggleDone(taskId, occurrence, done).also {
            WidgetLog.i("sheet toggle task=$taskId done=$done -> holder=$it in ${WidgetLog.ms(started)}ms")
            WidgetUpdater.requestUpdate(activity)
        }
    }

    override suspend fun create(title: String, schedule: Schedule) {
        WidgetLog.i("sheet create at $schedule")
        wiring.actions.create(title, schedule)
        WidgetUpdater.requestUpdate(activity)
    }

    override suspend fun delete(taskId: String, occurrence: String?, scope: DeleteScope?): Boolean {
        val started = WidgetLog.now()
        return wiring.actions.delete(taskId, occurrence, scope).also {
            WidgetLog.i(
                "sheet delete task=$taskId occurrence=$occurrence scope=$scope -> $it in ${WidgetLog.ms(started)}ms"
            )
            WidgetUpdater.requestUpdate(activity)
        }
    }

    override fun now(): Instant = wiring.clock.now()

    override suspend fun canEdit(): Boolean = wiring.actions.canEdit()

    private companion object {
        const val DEFAULT_WEEK_START = 1
    }
}
