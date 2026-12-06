// Port of the "nothing lands hidden: keepOutOfNight" cases of web/src/lib/model/calendar-gesture.test.ts (hide the night,
// spec 2026-11-30 §5, §8 cases 16–21) that iOS has (no group, no copy, no Space move, no draft move: a draw here is the
// Android hold-and-extend draft), and the drag session's night: the strip it rests on, the side it came from, a press on
// a strip.
import Testing
import TPCore
import TPModel
@testable import TPCalendar

struct NightGestureTests {
    let d16 = epochDayOfCivil(2026, 11, 16)
    var d17: Int { d16 + 1 }

    func h(_ hh: Int, _ mm: Int = 0) -> Int { hh * 60 + mm }

    let night = axisOf(Night(hidden: true, start: 60, end: 420), open: false)
    let wrapped = axisOf(Night(hidden: true, start: 1380, end: 420), open: false)
    let open = axisOf(Night(hidden: true, start: 60, end: 420), open: true)

    func on(_ axis: TimeAxis? = nil, from: Int? = nil) -> GestureContext {
        GestureContext(axis: axis ?? night, nightFrom: from.map(Double.init))
    }

    func grid(_ day: Int, _ minute: Int) -> CalendarPoint { .grid(GridPoint(day: day, minute: Double(minute))) }

    /// A grid point on the strip (the grid's proportional minute, `nightPiece` set).
    func strip(_ day: Int, _ minute: Int, piece: Int = 0) -> CalendarPoint {
        .grid(GridPoint(day: day, minute: Double(minute), nightPiece: piece))
    }

    func timed(_ day: Int, _ from: Int, _ to: Int) -> CalendarSpan { .timed(startDay: day, startMin: from, endDay: day, endMin: to) }

    func timedOf(_ p: Proposal) -> [Int] {
        guard case let .timed(sd, sm, ed, em)? = p.span else {
            Issue.record("not timed: \(p)")
            return []
        }
        return [sd, sm, ed, em]
    }

    // ---- The pure step ----

    @Test func leavesEverySlotAloneOnTheIdentityOrAnOpenNight() {
        #expect(keepOutOfNight(.identity, h(2), h(3), from: .above) == Slot(h(2), h(3)))
        #expect(keepOutOfNight(open, h(2), h(3), from: .below, fixed: .start) == Slot(h(2), h(3)))
    }

    @Test func pushesASlotWhollyInsideAPieceToTheSideItCameFromKeepingItsLength() {
        #expect(keepOutOfNight(night, h(2), h(3), from: .above) == Slot(0, h(1)))
        #expect(keepOutOfNight(night, h(2), h(3), from: .below) == Slot(h(7), h(8)))
        // No room above 00:00: the other side.
        #expect(keepOutOfNight(night, h(2), h(4), from: .above) == Slot(h(7), h(9)))
        #expect(keepOutOfNight(wrapped, h(23, 15), h(23, 45), from: .below) == Slot(h(22, 30), h(23)))
    }

    @Test func aSlotTooLongToLeaveTheNightOnEitherSideLandsNextToItOneGridStepOutOfIt() {
        #expect(keepOutOfNight(wrapped, h(0, 30), h(6, 30), from: .above) == Slot(h(7), h(13)))
        #expect(keepOutOfNight(wrapped, h(0, 30), h(6, 30), from: .below) == Slot(h(7), h(13)))
        let long = axisOf(Night(hidden: true, start: 0, end: h(18)), open: false)
        #expect(keepOutOfNight(long, h(5), h(12), from: .below) == Slot(h(11, 15), h(18, 15)))
        #expect(keepOutOfNight(long, h(5), h(12), from: .above) == Slot(h(11, 15), h(18, 15)))
        let late = axisOf(Night(hidden: true, start: h(6), end: 0), open: false)
        #expect(keepOutOfNight(late, h(10), h(17), from: .below) == Slot(h(5, 45), h(12, 45)))
        // In a proposal: a 6 h card dropped in a 01:00–19:00 night is drawn across its end, not refused.
        let night18 = axisOf(Night(hidden: true, start: h(1), end: h(19)), open: false)
        let p = propose(
            .card(id: "c", part: .body, at: GridPoint(day: d16, minute: Double(h(19)))), current: timed(d16, h(17), h(23)),
            pointer: strip(d16, h(5)), on(night18, from: h(20))
        )
        #expect(timedOf(p) == [d16, h(13, 15), d16, h(19, 15)])
    }

