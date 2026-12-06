import CoreGraphics
import Foundation
import Testing
import TPCore
import TPShared
@testable import TPWidgetsUI

struct CalendarDaysTests {
    @Test func aConfiguredCountWins() {
        for option in 1...7 {
            #expect(CalendarLayout.dayCount(option: option, width: 364, hour12: false) == option)
        }
    }

    @Test func autoFitsColumnsOfTheMinimumWidth() {
        let metrics = CalendarMetrics()
        let fixed = metrics.leading + metrics.trailing + metrics.gutter(hour12: false)
        let width = fixed + CalendarLayout.minColumnWidth * 3 + 10
        #expect(CalendarLayout.dayCount(option: 0, width: width, hour12: false) == 3)
        #expect(CalendarLayout.dayCount(option: 0, width: fixed + CalendarLayout.minColumnWidth - 1, hour12: false) == 1)
        #expect(CalendarLayout.dayCount(option: 0, width: 5000, hour12: false) == CalendarLayout.maxDays)
        #expect(CalendarLayout.dayCount(option: 0, width: 0, hour12: false) == 1)
        #expect(CalendarLayout.dayCount(option: 0, width: .nan, hour12: false) == 1)
    }

    @Test func autoGrowsWithTheWidth() {
        let narrow = CalendarLayout.dayCount(option: 0, width: 364, hour12: true)
        let wide = CalendarLayout.dayCount(option: 0, width: 715, hour12: true)
        #expect(narrow >= 1 && wide > narrow)
    }

    @Test func pagingStaysInsideTheSnapshotsWindow() {
        let snapshot = Fixture.snapshot() // 14 days from today
        let range = CalendarLayout.offsetRange(today: Fixture.today, dayCount: 3, snapshot: snapshot)
        #expect(range == 0...11)
        #expect(CalendarLayout.pagedOffset(current: 0, step: 3, range: range) == 3)
        #expect(CalendarLayout.pagedOffset(current: 9, step: 3, range: range) == 11)
        #expect(CalendarLayout.pagedOffset(current: 3, step: -3, range: range) == 0)
        #expect(CalendarLayout.pagedOffset(current: 0, step: -3, range: range) == 0)
        #expect(CalendarLayout.pagedOffset(current: 6, step: 0, range: range) == 0)
        #expect(CalendarLayout.offsetRange(today: Fixture.today, dayCount: 3, snapshot: nil) == 0...0)
    }

    @Test func aWindowShorterThanTheDaysStillShowsToday() {
        var snapshot = Fixture.snapshot()
        snapshot.days = Array(snapshot.days.prefix(2))
        #expect(CalendarLayout.offsetRange(today: Fixture.today, dayCount: 7, snapshot: snapshot) == 0...0)
    }
}

struct CalendarHoursTests {
    @Test func todayStartsAtTheHourBeforeNow() {
        #expect(CalendarLayout.startHour(nowMinute: 10 * 60 + 20, cardStarts: [6 * 60]) == 9)
        #expect(CalendarLayout.startHour(nowMinute: 30, cardStarts: []) == 0)
        #expect(CalendarLayout.startHour(nowMinute: 23 * 60 + 59, cardStarts: []) == 22)
    }

    @Test func anotherDayStartsAtItsFirstCardButNoLaterThanEight() {
        #expect(CalendarLayout.startHour(nowMinute: nil, cardStarts: [7 * 60 + 30, 12 * 60]) == 7)
        #expect(CalendarLayout.startHour(nowMinute: nil, cardStarts: [14 * 60]) == CalendarLayout.defaultStartHour)
        #expect(CalendarLayout.startHour(nowMinute: nil, cardStarts: []) == CalendarLayout.defaultStartHour)
        #expect(CalendarLayout.startHour(nowMinute: nil, cardStarts: [-50]) == 0)
    }

    @Test func theWindowEndsByMidnight() {
        #expect(CalendarLayout.hourWindow(start: 9, count: 4) == 9..<13)
        #expect(CalendarLayout.hourWindow(start: 22, count: 4) == 20..<24)
        #expect(CalendarLayout.hourWindow(start: 0, count: 30) == 0..<24)
    }

    @Test func theHourCountFillsTheGrid() {
        #expect(CalendarLayout.visibleHours(gridHeight: 120, target: 30) == 4)
        #expect(CalendarLayout.visibleHours(gridHeight: 10, target: 30) == 2)
        #expect(CalendarLayout.visibleHours(gridHeight: 10_000, target: 30) == 24)
        #expect(CalendarLayout.visibleHours(gridHeight: .infinity, target: 30) == 2)
    }

