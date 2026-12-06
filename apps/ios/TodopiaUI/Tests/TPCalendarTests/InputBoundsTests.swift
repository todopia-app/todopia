// Input from outside the grid (a persisted view state, synced preferences, placed items) is held within its bounds:
// garbage becomes a valid value instead of a trap at launch.
import Foundation
import Testing
import TPCore
import UIKit
@testable import TPCalendar

@MainActor
struct InputBoundsTests {
    @Test func aStoredFirstDayFarOutsideTheCivilYearsLandsOnTheNearestBound() throws {
        for (raw, bound) in [(Int.max, CalendarViewState.dayRange.upperBound), (Int.min, CalendarViewState.dayRange.lowerBound)] {
            let data = Data(#"{"span":3,"firstDay":\#(raw),"scrollMinute":\#(raw)}"#.utf8)
            let s = try JSONDecoder().decode(CalendarViewState.self, from: data)
            #expect(s.firstDay == bound)
            #expect(s.scrollMinute.map { (0...1439).contains($0) } == true)
            #expect(CalendarViewState(firstDay: raw).firstDay == bound)
        }
        #expect(civilOfEpochDay(CalendarViewState.dayRange.lowerBound).year == 0)
        #expect(civilOfEpochDay(CalendarViewState.dayRange.upperBound).year == 9999)
    }

    @Test func everyFieldHoldsItsBoundsWhenSetAfterTheInit() {
        var s = CalendarViewState()
        s.span = 0
        #expect(s.span == 1)
        s.span = 99
        #expect(s.span == CalendarViewState.wideMaxDays)
        s.scale = .nan
        #expect(s.scale == CalendarViewState.defaultScale)
        s.scale = .infinity
        #expect(s.scale == CalendarViewState.defaultScale)
        s.scale = 1000
        #expect(s.scale == CalendarViewState.maxScale)
        s.headerLanes = -4
        #expect(s.headerLanes == CalendarViewState.minHeaderLanes)
        s.firstDay = .max
        #expect(s.firstDay == CalendarViewState.dayRange.upperBound)
        s.scrollMinute = -5
        #expect(s.scrollMinute == 0)
        #expect(CalendarViewState(scale: .nan).scale == CalendarViewState.defaultScale)
    }

    @Test func aGridRestoredOnAGarbageDayLaysOutAndJumpsWithoutATrap() throws {
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 393, height: 760))
        defer { window.isHidden = true }
        let data = Data(#"{"span":7,"firstDay":\#(Int.max),"scale":1}"#.utf8)
        let state = try JSONDecoder().decode(CalendarViewState.self, from: data)
        let g = CalendarGridView(snapshot: CalendarDemo.snapshot(), viewState: state)
        g.frame = window.bounds
        window.addSubview(g)
        g.layoutIfNeeded()
        #expect(g.visibleDays.lowerBound <= CalendarViewState.dayRange.upperBound)
        g.show(day: .min, animated: false)
        g.layoutIfNeeded()
        #expect(g.visibleDays.lowerBound == CalendarViewState.dayRange.lowerBound)
        g.setViewState(CalendarViewState(span: 1, firstDay: .max))
        g.layoutIfNeeded()
        #expect(g.visibleDays.lowerBound == CalendarViewState.dayRange.upperBound)
    }

    @Test func anUnsetWeekStartIsTheLocalesFirstWeekdayAndABadDurationAnHour() {
        #expect(CalendarPrefs(weekStart: 0, locale: Locale(identifier: "en_US")).weekStart == 7) // Sunday
        #expect(CalendarPrefs(weekStart: 0, locale: Locale(identifier: "de_DE")).weekStart == 1) // Monday
        #expect(CalendarPrefs(weekStart: 3).weekStart == 3)
        var p = CalendarPrefs(weekStart: 1)
        p.weekStart = 42
        #expect((1...7).contains(p.weekStart))
        #expect(CalendarPrefs(defaultDurationMin: 0).defaultDurationMin == CalendarPrefs.defaultDuration)
        #expect(CalendarPrefs(defaultDurationMin: 90).defaultDurationMin == 90)
    }

    @Test func aBadPlacementIsHeldWithinItsBounds() {
        let look = TaskLook(title: "T", hue: .blue)
        let c = CalendarCard(
            key: "c", task: "c", day: 0, startMin: -30, endMin: Int.min, column: 5, columns: 0,
            look: look, start: "", end: nil, label: "c"
        )
        #expect(c.columns >= 1 && (0..<c.columns).contains(c.column))
        #expect(c.startMin >= 0 && c.endMin >= c.startMin && c.endMin <= endOfDay)
        #expect(CalendarMetrics().cardHeight(c, scale: 1) > 0)
        let b = CalendarBar(key: "b", task: "b", from: 0, to: 0, lane: -2, startCol: 0, span: 0, look: look, label: "b")
        #expect(b.span >= 1 && b.lane >= 0)
    }
}
