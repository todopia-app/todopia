// Port of apps/android/feature/calendar/src/test/kotlin/com/todopia/feature/calendar/gesture/CalendarGestureTest.kt
// (the cases of web/src/lib/model/calendar-gesture.test.ts). The arithmetic is in wall terms here (CalendarGesture.swift):
// the Kotlin cases about zones and instants (the device zone written, a DST day, a resize keeping the fixed end's
// instant) belong to the integration that makes instants; the last one is the `edge` a change names, tested below.
import Testing
import TPCore
@testable import TPCalendar

struct CalendarGestureTests {
    let d16 = epochDayOfCivil(2026, 11, 16)
    var d17: Int { d16 + 1 }
    var d18: Int { d16 + 2 }

    func h(_ hh: Int, _ mm: Int = 0) -> Int { hh * 60 + mm }

    func grid(_ day: Int, _ minute: Int) -> CalendarPoint { .grid(GridPoint(day: day, minute: Double(minute))) }
    func grid(_ day: Int, _ minute: Double) -> CalendarPoint { .grid(GridPoint(day: day, minute: minute)) }
    func at(_ day: Int, _ minute: Int) -> GridPoint { GridPoint(day: day, minute: Double(minute)) }
    func head(_ day: Int) -> CalendarPoint { .header(day: day) }

    func ctx(_ snap: Snap = .grid, duration: Int = 60, click: Bool = false) -> GestureContext {
        GestureContext(snap: snap, defaultDurationMin: duration, click: click)
    }

    func timed(_ day: Int, _ from: Int, _ to: Int, endDay: Int? = nil) -> CalendarSpan {
        .timed(startDay: day, startMin: from, endDay: endDay ?? day, endMin: to)
    }

    func allDay(_ from: Int, _ to: Int? = nil) -> CalendarSpan { .allDay(from: from, to: to ?? from) }

    /// A timed proposal as `[startDay, startMin, endDay, endMin]` (24:00 is the next day's 0, as the Kotlin reads it).
    func timedOf(_ p: Proposal) -> [Int] {
        guard case let .timed(sd, sm, ed, em)? = p.span else {
            Issue.record("not timed: \(p)")
            return []
        }
        return em == 1440 ? [sd, sm, ed + 1, 0] : [sd, sm, ed, em]
    }

    func allDayOf(_ p: Proposal) -> String {
        guard case let .allDay(from, to)? = p.span else {
            Issue.record("not all-day: \(p)")
            return ""
        }
        return "\(isoOfEpochDay(from))..\(isoOfEpochDay(to))"
    }

    func range(_ a: Int, _ b: Int) -> String { "\(isoOfEpochDay(a))..\(isoOfEpochDay(b))" }

    @Test func snapMinuteFloorsCeilsAndRoundsToTheStep() {
        #expect(snapMinute(Double(h(10, 7)), step: 15, .floor) == h(10))
        #expect(snapMinute(Double(h(10, 7)), step: 15, .ceil) == h(10, 15))
        #expect(snapMinute(Double(h(10, 7)), step: 15, .round) == h(10))
        #expect(snapMinute(Double(h(10, 8)), step: 15, .round) == h(10, 15))
        #expect(snapMinute(Double(h(10, 15)), step: 15, .ceil) == h(10, 15))
        #expect(snapMinute(Double(h(10, 7)), step: 5, .floor) == h(10, 5))
        #expect(snapMinute(Double(h(10, 7)) + 0.6, step: 5, .ceil) == h(10, 10))
        #expect(snapMinute(Double(h(10, 8)), step: 5, .round) == h(10, 10))
    }

    // ---- Create in the grid ----

    func drag(_ from: Int, _ to: Int, _ c: GestureContext? = nil, toDay: Int? = nil) -> Proposal {
        propose(.slot(at(d16, from)), current: nil, pointer: grid(toDay ?? d16, to), c ?? ctx())
    }

    @Test func aCreateSnapsTheEarlierEdgeDownAndTheLaterUpEitherWay() {
        #expect(timedOf(drag(h(10, 7), h(11, 20))) == [d16, h(10), d16, h(11, 30)])
        #expect(timedOf(drag(h(11, 20), h(10, 7))) == [d16, h(10), d16, h(11, 30)])
    }

    @Test func aCreateWithTheFineStepSnapsToFiveMinutes() {
        #expect(timedOf(drag(h(10, 7), h(11, 20), ctx(.fine))) == [d16, h(10, 5), d16, h(11, 20)])
    }

