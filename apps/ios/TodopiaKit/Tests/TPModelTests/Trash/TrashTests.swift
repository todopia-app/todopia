// Port of apps/android/model/src/test/kotlin/com/todopia/model/trash/TrashTest.kt
// web/src/lib/model/trash.test.ts (M5a spec §4.3, A19-A23): the trash's batches as the commands see them.
import Testing
import TPProto
@testable import TPModel

private extension PbTask {
    func gone(_ at: Int64, _ batch: String) -> PbTask {
        var t = self
        t.deletedAt = ts(instant(ms: at))
        t.trashBatchID = batch
        return t
    }

    func titled(_ title: String) -> PbTask {
        var t = self
        t.title = title
        return t
    }
}

private extension PbList {
    func gone(_ at: Int64, _ batch: String) -> PbList {
        var l = self
        l.deletedAt = ts(instant(ms: at))
        l.trashBatchID = batch
        return l
    }

    func named(_ name: String) -> PbList {
        var l = self
        l.name = name
        return l
    }
}

private extension PbTag {
    func gone(_ at: Int64, _ batch: String) -> PbTag {
        var g = self
        g.deletedAt = ts(instant(ms: at))
        g.trashBatchID = batch
        return g
    }
}

private func root(_ kind: TrashKind, _ id: String, _ batch: String) -> TrashRoot { TrashRoot(kind, id, batch) }

private struct OpId: Hashable, CustomStringConvertible {
    let op: PbOp
    let id: String

    init(_ op: PbOp, _ id: String) {
        self.op = op
        self.id = id
    }

    var description: String { "\(op) \(id)" }
}

private func opIds(_ ms: [PbMutation]?) -> [OpId]? { ms?.map { OpId($0.op, $0.id) } }

/// - batch "bl": list Work (top level) with sublist Sub, tasks w1 (Work), w2 (Sub), w1a (subtask of w1);
/// - batch "bt": the task "old" in Sub, deleted before Work (nested in "bl");
/// - batch "bs": subtask s1 (with its subtask s1a) of the live task p;
/// - batch "bg": tag urgent;
/// - batch "bx": a task whose list is gone from the store (being purged);
/// - batch "b2": two roots (corrupt).
private func trashReader() -> MapPlannerReader {
    reader(
        tk("w1", status: .todo, list: "work").gone(50, "bl"),
        tk("w2", status: .todo, list: "sub").gone(50, "bl"),
        tk("w1a", status: .done, list: "work", parent: "w1").gone(50, "bl"),
        tk("old", status: .todo, list: "sub").titled("Old").gone(40, "bt"),
        tk("p", status: .todo, list: "live").titled("Parent"),
        tk("s1", status: .todo, list: "live", parent: "p").gone(60, "bs"),
        tk("s1a", status: .todo, list: "live", parent: "s1").gone(60, "bs"),
        tk("orphan", status: .todo, list: "vanished").gone(30, "bx"),
        tk("r1", status: .todo, list: "live").gone(20, "b2"),
        tk("r2", status: .todo, list: "live").gone(20, "b2"),
        lists: [
            lst("inbox"),
            lst("work").named("Work").gone(50, "bl"),
            lst("sub", parent: "work").named("Sub").gone(50, "bl"),
            lst("live").named("Live"),
        ],
        tags: [tg("urgent", name: "urgent").gone(70, "bg")]
    )
}

struct BatchInfoTests {
    private let e = trashReader()

    @Test func aListBatchItsRootIsTheListWhoseParentIsNotInTheBatchATopLevelListsContainerIsLive() {
        let info = batchInfo(e, "bl")
        #expect(info.root == root(.list, "work", "bl"))
        #expect(info.container == .live)
        #expect(info.deletedAt == 50)
        #expect(info.rows.lists.map(\.id).sorted() == ["sub", "work"])
        #expect(info.rows.tasks.map(\.id).sorted() == ["w1", "w1a", "w2"])
    }

    @Test func aSubtaskRootsContainerIsItsParentTask() {
        let info = batchInfo(e, "bs")
        #expect(info.root == root(.task, "s1", "bs"))
        #expect(info.container == .live)
    }

    @Test func aTagIsAlwaysARootItsContainerLive() {
        let info = batchInfo(e, "bg")
        #expect(info.root == root(.tag, "urgent", "bg"))
        #expect(info.container == .live)
        #expect(info.deletedAt == 70)
    }

