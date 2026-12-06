// A task carried onto the calendar from the Tasks panel (the wide layout; Android landscape spec §4, Kotlin's
// `Press.Sidebar` in CalendarGesture.kt and GestureLayer.kt's `enter` / `dropIn`, CalendarCrossDragTest.kt; the web's
// sidebar drop, M3b §5): the proposal, the carried drag's ghost and drop, and the one command the host runs.
import Foundation
import Testing
import TPCommands
import TPCore
import TPModel
import TPProto
import TPSync
@testable import TPCalendar

private let zone = CalendarPreviewData.zone
private let monday = CalendarPreviewData.today
private let us = Locale(identifier: "en_US")

struct CarriedProposalTests {
    let day = CalendarDemo.today
    let ctx = GestureContext(defaultDurationMin: 60)

    @Test func anUndatedTaskLandsAtTheSlotUnderThePointerForTheDefaultDuration() {
        let p = propose(.carried(id: "t"), current: nil, pointer: .grid(GridPoint(day: day + 1, minute: 9 * 60 + 40)), ctx)
        // The slot under the pointer: floored to the 15-minute grid, as a sidebar press on the web.
        #expect(p == .change(id: "t", span: .timed(startDay: day + 1, startMin: 9 * 60 + 30, endDay: day + 1, endMin: 10 * 60 + 30), edge: .both))
    }

    @Test func theFineStepAndTheDefaultDurationAreTheContexts() {
        let fine = GestureContext(snap: .fine, defaultDurationMin: 30)
        let p = propose(.carried(id: "t"), current: nil, pointer: .grid(GridPoint(day: day, minute: 9 * 60 + 7)), fine)
        #expect(p.span == .timed(startDay: day, startMin: 9 * 60 + 5, endDay: day, endMin: 9 * 60 + 35))
    }

    @Test func aDropNearMidnightIsHeldWithinTheDay() {
        let p = propose(.carried(id: "t"), current: nil, pointer: .grid(GridPoint(day: day, minute: 23 * 60 + 50)), ctx)
        #expect(p.span == .timed(startDay: day, startMin: 23 * 60, endDay: day, endMin: 1440))
    }

    @Test func theAllDayLanesMakeItAllDayThatDay() {
        let p = propose(.carried(id: "t"), current: nil, pointer: .header(day: day + 2), ctx)
        #expect(p == .change(id: "t", span: .allDay(from: day + 2, to: day + 2), edge: .both))
    }

    @Test func aDatedTaskIsRescheduledAndItsOwnPlaceChangesNothing() {
        let current = CalendarSpan.timed(startDay: day, startMin: 9 * 60, endDay: day, endMin: 10 * 60)
        let same = propose(.carried(id: "t"), current: current, pointer: .grid(GridPoint(day: day, minute: 9 * 60 + 10)), ctx)
        #expect(same == .none)
        let later = propose(.carried(id: "t"), current: current, pointer: .grid(GridPoint(day: day, minute: 14 * 60)), ctx)
        #expect(later.span == .timed(startDay: day, startMin: 14 * 60, endDay: day, endMin: 15 * 60))
        let allDay = CalendarSpan.allDay(from: day, to: day)
        #expect(propose(.carried(id: "t"), current: allDay, pointer: .header(day: day), ctx) == .none)
    }
}

struct CarriedSessionTests {
    let day = CalendarDemo.today
    let prefs = CalendarPrefs(defaultDurationMin: 60)
    let look = TaskLook(title: "Buy groceries", hue: .orange)

    /// Three 100 point columns from `day`, the grid scrolled to 10:00 at 1 point per minute.
    var frame: CalendarFrame {
        let geo = RibbonGeometry(origin: day, colW: 100, viewportW: 300, days: 3)
        return CalendarFrame(
            geometry: geo, scrollLeft: geo.xOfDay(day), gutterW: 56, dateRowH: 62, headerH: 60,
            scrollY: 600, scale: 1, width: 356, height: 800
        )
    }

