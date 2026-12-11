package com.todopia.model.settings

import com.todopia.core.localeHour12
import com.todopia.core.localeWeekStart
import com.todopia.model.mutation.paths
import com.todopia.model.pbReminders
import com.todopia.model.reader
import com.todopia.model.reminder
import com.todopia.model.reminders.ReminderKind
import com.todopia.model.reminders.remindersOf
import com.todopia.model.view.Night
import java.util.Locale
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue
import todopia.sync.v1.AppIcon
import todopia.sync.v1.CompletionSound
import todopia.sync.v1.CursorSize
import todopia.sync.v1.EntityKind
import todopia.sync.v1.Op
import todopia.sync.v1.SidebarCovers
import todopia.sync.v1.TimeFormat
import todopia.sync.v1.UserSettings

// Port of web/src/lib/model/settings.test.ts
private val locale = Locale.US

private fun row(
    id: String = "s1",
    over: UserSettings.() -> UserSettings = {
        this
    }
) = UserSettings(id = id, user_id = "u1").over()

private fun prefs(s: UserSettings?) = preferences(s, locale)

class PreferencesTest {
    @Test
    fun isTheLocaleDefaultsWhileNoRowIsLoaded() {
        assertEquals(
            Preferences(
                weekStart = localeWeekStart(locale),
                hour12 = localeHour12(locale),
                timeFormat = TimeFormatChoice.LOCALE,
                defaultDurationMin = DEFAULT_DURATION_MIN,
                timezone = "",
                titleCase = false,
                hideCompleted = true,
                completionSound = CompletionSoundChoice.BUBBLE,
                highlightWeekends = false,
                celebrations = true,
                dayProgressTodayOnly = false,
                motto = "",
                showMotto = true,
                hideNotes = false,
                theme = ThemeChoice("", "", ""),
                cursorSize = CursorSizeChoice.MEDIUM
            ),
            prefs(null)
        )
        assertEquals(prefs(null), preferences(reader(), locale))
    }

    @Test
    fun letsAnExplicitRowWin() {
        val p = prefs(row { copy(week_start = 7, time_format = TimeFormat.TIME_FORMAT_H12, default_duration_min = 90) })
        assertEquals(Triple(7, true, 90), Triple(p.weekStart, p.hour12, p.defaultDurationMin))
        assertFalse(p.hideCompleted) // a row's own value, not the no-row default
        val h24 = prefs(row { copy(week_start = 3, time_format = TimeFormat.TIME_FORMAT_H24) })
        assertEquals(3 to false, h24.weekStart to h24.hour12)
    }

    @Test
    fun fillsAnUnspecifiedWeekStartAndTimeFormatFromTheLocale() {
        val p = prefs(row())
        assertEquals(localeWeekStart(locale) to localeHour12(locale), p.weekStart to p.hour12)
        assertEquals(1, preferences(row(), Locale.GERMANY).weekStart)
        assertEquals(7, preferences(row(), Locale.US).weekStart)
    }

    @Test
    fun usesTheDefaultDurationForARowWhoseValueIsNotValid() {
        for (bad in listOf(0, 7, 1445)) {
            assertEquals(
                DEFAULT_DURATION_MIN,
                prefs(
                    row {
                        copy(default_duration_min = bad)
                    }
                ).defaultDurationMin
            )
        }
    }

    @Test
    fun readsTheCompletionSoundBubbleWithoutOneOrWhenUnspecified() {
        fun read(s: CompletionSound) = prefs(row { copy(completion_sound = s) }).completionSound
        assertEquals(CompletionSoundChoice.BUBBLE, read(CompletionSound.COMPLETION_SOUND_BUBBLE))
        assertEquals(CompletionSoundChoice.GLASS, read(CompletionSound.COMPLETION_SOUND_GLASS))
        assertEquals(CompletionSoundChoice.OFF, read(CompletionSound.COMPLETION_SOUND_OFF))
        assertEquals(CompletionSoundChoice.BUBBLE, read(CompletionSound.COMPLETION_SOUND_UNSPECIFIED))
    }

