// Port of apps/android/feature/calendar/src/test/kotlin/com/todopia/feature/calendar/data/CalendarDataTest.kt and the
// data half of CalendarCoversTest.kt (list covers spec §4.3: a list's cover on its tasks' cards and bars, a task's own or
// NONE winning; Android asserts it on the screen's semantics, here on the looks the renderer draws).
import Foundation
import Testing
import TPCore
import TPModel
import TPProto
@testable import TPCalendar

private let zone = CalendarPreviewData.zone
private let monday = CalendarPreviewData.today
private let us = Locale(identifier: "en_US")

private func data(titleCase: Bool = false, celebrations: Bool = true, hour12: Bool = true) -> CalendarData {
    CalendarData(
        key: DataKey(zone: zone, today: monday, hour12: hour12, titleCase: titleCase, celebrations: celebrations, locale: us),
        now: CalendarPreviewData.now,
        labels: ItemLabels(upcoming: ", upcoming occurrence", repeats: ", repeats", untitled: "Untitled task")
    )
}

private func reader(revision: Int = 1) -> MapPlannerReader { CalendarPreviewData.reader(revision: revision) }

/// The preview store with some tasks and lists edited.
private func edited(
    _ r: MapPlannerReader,
    revision: Int,
    tasks: [String: (inout PbTask) -> Void] = [:],
    lists: [String: (inout PbList) -> Void] = [:]
) -> MapPlannerReader {
    var ts = r.tasks
    for (id, edit) in tasks { edit(&ts[id]!) }
    var ls = r.lists
    for (id, edit) in lists { edit(&ls[id]!) }
    return MapPlannerReader(lists: ls, tasks: ts, settings: r.settings, revision: revision)
}

/// Two arrays sharing one buffer (a day or header handed back as the last value, not rebuilt).
private func sameStorage<T>(_ a: [T], _ b: [T]) -> Bool {
    a.withUnsafeBufferPointer { pa in b.withUnsafeBufferPointer { pb in pa.baseAddress == pb.baseAddress } }
}

@MainActor
struct CalendarDataTests {
    @Test func aDaysCardsCarryTheirCascadeTimesAndNames() throws {
        let day = data().day(reader(), monday)
        let review = try #require(day.card("design-review"))
        let oneOnOne = try #require(day.card("one-on-one"))
        #expect(review.column == 0)
        #expect(oneOnOne.column == 1)
        #expect(oneOnOne.columns == 2)
        #expect(review.start == "10:00")
        #expect(review.end == "11:30 AM")
        #expect(review.label == "Design review, Mon 23 Nov, 10:00–11:30 AM")
        #expect(review.look.priority == .high)
        #expect(review.look.hue == .blue)
        // Later columns draw on top.
        let order = day.cards.map(\.key)
        #expect(try #require(order.firstIndex(of: "design-review")) < #require(order.firstIndex(of: "one-on-one")))
    }

    @Test func aTwentyFourHourClockKeepsBothEnds() throws {
        let review = try #require(data(hour12: false).day(reader(), monday).card("design-review"))
        #expect(review.label == "Design review, Mon 23 Nov, 10:00–11:30")
    }

    @Test func aRepeatingTasksLaterDaysAreVirtualOccurrences() throws {
        let d = data()
        let tuesday = d.day(reader(), monday + 1)
        let standup = try #require(tuesday.card("standup/2026-11-24"))
        #expect(standup.state.virtual)
        #expect(standup.task == "standup")
        #expect(standup.occ == "2026-11-24")
        #expect(standup.label == "Stand-up, Tue 24 Nov, 9:00–9:15 AM, upcoming occurrence")
        let own = try #require(d.day(reader(), monday).card("standup"))
        #expect(own.occ == "2026-11-23")
        #expect(own.look.repeats)
    }

    @Test func doneAndWontDoTasksAreFlaggedAndTheDaysProgressLeavesWontDoOut() throws {
        let d = data()
        let r = reader()
        #expect(try #require(d.day(r, monday).card("gym")).state.done)
        let tuesday = d.day(r, monday + 1)
        #expect(try #require(tuesday.card("dentist")).state.wontDo)
        // Tuesday: the report, the course and the stand-up's occurrence; the dentist (won't do) is in neither number.
        #expect(tuesday.progress.total == 3)
        #expect(tuesday.progress.done == 0)
    }

