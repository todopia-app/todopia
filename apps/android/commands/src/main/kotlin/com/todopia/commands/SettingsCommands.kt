// Port of the synced preferences of web/src/lib/commands/defs/settings.ts, defs/sidebar.ts (toggleCompleted,
// toggleNotes, toggleCompletedSubtasks) and defs/calendar.ts (dayProgressDays, toggleWeekends, toggleNight, nightHours)
// (M3a §6.6, ADR 0011):
// one-field UPDATEs of the user's `user_settings` row with `undo = false` (sent through the runner, never on the undo
// stack), except the motto's text and line, which are undoable as on the web. Unavailable while the row has not
// arrived; the current value stays available (a menu keeps all its rows) and running it does nothing.
package com.todopia.appmands

import com.todopia.core.isZoneName
import com.todopia.model.reminders.canonical
import com.todopia.model.settings.AppIconChoice
import com.todopia.model.settings.CompletionSoundChoice
import com.todopia.model.settings.CursorSizeChoice
import com.todopia.model.settings.SidebarCoversChoice
import com.todopia.model.settings.ThemeScheme
import com.todopia.model.settings.TimeFormatChoice
import com.todopia.model.settings.isDefaultDuration
import com.todopia.model.settings.isWeekStart
import com.todopia.model.settings.setAppIcon
import com.todopia.model.settings.setCelebrations
import com.todopia.model.settings.setCompletionSound
import com.todopia.model.settings.setCursorSize
import com.todopia.model.settings.setDayProgressTodayOnly
import com.todopia.model.settings.setDefaultDuration
import com.todopia.model.settings.setDefaultReminders
import com.todopia.model.settings.setHideCompleted
import com.todopia.model.settings.setHideCompletedSubtasks
import com.todopia.model.settings.setHideNotes
import com.todopia.model.settings.setHighlightWeekends
import com.todopia.model.settings.setMotto
import com.todopia.model.settings.setMoveDoneToToday
import com.todopia.model.settings.setNightHidden
import com.todopia.model.settings.setNightHours
import com.todopia.model.settings.setShowMotto
import com.todopia.model.settings.setSidebarCovers
import com.todopia.model.settings.setTheme
import com.todopia.model.settings.setThemeMatchSystem
import com.todopia.model.settings.setThemePick
import com.todopia.model.settings.setTimeFormat
import com.todopia.model.settings.setTimeZone
import com.todopia.model.settings.setTitleCase
import com.todopia.model.settings.setWeekStart
import com.todopia.model.settings.setWeeklyReport
import com.todopia.model.view.validNight
import todopia.sync.v1.Mutation
import todopia.sync.v1.UserSettings

object SettingsCommands {
    /** A preference: available when [valid] and the row has arrived; [set] null (unchanged) does nothing. */
    private fun <A> preference(
        id: String,
        title: String,
        valid: (CommandContext, A) -> Boolean = { _, _ -> true },
        set: (UserSettings, A) -> Mutation?
    ) = Command<A>(
        id = id,
        title = title,
        available = { ctx, a -> ctx.row != null && valid(ctx, a) }
    ) { ctx, a ->
        val row = ctx.row
        if (row == null || !valid(ctx, a)) null else stepOf(set(row, a), undo = false)
    }

    /** 0 follows the locale, 1 Monday ... 7 Sunday. */
    val weekStart = preference<Int>("settings.weekStart", "Week start", { _, d -> isWeekStart(d) }, ::setWeekStart)

    val timeFormat = preference<TimeFormatChoice>("settings.timeFormat", "Time format", set = ::setTimeFormat)

    /** 5-1440 minutes in steps of 5. */
    val defaultDuration = preference<Int>(
        "settings.defaultDuration",
        "Default duration",
        valid = { _, m -> isDefaultDuration(m) },
        set = ::setDefaultDuration
    )

    private fun defaultsValid(a: DefaultReminders): Boolean = canonical(a.reminders)?.all { it.kind == a.kind } == true

