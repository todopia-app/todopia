// Port of apps/android/commands/src/test/kotlin/com/todopia/commands/TaskCloseCommandsTest.kt
// The task.toggleDone / task.toggleWontDo / task.delete / task.deleteRepeat / task.toggleBacklog cases of
// web/src/lib/commands/defs/defs.test.ts ("task commands", "subtask commands", "M5a", "M5b", "task.toggleWontDo"),
// and the regression cases pinning that completing never changes a task's date or time.
import Foundation
import Testing
@testable import TPCommands
import TPCore
import TPModel
import TPProto

/// Monday 16 Nov 2026, noon UTC.
private let MONDAY = instant("2026-11-16T12:00:00Z")
private let WEEKLY = "FREQ=WEEKLY;BYDAY=MO"
private let epoch = Google_Protobuf_Timestamp()

/// The weekly stand-up on Mondays from 16 Nov (current), so 23 and 30 Nov are virtual occurrences.
private func series(_ rrule: String = WEEKLY, _ over: (inout PbTask) -> Void = { _ in }) -> PbTask {
    allDaySeries("w", rrule, "2026-11-16") {
        $0.listID = INBOX
        $0.sortKey = "m"
        $0.title = "Stand-up"
        over(&$0)
    }
}

private func changed(_ t: PbTask, _ edit: (inout PbTask) -> Void) -> PbTask {
    var c = t
    edit(&c)
    return c
}

private func closed(
    _ status: PbTaskStatus,
    _ celebrate: [String],
    _ notice: OccurrenceNotice? = nil,
    _ select: String? = nil
) -> StepInfo {
    .closed(Closed(status: status, celebrate: celebrate, notice: notice, select: select))
}

@MainActor
struct TaskCloseCommandsTests {
    private let toggleDone = TaskCloseCommands.toggleDone
    private let toggleWontDo = TaskCloseCommands.toggleWontDo

    private func on(_ tasks: PbTask..., tags: [PbTag] = [], links: [PbTaskTag] = []) -> Harness {
        on(tasks, tags: tags, links: links)
    }

    private func on(_ tasks: [PbTask], tags: [PbTag] = [], links: [PbTaskTag] = []) -> Harness {
        harness(tasks: tasks, tags: tags, links: links, now: MONDAY)
    }

    private func copies(_ h: Harness) -> [PbTask] {
        h.store.tasks.values.filter { $0.id != "w" && $0.parentTaskID.isEmpty && !$0.hasDeletedAt }
    }

    private func onlyCopy(_ h: Harness) throws -> PbTask {
        let c = copies(h)
        try #require(c.count == 1)
        return try #require(c.first)
    }

