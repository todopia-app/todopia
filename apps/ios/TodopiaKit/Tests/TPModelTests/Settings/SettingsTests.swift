// Port of apps/android/model/src/test/kotlin/com/todopia/model/settings/SettingsTest.kt (web/src/lib/model/settings.test.ts)
import Foundation
import Testing
import TPCore
import TPProto
@testable import TPModel

private let us = Locale(identifier: "en_US")

private func row(_ id: String = "s1", _ over: (inout PbUserSettings) -> Void = { _ in }) -> PbUserSettings {
    var s = PbUserSettings()
    s.id = id
    s.userID = "u1"
    over(&s)
    return s
}

private func prefs(_ s: PbUserSettings?) -> Preferences { preferences(s, us) }

struct PreferencesTests {
    @Test func isTheLocaleDefaultsWhileNoRowIsLoaded() {
        #expect(
            prefs(nil) == Preferences(
                weekStart: localeWeekStart(us),
                hour12: localeHour12(us),
                timeFormat: .locale,
                defaultDurationMin: defaultDurationMin,
                timezone: "",
                titleCase: false,
                hideCompleted: true,
                completionSound: .bubble,
                highlightWeekends: false,
                celebrations: true,
                dayProgressTodayOnly: false,
                motto: "",
                showMotto: true,
                hideNotes: false,
                theme: ThemeChoice(theme: "", light: "", dark: ""),
                cursorSize: .medium
            )
        )
        #expect(preferences(reader(), us) == prefs(nil))
    }

    @Test func letsAnExplicitRowWin() {
        let p = prefs(row {
            $0.weekStart = 7
            $0.timeFormat = .h12
            $0.defaultDurationMin = 90
        })
        #expect(p.weekStart == 7 && p.hour12 && p.defaultDurationMin == 90)
        #expect(!p.hideCompleted) // a row's own value, not the no-row default
        let h24 = prefs(row {
            $0.weekStart = 3
            $0.timeFormat = .h24
        })
        #expect(h24.weekStart == 3 && !h24.hour12)
    }

    @Test func fillsAnUnspecifiedWeekStartAndTimeFormatFromTheLocale() {
        let p = prefs(row())
        #expect(p.weekStart == localeWeekStart(us) && p.hour12 == localeHour12(us))
        #expect(preferences(row(), Locale(identifier: "de_DE")).weekStart == 1)
        #expect(preferences(row(), us).weekStart == 7)
    }

    @Test func usesTheDefaultDurationForARowWhoseValueIsNotValid() {
        for bad: UInt32 in [0, 7, 1445] {
            #expect(prefs(row { $0.defaultDurationMin = bad }).defaultDurationMin == defaultDurationMin)
        }
    }

    @Test func readsTheCompletionSoundBubbleWithoutOneOrWhenUnspecified() {
        func read(_ s: PbCompletionSound) -> CompletionSoundChoice { prefs(row { $0.completionSound = s }).completionSound }
        #expect(read(.bubble) == .bubble)
        #expect(read(.glass) == .glass)
        #expect(read(.off) == .off)
        #expect(read(.unspecified) == .bubble)
    }

    @Test func readsCursorSizeUnspecifiedAsMedium() {
        func read(_ s: PbCursorSize) -> CursorSizeChoice { prefs(row { $0.cursorSize = s }).cursorSize }
        #expect(read(.unspecified) == .medium)
        #expect(read(.small) == .small)
        #expect(read(.medium) == .medium)
        #expect(read(.big) == .big)
    }

    @Test func readsAppIconUnspecifiedAsPlastic() {
        func read(_ s: PbAppIcon) -> AppIconChoice { prefs(row { $0.appIcon = s }).appIcon }
        #expect(prefs(nil).appIcon == .plastic)
        #expect(read(.unspecified) == .plastic)
        #expect(read(.plastic) == .plastic)
        #expect(read(.realistic) == .realistic)
        #expect(read(.standard) == .standard)
    }

    @Test func readsSidebarCoversUnspecifiedAsPhoto() {
        func read(_ s: PbSidebarCovers) -> SidebarCoversChoice { prefs(row { $0.sidebarCovers = s }).sidebarCovers }
        #expect(read(.unspecified) == .photo)
        #expect(read(.photo) == .photo)
        #expect(read(.thumbnail) == .thumbnail)
        #expect(preferences(nil, Locale(identifier: "en_GB")).sidebarCovers == .photo)
    }

    @Test func nightDefaultsWithoutARowFollowsTheRowAndFallsBackToTheDefaultRangeWhenTheStoredOneIsInvalid() {
        #expect(prefs(nil).night == Night(hidden: false, start: 1380, end: 420))
        #expect(prefs(row()).night == Night(hidden: false, start: 1380, end: 420))
        let on = prefs(row {
            $0.nightHidden = true
            $0.nightStartMin = 60
            $0.nightEndMin = 420
        })
        #expect(on.night == Night(hidden: true, start: 60, end: 420))
        for (a, b) in [(0, 0), (60, 60), (60, 90), (1380, 400)] {
            let bad = prefs(row {
                $0.nightHidden = true
                $0.nightStartMin = Int32(a)
                $0.nightEndMin = Int32(b)
            })
            #expect(bad.night == Night(hidden: true, start: 1380, end: 420), "\(a)-\(b)")
        }
    }

    @Test func readsTheBooleansAndTheInvertedOnes() {
        let p = prefs(row {
            $0.titleCase = true
            $0.hideCompleted = false
            $0.highlightWeekends = true
            $0.celebrationsOff = true
            $0.dayProgressTodayOnly = true
            $0.motto = "a"
            $0.mottoHidden = true
            $0.hideNotes = true
            $0.hideCompletedSubtasks = true
            $0.timezone = "Europe/Berlin"
            $0.theme = "dark"
            $0.themeLight = "paper"
            $0.themeDark = "midnight"
        })
        #expect(p.titleCase && p.highlightWeekends && p.dayProgressTodayOnly && p.hideNotes)
        #expect(p.hideCompletedSubtasks)
        // Closed subtasks are shown under their parent by default (owner 2026-11-24), with or without a row.
        #expect(!(prefs(nil).hideCompletedSubtasks || prefs(row()).hideCompletedSubtasks))
        #expect(!(p.hideCompleted || p.celebrations || p.showMotto))
        #expect(prefs(nil).weeklyReport && prefs(row()).weeklyReport, "reports are sent by default")
        #expect(!prefs(row { $0.weeklyReportOff = true }).weeklyReport)
        #expect(p.motto == "a" && p.timezone == "Europe/Berlin")
        #expect(p.theme == ThemeChoice(theme: "dark", light: "paper", dark: "midnight"))
    }

    @Test func movesCompletedTasksToTodayByDefaultAndReadsDoneKeepsDateInverted() {
        #expect(prefs(nil).moveDoneToToday && prefs(row()).moveDoneToToday)
        #expect(!prefs(row { $0.doneKeepsDate = true }).moveDoneToToday)
    }
}