    @Test func lanesGrowWithTheHeight() {
        let medium = CalendarLayout.maxLanes(height: 170)
        let large = CalendarLayout.maxLanes(height: 382)
        let tall = CalendarLayout.maxLanes(height: 700)
        #expect(medium >= 1 && large > medium && tall > large)
    }
}

struct CardFrameTests {
    let hours = 9..<13

    func frame(_ start: Int, _ end: Int, column: Int = 0, columns: Int = 1) -> CGRect? {
        CalendarLayout.cardFrame(
            start: start, end: end, column: column, columns: columns, hours: hours, hourHeight: 30, topInset: 6,
            width: 100
        )
    }

    @Test func aCardLiesAtItsMinutes() throws {
        let card = try #require(frame(10 * 60, 11 * 60))
        let top: CGFloat = 6 + 30
        let bottom: CGFloat = 6 + 60
        #expect(abs(card.minY - top) < 0.001)
        #expect(abs(card.maxY - bottom) <= 1) // a hairline under it
        #expect(card.minX == 0)
    }

    @Test func aCardOutsideTheWindowIsNotDrawn() {
        #expect(frame(7 * 60, 9 * 60) == nil) // ends at the window's start
        #expect(frame(13 * 60, 14 * 60) == nil)
    }

    @Test func aCardAcrossTheEdgesIsCut() throws {
        let early = try #require(frame(8 * 60, 9 * 60 + 30))
        #expect(early.minY == 6)
        let late = try #require(frame(12 * 60, 15 * 60))
        #expect(abs(late.maxY - (6 + 4 * 30)) <= 1)
    }

    @Test func aShortCardIsPackedToTheMinimum() throws {
        let card = try #require(frame(10 * 60, 10 * 60))
        let packed = CGFloat(CalendarLayout.minPackMinutes) / 60 * 30
        #expect(abs(card.height - packed) <= 1)
        #expect(CalendarLayout.packedEnd(start: 1430, end: 1430) == 1440)
    }

    @Test func theCascadeStartsEachColumnFurtherRightAndRunsToTheEdge() throws {
        let first = try #require(frame(10 * 60, 11 * 60, column: 0, columns: 2))
        let second = try #require(frame(10 * 60, 11 * 60, column: 1, columns: 2))
        #expect(second.minX == 50)
        #expect(first.maxX == second.maxX)
        #expect(first.width > second.width)
    }

    @Test func malformedMinutesNeverTrap() {
        #expect(frame(-100, 99_999) != nil)
        #expect(frame(11 * 60, 10 * 60, column: 9, columns: 0) != nil)
    }

    @Test func theFitFollowsTheHeight() {
        #expect(CardFit.of(height: 4) == .none)
        #expect(CardFit.of(height: 16) == .title)
        guard case let .titleAndTime(lines) = CardFit.of(height: 60) else {
            Issue.record("a tall card shows its time")
            return
        }
        #expect(lines >= 2)
        if case let .titleAndTime(short) = CardFit.of(height: 30) { #expect(short == 1) }
    }
}

struct LaneTests {
    typealias F = Fixture

    @Test func barsPackIntoTheLowestFreeLane() {
        let a = F.item("a", column: 0)
        let b = F.item("b", column: 1)
        let c = F.item("c", column: 2)
        // a covers days 0-1, b day 2 (its app lane is 1, but lane 0 is free there), c day 0.
        let days = [F.day(0, allDay: [a, c]), F.day(1, allDay: [a]), F.day(2, allDay: [b])]
        let layout = CalendarLayout.lanes(days: days, maxLanes: 3)
        #expect(layout.laneCount == 2)
        #expect(layout.more.isEmpty)
        let byID = Dictionary(uniqueKeysWithValues: layout.bars.map { ($0.id, $0) })
        #expect(byID["a"]?.lane == 0 && byID["a"]?.startColumn == 0 && byID["a"]?.span == 2)
        #expect(byID["b"]?.lane == 0 && byID["b"]?.startColumn == 2)
        #expect(byID["c"]?.lane == 1)
    }

    @Test func whatDoesNotFitFoldsIntoAPlusPerColumn() {
        let bars = (0..<3).map { F.item("bar\($0)", column: $0) }
        let days = [F.day(0, allDay: bars), F.day(1, allDay: [])]
        let layout = CalendarLayout.lanes(days: days, maxLanes: 2)
        #expect(layout.laneCount == 2)
        #expect(layout.bars.map(\.id) == ["bar0"])
        #expect(layout.more == [LaneLayout.More(column: 0, count: 2)])
    }