    private func w(_ h: Harness) throws -> PbTask { try #require(h.task("w")) }

    private func status(_ h: Harness, _ id: String) throws -> PbTaskStatus { try #require(h.task(id)).status }

    private func statuses(_ h: Harness, _ ids: [String]) throws -> [PbTaskStatus] { try ids.map { try status(h, $0) } }

    @Test func toggleDoneFlipsTheStatus() throws {
        let h = harness(tasks: [top("a", "a")])
        let out = h.run(toggleDone, Subject("a"))
        #expect(out.ran && out.info == closed(.done, ["a"]))
        #expect(try status(h, "a") == .done)
        #expect(h.store.calls.count == 1 && h.store.calls.first?.count == 1)
        #expect(h.store.calls.first?.first?.paths == ["status"])
        let back = h.run(toggleDone, Subject("a"))
        #expect(back.ran && back.info == nil)
        #expect(try status(h, "a") == .todo)
    }

    @Test func toggleDoneOfAMissingTaskOrANoteDoesNothing() {
        let h = harness(tasks: [top("n", "a", status: .note)])
        #expect(h.run(toggleDone, Subject("zzz")).isUnavailable)
        #expect(!h.available(toggleDone, Subject("n")))
        #expect(!h.available(toggleWontDo, Subject("n")))
    }

    @Test func completingAParentClosesThreeLevelsInOneStepAWontDoSubtaskKeepsItsStatus() throws {
        let h = harness(tasks: [
            top("p", "a"),
            sub("c1", "p", "a"),
            sub("c2", "p", "b"),
            sub("g", "c1", "a"),
            sub("w", "p", "c", status: .wontDo),
        ])
        let sent = try h.roundTrip(toggleDone, Subject("p"))
        #expect(sent.map(\.id) == ["p", "c1", "g", "c2"])
        #expect(try statuses(h, ["p", "c1", "g", "c2", "w"]) == [.done, .done, .done, .done, .wontDo])
    }

    @Test func reopeningASubtaskReopensItsDoneAncestorsInTheSameStep() throws {
        let h = harness(tasks: [
            top("p", "a", status: .done),
            sub("c", "p", "a", status: .done),
            sub("g", "c", "a", status: .done),
        ])
        try h.roundTrip(toggleDone, Subject("g"))
        #expect(try statuses(h, ["p", "c", "g"]) == [.todo, .todo, .todo])
    }

    @Test func reopeningInTheBacklogPanelKeepsAnUndatedTaskThereAndADatedOneToDo() throws {
        let h = harness(tasks: [
            top("a", "a", status: .done),
            top("b", "b", status: .done),
            allDay(top("dated", "c", status: .done), "2026-11-16"),
        ])
        _ = h.run(toggleDone, Subject("a"))
        #expect(try status(h, "a") == .todo)
        h.env = CommandEnvironment(zone: ZONE, locale: UK, themeScheme: themeScheme, panel: .backlog,
                                   hideScheduled: false)
        _ = h.run(toggleDone, Subject("b"))
        #expect(try status(h, "b") == .backlog)
        _ = h.run(toggleDone, Subject("dated"))
        #expect(try status(h, "dated") == .todo)
    }

    @Test func aVirtualOccurrenceCompletesByADoneCopyAndAnExdateOneUndoRemovesBoth() throws {
        let g = uid(41)
        var k = PbTaskTag()
        k.id = uid(42)
        k.taskID = "w"
        k.tagID = g
        let h = on(series(), tags: [tag(g, name: "g")], links: [k])
        let out = h.run(toggleDone, Subject("w", occurrence: "2026-11-23"))
        let copy = try onlyCopy(h)
        #expect(copy.status == .done && copy.startDate == "2026-11-23" && copy.rrule == "")
        #expect(copy.title == "Stand-up")
        #expect(h.store.links.values.filter { $0.taskID == copy.id }.map(\.tagID) == [g])
        #expect(try w(h).exdates == ["2026-11-23"])
        #expect(try w(h).startDate == "2026-11-16")
        #expect(out.ran && out.info == closed(.done, ["w", copy.id], .next(day: day("2026-11-30")), copy.id))
        #expect(h.store.calls.count == 1)
        h.runner.undo()
        #expect(h.task(copy.id) == nil)
        #expect(try w(h).exdates.isEmpty)
        #expect(!h.runner.canUndo)
    }

    @Test func aSeriesWithoutAnOccurrenceCompletesItsCurrentOneAndAdvances() throws {
        let h = on(series())
        let sent = try h.roundTrip(toggleDone, Subject("w"))
        let copy = try onlyCopy(h)
        #expect(copy.status == .done && copy.startDate == "2026-11-16")
        let s = try w(h)
        #expect(s.startDate == "2026-11-23" && s.status == .todo && s.rrule == WEEKLY)
        #expect(sent.first?.op == .create)
    }

    @Test func theLastOccurrenceCompletesTheTaskItselfAndTheNoticeSaysTheSeriesEnded() throws {
        let h = on(series("\(WEEKLY);COUNT=1"))
        let out = h.run(toggleDone, Subject("w"))
        #expect(try w(h).status == .done)
        #expect(copies(h).isEmpty)
        #expect(out.ran && out.info == closed(.done, ["w"], .seriesEnded, nil))
    }

    @Test func aStaleOccurrenceIsUnavailable() {
        let h = on(series())
        #expect(!h.available(toggleDone, Subject("w", occurrence: "2026-11-17")))
        #expect(h.run(toggleDone, Subject("w", occurrence: "2026-11-17")).isUnavailable)
    }

    @Test func wontDoClosesTheTaskAndItsOpenSubtasksAndNeverCelebrates() throws {
        let h = harness(tasks: [top("p", "a"), sub("c", "p", "a"), sub("d", "p", "b", status: .done)])
        let out = h.run(toggleWontDo, Subject("p"))
        #expect(out.ran && out.info == closed(.wontDo, []))
        #expect(try statuses(h, ["p", "c", "d"]) == [.wontDo, .wontDo, .done])
        h.runner.undo()
        #expect(try statuses(h, ["p", "c", "d"]) == [.todo, .todo, .done])
    }

    @Test func wontDoOnAWontDoTaskReopensItAndXReopensItToo() throws {
        let h = harness(tasks: [top("a", "a", status: .wontDo), top("b", "b", status: .wontDo),
                                top("d", "c", status: .done)])
        try h.roundTrip(toggleWontDo, Subject("a"))
        #expect(try status(h, "a") == .todo)
        _ = h.run(toggleDone, Subject("b"))
        #expect(try status(h, "b") == .todo, "x reopens a won't-do task, never marks it done")
        _ = h.run(toggleWontDo, Subject("d"))
        #expect(try status(h, "d") == .wontDo, "a done task is marked won't do")
    }

    @Test func wontDoOnAnOccurrenceMakesAWontDoCopy() throws {
        let h = on(series())
        let out = h.run(toggleWontDo, Subject("w", occurrence: "2026-11-23"))
        let copy = try onlyCopy(h)
        #expect(copy.status == .wontDo)
        guard case let .closed(info)? = out.info else {
            Issue.record("not a closing: \(out)")
            return
        }
        #expect(info.celebrate.isEmpty)
    }

    /// A parent with open subtasks of every open kind (to-do, backlog, a grandchild) and subtasks closed or kept before
    /// (done a day earlier, won't do, a note): the closing is one step, and its one undo reopens exactly what it closed.
    private func family(_ parent: PbTask = top("p", "a")) -> [PbTask] {
        [
            parent,
            sub("c1", parent.id, "a"),
            sub("c2", parent.id, "b", status: .backlog),
            sub("g", "c1", "a"),
            changed(sub("d", parent.id, "c", status: .done)) { $0.completedAt = ts(instant("2026-11-15T08:00:00Z")) },
            changed(sub("x", parent.id, "d", status: .wontDo)) { $0.completedAt = ts(instant("2026-11-14T08:00:00Z")) },
            sub("n", parent.id, "e", status: .note),
        ]
    }

    private func familyStatuses(_ h: Harness) throws -> [PbTaskStatus] {
        try statuses(h, ["c1", "c2", "g", "d", "x", "n"])
    }

    @Test func undoingACompletionOrAWontDoReopensExactlyTheSubtasksItClosed() throws {
        for (command, status) in [(toggleDone, PbTaskStatus.done), (toggleWontDo, .wontDo)] {
            let h = harness(tasks: family())
            let before = h.state()
            #expect(h.run(command, Subject("p")).ran)
            #expect(h.store.calls.count == 1, "\(command.id): the parent and its subtasks in one step")
            #expect(try self.status(h, "p") == status)
            #expect(try familyStatuses(h) == [status, status, status, .done, .wontDo, .note], "\(command.id)")
            #expect(h.runner.undo())
            #expect(before == h.state(), "\(command.id): undo gives back every row as it was")
            #expect(!h.runner.canUndo, "\(command.id): one undo step")
        }
    }

    @Test func undoingTheLastOccurrencesClosingReopensTheSubtasksItClosed() throws {
        for (command, status) in [(toggleDone, PbTaskStatus.done), (toggleWontDo, .wontDo)] {
            let h = on(family(series("\(WEEKLY);COUNT=1")))
            let before = h.state()
            _ = h.run(command, Subject("w"))
            #expect(h.store.calls.count == 1, "\(command.id)")
            #expect(try w(h).status == status, "the last occurrence closes the task itself")
            #expect(try familyStatuses(h) == [status, status, status, .done, .wontDo, .note], "\(command.id)")
            #expect(h.runner.undo())
            #expect(before == h.state(), "\(command.id)")
            #expect(!h.runner.canUndo, "\(command.id)")
        }
    }

    @Test func undoingAnOccurrencesClosingGivesTheSeriesItsSubtasksBackAsTheyWere() throws {
        // Closing the current occurrence advances the series and starts its checklist again (closed subtasks reopen,
        // open ones stay open); the undo takes the copy away, moves the series back and closes those subtasks again.
        for (command, status) in [(toggleDone, PbTaskStatus.done), (toggleWontDo, .wontDo)] {
            let h = on(family(series()))
            let before = h.state()
            _ = h.run(command, Subject("w"))
            #expect(h.store.calls.count == 1, "\(command.id)")
            #expect(try onlyCopy(h).status == status)
            #expect(try w(h).startDate == "2026-11-23")
            #expect(try familyStatuses(h) == [.todo, .backlog, .todo, .todo, .todo, .note], "\(command.id)")
            #expect(h.runner.undo())
            #expect(before == h.state(), "\(command.id)")
            #expect(!h.runner.canUndo, "\(command.id)")
        }
    }

    @Test func deleteIsOneDeleteWithTheTaskDeletedNotice() throws {
        let h = harness(tasks: [top("a", "a"), sub("c", "a", "a")])
        let out = h.run(TaskCloseCommands.delete, Subject("a"))
        #expect(out.ran && out.info == .deleted(Deleted(.taskDeleted)))
        #expect(h.store.calls.count == 1 && h.store.calls.first?.count == 1)
        let m = try #require(h.store.calls.first?.first)
        #expect(m.op == .delete && m.id == "a")
        #expect(!m.trashBatchID.isEmpty)
        h.runner.undo()
        #expect(try !#require(h.task("a")).hasDeletedAt)
        #expect(h.run(TaskCloseCommands.delete, Subject("nope")).isUnavailable)
    }

    @Test func deletingARepeatingTaskAsksTheScopeFirst() {
        let h = on(series(), top("a", "a"))
        #expect(
            h.run(TaskCloseCommands.delete, Subject("w", occurrence: "2026-11-23")).effect
                == .askDeleteScope(subject: Subject("w", occurrence: "2026-11-23"), title: "Stand-up")
        )
        #expect(
            h.run(TaskCloseCommands.delete, Subject("w")).effect
                == .askDeleteScope(subject: Subject("w"), title: "Stand-up")
        )
        #expect(h.store.calls.isEmpty)
        #expect(!h.available(TaskCloseCommands.delete, Subject("w", occurrence: "2026-11-24")))
    }

