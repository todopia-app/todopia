// No web twin: what the Calendar widget's sheet shows (spec 2026-11-25 §5), as plain data built from the store in one
// synchronous run (the reader is valid only there): the task with its current schedule, the day it is on, and that day's
// other items as context. An occurrence's schedule is its series' at that date, as the calendar's gestures read it
// (`scheduleOfItem`).
package com.todopia.feature.appwidget

import com.todopia.core.epochDayOfIso
import com.todopia.core.localDateOfEpochDay
import com.todopia.core.parseIsoDate
import com.todopia.core.wallClock
import com.todopia.model.calendar.GridItem
import com.todopia.model.calendar.layoutDay
import com.todopia.model.repeat.Series
import com.todopia.model.schedule.GRID_MIN
import com.todopia.model.schedule.Schedule
import com.todopia.model.schedule.scheduleOf
import com.todopia.model.schedule.wallOf
import com.todopia.model.settings.CompletionSoundChoice
import com.todopia.ui.sound.CompletionSoundChoice as SoundChoice
import com.todopia.ui.sound.completionVoice
import com.todopia.ui.theme.DONE_OPACITY
import com.todopia.ui.theme.ListHue
import com.todopia.ui.theme.Priority
import com.todopia.ui.theme.ThemeId
import com.todopia.ui.theme.Voice
import java.time.LocalDate
import java.time.ZoneId
import todopia.sync.v1.TaskStatus

/** A time slot inside one local day: wall minutes, [endMin] up to 1440. */
internal data class Slot(val startMin: Int, val endMin: Int) {
    val length: Int get() = endMin - startMin
}

/**
 * The task the sheet edits. [slot] is its time on [day] when its schedule is timed inside that one local day (the timeline
 * can move and stretch it); null for an all-day task or one that crosses midnight (the day steps and shifts still work).
 */
internal data class SheetTask(
    val id: String,
    val occurrence: String?,
    val title: String,
    val schedule: Schedule,
    val day: LocalDate,
    val slot: Slot?,
    val hue: ListHue,
    val priority: Priority,
    val mark: RowMark,
    val fade: Float
) {
    val allDay: Boolean get() = schedule is Schedule.AllDay
}

/**
 * Another item of the shown day (context on the timeline): its minutes there, its look, and [left], where its card starts
 * across the day (the calendar's cascade: column c of k starts at c / k and runs to the right edge).
 */
internal data class SheetItem(
    val key: String,
    /** The task (and occurrence) behind the card: a tap on it moves the sheet to it. */
    val taskId: String,
    val occurrence: String?,
    val title: String,
    val slot: Slot,
    val hue: ListHue,
    val fade: Float,
    val left: Float = 0f,
    /** Its box: open, done or won't do, and the priority that colours an open one. */
    val mark: RowMark = RowMark.OPEN,
    val priority: Priority = Priority.None
)

/** Everything the sheet draws besides its own drag state. */
internal data class SheetData(
    /** Null in create mode. */
    val task: SheetTask?,
    val day: LocalDate,
    val others: List<SheetItem>,
    val zone: ZoneId,
    val hour12: Boolean,
    val theme: ThemeId,
    val defaultDurationMin: Int,
    /** Minutes of [day] at which the now line stands, null when [day] is not today. */
    val nowMin: Int?,
    /** What a completion here plays: the theme's voice, else the user's sound; null when the sound is Off. */
    val voice: Voice? = null
)

internal object SheetModel {
    /**
     * The sheet's data from [env] (built on the main thread right after `load()`): the task [taskId] (its [occurrence])
     * and its day, or — creating, [taskId] null — the day [dayIso]. Null when the task is gone (deleted, or no longer has
     * a date): the sheet closes. [taskId] differs from the seed's once an edit detached an occurrence.
     */
    fun of(dayIso: String, taskId: String?, occurrence: String?, env: WidgetEnv, config: WidgetConfig): SheetData? {
        val theme = resolveWidgetTheme(config, env.prefs, env.systemDark)
        val task = taskId?.let { taskOf(env, it, occurrence, theme) ?: return null }
        val day = task?.day ?: parseIsoDate(dayIso) ?: localDateOfEpochDay(env.today)
        val epochDay = day.toEpochDay().toInt()
        val window = WidgetWindow.of(env.reader, epochDay, epochDay, env.zone, env.now)
        val items = window.grid
            .filter { it.day == epochDay && !(task != null && it.task == task.id && it.occ == task.occurrence) }
        val placement = layoutDay(items)
        val others = items.mapNotNull { item ->
            val place = placement.getValue(item.id)
            itemOf(env, item, theme)?.copy(left = place.column.toFloat() / place.columns)
        }
        val now = wallClock(env.now, env.zone)
        return SheetData(
            task = task,
            day = day,
            others = others,
            zone = env.zone,
            hour12 = env.prefs.hour12,
            theme = theme,
            defaultDurationMin = env.prefs.defaultDurationMin.coerceAtLeast(MIN_LENGTH),
            nowMin = now.minute.takeIf { now.day == epochDay },
            voice = voiceOf(env.prefs.completionSound, theme)
        )
    }