    @Test func nestedAContainerInTheTrashIsTrashedWithItsId() {
        let info = batchInfo(e, "bt")
        #expect(info.root == root(.task, "old", "bt"))
        #expect(info.container == .trashed)
        #expect(info.containerId == "sub")
    }

    @Test func aContainerMissingFromTheStoreIsMissing() {
        let info = batchInfo(e, "bx")
        #expect(info.root == root(.task, "orphan", "bx"))
        #expect(info.container == .missing)
    }

    @Test func twoRootsOrAnUnknownBatchNoRoot() {
        #expect(batchInfo(e, "b2").root == nil)
        #expect(batchInfo(e, "nope").root == nil)
    }

    @Test func aNestedSublistRootUnderALiveParentListAndUnderATrashedOne() {
        let g = reader(lists: [lst("a"), lst("b", parent: "a").gone(5, "x"), lst("c", parent: "b").gone(4, "y")])
        let x = batchInfo(g, "x")
        #expect(x.root == root(.list, "b", "x"))
        #expect(x.container == .live)
        let y = batchInfo(g, "y")
        #expect(y.root == root(.list, "c", "y"))
        #expect(y.container == .trashed)
        #expect(y.containerId == "b")
    }
}

struct TopRootsTests {
    private let e = trashReader()

    @Test func topRootsTheRootOfEveryBatchWhoseContainerIsLiveNewestDeletionFirst() {
        #expect(topRoots(e) == [root(.tag, "urgent", "bg"), root(.task, "s1", "bs"), root(.list, "work", "bl")])
        #expect(topRoots(reader()).isEmpty)
    }

    @Test func hasNestedWhetherAnotherBatchsContainerIsARowOfThisBatch() {
        #expect(hasNested(e, "bl"))
        #expect(!hasNested(e, "bt"))
        #expect(!hasNested(e, "bs"))
    }

    @Test func rootNameIsTheRowsNameEmptyWhenEmpty() {
        #expect(rootName(e, root(.list, "work", "bl")) == "Work")
        #expect(rootName(e, root(.task, "old", "bt")) == "Old")
        #expect(rootName(e, root(.task, "s1", "bs")) == "")
        #expect(rootName(e, root(.tag, "urgent", "bg")) == "urgent")
    }

    @Test func isBatchRootTest() {
        #expect(isBatchRoot(e, root(.list, "work", "bl")))
        #expect(!isBatchRoot(e, root(.list, "sub", "bl")))
        #expect(!isBatchRoot(e, root(.task, "r1", "b2")))
    }
}

struct RestoreStepTests {
    @Test func oneBatchRestoreOfTheRoot() throws {
        let e = trashReader()
        let cases: [(TrashRoot, PbEntityKind)] = [
            (root(.list, "work", "bl"), .list),
            (root(.task, "s1", "bs"), .task),
            (root(.tag, "urgent", "bg"), .tag),
        ]
        for (r, entity) in cases {
            let step = try #require(restoreStep(e, r))
            #expect(step.count == 1)
            let m = step[0]
            #expect(m.op == .restore)
            #expect(m.entity == entity)
            #expect(m.id == r.id)
            #expect(m.trashBatchID == r.batch)
            #expect(m.clientMutID == "")
        }
    }

    @Test func nilForANonRootANestedRootAMissingContainerAWrongBatchOrKind() {
        let e = trashReader()
        #expect(restoreStep(e, root(.list, "sub", "bl")) == nil)
        #expect(restoreStep(e, root(.task, "old", "bt")) == nil)
        #expect(restoreStep(e, root(.task, "orphan", "bx")) == nil)
        #expect(restoreStep(e, root(.task, "s1", "bl")) == nil)
        #expect(restoreStep(e, root(.list, "s1", "bs")) == nil)
        #expect(restoreStep(e, root(.task, "r1", "b2")) == nil)
    }

    @Test func anOpenTaskUnderADoneParentReopensTheParentChainInTheSameStep() {
        let e = reader(
            tk("gp", status: .done),
            tk("p", status: .done, parent: "gp"),
            tk("c", status: .todo, parent: "p").gone(5, "b"),
            tk("d", status: .done, parent: "p").gone(6, "bd")
        )
        #expect(opIds(restoreStep(e, root(.task, "c", "b"))) == [OpId(.restore, "c"), OpId(.update, "p"), OpId(.update, "gp")])
        // A done task restored under a done parent is consistent: nothing reopens.
        #expect(restoreStep(e, root(.task, "d", "bd"))?.map(\.op) == [.restore])
    }