    @Test func subtasksShowAsARingOnlyWithCelebrations() throws {
        let r = reader()
        let on = try #require(data().day(r, monday).card("plan-trip")).look
        #expect(on.subtasksDone == 1)
        #expect(on.subtasksTotal == 3)
        #expect(try #require(data(celebrations: false).day(r, monday).card("plan-trip")).look.subtasksTotal == 0)
    }

    @Test func titleCaseIsDisplayOnly() {
        #expect(data(titleCase: true).look(reader(), "report").title == "Write The Quarterly Report")
        #expect(reader().tasks["report"]?.title == "Write the quarterly report")
    }

    @Test func theHeaderPlacesBarsAcrossTheWindowAndACrossMidnightFlight() throws {
        let header = data().header(reader(), from: monday - 1, to: monday + 7)
        let offsite = try #require(header.bar("offsite"))
        #expect(offsite.span == 2)
        #expect(offsite.startCol == 3)
        let flight = try #require(header.bar("flight"))
        #expect(flight.time == "10:00 PM")
        // A timed bar carries its last day's end (a gesture moves the schedule its two ends make).
        #expect(flight.startMin == 22 * 60)
        #expect(flight.endMin == 90)
        #expect(header.bars.count { $0.key == "parcel" } == 1)
        let clipped = data().header(reader(), from: monday + 3, to: monday + 3)
        #expect(try #require(clipped.bar("offsite")).clippedStart)
    }

    @Test func anUnchangedDayIsTheSameValueAtTheNextRevision() {
        let d = data()
        let first = d.day(reader(revision: 1), monday)
        let next = d.day(reader(revision: 2), monday)
        #expect(first == next)
        #expect(sameStorage(first.cards, next.cards))
        let header = d.header(reader(revision: 1), from: monday, to: monday + 6)
        let again = d.header(reader(revision: 2), from: monday, to: monday + 6)
        #expect(header == again)
        #expect(sameStorage(header.bars, again.bars))
    }

    @Test func aReorderMovesTheBarsLanesWhileAScrollKeepsThem() {
        let d = data()
        let wednesday = monday + 2
        let before = d.header(reader(revision: 1), from: monday, to: monday + 6)
        #expect(before.bar("offsite")?.lane == 0)
        #expect(before.bar("parcel")?.lane == 1)
        // The parcel ordered first in its day (a key, the unkeyed offsite after it): at the next revision it leads.
        let keyed = edited(reader(revision: 2), revision: 2, tasks: ["parcel": { $0.headerSortKey = "a0" }])
        let after = d.header(keyed, from: monday, to: monday + 6)
        #expect(after.bar("parcel")?.lane == 0)
        #expect(after.bar("offsite")?.lane == 1)
        // A window moved a day while the ribbon scrolls keeps every bar's lane.
        let moved = d.header(keyed, from: monday + 1, to: monday + 7)
        #expect(moved.bar("parcel")?.lane == 0)
        #expect(moved.bar("parcel")?.from == wednesday)
    }

    @Test func aNewRestPacksTheLanesAfresh() {
        let d = data()
        let r = reader()
        let week = d.header(r, from: monday, to: monday + 6)
        // A moved window at the same revision and rest keeps the lanes (the flight across Thursday night included).
        let kept = d.header(r, from: monday + 4, to: monday + 6, rest: 0)
        #expect(kept.bar("flight")?.lane == week.bar("flight")?.lane)
        // The next rest packs as a calendar that never saw the week.
        let rested = d.header(r, from: monday + 4, to: monday + 6, rest: 1)
        let fresh = data().header(r, from: monday + 4, to: monday + 6)
        #expect(rested.bars.map { "\($0.key):\($0.lane)" } == fresh.bars.map { "\($0.key):\($0.lane)" })
    }

