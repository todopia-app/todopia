// The pure half of GestureLayer.kt ported into DragSession.swift: what a touch is on, the drag's steps and ghost, the
// drop's one call, the edge rules (Kotlin covers them through CalendarScreenTest's gestures; here they are values).
import Foundation
import Testing
import TPCore
@testable import TPCalendar

struct DragSessionTests {
    let day = CalendarDemo.today
    let prefs = CalendarPrefs(defaultDurationMin: 60)

    /// Three 100 point columns from `day`, the grid scrolled to 10:00 at 1 point per minute.
    var frame: CalendarFrame {
        let geo = RibbonGeometry(origin: day, colW: 100, viewportW: 300, days: 3)
        return CalendarFrame(
            geometry: geo, scrollLeft: geo.xOfDay(day), gutterW: 56, dateRowH: 62, headerH: 60,
            scrollY: 600, scale: 1, width: 356, height: 800
        )
    }

    func card(_ key: String, _ start: Int, _ end: Int, on d: Int? = nil) -> CalendarCard {
        CalendarCard(
            key: key, task: key, day: d ?? day, startMin: start, endMin: end, look: TaskLook(title: key, hue: .blue),
            start: "", end: nil, label: key
        )
    }

    func bar(_ key: String, from: Int, to: Int, lane: Int) -> CalendarBar {
        CalendarBar(
            key: key, task: key, from: from, to: to, lane: lane, startCol: from - day, span: to - from + 1,
            look: TaskLook(title: key, hue: .green), label: key
        )
    }

    var snapshot: CalendarSnapshot {
        CalendarSnapshot(
            from: day, to: day + 2,
            days: [CalendarDay(day: day, cards: [card("a", 660, 720)])],
            header: CalendarHeader(
                from: day, to: day + 2,
                bars: [bar("x", from: day, to: day + 1, lane: 0), bar("y", from: day, to: day, lane: 1)], laneCount: 2
            ),
            today: day, nowMinute: 0, prefs: prefs
        )
    }

    /// The view y of wall `minute` in `frame`.
    func y(_ minute: Double) -> Double { frame.gridTop + minute * frame.scale - frame.scrollY }

    /// The view x inside the column of `d`.
    func x(_ d: Int, _ dx: Double = 50) -> Double { frame.xOfDay(d) + dx }

    // ---- touchTarget ----

    @Test func aTouchFindsTheDateRowTheBorderTheGutterACardItsCheckboxAndAnEmptySlot() {
        let f = frame
        let s = snapshot
        func t(_ px: Double, _ py: Double, lifted: String? = nil) -> TouchTarget {
            touchTarget(x: px, y: py, frame: f, snapshot: s, lifted: lifted)
        }
        #expect(t(x(day), 20) == .ignore)
        #expect(t(x(day), f.gridTop + 3) == .border)
        #expect(t(20, y(700)) == .ignore)
        #expect(t(x(day), y(690)) == .card(card("a", 660, 720), part: nil))
        #expect(t(x(day, 8), y(665)) == .check(.card(card("a", 660, 720))))
        guard case let .slot(d, m) = t(x(day + 1), y(700)) else {
            Issue.record("not a slot")
            return
        }
        #expect(d == day + 1)
        #expect(abs(m - 700) < 0.001)
        // A lifted card's bottom handle wins just below its edge.
        #expect(t(x(day, 47), y(721), lifted: "a") == .card(card("a", 660, 720), part: .bottom))
    }

    @Test func aTouchInTheLanesFindsABarItsCheckboxOrAnEmptyCell() {
        let f = frame
        let s = snapshot
        let laneY = { (lane: Double) in f.headerTop + 2 + lane * 28 + 12 }
        #expect(touchTarget(x: x(day + 1), y: laneY(0), frame: f, snapshot: s, lifted: nil) == .bar(bar("x", from: day, to: day + 1, lane: 0), part: nil))
        #expect(touchTarget(x: x(day, 10), y: laneY(1), frame: f, snapshot: s, lifted: nil) == .check(.bar(bar("y", from: day, to: day, lane: 1))))
        #expect(touchTarget(x: x(day + 2), y: laneY(0), frame: f, snapshot: s, lifted: nil) == .cell(day: day + 2))
    }

