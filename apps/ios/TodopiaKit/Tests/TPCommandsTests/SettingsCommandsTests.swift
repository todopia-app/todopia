// Port of apps/android/commands/src/test/kotlin/com/todopia/commands/SettingsCommandsTest.kt
// The "settings commands (ADR 0011)", "sidebar.toggleCompleted", "sidebar.toggleNotes",
// "sidebar.toggleCompletedSubtasks", "calendar.toggleWeekends", "calendar.dayProgressDays",
// "settings.defaultReminders", "settings.timeZone" cases of web/src/lib/commands/defs/defs.test.ts. The registry's
// cases ("registry", Kotlin's `CommandsRegistryTest`) are `CommandsTests.swift`.
import Foundation
import Testing
@testable import TPCommands
import TPCore
import TPModel
import TPProto

@MainActor
struct SettingsCommandsTests {
    private func on(_ row: PbUserSettings? = settings()) -> Harness { harness(settings: row) }

    private func row(_ h: Harness) throws -> PbUserSettings { try #require(h.store.settings) }

    /// A preference: one single-path UPDATE of the row, sent with a fresh id, no undo entry.
    private func assertPreference<A>(
        _ h: Harness,
        _ c: Command<A>,
        _ a: A,
        _ path: String,
        sourceLocation: SourceLocation = #_sourceLocation
    ) throws {
        #expect(h.runner.run(c, a), "\(c.id)", sourceLocation: sourceLocation)
        let last = try #require(h.store.calls.last, sourceLocation: sourceLocation)
        try #require(last.count == 1, "\(c.id)", sourceLocation: sourceLocation)
        let m = last[0]
        #expect(m.op == .update && m.id == "s1", "\(c.id)", sourceLocation: sourceLocation)
        #expect(m.paths == [path], "\(c.id)", sourceLocation: sourceLocation)
        #expect(!m.clientMutID.isEmpty, sourceLocation: sourceLocation)
        #expect(!h.runner.canUndo, "\(c.id)", sourceLocation: sourceLocation)
    }

    @Test func everyPreferenceIsOneSinglePathUpdateAndNoUndoStep() throws {
        let h = on()
        try assertPreference(h, SettingsCommands.weekStart, 7, "week_start")
        try assertPreference(h, SettingsCommands.timeFormat, .h12, "time_format")
        try assertPreference(h, SettingsCommands.defaultDuration, 30, "default_duration_min")
        try assertPreference(h, SettingsCommands.timeZone, "Asia/Tokyo", "timezone")
        try assertPreference(h, SettingsCommands.titleCase, true, "title_case")
        try assertPreference(h, SettingsCommands.completionSound, .glass, "completion_sound")
        try assertPreference(h, SettingsCommands.cursorSize, .big, "cursor_size")
        try assertPreference(h, SettingsCommands.appIcon, .realistic, "app_icon")
        try assertPreference(h, SettingsCommands.sidebarCovers, .thumbnail, "sidebar_covers")
        try assertPreference(h, SettingsCommands.celebrations, false, "celebrations_off")
        try assertPreference(h, SettingsCommands.weeklyReport, false, "weekly_report_off")
        try assertPreference(h, SettingsCommands.moveDoneToToday, false, "done_keeps_date")
        try assertPreference(h, SettingsCommands.theme, "midnight", "theme")
        try assertPreference(h, SettingsCommands.themeMatchSystem, (), "theme")
        try assertPreference(h, SettingsCommands.themeLight, "paper", "theme_light")
        try assertPreference(h, SettingsCommands.themeDark, "midnight", "theme_dark")
        try assertPreference(h, SettingsCommands.toggleCompleted, (), "hide_completed")
        try assertPreference(h, SettingsCommands.toggleNotes, (), "hide_notes")
        try assertPreference(h, SettingsCommands.toggleCompletedSubtasks, (), "hide_completed_subtasks")
        try assertPreference(h, SettingsCommands.dayProgressDays, true, "day_progress_today_only")
        try assertPreference(h, SettingsCommands.toggleWeekends, (), "highlight_weekends")
        try assertPreference(
            h,
            SettingsCommands.defaultReminders,
            DefaultReminders(.timed, [.timed(beforeMin: 15)], quiet: true),
            "default_reminders_timed"
        )
        let r = try row(h)
        #expect(r.weekStart == 7)
        #expect(r.timeFormat == .h12)
        #expect(r.defaultDurationMin == 30)
        #expect(r.completionSound == .glass)
        #expect(r.celebrationsOff)
        #expect(r.doneKeepsDate)
        #expect(r.weeklyReportOff)
        #expect(r.theme == "")
        #expect(r.themeLight == "paper")
        #expect(r.themeDark == "midnight")
        #expect(r.hideNotes)
        #expect(r.hideCompletedSubtasks)
        #expect(r.highlightWeekends)
    }

    @Test func everyPreferenceIsUnavailableWhileTheRowIsAbsent() {
        let h = on(nil)
        let checks: [(String, Bool)] = [
            (SettingsCommands.weekStart.id, h.available(SettingsCommands.weekStart, 1)),
            (SettingsCommands.titleCase.id, h.available(SettingsCommands.titleCase, true)),
            (SettingsCommands.theme.id, h.available(SettingsCommands.theme, "paper")),
            (SettingsCommands.toggleCompleted.id, h.available(SettingsCommands.toggleCompleted)),
            (SettingsCommands.toggleNotes.id, h.available(SettingsCommands.toggleNotes)),
            (SettingsCommands.toggleCompletedSubtasks.id, h.available(SettingsCommands.toggleCompletedSubtasks)),
            (SettingsCommands.toggleWeekends.id, h.available(SettingsCommands.toggleWeekends)),
            (SettingsCommands.motto.id, h.available(SettingsCommands.motto, "x")),
            (SettingsCommands.showMotto.id, h.available(SettingsCommands.showMotto, false)),
        ]
        for (id, available) in checks { #expect(!available, "\(id)") }
    }

    @Test func moveDoneToTodayIsOnByDefaultSoTurningItOnDoesNothing() throws {
        let h = on()
        #expect(h.run(SettingsCommands.moveDoneToToday, true).isUnavailable)
        #expect(h.store.calls.isEmpty)
        #expect(h.run(SettingsCommands.moveDoneToToday, false).ran)
        #expect(try row(h).doneKeepsDate)
        #expect(!on(nil).available(SettingsCommands.moveDoneToToday, false))
    }

    @Test func theCurrentValueStaysAvailableAndRunningItDoesNothing() {
        let h = on(settings { $0.weekStart = 1 })
        #expect(h.available(SettingsCommands.weekStart, 1))
        #expect(h.run(SettingsCommands.weekStart, 1).isUnavailable)
        #expect(h.store.calls.isEmpty)
    }

    @Test func invalidValuesAreUnavailable() {
        let h = on()
        #expect(!h.available(SettingsCommands.weekStart, 8))
        #expect(!h.available(SettingsCommands.defaultDuration, 7))
        #expect(!h.available(SettingsCommands.defaultDuration, 1445))
        #expect(!h.available(SettingsCommands.timeZone, "Local"))
        #expect(!h.available(SettingsCommands.timeZone, "Mars/Olympus"))
        #expect(!h.available(SettingsCommands.theme, "no-such-theme"))
        #expect(!h.available(SettingsCommands.themeLight, "midnight"), "a dark theme")
        #expect(!h.available(SettingsCommands.themeDark, "paper"), "a light theme")
        #expect(!h.available(SettingsCommands.themeMatchSystem), "already matching the system")
    }

    @Test func aPreferenceLeavesAnEarlierUndoStepAndRedoAsTheyWere() throws {
        let h = harness(tasks: [top("a", "a")], settings: settings())
        _ = h.run(TaskEditCommands.rename, TaskRename("a", "new"))
        _ = h.run(SettingsCommands.weekStart, 3)
        #expect(h.runner.canUndo)
        h.runner.undo()
        #expect(try #require(h.task("a")).title == "a")
        #expect(try row(h).weekStart == 3)
    }

    @Test func hideCompletedFlipsOnlyWhileTheListsAreInView() throws {
        let h = on(settings { $0.hideCompleted = true })
        _ = h.run(SettingsCommands.toggleCompleted)
        #expect(try !row(h).hideCompleted)
        h.env = CommandEnvironment(zone: ZONE, locale: UK, themeScheme: themeScheme, panel: .backlog)
        #expect(!h.available(SettingsCommands.toggleCompleted))
    }

    @Test func theMottoIsSavedNormalisedAsOneUndoStep() throws {
        let h = on(settings { $0.motto = "old" })
        try h.roundTrip(SettingsCommands.motto, "  one\nline  ")
        #expect(try row(h).motto == "one line")
        #expect(h.runner.canUndo)
        h.runner.undo()
        #expect(try row(h).motto == "old")
        #expect(h.run(SettingsCommands.motto, " old ").isUnavailable, "unchanged once normalised")
    }

    @Test func hidingTheMottoLineIsOneUndoStepThatSaysWhereItComesBack() throws {
        let h = on()
        let out = h.run(SettingsCommands.showMotto, false)
        #expect(out.ran)
        #expect(out.info == .mottoHidden)
        #expect(try row(h).mottoHidden)
        #expect(h.runner.canUndo)
        h.runner.undo()
        #expect(try !row(h).mottoHidden)
        #expect(h.run(SettingsCommands.showMotto, true).isUnavailable)
    }

    @Test func choosingASoundPreviewsItEvenTheCurrentOneOffIsSilent() {
        let h = on(settings { $0.completionSound = .bubble })
        #expect(h.run(SettingsCommands.completionSound, .bubble).effect == .previewSound(.bubble))
        #expect(h.store.calls.isEmpty)
        let glass = h.run(SettingsCommands.completionSound, .glass)
        #expect(glass.ran)
        #expect(glass.info == .previewSound(.glass))
        let off = h.run(SettingsCommands.completionSound, .off)
        #expect(off.ran)
        #expect(off.info == nil)
    }

    @Test func defaultRemindersSetOneKindsListAndSayTheyWereSetUnlessQuietOrNone() throws {
        let h = on()
        let c = SettingsCommands.defaultReminders
        let set = h.run(c, DefaultReminders(.allDay, [.allDay(daysBefore: 0, minute: 540)]))
        #expect(set.ran)
        #expect(set.info == .defaultReminderSet)
        #expect(try row(h).defaultRemindersAllDay.count == 1)
        let none = h.run(c, DefaultReminders(.allDay, []))
        #expect(none.ran)
        #expect(none.info == nil)
        #expect(try row(h).defaultRemindersAllDay.isEmpty)
        #expect(!h.available(c, DefaultReminders(.timed, [.allDay(daysBefore: 0, minute: 540)])), "the other kind")
        #expect(!h.available(c, DefaultReminders(.timed, [.timed(beforeMin: 5), .timed(beforeMin: 5)])), "a duplicate")
        #expect(!on(nil).available(c, DefaultReminders(.timed, [])))
    }

    // "night hours commands" of defs.test.ts ("Hide the night", spec 2026-11-30 §7).
    private func nightRow(_ over: (inout PbUserSettings) -> Void = { _ in }) -> PbUserSettings {
        settings {
            $0.nightStartMin = 1380
            $0.nightEndMin = 420
            over(&$0)
        }
    }

    @Test func toggleNightFlipsNightHiddenOneMaskedUpdateNotUndoable() throws {
        let h = on(nightRow())
        try assertPreference(h, SettingsCommands.toggleNight, (), "night_hidden")
        #expect(try row(h).nightHidden)
        #expect(h.run(SettingsCommands.toggleNight).ran)
        #expect(try !row(h).nightHidden)
    }

    @Test func theNightCommandsAreUnavailableWithoutASettingsRow() {
        let h = on(nil)
        #expect(!h.available(SettingsCommands.toggleNight))
        #expect(!h.available(SettingsCommands.nightHours, NightHours(start: 60, end: 420)))
        #expect(!h.available(SettingsCommands.toggleNightOpen))
    }

    @Test func nightHoursWritesBothFieldsInOneMaskedUpdateNotUndoable() throws {
        let h = on(nightRow())
        #expect(h.runner.run(SettingsCommands.nightHours, NightHours(start: 60, end: 420)))
        let r = try row(h)
        #expect(r.nightStartMin == 60 && r.nightEndMin == 420)
        #expect(h.store.calls.count == 1)
        #expect(h.store.calls[0][0].paths.sorted() == ["night_end_min", "night_start_min"])
        #expect(!h.runner.canUndo)
        // Unchanged range: nothing.
        #expect(h.run(SettingsCommands.nightHours, NightHours(start: 60, end: 420)).isUnavailable)
    }

    @Test func nightHoursRepairsAnInvalidStoredRangeEvenWithTheShownDefaultValues() throws {
        let h = on(nightRow {
            $0.nightStartMin = 0
            $0.nightEndMin = 0
        })
        #expect(h.run(SettingsCommands.nightHours, NightHours(start: 1380, end: 420)).ran)
        let r = try row(h)
        #expect(r.nightStartMin == 1380 && r.nightEndMin == 420)
    }

    @Test func nightHoursWithAnInvalidRangeRunsNothing() {
        let h = on(nightRow())
        for (a, b) in [(60, 60), (60, 90), (61, 420), (0, 1100), (1500, 420)] {
            #expect(!h.available(SettingsCommands.nightHours, NightHours(start: a, end: b)), "\(a)-\(b)")
            #expect(!h.run(SettingsCommands.nightHours, NightHours(start: a, end: b)).ran, "\(a)-\(b)")
        }
        #expect(h.store.calls.isEmpty)
    }

    /// iOS: the open state is the calendar's (the shell's device state), so the command is the effect the host carries
    /// out (the web flips `ctx.calendar.nightOpen`); available only while the night is hidden, never an undo step.
    @Test func toggleNightOpenIsAvailableOnlyWhileTheNightIsHiddenAndIsAnEffect() {
        let off = on(nightRow { $0.nightHidden = false })
        #expect(!off.available(SettingsCommands.toggleNightOpen))
        #expect(off.run(SettingsCommands.toggleNightOpen).isUnavailable)
        let h = on(nightRow { $0.nightHidden = true })
        #expect(h.available(SettingsCommands.toggleNightOpen))
        #expect(h.run(SettingsCommands.toggleNightOpen).effect == .toggleNightOpen)
        #expect(h.store.calls.isEmpty)
        #expect(!h.runner.canUndo)
    }
}