    @Test
    fun readsCursorSizeUnspecifiedAsMedium() {
        fun read(s: CursorSize) = prefs(row { copy(cursor_size = s) }).cursorSize
        assertEquals(CursorSizeChoice.MEDIUM, read(CursorSize.CURSOR_SIZE_UNSPECIFIED))
        assertEquals(CursorSizeChoice.SMALL, read(CursorSize.CURSOR_SIZE_SMALL))
        assertEquals(CursorSizeChoice.MEDIUM, read(CursorSize.CURSOR_SIZE_MEDIUM))
        assertEquals(CursorSizeChoice.BIG, read(CursorSize.CURSOR_SIZE_BIG))
    }

    @Test
    fun readsAppIconUnspecifiedAsPlastic() {
        fun read(s: AppIcon) = prefs(row { copy(app_icon = s) }).appIcon
        assertEquals(AppIconChoice.PLASTIC, prefs(null).appIcon)
        assertEquals(AppIconChoice.PLASTIC, read(AppIcon.APP_ICON_UNSPECIFIED))
        assertEquals(AppIconChoice.PLASTIC, read(AppIcon.APP_ICON_PLASTIC))
        assertEquals(AppIconChoice.REALISTIC, read(AppIcon.APP_ICON_REALISTIC))
        assertEquals(AppIconChoice.STANDARD, read(AppIcon.APP_ICON_STANDARD))
    }

    @Test
    fun nightDefaultsWithoutARowFollowsTheRowAndFallsBackToTheDefaultRangeWhenTheStoredOneIsInvalid() {
        assertEquals(Night(false, 1380, 420), prefs(null).night)
        val on = row { copy(night_hidden = true, night_start_min = 60, night_end_min = 420) }
        assertEquals(Night(true, 60, 420), prefs(on).night)
        for ((a, b) in listOf(0 to 0, 60 to 100, 60 to 90, 1440 to 60, -15 to 420)) {
            val bad = row { copy(night_hidden = true, night_start_min = a, night_end_min = b) }
            assertEquals(Night(true, 1380, 420), prefs(bad).night, "$a-$b")
        }
    }

    @Test
    fun readsSidebarCoversUnspecifiedAsPhoto() {
        fun read(s: SidebarCovers) = prefs(row { copy(sidebar_covers = s) }).sidebarCovers
        assertEquals(SidebarCoversChoice.PHOTO, read(SidebarCovers.SIDEBAR_COVERS_UNSPECIFIED))
        assertEquals(SidebarCoversChoice.PHOTO, read(SidebarCovers.SIDEBAR_COVERS_PHOTO))
        assertEquals(SidebarCoversChoice.THUMBNAIL, read(SidebarCovers.SIDEBAR_COVERS_THUMBNAIL))
        assertEquals(SidebarCoversChoice.PHOTO, preferences(null, java.util.Locale.UK).sidebarCovers)
    }

    @Test
    fun readsTheBooleansAndTheInvertedOnes() {
        val p = prefs(
            row {
                copy(
                    title_case = true,
                    hide_completed = false,
                    highlight_weekends = true,
                    celebrations_off = true,
                    weekly_report_off = true,
                    day_progress_today_only = true,
                    motto = "a",
                    motto_hidden = true,
                    hide_notes = true,
                    hide_completed_subtasks = true,
                    timezone = "Europe/Berlin",
                    theme = "dark",
                    theme_light = "paper",
                    theme_dark = "midnight"
                )
            }
        )
        assertTrue(p.titleCase && p.highlightWeekends && p.dayProgressTodayOnly && p.hideNotes)
        assertTrue(p.hideCompletedSubtasks)
        // Closed subtasks are shown under their parent by default (owner 2026-11-24), with or without a row.
        assertFalse(prefs(null).hideCompletedSubtasks || prefs(row()).hideCompletedSubtasks)
        assertFalse(p.hideCompleted || p.celebrations || p.showMotto || p.weeklyReport)
        assertEquals("a" to "Europe/Berlin", p.motto to p.timezone)
        assertEquals(ThemeChoice("dark", "paper", "midnight"), p.theme)
    }

    @Test
    fun movesCompletedTasksToTodayByDefaultAndReadsDoneKeepsDateInverted() {
        assertTrue(prefs(null).moveDoneToToday && prefs(row()).moveDoneToToday)
        assertFalse(prefs(row { copy(done_keeps_date = true) }).moveDoneToToday)
    }
}

