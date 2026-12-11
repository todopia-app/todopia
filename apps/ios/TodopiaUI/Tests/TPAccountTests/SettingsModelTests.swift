// Port of the model-level cases of apps/android/feature/account/src/test/kotlin/com/todopia/feature/account/
// SettingsScreenTest.kt (Calendar, Tasks, Completion, defaults while the row is absent), over the real reader, revisions
// and command runner: each control sends the expected command's mutation, and only that. The views are
// `SettingsViewTests`.
import Foundation
import Observation
import TPCommands
import TPModel
import TPProto
import Testing

@testable import TPAccount

@MainActor
struct SettingsModelTests {
    /// The one mutation of the last step: a single-path UPDATE of the row, no undo entry.
    private func onlyStep(
        _ f: SettingsFixture, path: String, sourceLocation: SourceLocation = #_sourceLocation
    ) throws -> PbMutation {
        let step = try #require(f.lastStep, sourceLocation: sourceLocation)
        try #require(step.count == 1, sourceLocation: sourceLocation)
        let m = step[0]
        #expect(m.op == .update && m.entity == .userSettings && m.id == "s1", sourceLocation: sourceLocation)
        #expect(m.mask.paths == [path], sourceLocation: sourceLocation)
        #expect(!m.clientMutID.isEmpty, "the runner stamped it", sourceLocation: sourceLocation)
        #expect(!f.runner.canUndo, "a preference is no undo step", sourceLocation: sourceLocation)
        return m
    }

    // MARK: Before the row arrives

    @Test func withoutTheRowTheValuesAreTheDocumentedDefaultsAndNothingRuns() {
        let f = SettingsFixture(row: nil)
        let m = f.model()
        #expect(!m.isLoaded)
        let p = m.preferences
        #expect(p.weekStart == 7, "en_US starts on Sunday")
        #expect(p.hour12 && p.timeFormat == .locale)
        #expect(p.defaultDurationMin == 60)
        #expect(p.hideCompleted, "a new user's default")
        #expect(!p.hideNotes && !p.hideCompletedSubtasks && !p.titleCase && !p.highlightWeekends)
        #expect(p.celebrations && !p.dayProgressTodayOnly)
        #expect(p.completionSound == .bubble && p.sidebarCovers == .photo)
        #expect(m.weekStart == 0)
        #expect(m.themeMode == .matchSystem)
        m.setWeekStart(1)
        m.setTitleCase(true)
        m.setHideNotes(true)
        m.setCelebrations(false)
        m.setCompletionSound(.glass)
        #expect(f.store.calls.isEmpty, "the commands are unavailable until the row has arrived")
        #expect(f.previews.isEmpty)
    }