    private func deleteRepeat(_ h: Harness, _ scope: DeleteScope, _ occurrence: String? = nil) -> RunOutcome {
        h.run(TaskCloseCommands.deleteRepeat, TaskDeleteRepeat("w", scope: scope, occurrence: occurrence))
    }

    private func deleted(_ notice: DeleteNotice, _ select: Subject? = nil) -> StepInfo {
        .deleted(Deleted(notice, select: select))
    }

    @Test func onlyThisRecurrenceExdatesAVirtualOneAndAdvancesTheCurrentOne() throws {
        let h = on(series())
        let a = deleteRepeat(h, .this, "2026-11-23")
        #expect(a.ran && a.info == deleted(.occurrenceDeleted, Subject("w", occurrence: "2026-11-16")))
        #expect(try w(h).exdates == ["2026-11-23"])
        #expect(try w(h).startDate == "2026-11-16")
        let b = deleteRepeat(h, .this)
        #expect(b.ran && b.info == deleted(.occurrenceDeleted, Subject("w", occurrence: "2026-11-30")))
        #expect(try w(h).startDate == "2026-11-30")
        #expect(try w(h).exdates.isEmpty)
        h.runner.undo()
        h.runner.undo()
        #expect(try w(h).startDate == "2026-11-16")
        #expect(try w(h).exdates.isEmpty)
        #expect(copies(h).isEmpty)
    }