    var header: CalendarHeader {
        CalendarHeader(
            from: day, to: day + 2,
            bars: [
                CalendarBar(key: "x", task: "x", from: day + 1, to: day + 1, lane: 0, startCol: 1, span: 1, look: look, label: "x"),
            ],
            laneCount: 1
        )
    }

    func y(_ minute: Double) -> Double { frame.gridTop + minute * frame.scale - frame.scrollY }
    func x(_ d: Int) -> Double { frame.xOfDay(d) + 50 }

    func session(current: CalendarSpan? = nil, at px: Double, _ py: Double) -> DragSession {
        var s = DragSession(carrying: CarriedTask(task: "t", look: look, current: current), x: px, y: py, prefs: prefs)
        s.update(x: px, y: py, frame: frame, header: header, force: true)
        return s
    }

    @Test func overTheGridItsGhostIsTheTaskAtTheSlotAndTheDropIsOneMove() {
        var s = session(at: x(day), y(11 * 60 + 20))
        #expect(s.sourceKey == nil)
        #expect(s.ghost?.look == look)
        #expect(s.ghost?.header == false)
        #expect(s.ghost?.startMin == 11 * 60 + 15)
        #expect(s.ghost?.endMin == 12 * 60 + 15)
        // A step of the grid makes a new ghost (a tick); a move inside the step does not.
        #expect(s.update(x: x(day), y: y(11 * 60 + 25), frame: frame, header: header) == false)
        #expect(s.update(x: x(day + 1), y: y(13 * 60), frame: frame, header: header) == true)
        #expect(s.drop(frame: frame, header: header) == .carriedMove(task: "t", CalendarMove(
            span: .timed(startDay: day + 1, startMin: 13 * 60, endDay: day + 1, endMin: 14 * 60), edge: .both
        )))
    }

    @Test func overTheLanesItIsAllDayThatDayAmongTheBarsThere() {
        // Below the day's one bar (lane 0): it stands after it.
        let s = session(at: x(day + 1), frame.headerTop + 2 + 1.5 * frame.metrics.lane)
        #expect(s.ghost?.header == true)
        guard case let .carriedHeaderMove(task, move)? = s.drop(frame: frame, header: header) else {
            Issue.record("not a header drop")
            return
        }
        #expect(task == "t")
        #expect(move.span == .allDay(from: day + 1, to: day + 1))
        #expect(move.startDay == day + 1)
        #expect(move.after == "x")
    }

    @Test func aDropOnItsOwnPlaceWritesNothing() {
        let current = CalendarSpan.timed(startDay: day, startMin: 11 * 60, endDay: day, endMin: 12 * 60)
        let s = session(current: current, at: x(day), y(11 * 60 + 5))
        #expect(s.drop(frame: frame, header: header) == nil)
    }
}

/// Records every command the host runs, runs none.
@MainActor
private final class RecordingRunner: CalendarCommandRunner {
    var runs: [(id: String, args: Any)] = []

    func execute<A>(_ command: Command<A>, _ args: A) -> RunOutcome {
        runs.append((command.id, args))
        return .unavailable
    }
}

/// The preview week plus an undated Inbox task, a note and a trashed task.
private func reader() -> MapPlannerReader {
    let base = CalendarPreviewData.reader()
    var tasks = base.tasks
    func undated(_ id: String, _ title: String, _ status: PbTaskStatus) -> PbTask {
        var t = PbTask()
        t.id = id
        t.listID = "list-inbox"
        t.title = title
        t.status = status
        t.sortKey = "b1V"
        t.scheduleKind = .none
        return t
    }
    tasks["errand"] = undated("errand", "Buy groceries", .todo)
    tasks["idea"] = undated("idea", "Gift ideas", .note)
    var gone = undated("gone", "Old", .todo)
    gone.deletedAt = Instants.timestamp(of: CalendarPreviewData.now)
    tasks["gone"] = gone
    return MapPlannerReader(lists: base.lists, tasks: tasks, settings: base.settings)
}