class SettingsBuildersTest {
    private val base = row { copy(week_start = 1, time_format = TimeFormat.TIME_FORMAT_H24, default_duration_min = 60) }

    private fun UserSettings.mut(m: todopia.sync.v1.Mutation?) = assertNotNull(m).also {
        assertEquals(Op.OP_UPDATE, it.op)
        assertEquals(EntityKind.ENTITY_KIND_USER_SETTINGS, it.entity)
        assertEquals(id, it.id)
        assertEquals("", it.client_mut_id)
        assertEquals(id, it.user_settings?.id)
    }

    @Test
    fun setWeekStartIsAOneFieldUpdate() {
        val m = base.mut(setWeekStart(base, 7))
        assertEquals(listOf("week_start"), m.paths)
        assertEquals(7, m.user_settings?.week_start)
        assertNotNull(setWeekStart(base, 0))
        assertNull(setWeekStart(base, 1))
        for (bad in listOf(-1, 8)) assertNull(setWeekStart(base, bad))
    }

    @Test
    fun setTimeFormatMapsTheChoiceAndIsNullWhenUnchanged() {
        val m = base.mut(setTimeFormat(base, TimeFormatChoice.H12))
        assertEquals(listOf("time_format"), m.paths)
        assertEquals(TimeFormat.TIME_FORMAT_H12, m.user_settings?.time_format)
        assertNull(setTimeFormat(base, TimeFormatChoice.H24))
        assertEquals(
            TimeFormat.TIME_FORMAT_UNSPECIFIED,
            setTimeFormat(base, TimeFormatChoice.LOCALE)?.user_settings?.time_format
        )
        assertNull(setTimeFormat(row("s2"), TimeFormatChoice.LOCALE))
    }

    @Test
    fun setDefaultDurationNeeds5To1440InStepsOf5() {
        val m = base.mut(setDefaultDuration(base, 90))
        assertEquals(listOf("default_duration_min"), m.paths)
        assertEquals(90, m.user_settings?.default_duration_min)
        assertNull(setDefaultDuration(base, 60))
        for (bad in listOf(0, 4, 7, 1445, -5)) assertNull(setDefaultDuration(base, bad))
        assertNotNull(setDefaultDuration(base, 5))
        assertNotNull(setDefaultDuration(base, 1440))
        assertTrue(isDefaultDuration(5) && isDefaultDuration(1440) && isDefaultDuration(45))
        assertFalse(isDefaultDuration(0) || isDefaultDuration(1445) || isDefaultDuration(12))
    }

    @Test
    fun theBooleanSettersAreOneFieldUpdatesAndNullWhenUnchanged() {
        val m = base.mut(setTitleCase(base, true))
        assertEquals(listOf("title_case"), m.paths)
        assertEquals(true, m.user_settings?.title_case)
        assertNull(setTitleCase(base, false))
        val on = row("s2") { copy(title_case = true) }
        assertNull(setTitleCase(on, true))
        assertEquals(false, on.mut(setTitleCase(on, false)).user_settings?.title_case)

        assertEquals(listOf("hide_completed"), base.mut(setHideCompleted(base, true)).paths)
        assertNull(setHideCompleted(base, false))
        assertEquals(listOf("hide_notes"), base.mut(setHideNotes(base, true)).paths)
        assertNull(setHideNotes(base, false))
        val subtasks = base.mut(setHideCompletedSubtasks(base, true))
        assertEquals(listOf("hide_completed_subtasks"), subtasks.paths)
        assertEquals(true, subtasks.user_settings?.hide_completed_subtasks)
        assertNull(setHideCompletedSubtasks(base, false))
        assertEquals(listOf("highlight_weekends"), base.mut(setHighlightWeekends(base, true)).paths)
        assertNull(setHighlightWeekends(base, false))
        assertEquals(listOf("day_progress_today_only"), base.mut(setDayProgressTodayOnly(base, true)).paths)
        assertNull(setDayProgressTodayOnly(base, false))
    }