    @Test func allFutureRecurrencesEndsTheRuleBeforeAVirtualOneAndTrashesAtTheCurrentOne() throws {
        let h = on(series("\(WEEKLY);COUNT=5"))
        let a = deleteRepeat(h, .future, "2026-11-30")
        #expect(a.ran && a.info == deleted(.repeatEnds(beforeDay: day("2026-11-30")), Subject("w", occurrence: "2026-11-16")))
        #expect(try w(h).rrule == "\(WEEKLY);UNTIL=20261129")
        #expect(h.store.calls.last?.map(\.paths) == [["rrule", "repeat_mode"]])
        h.runner.undo()
        #expect(try w(h).rrule == "\(WEEKLY);COUNT=5")
        let b = deleteRepeat(h, .future, "2026-11-16")
        #expect(b.ran && b.info == deleted(.taskDeleted))
        #expect(try w(h).hasDeletedAt)
    }

    @Test func allUnfinishedRecurrencesTrashesTheTaskAlsoFromAVirtualOccurrence() throws {
        let h = on(series())
        try h.roundTrip(TaskCloseCommands.deleteRepeat, TaskDeleteRepeat("w", scope: .unfinished, occurrence: "2026-11-30"))
        #expect(try w(h).hasDeletedAt)
        h.runner.undo()
        #expect(try !w(h).hasDeletedAt)
    }

    @Test func onlyThisAtTheLastOccurrenceTrashesTheTaskAndATaskThatDoesNotRepeatIsUnavailable() throws {
        let h = on(series("\(WEEKLY);COUNT=1"), top("a", "a"))
        let out = deleteRepeat(h, .this)
        #expect(out.ran && out.info == deleted(.taskDeleted))
        #expect(try w(h).hasDeletedAt)
        #expect(!h.available(TaskCloseCommands.deleteRepeat, TaskDeleteRepeat("a", scope: .this)))
    }

