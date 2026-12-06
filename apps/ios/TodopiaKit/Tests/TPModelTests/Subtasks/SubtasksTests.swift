// Port of apps/android/model/src/test/kotlin/com/todopia/model/subtasks/SubtasksTest.kt
// web/src/lib/model/subtasks.test.ts (treeOrder and the open / done children readers belong to the sidebar's package,
// not here).
import Testing
import TPProto
@testable import TPModel

private let allDayS2 = Schedule.days("2026-11-16", "2026-11-16")

private struct IdStatus: Hashable, CustomStringConvertible {
    let id: String
    let status: PbTaskStatus

    init(_ id: String, _ status: PbTaskStatus) {
        self.id = id
        self.status = status
    }

    var description: String { "\(id):\(status)" }
}

/// (id, status) of every UPDATE of status alone.
private func statuses(_ ms: [PbMutation], sourceLocation: SourceLocation = #_sourceLocation) -> [IdStatus] {
    ms.map {
        #expect($0.op == .update, sourceLocation: sourceLocation)
        #expect($0.entity == .task, sourceLocation: sourceLocation)
        #expect($0.paths == ["status"], sourceLocation: sourceLocation)
        return IdStatus($0.id, $0.task.status)
    }
}

private func t(_ r: MapPlannerReader, _ id: String) -> PbTask { r.tasks[id] ?? PbTask() }

struct CloseTreeTests {
    private let e = reader(
        todo("p"),
        todo("a", parent: "p", key: "a"),
        todo("a1", parent: "a", key: "a"),
        todo("a1x", parent: "a1", key: "a"),
        done("b", parent: "p", key: "b"),
        todo("b1", parent: "b", key: "a"),
        tk("c", parent: "p", key: "c", deleted: true),
        todo("c1", parent: "c", key: "a"),
        todo("other")
    )

    @Test func completesTheTaskAndEveryOpenLiveDescendantAtAnyDepthOneMutationEach() {
        #expect(statuses(closeTree(e, t(e, "p"), .done)) == [IdStatus("p", .done), IdStatus("a", .done), IdStatus("a1", .done), IdStatus("a1x", .done), IdStatus("b1", .done)])
    }

    @Test func skipsDoneAndTrashedDescendantsAndWhatHangsUnderATrashedOne() {
        let ids = closeTree(e, t(e, "p"), .done).map(\.id)
        for id in ["b", "c", "c1", "other"] { #expect(!ids.contains(id)) }
    }

    @Test func aLeafIsJustItsOwnMutation() {
        #expect(statuses(closeTree(e, t(e, "other"), .done)) == [IdStatus("other", .done)])
    }

    @Test func skipsANoteSubtaskItsOwnOpenSubtasksComplete() {
        let n = reader(todo("p"), note("note", parent: "p", key: "a"), todo("t", parent: "p", key: "b"))
        #expect(statuses(closeTree(n, t(n, "p"), .done)) == [IdStatus("p", .done), IdStatus("t", .done)])
        let deep = reader(todo("p"), note("note", parent: "p"), todo("u", parent: "note"))
        #expect(statuses(closeTree(deep, t(deep, "p"), .done)) == [IdStatus("p", .done), IdStatus("u", .done)])
    }

    private let wontTree = reader(
        todo("p"),
        todo("todo", parent: "p", key: "a"),
        backlog("back", parent: "p", key: "b"),
        done("done", parent: "p", key: "c"),
        todo("grand", parent: "done", key: "a"),
        wontDo("wont", parent: "p", key: "d"),
        note("note", parent: "p", key: "e")
    )

    @Test func wontDoClosesTheOpenDescendantsDoneWontDoAndNoteOnesStay() {
        #expect(
            statuses(closeTree(wontTree, t(wontTree, "p"), .wontDo))
                == [IdStatus("p", .wontDo), IdStatus("todo", .wontDo), IdStatus("back", .wontDo), IdStatus("grand", .wontDo)]
        )
    }

