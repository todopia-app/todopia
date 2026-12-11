// Port of apps/android/commands/src/test/kotlin/com/todopia/commands/TaskPlaceCommandsTest.kt
// The task.move / moveUp / moveDown / indent / outdent / pickList cases of web/src/lib/commands/defs/defs.test.ts
// ("task commands for lists, priority and moves", "subtask commands", "the sidebar's hidden scheduled tasks and the
// order commands", "task.moveUp / task.moveDown (A15)").
import Foundation
import Testing
@testable import TPCommands
import TPCore
import TPModel
import TPProto

private let move = TaskPlaceCommands.move

@MainActor private func ids(_ h: Harness, _ listId: String) -> [String] {
    h.store.reader().tasksIn(listId).filter { !$0.hasDeletedAt }.map(\.id)
}

@MainActor private func topIds(_ h: Harness, _ listId: String = INBOX) -> [String] {
    h.store.reader().tasksIn(listId).filter { !$0.hasDeletedAt && $0.parentTaskID.isEmpty }.map(\.id)
}

@MainActor private func children(_ h: Harness, _ id: String) -> [String] {
    h.store.reader().childrenOf(id).filter { !$0.hasDeletedAt }.map(\.id)
}

private func dated(_ id: String, _ key: String) -> PbTask { allDay(top(id, key), "2026-11-16") }

private func trashed(_ t: PbTask) -> PbTask {
    var c = t
    c.deletedAt = Google_Protobuf_Timestamp()
    return c
}

@MainActor
struct TaskPlaceCommandsTests {
    @Test func moveReordersByOpenIndexDoneRowsAreNeighboursButNotCounted() throws {
        let h = harness(tasks: [top("t1", "a"), top("d1", "b", status: .done), top("t2", "c"), top("m", "d")])
        #expect(h.runner.run(move, TaskMove("m", listId: INBOX, parentId: nil, index: 1)))
        let only = try #require(h.store.calls.count == 1 ? h.store.calls[0] : nil)
        #expect(only.count == 1)
        #expect(only.first?.paths == ["sort_key"])
        #expect(ids(h, INBOX) == ["t1", "d1", "m", "t2"])
        _ = h.run(move, TaskMove("m", listId: INBOX, parentId: nil, index: 0))
        #expect(ids(h, INBOX) == ["m", "t1", "d1", "t2"])
        _ = h.run(move, TaskMove("m", listId: INBOX, parentId: nil, index: TaskMove.end))
        #expect(ids(h, INBOX) == ["t1", "d1", "t2", "m"])
        h.runner.undo()
        #expect(ids(h, INBOX) == ["m", "t1", "d1", "t2"])
    }

    @Test func moveToWhereTheTaskAlreadyIsWritesNothing() throws {
        let h = harness(tasks: [top("t1", "a"), top("d1", "b", status: .done), top("m", "c"), top("t2", "d")])
        #expect(h.run(move, TaskMove("m", listId: INBOX, parentId: nil, index: 1)).isUnavailable)
        #expect(h.run(move, TaskMove("t2", listId: INBOX, parentId: nil, index: TaskMove.end)).isUnavailable)
        #expect(h.store.calls.isEmpty)
        #expect(!h.runner.canUndo)
        #expect(h.runner.run(move, TaskMove("t1", listId: INBOX, parentId: nil, index: 1)))
    }

    @Test func moveToAnotherListChangesListIdAndSortKey() throws {
        let h = harness(tasks: [top("m", "a"), top("x", "a", list: "w")], lists: [list("w")])
        let sent = try h.roundTrip(move, TaskMove("m", listId: "w", parentId: nil, index: 1))
        #expect(sent.count == 1)
        #expect(sent.first?.paths == ["list_id", "sort_key"])
        #expect(ids(h, "w") == ["x", "m"])
    }

    @Test func aMoveThatRebalancesWritesTheTaskAndTheChangedLiveRowsInOneStep() throws {
        let h = harness(tasks: [top("x", "a"), top("y", "a"), trashed(top("trashed", "a")), top("m", "b")])
        let sent = try h.roundTrip(move, TaskMove("m", listId: INBOX, parentId: nil, index: 1))
        #expect(sent.count > 1)
        #expect(!sent.map(\.id).contains("trashed"))
        #expect(ids(h, INBOX) == ["x", "m", "y"])
    }