    @Test func completionModeOnlyThisOfACurrentOccurrenceAheadOfTodayStepsFromIt() throws {
        // Just completed: the current occurrence is 19 Nov, today is 16 Nov.
        let h = on(allDaySeries("w", "FREQ=DAILY;INTERVAL=2", "2026-11-19") {
            $0.listID = INBOX
            $0.repeatMode = .completion
        })
        let out = deleteRepeat(h, .this)
        #expect(out.ran && out.info == deleted(.occurrenceDeleted, Subject("w")))
        #expect(try w(h).startDate == "2026-11-21")
    }

    @Test func noticesNameATimedOccurrencesDateOnTheDevicesClock() throws {
        // Tue 09:00 Tokyo = Mon 19:00 New York.
        let tokyo = try #require(Zones.zone(named: "Asia/Tokyo"))
        let newYork = try #require(Zones.zone(named: "America/New_York"))
        let startAt = atWallTime(day("2026-11-17"), 9 * 60, tokyo)
        let call = task("w") {
            $0.listID = INBOX
            $0.scheduleKind = .timed
            $0.startAt = ts(startAt)
            $0.endAt = ts(startAt.addingTimeInterval(3600))
            $0.tz = "Asia/Tokyo"
            $0.rrule = "FREQ=WEEKLY;BYDAY=TU"
            $0.repeatMode = .due
        }
        func h() -> Harness {
            let h = harness(tasks: [call], now: MONDAY)
            h.env = CommandEnvironment(zone: newYork, locale: Locale(identifier: "en_US"), themeScheme: themeScheme,
                                       hideScheduled: false)
            return h
        }
        let done = h().run(toggleDone, Subject("w", occurrence: "2026-11-24"))
        guard case let .closed(c)? = done.info else {
            Issue.record("not a closing: \(done)")
            return
        }
        #expect(c.notice == .next(day: day("2026-11-30")))
        let ends = h().run(TaskCloseCommands.deleteRepeat,
                           TaskDeleteRepeat("w", scope: .future, occurrence: "2026-12-01"))
        guard case let .deleted(d)? = ends.info else {
            Issue.record("not a delete: \(ends)")
            return
        }
        #expect(d.notice == .repeatEnds(beforeDay: day("2026-11-30")))
    }

    @Test func intoTheBacklogTheTaskAndItsLiveOpenSubtreeGoWithSchedulesClearedOneUndoRestores() throws {
        let h = harness(tasks: [
            allDay(top("p", "a"), "2026-11-16"),
            allDay(sub("c1", "p", "a"), "2026-11-16"),
            sub("c2", "p", "b", status: .done),
            changed(sub("c3", "p", "c")) { $0.deletedAt = epoch },
            sub("c1a", "c1", "a"),
            top("q", "b"),
        ])
        let out = h.run(TaskCloseCommands.toggleBacklog, TaskRef("p"))
        #expect(out.ran && out.info == .backlogMoved(into: true))
        #expect(h.store.calls.count == 1)
        #expect(try statuses(h, ["p", "c1", "c1a", "c2", "c3"]) == [.backlog, .backlog, .backlog, .done, .todo])
        #expect(try #require(h.task("p")).scheduleKind == .none)
        h.runner.undo()
        #expect(try statuses(h, ["p", "c1", "c1a", "c2"]) == [.todo, .todo, .todo, .done])
        #expect(try #require(h.task("c1")).startDate == "2026-11-16")
    }

    @Test func outOfTheBacklogATaskWhoseParentIsNotBacklogAndItsBacklogSubtreeBecomeToDo() throws {
        let h = harness(tasks: [
            top("p", "a", status: .backlog),
            sub("c", "p", "a", status: .backlog),
            sub("d", "p", "b", status: .done),
            top("q", "b"),
            sub("alone", "q", "a", status: .backlog),
        ])
        let out = h.run(TaskCloseCommands.toggleBacklog, TaskRef("p"))
        #expect(out.ran && out.info == .backlogMoved(into: false))
        #expect(try statuses(h, ["p", "c", "d"]) == [.todo, .todo, .done])
        try h.roundTrip(TaskCloseCommands.toggleBacklog, TaskRef("alone"))
        #expect(try status(h, "alone") == .todo)
    }