struct SettingsBuildersTests {
    private let base = row {
        $0.weekStart = 1
        $0.timeFormat = .h24
        $0.defaultDurationMin = 60
    }

    private func mut(_ s: PbUserSettings, _ m: PbMutation?, sourceLocation: SourceLocation = #_sourceLocation) throws -> PbMutation {
        let m = try #require(m, sourceLocation: sourceLocation)
        #expect(m.op == .update, sourceLocation: sourceLocation)
        #expect(m.entity == .userSettings, sourceLocation: sourceLocation)
        #expect(m.id == s.id, sourceLocation: sourceLocation)
        #expect(m.clientMutID == "", sourceLocation: sourceLocation)
        #expect(m.userSettings.id == s.id, sourceLocation: sourceLocation)
        return m
    }

    @Test func setWeekStartIsAOneFieldUpdate() throws {
        let m = try mut(base, setWeekStart(base, 7))
        #expect(m.paths == ["week_start"])
        #expect(m.userSettings.weekStart == 7)
        #expect(setWeekStart(base, 0) != nil)
        #expect(setWeekStart(base, 1) == nil)
        for bad in [-1, 8] { #expect(setWeekStart(base, bad) == nil) }
    }

    @Test func setTimeFormatMapsTheChoiceAndIsNilWhenUnchanged() throws {
        let m = try mut(base, setTimeFormat(base, .h12))
        #expect(m.paths == ["time_format"])
        #expect(m.userSettings.timeFormat == .h12)
        #expect(setTimeFormat(base, .h24) == nil)
        #expect(setTimeFormat(base, .locale)?.userSettings.timeFormat == .unspecified)
        #expect(setTimeFormat(row("s2"), .locale) == nil)
    }

    @Test func setDefaultDurationNeeds5To1440InStepsOf5() throws {
        let m = try mut(base, setDefaultDuration(base, 90))
        #expect(m.paths == ["default_duration_min"])
        #expect(m.userSettings.defaultDurationMin == 90)
        #expect(setDefaultDuration(base, 60) == nil)
        for bad in [0, 4, 7, 1445, -5] { #expect(setDefaultDuration(base, bad) == nil) }
        #expect(setDefaultDuration(base, 5) != nil)
        #expect(setDefaultDuration(base, 1440) != nil)
        #expect(isDefaultDuration(5) && isDefaultDuration(1440) && isDefaultDuration(45))
        #expect(!(isDefaultDuration(0) || isDefaultDuration(1445) || isDefaultDuration(12)))
    }

    @Test func theBooleanSettersAreOneFieldUpdatesAndNilWhenUnchanged() throws {
        let m = try mut(base, setTitleCase(base, true))
        #expect(m.paths == ["title_case"])
        #expect(m.userSettings.titleCase)
        #expect(setTitleCase(base, false) == nil)
        let on = row("s2") { $0.titleCase = true }
        #expect(setTitleCase(on, true) == nil)
        #expect(!(try mut(on, setTitleCase(on, false))).userSettings.titleCase)

        #expect(try mut(base, setHideCompleted(base, true)).paths == ["hide_completed"])
        #expect(setHideCompleted(base, false) == nil)
        #expect(try mut(base, setHideNotes(base, true)).paths == ["hide_notes"])
        #expect(setHideNotes(base, false) == nil)
        let subtasks = try mut(base, setHideCompletedSubtasks(base, true))
        #expect(subtasks.paths == ["hide_completed_subtasks"])
        #expect(subtasks.userSettings.hideCompletedSubtasks)
        #expect(setHideCompletedSubtasks(base, false) == nil)
        #expect(try mut(base, setHighlightWeekends(base, true)).paths == ["highlight_weekends"])
        #expect(setHighlightWeekends(base, false) == nil)
        #expect(try mut(base, setDayProgressTodayOnly(base, true)).paths == ["day_progress_today_only"])
        #expect(setDayProgressTodayOnly(base, false) == nil)
    }

    @Test func celebrationsAndTheMottoLineAreStoredInverted() throws {
        let m = try mut(base, setCelebrations(base, false))
        #expect(m.paths == ["celebrations_off"])
        #expect(m.userSettings.celebrationsOff)
        #expect(setCelebrations(base, true) == nil)
        let off = row("s2") { $0.celebrationsOff = true }
        #expect(setCelebrations(off, false) == nil)
        #expect(!(try mut(off, setCelebrations(off, true))).userSettings.celebrationsOff)

        let report = try mut(base, setWeeklyReport(base, false))
        #expect(report.paths == ["weekly_report_off"])
        #expect(report.userSettings.weeklyReportOff)
        #expect(setWeeklyReport(base, true) == nil) // on by default: nothing changes
        let silent = row("s2") { $0.weeklyReportOff = true }
        #expect(setWeeklyReport(silent, false) == nil)
        #expect(!(try mut(silent, setWeeklyReport(silent, true))).userSettings.weeklyReportOff)

        let keep = try mut(base, setMoveDoneToToday(base, false))
        #expect(keep.paths == ["done_keeps_date"])
        #expect(keep.userSettings.doneKeepsDate)
        #expect(setMoveDoneToToday(base, true) == nil) // on by default: nothing changes
        let kept = row("s2") { $0.doneKeepsDate = true }
        #expect(setMoveDoneToToday(kept, false) == nil)
        #expect(!(try mut(kept, setMoveDoneToToday(kept, true))).userSettings.doneKeepsDate)

        let s = try mut(base, setShowMotto(base, false))
        #expect(s.paths == ["motto_hidden"])
        #expect(s.userSettings.mottoHidden)
        #expect(setShowMotto(base, true) == nil)
        #expect(setShowMotto(row("s2") { $0.mottoHidden = true }, false) == nil)
    }

    @Test func normalizeMottoJoinsLinesWithOneSpaceTrimsAndCutsToMottoMaxCodePoints() {
        #expect(mottoMax == 120)
        #expect(normalizeMotto("  a\nb\r\nc\rd  ") == "a b c d")
        let smile = "🙂"
        #expect(normalizeMotto(String(repeating: smile, count: 130)) == String(repeating: smile, count: 120))
        #expect(normalizeMotto(String(repeating: "x", count: 119) + " yz") == String(repeating: "x", count: 119))
        #expect(normalizeMotto("   ") == "")
    }

    @Test func setMottoWritesItNormalisedNilWhenUnchanged() throws {
        let a = row("s2") { $0.motto = "a" }
        #expect(setMotto(a, " a ") == nil)
        let m = try mut(base, setMotto(base, "  not to win\nbut not to lose "))
        #expect(m.paths == ["motto"])
        #expect(m.userSettings.motto == "not to win but not to lose")
        #expect(try mut(a, setMotto(a, "")).userSettings.motto == "")
    }

    @Test func setThemeWritesTheSingleThemeNilWhenUnchangedEmptyOrMalformed() throws {
        let m = try mut(base, setTheme(base, "dark"))
        #expect(m.paths == ["theme"])
        #expect(m.userSettings.theme == "dark")
        #expect(setTheme(row("s2") { $0.theme = "dark" }, "dark") == nil)
        #expect(setTheme(base, "") == nil)
        #expect(setTheme(base, "Bad Id") == nil)
    }

    @Test func setThemeMatchSystemClearsTheSingleTheme() throws {
        let m = try #require(setThemeMatchSystem(row("s2") { $0.theme = "dark" }))
        #expect(m.paths == ["theme"])
        #expect(m.userSettings.theme == "")
        #expect(setThemeMatchSystem(base) == nil)
    }

    @Test func setThemePickWritesMatchSystemsPickAndSwitchesASingleThemeToMatchSystem() throws {
        #expect(setThemePick(base, .dark, "dark")?.paths == ["theme_dark"])
        let single = row("s2") { $0.theme = "light" }
        let m = try #require(setThemePick(single, .light, "light"))
        #expect(m.paths == ["theme_light", "theme"])
        #expect(m.userSettings.theme == "")
        #expect(m.userSettings.themeLight == "light")
        #expect(setThemePick(row("s3") { $0.themeDark = "dark" }, .dark, "dark") == nil)
        #expect(setThemePick(base, .dark, "Bad Id") == nil)
        // The same pick on a Single theme only switches to Match system.
        let s4 = row("s4") {
            $0.theme = "x"
            $0.themeDark = "dark"
        }
        #expect(setThemePick(s4, .dark, "dark")?.paths == ["theme"])
    }

    @Test func isThemeIdSyntax1To32CharactersOfAZ09AndDash() {
        #expect(isThemeIdSyntax("paper") && isThemeIdSyntax("bullet-journal") && isThemeIdSyntax(String(repeating: "a", count: 32)))
        #expect(!(isThemeIdSyntax("") || isThemeIdSyntax(String(repeating: "a", count: 33)) || isThemeIdSyntax("Paper")))
    }

    @Test func setSidebarCoversIsOneFieldUpdateNilWhenUnchanged() throws {
        let m = try mut(base, setSidebarCovers(base, .thumbnail))
        #expect(m.paths == ["sidebar_covers"])
        #expect(m.userSettings.sidebarCovers == .thumbnail)
        #expect(setSidebarCovers(base, .photo)?.userSettings.sidebarCovers == .photo)
        #expect(setSidebarCovers(row("s2") { $0.sidebarCovers = .thumbnail }, .thumbnail) == nil)
    }

    @Test func setAppIconIsAOneFieldUpdate() throws {
        let m = try mut(base, setAppIcon(base, .realistic))
        #expect(m.paths == ["app_icon"])
        #expect(m.userSettings.appIcon == .realistic)
        // A row with no stored value reads Plastic, yet choosing Plastic still writes it.
        #expect(setAppIcon(base, .plastic)?.userSettings.appIcon == .plastic)
        #expect(setAppIcon(row("s2") { $0.appIcon = .standard }, .standard) == nil)
    }

    @Test func setNightHiddenIsAOneFieldUpdateAndNilWhenUnchanged() throws {
        let m = try mut(base, setNightHidden(base, true))
        #expect(m.paths == ["night_hidden"])
        #expect(m.userSettings.nightHidden)
        #expect(setNightHidden(base, false) == nil)
    }

    @Test func setNightHoursAlwaysWritesBothEndsNilWhenUnchangedOrInvalid() throws {
        let m = try mut(base, setNightHours(base, start: 60, end: 420))
        #expect(m.paths.sorted() == ["night_end_min", "night_start_min"])
        #expect(m.userSettings.nightStartMin == 60 && m.userSettings.nightEndMin == 420)
        let same = row("s2") {
            $0.nightStartMin = 60
            $0.nightEndMin = 420
        }
        #expect(setNightHours(same, start: 60, end: 420) == nil)
        // One end changed still writes both.
        #expect(setNightHours(same, start: 60, end: 480)?.paths.sorted() == ["night_end_min", "night_start_min"])
        for (a, b) in [(60, 60), (60, 90), (61, 420), (-15, 420), (60, 1440), (0, 1100)] {
            #expect(setNightHours(base, start: a, end: b) == nil, "\(a)-\(b)")
        }
    }

    @Test func setCursorSizeAndSetCompletionSoundAreOneFieldUpdates() throws {
        let m = try mut(base, setCursorSize(base, .big))
        #expect(m.paths == ["cursor_size"])
        #expect(m.userSettings.cursorSize == .big)
        // A row with no stored value reads Medium, yet choosing Medium still writes it.
        #expect(setCursorSize(base, .medium)?.userSettings.cursorSize == .medium)
        #expect(setCursorSize(row("s2") { $0.cursorSize = .small }, .small) == nil)

        let g = try mut(base, setCompletionSound(base, .glass))
        #expect(g.paths == ["completion_sound"])
        #expect(g.userSettings.completionSound == .glass)
        #expect(setCompletionSound(base, .off)?.userSettings.completionSound == .off)
        // A row with no stored value (UNSPECIFIED) plays Bubble, yet choosing Bubble still writes it.
        #expect(setCompletionSound(base, .bubble)?.userSettings.completionSound == .bubble)
        #expect(setCompletionSound(row("s2") { $0.completionSound = .glass }, .glass) == nil)
    }
}

struct ReminderSettingsTests {
    private let r = row {
        $0.timezone = "Europe/Berlin"
        $0.defaultRemindersTimed = pbReminders("b15")
    }

    @Test func setTimeZoneMasksTimezoneAloneNilWhenUnchangedOrNotAZoneTheServerAccepts() throws {
        let m = try #require(setTimeZone(r, "America/New_York"))
        #expect(m.op == .update)
        #expect(m.entity == .userSettings)
        #expect(m.paths == ["timezone"])
        #expect(m.userSettings.timezone == "America/New_York")
        #expect(setTimeZone(row("s2"), "Europe/Berlin") != nil)
        #expect(setTimeZone(r, "Europe/Berlin") == nil)
        for bad in ["", "Local", "+01:00", "Mars/Olympus"] { #expect(setTimeZone(r, bad) == nil, "\(bad)") }
    }

    @Test func setDefaultRemindersMasksTheKindsListAloneCanonical() throws {
        let t = try #require(setDefaultReminders(r, .timed, [reminder("b0"), reminder("b60")]))
        #expect(t.paths == ["default_reminders_timed"])
        #expect(remindersOf(t.userSettings.defaultRemindersTimed) == [reminder("b60"), reminder("b0")])
        let a = try #require(setDefaultReminders(r, .allDay, [reminder("d1m540")]))
        #expect(a.paths == ["default_reminders_all_day"])
        #expect(remindersOf(a.userSettings.defaultRemindersAllDay) == [reminder("d1m540")])
        #expect(setDefaultReminders(r, .timed, [])?.paths == ["default_reminders_timed"])
    }

    @Test func setDefaultRemindersIsNilWhenUnchangedInvalidOrOfTheOtherKind() {
        #expect(setDefaultReminders(r, .timed, [reminder("b15")]) == nil)
        #expect(setDefaultReminders(r, .allDay, []) == nil)
        #expect(setDefaultReminders(r, .timed, [reminder("b15"), reminder("b15")]) == nil)
        #expect(setDefaultReminders(r, .timed, ["b0", "b5", "b10", "b15", "b30", "b60"].map(reminder)) == nil)
        #expect(setDefaultReminders(r, .timed, [reminder("d1m540")]) == nil)
        #expect(setDefaultReminders(r, .allDay, [reminder("b15")]) == nil)
    }
}