    @Test func theRowArrivingLoadsTheScreenAndItsValues() {
        let f = SettingsFixture(row: nil)
        let m = f.model()
        #expect(
            invalidates({ m.isLoaded }, by: { f.store.bootstrap(settingsRow { $0.titleCase = true }) }),
            "a view reading isLoaded recomputes"
        )
        #expect(m.isLoaded && m.preferences.titleCase)
    }

    @Test func aChangeFromAnotherDeviceRecomputesTheViewsThatReadIt() {
        let f = SettingsFixture()
        let m = f.model()
        #expect(invalidates({ m.preferences.highlightWeekends }, by: {
            f.store.deliver([remoteUpdate(["highlight_weekends"]) { $0.highlightWeekends = true }])
        }))
        #expect(m.preferences.highlightWeekends)
    }

    // MARK: Calendar

    @Test func weekStartRunsTheCommandAndFollowsTheDeviceAtZero() throws {
        let f = SettingsFixture()
        let m = f.model()
        #expect(m.weekStart == 0)
        m.setWeekStart(1)
        #expect(try onlyStep(f, path: "week_start").userSettings.weekStart == 1)
        #expect(m.weekStart == 1 && m.preferences.weekStart == 1)
        m.setWeekStart(0)
        #expect(f.row?.weekStart == 0)
        #expect(m.preferences.weekStart == 7, "back to the locale's")
        m.setWeekStart(0)
        #expect(f.store.calls.count == 2, "unchanged sends nothing")
    }

    @Test func weekStartOffersTheDeviceDefaultThenEveryDayNamedInTheLocale() {
        let en = SettingsFixture().model()
        #expect(en.weekStartOptions.map(\.value) == Array(0...7))
        #expect(en.weekStartOptions.map(\.title) == [
            "Device default", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday",
        ])
        let de = SettingsFixture(locale: Locale(identifier: "de_DE")).model()
        #expect(de.weekStartOptions[1].title == "Montag" && de.weekStartOptions[7].title == "Sonntag")
    }

    @Test func timeFormatIsDeviceDefaultTwentyFourOrTwelveHour() throws {
        let f = SettingsFixture()
        let m = f.model()
        #expect(m.timeFormatOptions.map(\.value) == [.locale, .h24, .h12])
        #expect(m.timeFormatOptions.map(\.title) == ["Device default", "24-hour", "12-hour"])
        m.setTimeFormat(.h24)
        #expect(try onlyStep(f, path: "time_format").userSettings.timeFormat == .h24)
        #expect(!m.preferences.hour12)
        m.setTimeFormat(.h12)
        #expect(f.row?.timeFormat == .h12 && m.preferences.hour12)
        m.setTimeFormat(.locale)
        #expect(f.row?.timeFormat == .unspecified)
    }

    @Test func theDefaultDurationMenuKeepsAStoredValueOutsideItsList() throws {
        let f = SettingsFixture()
        let m = f.model()
        #expect(m.durationOptions.map(\.value) == [15, 30, 45, 60, 90, 120])
        #expect(m.durationOptions.map(\.title) == ["15 min", "30 min", "45 min", "1 h", "1 h 30 min", "2 h"])
        m.setDefaultDuration(45)
        #expect(try onlyStep(f, path: "default_duration_min").userSettings.defaultDurationMin == 45)
        f.store.deliver([remoteUpdate(["default_duration_min"]) { $0.defaultDurationMin = 50 }])
        #expect(m.durationOptions.map(\.value) == [15, 30, 45, 50, 60, 90, 120])
        m.setDefaultDuration(7) // not a step of 5: refused
        #expect(f.store.calls.count == 1)
    }

    @Test func highlightWeekendsAndDayProgressRunTheirCommands() throws {
        let f = SettingsFixture()
        let m = f.model()
        m.setHighlightWeekends(true)
        #expect(try onlyStep(f, path: "highlight_weekends").userSettings.highlightWeekends)
        m.setHighlightWeekends(true)
        #expect(f.store.calls.count == 1, "a switch already on sends nothing")
        m.setHighlightWeekends(false)
        #expect(f.row?.highlightWeekends == false && f.store.calls.count == 2)

        #expect(m.dayProgressOptions.map(\.title) == ["Every day", "Today only"])
        m.setDayProgressTodayOnly(true)
        #expect(try onlyStep(f, path: "day_progress_today_only").userSettings.dayProgressTodayOnly)
        m.setDayProgressTodayOnly(false)
        #expect(f.row?.dayProgressTodayOnly == false)
    }

    @Test func theNightSwitchAndItsRangeRunTheirCommandsAndAnInvalidRangeIsRefused() throws {
        let f = SettingsFixture()
        let m = f.model()
        #expect(m.preferences.night == Night(hidden: false, start: 1380, end: 420))
        m.setNightHidden(true)
        #expect(try onlyStep(f, path: "night_hidden").userSettings.nightHidden)
        m.setNightHidden(true)
        #expect(f.store.calls.count == 1, "a switch already on sends nothing")
        #expect(m.nightTimeOptions.count == 96)
        #expect(m.nightTimeOptions.first?.value == 0 && m.nightTimeOptions[4].value == 60)
        m.setNightStart(60)
        let step = try #require(f.lastStep)
        #expect(step.count == 1 && step[0].mask.paths.sorted() == ["night_end_min", "night_start_min"])
        #expect(f.row?.nightStartMin == 60 && f.row?.nightEndMin == 420)
        #expect(!m.nightRefused)
        // 07:30 for the start leaves 0 hours: refused with the rule, nothing saved.
        m.setNightStart(420)
        #expect(m.nightRefused)
        #expect(f.store.calls.count == 2)
        m.setNightEnd(480)
        #expect(!m.nightRefused && f.row?.nightEndMin == 480)
    }

    // MARK: Tasks

    @Test func theTaskSwitchesRunTheirCommands() throws {
        let f = SettingsFixture(row: settingsRow { $0.hideCompleted = true }) // the server creates the row with it on
        let m = f.model()
        #expect(m.preferences.hideCompleted)
        m.setHideCompleted(false)
        #expect(try onlyStep(f, path: "hide_completed").userSettings.hideCompleted == false)
        m.setHideNotes(true)
        #expect(try onlyStep(f, path: "hide_notes").userSettings.hideNotes)
        m.setHideCompletedSubtasks(true)
        #expect(try onlyStep(f, path: "hide_completed_subtasks").userSettings.hideCompletedSubtasks)
        m.setTitleCase(true)
        #expect(try onlyStep(f, path: "title_case").userSettings.titleCase)
        let p = m.preferences
        #expect(!p.hideCompleted && p.hideNotes && p.hideCompletedSubtasks && p.titleCase)
        m.setHideNotes(false)
        #expect(f.row?.hideNotes == false)
        #expect(f.store.calls.count == 5)
    }

    @Test func sidebarCoversIsAPhotoOrAThumbnail() throws {
        let f = SettingsFixture()
        let m = f.model()
        #expect(m.sidebarCoversOptions.map(\.value) == [.photo, .thumbnail])
        m.setSidebarCovers(.thumbnail)
        #expect(try onlyStep(f, path: "sidebar_covers").userSettings.sidebarCovers == .thumbnail)
        #expect(m.preferences.sidebarCovers == .thumbnail)
        m.setSidebarCovers(.photo)
        #expect(f.row?.sidebarCovers == .photo, "choosing the default still writes it")
    }

    // MARK: Completion

    @Test func choosingASoundSavesItAndPlaysItEvenTheCurrentOne() throws {
        let f = SettingsFixture()
        let m = f.model()
        #expect(m.soundOptions.map(\.title) == ["Bubble", "Glass", "Off"])
        m.setCompletionSound(.glass)
        #expect(try onlyStep(f, path: "completion_sound").userSettings.completionSound == .glass)
        #expect(f.previews == [.glass])
        m.setCompletionSound(.glass) // the current one plays again and changes nothing
        #expect(f.previews == [.glass, .glass])
        #expect(f.store.calls.count == 1)
        m.setCompletionSound(.off) // saved, silent
        #expect(f.row?.completionSound == .off)
        #expect(f.previews == [.glass, .glass])
        #expect(m.preferences.completionSound == .off)
    }

    @Test func aThemeWithItsOwnVoiceOffersThemeAndOffAndPlaysItsVoice() throws {
        let f = SettingsFixture(row: settingsRow { $0.theme = "blossom" })
        let m = f.model()
        #expect(m.soundOptions.map(\.title) == ["Theme", "Off"], "Bubble and Glass would change nothing")
        #expect(m.soundHint.contains("Sakura"))
        // Theme keeps the stored Bubble (the default) and plays Sakura's koto, not Bubble.
        #expect(m.soundOptions.first?.value == .bubble)
        m.setCompletionSound(.bubble)
        #expect(f.previews == [.koto])
        m.setCompletionSound(.off)
        #expect(f.row?.completionSound == .off)
        #expect(f.previews == [.koto], "Off is silent")
        // After Off, Theme writes Bubble again.
        #expect(m.soundOptions.first?.value == .bubble)
        m.setCompletionSound(try #require(m.soundOptions.first?.value))
        #expect(f.row?.completionSound == .bubble)
        #expect(f.previews == [.koto, .koto])
    }

    @Test func themeKeepsAStoredGlass() {
        let f = SettingsFixture(row: settingsRow {
            $0.theme = "christmas"
            $0.completionSound = .glass
        })
        let m = f.model()
        #expect(m.soundOptions.first?.value == .glass)
        m.setCompletionSound(.glass)
        #expect(f.previews == [.snowball])
    }

    @Test func theDefaultThemesKeepBubbleGlassAndOff() {
        for theme in ["light", "dark"] {
            let f = SettingsFixture(row: settingsRow { $0.theme = theme })
            let m = f.model()
            withExtendedLifetime(f) { // the theme on screen reads the fixture's appearance
                #expect(m.soundOptions.map(\.title) == ["Bubble", "Glass", "Off"])
                #expect(m.soundHint == "Played when you complete a task.")
            }
        }
    }

    @Test func celebrationsAreStoredAsTheirNegation() throws {
        let f = SettingsFixture()
        let m = f.model()
        #expect(m.preferences.celebrations)
        m.setCelebrations(false)
        #expect(try onlyStep(f, path: "celebrations_off").userSettings.celebrationsOff)
        #expect(!m.preferences.celebrations)
        m.setCelebrations(true)
        #expect(f.row?.celebrationsOff == false)
    }

    @Test func theWeeklyReportIsOnByDefaultAndStoredAsItsNegation() throws {
        let f = SettingsFixture()
        let m = f.model()
        #expect(m.preferences.weeklyReport)
        m.setWeeklyReport(false)
        #expect(try onlyStep(f, path: "weekly_report_off").userSettings.weeklyReportOff)
        #expect(!m.preferences.weeklyReport)
        m.setWeeklyReport(true)
        #expect(f.row?.weeklyReportOff == false)
    }

    @Test func moveCompletedTasksToTodayIsOnByDefaultAndStoresDoneKeepsDate() throws {
        let f = SettingsFixture()
        let m = f.model()
        #expect(m.preferences.moveDoneToToday)
        m.setMoveDoneToToday(false)
        #expect(try onlyStep(f, path: "done_keeps_date").userSettings.doneKeepsDate)
        #expect(!m.preferences.moveDoneToToday)
        m.setMoveDoneToToday(true)
        #expect(f.row?.doneKeepsDate == false)
    }
}
