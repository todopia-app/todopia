// The widgets' snapshot as the app builds it from the store (TPWidgets): the window of Android's WidgetWindowTest
// cases (own items and virtual occurrences, the order of a day) with the cascade, lanes and ring the widgets draw, the
// themes a theme choice resolves to, and the writer's "only when it changed". The widgets' drawing of a snapshot is
// TPWidgetsUI's (CalendarLayoutTests, AgendaAndTimelineTests).
import Foundation
import Testing
import TPCore
import TPDesign
import TPModel
import TPProto
import TPShared
@testable import TPWidgets
import TPWidgetsUI

private let zone = Fixture.zone
private let today = Fixture.today
private let us = Locale(identifier: "en_US")

/// A store of today and the next days around `Fixture.now` (Friday 27 November 2026, 10:20 Berlin).
private enum Store {
    static func task(_ id: String, list: String = "list-work", title: String? = nil, status: PbTaskStatus = .todo,
                     priority: UInt32 = 0) -> PbTask {
        var t = PbTask()
        t.id = id
        t.listID = list
        t.title = title ?? id
        t.status = status
        t.priority = priority
        t.sortKey = "a\(id)V"
        return t
    }

    static func timed(_ id: String, day: EpochDay, _ from: Int, _ to: Int, endDay: EpochDay? = nil,
                      status: PbTaskStatus = .todo, priority: UInt32 = 0, rrule: String = "", title: String? = nil,
                      list: String = "list-work") -> PbTask {
        var t = task(id, list: list, title: title, status: status, priority: priority)
        t.scheduleKind = .timed
        t.startAt = Instants.timestamp(of: atWallTime(day, from, zone))
        t.endAt = Instants.timestamp(of: atWallTime(endDay ?? day, to, zone))
        t.tz = zone.identifier
        t.rrule = rrule
        t.repeatMode = rrule.isEmpty ? .unspecified : .due
        return t
    }

    static func allDay(_ id: String, _ from: EpochDay, _ to: EpochDay, status: PbTaskStatus = .todo) -> PbTask {
        var t = task(id, list: "list-home", status: status)
        t.scheduleKind = .allDay
        t.startDate = isoOfEpochDay(from)
        t.endDate = isoOfEpochDay(to)
        return t
    }

    static func list(_ id: String, _ color: String, kind: PbListKind = .custom) -> PbList {
        var l = PbList()
        l.id = id
        l.name = id
        l.color = color
        l.kind = kind
        l.sortKey = "a\(id)V"
        return l
    }

    static func reader(settings edit: (inout PbUserSettings) -> Void = { _ in }, extra: [PbTask] = []) -> MapPlannerReader {
        let tasks = [
            timed("a", day: today, 9 * 60, 10 * 60),
            timed("b", day: today, 9 * 60 + 30, 10 * 60 + 30, priority: 3),
            timed("c", day: today, 12 * 60, 13 * 60, status: .done),
            timed("w", day: today, 14 * 60, 15 * 60, status: .wontDo),
            timed("inbox-call", day: today, 16 * 60, 16 * 60 + 30, list: "list-inbox"),
            allDay("trip", today, today + 2),
            timed("flight", day: today, 22 * 60, 90, endDay: today + 1),
            timed("run", day: today, 7 * 60, 7 * 60 + 30, rrule: "FREQ=DAILY;COUNT=3"),
            timed("blank", day: today + 1, 8 * 60, 9 * 60, title: " "),
        ] + extra
        var settings = PbUserSettings()
        settings.id = "settings"
        settings.weekStart = 1
        settings.highlightWeekends = true
        edit(&settings)
        return MapPlannerReader(
            lists: [
                "list-inbox": list("list-inbox", "", kind: .inbox),
                "list-work": list("list-work", "blue"),
                "list-home": list("list-home", "amber"),
            ],
            tasks: Dictionary(uniqueKeysWithValues: tasks.map { ($0.id, $0) }),
            settings: settings
        )
    }

    static func build(_ r: MapPlannerReader = reader(), days: Int = WidgetSnapshotBuilder.windowDays) -> WidgetSnapshot {
        WidgetSnapshotBuilder.build(r, now: Fixture.now, zone: zone, locale: us, days: days) { WidgetTheme(themeID: $0) }
    }
}