    @Test func aMissingTaskReadsAsUntitled() {
        #expect(data().look(MapPlannerReader(), "gone").title == "Untitled task")
        #expect(data().look(MapPlannerReader(), "gone").hue == .neutral)
    }

    @Test func aBlankTitleReadsAsUntitled() {
        let blank = edited(reader(), revision: 2, tasks: ["gym": { $0.title = "  " }])
        #expect(data().look(blank, "gym").title == "Untitled task")
    }

    // MARK: Covers (CalendarCoversTest.kt)

    private static let listRef = "https://images.unsplash.com/photo-list?ixid=l"
    private static let ownRef = "https://images.unsplash.com/photo-own?ixid=o"

    private static func cover(_ ref: String) -> PbTaskCover {
        var c = PbTaskCover()
        c.source = .unsplash
        c.ref = ref
        c.color = "#336699"
        c.focusX = 50
        c.focusY = 50
        return c
    }

    private static func url(_ ref: String) -> URL? { coverUrl(cover(ref), .card).flatMap(URL.init(string:)) }

    private func covered(_ revision: Int, tasks: [String: (inout PbTask) -> Void] = [:]) -> MapPlannerReader {
        edited(reader(), revision: revision, tasks: tasks, lists: [CalendarPreviewData.work: { $0.cover = Self.cover(Self.listRef) }])
    }

    @Test func aListsCoverShowsOnItsTasksCardsAndATasksOwnOrNoneWins() throws {
        let r = covered(1, tasks: [
            "design-review": { $0.cover = noneCover },
            "one-on-one": { $0.cover = Self.cover(Self.ownRef) },
        ])
        let d = data()
        let mon = d.day(r, monday)
        #expect(Self.url(Self.listRef) != nil)
        #expect(try #require(mon.card("budget")).look.coverURL == Self.url(Self.listRef))
        #expect(try #require(mon.card("standup")).look.coverURL == Self.url(Self.listRef))
        // An upcoming occurrence follows its series.
        #expect(try #require(d.day(r, monday + 1).card("standup/2026-11-24")).look.coverURL == Self.url(Self.listRef))
        #expect(try #require(mon.card("design-review")).look.coverURL == nil)
        #expect(try #require(mon.card("one-on-one")).look.coverURL == Self.url(Self.ownRef))
        // Another list without a cover: a plain card.
        #expect(try #require(mon.card("lunch")).look.coverURL == nil)
    }

    @Test func removingATasksCoverUnderAListCoverHidesItAndUsingTheListCoverBringsItBack() throws {
        let d = data()
        #expect(try #require(d.day(covered(1), monday).card("budget")).look.coverURL == Self.url(Self.listRef))
        // task.removeCover under a list cover writes NONE.
        let removed = covered(2, tasks: ["budget": { $0.cover = noneCover }])
        #expect(try #require(d.day(removed, monday).card("budget")).look.coverURL == nil)
        // task.useListCover clears the field again.
        #expect(try #require(d.day(covered(3), monday).card("budget")).look.coverURL == Self.url(Self.listRef))
    }

    @Test func aListsCoverShowsOnItsTasksHeaderBars() throws {
        let header = data().header(covered(1), from: monday, to: monday + 6)
        #expect(try #require(header.bar("offsite")).look.coverURL == Self.url(Self.listRef))
        #expect(try #require(header.bar("passport")).look.coverURL == nil)
    }
}

struct TitleCaseTests {
    @Test func upperCasesTheFirstLetterOfEveryWordAndKeepsTheRest() {
        #expect(titleCase("write the quarterly report") == "Write The Quarterly Report")
        #expect(titleCase("  call mum\tat 5pm") == "  Call Mum\tAt 5pm")
        #expect(titleCase("1:1 with sam") == "1:1 With Sam")
        #expect(titleCase("iPhone") == "IPhone")
        #expect(titleCase("") == "")
    }

    @Test func aLetterWhoseTitleCaseIsTwoLettersStaysAsTyped() {
        #expect(titleCase("ßtraße") == "ßtraße")
        #expect(titleCase("ǆungla") == "ǅungla")
    }
}
