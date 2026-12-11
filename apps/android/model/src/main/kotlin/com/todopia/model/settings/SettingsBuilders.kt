// Port of the builders of web/src/lib/model/settings.ts. They mirror `server/internal/planner/settings` (bounds) and
// `server/internal/sync/entity/user_settings.go` (mask paths `week_start, time_format, default_duration_min, title_case,
// hide_completed, completion_sound, highlight_weekends, celebrations_off, day_progress_today_only, motto,
// motto_hidden, hide_notes, hide_completed_subtasks, theme, theme_light, theme_dark, cursor_size, sidebar_covers,
// app_icon, night_hidden, night_start_min, night_end_min, done_keeps_date`, and
// M5c's `timezone, default_reminders_timed, default_reminders_all_day`; the row is created by the server and only
// updated by clients) and leave `client_mut_id` empty for the command runner. Each setter is one UPDATE of the
// settings row `s` with a single-path mask (but [setThemePick] and [setNightHours]), or null when nothing would change
// or the value is not valid. A preference change is no undo step (ADR 0011) except the motto's: that is the command's `undo` flag, not the
// builder's.
package com.todopia.model.settings

import com.todopia.core.isZoneName
import com.todopia.model.mutation.settingsUpdate
import com.todopia.model.reminders.Reminder
import com.todopia.model.reminders.ReminderKind
import com.todopia.model.reminders.canonical
import com.todopia.model.reminders.remindersOf
import com.todopia.model.reminders.sameReminders
import com.todopia.model.reminders.toPb
import com.todopia.model.text.trimEndJs
import com.todopia.model.text.trimJs
import com.todopia.model.view.validNight
import todopia.sync.v1.Mutation
import todopia.sync.v1.UserSettings

/** The longest motto, in code points (the server's `maxMottoRunes`). */
const val MOTTO_MAX = 120

private const val THEME_ID_MAX = 32

private fun update(s: UserSettings, row: UserSettings, vararg paths: String): Mutation =
    settingsUpdate(s.id, row.copy(id = s.id), paths.toList())

/** [day] 0 follows the locale. Null when unchanged or not 0-7. */
fun setWeekStart(s: UserSettings, day: Int): Mutation? =
    if (!isWeekStart(day) || s.week_start == day) null else update(s, UserSettings(week_start = day), "week_start")

/** Null when unchanged. */
fun setTimeFormat(s: UserSettings, choice: TimeFormatChoice): Mutation? =
    if (s.time_format == choice.pb) null else update(s, UserSettings(time_format = choice.pb), "time_format")

/** Null when unchanged or not 5-1440 in steps of 5. */
fun setDefaultDuration(s: UserSettings, min: Int): Mutation? = if (!isDefaultDuration(min) ||
    s.default_duration_min == min
) {
    null
} else {
    update(s, UserSettings(default_duration_min = min), "default_duration_min")
}

/** The zone all-day reminders fire on (M5c). Null when unchanged or not a name the server accepts (`isZoneName`). */
fun setTimeZone(s: UserSettings, zone: String): Mutation? =
    if (!isZoneName(zone) || s.timezone == zone) null else update(s, UserSettings(timezone = zone), "timezone")

/** The default reminders of one kind, canonical (M5c). Null when unchanged, invalid or of the other kind. */
fun setDefaultReminders(s: UserSettings, kind: ReminderKind, list: List<Reminder>): Mutation? {
    val next = canonical(list) ?: return null
    if (next.any { it.kind != kind }) return null
    val timed = kind == ReminderKind.TIMED
    if (sameReminders(
            next,
            remindersOf(if (timed) s.default_reminders_timed else s.default_reminders_all_day)
        )
    ) {
        return null
    }
    return if (timed) {
        update(s, UserSettings(default_reminders_timed = toPb(next)), "default_reminders_timed")
    } else {
        update(s, UserSettings(default_reminders_all_day = toPb(next)), "default_reminders_all_day")
    }
}

/** Null when unchanged. */
fun setTitleCase(s: UserSettings, on: Boolean): Mutation? =
    if (s.title_case == on) null else update(s, UserSettings(title_case = on), "title_case")

/** Null when unchanged. */
fun setHideCompleted(s: UserSettings, on: Boolean): Mutation? =
    if (s.hide_completed == on) null else update(s, UserSettings(hide_completed = on), "hide_completed")

/** Null when unchanged. */
fun setHighlightWeekends(s: UserSettings, on: Boolean): Mutation? =
    if (s.highlight_weekends == on) null else update(s, UserSettings(highlight_weekends = on), "highlight_weekends")

/** Null when unchanged. */
fun setDayProgressTodayOnly(s: UserSettings, on: Boolean): Mutation? = if (s.day_progress_today_only ==
    on
) {
    null
} else {
    update(s, UserSettings(day_progress_today_only = on), "day_progress_today_only")
}

/** Celebrations on / off (the row stores `celebrations_off`). Null when unchanged. */
fun setCelebrations(s: UserSettings, on: Boolean): Mutation? =
    if (s.celebrations_off == !on) null else update(s, UserSettings(celebrations_off = !on), "celebrations_off")

/**
 * Completing a task moves it to the day it is completed (owner 2026-12-11); the row stores the inverse,
 * `done_keeps_date`. Null when unchanged.
 */
fun setMoveDoneToToday(s: UserSettings, on: Boolean): Mutation? =
    if (s.done_keeps_date == !on) null else update(s, UserSettings(done_keeps_date = !on), "done_keeps_date")