    @Test func aCreateIsAtLeastOneStepLong() {
        #expect(timedOf(drag(h(10), h(10, 3))) == [d16, h(10), d16, h(10, 15)])
        #expect(timedOf(drag(h(10), h(10, 3), ctx(.fine))) == [d16, h(10), d16, h(10, 5)])
    }

    @Test func aCreateKeepsThePressDayAndEndsAtMidnight() {
        #expect(timedOf(drag(h(10), h(11), toDay: d18)) == [d16, h(10), d16, h(11)])
        #expect(timedOf(drag(h(23), h(30))) == [d16, h(23), d17, 0])
        #expect(timedOf(drag(h(23, 55), h(23, 59))) == [d16, h(23, 45), d17, 0])
        #expect(timedOf(drag(h(1), -120)) == [d16, 0, d16, h(1)])
    }

    @Test func aCreateUsesThePressMinuteWhenThePointerIsInTheHeader() {
        #expect(timedOf(propose(.slot(at(d16, h(10, 7))), current: nil, pointer: head(d17), ctx())) == [d16, h(10), d16, h(10, 15)])
    }

    @Test func aClickIsTheDefaultDurationAtTheSlot() {
        func click(_ m: Int, _ c: GestureContext) -> Proposal { propose(.slot(at(d16, m)), current: nil, pointer: grid(d16, m), c) }
        #expect(timedOf(click(h(10, 7), ctx(click: true))) == [d16, h(10), d16, h(11)])
        #expect(timedOf(click(h(23, 40), ctx(click: true))) == [d16, h(23), d17, 0])
        #expect(timedOf(click(h(10), ctx(duration: 30, click: true))) == [d16, h(10), d16, h(10, 30)])
    }

    // ---- The long-press draft (an Android rule) ----

    @Test func aHeldDraftIsTheDefaultDurationThatTheDragExtends() {
        let c = ctx()
        func held(_ press: Int, _ pointer: Int) -> [Int] {
            timedOf(draftOn(d16, draftRange(press: Double(press), pointer: Double(pointer), defaultDurationMin: 60, snap: .grid), c))
        }
        #expect(held(h(14, 7), h(14, 7)) == [d16, h(14), d16, h(15)])
        #expect(held(h(14, 7), h(15, 47)) == [d16, h(14), d16, h(16)])
        #expect(held(h(14, 7), h(12, 50)) == [d16, h(12, 45), d16, h(15)])
        #expect(held(h(23, 40), h(25)) == [d16, h(23), d17, 0])
    }

    // ---- Create in the header ----

    @Test func aHeaderCreateCoversTheDaysEitherWayUpTo366() {
        let press = Press.headerCell(day: d16)
        #expect(allDayOf(propose(press, current: nil, pointer: head(d16), ctx(click: true))) == range(d16, d16))
        #expect(allDayOf(propose(press, current: nil, pointer: head(d18), ctx())) == range(d16, d18))
        #expect(allDayOf(propose(.headerCell(day: d18), current: nil, pointer: head(d16), ctx())) == range(d16, d18))
        #expect(allDayOf(propose(press, current: nil, pointer: grid(d18, h(10)), ctx())) == range(d16, d18))
        #expect(allDayOf(propose(press, current: nil, pointer: head(d16 + 366), ctx())) == range(d16, d16 + 366))
        #expect(propose(press, current: nil, pointer: head(d16 + 367), ctx()) == .none)
    }

    // ---- Move a card ----

    var card: CalendarSpan { timed(d16, h(10), h(11)) }

    func cardPress(_ minute: Int? = nil) -> Press { .card(id: "c", part: .body, at: at(d16, minute ?? h(10, 20))) }

    @Test func aMoveKeepsTheGrabOffsetTheDurationAndThePointersDay() {
        let p = propose(cardPress(), current: card, pointer: grid(d17, h(14, 50)), ctx())
        #expect(timedOf(p) == [d17, h(14, 30), d17, h(15, 30)])
        guard case let .change(id, _, edge) = p else {
            Issue.record("not a change")
            return
        }
        #expect(id == "c")
        #expect(edge == .both)
    }