    @Test func doneOnAParentWithAWontDoChildLeavesTheChildWontDo() {
        let ms = statuses(closeTree(wontTree, t(wontTree, "p"), .done))
        #expect(ms == [IdStatus("p", .done), IdStatus("todo", .done), IdStatus("back", .done), IdStatus("grand", .done)])
        #expect(!ms.map(\.id).contains("wont"))
    }

    #if os(macOS) // exit tests run only on the host (Swift Testing has none on iOS)
    @Test func closeTreeRefusesAnOpenStatus() async {
        await #expect(processExitsWith: .failure) {
            let r = reader(todo("p"))
            _ = closeTree(r, todo("p"), .todo)
        }
    }
    #endif
}

struct ReopenChainTests {
    @Test func aWontDoChainReopensEachToOpenStatusUnderItsParent() {
        let e = reader(done("g"), wontDo("p", parent: "g"), todo("t", parent: "p"))
        #expect(statuses(reopenChain(e, t(e, "t"))) == [IdStatus("t", .todo), IdStatus("p", .todo), IdStatus("g", .todo)])
        #expect(reopenUnder(e, "p").status == .todo)
        let b = reader(backlog("bg"), wontDo("p", parent: "bg"), todo("t", parent: "p"))
        #expect(statuses(reopenChain(b, t(b, "t"))) == [IdStatus("t", .backlog), IdStatus("p", .backlog)])
    }

    private let e = reader(
        done("root"),
        done("mid", parent: "root"),
        done("leaf", parent: "mid"),
        todo("openParent"),
        done("child", parent: "openParent"),
        tk("gone", status: .done, deleted: true),
        done("underGone", parent: "gone")
    )

    @Test func reopensTheTaskAndItsDoneAncestorsNearestFirst() {
        #expect(statuses(reopenChain(e, t(e, "leaf"))) == [IdStatus("leaf", .todo), IdStatus("mid", .todo), IdStatus("root", .todo)])
    }

    @Test func leavesOpenAncestorsAloneAndNeverWritesATrashedAncestor() {
        #expect(statuses(reopenChain(e, t(e, "child"))) == [IdStatus("child", .todo)])
        #expect(reopenChain(e, t(e, "underGone")).map(\.id) == ["underGone"])
    }

    @Test func reopenUnderADoneParentAndItsDoneAncestorsBecomeTodo() {
        #expect(statuses(reopenUnder(e, "mid").mutations) == [IdStatus("mid", .todo), IdStatus("root", .todo)])
    }

    @Test func reopenUnderAnOpenOrMissingParentOrNoneGivesNothing() {
        #expect(reopenUnder(e, "openParent").mutations.isEmpty)
        #expect(reopenUnder(e, "nope").mutations.isEmpty)
        #expect(reopenUnder(e, nil).mutations.isEmpty)
    }

    private let b = reader(
        backlog("bp"),
        backlog("a", parent: "bp", key: "a"),
        todo("b", parent: "bp", key: "b"),
        done("c", parent: "bp", key: "c"),
        done("doneUnderBacklog", parent: "bp", key: "e"),
        done("deep", parent: "doneUnderBacklog"),
        done("leaf", parent: "deep"),
        todo("tp"),
        done("dmid", parent: "tp"),
        done("dleaf", parent: "dmid"),
        done("droot"),
        backlog("bUnderDone", parent: "droot"),
        done("x", parent: "bUnderDone")
    )

    @Test func reopenChainUnderABacklogParentReopensTheTaskAsBacklog() {
        #expect(statuses(reopenChain(b, t(b, "c"))) == [IdStatus("c", .backlog)])
        // The walk goes on past the open parent: the done root above it reopens (as to-do).
        #expect(statuses(reopenChain(b, t(b, "x"))) == [IdStatus("x", .backlog), IdStatus("droot", .todo)])
    }