/** The weekly report e-mail on / off (the row stores `weekly_report_off`). Null when unchanged. */
fun setWeeklyReport(s: UserSettings, on: Boolean): Mutation? =
    if (s.weekly_report_off == !on) null else update(s, UserSettings(weekly_report_off = !on), "weekly_report_off")

/** Null when unchanged. */
fun setHideNotes(s: UserSettings, on: Boolean): Mutation? =
    if (s.hide_notes == on) null else update(s, UserSettings(hide_notes = on), "hide_notes")

/** Hide the night on / off (spec 2026-11-30). Null when unchanged. */
fun setNightHidden(s: UserSettings, on: Boolean): Mutation? =
    if (s.night_hidden == on) null else update(s, UserSettings(night_hidden = on), "night_hidden")

/**
 * The night's range: both ends in one mutation, never one alone, so no client makes a half range. Null when unchanged
 * (as stored: an invalid stored range showing the default is still repaired) or not [validNight].
 */
fun setNightHours(s: UserSettings, start: Int, end: Int): Mutation? {
    if (!validNight(start, end) || (s.night_start_min == start && s.night_end_min == end)) return null
    return update(s, UserSettings(night_start_min = start, night_end_min = end), "night_start_min", "night_end_min")
}

/** Null when unchanged. */
fun setHideCompletedSubtasks(s: UserSettings, on: Boolean): Mutation? = if (s.hide_completed_subtasks == on) {
    null
} else {
    update(s, UserSettings(hide_completed_subtasks = on), "hide_completed_subtasks")
}

/** The motto line shown / hidden (the row stores `motto_hidden`). Null when unchanged. */
fun setShowMotto(s: UserSettings, on: Boolean): Mutation? =
    if (s.motto_hidden == !on) null else update(s, UserSettings(motto_hidden = !on), "motto_hidden")

/** A motto as stored: line breaks become one space, trimmed, cut to [MOTTO_MAX] code points (the end trimmed again). */
fun normalizeMotto(text: String): String {
    val line = text.replace("\r\n", " ").replace('\r', ' ').replace('\n', ' ').trimJs()
    val cut = if (line.codePointCount(0, line.length) >
        MOTTO_MAX
    ) {
        line.substring(0, line.offsetByCodePoints(0, MOTTO_MAX))
    } else {
        line
    }
    return cut.trimEndJs()
}

/** The normalised motto; null when unchanged. */
fun setMotto(s: UserSettings, text: String): Mutation? {
    val motto = normalizeMotto(text)
    return if (motto == s.motto) null else update(s, UserSettings(motto = motto), "motto")
}

/** Null when unchanged. */
fun setCompletionSound(s: UserSettings, choice: CompletionSoundChoice): Mutation? = if (s.completion_sound ==
    choice.pb
) {
    null
} else {
    update(s, UserSettings(completion_sound = choice.pb), "completion_sound")
}

/** Null when unchanged. A row with no stored value reads Medium, yet choosing Medium still writes it. */
fun setCursorSize(s: UserSettings, choice: CursorSizeChoice): Mutation? =
    if (s.cursor_size == choice.pb) null else update(s, UserSettings(cursor_size = choice.pb), "cursor_size")

/** Null when unchanged. A row with no stored value reads Plastic, yet choosing Plastic still writes it. */
fun setAppIcon(s: UserSettings, choice: AppIconChoice): Mutation? =
    if (s.app_icon == choice.pb) null else update(s, UserSettings(app_icon = choice.pb), "app_icon")

/** Null when unchanged. A row with no stored value reads Photo, yet choosing Photo still writes it (the web's). */
fun setSidebarCovers(s: UserSettings, choice: SidebarCoversChoice): Mutation? =
    if (s.sidebar_covers == choice.pb) null else update(s, UserSettings(sidebar_covers = choice.pb), "sidebar_covers")

/** A theme id as the server accepts it: 1-32 characters of a-z, 0-9 and - (no catalog check). */
fun isThemeIdSyntax(id: String): Boolean =
    id.length in 1..THEME_ID_MAX && id.all { it in 'a'..'z' || it in '0'..'9' || it == '-' }

/** The Single theme; null when unchanged or malformed (`""`, Match system, is [setThemeMatchSystem]). */
fun setTheme(s: UserSettings, id: String): Mutation? =
    if (!isThemeIdSyntax(id) || s.theme == id) null else update(s, UserSettings(theme = id), "theme")

/** Match system (`theme = ""`), keeping its picks; null when already. */
fun setThemeMatchSystem(s: UserSettings): Mutation? =
    if (s.theme.isEmpty()) null else update(s, UserSettings(theme = ""), "theme")

enum class ThemeScheme { LIGHT, DARK }

/**
 * Match system's pick for one scheme. On a Single theme it also switches to Match system in the same mutation: a pick
 * that changes nothing on screen would look broken. Null when unchanged or malformed.
 */
fun setThemePick(s: UserSettings, scheme: ThemeScheme, id: String): Mutation? {
    if (!isThemeIdSyntax(id)) return null
    val same = (if (scheme == ThemeScheme.LIGHT) s.theme_light else s.theme_dark) == id
    if (same && s.theme.isEmpty()) return null
    val paths = ArrayList<String>()
    if (!same) paths.add(if (scheme == ThemeScheme.LIGHT) "theme_light" else "theme_dark")
    if (s.theme.isNotEmpty()) paths.add("theme")
    val row = if (scheme ==
        ThemeScheme.LIGHT
    ) {
        UserSettings(theme_light = id, theme = "")
    } else {
        UserSettings(theme_dark = id, theme = "")
    }
    return update(s, row, *paths.toTypedArray())
}
