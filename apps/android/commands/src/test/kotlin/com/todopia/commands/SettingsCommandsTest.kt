// Port of the "settings commands (ADR 0011)", "sidebar.toggleCompleted", "sidebar.toggleNotes",
// "sidebar.toggleCompletedSubtasks", "calendar.toggleWeekends", "calendar.dayProgressDays",
// "settings.defaultReminders", "settings.timeZone" cases of web/src/lib/commands/defs/defs.test.ts, and the
// registry's ("registry").
package com.todopia.appmands

import com.todopia.model.mutation.paths
import com.todopia.model.reminders.Reminder
import com.todopia.model.reminders.ReminderKind
import com.todopia.model.settings.AppIconChoice
import com.todopia.model.settings.CompletionSoundChoice
import com.todopia.model.settings.CursorSizeChoice
import com.todopia.model.settings.SidebarCoversChoice
import com.todopia.model.settings.TimeFormatChoice
import java.util.Locale
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue
import todopia.sync.v1.AppIcon
import todopia.sync.v1.CompletionSound
import todopia.sync.v1.Op
import todopia.sync.v1.TimeFormat
import todopia.sync.v1.UserSettings

class SettingsCommandsTest {
    private fun on(row: UserSettings? = settings()) = harness(settings = row)

    private fun row(h: Harness) = h.store.settings!!

    /** A preference: one single-path UPDATE of the row, sent with a fresh id, no undo entry. */
    private fun <A> assertPreference(h: Harness, c: Command<A>, a: A, path: String) {
        assertTrue(h.runner.run(c, a), c.id)
        val m = h.store.calls.last().single()
        assertEquals(Op.OP_UPDATE to "s1", m.op to m.id)
        assertEquals(listOf(path), m.paths, c.id)
        assertTrue(m.client_mut_id.isNotEmpty())
        assertFalse(h.runner.canUndo.value, c.id)
    }

    @Test
    fun everyPreferenceIsOneSinglePathUpdateAndNoUndoStep() {
        val h = on()
        assertPreference(h, SettingsCommands.weekStart, 7, "week_start")
        assertPreference(h, SettingsCommands.timeFormat, TimeFormatChoice.H12, "time_format")
        assertPreference(h, SettingsCommands.defaultDuration, 30, "default_duration_min")
        assertPreference(h, SettingsCommands.timeZone, "Asia/Tokyo", "timezone")
        assertPreference(h, SettingsCommands.titleCase, true, "title_case")
        assertPreference(h, SettingsCommands.completionSound, CompletionSoundChoice.GLASS, "completion_sound")
        assertPreference(h, SettingsCommands.cursorSize, CursorSizeChoice.BIG, "cursor_size")
        assertPreference(h, SettingsCommands.appIcon, AppIconChoice.REALISTIC, "app_icon")
        assertPreference(h, SettingsCommands.sidebarCovers, SidebarCoversChoice.THUMBNAIL, "sidebar_covers")
        assertPreference(h, SettingsCommands.celebrations, false, "celebrations_off")
        assertPreference(h, SettingsCommands.moveDoneToToday, false, "done_keeps_date")
        assertPreference(h, SettingsCommands.weeklyReport, false, "weekly_report_off")
        assertPreference(h, SettingsCommands.theme, "midnight", "theme")
        assertPreference(h, SettingsCommands.themeMatchSystem, Unit, "theme")
        assertPreference(h, SettingsCommands.themeLight, "paper", "theme_light")
        assertPreference(h, SettingsCommands.themeDark, "midnight", "theme_dark")
        assertPreference(h, SettingsCommands.toggleCompleted, Unit, "hide_completed")
        assertPreference(h, SettingsCommands.toggleNotes, Unit, "hide_notes")
        assertPreference(h, SettingsCommands.toggleCompletedSubtasks, Unit, "hide_completed_subtasks")
        assertPreference(h, SettingsCommands.dayProgressDays, true, "day_progress_today_only")
        assertPreference(h, SettingsCommands.toggleWeekends, Unit, "highlight_weekends")
        assertPreference(
            h,
            SettingsCommands.defaultReminders,
            DefaultReminders(ReminderKind.TIMED, listOf(Reminder.Timed(15)), quiet = true),
            "default_reminders_timed"
        )
        val r = row(h)
        assertEquals(7, r.week_start)
        assertEquals(TimeFormat.TIME_FORMAT_H12, r.time_format)
        assertEquals(30, r.default_duration_min)
        assertEquals(CompletionSound.COMPLETION_SOUND_GLASS, r.completion_sound)
        assertEquals(AppIcon.APP_ICON_REALISTIC, r.app_icon)
        assertTrue(r.celebrations_off)
        assertTrue(r.done_keeps_date)
        assertTrue(r.weekly_report_off)
        assertEquals(Triple("", "paper", "midnight"), Triple(r.theme, r.theme_light, r.theme_dark))
        assertTrue(r.hide_notes)
        assertTrue(r.hide_completed_subtasks)
        assertTrue(r.highlight_weekends)
    }