    /** M5c A4: one kind's default reminders ([] is "None"); with reminders and not quiet, [DefaultReminderSet] (A23). */
    val defaultReminders = Command<DefaultReminders>(
        id = "settings.defaultReminders",
        title = "Default reminder",
        available = { ctx, a -> ctx.row != null && defaultsValid(a) }
    ) { ctx, a ->
        val row = ctx.row
        val m = if (row == null || !defaultsValid(a)) null else setDefaultReminders(row, a.kind, a.reminders)
        m?.let {
            CommandResult.Data(
                listOf(it),
                undo = false,
                info = if (!a.quiet && a.reminders.isNotEmpty()) DefaultReminderSet else null
            )
        }
    }

    /** M5c A5, A39: the zone all-day reminders fire on. */
    val timeZone =
        preference<String>("settings.timeZone", "Reminder time zone", { _, z -> isZoneName(z) }, ::setTimeZone)

    /** Display titles in Title Case (the stored title never changes). */
    val titleCase = preference<Boolean>("settings.titleCase", "Title case", set = ::setTitleCase)

    /** Choosing a sound plays it, even the current one ([PreviewSound]); Off is silent. */
    val completionSound = Command<CompletionSoundChoice>(
        id = "settings.completionSound",
        title = "Completion sound",
        available = { ctx, _ -> ctx.row != null }
    ) { ctx, a ->
        val row = ctx.row
        val m = row?.let { setCompletionSound(it, a) }
        val preview = if (a == CompletionSoundChoice.OFF) null else PreviewSound(a)
        when {
            row == null -> null
            m != null -> CommandResult.Data(listOf(m), undo = false, info = preview)
            preview != null -> CommandResult.Effect(preview)
            else -> null
        }
    }

    /** How big a theme's own pointer shows (a web-only setting, synced). */
    val cursorSize = preference<CursorSizeChoice>("settings.cursorSize", "Cursor size", set = ::setCursorSize)

    /**
     * The app icon's style (app icons spec §4): the chosen theme's icon in Plastic or Realistic, or the Standard brand
     * mark; the launcher shows it once the app goes to the background (`:app`'s `AppIconSwitcher`).
     */
    val appIcon = preference<AppIconChoice>("settings.appIcon", "App icon", set = ::setAppIcon)

    /** List covers: how a cover shows on a row of the Tasks screen (a photo behind it, or a thumbnail beside it). */
    val sidebarCovers =
        preference<SidebarCoversChoice>("settings.sidebarCovers", "Sidebar covers", set = ::setSidebarCovers)

    /** The gamification switch (the row stores `celebrations_off`). */
    val celebrations = preference<Boolean>("settings.celebrations", "Celebrations", set = ::setCelebrations)

    /**
     * Completing a task moves it to the day it is completed (owner 2026-12-11: the week's done tasks show where they
     * were done; `task.toggleDone` reads it), on by default; the row stores `done_keeps_date`.
     */
    val moveDoneToToday =
        preference<Boolean>("settings.moveDoneToToday", "Move completed tasks to today", set = ::setMoveDoneToToday)

    /** The weekly report e-mail (retention e-mail spec 2026-12-11); the row stores `weekly_report_off`. */
    val weeklyReport = preference<Boolean>("settings.weeklyReport", "Weekly report e-mail", set = ::setWeeklyReport)

    /** The motto as typed, saved normalised: text the user wrote, so one undo step (unlike the switches). */
    val motto = Command<String>(
        id = "settings.motto",
        title = "Set motto",
        internal = true,
        available = { ctx, _ -> ctx.row != null }
    ) { ctx, a -> stepOf(ctx.row?.let { setMotto(it, a) }) }

    /** The motto line shown or hidden, one undo step (owner, 2026-11-20); hiding it says where it comes back ([MottoHidden]). */
    val showMotto = Command<Boolean>(
        id = "settings.showMotto",
        title = "Motto in the top bar",
        available = { ctx, _ -> ctx.row != null }
    ) { ctx, a -> stepOf(ctx.row?.let { setShowMotto(it, a) }, info = if (a) null else MottoHidden) }