    @Test func aDoneChainUnderABacklogAncestorReopensAsBacklogNearestFirst() {
        #expect(statuses(reopenChain(b, t(b, "leaf"))) == [IdStatus("leaf", .backlog), IdStatus("deep", .backlog), IdStatus("doneUnderBacklog", .backlog)])
        #expect(statuses(reopenUnder(b, "deep").mutations) == [IdStatus("deep", .backlog), IdStatus("doneUnderBacklog", .backlog)])
    }

    @Test func aDoneChainUnderATodoAncestorOrWithNoOpenAncestorReopensAsTodo() {
        #expect(statuses(reopenChain(b, t(b, "dleaf"))) == [IdStatus("dleaf", .todo), IdStatus("dmid", .todo)])
        #expect(statuses(reopenUnder(b, "droot").mutations) == [IdStatus("droot", .todo)])
    }

    @Test func reopenUnderTheChainsReopenAndTheStatusAnOpenChildTakes() {
        #expect(reopenUnder(b, "doneUnderBacklog").status == .backlog)
        #expect(reopenUnder(b, "bp").status == .backlog)
        #expect(reopenUnder(b, "bp").mutations.isEmpty)
        #expect(reopenUnder(b, "dmid").status == .todo)
        #expect(reopenUnder(b, "tp").status == .todo)
        #expect(reopenUnder(b, nil).status == .todo)
        #expect(reopenUnder(b, "nope").status == .todo)
    }

    @Test func reopenChainWithBacklogTheTaskAndTheChainItReopensBecomeBacklog() {
        #expect(statuses(reopenChain(b, t(b, "dleaf"), backlog: true)) == [IdStatus("dleaf", .backlog), IdStatus("dmid", .backlog)])
        #expect(statuses(reopenChain(b, t(b, "droot"), backlog: true)) == [IdStatus("droot", .backlog)])
        #expect(statuses(reopenChain(b, t(b, "x"), backlog: true)) == [IdStatus("x", .backlog), IdStatus("droot", .todo)])
    }

    @Test func reopenUnderTaskANoteReopensNothingAndTakesTheParentsStatus() {
        let n = reader(done("p"), note("n", parent: "p"), backlog("bp"), note("m", parent: "bp"))
        let a = reopenUnderTask(n, t(n, "n"), "p")
        #expect(a.mutations.isEmpty)
        #expect(a.status == .todo)
        #expect(reopenUnderTask(n, t(n, "m"), "bp").status == .backlog)
        #expect(statuses(reopenUnderTask(n, todo("z"), "p").mutations) == [IdStatus("p", .todo)])
    }
}

struct ReopenIntoBacklogTests {
    private let e = reader(
        backlog("bp"),
        done("dated", parent: "bp", schedule: allDayS2),
        done("datedLeaf", parent: "dated", schedule: allDayS2)
    )

    @Test func aScheduledTaskReopenedAsBacklogMasksTheStatusAndTheSixScheduleFieldsCleared() {
        let out = reopenChain(e, t(e, "datedLeaf"))
        #expect(out.count == 2)
        for m in out {
            #expect(m.paths == ["status"] + scheduleMask)
            #expect(m.task.status == .backlog)
            #expect(m.task.scheduleKind == .none)
            #expect(m.task.startDate == "")
        }
        #expect(out.map(\.id) == ["datedLeaf", "dated"])
    }

    @Test func aScheduledTaskReopenedAsTodoKeepsItsSchedule() {
        let g = reader(done("d", schedule: allDayS2))
        #expect(statuses(reopenChain(g, t(g, "d"))) == [IdStatus("d", .todo)])
    }

