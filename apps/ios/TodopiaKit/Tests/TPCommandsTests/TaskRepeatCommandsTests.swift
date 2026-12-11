// Port of apps/android/commands/src/test/kotlin/com/todopia/commands/TaskRepeatCommandsTest.kt
// The task.setRepeat / task.skipOccurrence / task.detachOccurrence cases and the "redo of the repeat steps" of
// web/src/lib/commands/defs/defs.test.ts ("M5b").
import Foundation
import Testing
@testable import TPCommands
import TPCore
import TPModel
import TPProto

private let monday = instant("2026-11-16T12:00:00Z")
private let weekly = "FREQ=WEEKLY;BYDAY=MO"

private func series(_ rrule: String = weekly, _ over: (inout PbTask) -> Void = { _ in }) -> PbTask {
    allDaySeries("w", rrule, "2026-11-16") {
        $0.listID = INBOX
        $0.sortKey = "m"
        $0.title = "Stand-up"
        over(&$0)
    }
}

@MainActor
struct TaskRepeatCommandsTests {
    private let setRepeat = TaskRepeatCommands.setRepeat

    // Completion keeps the date here (`done_keeps_date`): these cases are about the copies, not the move to today.
    private func on(_ tasks: PbTask...) -> Harness {
        harness(tasks: tasks, settings: settings { $0.doneKeepsDate = true }, now: monday)
    }

    private func w(_ h: Harness) throws -> PbTask { try #require(h.task("w")) }

    private func copies(_ h: Harness) -> [PbTask] {
        h.store.tasks.values.filter { $0.id != "w" && $0.title == "Stand-up" && !$0.hasDeletedAt }
    }

    @Test func anUndatedTaskIsDatedTodayInTheSameStepDontRepeatClearsAndTheStartSnapsToTheRule() throws {
        let h = on(top("a", "a"), allDay(top("b", "b"), "2026-11-17"))
        try h.roundTrip(setRepeat, TaskRepeat("a", rrule: "FREQ=DAILY"))
        let a = try #require(h.task("a"))
        #expect(a.startDate == "2026-11-16")
        #expect(a.rrule == "FREQ=DAILY")
        #expect(a.repeatMode == .due)
        _ = h.run(setRepeat, TaskRepeat("a", rrule: ""))
        let a2 = try #require(h.task("a"))
        #expect(a2.startDate == "2026-11-16")
        #expect(a2.rrule == "")
        _ = h.run(setRepeat, TaskRepeat("b", rrule: "FREQ=WEEKLY;BYDAY=MO,WE"))
        #expect(try #require(h.task("b")).startDate == "2026-11-18")
    }

    @Test func setRepeatIsUnavailableForADoneOrTrashedTaskAnUnchangedRuleCompletionWithByPartsABadRuleASubtaskRepeats()
        throws {
        var trashed = top("x", "x")
        trashed.deletedAt = Google_Protobuf_Timestamp()
        let h = on(
            series(),
            top("p", "p"),
            sub("s", "p", "a"),
            top("d", "d", status: .done),
            trashed,
            top("n", "n", status: .note)
        )
        for id in ["d", "x", "nope", "n"] {
            #expect(!h.available(setRepeat, TaskRepeat(id, rrule: "FREQ=DAILY")), "\(id)")
        }
        #expect(h.available(setRepeat, TaskRepeat("s", rrule: "FREQ=DAILY"))) // ADR 0068
        #expect(!h.available(setRepeat, TaskRepeat("w", rrule: weekly)))
        #expect(!h.available(setRepeat, TaskRepeat("w", rrule: weekly, mode: .completion)))
        #expect(h.available(setRepeat, TaskRepeat("w", rrule: "FREQ=WEEKLY", mode: .completion)))
        #expect(!h.available(setRepeat, TaskRepeat("w", rrule: "FREQ=DAILY;INTERVAL=1")))
        #expect(!h.available(setRepeat, TaskRepeat("p", rrule: "")))
    }

    @Test func anOmittedModeKeepsTheTasksOwn() throws {
        let h = on(series("FREQ=DAILY") { $0.repeatMode = .completion })
        #expect(!h.available(setRepeat, TaskRepeat("w", rrule: weekly)))
        _ = h.run(setRepeat, TaskRepeat("w", rrule: "FREQ=DAILY;INTERVAL=2"))
        #expect(try w(h).repeatMode == .completion)
    }

    @Test func twoCallsWithOneSessionAreOneUndoStep() throws {
        let h = on(top("a", "a"))
        _ = h.run(setRepeat, TaskRepeat("a", rrule: "FREQ=DAILY", session: "p"))
        _ = h.run(setRepeat, TaskRepeat("a", rrule: "FREQ=DAILY;INTERVAL=2", session: "p"))
        #expect(try #require(h.task("a")).rrule == "FREQ=DAILY;INTERVAL=2")
        h.runner.undo()
        let a = try #require(h.task("a"))
        #expect(a.rrule == "")
        #expect(a.startDate == "")
        #expect(!h.runner.canUndo)
        let keyed = try #require(try h.result(setRepeat, TaskRepeat("a", rrule: "FREQ=WEEKLY", session: "q")))
        #expect(keyed.coalesce == "repeat:a:q")
        let plain = try #require(try h.result(setRepeat, TaskRepeat("a", rrule: "FREQ=WEEKLY")))
        #expect(plain.mutations != nil)
        #expect(plain.coalesce == nil)
    }

    @Test func aBacklogTaskIsDatedAndTakenOutOfTheBacklogWithItsBacklogSubtreeInOneStep() throws {
        let h = on(top("p", "a", status: .backlog), sub("c", "p", "a", status: .backlog))
        let sent = try h.roundTrip(setRepeat, TaskRepeat("p", rrule: "FREQ=DAILY"))
        #expect(sent.map(\.id) == ["p", "c"])
        #expect(try #require(h.task("p")).status == .todo)
        #expect(try #require(h.task("c")).status == .todo)
    }

    @Test func skipExdatesAVirtualOneAdvancesTheCurrentOneAndSaysWhereTheSelectionGoes() throws {
        let h = on(series())
        let out = h.run(TaskRepeatCommands.skipOccurrence, Subject("w", occurrence: "2026-11-23"))
        #expect(try w(h).exdates == ["2026-11-23"])
        #expect(out.ran)
        #expect(out.info == .skipped(Skipped(nextDay: day("2026-11-30"), select: Subject("w", occurrence: "2026-11-16"))))
        let again = h.run(TaskRepeatCommands.skipOccurrence, Subject("w"))
        #expect(try w(h).startDate == "2026-11-30")
        #expect(try w(h).exdates.isEmpty)
        #expect(again.ran)
        #expect(
            again.info == .skipped(Skipped(nextDay: day("2026-11-30"), select: Subject("w", occurrence: "2026-11-30")))
        )
    }

