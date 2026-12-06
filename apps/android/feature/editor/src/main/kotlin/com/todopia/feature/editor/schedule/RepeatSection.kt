// The repeat section of the date panel (port of web widgets/schedule/RepeatSection.svelte, M5b spec §6.2): a menu of
// presets, a custom form (every n units, weekdays, the monthly choice), the end, the mode and a preview of the next
// dates. Every control is one `task.setRepeat` of the panel's session (coalesced as one undo step); the section holds
// only what is on screen and reads the rule from the task, so a change another device made shows at once. A subtask and
// a closed task have no repeat: the section is not drawn for them.
package com.todopia.feature.editor.schedule

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.foundation.text.input.setTextAndPlaceCursorAtEnd
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.todopia.core.DayStyle
import com.todopia.core.formatDay
import com.todopia.core.formatWeekday
import com.todopia.core.localDateOfEpochDay
import com.todopia.feature.editor.EditorController
import com.todopia.feature.editor.R
import com.todopia.feature.editor.widgets.Caption
import com.todopia.feature.editor.widgets.Segmented
import com.todopia.feature.editor.widgets.ValueButton
import com.todopia.model.recurrence.Freq
import com.todopia.model.recurrence.Rule
import com.todopia.model.recurrence.parseRule
import com.todopia.model.repeat.RepeatMode
import com.todopia.model.repeat.Series
import com.todopia.model.repeat.repeatModeOf
import com.todopia.ui.Divider
import com.todopia.ui.DopeTextField
import com.todopia.ui.Icon
import com.todopia.ui.Menu
import com.todopia.ui.MenuItem
import com.todopia.ui.Text
import com.todopia.ui.TouchTarget
import com.todopia.ui.icons.DopeIcons
import com.todopia.ui.rememberLatest
import com.todopia.ui.theme.Dope
import java.time.DayOfWeek
import java.time.LocalDate
import java.time.YearMonth
import java.util.Locale
import todopia.sync.v1.Task

private const val NEXT_DATES = 3
private val PREVIEW_WINDOWS = intArrayOf(45, 400, 3700)
private const val DEFAULT_COUNT = 10
private const val DEFAULT_UNTIL_MONTHS = 3L
private val SIMPLE = setOf(PresetKey.DAILY, PresetKey.WEEKLY, PresetKey.MONTHLY_DAY, PresetKey.YEARLY)
private val UNITS = listOf(Freq.DAILY, Freq.WEEKLY, Freq.MONTHLY, Freq.YEARLY)

private enum class EndKind { NEVER, ON, AFTER }

@Composable
internal fun RepeatSection(
    c: EditorController,
    task: Task,
    start: LocalDate,
    weekStart: Int,
    locale: Locale,
    modifier: Modifier = Modifier
) {
    if (task.parent_task_id.isNotEmpty() || task.status == todopia.sync.v1.TaskStatus.TASK_STATUS_DONE ||
        task.status == todopia.sync.v1.TaskStatus.TASK_STATUS_WONT_DO
    ) {
        return
    }
    val rule = if (task.rrule.isEmpty()) null else parseRule(task.rrule)
    val mode = repeatModeOf(task)
    val completion = mode == RepeatMode.COMPLETION
    val presets = panelPresets(start).filter { !completion || it.key in SIMPLE }
    val presetKey = if (rule == null) PresetKey.NONE else presetKeyOf(rule, start)
    var customOpen by remember { mutableStateOf(false) }
    var menuOpen by remember { mutableStateOf(false) }
    val showCustom = rule != null && (customOpen || presetKey == PresetKey.CUSTOM)

    fun run(next: Rule?, nextMode: RepeatMode = mode) {
        c.setRepeat(rruleToWrite(next, nextMode == RepeatMode.COMPLETION, start, weekStart), nextMode)
    }

    fun change(next: Rule, form: Boolean = true) {
        if (form) customOpen = true
        run(next)
    }

    val buttonText = when {
        task.rrule.isEmpty() -> stringResource(R.string.repeat_none)
        rule == null -> stringResource(R.string.repeat_unreadable)
        presetKey != PresetKey.CUSTOM -> presetLabel(presetKey, start, completion, locale)
        else -> ruleDescription(rule, start, completion, locale)
    }

    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Divider()
        Row(
            Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Caption(stringResource(R.string.repeat_caption))
            Box {
                ValueButton(buttonText, { menuOpen = true }, stringResource(R.string.repeat_value, buttonText))
                Menu(menuOpen, { menuOpen = false }) {
                    PresetItem(PresetKey.NONE, task.rrule.isEmpty(), start, completion, locale) {
                        menuOpen = false
                        customOpen = false
                        run(null)
                    }
                    presets.forEach { p ->
                        PresetItem(p.key, presetKey == p.key, start, completion, locale) {
                            menuOpen = false
                            customOpen = false
                            // A preset is a cadence: the end the rule has stays.
                            val base = if (completion) simplify(p.rule) else p.rule
                            run(base.copy(count = rule?.count, until = rule?.until))
                        }
                    }
                    PresetItem(PresetKey.CUSTOM, presetKey == PresetKey.CUSTOM, start, completion, locale) {
                        menuOpen = false
                        customOpen = true
                        // From no repeat the form starts at the weekly preset; from a rule it edits that one.
                        if (rule == null) {
                            val weekly = presets.first { it.key == PresetKey.WEEKLY }.rule
                            run(if (completion) simplify(weekly) else weekly)
                        }
                    }
                }
            }
        }
        if (rule != null) {
            if (showCustom) CustomForm(rule, completion, start, weekStart, locale, ::change)
            EndsField(rule, start, locale, ::change)
            ModeField(completion) { next ->
                if (next != mode) run(if (next == RepeatMode.COMPLETION) simplify(rule) else rule, next)
            }
            Preview(task, rule, completion, locale)
        }
    }
}