@MainActor
struct CarriedHostTests {
    private func host(_ runner: any CalendarCommandRunner, _ r: MapPlannerReader = reader()) -> CalendarHost {
        var sessions = ["s1", "s2"]
        return CalendarHost(
            runner: runner, reader: { r }, zone: { zone }, session: { sessions.removeFirst() },
            open: { _, _ in }, newTask: { _ in }
        )
    }

    private let look: (String) -> TaskLook = { TaskLook(title: "look of \($0)", hue: .blue) }

    @Test func theCalendarTakesALiveOpenTaskWithItsScheduleInWallTerms() throws {
        let h = host(RecordingRunner())
        let errand = try #require(h.carried("errand", look: look))
        #expect(errand.current == nil)
        #expect(errand.look.title == "look of errand")
        let budget = try #require(h.carried("budget", look: look))
        guard case let .timed(sd, _, ed, _)? = budget.current else {
            Issue.record("not timed")
            return
        }
        #expect(sd == ed)
        // A repeating task moves its series' schedule (Android: the rule stays).
        #expect(h.carried("standup", look: look) != nil)
    }

    @Test func notesClosedTrashedAndUnknownTasksAreRefused() {
        let h = host(RecordingRunner())
        for id in ["idea", "gym", "dentist", "gone", "nope"] {
            #expect(h.carried(id, look: look) == nil, "\(id)")
        }
    }

    @Test func aDropInTheGridIsOneSetScheduleOfTheTaskItself() throws {
        let runner = RecordingRunner()
        let h = host(runner) // the actions hold the host weakly
        let actions = h.actions(look: look)
        actions.moveCarried("errand", CalendarMove(
            span: .timed(startDay: monday + 1, startMin: 9 * 60, endDay: monday + 1, endMin: 10 * 60), edge: .both
        ))
        #expect(runner.runs.map(\.id) == ["task.setSchedule"])
        let a = try #require(runner.runs[0].args as? TaskSchedule)
        #expect(a == TaskSchedule(
            "errand", .at(atWallTime(monday + 1, 9 * 60, zone), atWallTime(monday + 1, 10 * 60, zone), "Europe/Berlin"),
            session: "s1"
        ))
    }

    @Test func aDropInTheLanesIsOneHeaderMove() throws {
        let runner = RecordingRunner()
        let h = host(runner) // the actions hold the host weakly
        let actions = h.actions(look: look)
        actions.headerMoveCarried("errand", CalendarHeaderMove(
            span: .allDay(from: monday + 2, to: monday + 2), startDay: monday + 2, after: "offsite", group: []
        ))
        #expect(runner.runs.map(\.id) == ["task.headerMove"])
        let a = try #require(runner.runs[0].args as? TaskHeaderMove)
        #expect(a == TaskHeaderMove("errand", day: monday + 2, after: "offsite", session: "s1", schedule: .days("2026-11-25", "2026-11-25")))
    }

    @Test func withTheRealRunnerTheDropIsOneUndoStepThatUndoesIt() throws {
        var steps: [[PbMutation]] = []
        let r = reader()
        let runner = Runner(
            sink: { steps.append($0) },
            reader: { r },
            rejections: { _ in ListenerToken {} },
            clock: FixedClock(CalendarPreviewData.now),
            environment: { CommandEnvironment(zone: zone, locale: us, themeScheme: { _ in nil }) }
        )
        host(runner, r).moveCarried("errand", CalendarMove(
            span: .timed(startDay: monday, startMin: 16 * 60, endDay: monday, endMin: 17 * 60), edge: .both
        ))
        #expect(steps.count == 1)
        let m = try #require(steps.first?.first)
        #expect(m.op == .update)
        #expect(m.task.id == "errand")
        #expect(m.task.scheduleKind == .timed)
        #expect(Instants.date(m.task.startAt) == atWallTime(monday, 16 * 60, zone))
        #expect(Instants.date(m.task.endAt) == atWallTime(monday, 17 * 60, zone))
        // One undo step takes the date away again.
        #expect(runner.canUndo)
        #expect(runner.undo())
        #expect(steps.count == 2)
        #expect(!runner.canUndo)
        #expect(steps[1].first { $0.task.id == "errand" }?.task.scheduleKind == PbScheduleKind.none)
    }
}