    @Test func skipInCompletionModeMovesASelectionToTheSeriesWithoutAnOccurrence() throws {
        let h = on(series("FREQ=DAILY") { $0.repeatMode = .completion })
        let out = h.run(TaskRepeatCommands.skipOccurrence, Subject("w"))
        guard case let .skipped(s)? = out.info else {
            Issue.record("not a skip: \(out)")
            return
        }
        #expect(s.select == Subject("w"))
    }

    @Test func completionModeSkipOfACurrentOccurrenceAheadOfTodayStepsFromItNotFromToday() throws {
        let h = on(
            allDaySeries("w", "FREQ=DAILY;INTERVAL=2", "2026-11-19") {
                $0.listID = INBOX
                $0.repeatMode = .completion
            }
        )
        _ = h.run(TaskRepeatCommands.skipOccurrence, Subject("w"))
        #expect(try w(h).startDate == "2026-11-21")
    }

    @Test func skipIsUnavailableAtTheLastOccurrenceAndForATaskThatDoesNotRepeat() {
        #expect(!on(series("\(weekly);COUNT=1")).available(TaskRepeatCommands.skipOccurrence, Subject("w")))
        #expect(!on(top("a", "a")).available(TaskRepeatCommands.skipOccurrence, Subject("a")))
    }

