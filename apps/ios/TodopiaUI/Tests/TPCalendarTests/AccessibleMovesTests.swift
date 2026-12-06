// The VoiceOver moves: the same `CalendarMove` a drop makes, offered only when the model takes the result.
import Testing
import TPCore
@testable import TPCalendar

struct AccessibleMovesTests {
    let d = 20_000

    @Test func aCardMovesByAStepOrADayAndItsEndByAStep() {
        let span = CalendarSpan.timed(startDay: d, startMin: 600, endDay: d, endMin: 660)
        let s = gridMinutes
        #expect(accessibleMove(span, .earlier, card: true) == CalendarMove(span: .timed(startDay: d, startMin: 600 - s, endDay: d, endMin: 660 - s), edge: .both))
        #expect(accessibleMove(span, .later, card: true) == CalendarMove(span: .timed(startDay: d, startMin: 600 + s, endDay: d, endMin: 660 + s), edge: .both))
        #expect(accessibleMove(span, .nextDay, card: true) == CalendarMove(span: .timed(startDay: d + 1, startMin: 600, endDay: d + 1, endMin: 660), edge: .both))
        #expect(accessibleMove(span, .previousDay, card: true) == CalendarMove(span: .timed(startDay: d - 1, startMin: 600, endDay: d - 1, endMin: 660), edge: .both))
        #expect(accessibleMove(span, .shorter, card: true) == CalendarMove(span: .timed(startDay: d, startMin: 600, endDay: d, endMin: 660 - s), edge: .end))
        #expect(accessibleMove(span, .longer, card: true) == CalendarMove(span: .timed(startDay: d, startMin: 600, endDay: d, endMin: 660 + s), edge: .end))
    }

    @Test func aCardKeepsItsDayAndItsLeastLength() {
        let late = CalendarSpan.timed(startDay: d, startMin: 1380, endDay: d, endMin: endOfDay)
        #expect(accessibleMove(late, .later, card: true) == nil) // past midnight
        #expect(accessibleMove(late, .longer, card: true) == nil)
        let early = CalendarSpan.timed(startDay: d, startMin: 0, endDay: d, endMin: 60)
        #expect(accessibleMove(early, .earlier, card: true) == nil)
        let step = CalendarSpan.timed(startDay: d, startMin: 600, endDay: d, endMin: 600 + gridMinutes)
        #expect(accessibleMove(step, .shorter, card: true) == nil)
        // An end at midnight stays 1440 of its own day.
        let toMidnight = CalendarSpan.timed(startDay: d, startMin: 1380 - gridMinutes, endDay: d, endMin: endOfDay - gridMinutes)
        #expect(accessibleMove(toMidnight, .later, card: true)?.span == .timed(startDay: d, startMin: 1380, endDay: d, endMin: endOfDay))
    }

    @Test func aTimedBarCrossesMidnightAndAnAllDayOneMovesByDays() {
        let bar = CalendarSpan.timed(startDay: d, startMin: 1380, endDay: d + 1, endMin: 60)
        #expect(accessibleMove(bar, .later, card: false)?.span == .timed(startDay: d, startMin: 1395, endDay: d + 1, endMin: 75))
        let allDay = CalendarSpan.allDay(from: d, to: d + 1)
        #expect(accessibleMove(allDay, .earlier, card: false) == nil)
        #expect(accessibleMove(allDay, .nextDay, card: false) == CalendarMove(span: .allDay(from: d + 1, to: d + 2), edge: .both))
        #expect(accessibleMove(allDay, .shorter, card: false) == CalendarMove(span: .allDay(from: d, to: d), edge: .end))
        #expect(accessibleMove(.allDay(from: d, to: d), .shorter, card: false) == nil)
        #expect(accessibleMove(allDay, .longer, card: false) == CalendarMove(span: .allDay(from: d, to: d + 2), edge: .end))
    }
}
