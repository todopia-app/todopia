import AppIntents
import Foundation
import Testing
import TPCore
import TPShared
@testable import TPWidgetsUI

/// The intents run against a temporary App Group (`WidgetsAppGroup.overrideForTesting`), one test at a time.
@Suite(.serialized)
@MainActor
struct WidgetIntentsTests {
    private static func install() -> TempGroup {
        let temp = TempGroup()
        WidgetsAppGroup.overrideForTesting(temp.directory)
        return temp
    }

    private static func uninstall(_ temp: TempGroup) {
        WidgetsAppGroup.overrideForTesting(nil)
        temp.cleanUp()
    }

    @Test func toggleCompletesInTheSnapshotAndQueuesOneAction() async throws {
        let temp = Self.install()
        defer { Self.uninstall(temp) }
        let group = temp.group
        let snapshot = Fixture.snapshot()
        try group.snapshotStore.write(snapshot)
        let today = try #require(snapshot.day(Fixture.today))
        let open = try #require(today.timed.first { $0.state == .open })

        _ = try await ToggleTaskIntent(taskId: open.taskId, occurrence: open.occurrence, complete: true).perform()

        let after = try #require(group.snapshotStore.read()?.day(Fixture.today))
        #expect(after.timed.first { $0.id == open.id }?.state == .done)
        #expect(after.done == today.done + 1)
        let actions = try group.actionQueue.peek()
        #expect(actions.count == 1)
        #expect(actions.first?.kind == .complete)
        #expect(actions.first?.task == open.taskId)
        #expect(actions.first.map { Ids.isUuid($0.id) } == true)
    }

    @Test func toggleReopensAClosedTask() async throws {
        let temp = Self.install()
        defer { Self.uninstall(temp) }
        let group = temp.group
        let snapshot = Fixture.snapshot()
        try group.snapshotStore.write(snapshot)
        let done = try #require(snapshot.day(Fixture.today)?.timed.first { $0.state == .done })

        _ = try await ToggleTaskIntent(taskId: done.taskId, occurrence: nil, complete: false).perform()

        #expect(group.snapshotStore.read()?.day(Fixture.today)?.timed.first { $0.id == done.id }?.state == .open)
        #expect(try group.actionQueue.peek().map(\.kind) == [.reopen])
    }

    @Test func anOccurrenceIsToggledAlone() async throws {
        let temp = Self.install()
        defer { Self.uninstall(temp) }
        let group = temp.group
        let snapshot = Fixture.snapshot()
        try group.snapshotStore.write(snapshot)
        let occurrence = try #require(snapshot.day(Fixture.today + 1)?.timed.first { $0.occurrence != nil })

        _ = try await ToggleTaskIntent(
            taskId: occurrence.taskId, occurrence: occurrence.occurrence, complete: true
        ).perform()

        #expect(try group.actionQueue.peek().first?.occ == occurrence.occurrence)
        let fourth = group.snapshotStore.read()?.day(Fixture.today + 4)?.timed.filter { $0.taskId == occurrence.taskId }
        #expect(fourth?.first?.state == .open) // another occurrence of the same series
    }

    @Test func aRepeatingItemsCheckboxCarriesTheDayItWasShownOn() async throws {
        let temp = Self.install()
        defer { Self.uninstall(temp) }
        let group = temp.group
        var series = Fixture.item("series", day: Fixture.today)
        series.repeats = true
        let once = Fixture.item("once", day: Fixture.today)

        _ = try await ToggleTaskIntent(item: series, complete: true).perform()
        _ = try await ToggleTaskIntent(item: once, complete: true).perform()

        let actions = try group.actionQueue.peek()
        #expect(actions.map(\.task) == ["series", "once"])
        #expect(actions.map(\.anchor) == [isoOfEpochDay(Fixture.today), nil])
        #expect(actions.map(\.kind) == [.complete, .complete])
    }

    @Test func withoutASnapshotTheActionStillLands() async throws {
        let temp = Self.install()
        defer { Self.uninstall(temp) }
        let group = temp.group
        _ = try await ToggleTaskIntent(taskId: "t", occurrence: nil, complete: true).perform()
        #expect(try group.actionQueue.peek().count == 1)
        #expect(group.snapshotStore.read() == nil)
    }

    @Test func pagingMovesByTheShownDaysAndBackToToday() async throws {
        let temp = Self.install()
        defer { Self.uninstall(temp) }
        let group = temp.group
        try group.snapshotStore.write(WidgetSnapshot.preview())
        let key = WidgetActions.calendarPageKey(family: "systemMedium")
        let today = localDay(Date(), WidgetData.load(from: group).zone)

        _ = try await PageCalendarIntent(family: "systemMedium", step: 3, dayCount: 3).perform()
        #expect(group.widgetStateStore.offset(key, today: today) == 3)
        _ = try await PageCalendarIntent(family: "systemMedium", step: 3, dayCount: 3).perform()
        #expect(group.widgetStateStore.offset(key, today: today) == 6)
        _ = try await PageCalendarIntent(family: "systemMedium", step: 0, dayCount: 3).perform()
        #expect(group.widgetStateStore.offset(key, today: today) == 0)
        // Another size pages on its own.
        _ = try await PageCalendarIntent(family: "systemLarge", step: -3, dayCount: 3).perform()
        #expect(group.widgetStateStore.offset(WidgetActions.calendarPageKey(family: "systemLarge"), today: today) == 0)
    }