    @Test func detachMakesAToDoCopyOfTheOccurrenceForTheEditor() throws {
        let h = on(series())
        let out = h.run(TaskRepeatCommands.detachOccurrence, Subject("w", occurrence: "2026-11-23"))
        let all = copies(h)
        try #require(all.count == 1)
        let copy = all[0]
        #expect(out.ran)
        #expect(out.info == .detached(holder: copy.id))
        #expect(copy.status == .todo)
        #expect(copy.startDate == "2026-11-23")
        #expect(copy.rrule == "")
        #expect(try w(h).exdates == ["2026-11-23"])
        _ = h.run(TaskRepeatCommands.detachOccurrence, Subject("w", occurrence: "2026-11-30"))
        #expect(!h.available(TaskRepeatCommands.detachOccurrence, Subject("w", occurrence: "2026-11-30")))
        #expect(!on(top("a", "a")).available(TaskRepeatCommands.detachOccurrence, Subject("a")))
    }

    @Test func redoOfACompletionBringsTheCopyBackByItsIdAndAdvancesTheSeriesAgain() throws {
        let h = on(series(), sub("c", "w", "a", status: .done))
        try h.roundTrip(TaskCloseCommands.toggleDone, Subject("w"))
        let all = copies(h)
        try #require(all.count == 1)
        let copy = all[0]
        #expect(try w(h).startDate == "2026-11-23")
        #expect(try #require(h.task("c")).status == .todo, "the done subtask reopens again")
        h.runner.undo()
        #expect(h.task(copy.id) == nil)
        h.runner.redo()
        #expect(h.task(copy.id) == copy)
    }

    // ADR 0068, superseding A6: a subtask repeats as a top-level task does.

    /// The weekly subtask s of p (Mondays from 16 Nov).
    private func subSeries(_ over: (inout PbTask) -> Void = { _ in }) -> PbTask {
        allDaySeries("s", weekly, "2026-11-16") {
            $0.listID = INBOX
            $0.parentTaskID = "p"
            $0.sortKey = "b"
            $0.title = "Stretch"
            over(&$0)
        }
    }

    private func children(_ h: Harness) -> [PbTask] {
        h.store.tasks.values.filter { $0.parentTaskID == "p" && !$0.hasDeletedAt }.sorted { $0.sortKey < $1.sortKey }
    }

    @Test func setRepeatOnASubtaskMakesItASeriesIndentAndMoveNestASeriesItsRuleKept() throws {
        let h = on(top("p", "p"), allDay(sub("a", "p", "a"), "2026-11-17"), series { $0.sortKey = "q" })
        #expect(h.run(setRepeat, TaskRepeat("a", rrule: "FREQ=DAILY")).ran)
        let a = try #require(h.task("a"))
        #expect([a.parentTaskID, a.rrule, a.startDate] == ["p", "FREQ=DAILY", "2026-11-17"])
        #expect(Series.of(a) != nil)
        #expect(h.available(TaskPlaceCommands.indent, TaskIndent("w")))
        #expect(h.run(TaskPlaceCommands.move, TaskMove("w", listId: INBOX, parentId: "p", index: 0)).ran)
        let moved = try w(h)
        #expect([moved.parentTaskID, moved.rrule, moved.startDate] == ["p", weekly, "2026-11-16"])
    }

    @Test func aBacklogSubtaskOfABacklogParentTakesNoRuleUnderAToDoParentItDoes() throws {
        // A rule would date it, C4.
        let h = on(
            top("p", "p", status: .backlog),
            sub("a", "p", "a", status: .backlog),
            top("q", "q"),
            sub("b", "q", "a", status: .backlog)
        )
        #expect(!h.available(setRepeat, TaskRepeat("a", rrule: "FREQ=DAILY")))
        #expect(h.run(setRepeat, TaskRepeat("b", rrule: "FREQ=DAILY")).ran)
        let b = try #require(h.task("b"))
        #expect([b.startDate, b.rrule, b.parentTaskID] == ["2026-11-16", "FREQ=DAILY", "q"])
        #expect(b.status == .todo)
    }