    @Test func aMoveIsHeldWithinTheDay() {
        #expect(timedOf(propose(cardPress(), current: card, pointer: grid(d16, h(23, 50)), ctx())) == [d16, h(23), d17, 0])
        #expect(timedOf(propose(cardPress(), current: card, pointer: grid(d16, 5), ctx())) == [d16, 0, d16, h(1)])
    }

    @Test func aMoveToWhereItWasIsNone() {
        #expect(propose(cardPress(), current: card, pointer: grid(d16, h(10, 20)), ctx()) == .none)
        #expect(propose(cardPress(), current: card, pointer: grid(d16, h(10, 25)), ctx()) == .none)
    }

    @Test func aCardTakenIntoTheHeaderIsAllDayOnThePointersDay() {
        #expect(allDayOf(propose(cardPress(), current: card, pointer: head(d18), ctx())) == range(d18, d18))
    }

    @Test func aMoveOfAGoneTaskOrOneAcrossMidnightIsNone() {
        #expect(propose(cardPress(), current: nil, pointer: grid(d17, h(14)), ctx()) == .none)
        #expect(propose(cardPress(), current: timed(d16, h(22), h(2), endDay: d17), pointer: grid(d17, h(14)), ctx()) == .none)
    }

    @Test func aZeroLengthCardMovesAsTheShortestDuration() {
        let zero = timed(d16, h(10), h(10))
        let p = propose(.card(id: "z", part: .body, at: at(d16, h(10))), current: zero, pointer: grid(d16, h(12)), ctx())
        #expect(timedOf(p) == [d16, h(12), d16, h(12, 15)])
    }

    // ---- Move a bar ----

    @Test func aBarShiftsByWholeDaysItsSpanAndWallTimesKept() {
        let bar = allDay(d16, d18)
        #expect(allDayOf(propose(.bar(id: "b", part: .body, day: d17), current: bar, pointer: head(d16 + 4), ctx())) == range(d16 + 3, d16 + 5))
        let night = timed(d16, h(22), h(2), endDay: d18)
        #expect(timedOf(propose(.bar(id: "b", part: .body, day: d17), current: night, pointer: head(d18), ctx())) == [d17, h(22), d16 + 3, h(2)])
        let toMidnight = timed(d16, h(22), 1440, endDay: d17)
        #expect(timedOf(propose(.bar(id: "b", part: .body, day: d16), current: toMidnight, pointer: head(d18), ctx())) == [d18, h(22), d18 + 2, 0])
    }

    @Test func aBarTakenIntoTheGridIsTheDefaultDurationAtTheSlot() {
        let p = propose(.bar(id: "b", part: .body, day: d17), current: allDay(d16, d18), pointer: grid(d17, h(10, 10)), ctx())
        #expect(timedOf(p) == [d17, h(10), d17, h(11)])
    }

    @Test func aBarDroppedWhereItWasOrGoneIsNone() {
        let bar = allDay(d16, d18)
        #expect(propose(.bar(id: "b", part: .body, day: d17), current: bar, pointer: head(d17), ctx()) == .none)
        #expect(propose(.bar(id: "b", part: .body, day: d17), current: nil, pointer: head(d18), ctx()) == .none)
    }

    // ---- Resize a card ----

    func top(_ to: Int, _ c: GestureContext? = nil) -> Proposal {
        propose(.card(id: "c", part: .top, at: at(d16, h(10))), current: card, pointer: grid(d16, to), c ?? ctx())
    }

    func bottom(_ to: Int, toDay: Int? = nil, _ c: GestureContext? = nil) -> Proposal {
        propose(.card(id: "c", part: .bottom, at: at(d16, h(11))), current: card, pointer: grid(toDay ?? d16, to), c ?? ctx())
    }

    @Test func theTopEdgeMovesTheBottomFixedAtLeastAStep() {
        #expect(timedOf(top(h(9, 40))) == [d16, h(9, 45), d16, h(11)])
        #expect(timedOf(top(h(10, 55))) == [d16, h(10, 45), d16, h(11)])
        #expect(timedOf(top(h(12))) == [d16, h(10, 45), d16, h(11)])
        #expect(timedOf(top(h(9, 41), ctx(.fine))) == [d16, h(9, 40), d16, h(11)])
    }