    @Test
    fun everyPreferenceIsUnavailableWhileTheRowIsAbsent() {
        val h = on(null)
        for ((c, a) in listOf<Pair<Command<*>, Any>>(
            SettingsCommands.weekStart to 1,
            SettingsCommands.titleCase to true,
            SettingsCommands.theme to "paper",
            SettingsCommands.appIcon to AppIconChoice.STANDARD,
            SettingsCommands.toggleCompleted to Unit,
            SettingsCommands.toggleNotes to Unit,
            SettingsCommands.toggleCompletedSubtasks to Unit,
            SettingsCommands.toggleWeekends to Unit,
            SettingsCommands.motto to "x",
            SettingsCommands.showMotto to false
        )) {
            @Suppress("UNCHECKED_CAST")
            assertFalse(h.available(c as Command<Any>, a), c.id)
        }
    }

    @Test
    fun moveDoneToTodayIsOnByDefaultSoTurningItOnDoesNothing() {
        val h = on()
        assertEquals(RunOutcome.Unavailable, h.run(SettingsCommands.moveDoneToToday, true))
        assertTrue(h.store.calls.isEmpty())
        assertTrue(h.run(SettingsCommands.moveDoneToToday, false) is RunOutcome.Ran)
        assertTrue(row(h).done_keeps_date)
        assertFalse(on(null).available(SettingsCommands.moveDoneToToday, false))
    }

    @Test
    fun theCurrentValueStaysAvailableAndRunningItDoesNothing() {
        val h = on(settings { it.copy(week_start = 1) })
        assertTrue(h.available(SettingsCommands.weekStart, 1))
        assertEquals(RunOutcome.Unavailable, h.run(SettingsCommands.weekStart, 1))
        assertTrue(h.store.calls.isEmpty())
    }

    @Test
    fun invalidValuesAreUnavailable() {
        val h = on()
        assertFalse(h.available(SettingsCommands.weekStart, 8))
        assertFalse(h.available(SettingsCommands.defaultDuration, 7))
        assertFalse(h.available(SettingsCommands.defaultDuration, 1445))
        assertFalse(h.available(SettingsCommands.timeZone, "Local"))
        assertFalse(h.available(SettingsCommands.timeZone, "Mars/Olympus"))
        assertFalse(h.available(SettingsCommands.theme, "no-such-theme"))
        assertFalse(h.available(SettingsCommands.themeLight, "midnight"), "a dark theme")
        assertFalse(h.available(SettingsCommands.themeDark, "paper"), "a light theme")
        assertFalse(h.available(SettingsCommands.themeMatchSystem, Unit), "already matching the system")
    }

    @Test
    fun aPreferenceLeavesAnEarlierUndoStepAndRedoAsTheyWere() {
        val h = harness(tasks = listOf(top("a", "a")), settings = settings())
        h.run(TaskEditCommands.rename, TaskRename("a", "new"))
        h.run(SettingsCommands.weekStart, 3)
        assertTrue(h.runner.canUndo.value)
        h.runner.undo()
        assertEquals("a", h.task("a")!!.title)
        assertEquals(3, row(h).week_start)
    }

    @Test
    fun hideCompletedFlipsOnlyWhileTheListsAreInView() {
        val h = on(settings { it.copy(hide_completed = true) })
        h.run(SettingsCommands.toggleCompleted, Unit)
        assertFalse(row(h).hide_completed)
        h.env = CommandEnvironment(ZONE, Locale.UK, ::themeScheme, Panel.BACKLOG)
        assertFalse(h.available(SettingsCommands.toggleCompleted, Unit))
    }