@MainActor
struct WidgetSnapshotBuilderTests {
    @Test func theWindowIsTwoWeeksFromTodayWithTheSyncedPreferences() {
        let s = Store.build()
        #expect(s.days.map(\.epochDay) == Array(today..<(today + 14)))
        #expect(s.signedIn)
        #expect(s.timeZone == "Europe/Berlin")
        #expect(s.weekStart == 1)
        #expect(s.highlightWeekends)
        #expect(!s.hour12) // no synced time format: 24-hour, not en_US's 12-hour (owner 2026-12-15)
        #expect(s.generatedAt == Fixture.now)
        let h12 = Store.build(Store.reader { $0.timeFormat = .h12 })
        #expect(h12.hour12)
    }

    @Test func timedCardsCarryTheCascadeInStartOrder() throws {
        let day = try #require(Store.build().day(today))
        #expect(day.timed.map(\.id) == ["run", "a", "b", "c", "w", "inbox-call"])
        let a = try #require(day.timed.first { $0.id == "a" })
        let b = try #require(day.timed.first { $0.id == "b" })
        #expect((a.column, a.columns) == (0, 2))
        #expect((b.column, b.columns) == (1, 2))
        #expect((b.startMinute, b.endMinute) == (9 * 60 + 30, 10 * 60 + 30))
        #expect(b.priority == 3)
        #expect(b.hue == "blue")
        #expect(try #require(day.timed.first { $0.id == "inbox-call" }).hue == "neutral")
        #expect(try #require(day.timed.first { $0.id == "c" }).state == .done)
        #expect(try #require(day.timed.first { $0.id == "w" }).state == .wontDo)
    }

    @Test func barsRepeatOnEveryDayTheyCoverInLaneOrder() throws {
        let s = Store.build()
        for offset in 0...2 {
            let trip = try #require(s.day(today + offset)?.allDay.first { $0.id == "trip" })
            #expect((trip.firstDay, trip.lastDay) == (today, today + 2))
            #expect(trip.hue == "amber")
        }
        #expect(s.day(today + 3)?.allDay.isEmpty == true)
        // The flight across midnight is a bar of both days, at its time on the first.
        let first = try #require(s.day(today)?.allDay.first { $0.id == "flight" })
        let second = try #require(s.day(today + 1)?.allDay.first { $0.id == "flight" })
        #expect(first.startMinute == 22 * 60)
        #expect(second.startMinute == 0)
        // One lane each where they overlap, the same lane on every day.
        #expect(first.column != (s.day(today)?.allDay.first { $0.id == "trip" }?.column))
        #expect(first.column == second.column)
        #expect(s.day(today)?.allDay.map(\.column) == s.day(today)?.allDay.map(\.column).sorted())
    }

    @Test func aRepeatingTasksLaterDaysAreItsOccurrences() throws {
        let s = Store.build()
        let own = try #require(s.day(today)?.timed.first { $0.taskId == "run" })
        #expect(own.repeats)
        #expect(own.occurrence == isoOfEpochDay(today))
        let next = try #require(s.day(today + 1)?.timed.first { $0.taskId == "run" })
        #expect(next.occurrence == isoOfEpochDay(today + 1))
        #expect(next.id != own.id)
        #expect(next.state == .open)
        // COUNT=3: nothing after the third day.
        #expect(s.day(today + 3)?.timed.contains { $0.taskId == "run" } == false)
    }

    @Test func theRingCountsToDosAndLeavesWontDoOut() throws {
        let day = try #require(Store.build().day(today))
        // a, b, c (done), the Inbox call, the trip, the flight and the run; the won't-do is in neither number.
        #expect(day.total == 7)
        #expect(day.done == 1)
    }

    @Test func aBlankTitleIsUntitled() throws {
        let s = WidgetSnapshotBuilder.build(Store.reader(), now: Fixture.now, zone: zone, locale: us, untitled: "Ohne Titel") {
            WidgetTheme(themeID: $0)
        }
        #expect(try #require(s.day(today + 1)?.timed.first { $0.id == "blank" }).title == "Ohne Titel")
    }

    @Test func theThemesAreWhatALightAndADarkAppearanceResolveTo() {
        let match = Store.build(Store.reader { $0.themeLight = "paper"; $0.themeDark = "midnight" })
        #expect(match.lightTheme == WidgetTheme(themeID: .paper))
        #expect(match.darkTheme == WidgetTheme(themeID: .midnight))
        let single = Store.build(Store.reader { $0.theme = "mint" })
        #expect(single.lightTheme == WidgetTheme(themeID: .mint))
        #expect(single.darkTheme == WidgetTheme(themeID: .mint))
        let none = Store.build()
        #expect(none.lightTheme == WidgetTheme(themeID: .light))
        #expect(none.darkTheme == WidgetTheme(themeID: .dark))
    }