    private fun taskOf(env: WidgetEnv, id: String, occurrence: String?, theme: ThemeId): SheetTask? {
        val t = env.reader.tasks[id]?.takeIf { it.deleted_at == null } ?: return null
        val series = Series.of(t)
        // A task that no longer repeats (its last occurrence detached or closed it) is itself the occurrence.
        val occDay = occurrence?.let(::epochDayOfIso)?.takeIf { series != null }
        // An occurrence closed by a copy, skipped or detached elsewhere is no occurrence any more: the sheet closes.
        if (occDay != null && series?.isOccurrence(occDay) != true) return null
        val schedule = occDay?.let { series?.occurrenceSchedule(it) } ?: scheduleOf(t)
        val (day, slot) = placeOf(schedule, env.zone) ?: return null
        val closed = t.status == TaskStatus.TASK_STATUS_DONE
        val wontDo = t.status == TaskStatus.TASK_STATUS_WONT_DO
        // A future occurrence of a series is open whatever the series' state (the calendar's rule).
        val virtual = occDay != null && series?.let { occDay != it.anchor } == true
        val mark = when {
            virtual -> RowMark.OPEN
            wontDo -> RowMark.WONT_DO
            closed -> RowMark.DONE
            else -> RowMark.OPEN
        }
        return SheetTask(
            id = t.id,
            occurrence = occDay?.let { occurrence },
            title = displayTitle(t.title, env.prefs.titleCase, env.strings.untitled),
            schedule = schedule,
            day = day,
            slot = slot,
            hue = ListHue.fromKey(env.reader.lists[t.list_id]?.color.orEmpty()),
            priority = Priority.entries.getOrElse(t.priority) { Priority.None },
            mark = mark,
            fade = when (mark) {
                RowMark.DONE -> DONE_OPACITY
                RowMark.WONT_DO -> theme.tokens.shapes.wontDoOpacity
                RowMark.OPEN -> 1f
            }
        )
    }

    /**
     * The day a schedule is shown on in [zone] and, when it is timed inside that one local day, its slot there; null for
     * no date.
     */
    fun placeOf(schedule: Schedule, zone: ZoneId): Pair<LocalDate, Slot?>? = when (schedule) {
        Schedule.None -> null

        is Schedule.AllDay -> parseIsoDate(schedule.start)?.let { it to null }

        is Schedule.Timed -> {
            val w = wallOf(schedule, zone)
            val oneDay = w.startDay == w.endDay && w.endMinute > w.startMinute
            w.startDay to if (oneDay) Slot(w.startMinute, w.endMinute) else null
        }
    }

    private fun itemOf(env: WidgetEnv, item: GridItem, theme: ThemeId): SheetItem? {
        val row = WidgetModel.rowOf(env, item, item.day, theme) ?: return null
        return SheetItem(
            item.id,
            item.task,
            item.occ,
            row.title,
            Slot(item.startMin, maxOf(item.endMin, item.startMin)),
            row.hue,
            row.fade,
            mark = row.mark,
            priority = row.priority
        )
    }

    /** The app's rule (`MainShell`): the theme's own voice, else the chosen Bubble or Glass; Off is silent. */
    fun voiceOf(sound: CompletionSoundChoice, theme: ThemeId): Voice? = completionVoice(
        when (sound) {
            CompletionSoundChoice.BUBBLE -> SoundChoice.Bubble
            CompletionSoundChoice.GLASS -> SoundChoice.Glass
            CompletionSoundChoice.OFF -> SoundChoice.Off
        },
        theme
    )

    /** The shortest a stretched task gets: the calendar's grid step. */
    const val MIN_LENGTH = GRID_MIN
}