    @Test func theDaysChipCyclesAsOnAndroid() {
        #expect(CalendarLayout.dayCycle == [1, 2, 3, 5, 7])
        #expect(CalendarLayout.nextDays(after: 1) == 2)
        #expect(CalendarLayout.nextDays(after: 3) == 5)
        #expect(CalendarLayout.nextDays(after: 4) == 5) // Auto showed 4
        #expect(CalendarLayout.nextDays(after: 6) == 7)
        #expect(CalendarLayout.nextDays(after: 7) == 1)
    }

    @Test func theDaysChipSetsItsSizesDaysAndTheTimelineShowsThem() async throws {
        let temp = Self.install()
        defer { Self.uninstall(temp) }
        let group = temp.group
        _ = try await SetCalendarDaysIntent(family: "systemMedium", days: 5).perform()
        #expect(group.widgetStateStore.read().days == [WidgetActions.calendarPageKey(family: "systemMedium"): 5])
        // Out of range is held to 1–7.
        try WidgetActions.setDays(family: "systemLarge", days: 12, in: group)
        #expect(group.widgetStateStore.read().days[WidgetActions.calendarPageKey(family: "systemLarge")] == 7)
        #expect(throws: WidgetActionError.self) { try WidgetActions.setDays(family: "systemLarge", days: 2, in: nil) }
    }

    @Test func pagingStopsAtTheSnapshotsLastDays() throws {
        let temp = TempGroup()
        defer { temp.cleanUp() }
        try temp.group.snapshotStore.write(Fixture.snapshot())
        var offset = 0
        for _ in 0..<10 {
            offset = try WidgetActions.page(family: "systemLarge", step: 7, dayCount: 7, in: temp.group, now: Fixture.now)
        }
        #expect(offset == 7) // 14 days: the last page starts a week from today
    }

    @Test func addingAppendsOneCleanedCapture() async throws {
        let temp = Self.install()
        defer { Self.uninstall(temp) }
        let group = temp.group
        _ = try await AddTaskIntent(title: "  Buy milk \u{0} ").perform()
        let queued = try group.captureQueue.peek()
        #expect(queued.map(\.title) == ["Buy milk"])
        #expect(queued.first.map { Ids.isUuid($0.id) } == true)
    }

    @Test func anEmptyTitleIsAskedForAgainAndWritesNothing() async throws {
        let temp = Self.install()
        defer { Self.uninstall(temp) }
        await #expect(throws: (any Error).self) {
            _ = try await AddTaskIntent(title: "   ").perform()
        }
        let queued = try temp.group.captureQueue.peek()
        #expect(queued.isEmpty)
    }

    @Test func noContainerIsAnError() {
        #expect(throws: WidgetActionError.noContainer) {
            try WidgetActions.toggle(taskId: "t", occurrence: nil, complete: true, in: nil)
        }
        #expect(throws: WidgetActionError.noContainer) {
            try WidgetActions.capture("x", in: nil)
        }
        #expect(throws: WidgetActionError.noContainer) {
            try WidgetActions.page(family: "systemMedium", step: 1, dayCount: 1, in: nil)
        }
    }

    @Test func aLongTitleIsCutAtTheServersLimit() throws {
        let long = String(repeating: "😀", count: CaptureTitle.maxCodePoints + 20)
        #expect(CaptureTitle.clean(long).unicodeScalars.count == CaptureTitle.maxCodePoints)
        #expect(CaptureTitle.clean(String(repeating: "a", count: 900)) == String(repeating: "a", count: 500))
    }

    @Test func openingCaptureWaitsForTheShellsHandler() async throws {
        CaptureLaunch.resetForTesting()
        defer { CaptureLaunch.resetForTesting() }
        _ = try await OpenCaptureIntent().perform()
        #expect(CaptureLaunch.hasPendingRequest)
        var opened = 0
        CaptureLaunch.install { opened += 1 }
        #expect(opened == 1 && !CaptureLaunch.hasPendingRequest)
        _ = try await OpenCaptureIntent().perform()
        #expect(opened == 2)
    }

    @Test func dataLoadsByState() throws {
        let temp = TempGroup()
        defer { temp.cleanUp() }
        #expect(WidgetData.load(from: temp.group) == .missing)
        #expect(WidgetData.load(from: nil) == .missing)
        var snapshot = Fixture.snapshot()
        try temp.group.snapshotStore.write(snapshot)
        #expect(WidgetData.load(from: temp.group).isReady)
        snapshot.signedIn = false
        try temp.group.snapshotStore.write(snapshot)
        if case .signedOut = WidgetData.load(from: temp.group) {} else { Issue.record("signed out") }
        #expect(WidgetData.missing.orPreview(true, now: Fixture.now).isReady)
        #expect(!WidgetData.missing.orPreview(false, now: Fixture.now).isReady)
    }
}