    @Test func moveIsUnavailableForAMissingOrTrashedTaskATrashedTargetListOrANegativeIndex() throws {
        let h = harness(
            tasks: [top("t", "a"), trashed(top("dead", "b"))],
            lists: [list("gone") { $0.deletedAt = Google_Protobuf_Timestamp() }]
        )
        #expect(h.available(move, TaskMove("t", listId: INBOX, parentId: nil, index: 0)))
        #expect(!h.available(move, TaskMove("nope", listId: INBOX, parentId: nil, index: 0)))
        #expect(!h.available(move, TaskMove("dead", listId: INBOX, parentId: nil, index: 0)))
        #expect(!h.available(move, TaskMove("t", listId: "gone", parentId: nil, index: 0)))
        #expect(!h.available(move, TaskMove("t", listId: "nope", parentId: nil, index: 0)))
        #expect(!h.available(move, TaskMove("t", listId: INBOX, parentId: nil, index: -1)))
    }

    @Test func moveIntoAParentCountsItsOpenChildrenAndReopensADoneParent() throws {
        let h = harness(tasks: [top("p", "a", status: .done), sub("c1", "p", "a"), sub("c2", "p", "b"), top("m", "b")])
        try h.roundTrip(move, TaskMove("m", listId: INBOX, parentId: "p", index: 1))
        #expect(children(h, "p") == ["c1", "m", "c2"])
        #expect(h.task("p")?.status == .todo)
    }

    @Test func moveIsUnavailableWhenCanNestFails() throws {
        let h = harness(tasks: [top("p", "a"), sub("c", "p", "a"), top("o", "a", list: "w")], lists: [list("w")])
        #expect(!h.available(move, TaskMove("p", listId: INBOX, parentId: "c", index: 0)), "its own subtree")
        #expect(!h.available(move, TaskMove("p", listId: INBOX, parentId: "o", index: 0)), "a parent in another list")
    }