    @Test
    fun celebrationsAndTheMottoLineAreStoredInverted() {
        val m = base.mut(setCelebrations(base, false))
        assertEquals(listOf("celebrations_off"), m.paths)
        assertEquals(true, m.user_settings?.celebrations_off)
        assertNull(setCelebrations(base, true))
        val off = row("s2") { copy(celebrations_off = true) }
        assertNull(setCelebrations(off, false))
        assertEquals(false, off.mut(setCelebrations(off, true)).user_settings?.celebrations_off)

        val keep = base.mut(setMoveDoneToToday(base, false))
        assertEquals(listOf("done_keeps_date"), keep.paths)
        assertEquals(true, keep.user_settings?.done_keeps_date)
        assertNull(setMoveDoneToToday(base, true)) // on by default: nothing changes
        val kept = row("s2") { copy(done_keeps_date = true) }
        assertNull(setMoveDoneToToday(kept, false))
        assertEquals(false, kept.mut(setMoveDoneToToday(kept, true)).user_settings?.done_keeps_date)

        val wr = base.mut(setWeeklyReport(base, false))
        assertEquals(listOf("weekly_report_off"), wr.paths)
        assertEquals(true, wr.user_settings?.weekly_report_off)
        assertNull(setWeeklyReport(base, true)) // on by default: nothing changes
        val wrOff = row("s2") { copy(weekly_report_off = true) }
        assertNull(setWeeklyReport(wrOff, false))
        assertEquals(false, wrOff.mut(setWeeklyReport(wrOff, true)).user_settings?.weekly_report_off)
        assertTrue(prefs(null).weeklyReport && prefs(row()).weeklyReport)
        assertFalse(prefs(row { copy(weekly_report_off = true) }).weeklyReport)

        val s = base.mut(setShowMotto(base, false))
        assertEquals(listOf("motto_hidden"), s.paths)
        assertEquals(true, s.user_settings?.motto_hidden)
        assertNull(setShowMotto(base, true))
        assertNull(setShowMotto(row("s2") { copy(motto_hidden = true) }, false))
    }

    @Test
    fun normalizeMottoJoinsLinesWithOneSpaceTrimsAndCutsToMottoMaxCodePoints() {
        assertEquals(120, MOTTO_MAX)
        assertEquals("a b c d", normalizeMotto("  a\nb\r\nc\rd  "))
        val smile = "🙂"
        assertEquals(smile.repeat(120), normalizeMotto(smile.repeat(130)))
        assertEquals("x".repeat(119), normalizeMotto("x".repeat(119) + " yz"))
        assertEquals("", normalizeMotto("   "))
    }

    @Test
    fun setMottoWritesItNormalisedNullWhenUnchanged() {
        val a = row("s2") { copy(motto = "a") }
        assertNull(setMotto(a, " a "))
        val m = base.mut(setMotto(base, "  not to win\nbut not to lose "))
        assertEquals(listOf("motto"), m.paths)
        assertEquals("not to win but not to lose", m.user_settings?.motto)
        assertEquals("", a.mut(setMotto(a, "")).user_settings?.motto)
    }

    @Test
    fun setThemeWritesTheSingleThemeNullWhenUnchangedEmptyOrMalformed() {
        val m = base.mut(setTheme(base, "dark"))
        assertEquals(listOf("theme"), m.paths)
        assertEquals("dark", m.user_settings?.theme)
        assertNull(setTheme(row("s2") { copy(theme = "dark") }, "dark"))
        assertNull(setTheme(base, ""))
        assertNull(setTheme(base, "Bad Id"))
    }

    @Test
    fun setThemeMatchSystemClearsTheSingleTheme() {
        val m = assertNotNull(setThemeMatchSystem(row("s2") { copy(theme = "dark") }))
        assertEquals(listOf("theme"), m.paths)
        assertEquals("", m.user_settings?.theme)
        assertNull(setThemeMatchSystem(base))
    }