    @Test func aWontDoTaskRestoredReopensNothingAboveItAnOpenOneUnderAWontDoParentReopensIt() {
        let e = reader(
            tk("gp", status: .done),
            tk("p", status: .wontDo, parent: "gp"),
            tk("w", status: .wontDo, parent: "p").gone(5, "bw"),
            tk("c", status: .todo, parent: "p").gone(6, "bc")
        )
        #expect(restoreStep(e, root(.task, "w", "bw"))?.map(\.op) == [.restore])
        #expect(opIds(restoreStep(e, root(.task, "c", "bc"))) == [OpId(.restore, "c"), OpId(.update, "p"), OpId(.update, "gp")])
    }

    @Test func anOpenTaskRestoredUnderABacklogParentBecomesBacklogWithItsOpenBatchRowsSchedulesCleared() throws {
        let e = reader(
            tk("bp", status: .backlog),
            tk("c", status: .todo, parent: "bp", schedule: .days("2026-11-16", "2026-11-16")).gone(5, "b"),
            tk("c1", status: .todo, parent: "c").gone(5, "b"),
            tk("c2", status: .done, parent: "c").gone(5, "b"),
            tk("c3", status: .backlog, parent: "c").gone(5, "b"),
            tk("dp", status: .done, parent: "bp"),
            tk("e", status: .todo, parent: "dp").gone(7, "be")
        )
        let step = try #require(restoreStep(e, root(.task, "c", "b")))
        #expect(opIds(step) == [OpId(.restore, "c"), OpId(.update, "c"), OpId(.update, "c1")])
        #expect(step[1].paths == ["status"] + scheduleMask)
        #expect(step[1].task.status == .backlog)
        #expect(step[1].task.scheduleKind == .none)
        #expect(step[2].paths == ["status"])
        // The done parent reopens as backlog (its parent is backlog), so its restored child is backlog.
        let under = try #require(restoreStep(e, root(.task, "e", "be")))
        #expect(opIds(under) == [OpId(.restore, "e"), OpId(.update, "dp"), OpId(.update, "e")])
        #expect(under.dropFirst().map(\.task.status) == [.backlog, .backlog])
    }

    @Test func aNoteRestoredUnderADoneParentReopensNothingAToDoRestoredThereStillReopensTheChain() {
        let e = reader(
            tk("gp", status: .done),
            tk("p", status: .done, parent: "gp"),
            tk("n", status: .note, parent: "p").gone(5, "bn"),
            tk("n1", status: .todo, parent: "n").gone(5, "bn"),
            tk("c", status: .todo, parent: "p").gone(6, "bc")
        )
        #expect(opIds(restoreStep(e, root(.task, "n", "bn"))) == [OpId(.restore, "n")])
        #expect(opIds(restoreStep(e, root(.task, "c", "bc"))) == [OpId(.restore, "c"), OpId(.update, "p"), OpId(.update, "gp")])
    }

    @Test func theSweepIntoTheBacklogSkipsANoteTheRootAndABatchRowStayNotes() {
        let e = reader(
            tk("bp", status: .backlog),
            tk("c", status: .todo, parent: "bp").gone(5, "b"),
            tk("cn", status: .note, parent: "c").gone(5, "b"),
            tk("c1", status: .todo, parent: "c").gone(5, "b"),
            tk("n", status: .note, parent: "bp").gone(6, "bn"),
            tk("n1", status: .todo, parent: "n").gone(6, "bn")
        )
        #expect(opIds(restoreStep(e, root(.task, "c", "b"))) == [OpId(.restore, "c"), OpId(.update, "c"), OpId(.update, "c1")])
        // A note root under a backlog parent: restored as a note; its open batch rows still join the backlog.
        #expect(opIds(restoreStep(e, root(.task, "n", "bn"))) == [OpId(.restore, "n"), OpId(.update, "n1")])
    }
}

struct PurgeBatchTests {
    @Test func onePurgeOfTheRootCarryingTheBatch() {
        let m = purgeBatch(root(.list, "work", "bl"))
        #expect(m.op == .purge)
        #expect(m.entity == .list)
        #expect(m.id == "work")
        #expect(m.trashBatchID == "bl")
        #expect(m.clientMutID == "")
        #expect(purgeBatch(root(.task, "t", "b")).entity == .task)
        #expect(purgeBatch(root(.tag, "g", "b")).entity == .tag)
    }
}
