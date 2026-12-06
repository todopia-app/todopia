// Port of apps/android/feature/calendar/src/test/kotlin/com/todopia/feature/calendar/ribbon/RibbonMathTest.kt, plus
// the ribbon geometry's cases (model/view/Ribbon.kt) the renderer leans on.
import Testing
import TPCore
@testable import TPCalendar

struct RibbonMathTests {
    let origin = 20_000
    var day: RibbonGeometry { RibbonGeometry(origin: origin, colW: 300, viewportW: 300, days: 1) }
    var week: RibbonGeometry { RibbonGeometry(origin: origin, colW: 40, viewportW: 280, days: 7) }

    @Test func aFlingInNDaysTurnsTheDaysShownFromWhereTheRibbonRested() {
        let three = RibbonGeometry(origin: origin, colW: 100, viewportW: 300, days: 3)
        let rest = origin + 2
        let start = three.xOfDay(rest)
        // However fast the flick, the next three days (owner 2026-11-24: a flick in 3 days ran on uncontrolled).
        #expect(three.restingScroll(start + 40, velocity: 9000, anchorDay: rest, pageDays: 3, slowToDay: true) == three.xOfDay(rest + 3))
        #expect(three.restingScroll(start - 40, velocity: -9000, anchorDay: rest, pageDays: 3, slowToDay: true) == three.xOfDay(rest - 3))
        // Dragged past a day and flicked on: still the page after the rest, not three days past the finger.
        #expect(three.restingScroll(start + 150, velocity: 3000, anchorDay: rest, pageDays: 3, slowToDay: true) == three.xOfDay(rest + 3))
        // A slow release rests on the nearest day edge: a drag moves the ribbon by single days.
        #expect(three.restingScroll(start + 60, velocity: 50, anchorDay: rest, pageDays: 3, slowToDay: true) == three.xOfDay(rest + 1))
        #expect(three.restingScroll(start - 40, velocity: 0, anchorDay: rest, pageDays: 3, slowToDay: true) == three.xOfDay(rest))
    }

    @Test func aFlingInDayViewTurnsExactlyOneDayItsWay() {
        let start = day.xOfDay(origin)
        #expect(day.restingScroll(start, velocity: 3000, anchorDay: 0, pageDays: 1) == day.xOfDay(origin + 1))
        #expect(day.restingScroll(start, velocity: -3000, anchorDay: 0, pageDays: 1) == day.xOfDay(origin - 1))
        let mid = start + 200
        #expect(day.restingScroll(mid, velocity: 5000, anchorDay: 0, pageDays: 1) == day.xOfDay(origin + 1))
        #expect(day.restingScroll(start + 100, velocity: 50, anchorDay: 0, pageDays: 1) == day.xOfDay(origin))
        #expect(day.restingScroll(mid, velocity: 0, anchorDay: 0, pageDays: 1) == day.xOfDay(origin + 1))
    }

    @Test func aFlingInWeekViewTurnsOnePageItsWayOrSettlesOnTheNearest() {
        let monday = origin - 3
        let start = week.xOfDay(monday) + 60
        #expect(week.restingScroll(start, velocity: 2000, anchorDay: monday, pageDays: 7) == week.xOfDay(monday + 7))
        #expect(week.restingScroll(start, velocity: -2000, anchorDay: monday, pageDays: 7) == week.xOfDay(monday))
        #expect(week.restingScroll(start, velocity: 50, anchorDay: monday, pageDays: 7) == week.xOfDay(monday))
        let past = week.xOfDay(monday) + 200
        #expect(week.restingScroll(past, velocity: 0, anchorDay: monday, pageDays: 7) == week.xOfDay(monday + 7))
        // A fling from a page edge turns exactly one page, whatever the anchor's week.
        let edge = week.xOfDay(monday)
        #expect(week.restingScroll(edge, velocity: 9000, anchorDay: monday - 14, pageDays: 7) == week.xOfDay(monday + 7))
    }