    @Test func theBacklogRunStopsAtTheFirstDatedAncestorWhichKeepsItsDay() {
        let g = reader(
            done("top"),
            done("datedMid", parent: "top", schedule: allDayS2),
            done("plain", parent: "datedMid"),
            done("s", parent: "plain")
        )
        let out = reopenChain(g, t(g, "s"), backlog: true)
        #expect(out.map { IdStatus($0.id, $0.task.status) } == [IdStatus("s", .backlog), IdStatus("plain", .backlog), IdStatus("datedMid", .todo), IdStatus("top", .todo)])
        #expect(out[2].paths == ["status"])
    }

    @Test func anUndatedTaskUnderAnOpenTodoParentReopensAsTodo() {
        let g = reader(todo("p"), done("s", parent: "p"))
        #expect(statuses(reopenChain(g, t(g, "s"), backlog: true)) == [IdStatus("s", .todo)])
    }

    @Test func anUndatedTaskUnderADatedDoneParentTheParentReopensAsTodoWithItsDate() {
        let g = reader(done("p", schedule: allDayS2), done("s", parent: "p"))
        #expect(statuses(reopenChain(g, t(g, "s"), backlog: true)) == [IdStatus("s", .todo), IdStatus("p", .todo)])
    }
}

struct SubtreeListMovesTests {
    private let e = reader(
        todo("p", list: "l2"),
        todo("a", parent: "p", key: "a", list: "l1"),
        todo("a1", parent: "a", key: "a", list: "l1"),
        done("a2", parent: "a", key: "b", list: "l1"),
        todo("b", parent: "p", key: "b", list: "l2"),
        todo("b1", parent: "b", key: "a", list: "l1"),
        tk("c", list: "l1", parent: "p", key: "c", deleted: true),
        todo("c1", parent: "c", key: "a", list: "l1"),
        todo("leaf", list: "l1")
    )

    @Test func emitsOneListIdOnlyUpdatePerLiveDescendantNotInTheListParentsFirstAtEveryLevel() {
        let ms = subtreeListMoves(e, "p", "l2")
        #expect(ms.map(\.id) == ["a", "a1", "a2", "b1"])
        for m in ms {
            #expect(m.op == .update)
            #expect(m.entity == .task)
            #expect(m.paths == ["list_id"])
            #expect(m.task.listID == "l2")
        }
    }

    @Test func skipsTrashedDescendantsAndALeafHasNothingToMove() {
        let ids = subtreeListMoves(e, "p", "l2").map(\.id)
        for id in ["b", "c", "c1"] { #expect(!ids.contains(id)) }
        #expect(subtreeListMoves(e, "leaf", "l2").isEmpty)
        #expect(subtreeListMoves(e, "p", "l1").map(\.id) == ["b"])
    }
}

struct TopmostTests {
    private let e = reader(
        todo("p", key: "a"),
        todo("c", parent: "p", key: "a"),
        todo("g", parent: "c", key: "a"),
        todo("q", key: "b"),
        todo("r", key: "c")
    )

    @Test func dropsAChildAndAGrandchildOfASelectedTaskKeepsSiblingsAndTheInputOrder() {
        #expect(topmost(e, ["g", "q", "p", "c", "r"]) == ["q", "p", "r"])
    }

    @Test func keepsAChildWhoseParentIsNotInTheSetAndAnIdOnce() {
        #expect(topmost(e, ["g", "c", "g"]) == ["c"])
        #expect(topmost(e, ["g", "q"]) == ["g", "q"])
    }

    @Test func keepsAnIdThatIsNotInTheStore() { #expect(topmost(e, ["zz", "p"]) == ["zz", "p"]) }

    @Test func withCoversOnlyThoseIdsSubtreesAreLeftOut() {
        #expect(topmost(e, ["p", "c", "g", "q"], covers: ["c"]) == ["p", "c", "q"])
        #expect(topmost(e, ["p", "g"], covers: []) == ["p", "g"])
    }

    @Test func endsOnAParentCycle() {
        let cyc = reader(todo("x", parent: "y"), todo("y", parent: "x"))
        #expect(topmost(cyc, ["x", "y"]).count <= 2)
    }
}