    @Test
    fun setThemePickWritesMatchSystemsPickAndSwitchesASingleThemeToMatchSystem() {
        assertEquals(listOf("theme_dark"), setThemePick(base, ThemeScheme.DARK, "dark")?.paths)
        val single = row("s2") { copy(theme = "light") }
        val m = assertNotNull(setThemePick(single, ThemeScheme.LIGHT, "light"))
        assertEquals(listOf("theme_light", "theme"), m.paths)
        assertEquals("", m.user_settings?.theme)
        assertEquals("light", m.user_settings?.theme_light)
        assertNull(setThemePick(row("s3") { copy(theme_dark = "dark") }, ThemeScheme.DARK, "dark"))
        assertNull(setThemePick(base, ThemeScheme.DARK, "Bad Id"))
        // The same pick on a Single theme only switches to Match system.
        assertEquals(
            listOf("theme"),
            setThemePick(
                row("s4") {
                    copy(theme = "x", theme_dark = "dark")
                },
                ThemeScheme.DARK,
                "dark"
            )?.paths
        )
    }

    @Test
    fun isThemeIdSyntax1To32CharactersOfAZ09AndDash() {
        assertTrue(isThemeIdSyntax("paper") && isThemeIdSyntax("bullet-journal") && isThemeIdSyntax("a".repeat(32)))
        assertFalse(isThemeIdSyntax("") || isThemeIdSyntax("a".repeat(33)) || isThemeIdSyntax("Paper"))
    }

    @Test
    fun setSidebarCoversIsOneFieldUpdateNullWhenUnchanged() {
        val m = base.mut(setSidebarCovers(base, SidebarCoversChoice.THUMBNAIL))
        assertEquals(listOf("sidebar_covers"), m.paths)
        assertEquals(SidebarCovers.SIDEBAR_COVERS_THUMBNAIL, m.user_settings?.sidebar_covers)
        assertEquals(
            SidebarCovers.SIDEBAR_COVERS_PHOTO,
            setSidebarCovers(base, SidebarCoversChoice.PHOTO)?.user_settings?.sidebar_covers
        )
        assertNull(
            setSidebarCovers(
                row("s2") { copy(sidebar_covers = SidebarCovers.SIDEBAR_COVERS_THUMBNAIL) },
                SidebarCoversChoice.THUMBNAIL
            )
        )
    }

    @Test
    fun setAppIconIsAOneFieldUpdate() {
        val m = base.mut(setAppIcon(base, AppIconChoice.REALISTIC))
        assertEquals(listOf("app_icon"), m.paths)
        assertEquals(AppIcon.APP_ICON_REALISTIC, m.user_settings?.app_icon)
        // A row with no stored value reads Plastic, yet choosing Plastic still writes it.
        assertEquals(AppIcon.APP_ICON_PLASTIC, setAppIcon(base, AppIconChoice.PLASTIC)?.user_settings?.app_icon)
        assertNull(setAppIcon(row("s2") { copy(app_icon = AppIcon.APP_ICON_STANDARD) }, AppIconChoice.STANDARD))
    }

    @Test
    fun setNightHiddenIsAOneFieldUpdateNullWhenUnchanged() {
        val m = base.mut(setNightHidden(base, true))
        assertEquals(listOf("night_hidden"), m.paths)
        assertEquals(true, m.user_settings?.night_hidden)
        assertNull(setNightHidden(base, false))
    }

    @Test
    fun setNightHoursAlwaysWritesBothEndsNullWhenUnchangedOrInvalid() {
        val m = base.mut(setNightHours(base, 60, 420))
        assertEquals(setOf("night_start_min", "night_end_min"), m.paths.toSet())
        assertEquals(60 to 420, m.user_settings?.night_start_min to m.user_settings?.night_end_min)
        val same = row("s2") { copy(night_start_min = 60, night_end_min = 420) }
        assertNull(setNightHours(same, 60, 420))
        // One end changed still writes both: no client makes a half range.
        assertEquals(setOf("night_start_min", "night_end_min"), setNightHours(same, 60, 480)?.paths?.toSet())
        for ((a, b) in listOf(60 to 60, 60 to 100, 60 to 90, 1440 to 60, 0 to 1140 + 15, -15 to 420)) {
            assertNull(setNightHours(base, a, b), "$a-$b")
        }
    }