    @Test func theWidgetsLayoutReadsTheBuiltSnapshot() {
        let s = Store.build()
        // The widget's lanes over the shown days: every bar placed, none folded at three lanes.
        let lanes = CalendarLayout.lanes(days: (today..<(today + 3)).map { s.day($0) }, maxLanes: 3)
        #expect(lanes.laneCount == 2)
        #expect(lanes.more.isEmpty)
    }
}

@MainActor
struct WidgetSnapshotWriterTests {
    private final class Reloads {
        var count = 0
    }

    @Test func writesAndReloadsOnlyWhenWhatAWidgetDrawsChanged() throws {
        let temp = TempGroup()
        defer { temp.cleanUp() }
        let reloads = Reloads()
        let writer = WidgetSnapshotWriter(store: temp.group.snapshotStore, actions: temp.group.actionQueue) { reloads.count += 1 }
        let first = Store.build()
        #expect(try writer.write(first))
        #expect(temp.group.snapshotStore.read()?.days == first.days)
        // Built again a minute later: only `generatedAt` differs.
        var later = first
        later.generatedAt = first.generatedAt.addingTimeInterval(60)
        #expect(try !writer.write(later))
        #expect(reloads.count == 1)
        // A new task changes a day.
        let more = Store.build(Store.reader(extra: [Store.timed("new", day: today + 2, 11 * 60, 12 * 60)]))
        #expect(try writer.write(more))
        #expect(reloads.count == 2)
        // A fresh writer (a new launch) compares with the file, not with nothing.
        let relaunched = WidgetSnapshotWriter(store: temp.group.snapshotStore, actions: nil) { reloads.count += 1 }
        #expect(try !relaunched.write(more))
        #expect(reloads.count == 2)
    }

    @Test func aPendingWidgetActionKeepsItsAnswerInTheWrite() throws {
        let temp = TempGroup()
        defer { temp.cleanUp() }
        let group = temp.group
        try group.actionQueue.append(ActionEntry(id: "e1", kind: .complete, task: "a", occ: nil, at: 0))
        let writer = WidgetSnapshotWriter(store: group.snapshotStore, actions: group.actionQueue) {}
        #expect(try writer.write(Store.build()))
        let a = group.snapshotStore.read()?.day(today)?.timed.first { $0.id == "a" }
        #expect(a?.state == .done)
        #expect(group.snapshotStore.read()?.day(today)?.done == 2)
    }

    @Test func aWidgetsOwnRewriteOfTheFileIsSeen() throws {
        let temp = TempGroup()
        defer { temp.cleanUp() }
        let store = temp.group.snapshotStore
        let reloads = Reloads()
        let writer = WidgetSnapshotWriter(store: store, actions: nil) { reloads.count += 1 }
        let built = Store.build()
        try writer.write(built)
        // A checkbox on the home screen (its action since drained and refused): the store still says open.
        try store.setState(.done, taskId: "a", occurrence: nil)
        #expect(try writer.write(built))
        #expect(store.read()?.day(today)?.timed.first { $0.id == "a" }?.state == .open)
        #expect(reloads.count == 2)
    }

    /// The contract between the two processes: what the app's writer puts in the App Group is what the widget
    /// extension's reader finds there, the same file of the same container, decoded whole.
    @Test func theWidgetsReadWhatTheAppWrote() async throws {
        let temp = TempGroup()
        defer { temp.cleanUp() }
        // Both sides find the container through `AppGroup` (the real one is `AppGroup.container()` in each process).
        #expect(WidgetData.load(from: temp.group) == .missing)
        let writer = try #require(WidgetSnapshotWriter(group: temp.group))
        var cyrillic = Store.timed("ru", day: today, 13 * 60, 14 * 60)
        cyrillic.title = "Купить еду"
        let built = Store.build(Store.reader(extra: [cyrillic]))
        #expect(try await writer.writeInBackground(built))
        // The extension's side: its own reader, its own decoder.
        let read = WidgetData.load(from: AppGroup(directory: temp.directory))
        let snapshot = try #require(read.isReady ? read.snapshot : nil)
        #expect(WidgetSnapshotWriter.sameContent(snapshot, built))
        #expect(snapshot.day(today)?.timed.contains { $0.title == "Купить еду" } == true)
        #expect(read.zone.identifier == zone.identifier)
    }
}

