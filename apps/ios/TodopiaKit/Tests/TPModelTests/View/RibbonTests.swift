// Port of apps/android/model/src/test/kotlin/com/todopia/model/view/RibbonTest.kt
// web/src/lib/model/ribbon.test.ts: a week of 200 px columns around 2026-11-16 (epoch day 20773, a Monday).
import Foundation
import Testing
import TPCore
@testable import TPModel

private let origin = 20773
private let g7 = Geometry(origin: origin, colW: 200.0, viewportW: 1400.0, days: 7)
private let radius = canvasRadius

struct RibbonTests {
    @Test func theCanvasIs2RPlus1ColumnsWideAndTheOriginIsItsMiddleColumn() {
        #expect(g7.canvasWidth == Double(2 * radius + 1) * 200.0)
        #expect(g7.xOfDay(origin) == Double(radius) * 200.0)
        #expect(g7.xOfDay(origin - radius) == 0.0)
        #expect(g7.xOfDay(origin + radius) == g7.canvasWidth - 200)
    }

    @Test func xOfDayAndDayAtXRoundTripOnEveryDayOfTheCanvas() {
        for d in (origin - radius)...(origin + radius) where g7.dayAtX(g7.xOfDay(d)) != d {
            Issue.record("day \(d)")
        }
    }

    @Test func dayAtXFloorsInsideAColumn() {
        #expect(g7.dayAtX(g7.xOfDay(origin) + 199.5) == origin)
        #expect(g7.dayAtX(g7.xOfDay(origin) - 0.5) == origin - 1)
    }

    @Test func visibleRangeOnADayEdgeShowsExactly7DaysBetweenTwoEdgesThePartialDayAtEachEnd() {
        #expect(g7.visibleRange(g7.xOfDay(origin)) == VisibleDays(origin, origin + 6))
        #expect(g7.visibleRange(g7.xOfDay(origin) + 50) == VisibleDays(origin, origin + 7))
        let one = Geometry(origin: origin, colW: 1300.0, viewportW: 1300.0, days: 1)
        #expect(one.visibleRange(one.xOfDay(origin + 3)) == VisibleDays(origin + 3, origin + 3))
    }

    @Test func renderWindowIsTheVisibleRangePlusOneViewportOfDaysOnEachSideClampedToTheCanvas() {
        #expect(g7.renderWindow(g7.xOfDay(origin)) == VisibleDays(origin - 7, origin + 13))
        #expect(g7.renderWindow(g7.xOfDay(origin) + 50) == VisibleDays(origin - 7, origin + 14))
        #expect(g7.renderWindow(0.0) == VisibleDays(origin - radius, origin - radius + 13))
        let end = g7.canvasWidth - g7.viewportW
        #expect(g7.renderWindow(end) == VisibleDays(origin + radius - 13, origin + radius))
    }

    @Test func snapLeftRoundsToTheNearestDayEdge() {
        let x = g7.xOfDay(origin)
        #expect(g7.snapLeft(x) == x)
        #expect(g7.snapLeft(x + 99) == x)
        #expect(g7.snapLeft(x + 100) == x + 200)
        #expect(g7.snapLeft(x - 101) == x - 200)
    }

    @Test func reanchorShiftIs0WhileTheLeftDayIsWithinROver2OfTheOrigin() {
        let half = radius / 2
        #expect(g7.reanchorShift(g7.xOfDay(origin)) == 0)
        #expect(g7.reanchorShift(g7.xOfDay(origin + half)) == 0)
        #expect(g7.reanchorShift(g7.xOfDay(origin - half)) == 0)
        #expect(g7.reanchorShift(g7.xOfDay(origin + half) + 150) == 0)
    }

    @Test func reanchorShiftBeyondROver2MovesTheOriginOntoTheLeftDay() {
        let half = radius / 2
        #expect(g7.reanchorShift(g7.xOfDay(origin + half + 1)) == half + 1)
        #expect(g7.reanchorShift(g7.xOfDay(origin - half - 1)) == -half - 1)
        #expect(g7.reanchorShift(g7.xOfDay(origin + 250) + 30) == 250)
    }

    @Test func reanchorShiftKeepsTheLeftDayAndItsOffsetWhenApplied() {
        let s = g7.xOfDay(origin + 250) + 30
        let k = g7.reanchorShift(s)
        let moved = with(g7) { $0.origin += k }
        let s2 = s - Double(k) * g7.colW
        #expect(moved.dayAtX(s2) == g7.dayAtX(s))
        #expect(s2 - moved.xOfDay(moved.dayAtX(s2)) == 30.0)
        #expect(s2 == Double(radius) * g7.colW + 30) // back at the canvas centre
    }

    @Test func isoWeekday19700101WasAThursdayAndTheWeekWalksBeforeTheEpochToo() {
        #expect(isoWeekday(0) == 4)
        #expect((0...6).map(isoWeekday) == [4, 5, 6, 7, 1, 2, 3])
        #expect(isoWeekday(-1) == 3)
        #expect(isoWeekday(-4) == 7)
        #expect(isoWeekday(origin) == 1) // 2026-11-16 is a Monday
    }

    @Test func weekStartDayForAMondayStartIsTheMondayOnOrBeforeTheDay() {
        #expect(weekStartDay(origin, 1) == origin)
        #expect(weekStartDay(origin + 6, 1) == origin) // Sunday 22
        #expect(weekStartDay(origin + 7, 1) == origin + 7)
    }

    @Test func weekStartDayForASundayStartIsTheSundayOnOrBeforeTheDay() {
        #expect(weekStartDay(origin, 7) == origin - 1) // Monday 16 -> Sunday 15
        #expect(weekStartDay(origin - 1, 7) == origin - 1)
        #expect(weekStartDay(origin + 5, 7) == origin - 1) // Saturday 21
        #expect(weekStartDay(origin + 6, 7) == origin + 6)
    }

    @Test func weekStartDayWorksBeforeTheEpoch() {
        #expect(weekStartDay(0, 1) == -3) // Thursday 1970-01-01 -> Monday 1969-12-29
        #expect(isoWeekday(weekStartDay(-100, 6)) == 6)
    }

    @Test func theEffectiveWeekStartIsTheSettingElseTheLocales() {
        let germany = Locale(identifier: "de_DE")
        let us = Locale(identifier: "en_US")
        #expect(effectiveWeekStart(7, germany) == 7)
        #expect(effectiveWeekStart(0, germany) == localeWeekStart(germany))
        #expect(effectiveWeekStart(0, germany) == 1)
        #expect(effectiveWeekStart(0, us) == 7)
        #expect(effectiveWeekStart(9, us) == 7)
    }

    @Test func columnsAreWholeUnitsAndTheGutterTakesTheRest() {
        #expect(measureColumns(1400, 7) == Columns(colW: 188, gutterW: 84))
        #expect(measureColumns(1014, 7) == Columns(colW: 132, gutterW: 90)) // 930 / 7 = 132, 6 left over
        let narrow = measureColumns(300, 14)
        #expect(narrow.colW == 15)
        #expect(narrow.gutterW == 300 - 15 * 14)
        #expect(measureColumns(80, 7).colW == 1)
        // A pane measured narrower than its days (0 wide while a rotation lays it out) has no gutter, not a negative one.
        #expect(measureColumns(0, 7) == Columns(colW: 1, gutterW: 0))
        #expect(measureColumns(5, 7) == Columns(colW: 1, gutterW: 0))
        #expect(headerHeight(2) == 60)
    }
}
