// The date panel of the task editor (port of web widgets/SchedulePanel.svelte, M3a §6.5): quick buttons, a month grid,
// the All day switch, for a timed schedule its start and end with the duration, then the repeat and reminders sections
// of an existing task. Every control runs `task.setSchedule` (a draft keeps the value until it is created); the runs of
// one panel session share one coalesce key, so one undo takes the whole session back. The panel computes nothing
// itself: the transitions are `:model`'s, on the device zone, and it writes only on a user's change.
package com.todopia.feature.editor.schedule

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.todopia.core.formatTime
import com.todopia.core.localDay
import com.todopia.core.parseIsoDate
import com.todopia.core.zoneOf
import com.todopia.feature.editor.EditorController
import com.todopia.feature.editor.R
import com.todopia.feature.editor.widgets.Caption
import com.todopia.feature.editor.widgets.EditorSwitch
import com.todopia.feature.editor.widgets.TextButton
import com.todopia.feature.editor.widgets.ValueButton
import com.todopia.model.schedule.Schedule
import com.todopia.model.schedule.SchedulePreset
import com.todopia.model.schedule.daysOf
import com.todopia.model.schedule.pickDay
import com.todopia.model.schedule.pickRange
import com.todopia.model.schedule.preset
import com.todopia.model.schedule.setAllDay
import com.todopia.model.schedule.setEnd
import com.todopia.model.schedule.setStart
import com.todopia.model.schedule.today
import com.todopia.model.schedule.wallOf
import com.todopia.ui.Chip
import com.todopia.ui.Divider
import com.todopia.ui.Text
import com.todopia.ui.theme.Dope
import java.time.LocalDate
import java.time.YearMonth
import todopia.sync.v1.ScheduleKind

private enum class TimeField { START, END }

private const val HOUR_MIN = 60
private const val DAY_MIN = 1440

/** "15 min", "1 h", "1 h 30 min". */
@Composable
internal fun durationLabel(min: Int): String {
    val h = min / HOUR_MIN
    val m = min % HOUR_MIN
    return when {
        h == 0 -> stringResource(R.string.duration_min, m)
        m == 0 -> stringResource(R.string.duration_h, h)
        else -> stringResource(R.string.duration_h_min, h, m)
    }
}

/** The date a series starts on, on its own wall clock (today for an undated task): the repeat rules' anchor. */
internal fun repeatStart(t: todopia.sync.v1.Task, today: LocalDate): LocalDate = when (t.schedule_kind) {
    ScheduleKind.SCHEDULE_KIND_ALL_DAY -> parseIsoDate(t.start_date)

    ScheduleKind.SCHEDULE_KIND_TIMED -> {
        val zone = zoneOf(t.tz)
        val at = t.start_at
        if (zone != null && at != null) localDay(at, zone) else null
    }

    else -> null
} ?: today