    @Test func theLeftAndRightDaysForgiveAFractionShortOfAnEdge() {
        let x = day.xOfDay(origin + 2)
        #expect(day.leftDay(x) == origin + 2)
        #expect(day.leftDay(x - 0.2) == origin + 2)
        #expect(day.leftDay(x - 10) == origin + 1)
        #expect(day.rightDay(x) == origin + 2)
        #expect(day.rightDay(x + 10) == origin + 3)
        #expect(week.rightDay(week.xOfDay(origin)) == origin + 6)
    }

    @Test func zoomKeepsTheFocalMinuteStill() {
        let scroll = 600.0
        let focal = 150.0
        let minute = (scroll + focal) / 1
        let zoomed = zoomedScroll(scroll, focalY: focal, oldScale: 1, newScale: 2)
        #expect((zoomed + focal) / 2 == minute)
    }

    @Test func theVerticalScrollStaysWithinTheDay() {
        #expect(clampScrollY(-20, contentH: 1440, viewportH: 600) == 0)
        #expect(clampScrollY(5000, contentH: 1440, viewportH: 600) == 840)
        #expect(clampScrollY(30, contentH: 300, viewportH: 600) == 0)
    }

    @Test func theComposedMinutesCoverOneViewportAroundTheVisibleOnesInBuckets() {
        let w = composedMinutes(scrollY: 600, viewportH: 300, scale: 1, bucket: 120)
        #expect(w.from == 240)
        #expect(w.to == 1200)
        #expect(w.meets(1000, 1100))
        #expect(!w.meets(0, 200))
        #expect(composedMinutes(scrollY: 590, viewportH: 300, scale: 1, bucket: 120) == w)
    }

    @Test func theNowLineOpensAtAThirdOfTheHeight() {
        #expect(scrollForNow(10 * 60, scale: 1, viewportH: 600) == 10 * 60 - 200)
    }

    // ---- The geometry (model/view/Ribbon.kt) ----

    @Test func daysAndCanvasPointsAreInverse() {
        let g = week
        for d in [g.firstDay, origin - 5, origin, origin + 100, g.lastDay] {
            #expect(g.dayAtX(g.xOfDay(d)) == d)
            #expect(g.dayAtX(g.xOfDay(d) + g.colW - 0.01) == d)
        }
        #expect(g.canvasWidth == Double(2 * RibbonGeometry.canvasRadius + 1) * g.colW)
    }

    @Test func theRenderWindowIsTheVisibleDaysAndAViewportEachSideWithinTheCanvas() {
        let g = week
        let s = g.xOfDay(origin)
        #expect(g.visibleRange(s) == origin...(origin + 6))
        #expect(g.renderWindow(s) == (origin - 7)...(origin + 13))
        #expect(g.renderWindow(0).lowerBound == g.firstDay)
    }

    @Test func theOriginMovesOnlyWhenTheScrollDriftedPastHalfTheRadius() {
        let g = day
        #expect(g.reanchorShift(g.xOfDay(origin + 100)) == 0)
        let far = origin + RibbonGeometry.canvasRadius / 2 + 1
        #expect(g.reanchorShift(g.xOfDay(far)) == far - origin)
        #expect(g.reanchorShift(g.xOfDay(origin - 300)) == -300)
    }

    @Test func weeksStartOnTheChosenWeekday() {
        let monday = epochDayOfCivil(2026, 11, 23)
        #expect(weekdayOfEpochDay(monday) == 1)
        #expect(weekStartDay(monday + 3, 1) == monday)
        #expect(weekStartDay(monday, 1) == monday)
        #expect(weekStartDay(monday + 3, 7) == monday - 1)
        #expect(weekStartDay(monday - 1, 7) == monday - 1)
    }

    @Test func columnsAreWholePointsAndTheGutterTakesTheRest() {
        let c = measureColumns(393, days: 3, gutterMin: 56)
        #expect(c.colW == 112)
        #expect(c.gutterW == 393 - 3 * 112)
        #expect(c.gutterW >= 56)
        let narrow = measureColumns(20, days: 7, gutterMin: 56)
        #expect(narrow.colW == 1)
        #expect(narrow.gutterW >= 0)
    }
}