    @Test func completingARepeatingSubtaskADoneCopyUnderTheSameParentAfterItsSiblingsTheSeriesAdvancesOneUndo()
        throws {
        let h = on(top("p", "p"), sub("d", "p", "a", status: .done), subSeries(), sub("c", "p", "c"))
        try h.roundTrip(TaskCloseCommands.toggleDone, Subject("s"))
        let copy = try #require(children(h).first { !["d", "s", "c"].contains($0.id) })
        #expect(
            [copy.parentTaskID, copy.listID, copy.startDate, copy.rrule, copy.title]
                == ["p", INBOX, "2026-11-16", "", "Stretch"]
        )
        #expect(copy.status == .done)
        #expect(children(h).map(\.id) == ["d", "s", "c", copy.id])
        let s = try #require(h.task("s"))
        #expect([s.parentTaskID, s.startDate, s.rrule] == ["p", "2026-11-23", weekly])
        #expect(s.status == .todo)
        // The parent and its other subtasks are untouched.
        #expect(["p", "d", "c"].map { h.task($0)?.status } == [.todo, .done, .todo])
    }

    @Test func aVirtualOccurrenceCompletesOrDetachesIntoACopyUnderTheSameParent() throws {
        let h = on(top("p", "p"), subSeries())
        #expect(h.run(TaskCloseCommands.toggleDone, Subject("s", occurrence: "2026-11-23")).ran)
        let moved = TaskSchedule("s", .days("2026-12-02", "2026-12-02"), session: "g", occurrence: "2026-11-30")
        #expect(h.run(TaskScheduleCommands.setSchedule, moved).ran)
        let made = children(h).filter { $0.id != "s" }
        #expect(made.map { "\($0.parentTaskID) \($0.status) \($0.startDate) \($0.rrule)" } == [
            "p \(PbTaskStatus.done) 2026-11-23 ",
            "p \(PbTaskStatus.todo) 2026-12-02 ",
        ])
        let s = try #require(h.task("s"))
        #expect(s.startDate == "2026-11-16")
        #expect(s.exdates == ["2026-11-23", "2026-11-30"])
    }

    @Test func completingTheParentCompletesTheRepeatingSubtaskAsAPlainOneItsSeriesEndsItsRuleStaysReopeningResumes()
        throws {
        let h = on(top("p", "p"), subSeries())
        #expect(h.run(TaskCloseCommands.toggleDone, Subject("p")).ran)
        let s = try #require(h.task("s"))
        #expect(s.status == .done)
        #expect([s.startDate, s.rrule] == ["2026-11-16", weekly])
        #expect(Series.of(s) == nil)
        #expect(children(h).map(\.id) == ["s"]) // no copy
        #expect(h.run(TaskCloseCommands.toggleDone, Subject("s")).ran)
        let again = try #require(h.task("s"))
        #expect(again.status == .todo && again.startDate == "2026-11-16")
        #expect(Series.of(again) != nil)
    }

    @Test func aRepeatingParentsAdvanceReopensItsDoneSubtasksAndLeavesARepeatingSubtasksOwnRuleAndSchedule() throws {
        let h = on(
            series(),
            sub("d", "w", "a", status: .done),
            allDaySeries("s", "FREQ=DAILY", "2026-11-18") {
                $0.listID = INBOX
                $0.parentTaskID = "w"
                $0.sortKey = "b"
            }
        )
        #expect(h.run(TaskCloseCommands.toggleDone, Subject("w")).ran)
        #expect(try w(h).startDate == "2026-11-23")
        #expect(h.task("d")?.status == .todo)
        let s = try #require(h.task("s"))
        #expect([s.startDate, s.rrule, s.parentTaskID] == ["2026-11-18", "FREQ=DAILY", "w"])
        #expect(s.status == .todo)
    }

    @Test func skipAndDetachAndDeleteScopesRedo() throws {
        let h = on(series("\(weekly);COUNT=5"))
        try h.roundTrip(TaskRepeatCommands.skipOccurrence, Subject("w", occurrence: "2026-11-23"))
        try h.roundTrip(TaskRepeatCommands.detachOccurrence, Subject("w", occurrence: "2026-11-30"))
        try h.roundTrip(TaskCloseCommands.deleteRepeat, TaskDeleteRepeat("w", scope: .future, occurrence: "2026-12-07"))
        try h.roundTrip(TaskCloseCommands.deleteRepeat, TaskDeleteRepeat("w", scope: .unfinished))
    }
}
