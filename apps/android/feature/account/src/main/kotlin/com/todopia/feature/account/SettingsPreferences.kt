// Port of the Calendar and Tasks sections of web/src/lib/features/account (CalendarSection.svelte, TasksSection.svelte):
// every control runs a settings command (a synced preference: ADR 0011, no undo step). While the settings row has not
// arrived the controls show their defaults, disabled.
package com.todopia.feature.account

import androidx.compose.runtime.Composable
import androidx.compose.ui.res.stringResource
import com.todopia.appmands.NightHours
import com.todopia.appmands.PreviewSound
import com.todopia.appmands.RunOutcome
import com.todopia.appmands.Runner
import com.todopia.appmands.SettingsCommands
import com.todopia.core.formatTime
import com.todopia.model.settings.CompletionSoundChoice
import com.todopia.model.settings.Preferences
import com.todopia.model.settings.SidebarCoversChoice
import com.todopia.model.settings.TimeFormatChoice
import com.todopia.model.view.NIGHT_STEP
import com.todopia.model.view.Night
import com.todopia.model.view.validNight
import com.todopia.ui.sound.CompletionSoundChoice as UiSound
import java.time.DayOfWeek
import java.time.format.TextStyle
import java.util.Locale

/** The durations the menu offers; the command accepts any valid one (a stored one outside the list shows too). */
private val DURATIONS = listOf(15, 30, 45, 60, 90, 120)

@Composable
internal fun CalendarSection(prefs: Preferences, weekStartRaw: Int, runner: Runner, locale: Locale, enabled: Boolean) {
    val localeDefault = stringResource(R.string.settings_locale_default)
    val weekChoices = (0..7).map { day ->
        Choice(
            day,
            if (day == 0) localeDefault else DayOfWeek.of(day).getDisplayName(TextStyle.FULL_STANDALONE, locale)
        )
    }
    val durations = (DURATIONS + prefs.defaultDurationMin).distinct().sorted()
    val durationChoices = durations.map { Choice(it, durationText(it)) }
    SettingsGroup(null) {
        SettingsRow(stringResource(R.string.settings_week_start), enabled = enabled) {
            val current = weekChoices.first { it.value == weekStartRaw }.label
            ChoiceChip(
                stringResource(R.string.settings_week_start),
                current,
                weekChoices,
                weekStartRaw,
                { runner.run(SettingsCommands.weekStart, it) },
                enabled = enabled
            )
        }
        RowDivider()
        SettingsRow(stringResource(R.string.settings_time_format), enabled = enabled, fill = true) {
            Segmented(
                stringResource(R.string.settings_time_format),
                listOf(
                    Segment(TimeFormatChoice.LOCALE, localeDefault),
                    Segment(TimeFormatChoice.H24, stringResource(R.string.settings_time_24h)),
                    Segment(TimeFormatChoice.H12, stringResource(R.string.settings_time_12h))
                ),
                prefs.timeFormat,
                { runner.run(SettingsCommands.timeFormat, it) },
                enabled = enabled
            )
        }
        RowDivider()
        SettingsRow(
            stringResource(R.string.settings_default_duration),
            hint = stringResource(R.string.settings_default_duration_hint),
            enabled = enabled
        ) {
            ChoiceChip(
                stringResource(R.string.settings_default_duration),
                durationText(prefs.defaultDurationMin),
                durationChoices,
                prefs.defaultDurationMin,
                { runner.run(SettingsCommands.defaultDuration, it) },
                enabled = enabled
            )
        }
        RowDivider()
        SwitchRow(
            stringResource(R.string.settings_highlight_weekends),
            prefs.highlightWeekends,
            { if (it != prefs.highlightWeekends) runner.run(SettingsCommands.toggleWeekends, Unit) },
            enabled = enabled
        )
        RowDivider()
        NightRows(prefs, runner, enabled)
        RowDivider()
        SettingsRow(
            stringResource(R.string.settings_day_progress),
            hint = stringResource(R.string.settings_day_progress_hint),
            enabled = enabled,
            fill = true
        ) {
            Segmented(
                stringResource(R.string.settings_day_progress),
                listOf(
                    Segment(false, stringResource(R.string.settings_day_progress_all)),
                    Segment(true, stringResource(R.string.settings_day_progress_today))
                ),
                prefs.dayProgressTodayOnly,
                { runner.run(SettingsCommands.dayProgressDays, it) },
                enabled = enabled
            )
        }
    }
}