@Composable
private fun PresetItem(
    key: PresetKey,
    checked: Boolean,
    start: LocalDate,
    completion: Boolean,
    locale: Locale,
    onClick: () -> Unit
) {
    MenuItem(
        presetLabel(key, start, completion, locale),
        onClick,
        icon = if (checked) DopeIcons.Check else null
    )
}

@Composable
private fun CustomForm(
    rule: Rule,
    completion: Boolean,
    start: LocalDate,
    weekStart: Int,
    locale: Locale,
    change: (Rule, Boolean) -> Unit
) {
    val current by rememberUpdatedState(rule)
    // By identity: `change` is a local function's reference, equal to every other one (ui `rememberLatest`).
    val onChange by rememberLatest(change)
    val interval = rememberTextFieldState(rule.interval.toString())
    // The field keeps its text while it is not a number in range; the rule wins once it changes.
    LaunchedEffect(rule.interval) {
        if (interval.text.toString().toIntOrNull() !=
            rule.interval
        ) {
            interval.setTextAndPlaceCursorAtEnd(rule.interval.toString())
        }
    }
    LaunchedEffect(Unit) {
        snapshotFlow { interval.text.toString().toIntOrNull() }.collect { n ->
            if (n != null && n in 1..99 && n != current.interval) onChange(withInterval(current, n), true)
        }
    }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Caption(stringResource(R.string.repeat_every_caption))
            DopeTextField(
                interval,
                stringResource(R.string.repeat_every_label),
                Modifier.width(72.dp),
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number)
            )
        }
        Segmented(
            UNITS.map { it to unitName(it) },
            rule.freq,
            { onChange(withInterval(rule, rule.interval, it), true) },
            stringResource(R.string.repeat_unit)
        )
        if (rule.freq == Freq.WEEKLY && !completion) {
            WeekdayToggles(rule, start, weekStart, locale, onChange)
        } else if (rule.freq == Freq.MONTHLY && !completion) {
            val monthlyLabel = stringResource(R.string.repeat_monthly_on)
            Column(Modifier.semantics { contentDescription = monthlyLabel }) {
                monthlyChoices(rule, start).forEach { choice ->
                    val label = monthlyChoiceLabel(choice, locale)
                    Row(
                        Modifier
                            .fillMaxWidth()
                            .selectable(choice.checked, role = Role.RadioButton) {
                                onChange(withMonthly(rule, choice.kind, start), true)
                            }
                            .padding(vertical = 2.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        Box(Modifier.width(TouchTarget - 12.dp), contentAlignment = Alignment.Center) {
                            if (choice.checked) Icon(DopeIcons.Check, size = 16.dp)
                        }
                        Text(label, Modifier.weight(1f))
                    }
                }
            }
        }
    }
}

@Composable
private fun unitName(f: Freq): String = stringResource(
    when (f) {
        Freq.DAILY -> R.string.unit_day
        Freq.WEEKLY -> R.string.unit_week
        Freq.MONTHLY -> R.string.unit_month
        Freq.YEARLY -> R.string.unit_year
    }
)

@Composable
private fun WeekdayToggles(
    rule: Rule,
    start: LocalDate,
    weekStart: Int,
    locale: Locale,
    change: (Rule, Boolean) -> Unit
) {
    val colors = Dope.colors
    val days = rule.byDay ?: listOf(start.dayOfWeek)
    val groupLabel = stringResource(R.string.repeat_weekdays_group)
    Row(
        Modifier.fillMaxWidth().semantics { contentDescription = groupLabel },
        horizontalArrangement = Arrangement.spacedBy(4.dp)
    ) {
        repeat(7) { i ->
            val d = DayOfWeek.of((weekStart - 1 + i) % 7 + 1)
            val on = d in days
            Box(
                Modifier
                    .weight(1f)
                    .padding(vertical = 2.dp)
                    .toggleable(on, role = Role.Checkbox) {
                        // At least one stays on.
                        if (!(on && days.size == 1)) {
                            change(withWeekdays(rule, if (on) days - d else days + d, weekStart), true)
                        }
                    }
                    .semantics { contentDescription = weekdayName(d, locale) }
                    .background(if (on) colors.primary else colors.muted, Dope.shapes.control)
                    .padding(vertical = 10.dp),
                contentAlignment = Alignment.Center
            ) {
                Text(
                    formatWeekday(d.value, locale),
                    color = if (on) colors.primaryForeground else colors.mutedForeground,
                    maxLines = 1
                )
            }
        }
    }
}