    @Test func aFoldedBarIsCountedOnEveryDayItCovers() {
        let long = F.item("long", column: 0)
        let first = F.item("first", column: 1)
        let hidden = F.item("hidden", column: 2)
        let days = [F.day(0, allDay: [long, first, hidden]), F.day(1, allDay: [long]), F.day(2, allDay: [long])]
        let layout = CalendarLayout.lanes(days: days, maxLanes: 1)
        // One lane: "hidden" and "first" fold at column 0, which folds "long" too, over all three days.
        #expect(layout.bars.isEmpty)
        #expect(layout.more.map(\.column) == [0, 1, 2])
        #expect(layout.more.first?.count == 3)
        #expect(layout.more.last?.count == 1)
    }

    @Test func noBarsNoLanes() {
        #expect(CalendarLayout.lanes(days: [F.day(0), nil], maxLanes: 2) == .empty)
    }
}

struct CalendarContentTests {
    @Test func todayShowsTheNowLineFromTheHourBefore() throws {
        let content = CalendarLayout.content(
            snapshot: Fixture.snapshot(), now: Fixture.now, size: CGSize(width: 364, height: 382), dayOption: 3,
            offset: 0, locale: Locale(identifier: "en_US")
        )
        #expect(content.dayCount == 3)
        #expect(content.firstDay == Fixture.today)
        #expect(content.hours.lowerBound == 9)
        #expect(content.todayColumn == 0)
        let now = try #require(content.nowY)
        #expect(now > 0 && now < content.gridHeight)
        #expect(content.columns.map(\.isToday) == [true, false, false])
        #expect(content.title.contains("2026"))
        #expect(content.hourLabels.count == content.hours.count)
        // Cards sit inside the grid and inside their column.
        for column in content.columns {
            for card in column.cards {
                #expect(card.frame.minY >= 0 && card.frame.maxY <= content.gridHeight + 0.5)
                #expect(card.frame.maxX <= content.columnWidth)
            }
        }
        #expect(!content.lanes.bars.isEmpty)
    }

    @Test func aPagedWidgetHasNoNowLine() {
        let content = CalendarLayout.content(
            snapshot: Fixture.snapshot(), now: Fixture.now, size: CGSize(width: 364, height: 170), dayOption: 3,
            offset: 3, locale: Locale(identifier: "en_US")
        )
        #expect(content.offset == 3)
        #expect(content.todayColumn == nil && content.nowY == nil)
        #expect(content.firstDay == Fixture.today + 3)
    }

    @Test func aStoredPageBeyondTheWindowIsClamped() {
        let content = CalendarLayout.content(
            snapshot: Fixture.snapshot(), now: Fixture.now, size: CGSize(width: 364, height: 170), dayOption: 7,
            offset: 40, locale: Locale(identifier: "en_US")
        )
        #expect(content.offset == 7)
    }

    @Test func laterOpenCardsAreCounted() {
        var snapshot = Fixture.snapshot()
        snapshot.days[0].timed = [
            Fixture.item("late", start: 22 * 60, end: 23 * 60),
            Fixture.item("lateDone", start: 22 * 60, end: 23 * 60, state: .done),
        ]
        let content = CalendarLayout.content(
            snapshot: snapshot, now: Fixture.now, size: CGSize(width: 364, height: 170), dayOption: 1, offset: 0,
            locale: Locale(identifier: "en_US")
        )
        #expect(content.columns[0].cards.isEmpty)
        #expect(content.columns[0].later == 1)
    }

    @Test func weekendsAreWashedOnlyWhenTheSettingIsOn() {
        var snapshot = Fixture.snapshot() // Friday, Saturday, Sunday
        let on = CalendarLayout.content(
            snapshot: snapshot, now: Fixture.now, size: CGSize(width: 364, height: 170), dayOption: 3, offset: 0,
            locale: Locale(identifier: "en_US")
        )
        #expect(on.columns.map(\.isWeekend) == [false, true, true])
        snapshot.highlightWeekends = false
        let off = CalendarLayout.content(
            snapshot: snapshot, now: Fixture.now, size: CGSize(width: 364, height: 170), dayOption: 3, offset: 0,
            locale: Locale(identifier: "en_US")
        )
        #expect(off.columns.allSatisfy { !$0.isWeekend })
    }

    @Test func timeRangesFollowTheClock() {
        #expect(WidgetText.timeRange(9 * 60, 10 * 60 + 30, hour12: false) == "09:00–10:30")
        #expect(WidgetText.timeRange(14 * 60, 15 * 60, hour12: true) == "2:00–3:00 PM")
        #expect(WidgetText.timeRange(-5, 5000, hour12: false) == "00:00–24:00")
        #expect(WidgetText.title("  ") == "Untitled")
    }
}
