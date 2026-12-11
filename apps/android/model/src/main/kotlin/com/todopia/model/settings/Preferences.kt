// Port of the reading half of web/src/lib/model/settings.ts (M3a §5.3, ADR 0011): the `user_settings` row of the
// signed-in user with the locale defaults filling what it leaves unspecified.
package com.todopia.model.settings

import com.todopia.core.localeHour12
import com.todopia.core.localeWeekStart
import com.todopia.model.store.PlannerReader
import com.todopia.model.view.Night
import com.todopia.model.view.validNight
import java.util.Locale
import todopia.sync.v1.AppIcon
import todopia.sync.v1.CompletionSound
import todopia.sync.v1.CursorSize
import todopia.sync.v1.SidebarCovers
import todopia.sync.v1.TimeFormat
import todopia.sync.v1.UserSettings

/** The row's `time_format` as a choice: [LOCALE] follows the locale. */
enum class TimeFormatChoice(val pb: TimeFormat) {
    LOCALE(TimeFormat.TIME_FORMAT_UNSPECIFIED),
    H24(TimeFormat.TIME_FORMAT_H24),
    H12(TimeFormat.TIME_FORMAT_H12)
}

/** The row's `completion_sound` as a choice. */
enum class CompletionSoundChoice(val pb: CompletionSound) {
    BUBBLE(CompletionSound.COMPLETION_SOUND_BUBBLE),
    GLASS(CompletionSound.COMPLETION_SOUND_GLASS),
    OFF(CompletionSound.COMPLETION_SOUND_OFF)
}

/** The row's `cursor_size` as a choice. */
enum class CursorSizeChoice(val pb: CursorSize) {
    SMALL(CursorSize.CURSOR_SIZE_SMALL),
    MEDIUM(CursorSize.CURSOR_SIZE_MEDIUM),
    BIG(CursorSize.CURSOR_SIZE_BIG)
}

/** The row's `app_icon` as a choice (app icons spec 2026-11-29 §4): the theme's icon in a style, or the brand mark. */
enum class AppIconChoice(val pb: AppIcon) {
    PLASTIC(AppIcon.APP_ICON_PLASTIC),
    REALISTIC(AppIcon.APP_ICON_REALISTIC),
    STANDARD(AppIcon.APP_ICON_STANDARD)
}

/** The row's `sidebar_covers` as a choice (list covers spec §4.5): how a cover shows on a list or task row. */
enum class SidebarCoversChoice(val pb: SidebarCovers) {
    PHOTO(SidebarCovers.SIDEBAR_COVERS_PHOTO),
    THUMBNAIL(SidebarCovers.SIDEBAR_COVERS_THUMBNAIL)
}

/** The three synced theme values, raw ("" = Match system / Default); an unknown id reads as Default in the UI. */
data class ThemeChoice(val theme: String, val light: String, val dark: String)

/** What a new member starts with (`planner/settings.Defaults`), also the value while no row is loaded. */
const val DEFAULT_DURATION_MIN = 60

data class Preferences(
    /** ISO weekday, 1 Monday ... 7 Sunday. */
    val weekStart: Int,
    val hour12: Boolean,
    /** The stored choice (a row's `time_format`), for the settings screen. */
    val timeFormat: TimeFormatChoice,
    val defaultDurationMin: Int,
    /** The zone all-day reminders fire on; "" = unknown (none fire). */
    val timezone: String,
    /** Display task titles in Title Case (the stored title is never rewritten). */
    val titleCase: Boolean,
    /** Hide the sidebar lists' completed tasks. */
    val hideCompleted: Boolean,
    /** The sound a completed task plays; [CompletionSoundChoice.OFF] is silent. */
    val completionSound: CompletionSoundChoice,
    /** Shade Saturday and Sunday in the calendar. */
    val highlightWeekends: Boolean,
    /** Celebrations (gamification): on by default (the row stores `celebrations_off`). */
    val celebrations: Boolean,
    /** The day progress ring on today only; off by default (a ring on every day with tasks). */
    val dayProgressTodayOnly: Boolean,
    /** The user's motto, one line always in view; "" = none. */
    val motto: String,
    /** The motto line shown; on by default (the row stores `motto_hidden`). */
    val showMotto: Boolean,
    /** Hide the notes in the sidebar, each with its subtree; off by default. Search still finds them. */
    val hideNotes: Boolean,
    val theme: ThemeChoice,
    /** How big a theme's own pointer shows; medium by default (a web-only setting, synced). */
    val cursorSize: CursorSizeChoice,
    /** How a cover shows on a row of the Tasks screen (the web's sidebar); Photo by default. */
    val sidebarCovers: SidebarCoversChoice = SidebarCoversChoice.PHOTO,
    /**
     * Hide the closed subtasks under an open parent on the Tasks screen (owner 2026-11-24); off by default, so a
     * parent's progress shows in its subtree.
     */
    val hideCompletedSubtasks: Boolean = false,
    /**
     * The synced app icon style (the web's and iOS's); Plastic by default (the chosen theme's icon, [appIconName]).
     * Android's launcher icon is a device choice instead (`:app`'s `LauncherIconPrefs`).
     */
    val appIcon: AppIconChoice = AppIconChoice.PLASTIC,
    /**
     * Hide the night (spec 2026-11-30): the synced switch and the sleep range in minutes of the day, wrapping midnight
     * allowed; off, 23:00-07:00 by default ([nightOf]).
     */
    val night: Night = Night.DEFAULT,
    /**
     * Completing a task moves it to the day it is completed (owner 2026-12-11); on by default (the row stores
     * `done_keeps_date`).
     */
    val moveDoneToToday: Boolean = true,
    /** The weekly report e-mail (retention e-mail spec 2026-12-11): on by default (the row stores `weekly_report_off`). */
    val weeklyReport: Boolean = true
)