@Composable
private fun EndsField(rule: Rule, start: LocalDate, locale: Locale, change: (Rule, Boolean) -> Unit) {
    val kind = when {
        rule.count != null -> EndKind.AFTER
        rule.until != null -> EndKind.ON
        else -> EndKind.NEVER
    }
    val count = rememberTextFieldState((rule.count ?: DEFAULT_COUNT).toString())
    val current by rememberUpdatedState(rule)
    // By identity: `change` is a local function's reference, equal to every other one (ui `rememberLatest`).
    val onChange by rememberLatest(change)
    LaunchedEffect(rule.count) {
        rule.count?.let {
            if (count.text.toString().toIntOrNull() !=
                it
            ) {
                count.setTextAndPlaceCursorAtEnd(it.toString())
            }
        }
    }
    LaunchedEffect(Unit) {
        snapshotFlow { count.text.toString().toIntOrNull() }.collect { n ->
            if (n != null && n in 1..999 && n != current.count && current.count != null) {
                onChange(withEnd(current, RuleEnd.After(n)), false)
            }
        }
    }
    var month by remember(rule.until) { mutableStateOf(YearMonth.from(rule.until ?: start)) }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Caption(stringResource(R.string.repeat_ends))
        Segmented(
            listOf(
                EndKind.NEVER to stringResource(R.string.repeat_end_never),
                EndKind.ON to stringResource(R.string.repeat_end_on),
                EndKind.AFTER to stringResource(R.string.repeat_end_after)
            ),
            kind,
            { next ->
                when (next) {
                    // Three months on, ten times: an end the start does not shut out.
                    EndKind.ON -> change(withEnd(rule, RuleEnd.On(start.plusMonths(DEFAULT_UNTIL_MONTHS))), false)

                    EndKind.AFTER -> change(withEnd(rule, RuleEnd.After(DEFAULT_COUNT)), false)

                    EndKind.NEVER -> change(withEnd(rule, RuleEnd.Never), false)
                }
            },
            stringResource(R.string.repeat_ends)
        )
        when (kind) {
            EndKind.ON -> MonthGrid(
                month = month,
                weekStart = 1,
                selectedFrom = rule.until,
                selectedTo = rule.until,
                today = start,
                locale = locale,
                previousLabel = stringResource(R.string.month_previous),
                nextLabel = stringResource(R.string.month_next),
                onPick = { change(withEnd(rule, RuleEnd.On(it)), false) },
                onMonth = { month = it },
                minDay = start
            )

            EndKind.AFTER -> {
                DopeTextField(
                    count,
                    stringResource(R.string.repeat_occurrences),
                    Modifier.width(96.dp),
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number)
                )
                Caption(
                    stringResource(R.string.repeat_counting_from, formatDay(start, DayStyle.CHIP, locale)),
                    multiline = true
                )
            }

            EndKind.NEVER -> Unit
        }
    }
}

@Composable
private fun ModeField(completion: Boolean, onMode: (RepeatMode) -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Caption(stringResource(R.string.repeat_from))
        Segmented(
            listOf(
                RepeatMode.DUE to stringResource(R.string.repeat_from_due),
                RepeatMode.COMPLETION to stringResource(R.string.repeat_from_completion)
            ),
            if (completion) RepeatMode.COMPLETION else RepeatMode.DUE,
            onMode,
            stringResource(R.string.repeat_from)
        )
        if (completion) Caption(stringResource(R.string.repeat_completion_hint), multiline = true)
    }
}

@Composable
private fun Preview(task: Task, rule: Rule, completion: Boolean, locale: Locale) {
    val series = Series.of(task) ?: return
    val text = if (completion) {
        stringResource(R.string.repeat_preview_completion, unitAmount(rule.freq, rule.interval))
    } else {
        // Windows of growing length: a daily rule needs 3 days, a yearly one 3 years.
        var found: List<Int> = emptyList()
        for (span in PREVIEW_WINDOWS) {
            found = series.futureOccurrences(series.anchor + 1, series.anchor + span).take(NEXT_DATES)
            if (found.size == NEXT_DATES) break
        }
        if (found.isEmpty()) {
            stringResource(R.string.repeat_preview_none)
        } else {
            stringResource(
                R.string.repeat_preview_next,
                found.joinToString(" · ") { formatDay(localDateOfEpochDay(it), DayStyle.CHIP, locale) }
            )
        }
    }
    Caption(text, multiline = true)
}