    @Test func keepsASlotThatOnlyCrossesAnEdgeOrSpansThePiece() {
        #expect(keepOutOfNight(night, h(0, 30), h(1, 30), from: .above) == Slot(h(0, 30), h(1, 30)))
        #expect(keepOutOfNight(night, h(0, 30), h(8), from: .below) == Slot(h(0, 30), h(8)))
    }

    @Test func aResizeKeepsItsFixedEdgeAndStopsTheMovingOneAtTheStrip() {
        #expect(keepOutOfNight(night, 0, h(3), from: .above, fixed: .start) == Slot(0, h(1)))
        #expect(keepOutOfNight(night, 0, h(3), from: .below, fixed: .start) == Slot(0, h(7)))
        #expect(keepOutOfNight(night, h(5), h(9), from: .below, fixed: .end) == Slot(h(7), h(9)))
        // Its fixed edge inside the night: stopping at the strip would hide it, so nothing is proposed.
        #expect(keepOutOfNight(night, h(6), h(6, 30), from: .below, fixed: .start) == nil)
    }

    // ---- In the proposals, while the night is collapsed ----

    @Test func a30MinuteCardGrabbedAtItsBottomThePointerAt0700FromBelowLands0700To0730() {
        let p = propose(
            .card(id: "c", part: .body, at: GridPoint(day: d16, minute: Double(h(9, 28)))), current: timed(d16, h(9), h(9, 30)),
            pointer: grid(d16, h(7)), on(from: h(7, 20))
        )
        #expect(timedOf(p) == [d16, h(7), d16, h(7, 30)])
    }

    @Test func a60MinuteCardDraggedDownOntoTheStripFromAboveLands0000To0100() {
        let p = propose(
            .card(id: "c", part: .body, at: GridPoint(day: d17, minute: Double(h(10)))), current: timed(d17, h(10), h(11)),
            pointer: strip(d16, h(3)), on(from: h(0, 40))
        )
        #expect(timedOf(p) == [d16, 0, d16, h(1)])
    }

    @Test func theSideComesFromTheSlotWhenThePointersLastMinuteIsUnknown() {
        let press = Press.card(id: "c", part: .body, at: GridPoint(day: d17, minute: Double(h(10))))
        let card = timed(d17, h(10), h(11))
        #expect(timedOf(propose(press, current: card, pointer: strip(d16, h(2)), on())) == [d16, 0, d16, h(1)])
        #expect(timedOf(propose(press, current: card, pointer: strip(d16, h(5)), on())) == [d16, h(7), d16, h(8)])
    }

    @Test func aCardCrossingTheEdgeIsKeptAsProposed() {
        let p = propose(
            .card(id: "c", part: .body, at: GridPoint(day: d16, minute: Double(h(10)))), current: timed(d16, h(10), h(11)),
            pointer: grid(d16, h(0, 30)), on(from: h(0, 30))
        )
        #expect(timedOf(p) == [d16, h(0, 30), d16, h(1, 30)])
    }

    @Test func aResizeOfTheEndIntoTheStripStopsAt0100() {
        let p = propose(
            .card(id: "c", part: .bottom, at: GridPoint(day: d16, minute: Double(h(0, 30)))), current: timed(d16, 0, h(0, 30)),
            pointer: strip(d16, h(3)), on(from: h(0, 50))
        )
        #expect(timedOf(p) == [d16, 0, d16, h(1)])
    }

    @Test func aResizeOfTheTopIntoTheStripFromBelowStopsAt0700() {
        let p = propose(
            .card(id: "c", part: .top, at: GridPoint(day: d16, minute: Double(h(8)))), current: timed(d16, h(8), h(9)),
            pointer: strip(d16, h(4)), on(from: h(7, 30))
        )
        #expect(timedOf(p) == [d16, h(7), d16, h(9)])
    }

    @Test func aDrawIntoTheStripEndsAtItsEdge() {
        // The hold-and-extend draft from 00:00 dragged down onto the strip: 00:00–01:00; from 23:00 up onto it: 07:00–23:00.
        let c = on(from: h(0, 40))
        #expect(timedOf(draftOn(d16, draftRange(press: 0, pointer: Double(h(3)), defaultDurationMin: 60, snap: .grid), c)) == [d16, 0, d16, h(1)])
        let up = draftRange(press: Double(h(23)), pointer: Double(h(3)), defaultDurationMin: 60, snap: .grid)
        #expect(timedOf(draftOn(d16, up, on(from: h(8)), fixed: .end)) == [d16, h(7), d16, 1440])
        // The wrapped night's 23:00 strip from 22:00 down: 22:00–23:00.
        let down = draftRange(press: Double(h(22)), pointer: Double(h(23, 30)), defaultDurationMin: 60, snap: .grid)
        #expect(timedOf(draftOn(d16, down, on(wrapped, from: h(22, 50)))) == [d16, h(22), d16, h(23)])
    }