    @Test func movingAParentToAnotherListMovesEveryDescendantLocallyAndOneUndoRestoresAll() throws {
        let h = harness(
            tasks: [top("p", "a"), sub("c", "p", "a"), sub("g", "c", "a"), trashed(sub("g2", "c", "b"))],
            lists: [list("w")]
        )
        try h.roundTrip(move, TaskMove("p", listId: "w", parentId: nil, index: 0))
        for id in ["p", "c", "g"] { #expect(h.task(id)?.listID == "w") }
        #expect(h.task("g2")?.listID == INBOX, "trashed rows are left alone")
    }

    @Test func theIndexCountsTheSiblingsTheSidebarShows() throws {
        // a, H (scheduled, hidden), b, c in that order.
        let h = harness(tasks: [top("a", "a"), dated("h", "b"), top("b", "c"), top("c", "d")], hideScheduled: true)
        _ = h.run(move, TaskMove("c", listId: INBOX, parentId: nil, index: 1))
        #expect(ids(h, INBOX) == ["a", "h", "c", "b"])
        _ = h.run(move, TaskMove("b", listId: INBOX, parentId: nil, index: 0))
        #expect(ids(h, INBOX) == ["b", "a", "h", "c"])
        // With the filter off the index counts every open sibling again.
        let g = harness(tasks: [top("a", "a"), dated("h", "b"), top("b", "c"), top("c", "d")])
        _ = g.run(move, TaskMove("c", listId: INBOX, parentId: nil, index: 1))
        #expect(ids(g, INBOX) == ["a", "c", "h", "b"])
    }

    // MARK: closed subtasks shown (owner 2026-11-24; web defs.test.ts "placing among closed subtasks")
    // p > o1, d1 (done), o2: the Tasks screen shows all three, so a position under p counts the closed one.

    private func tree(hide: Bool = false, hideScheduled: Bool = false, dated: Bool = false) -> Harness {
        let d1 = sub("d1", "p", "b", status: .done)
        return harness(
            tasks: [top("p", "a"), sub("o1", "p", "a"), dated ? allDay(d1, "2026-11-16") : d1, sub("o2", "p", "c"),
                    top("x", "b")],
            settings: settings { $0.hideCompletedSubtasks = hide },
            hideScheduled: hideScheduled
        )
    }

    @Test func theIndexUnderAParentCountsTheClosedSubtasksShownBeforeOrAfterOne() throws {
        let h = tree()
        _ = h.run(move, TaskMove("x", listId: INBOX, parentId: "p", index: 1))
        #expect(children(h, "p") == ["o1", "x", "d1", "o2"])
        let g = tree()
        _ = g.run(move, TaskMove("x", listId: INBOX, parentId: "p", index: 2))
        #expect(children(g, "p") == ["o1", "d1", "x", "o2"])
        // Hidden ("hide completed subtasks"), the index counts the open children only.
        let k = tree(hide: true)
        _ = k.run(move, TaskMove("x", listId: INBOX, parentId: "p", index: 1))
        #expect(children(k, "p") == ["o1", "d1", "x", "o2"])
    }

    @Test func aClosedSubtaskMovesAmongItsSiblingsByIndexAndStaysClosed() throws {
        let h = tree()
        _ = h.run(move, TaskMove("d1", listId: INBOX, parentId: "p", index: 0))
        #expect(children(h, "p") == ["d1", "o1", "o2"])
        #expect(h.task("d1")?.status == .done)
    }

    @Test func moveUpAndDownStepOverAClosedSubtaskThatIsShownNotOverAHiddenOne() throws {
        let h = tree()
        _ = h.run(TaskPlaceCommands.moveUp, TaskRef("o2"))
        #expect(children(h, "p") == ["o1", "o2", "d1"])
        let g = tree(hide: true)
        _ = g.run(TaskPlaceCommands.moveUp, TaskRef("o2"))
        #expect(children(g, "p") == ["o2", "o1", "d1"])
        // A closed subtask has no Move up / down of its own (it drags).
        #expect(!tree().available(TaskPlaceCommands.moveDown, TaskRef("d1")))
    }

    @Test func aScheduledClosedSubtaskCountsUnderHideScheduledItsRowStaysThere() throws {
        // "Hide scheduled" never hides a closed task, so its row is among the siblings the user sees.
        let h = tree(hideScheduled: true, dated: true)
        _ = h.run(move, TaskMove("x", listId: INBOX, parentId: "p", index: 2))
        #expect(children(h, "p") == ["o1", "d1", "x", "o2"])
    }

    @Test func theListsTopLevelStillCountsOpenTasksOnly() throws {
        let h = harness(
            tasks: [top("a", "a"), top("d", "b", status: .done), top("b", "c"), top("x", "d")],
            settings: settings()
        )
        _ = h.run(move, TaskMove("x", listId: INBOX, parentId: nil, index: 1))
        #expect(topIds(h) == ["a", "d", "x", "b"])
    }

    @Test func moveUpAndDownMoveATaskOneOpenSiblingEarlierOrLater() throws {
        let h = harness(tasks: [top("a", "a"), top("b", "b"), top("c", "c")])
        #expect(h.runner.run(TaskPlaceCommands.moveUp, TaskRef("b")))
        #expect(ids(h, INBOX) == ["b", "a", "c"])
        #expect(h.runner.run(TaskPlaceCommands.moveDown, TaskRef("a")))
        #expect(ids(h, INBOX) == ["b", "c", "a"])
    }

    @Test func moveUpAndDownAreUnavailableAtEitherEndForADoneTrashedOrMissingTask() throws {
        let h = harness(tasks: [top("a", "a"), top("b", "b"), top("d", "c", status: .done), trashed(top("x", "d"))])
        #expect(!h.available(TaskPlaceCommands.moveUp, TaskRef("a")))
        #expect(h.available(TaskPlaceCommands.moveDown, TaskRef("a")))
        #expect(!h.available(TaskPlaceCommands.moveDown, TaskRef("b")))
        #expect(!h.available(TaskPlaceCommands.moveUp, TaskRef("d")))
        #expect(!h.available(TaskPlaceCommands.moveUp, TaskRef("x")))
        #expect(!h.available(TaskPlaceCommands.moveUp, TaskRef("nope")))
    }

    @Test func aSubtaskMovesAmongItsParentsChildrenOnly() throws {
        let h = harness(tasks: [top("p", "a"), top("q", "b"), sub("x", "p", "a"), sub("y", "p", "b")])
        #expect(!h.available(TaskPlaceCommands.moveUp, TaskRef("x")))
        _ = h.run(TaskPlaceCommands.moveDown, TaskRef("x"))
        #expect(children(h, "p") == ["y", "x"])
        #expect(topIds(h) == ["p", "q"])
    }

    @Test func threePressesAreOneUndoStepThatRestoresTheFirstOrder() throws {
        let h = harness(tasks: [top("a", "a"), top("b", "b"), top("c", "c"), top("d", "d")])
        let r = try #require(try h.result(TaskPlaceCommands.moveUp, TaskRef("d")))
        #expect(r.coalesce == "order:d")
        for _ in 0..<3 { #expect(h.runner.run(TaskPlaceCommands.moveUp, TaskRef("d"))) }
        #expect(ids(h, INBOX) == ["d", "a", "b", "c"])
        #expect(!h.runner.run(TaskPlaceCommands.moveUp, TaskRef("d")))
        h.runner.undo()
        #expect(ids(h, INBOX) == ["a", "b", "c", "d"])
        #expect(!h.runner.canUndo)
    }

    @Test func aPressThatRebalancesIsItsOwnUndoEntry() throws {
        let h = harness(tasks: [top("x", "a"), top("y", "a"), top("m", "c"), top("n", "d")])
        _ = h.run(TaskPlaceCommands.moveUp, TaskRef("n"))
        #expect(ids(h, INBOX) == ["x", "y", "n", "m"])
        _ = h.run(TaskPlaceCommands.moveUp, TaskRef("n"))
        #expect(ids(h, INBOX) == ["x", "n", "y", "m"])
        h.runner.undo()
        #expect(ids(h, INBOX) == ["x", "y", "n", "m"])
        h.runner.undo()
        #expect(ids(h, INBOX) == ["x", "y", "m", "n"])
    }

    @Test func moveUpAndDownStepOverAHiddenSiblingToTheNeighbourTheUserSees() throws {
        func withHidden() -> Harness {
            harness(tasks: [top("a", "a"), dated("h", "b"), top("b", "c"), top("c", "d")], hideScheduled: true)
        }
        let h = withHidden()
        _ = h.run(TaskPlaceCommands.moveUp, TaskRef("b"))
        #expect(ids(h, INBOX) == ["b", "a", "h", "c"])
        let g = withHidden()
        _ = g.run(TaskPlaceCommands.moveDown, TaskRef("a"))
        #expect(ids(g, INBOX) == ["h", "b", "a", "c"])
        // The hidden task itself (acted on from the calendar) moves relative to the shown rows.
        let k = withHidden()
        _ = k.run(TaskPlaceCommands.moveDown, TaskRef("h"))
        #expect(ids(k, INBOX) == ["a", "b", "h", "c"])
    }

    @Test func indentMovesATaskUnderThePreviousOpenSiblingAtTheEndOfItsChildren() throws {
        let h = harness(tasks: [top("a", "a"), sub("a1", "a", "a"), top("d", "b", status: .done), top("b", "c")])
        try h.roundTrip(TaskPlaceCommands.indent, TaskIndent("b"))
        #expect(h.task("b")?.parentTaskID == "a")
        #expect(children(h, "a") == ["a1", "b"])
    }

    @Test func indentReopensADoneChainAboveTheNewParentInTheSameStep() throws {
        let h = harness(tasks: [top("a", "a", status: .done), sub("a1", "a", "a"), sub("x", "a", "b")])
        try h.roundTrip(TaskPlaceCommands.indent, TaskIndent("x"))
        #expect(h.task("a")?.status == .todo)
    }

    @Test func indentIsUnavailableForTheFirstSiblingAfterOnlyDoneSiblingsAMissingTaskAndDepth10() throws {
        let h = harness(tasks: [top("d", "a", status: .done), top("a", "b")])
        #expect(!h.available(TaskPlaceCommands.indent, TaskIndent("a")))
        #expect(!h.available(TaskPlaceCommands.indent, TaskIndent("d")))
        #expect(!h.available(TaskPlaceCommands.indent, TaskIndent("nope")))
        func chain(_ n: Int) -> [PbTask] { [top("d1", "a")] + (2...n).map { sub("d\($0)", "d\($0 - 1)", "a") } }
        let g = harness(tasks: chain(9) + [sub("x", "d9", "a"), sub("y", "d9", "b")])
        #expect(!g.available(TaskPlaceCommands.indent, TaskIndent("y")))
        let k = harness(tasks: chain(8) + [sub("x", "d8", "a"), sub("y", "d8", "b")])
        #expect(k.available(TaskPlaceCommands.indent, TaskIndent("y")))
    }

    @Test func indentInTheSidebarSkipsAHiddenSiblingElsewhereItNestsUnderAnyOpenOne() throws {
        let tasks = [top("a", "a"), dated("h", "b"), top("b", "c")]
        let h = harness(tasks: tasks, hideScheduled: true)
        _ = h.run(TaskPlaceCommands.indent, TaskIndent("b", inSidebar: true))
        #expect(h.task("b")?.parentTaskID == "a")
        let g = harness(tasks: tasks, hideScheduled: true)
        _ = g.run(TaskPlaceCommands.indent, TaskIndent("b"))
        #expect(g.task("b")?.parentTaskID == "h")
    }

    @Test func indentAndOutdentAreUnavailableForABacklogTaskARepeatingOneIndents() throws {
        let h = harness(tasks: [
            top("a", "a"),
            top("b", "b", status: .backlog),
            sub("c", "a", "a", status: .backlog),
            allDaySeries("r", "FREQ=DAILY", "2026-11-16") {
                $0.listID = INBOX
                $0.sortKey = "c"
            },
        ])
        #expect(!h.available(TaskPlaceCommands.indent, TaskIndent("b")))
        #expect(!h.available(TaskPlaceCommands.outdent, TaskRef("c")))
        // A repeating task nests as any task does (ADR 0068, superseding M5b A6).
        #expect(h.available(TaskPlaceCommands.indent, TaskIndent("r")))
    }

    @Test func outdentInsertsRightAfterTheParentAmongTheParentsSiblings() throws {
        let h = harness(tasks: [top("a", "a"), sub("b", "a", "a"), top("z", "b")])
        try h.roundTrip(TaskPlaceCommands.outdent, TaskRef("b"))
        #expect(h.task("b")?.parentTaskID == "")
        #expect(topIds(h) == ["a", "b", "z"])
    }

    @Test func outdentFromDepth3LandsAmongTheGrandparentsChildren() throws {
        let h = harness(tasks: [top("a", "a"), sub("b", "a", "a"), sub("c", "a", "b"), sub("g", "b", "a")])
        _ = h.run(TaskPlaceCommands.outdent, TaskRef("g"))
        #expect(h.task("g")?.parentTaskID == "a")
        #expect(children(h, "a") == ["b", "g", "c"])
        #expect(!h.available(TaskPlaceCommands.outdent, TaskRef("a")), "top level")
        #expect(!h.available(TaskPlaceCommands.outdent, TaskRef("nope")))
    }

    @Test func pickListAsksForAListThenTheMoveLandsTheTaskTopLevelThereWithItsSubtree() throws {
        let h = harness(
            tasks: [top("p", "a"), sub("s", "p", "a"), sub("g", "s", "a"), top("x", "a", list: "w")],
            lists: [list("w")]
        )
        #expect(h.run(TaskPlaceCommands.pickList, TaskRef("s")).effect == .pickList(id: "s"))
        #expect(h.run(TaskPlaceCommands.pickList, TaskRef("nope")).isUnavailable)
        #expect(h.store.calls.isEmpty)
        try h.roundTrip(move, TaskMove("s", listId: "w", parentId: nil, index: TaskMove.end))
        #expect(h.task("s")?.listID == "w")
        #expect(h.task("s")?.parentTaskID == "")
        #expect(h.task("g")?.listID == "w")
        #expect(topIds(h, "w") == ["x", "s"])
        #expect(h.store.calls.first?.first?.op == .update)
    }
}
