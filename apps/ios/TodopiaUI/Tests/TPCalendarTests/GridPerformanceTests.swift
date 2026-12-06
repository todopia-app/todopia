// The renderer's cost with a busy week: 504 cards over seven days (72 a day, cascades of three) and a bar every other
// day, on a landscape iPhone's week. XCTest `measure` (the target's one XCTest use, apps/ios/AGENTS.md); each test also
// prints its mean per step, the number to hold against a 120 Hz frame (8.3 ms) on the simulator. The timings have no
// baseline (a shared laptop's simulator varies); what fails on a regression are the structural counts after them: a
// warmed-up pinch or swipe creates and configures no view, and a snapshot change configures only what changed.
import QuartzCore
import TPCore
import TPModel
import UIKit
import XCTest
@testable import TPCalendar

nonisolated final class GridPerformanceTests: XCTestCase {
    @MainActor
    private func makeGrid(span: Int, size: CGSize, night: Night? = nil) -> (UIWindow, CalendarGridView) {
        let monday = TPCalendar.weekStartDay(CalendarDemo.today, 1)
        var snapshot = CalendarDemo.busy(from: monday - 7, to: monday + 13, cardsPerDay: 72)
        if let night { snapshot.prefs.night = night }
        let window = UIWindow(frame: CGRect(origin: .zero, size: size))
        let g = CalendarGridView(snapshot: snapshot, viewState: CalendarViewState(span: span, firstDay: monday, scrollMinute: 6 * 60))
        g.frame = window.bounds
        window.addSubview(g)
        window.isHidden = false
        g.layoutIfNeeded()
        return (window, g)
    }

    private func report(_ name: String, steps: Int, seconds: Double) {
        print(String(format: "TPCalendar perf %@: %.3f ms per step over %d steps", name, seconds * 1000 / Double(steps), steps))
    }

    /// The first mount of a week: every view created and configured.
    @MainActor
    func testMountingABusyWeek() {
        let monday = TPCalendar.weekStartDay(CalendarDemo.today, 1)
        let snapshot = CalendarDemo.busy(from: monday - 7, to: monday + 13, cardsPerDay: 72)
        let size = CGSize(width: 852, height: 393)
        var total = 0.0
        var runs = 0
        measure(metrics: [XCTClockMetric()]) {
            let window = UIWindow(frame: CGRect(origin: .zero, size: size))
            let start = CACurrentMediaTime()
            let g = CalendarGridView(snapshot: snapshot, viewState: CalendarViewState(span: 7, firstDay: monday, scrollMinute: 6 * 60))
            g.frame = window.bounds
            window.addSubview(g)
            g.layoutIfNeeded()
            CATransaction.flush()
            total += CACurrentMediaTime() - start
            runs += 1
            window.isHidden = true
        }
        report("mount week (504 cards)", steps: runs, seconds: total)
    }

    /// A pinch: 60 zoom steps between 1 and 2 points per minute, every mounted frame re-laid out.
    @MainActor
    func testZoomingABusyWeek() {
        let (window, g) = makeGrid(span: 7, size: CGSize(width: 852, height: 393))
        defer { window.isHidden = true }
        let created = g.stats.cardsCreated
        var total = 0.0
        var steps = 0
        measure(metrics: [XCTClockMetric()]) {
            let start = CACurrentMediaTime()
            g.beginZoom()
            for i in 0..<60 {
                let t = Double(i) / 59
                g.zoom(to: CGFloat(1 + (i % 2 == 0 ? t : 1 - t)), focalY: 120)
                CATransaction.flush()
            }
            g.endZoom()
            total += CACurrentMediaTime() - start
            steps += 60
        }
        report("zoom step", steps: steps, seconds: total)
        XCTAssertLessThanOrEqual(g.stats.cardsCreated - created, g.cardViews.count, "a pinch never recycles a card to make it again")
        // Warmed up, a pinch only sets frames.
        let before = g.stats
        g.beginZoom()
        for i in 0..<60 { g.zoom(to: CGFloat(1 + Double(i % 2 == 0 ? i : 59 - i) / 59), focalY: 120) }
        g.endZoom()
        XCTAssertEqual(g.stats.cardsCreated, before.cardsCreated, "a pinch creates no card")
        XCTAssertEqual(g.stats.cardConfigures, before.cardConfigures, "a pinch configures no card")
        XCTAssertEqual(g.stats.barConfigures, before.barConfigures, "a pinch configures no bar")
        XCTAssertEqual(g.stats.columnsCreated + g.stats.cellsCreated, before.columnsCreated + before.cellsCreated)
        XCTAssertEqual(g.stats.accessibilityLists, before.accessibilityLists, "a pinch makes no accessibility list")
    }

    /// A swipe across two weeks in 1/12-day steps (the ribbon's offset per frame of a fling), mounting days as they
    /// come in and recycling those that leave, then the vertical scroll over the day.
    @MainActor
    func testScrollingABusyWeek() {
        let (window, g) = makeGrid(span: 7, size: CGSize(width: 852, height: 393))
        defer { window.isHidden = true }
        var total = 0.0
        var steps = 0
        measure(metrics: [XCTClockMetric()]) {
            let start = CACurrentMediaTime()
            let x0 = g.ribbon.contentOffset.x
            let colW = g.colW
            for i in 1...(14 * 12) {
                g.ribbon.contentOffset.x = x0 + colW * CGFloat(i) / 12
                CATransaction.flush()
            }
            for i in 1...(14 * 12) {
                g.ribbon.contentOffset.x = x0 + colW * CGFloat(14 * 12 - i) / 12
                CATransaction.flush()
            }
            let maxY = g.grid.contentSize.height - g.grid.bounds.height
            for i in 0...120 {
                g.grid.contentOffset.y = maxY * CGFloat(i) / 120
                CATransaction.flush()
            }
            total += CACurrentMediaTime() - start
            steps += 2 * 14 * 12 + 121
        }
        report("scroll step", steps: steps, seconds: total)
        XCTAssertLessThanOrEqual(g.cardPool.count, poolLimit)
        // Warmed up (one swipe at this scroll), a swipe across a week of data and back takes every view from the pools
        // (a swipe past the data's end parks more than a pool keeps) and leaves bars, the corner and the accessibility
        // lists alone.
        let x0 = g.ribbon.contentOffset.x
        func swipe() {
            for i in Array(1...(7 * 12)) + Array((0..<(7 * 12)).reversed()) {
                g.ribbon.contentOffset.x = x0 + g.colW * CGFloat(i) / 12
            }
        }
        swipe()
        let before = g.stats
        swipe()
        XCTAssertEqual(g.stats.cardsCreated, before.cardsCreated, "a swipe creates no card")
        XCTAssertEqual(g.stats.columnsCreated, before.columnsCreated, "a swipe creates no column")
        XCTAssertEqual(g.stats.cellsCreated, before.cellsCreated, "a swipe creates no date cell")
        XCTAssertEqual(g.stats.barConfigures, before.barConfigures, "a swipe configures no bar")
        XCTAssertEqual(g.stats.cornerConfigures, before.cornerConfigures, "a swipe configures no corner")
        XCTAssertEqual(g.stats.accessibilityLists, before.accessibilityLists, "a swipe makes no accessibility list")
    }

    /// A snapshot with one card changed in a busy week: the diff configures one view.
    @MainActor
    func testApplyingASnapshotChangeInABusyWeek() {
        let (window, g) = makeGrid(span: 7, size: CGSize(width: 852, height: 393))
        defer { window.isHidden = true }
        let monday = TPCalendar.weekStartDay(CalendarDemo.today, 1)
        var a = g.snapshot
        guard var day = a.days[monday], let key = g.cardViews.keys.first(where: { $0.hasPrefix("busy-\(monday)-") }),
              let i = day.cards.firstIndex(where: { $0.key == key }) else { return XCTFail("no mounted card on Monday") }
        day.cards[i].look.title += " (edited)"
        a.days[monday] = day
        let b = g.snapshot
        var total = 0.0
        var steps = 0
        let configured = g.stats.cardConfigures
        measure(metrics: [XCTClockMetric()]) {
            let start = CACurrentMediaTime()
            for _ in 0..<10 {
                g.setSnapshot(a)
                g.setSnapshot(b)
                CATransaction.flush()
            }
            total += CACurrentMediaTime() - start
            steps += 20
        }
        report("snapshot diff", steps: steps, seconds: total)
        XCTAssertEqual(g.stats.cardConfigures - configured, steps, "each snapshot configures exactly the changed card")
    }

    /// Hide the night (spec 2026-11-30 §10, ADR 0056): the zoom and the swipe with a collapsed night (a short wrapped
    /// one, 23:30–00:30, so nearly every card is drawn, as off; and 01:00–07:00) keep the off case's rules: a warmed-up
    /// pinch or swipe creates and configures no card and never changes the axis.
    @MainActor
    func testZoomingAndScrollingABusyWeekWithTheNightHidden() {
        for night in [Night(hidden: true, start: 1410, end: 30), Night(hidden: true, start: 60, end: 420)] {
            let (window, g) = makeGrid(span: 7, size: CGSize(width: 852, height: 393), night: night)
            defer { window.isHidden = true }
            XCTAssertTrue(g.shownAxis.collapsed)
            var total = 0.0
            let start = CACurrentMediaTime()
            g.beginZoom()
            for i in 0..<60 {
                let t = Double(i) / 59
                g.zoom(to: CGFloat(1 + (i % 2 == 0 ? t : 1 - t)), focalY: 120)
                CATransaction.flush()
            }
            g.endZoom()
            total += CACurrentMediaTime() - start
            report("zoom step, night \(night.start)-\(night.end)", steps: 60, seconds: total)
            let before = g.stats
            g.beginZoom()
            for i in 0..<60 { g.zoom(to: CGFloat(1 + Double(i % 2 == 0 ? i : 59 - i) / 59), focalY: 120) }
            g.endZoom()
            XCTAssertEqual(g.stats.cardsCreated, before.cardsCreated, "a pinch creates no card")
            XCTAssertEqual(g.stats.cardConfigures, before.cardConfigures, "a pinch configures no card")
            XCTAssertEqual(g.stats.axisChanges, before.axisChanges, "a pinch never changes the axis")
            let x0 = g.ribbon.contentOffset.x
            func swipe() {
                for i in Array(1...(7 * 12)) + Array((0..<(7 * 12)).reversed()) {
                    g.ribbon.contentOffset.x = x0 + g.colW * CGFloat(i) / 12
                }
            }
            swipe()
            let warmed = g.stats
            let swipeStart = CACurrentMediaTime()
            swipe()
            report("swipe step, night \(night.start)-\(night.end)", steps: 2 * 7 * 12, seconds: CACurrentMediaTime() - swipeStart)
            XCTAssertEqual(g.stats.cardsCreated, warmed.cardsCreated, "a swipe creates no card")
            XCTAssertEqual(g.stats.axisChanges, warmed.axisChanges)
        }
    }
}