/** The stored night; a range that breaks the rule (an unset or half-written one) shows the default. */
fun nightOf(s: UserSettings?): Night {
    val ok = s != null && validNight(s.night_start_min, s.night_end_min)
    return Night(
        hidden = s?.night_hidden ?: false,
        start = if (ok) s.night_start_min else Night.DEFAULT.start,
        end = if (ok) s.night_end_min else Night.DEFAULT.end
    )
}

/** 5-1440 minutes in steps of 5, as the server validates. */
fun isDefaultDuration(min: Int): Boolean = min in MIN_DURATION..MAX_DURATION && min % DURATION_STEP == 0

internal const val MIN_DURATION = 5
internal const val MAX_DURATION = 1440
internal const val DURATION_STEP = 5

/** 0 = follow the locale, 1 Monday ... 7 Sunday. */
fun isWeekStart(day: Int): Boolean = day in 0..7

/** UNSPECIFIED (and an unknown value) plays the default, Bubble. */
private fun completionSoundChoice(s: UserSettings?): CompletionSoundChoice = when (s?.completion_sound) {
    CompletionSound.COMPLETION_SOUND_GLASS -> CompletionSoundChoice.GLASS
    CompletionSound.COMPLETION_SOUND_OFF -> CompletionSoundChoice.OFF
    else -> CompletionSoundChoice.BUBBLE
}

/** UNSPECIFIED (and an unknown value) reads as the default, Medium. */
private fun cursorSizeChoice(s: UserSettings?): CursorSizeChoice = when (s?.cursor_size) {
    CursorSize.CURSOR_SIZE_SMALL -> CursorSizeChoice.SMALL
    CursorSize.CURSOR_SIZE_BIG -> CursorSizeChoice.BIG
    else -> CursorSizeChoice.MEDIUM
}

/** UNSPECIFIED (and an unknown value) reads as the default, Plastic. */
fun appIconChoice(s: UserSettings?): AppIconChoice = when (s?.app_icon) {
    AppIcon.APP_ICON_REALISTIC -> AppIconChoice.REALISTIC
    AppIcon.APP_ICON_STANDARD -> AppIconChoice.STANDARD
    else -> AppIconChoice.PLASTIC
}

private fun timeFormatChoice(s: UserSettings?): TimeFormatChoice = when (s?.time_format) {
    TimeFormat.TIME_FORMAT_H24 -> TimeFormatChoice.H24
    TimeFormat.TIME_FORMAT_H12 -> TimeFormatChoice.H12
    else -> TimeFormatChoice.LOCALE
}

/** The user's preferences; the [locale]'s defaults alone while there is no row (or no user) yet. */
fun preferences(s: UserSettings?, locale: Locale): Preferences = Preferences(
    weekStart = if (s != null && s.week_start > 0) s.week_start else localeWeekStart(locale),
    hour12 = if (s != null && s.time_format != TimeFormat.TIME_FORMAT_UNSPECIFIED) {
        s.time_format == TimeFormat.TIME_FORMAT_H12
    } else {
        localeHour12(locale)
    },
    timeFormat = timeFormatChoice(s),
    defaultDurationMin = if (s != null &&
        isDefaultDuration(s.default_duration_min)
    ) {
        s.default_duration_min
    } else {
        DEFAULT_DURATION_MIN
    },
    timezone = s?.timezone.orEmpty(),
    titleCase = s?.title_case ?: false,
    hideCompleted = s?.hide_completed ?: true, // a new user's default, as the server's row
    completionSound = completionSoundChoice(s),
    highlightWeekends = s?.highlight_weekends ?: false,
    celebrations = !(s?.celebrations_off ?: false),
    dayProgressTodayOnly = s?.day_progress_today_only ?: false,
    motto = s?.motto.orEmpty(),
    showMotto = !(s?.motto_hidden ?: false),
    hideNotes = s?.hide_notes ?: false,
    theme = ThemeChoice(s?.theme.orEmpty(), s?.theme_light.orEmpty(), s?.theme_dark.orEmpty()),
    cursorSize = cursorSizeChoice(s),
    // UNSPECIFIED (and an unknown value) reads as the default, Photo.
    sidebarCovers = if (s?.sidebar_covers ==
        SidebarCovers.SIDEBAR_COVERS_THUMBNAIL
    ) {
        SidebarCoversChoice.THUMBNAIL
    } else {
        SidebarCoversChoice.PHOTO
    },
    hideCompletedSubtasks = s?.hide_completed_subtasks ?: false,
    appIcon = appIconChoice(s),
    night = nightOf(s),
    moveDoneToToday = !(s?.done_keeps_date ?: false),
    weeklyReport = !(s?.weekly_report_off ?: false)
)

/** The preferences of the signed-in user's row in [r]. */
fun preferences(r: PlannerReader, locale: Locale): Preferences = preferences(r.settings, locale)