/**
 * Hide the night (spec 2026-11-30 §7): the "Hide night hours" switch (`calendar.toggleNight`) and the range's From / To
 * (every quarter hour, `calendar.nightHours` with both ends). The rule (an hour to 18 hours, `validNight`) is said under
 * the rows; a time that would break it with the other end where it is moves the other end too, keeping the night's
 * length ([nightWithStart], [nightWithEnd]), so any range is reachable from either field.
 */
@Composable
private fun NightRows(prefs: Preferences, runner: Runner, enabled: Boolean) {
    val night = prefs.night
    SwitchRow(
        stringResource(R.string.settings_hide_night),
        night.hidden,
        { if (it != night.hidden) runner.run(SettingsCommands.toggleNight, Unit) },
        hint = stringResource(R.string.settings_hide_night_hint),
        enabled = enabled
    )
    RowDivider()
    val times = (0 until DAY_MINUTES step NIGHT_STEP).toList()
    val from = stringResource(R.string.settings_night_from)
    val to = stringResource(R.string.settings_night_to)
    val moves = stringResource(R.string.settings_night_moves)
    fun choices(other: (Int) -> NightHours, otherEnd: (NightHours) -> Int): List<Choice<Int>> = times.map { m ->
        val next = other(m)
        val moved = otherEnd(next)
        // The rule's consequence named on the row: "To 5:00 PM" when choosing this time moves the other end.
        Choice(
            m,
            formatTime(m, prefs.hour12),
            hint = moved.takeIf {
                it >= 0
            }?.let { moves.format(formatTime(it, prefs.hour12)) }
        )
    }
    SettingsRow(from, hint = stringResource(R.string.settings_night_rule), enabled = enabled) {
        ChoiceChip(
            from,
            formatTime(night.start, prefs.hour12),
            choices({ nightWithStart(night, it) }) { n -> if (n.end != night.end) n.end else -1 },
            night.start,
            { runner.run(SettingsCommands.nightHours, nightWithStart(night, it)) },
            enabled = enabled
        )
    }
    RowDivider()
    SettingsRow(to, enabled = enabled) {
        ChoiceChip(
            to,
            formatTime(night.end, prefs.hour12),
            choices({ nightWithEnd(night, it) }) { n -> if (n.start != night.start) n.start else -1 },
            night.end,
            { runner.run(SettingsCommands.nightHours, nightWithEnd(night, it)) },
            enabled = enabled
        )
    }
}

/** The night starting at [start]: the end kept, or, where that breaks the rule, moved to keep the night's length. */
internal fun nightWithStart(n: Night, start: Int): NightHours =
    if (validNight(start, n.end)) NightHours(start, n.end) else NightHours(start, (start + lengthOf(n)) % DAY_MINUTES)

/** The night ending at [end]: the start kept, or, where that breaks the rule, moved to keep the night's length. */
internal fun nightWithEnd(n: Night, end: Int): NightHours = if (validNight(n.start, end)) {
    NightHours(n.start, end)
} else {
    NightHours((end - lengthOf(n) + DAY_MINUTES) % DAY_MINUTES, end)
}

private fun lengthOf(n: Night): Int = (n.end - n.start + DAY_MINUTES) % DAY_MINUTES

private const val DAY_MINUTES = 1440

/** `15 min`, `1 h`, `1 h 30 min` (the web's `durationLabel`). */
@Composable
private fun durationText(min: Int): String {
    val h = min / 60
    val m = min % 60
    return when {
        h == 0 -> stringResource(R.string.settings_duration_min, m)
        m == 0 -> stringResource(R.string.settings_duration_h, h)
        else -> stringResource(R.string.settings_duration_h_min, h, m)
    }
}

/**
 * Tasks (the web's Tasks section): Title case, the completion sound (choosing one plays it, even the current one),
 * Celebrations and Move completed tasks to today; then "Show in the lists": completed tasks, completed subtasks, notes.
 * The web's "Delete tasks with" (the delete key) has no row here: Android binds no key to delete a task.
 */