    /** The Single theme: a catalogue id. */
    val theme =
        preference<String>("settings.theme", "Theme", { ctx, id -> ctx.env.themeScheme(id) != null }, ::setTheme)

    /** Match system (`theme = ""`), keeping its picks; unavailable when already. */
    val themeMatchSystem = Command<Unit>(
        id = "settings.themeMatchSystem",
        title = "Theme: Match system",
        available = { ctx, _ -> ctx.row?.theme?.isNotEmpty() == true }
    ) { ctx, _ -> stepOf(ctx.row?.let(::setThemeMatchSystem), undo = false) }

    private fun pick(id: String, title: String, scheme: ThemeScheme) = preference<String>(
        id,
        title,
        { ctx, theme -> ctx.env.themeScheme(theme) == scheme }
    ) { row, theme -> setThemePick(row, scheme, theme) }

    /** Match system's pick for light mode; on a Single theme it also switches to Match system. */
    val themeLight = pick("settings.themeLight", "Light mode theme", ThemeScheme.LIGHT)

    val themeDark = pick("settings.themeDark", "Dark mode theme", ThemeScheme.DARK)

    /** Flips the synced "hide completed tasks"; only while the lists are in view. */
    val toggleCompleted = Command<Unit>(
        id = "sidebar.toggleCompleted",
        title = "Hide completed tasks",
        available = { ctx, _ -> ctx.env.panel == Panel.LISTS && ctx.row != null }
    ) { ctx, _ ->
        ctx.row?.takeIf { ctx.env.panel == Panel.LISTS }?.let {
            stepOf(setHideCompleted(it, !it.hide_completed), undo = false)
        }
    }

    /** Flips the synced "hide notes" (notes 2026-11-21). */
    val toggleNotes = Command<Unit>("sidebar.toggleNotes", "Hide notes") { ctx, _ ->
        ctx.row?.let { stepOf(setHideNotes(it, !it.hide_notes), undo = false) }
    }

    /**
     * Flips the synced "hide completed subtasks" (owner 2026-11-24): shown by default, a parent's closed subtasks stay
     * under it on the Tasks screen.
     */
    val toggleCompletedSubtasks =
        Command<Unit>("sidebar.toggleCompletedSubtasks", "Hide completed subtasks") { ctx, _ ->
            ctx.row?.let { stepOf(setHideCompletedSubtasks(it, !it.hide_completed_subtasks), undo = false) }
        }

    /** Day progress rings on every day, or today only (`true`). */
    val dayProgressDays =
        preference<Boolean>("calendar.dayProgressDays", "Day progress", set = ::setDayProgressTodayOnly)

    /** Shade Saturday and Sunday or not (the synced `highlight_weekends`). */
    val toggleWeekends = Command<Unit>("calendar.toggleWeekends", "Highlight weekends") { ctx, _ ->
        ctx.row?.let { stepOf(setHighlightWeekends(it, !it.highlight_weekends), undo = false) }
    }

    /**
     * Hide the night (spec 2026-11-30) on / off: the synced `night_hidden`. The web's title follows the state ("Hide night
     * hours" / "Show night hours"); the Android UI names its switch from its own strings.
     */
    val toggleNight = Command<Unit>("calendar.toggleNight", "Hide night hours") { ctx, _ ->
        ctx.row?.let { stepOf(setNightHidden(it, !it.night_hidden), undo = false) }
    }

    /**
     * The night's range, both ends in one mutation (the calendar's handles and Settings run it). An invalid range
     * (`validNight`) is unavailable; the range as stored is no step. The web's form without arguments (open Settings →
     * Calendar from the palette) has no Android caller.
     */
    val nightHours = preference<NightHours>(
        "calendar.nightHours",
        "Set night hours",
        valid = { _, a -> validNight(a.start, a.end) },
        set = { s, a -> setNightHours(s, a.start, a.end) }
    )
}
