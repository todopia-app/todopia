// The reminders section of the date panel (port of web widgets/schedule/RemindersSection.svelte and ReminderEditor.svelte
// / ReminderCustom.svelte, M5c spec §8): the task's reminders as rows with a remove button, "Add reminder" (a menu of the
// kind's presets and "Custom…") and the custom form, then the series and done notes. Every change is one
// `task.setReminders` of the panel's session; the section holds nothing and reads the list from the task. An added
// reminder tells the host, which asks for the notifications permission.
package com.todopia.feature.editor.schedule

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.todopia.core.formatTime
import com.todopia.feature.editor.EditorController
import com.todopia.feature.editor.R
import com.todopia.feature.editor.widgets.Caption
import com.todopia.feature.editor.widgets.Segmented
import com.todopia.feature.editor.widgets.TextButton
import com.todopia.feature.editor.widgets.ValueButton
import com.todopia.model.reminders.MAX_DAYS_BEFORE
import com.todopia.model.reminders.MAX_REMINDERS
import com.todopia.model.reminders.Reminder
import com.todopia.model.reminders.ReminderKind
import com.todopia.model.reminders.canonical
import com.todopia.model.reminders.presets
import com.todopia.model.reminders.remindersOf
import com.todopia.model.repeat.Series
import com.todopia.model.task.isClosed
import com.todopia.ui.Divider
import com.todopia.ui.DopeTextField
import com.todopia.ui.IconButton
import com.todopia.ui.Menu
import com.todopia.ui.MenuItem
import com.todopia.ui.Text
import com.todopia.ui.icons.DopeIcons
import todopia.sync.v1.RepeatMode
import todopia.sync.v1.ScheduleKind
import todopia.sync.v1.Task

private const val DAY_MIN = 1440
private const val HOUR_MIN = 60
private const val NINE_AM = 540

/** "At start", "1 h 30 min before", "2 days 3 h before"; "On the day · 09:00", "The day before · 09:00", "2 weeks before · 5:00 PM". */
@Composable
internal fun reminderLabel(r: Reminder, hour12: Boolean): String = when (r) {
    is Reminder.Timed -> if (r.beforeMin == 0) {
        stringResource(R.string.reminder_at_start)
    } else {
        val days = r.beforeMin / DAY_MIN
        val hours = r.beforeMin % DAY_MIN / HOUR_MIN
        val minutes = r.beforeMin % HOUR_MIN
        val parts = listOfNotNull(
            if (days > 0) pluralStringResource(R.plurals.reminder_days, days, days) else null,
            if (hours > 0) stringResource(R.string.reminder_hours, hours) else null,
            if (minutes > 0) stringResource(R.string.reminder_minutes, minutes) else null
        )
        stringResource(R.string.reminder_before, parts.joinToString(" "))
    }

    is Reminder.AllDay -> {
        val n = r.daysBefore
        val day = when {
            n == 0 -> stringResource(R.string.reminder_on_day)
            n == 1 -> stringResource(R.string.reminder_day_before)
            n % 7 == 0 -> pluralStringResource(R.plurals.reminder_weeks_before, n / 7, n / 7)
            else -> pluralStringResource(R.plurals.reminder_days_before, n, n)
        }
        stringResource(R.string.reminder_all_day, day, formatTime(r.minute, hour12))
    }
}

@Composable
internal fun RemindersSection(c: EditorController, task: Task, hour12: Boolean, modifier: Modifier = Modifier) {
    val scheduled = task.schedule_kind == ScheduleKind.SCHEDULE_KIND_ALL_DAY ||
        task.schedule_kind == ScheduleKind.SCHEDULE_KIND_TIMED
    if (!scheduled) return
    val kind = if (task.schedule_kind == ScheduleKind.SCHEDULE_KIND_TIMED) ReminderKind.TIMED else ReminderKind.ALL_DAY
    val list = remindersOf(task.reminders)
    // Closed (done or won't do): nothing reminds.
    val done = task.isClosed
    val series = if (done) null else Series.of(task)
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Divider()
        Caption(stringResource(R.string.reminders_caption))
        ReminderEditor(kind, list, hour12) { next -> c.setReminders(next, added = next.size > list.size) }
        if (done) {
            Caption(stringResource(R.string.reminders_done_note), multiline = true)
        } else if (series != null) {
            Caption(
                stringResource(
                    if (task.repeat_mode == RepeatMode.REPEAT_MODE_COMPLETION) {
                        R.string.reminders_series_current
                    } else {
                        R.string.reminders_series_every
                    }
                ),
                multiline = true
            )
        }
    }
}