@Composable
internal fun ColumnScope.SchedulePanelContent(c: EditorController) {
    val snap = c.snapshot
    val ctx = c.scheduleCtx
    val zone = snap.zone
    val locale = snap.locale
    val hour12 = snap.prefs.hour12
    val schedule = c.schedule
    val todayDate = today(ctx)
    val span = daysOf(schedule, zone)
    val timed = schedule as? Schedule.Timed
    val wall = timed?.let { wallOf(it, zone) }
    var month by remember { mutableStateOf(YearMonth.from(span?.from ?: todayDate)) }
    var rangeMode by remember { mutableStateOf(false) }
    var rangeFrom by remember { mutableStateOf<LocalDate?>(null) }
    var endRefused by remember { mutableStateOf(false) }
    var open by remember { mutableStateOf<TimeField?>(null) }

    // Whether the command layer refuses every date for this task (a backlog subtask of a backlog parent leaves the
    // backlog with its parent): Today and Tomorrow always differ from the current schedule, so both refused means none.
    val refused = c.taskId != null && !c.canSchedule(preset(SchedulePreset.TODAY, schedule, ctx)) &&
        !c.canSchedule(preset(SchedulePreset.TOMORROW, schedule, ctx))

    fun apply(next: Schedule): Boolean {
        endRefused = false
        return c.applySchedule(next)
    }

    fun showMonthOf(s: Schedule) {
        daysOf(s, zone)?.from?.let { month = YearMonth.from(it) }
    }

    fun quick(p: SchedulePreset) {
        val next = preset(p, schedule, ctx)
        showMonthOf(next)
        rangeFrom = null
        apply(next)
    }

    fun pick(day: LocalDate) {
        val anchor = if (rangeMode) rangeFrom ?: span?.from else null
        if (anchor == null) {
            rangeFrom = day
            apply(pickDay(schedule, day, ctx))
        } else {
            rangeFrom = anchor
            // A range the planner refuses (over 14 days timed, a year and a day all-day) does not extend.
            apply(pickRange(schedule, anchor, day, ctx))
        }
    }

    Column(
        Modifier.weight(
            1f
        ).fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = 16.dp, vertical = 8.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Text(stringResource(R.string.schedule_title), Modifier.weight(1f), style = Dope.type.title)
            TextButton(stringResource(R.string.done), c::closeSchedule)
        }
        if (refused) Caption(stringResource(R.string.schedule_refused), multiline = true)
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Chip({ quick(SchedulePreset.TODAY) }, Modifier.weight(1f), enabled = !refused) {
                Text(stringResource(R.string.quick_today), maxLines = 1)
            }
            Chip({ quick(SchedulePreset.TOMORROW) }, Modifier.weight(1f), enabled = !refused) {
                Text(stringResource(R.string.quick_tomorrow), maxLines = 1)
            }
            Chip({ quick(SchedulePreset.NEXT_WEEK) }, Modifier.weight(1f), enabled = !refused) {
                Text(stringResource(R.string.quick_next_week), maxLines = 1)
            }
        }
        MonthGrid(
            month = month,
            weekStart = snap.prefs.weekStart,
            selectedFrom = span?.from,
            selectedTo = span?.to,
            today = todayDate,
            locale = locale,
            previousLabel = stringResource(R.string.month_previous),
            nextLabel = stringResource(R.string.month_next),
            onPick = ::pick,
            onMonth = { month = it },
            modifier = Modifier.padding(top = 4.dp)
        )
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Text(stringResource(R.string.range_select), Modifier.weight(1f))
            EditorSwitch(rangeMode, {
                rangeMode = it
                rangeFrom = span?.from
            }, stringResource(R.string.range_select), enabled = !refused)
        }
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Text(stringResource(R.string.all_day), Modifier.weight(1f))
            // No date counts as "all day" for the switch: switching it off then gives a timed schedule today.
            EditorSwitch(schedule !is Schedule.Timed, {
                apply(setAllDay(schedule, it, ctx))
            }, stringResource(R.string.all_day), enabled = !refused)
        }
        if (timed != null && wall != null) {
            val minutes = (timed.endAt.toEpochMilli() - timed.startAt.toEpochMilli()) / 60_000
            val labels = rememberPickerLabels()
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    Caption(stringResource(R.string.starts), Modifier.weight(1f))
                    ValueButton(
                        formatTime(wall.startMinute, hour12),
                        { open = if (open == TimeField.START) null else TimeField.START },
                        stringResource(R.string.starts_at, formatTime(wall.startMinute, hour12))
                    )
                }
                if (open == TimeField.START) {
                    TimePicker(wall.startMinute, hour12, labels, { apply(setStart(schedule, it, ctx)) })
                }
                Row(
                    Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    Caption(stringResource(R.string.ends), Modifier.weight(1f))
                    Caption(durationLabel(minutes.toInt()))
                    ValueButton(
                        formatTime(wall.endMinute, hour12),
                        { open = if (open == TimeField.END) null else TimeField.END },
                        stringResource(R.string.ends_at, formatTime(wall.endMinute, hour12)),
                        error = endRefused
                    )
                }
                if (endRefused) Caption(stringResource(R.string.end_error), multiline = true)
                if (open == TimeField.END) {
                    TimePicker(wall.endMinute % DAY_MIN, hour12, labels, { picked ->
                        // An end at midnight is the end of the day.
                        val next = setEnd(schedule, if (picked == 0) DAY_MIN else picked, ctx)
                        endRefused = next == null
                        if (next != null) apply(next)
                    })
                }
            }
        }
        val task = c.task
        if (task != null) {
            // A task that takes no date takes no repeat either (a rule dates it, C4): no section then.
            if (!refused) RepeatSection(c, task, repeatStart(task, todayDate), snap.prefs.weekStart, locale)
            RemindersSection(c, task, hour12)
        }
        Divider()
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            if (task?.rrule?.isNotEmpty() == true) {
                Caption(stringResource(R.string.schedule_repeat_note), Modifier.weight(1f), multiline = true)
            } else {
                Spacer(Modifier.weight(1f))
            }
            TextButton(
                stringResource(R.string.clear),
                { quick(SchedulePreset.CLEAR) },
                enabled =
                    schedule != Schedule.None
            )
        }
    }
}