    @Test
    fun setCursorSizeAndSetCompletionSoundAreOneFieldUpdates() {
        val m = base.mut(setCursorSize(base, CursorSizeChoice.BIG))
        assertEquals(listOf("cursor_size"), m.paths)
        assertEquals(CursorSize.CURSOR_SIZE_BIG, m.user_settings?.cursor_size)
        // A row with no stored value reads Medium, yet choosing Medium still writes it.
        assertEquals(
            CursorSize.CURSOR_SIZE_MEDIUM,
            setCursorSize(base, CursorSizeChoice.MEDIUM)?.user_settings?.cursor_size
        )
        assertNull(
            setCursorSize(
                row("s2") {
                    copy(cursor_size = CursorSize.CURSOR_SIZE_SMALL)
                },
                CursorSizeChoice.SMALL
            )
        )

        val g = base.mut(setCompletionSound(base, CompletionSoundChoice.GLASS))
        assertEquals(listOf("completion_sound"), g.paths)
        assertEquals(CompletionSound.COMPLETION_SOUND_GLASS, g.user_settings?.completion_sound)
        assertEquals(
            CompletionSound.COMPLETION_SOUND_OFF,
            setCompletionSound(base, CompletionSoundChoice.OFF)?.user_settings?.completion_sound
        )
        // A row with no stored value (UNSPECIFIED) plays Bubble, yet choosing Bubble still writes it.
        assertEquals(
            CompletionSound.COMPLETION_SOUND_BUBBLE,
            setCompletionSound(base, CompletionSoundChoice.BUBBLE)?.user_settings?.completion_sound
        )
        assertNull(
            setCompletionSound(
                row("s2") {
                    copy(completion_sound = CompletionSound.COMPLETION_SOUND_GLASS)
                },
                CompletionSoundChoice.GLASS
            )
        )
    }
}

class ReminderSettingsTest {
    private val r = row { copy(timezone = "Europe/Berlin", default_reminders_timed = pbReminders("b15")) }

    @Test
    fun setTimeZoneMasksTimezoneAloneNullWhenUnchangedOrNotAZoneTheServerAccepts() {
        val m = assertNotNull(setTimeZone(r, "America/New_York"))
        assertEquals(Op.OP_UPDATE, m.op)
        assertEquals(EntityKind.ENTITY_KIND_USER_SETTINGS, m.entity)
        assertEquals(listOf("timezone"), m.paths)
        assertEquals("America/New_York", m.user_settings?.timezone)
        assertNotNull(setTimeZone(row("s2"), "Europe/Berlin"))
        assertNull(setTimeZone(r, "Europe/Berlin"))
        for (bad in listOf("", "Local", "+01:00", "Mars/Olympus")) assertNull(setTimeZone(r, bad), bad)
    }

    @Test
    fun setDefaultRemindersMasksTheKindsListAloneCanonical() {
        val t = assertNotNull(setDefaultReminders(r, ReminderKind.TIMED, listOf(reminder("b0"), reminder("b60"))))
        assertEquals(listOf("default_reminders_timed"), t.paths)
        assertEquals(listOf(reminder("b60"), reminder("b0")), remindersOf(t.user_settings!!.default_reminders_timed))
        val a = assertNotNull(setDefaultReminders(r, ReminderKind.ALL_DAY, listOf(reminder("d1m540"))))
        assertEquals(listOf("default_reminders_all_day"), a.paths)
        assertEquals(listOf(reminder("d1m540")), remindersOf(a.user_settings!!.default_reminders_all_day))
        assertEquals(listOf("default_reminders_timed"), setDefaultReminders(r, ReminderKind.TIMED, emptyList())?.paths)
    }

    @Test
    fun setDefaultRemindersIsNullWhenUnchangedInvalidOrOfTheOtherKind() {
        assertNull(setDefaultReminders(r, ReminderKind.TIMED, listOf(reminder("b15"))))
        assertNull(setDefaultReminders(r, ReminderKind.ALL_DAY, emptyList()))
        assertNull(setDefaultReminders(r, ReminderKind.TIMED, listOf(reminder("b15"), reminder("b15"))))
        assertNull(
            setDefaultReminders(r, ReminderKind.TIMED, listOf("b0", "b5", "b10", "b15", "b30", "b60").map(::reminder))
        )
        assertNull(setDefaultReminders(r, ReminderKind.TIMED, listOf(reminder("d1m540"))))
        assertNull(setDefaultReminders(r, ReminderKind.ALL_DAY, listOf(reminder("b15"))))
    }
}