    @Test
    fun theMottoIsSavedNormalisedAsOneUndoStep() {
        val h = on(settings { it.copy(motto = "old") })
        h.roundTrip(SettingsCommands.motto, "  one\nline  ")
        assertEquals("one line", row(h).motto)
        assertTrue(h.runner.canUndo.value)
        h.runner.undo()
        assertEquals("old", row(h).motto)
        assertEquals(RunOutcome.Unavailable, h.run(SettingsCommands.motto, " old "), "unchanged once normalised")
    }

    @Test
    fun hidingTheMottoLineIsOneUndoStepThatSaysWhereItComesBack() {
        val h = on()
        assertEquals(RunOutcome.Ran(MottoHidden), h.run(SettingsCommands.showMotto, false))
        assertTrue(row(h).motto_hidden)
        assertTrue(h.runner.canUndo.value)
        h.runner.undo()
        assertFalse(row(h).motto_hidden)
        assertEquals(RunOutcome.Unavailable, h.run(SettingsCommands.showMotto, true))
    }

    @Test
    fun choosingASoundPreviewsItEvenTheCurrentOneOffIsSilent() {
        val h = on(settings { it.copy(completion_sound = CompletionSound.COMPLETION_SOUND_BUBBLE) })
        assertEquals(
            RunOutcome.Effect(PreviewSound(CompletionSoundChoice.BUBBLE)),
            h.run(SettingsCommands.completionSound, CompletionSoundChoice.BUBBLE)
        )
        assertTrue(h.store.calls.isEmpty())
        assertEquals(
            RunOutcome.Ran(PreviewSound(CompletionSoundChoice.GLASS)),
            h.run(SettingsCommands.completionSound, CompletionSoundChoice.GLASS)
        )
        assertEquals(RunOutcome.Ran(null), h.run(SettingsCommands.completionSound, CompletionSoundChoice.OFF))
    }

    @Test
    fun defaultRemindersSetOneKindsListAndSayTheyWereSetUnlessQuietOrNone() {
        val h = on()
        val c = SettingsCommands.defaultReminders
        assertEquals(
            RunOutcome.Ran(DefaultReminderSet),
            h.run(c, DefaultReminders(ReminderKind.ALL_DAY, listOf(Reminder.AllDay(0, 540))))
        )
        assertEquals(1, row(h).default_reminders_all_day.size)
        assertEquals(RunOutcome.Ran(null), h.run(c, DefaultReminders(ReminderKind.ALL_DAY, emptyList())))
        assertTrue(row(h).default_reminders_all_day.isEmpty())
        assertFalse(
            h.available(c, DefaultReminders(ReminderKind.TIMED, listOf(Reminder.AllDay(0, 540)))),
            "the other kind"
        )
        assertFalse(
            h.available(c, DefaultReminders(ReminderKind.TIMED, listOf(Reminder.Timed(5), Reminder.Timed(5)))),
            "a duplicate"
        )
        assertFalse(on(null).available(c, DefaultReminders(ReminderKind.TIMED, emptyList())))
    }

    // Port of the web's "night hours commands" (defs.test.ts).
    @Test
    fun toggleNightFlipsNightHiddenOneMaskedUpdateNotUndoable() {
        val h = on(settings { it.copy(night_start_min = 1380, night_end_min = 420) })
        assertEquals("Hide night hours", SettingsCommands.toggleNight.title)
        assertPreference(h, SettingsCommands.toggleNight, Unit, "night_hidden")
        assertTrue(row(h).night_hidden)
        assertPreference(h, SettingsCommands.toggleNight, Unit, "night_hidden")
        assertFalse(row(h).night_hidden)
    }

    @Test
    fun theNightCommandsAreUnavailableWithoutARow() {
        val h = on(null)
        assertFalse(h.available(SettingsCommands.toggleNight, Unit))
        assertFalse(h.available(SettingsCommands.nightHours, NightHours(60, 420)))
    }