    @Test func theBottomEdgeMovesUpTo24InTheCardsOwnDay() {
        #expect(timedOf(bottom(h(12, 20))) == [d16, h(10), d16, h(12, 15)])
        #expect(timedOf(bottom(h(24, 30))) == [d16, h(10), d17, 0])
        #expect(timedOf(bottom(h(10, 5))) == [d16, h(10), d16, h(10, 15)])
        #expect(timedOf(bottom(h(10, 2), ctx(.fine))) == [d16, h(10), d16, h(10, 5)])
        #expect(timedOf(bottom(h(12), toDay: d18)) == [d16, h(10), d16, h(12)])
    }

    @Test func aResizeThatKeepsTheEdgeOrLeavesTheGridIsNone() {
        #expect(bottom(h(11, 4)) == .none)
        #expect(propose(.card(id: "c", part: .bottom, at: at(d16, h(11))), current: card, pointer: head(d16), ctx()) == .none)
    }

    /// Kotlin's "a resize keeps the fixed edge's instant exactly": here the change names the end that moved, so the
    /// integration keeps the other end's stored instant.
    @Test func aResizeNamesTheEndItMoved() {
        guard case let .change(_, _, topEdge) = top(h(9, 40)), case let .change(_, _, bottomEdge) = bottom(h(12)) else {
            Issue.record("not changes")
            return
        }
        #expect(topEdge == .start)
        #expect(bottomEdge == .end)
    }

    // ---- Resize a bar ----

    @Test func anAllDayBarsEndsMoveKeepingStartBeforeEndWithin366Days() {
        let bar = allDay(d16, d18)
        func end(_ to: Int) -> Proposal { propose(.bar(id: "b", part: .end, day: d18), current: bar, pointer: head(to), ctx()) }
        func start(_ to: Int) -> Proposal { propose(.bar(id: "b", part: .start, day: d16), current: bar, pointer: head(to), ctx()) }
        #expect(allDayOf(end(d18 + 2)) == range(d16, d18 + 2))
        #expect(allDayOf(end(d17)) == range(d16, d17))
        #expect(allDayOf(start(d16 - 3)) == range(d16 - 3, d18))
        #expect(allDayOf(end(d16 - 1)) == range(d16, d16))
        #expect(allDayOf(start(d18 + 4)) == range(d18, d18))
        #expect(allDayOf(end(d16 + 366)) == range(d16, d16 + 366))
        #expect(end(d16 + 367) == .none)
        #expect(end(d18) == .none)
        #expect(allDayOf(propose(.bar(id: "b", part: .end, day: d18), current: bar, pointer: grid(d18 + 1, h(10)), ctx())) == range(d16, d18 + 1))
    }

    @Test func aTimedBarKeepsCrossingMidnightWithin14Days() {
        let bar = timed(d16, h(22), h(2), endDay: d18)
        func end(_ to: Int) -> Proposal { propose(.bar(id: "b", part: .end, day: d18), current: bar, pointer: head(to), ctx()) }
        func start(_ to: Int) -> Proposal { propose(.bar(id: "b", part: .start, day: d16), current: bar, pointer: head(to), ctx()) }
        #expect(timedOf(end(d18 + 3)) == [d16, h(22), d18 + 3, h(2)])
        #expect(timedOf(end(d16)) == [d16, h(22), d17, h(2)])
        #expect(timedOf(end(d16 - 5)) == [d16, h(22), d17, h(2)])
        #expect(timedOf(start(d17)) == [d17, h(22), d18, h(2)])
        #expect(timedOf(start(d18 + 4)) == [d17, h(22), d18, h(2)])
        #expect(timedOf(start(d16 - 2)) == [d16 - 2, h(22), d18, h(2)])
        #expect(end(d16 + 15) == .none)
        #expect(timedOf(end(d16 + 14)) == [d16, h(22), d16 + 14, h(2)])
    }

    // ---- directed ----

    @Test func aHandleDraggedAcrossItsAxisIsAMove() {
        let cardTop = Press.card(id: "c", part: .top, at: at(d16, h(10)))
        #expect(directed(cardTop, dx: 10, dy: 2) == .card(id: "c", part: .body, at: at(d16, h(10))))
        #expect(directed(cardTop, dx: 2, dy: 10) == cardTop)
        #expect(directed(cardTop, dx: 5, dy: 5) == cardTop)
        let barEnd = Press.bar(id: "b", part: .end, day: d16)
        #expect(directed(barEnd, dx: 2, dy: 10) == .bar(id: "b", part: .body, day: d16))
        #expect(directed(barEnd, dx: 10, dy: 2) == barEnd)
    }
}