@Composable
internal fun TasksSection(prefs: Preferences, runner: Runner, enabled: Boolean, preview: (UiSound) -> Unit) {
    fun chooseSound(choice: CompletionSoundChoice) {
        val out = runner.execute(SettingsCommands.completionSound, choice)
        val played = when (out) {
            is RunOutcome.Ran -> out.info
            is RunOutcome.Effect -> out.value
            RunOutcome.Unavailable, RunOutcome.Paywall, is RunOutcome.Failed -> null
        } as? PreviewSound
        played?.let { preview(it.sound.toUi()) }
    }
    SettingsGroup(null) {
        SwitchRow(
            stringResource(R.string.settings_title_case),
            prefs.titleCase,
            { runner.run(SettingsCommands.titleCase, it) },
            hint = stringResource(R.string.settings_title_case_hint),
            enabled = enabled
        )
        RowDivider()
        SettingsRow(stringResource(R.string.settings_sound), enabled = enabled, fill = true) {
            Segmented(
                stringResource(R.string.settings_sound),
                listOf(
                    Segment(CompletionSoundChoice.BUBBLE, stringResource(R.string.settings_sound_bubble)),
                    Segment(CompletionSoundChoice.GLASS, stringResource(R.string.settings_sound_glass)),
                    Segment(CompletionSoundChoice.OFF, stringResource(R.string.settings_sound_off))
                ),
                prefs.completionSound,
                { chooseSound(it) },
                enabled = enabled
            )
        }
        RowDivider()
        SwitchRow(
            stringResource(R.string.settings_celebrations),
            prefs.celebrations,
            { runner.run(SettingsCommands.celebrations, it) },
            hint = stringResource(R.string.settings_celebrations_hint),
            enabled = enabled
        )
        RowDivider()
        SwitchRow(
            stringResource(R.string.settings_move_done),
            prefs.moveDoneToToday,
            { runner.run(SettingsCommands.moveDoneToToday, it) },
            hint = stringResource(R.string.settings_move_done_hint),
            enabled = enabled
        )
    }
    SettingsGroup(stringResource(R.string.settings_show_in_lists)) {
        SwitchRow(
            stringResource(R.string.settings_hide_completed),
            prefs.hideCompleted,
            { if (it != prefs.hideCompleted) runner.run(SettingsCommands.toggleCompleted, Unit) },
            hint = stringResource(R.string.settings_hide_completed_hint),
            enabled = enabled
        )
        RowDivider()
        SwitchRow(
            stringResource(R.string.settings_hide_completed_subtasks),
            prefs.hideCompletedSubtasks,
            { if (it != prefs.hideCompletedSubtasks) runner.run(SettingsCommands.toggleCompletedSubtasks, Unit) },
            hint = stringResource(R.string.settings_hide_completed_subtasks_hint),
            enabled = enabled
        )
        RowDivider()
        SwitchRow(
            stringResource(R.string.settings_hide_notes),
            prefs.hideNotes,
            { if (it != prefs.hideNotes) runner.run(SettingsCommands.toggleNotes, Unit) },
            hint = stringResource(R.string.settings_hide_notes_hint),
            enabled = enabled
        )
    }
}

/** List covers spec §4.5: the web's "Sidebar covers" (the Tasks screen is the sidebar's port), in Appearance as there. */
@Composable
internal fun SidebarCoversRow(prefs: Preferences, runner: Runner, enabled: Boolean) {
    SettingsRow(
        stringResource(R.string.settings_sidebar_covers),
        hint = stringResource(R.string.settings_sidebar_covers_hint),
        enabled = enabled,
        fill = true
    ) {
        Segmented(
            stringResource(R.string.settings_sidebar_covers),
            listOf(
                Segment(SidebarCoversChoice.PHOTO, stringResource(R.string.settings_covers_photo)),
                Segment(SidebarCoversChoice.THUMBNAIL, stringResource(R.string.settings_covers_thumbnail))
            ),
            prefs.sidebarCovers,
            { runner.run(SettingsCommands.sidebarCovers, it) },
            enabled = enabled
        )
    }
}

private fun CompletionSoundChoice.toUi(): UiSound = when (this) {
    CompletionSoundChoice.BUBBLE -> UiSound.Bubble
    CompletionSoundChoice.GLASS -> UiSound.Glass
    CompletionSoundChoice.OFF -> UiSound.Off
}