    @Test func toggleBacklogIsUnavailableForADoneTaskABacklogSubtaskUnderABacklogParentATrashedOrMissingTaskOrANote() {
        let h = harness(tasks: [
            top("d", "a", status: .done),
            top("p", "b", status: .backlog),
            sub("c", "p", "a", status: .backlog),
            changed(top("gone", "c")) { $0.deletedAt = epoch },
            top("n", "d", status: .note),
        ])
        for id in ["d", "c", "gone", "nope", "n"] {
            #expect(!h.available(TaskCloseCommands.toggleBacklog, TaskRef(id)), "\(id)")
        }
        #expect(h.available(TaskCloseCommands.toggleBacklog, TaskRef("p")))
    }

    // Completing never changes a task's date or time (owner 2026-12-11: completed tasks no longer move to today, on any
    // client). The row's `done_keeps_date` false is the value that used to move them: these cases pin that it does not.

    private func completing(_ tasks: PbTask...) -> Harness {
        harness(tasks: tasks, settings: settings { $0.doneKeepsDate = false }, now: MONDAY)
    }

    private func dated(_ id: String, _ s: Schedule) -> PbTask { top(id, id).withSchedule(s) }

    private func scheduleIn(_ h: Harness, _ id: String) throws -> Schedule { scheduleOf(try #require(h.task(id))) }

    @Test func completingATimedTaskOnALaterDayKeepsItsStartEndAndZone() throws {
        // Tue 17 Nov 09:15-14:00 in Tokyo (a zone other than the device's); today is Mon 16 Nov.
        let tokyo = try #require(Zones.zone(named: "Asia/Tokyo"))
        let start = atWallTime(day("2026-11-17"), 9 * 60 + 15, tokyo)
        let timed = Schedule.timed(Schedule.Timed(startAt: start, endAt: start.addingTimeInterval(285 * 60),
                                                  tz: "Asia/Tokyo"))
        let h = completing(dated("t", timed))
        let before = try #require(h.task("t"))
        let sent = try h.roundTrip(toggleDone, Subject("t"))
        let t = try #require(h.task("t"))
        #expect(t.status == .done)
        #expect(t.startAt == before.startAt && t.endAt == before.endAt && t.tz == "Asia/Tokyo")
        #expect(scheduleOf(t) == timed)
        #expect(sent.map(\.paths) == [["status"]], "no schedule change in the step")
    }

    @Test func completingAnAllDayTaskOnAnEarlierDayKeepsItsDateAMultiDayOneKeepsBoth() throws {
        let yesterday = Schedule.days("2026-11-15", "2026-11-15")
        let span = Schedule.days("2026-11-19", "2026-11-21")
        let h = completing(dated("y", yesterday), dated("m", span))
        let sentY = try h.roundTrip(toggleDone, Subject("y"))
        let sentM = try h.roundTrip(toggleDone, Subject("m"))
        #expect(try statuses(h, ["y", "m"]) == [.done, .done])
        #expect(try scheduleIn(h, "y") == yesterday)
        #expect(try scheduleIn(h, "m") == span)
        #expect((sentY + sentM).map(\.paths) == [["status"], ["status"]], "no schedule change in the steps")
    }

    @Test func completingAnUndatedTaskLeavesItUndated() throws {
        let h = completing(changed(top("u", "u")) { $0.scheduleKind = .none })
        let sent = try h.roundTrip(toggleDone, Subject("u"))
        let t = try #require(h.task("u"))
        #expect(t.status == .done)
        #expect(t.scheduleKind == .none && scheduleOf(t) == .none)
        #expect(sent.map(\.paths) == [["status"]], "no schedule change in the step")
    }

    @Test func completingAnUpcomingOccurrencePutsItsDoneCopyOnTheOccurrencesOwnDayNotToday() throws {
        let h = completing(series("FREQ=DAILY"))
        let out = h.run(toggleDone, Subject("w", occurrence: "2026-11-17"))
        #expect(out.ran)
        let copy = try onlyCopy(h)
        #expect(copy.status == .done)
        #expect(scheduleOf(copy) == .days("2026-11-17", "2026-11-17"))
        #expect(try w(h).rrule == "FREQ=DAILY")
        #expect(try w(h).startDate == "2026-11-16")
        #expect(try w(h).exdates == ["2026-11-17"])
    }

    @Test func movingCompletedTasksToTodayIsNoLongerACommand() {
        #expect(Commands["settings.moveDoneToToday"] == nil)
    }
}