    @Test func aCarriedDropAndABarDroppedInTheGridLandJustOutsideTheStrip() {
        #expect(timedOf(propose(.carried(id: "s"), current: nil, pointer: strip(d16, h(3)), on(from: h(0, 30)))) == [d16, 0, d16, h(1)])
        #expect(timedOf(propose(.carried(id: "s"), current: nil, pointer: strip(d16, h(3)), on(from: h(8)))) == [d16, h(7), d16, h(8)])
        let bar = CalendarSpan.allDay(from: d16, to: d16)
        #expect(timedOf(propose(.bar(id: "b", part: .body, day: d16), current: bar, pointer: strip(d16, h(6)), on())) == [d16, h(7), d16, h(8)])
    }

    @Test func anOpenNightChangesNothing() {
        let p = propose(
            .card(id: "c", part: .body, at: GridPoint(day: d16, minute: Double(h(10)))), current: timed(d16, h(10), h(11)),
            pointer: grid(d16, h(3)), on(open, from: h(2))
        )
        #expect(timedOf(p) == [d16, h(3), d16, h(4)])
    }

    // ---- The drag session ----

    private func frame(axis: TimeAxis) -> CalendarFrame {
        let geo = RibbonGeometry(origin: d16, colW: 100, viewportW: 300, days: 3)
        return CalendarFrame(
            geometry: geo, scrollLeft: geo.scrollOf(d16), gutterW: 48, dateRowH: 50, headerH: 32, scrollY: 0, scale: 1,
            width: 348, height: 800, axis: axis
        )
    }

    @Test func aFrameReadsMinutesThroughTheAxisAndNamesTheStripUnderAPoint() {
        let f = frame(axis: night)
        // 01:00–07:00 collapsed at 1 pt a minute: the strip is 60 ... 84 below the grid's top (82).
        #expect(f.minuteAt(82 + 30) == 30)
        #expect(f.nightPiece(82 + 30) == nil)
        #expect(f.nightPiece(82 + 72) == 0)
        #expect(abs(f.minuteAt(82 + 72) - Double(h(4))) < 1e-9)
        #expect(f.minuteAt(82 + 84 + 60) == Double(h(8)))
        #expect(f.nightPiece(40) == nil, "the header")
        #expect(frame(axis: .identity).minuteAt(82 + 500) == 500)
    }

    @Test func aPressOnAStripDrawsNothingUntilItLeavesItThenFromTheEdgeItLeftBy() {
        let f = frame(axis: night)
        let x = 48.0 + 50
        var s = DragSession(
            press: .slot(GridPoint(day: d16, minute: Double(h(4)), nightPiece: 0)), item: nil, x: x, y: 82 + 72,
            prefs: CalendarPrefs()
        )
        s.update(x: x, y: 82 + 72, frame: f, header: .empty, force: true)
        #expect(s.proposal == .none)
        #expect(s.ghost == nil)
        #expect(s.restingPiece == 0)
        // Down past the strip to 08:00: drawn from the strip's bottom edge, 07:00.
        s.update(x: x, y: 82 + 84 + 60, frame: f, header: .empty)
        #expect(s.restingPiece == nil)
        #expect(timedOf(s.proposal) == [d16, h(7), d16, h(8)])
        #expect(s.nightFrom == Double(h(8)))
    }

    @Test func aDragKeepsTheSideItCameFromAndItsProposalOutOfTheNight() {
        let f = frame(axis: night)
        let x = 48.0 + 50
        let card = CalendarCard(
            key: "c", task: "c", day: d16, startMin: h(10), endMin: h(11), look: TaskLook(title: "c", hue: .blue),
            start: "10:00", end: "11:00", label: "c"
        )
        var s = DragSession(
            press: .card(id: "c", part: .body, at: GridPoint(day: d16, minute: Double(h(10)))), item: .card(card),
            x: x, y: 82 + 84 + 180, prefs: CalendarPrefs()
        )
        s.update(x: x, y: 82 + 84 + 180, frame: f, header: .empty, force: true)
        // Up onto the strip from below: lands just below it, 07:00–08:00, never at a guessed minute inside it.
        s.update(x: x, y: 82 + 72, frame: f, header: .empty)
        #expect(s.restingPiece == 0)
        #expect(timedOf(s.proposal) == [d16, h(7), d16, h(8)])
        #expect(s.ghost?.startMin == h(7))
    }
}