    // ---- The drag ----

    @Test func aCardMovesInSteps15MinutesAtATimeAndDropsOneMove() {
        let c = card("a", 660, 720)
        var s = DragSession(press: .card(id: "a", part: .body, at: GridPoint(day: day, minute: 670)), item: .card(c), x: x(day), y: y(670), prefs: prefs)
        s.update(x: x(day), y: y(670), frame: frame, header: snapshot.header, force: true)
        #expect(s.ghost?.startMin == 660)
        #expect(s.ghost?.allowed == true)
        // Five minutes down is the same step: no new proposal.
        let sameStep = s.update(x: x(day), y: y(675), frame: frame, header: snapshot.header)
        #expect(!sameStep)
        #expect(s.proposal == .none)
        // To the next day, 47 minutes down: 11:45 rounds to the grid, a tick.
        let ticked = s.update(x: x(day + 1), y: y(717), frame: frame, header: snapshot.header)
        #expect(ticked)
        #expect(s.ghost?.day == day + 1)
        #expect(s.ghost?.startMin == 705)
        #expect(s.ghost?.endMin == 765)
        #expect(s.ghost?.text == "11:45–12:45")
        #expect(s.drop(frame: frame, header: snapshot.header) == .move(.card(c), CalendarMove(
            span: .timed(startDay: day + 1, startMin: 705, endDay: day + 1, endMin: 765), edge: .both
        )))
    }

    @Test func aSecondFingerMakesTheStepFiveMinutes() {
        let c = card("a", 660, 720)
        var s = DragSession(press: .card(id: "a", part: .body, at: GridPoint(day: day, minute: 670)), item: .card(c), x: x(day), y: y(670), prefs: prefs)
        s.fine = true
        s.update(x: x(day), y: y(677), frame: frame, header: snapshot.header)
        #expect(s.ghost?.startMin == 665)
    }

    @Test func aDragBackWhereItStartedKeepsTheLastGhostDimmedAndDropsNothing() {
        let c = card("a", 660, 720)
        var s = DragSession(press: .card(id: "a", part: .body, at: GridPoint(day: day, minute: 670)), item: .card(c), x: x(day), y: y(670), prefs: prefs)
        s.update(x: x(day), y: y(730), frame: frame, header: snapshot.header)
        #expect(s.ghost?.startMin == 720)
        s.update(x: x(day), y: y(671), frame: frame, header: snapshot.header)
        #expect(s.ghost?.startMin == 720)
        #expect(s.ghost?.allowed == false)
        #expect(s.drop(frame: frame, header: snapshot.header) == nil)
    }

    @Test func aCardCarriedIntoTheLanesBecomesAllDayInTheStartGroupUnderThePointer() {
        let c = card("a", 660, 720)
        var s = DragSession(press: .card(id: "a", part: .body, at: GridPoint(day: day, minute: 670)), item: .card(c), x: x(day), y: y(670), prefs: prefs)
        let laneY = frame.headerTop + 2 + 1.8 * 28
        s.update(x: x(day), y: laneY, frame: frame, header: snapshot.header)
        #expect(s.ghost?.header == true)
        guard case let .headerMove(item, move)? = s.drop(frame: frame, header: snapshot.header) else {
            Issue.record("not a header move")
            return
        }
        #expect(item == .card(c))
        #expect(move.span == .allDay(from: day, to: day))
        #expect(move.startDay == day)
        #expect(move.group.map(\.task) == ["x", "y"])
        #expect(move.after == "y")
    }

    @Test func aHeldSlotGrowsFromTheDefaultDurationAndDropsADraft() {
        var s = DragSession(press: .slot(GridPoint(day: day + 1, minute: 607)), item: nil, x: x(day + 1), y: y(607), prefs: prefs)
        s.update(x: x(day + 1), y: y(607), frame: frame, header: snapshot.header, force: true)
        #expect(s.ghost?.startMin == 600)
        #expect(s.ghost?.endMin == 660)
        #expect(s.ghost?.look == nil)
        s.update(x: x(day + 2), y: y(712), frame: frame, header: snapshot.header)
        #expect(s.drop(frame: frame, header: snapshot.header) == .draft(day: day + 1, startMin: 600, endMin: 720))
    }

    @Test func aHeldCellDraggedOverDaysDropsAnAllDayDraft() {
        let laneY = frame.headerTop + 10
        var s = DragSession(press: .headerCell(day: day + 2), item: nil, x: x(day + 2), y: laneY, prefs: prefs)
        s.update(x: x(day), y: laneY, frame: frame, header: snapshot.header, force: true)
        #expect(s.drop(frame: frame, header: snapshot.header) == .allDayDraft(from: day, to: day + 2))
    }

    @Test func aBarDroppedOnItsOwnDaysReordersUnlessItStaysInItsPlace() {
        let y0 = bar("y", from: day, to: day, lane: 1)
        let laneY = { (lane: Double) in frame.headerTop + 2 + lane * 28 }
        var s = DragSession(press: .bar(id: "y", part: .body, day: day), item: .bar(y0), x: x(day), y: laneY(1.5), prefs: prefs)
        s.update(x: x(day), y: laneY(1.5), frame: frame, header: snapshot.header, force: true)
        // Under x already: nothing to write.
        #expect(s.drop(frame: frame, header: snapshot.header) == nil)
        s.update(x: x(day), y: laneY(0.2), frame: frame, header: snapshot.header)
        #expect(s.ghost?.lane == 0)
        guard case let .headerMove(_, move)? = s.drop(frame: frame, header: snapshot.header) else {
            Issue.record("not a header move")
            return
        }
        #expect(move.span == nil)
        #expect(move.after == nil)
    }

    @Test func aBarsEndHandleStretchesItAndNamesTheEnd() {
        let x0 = bar("x", from: day, to: day + 1, lane: 0)
        let laneY = frame.headerTop + 14
        var s = DragSession(press: .bar(id: "x", part: .end, day: day + 1), item: .bar(x0), x: x(day + 1), y: laneY, prefs: prefs)
        s.update(x: x(day + 2), y: laneY, frame: frame, header: snapshot.header)
        #expect(s.drop(frame: frame, header: snapshot.header) == .move(.bar(x0), CalendarMove(span: .allDay(from: day, to: day + 2), edge: .end)))
    }

    @Test func aHeldHandleOfTheLiftedCardDraggedSidewaysMovesIt() {
        // The hold path: the press on the bottom handle waits for its first movement to say resize or move.
        let c = card("a", 660, 720)
        let press = Press.card(id: "a", part: .bottom, at: GridPoint(day: day, minute: 720))
        var held = DragSession(press: press, item: .card(c), x: x(day), y: y(720), prefs: prefs)
        held.awaitDirection()
        held.update(x: x(day), y: y(720), frame: frame, header: snapshot.header, force: true)
        held.update(x: x(day + 1), y: y(721), frame: frame, header: snapshot.header)
        #expect(held.press == .card(id: "a", part: .body, at: GridPoint(day: day, minute: 720)))
        #expect(held.drop(frame: frame, header: snapshot.header) == .move(.card(c), CalendarMove(
            span: .timed(startDay: day + 1, startMin: 660, endDay: day + 1, endMin: 720), edge: .both
        )))
        // Dragged along its axis, the handle still resizes.
        var resize = DragSession(press: press, item: .card(c), x: x(day), y: y(720), prefs: prefs)
        resize.awaitDirection()
        resize.update(x: x(day), y: y(750), frame: frame, header: snapshot.header)
        #expect(resize.drop(frame: frame, header: snapshot.header) == .move(.card(c), CalendarMove(
            span: .timed(startDay: day, startMin: 660, endDay: day, endMin: 750), edge: .end
        )))
        // A jitter under the slop decides nothing yet.
        var still = DragSession(press: press, item: .card(c), x: x(day), y: y(720), prefs: prefs)
        still.awaitDirection()
        still.update(x: x(day) + 1, y: y(720), frame: frame, header: snapshot.header)
        #expect(still.press == press)
    }

    // ---- The edge rules ----

    @Test func theGridScrollsNearItsEdgesFasterCloserAndTheSameAt60And120Hz() {
        let r = EdgeRules()
        let f = frame
        #expect(r.scrollDelta(y: f.gridTop + 2, frame: f, dt: 1.0 / 60) < 0)
        #expect(r.scrollDelta(y: f.height - 2, frame: f, dt: 1.0 / 60) > 0)
        #expect(r.scrollDelta(y: 400, frame: f, dt: 1.0 / 60) == 0)
        #expect(r.scrollDelta(y: f.gridTop - 10, frame: f, dt: 1.0 / 60) == 0)
        #expect(abs(r.scrollDelta(y: f.gridTop, frame: f, dt: 1.0 / 60)) > abs(r.scrollDelta(y: f.gridTop + 30, frame: f, dt: 1.0 / 60)))
        let twoFrames = 2 * r.scrollDelta(y: f.height - 10, frame: f, dt: 1.0 / 120)
        #expect(abs(twoFrames - r.scrollDelta(y: f.height - 10, frame: f, dt: 1.0 / 60)) < 1e-9)
        #expect(r.nearEdge(x: 200, y: f.height - 5, frame: f))
        #expect(!r.nearEdge(x: 200, y: 400, frame: f))
        #expect(r.pageSide(x: 60, frame: f) == -1)
        #expect(r.pageSide(x: f.width - 4, frame: f) == 1)
        #expect(r.pageSide(x: 200, frame: f) == 0)
    }

    @Test func aPageTurnsAfterAHoverAtOneSideAndAgainAfterEachHover() {
        var h = PageHover()
        #expect(h.tick(side: 1, now: 0, hover: 0.45) == 0)
        #expect(h.tick(side: 1, now: 0.3, hover: 0.45) == 0)
        #expect(h.tick(side: 1, now: 0.46, hover: 0.45) == 1)
        #expect(h.tick(side: 1, now: 0.6, hover: 0.45) == 0)
        #expect(h.tick(side: 1, now: 0.92, hover: 0.45) == 1)
        #expect(h.tick(side: 0, now: 1, hover: 0.45) == 0)
        #expect(h.tick(side: -1, now: 1.1, hover: 0.45) == 0)
    }

    // ---- The view state ----

    @Test func aNarrowWindowShowsAtMostThreeDaysAndKeepsTheStoredSpan() {
        let week = CalendarViewState(span: 7)
        #expect(week.shownSpan(compact: true) == 3)
        #expect(week.shownKind(compact: true) == .days)
        #expect(week.shownKind(compact: false) == .week)
        #expect(CalendarViewState(span: 1).shownKind(compact: true) == .day)
        #expect(CalendarViewState(span: 20, scale: 9, headerLanes: 0).span == 7)
        #expect(CalendarViewState(scale: 9).scale == CalendarViewState.maxScale)
        #expect(CalendarViewState.clampLanes(2.6) == 3)
    }

    @Test func theViewStateSurvivesARoundTripAndGarbageFallsBackToDefaults() throws {
        let s = CalendarViewState(span: 3, scale: 1.5, headerLanes: 3, headerExpanded: true, firstDay: day, scrollMinute: 420)
        let data = try JSONEncoder().encode(s)
        #expect(try JSONDecoder().decode(CalendarViewState.self, from: data) == s)
        let garbage = Data(#"{"span":"x","scale":99,"headerLanes":-3}"#.utf8)
        let g = try JSONDecoder().decode(CalendarViewState.self, from: garbage)
        #expect(g.span == 1)
        #expect(g.scale == CalendarViewState.maxScale)
        #expect(g.headerLanes == CalendarViewState.minHeaderLanes)
        #expect(g.firstDay == nil)
    }
}