/** The editor over a list: a row per reminder with its remove button, "Add reminder" and the custom form. A refused list is never reported. */
@Composable
private fun ReminderEditor(
    kind: ReminderKind,
    reminders: List<Reminder>,
    hour12: Boolean,
    onChange: (List<Reminder>) -> Unit
) {
    val full = reminders.size >= MAX_REMINDERS
    var menuOpen by remember { mutableStateOf(false) }
    var customOpen by remember { mutableStateOf(false) }
    val present = reminders.map { it.code }.toSet()
    fun add(r: Reminder) {
        canonical(reminders + r)?.let(onChange)
    }
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        reminders.forEachIndexed { i, r ->
            val name = reminderLabel(r, hour12)
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Text(name, Modifier.weight(1f))
                IconButton(DopeIcons.X, stringResource(R.string.reminder_remove, name), {
                    onChange(reminders.filterIndexed { j, _ -> j != i })
                })
            }
        }
        Box {
            TextButton(stringResource(R.string.reminder_add), { menuOpen = true }, enabled = !full)
            Menu(menuOpen, { menuOpen = false }) {
                presets(kind).forEach { p ->
                    MenuItem(reminderLabel(p, hour12), {
                        menuOpen = false
                        customOpen = false
                        add(p)
                    }, enabled = p.code !in present)
                }
                MenuItem(stringResource(R.string.reminder_custom), {
                    menuOpen = false
                    customOpen = true
                })
            }
        }
        if (full) Caption(pluralStringResource(R.plurals.reminder_max, MAX_REMINDERS, MAX_REMINDERS))
        if (customOpen && !full) {
            ReminderCustom(kind, present, hour12) {
                customOpen = false
                add(it)
            }
        }
    }
}

private enum class DurationUnit(val minutes: Int) { MINUTES(1), HOURS(HOUR_MIN), DAYS(DAY_MIN) }

/** The custom form: timed, an amount and a unit before the start; all-day, days before (0-28) and a time of day. */
@Composable
private fun ReminderCustom(kind: ReminderKind, present: Set<String>, hour12: Boolean, onAdd: (Reminder) -> Unit) {
    val amount = rememberTextFieldState("1")
    val days = rememberTextFieldState("1")
    var unit by remember { mutableStateOf(DurationUnit.HOURS) }
    var minute by remember { mutableIntStateOf(NINE_AM) }
    var timeOpen by remember { mutableStateOf(false) }
    val text = (if (kind == ReminderKind.TIMED) amount else days).text.toString().trim()
    val form = customForm(kind, text, unit, minute, present)
    val reminder = form.reminder
    val problem = form.problem
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            DopeTextField(
                if (kind == ReminderKind.TIMED) amount else days,
                stringResource(
                    if (kind ==
                        ReminderKind.TIMED
                    ) {
                        R.string.reminder_amount
                    } else {
                        R.string.reminder_days_label
                    }
                ),
                Modifier.width(72.dp),
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number)
            )
            if (kind == ReminderKind.TIMED) {
                Caption(stringResource(R.string.reminder_before_word))
            } else {
                Caption(stringResource(R.string.reminder_days_before_at))
            }
        }
        if (kind == ReminderKind.TIMED) {
            Segmented(
                listOf(
                    DurationUnit.MINUTES to stringResource(R.string.reminder_unit_minutes),
                    DurationUnit.HOURS to stringResource(R.string.reminder_unit_hours),
                    DurationUnit.DAYS to stringResource(R.string.reminder_unit_days)
                ),
                unit,
                { unit = it },
                stringResource(R.string.repeat_unit)
            )
        } else {
            ValueButton(
                formatTime(minute, hour12),
                { timeOpen = !timeOpen },
                stringResource(R.string.reminder_time_label, formatTime(minute, hour12))
            )
            if (timeOpen) TimePicker(minute, hour12, rememberPickerLabels(), { minute = it })
        }
        problem?.let { Caption(it, multiline = true) }
        TextButton(stringResource(R.string.reminder_add_confirm), { reminder?.let(onAdd) }, enabled = reminder != null)
    }
}

private class CustomForm(val reminder: Reminder?, val problem: String?)

/** What the form says, and why it cannot be added (nothing while a field is still empty). */
@Composable
private fun customForm(
    kind: ReminderKind,
    text: String,
    unit: DurationUnit,
    minute: Int,
    present: Set<String>
): CustomForm {
    val whole = stringResource(R.string.reminder_whole)
    val atMost = pluralStringResource(R.plurals.reminder_at_most_days, MAX_DAYS_BEFORE, MAX_DAYS_BEFORE)
    val already = stringResource(R.string.reminder_already)
    if (text.isEmpty()) return CustomForm(null, null)
    val n = text.toIntOrNull()
    if (n == null || n < 0) return CustomForm(null, whole)
    val r = if (kind == ReminderKind.TIMED) {
        if (n.toLong() * unit.minutes > MAX_DAYS_BEFORE.toLong() * DAY_MIN) return CustomForm(null, atMost)
        Reminder.Timed(n * unit.minutes)
    } else {
        if (n > MAX_DAYS_BEFORE) return CustomForm(null, atMost)
        Reminder.AllDay(n, minute)
    }
    return if (r.code in present) CustomForm(null, already) else CustomForm(r, null)
}

@Composable
internal fun rememberPickerLabels(): TimePickerLabels {
    val res = LocalResources.current
    return remember(res) {
        TimePickerLabels(
            { res.getString(R.string.picker_hour, it) },
            { res.getString(R.string.picker_minute, it) },
            res.getString(R.string.picker_am),
            res.getString(R.string.picker_pm)
        )
    }
}