    @Test
    fun nightHoursWritesBothFieldsInOneMaskedUpdateNotUndoable() {
        val h = on(settings { it.copy(night_start_min = 1380, night_end_min = 420) })
        assertTrue(h.runner.run(SettingsCommands.nightHours, NightHours(60, 420)))
        val m = h.store.calls.last().single()
        assertEquals(setOf("night_start_min", "night_end_min"), m.paths.toSet())
        assertEquals(60 to 420, row(h).night_start_min to row(h).night_end_min)
        assertFalse(h.runner.canUndo.value)
        // The same range again: nothing to write.
        assertEquals(RunOutcome.Unavailable, h.run(SettingsCommands.nightHours, NightHours(60, 420)))
    }

    @Test
    fun nightHoursRepairsAnInvalidStoredRangeEvenWithTheShownDefaultValues() {
        val h = on(settings { it.copy(night_start_min = 0, night_end_min = 0) })
        assertTrue(h.runner.run(SettingsCommands.nightHours, NightHours(1380, 420)))
        assertEquals(1380 to 420, row(h).night_start_min to row(h).night_end_min)
    }

    @Test
    fun nightHoursWithAnInvalidRangeRunsNothing() {
        val h = on(settings { it.copy(night_start_min = 1380, night_end_min = 420) })
        for (a in listOf(NightHours(60, 60), NightHours(60, 100), NightHours(60, 90), NightHours(0, 1155))) {
            assertFalse(h.available(SettingsCommands.nightHours, a), "$a")
            assertFalse(h.runner.run(SettingsCommands.nightHours, a), "$a")
        }
        assertTrue(h.store.calls.isEmpty())
    }
}

class CommandsRegistryTest {
    @Test
    fun everyIdIsUniqueAndLooksUpItsCommand() {
        assertEquals(Commands.all.size, Commands.all.map { it.id }.toSet().size)
        for (c in Commands.all) assertEquals(c, Commands[c.id])
        assertNull(Commands["nope"])
        assertTrue(Commands.all.all { it.title.isNotBlank() })
    }

    @Test
    fun theRegistryHoldsTheWebsIdsInTheWebsOrder() {
        val ids = Commands.all.map { it.id }
        val expected = listOf(
            "task.create", "task.rename", "task.toggleDone", "task.toggleWontDo", "task.delete", "task.deleteRepeat",
            "task.move", "task.pickList", "task.setCover", "task.removeCover", "task.useListCover",
            "task.toggleBacklog",
            "task.toNote", "task.toTask",
            "task.setPriority", "task.setDescription", "task.setSchedule", "task.headerMove", "task.unscheduleTo",
            "task.schedulePreset",
            "task.setRepeat", "task.setReminders", "task.skipOccurrence", "task.detachOccurrence", "task.indent",
            "task.outdent", "task.moveUp", "task.moveDown", "task.addTag", "task.removeTag", "task.retag", "tag.rename",
            "tag.setColor", "tag.delete", "tag.trash", "list.create", "list.rename", "list.setColor", "list.setCover",
            "list.removeCover", "list.move",
            "list.delete", "list.trash", "trash.restore", "trash.purge", "trash.purgeNow", "trash.empty",
            "trash.emptyNow", "sidebar.toggleCompleted", "sidebar.toggleNotes", "sidebar.toggleCompletedSubtasks",
            "calendar.dayProgressDays",
            "calendar.toggleWeekends", "calendar.toggleNight", "calendar.nightHours", "settings.weekStart",
            "settings.timeFormat", "settings.defaultDuration",
            "settings.defaultReminders", "settings.timeZone", "settings.titleCase", "settings.completionSound",
            "settings.cursorSize", "settings.appIcon", "settings.sidebarCovers", "settings.celebrations",
            "settings.moveDoneToToday", "settings.weeklyReport", "settings.motto",
            "settings.showMotto", "settings.theme",
            "settings.themeMatchSystem", "settings.themeLight", "settings.themeDark"
        )
        assertEquals(expected, ids)
        assertNotNull(Commands["task.create"])
    }

    @Test
    fun theDataHalvesOfTheQuestionsAreInternal() {
        val internal =
            listOf(
                "task.deleteRepeat",
                "task.setCover",
                "tag.trash",
                "list.setCover",
                "list.trash",
                "trash.purgeNow",
                "trash.emptyNow",
                "settings.motto"
            )
        assertEquals(internal, Commands.all.filter { it.internal }.map { it.id })
    }
}
