// Port of apps/android/commands/src/test/kotlin/com/todopia/commands/ProjectionTest.kt
// (web/src/lib/model/projection.test.ts)
import Foundation
import Testing
@testable import TPCommands
import TPCore
import TPModel
import TPProto

struct ProjectionTests {
    private let base: MapPlannerReader = {
        let lists = [list("l1"), list("l2") { $0.sortKey = "b" }]
        let tasks = [
            task("a") {
                $0.listID = "l1"
                $0.sortKey = "a"
            },
            task("b") {
                $0.listID = "l1"
                $0.sortKey = "b"
            },
            task("c") {
                $0.listID = "l2"
                $0.sortKey = "a"
            },
            task("s") {
                $0.listID = "l1"
                $0.parentTaskID = "a"
                $0.sortKey = "a"
            },
        ]
        return MapPlannerReader(
            lists: Dictionary(uniqueKeysWithValues: lists.map { ($0.id, $0) }),
            tasks: Dictionary(uniqueKeysWithValues: tasks.map { ($0.id, $0) })
        )
    }()

    private func new(_ id: String, _ list: String, _ key: String, parent: String = "") -> PbMutation {
        createTask(NewTask(id: id, listId: list, title: id, sortKey: key, parentTaskId: parent), idGen: { id })
    }

    private func t(_ id: String) throws -> PbTask { try #require(base.tasks[id]) }

    private func ids(_ p: Projection, _ list: String) -> [String] { p.tasksIn(list).map(\.id) }

    @Test func showsTheBaseThroughUntilAStepIsAddedAndNeverChangesTheBase() throws {
        let p = Projection(base)
        #expect(p.tasks["a"] == (try t("a")))
        #expect(ids(p, "l1") == ["a", "s", "b"])
        p.add([setPriority(try t("a"), 3), new("n", "l1", "c")])
        #expect((try t("a")).priority == 0)
        #expect(base.tasksIn("l1").count == 3)
    }

    @Test func showsAnUpdateMaskedFieldsOnly() throws {
        let p = Projection(base)
        p.add([setPriority(try t("a"), 3)])
        let a = try #require(p.tasks["a"])
        #expect(a.priority == 3 && a.title == "a")
        #expect(a != (try t("a")))
        #expect(p.tasks["a"] != nil)
        #expect(p.tasks["zzz"] == nil)
        #expect(p.task("a") == a)
    }

    @Test func showsACreateInTasksInAndChildrenOfInSortOrder() {
        let p = Projection(base)
        p.add([new("n1", "l1", "aV"), new("n2", "l1", "b", parent: "a")])
        #expect(ids(p, "l1") == ["a", "s", "n1", "b", "n2"])
        #expect(p.childrenOf("a").map(\.id) == ["s", "n2"])
        #expect(p.tasks["n2"]?.parentTaskID == "a")
    }

    @Test func leavesDeletedAtSetAfterADelete() throws {
        let p = Projection(base)
        p.add([trashTask(try t("b"))])
        #expect(p.tasks["b"]?.hasDeletedAt == true)
        #expect(p.tasksIn("l1").first { $0.id == "b" }?.hasDeletedAt == true)
        #expect(!(try t("b")).hasDeletedAt)
    }

    @Test func givesTheSecondCopyAKeyAfterTheFirst() throws {
        let p = Projection(base)
        let k1 = try endSortKey(p.tasksIn("l2").map(\.sortKey))
        p.add([new("n1", "l2", k1)])
        let k2 = try endSortKey(p.tasksIn("l2").map(\.sortKey))
        #expect(SortKeys.compareCodeUnits(k2, k1) > 0 && SortKeys.compareCodeUnits(k1, "a") > 0)
    }

    @Test func anUpdateMovingATaskShowsItInItsNewListAndParentAndDropsItFromTheOld() throws {
        let p = Projection(base)
        p.add([moveTask(try t("b"), listId: "l2", parentTaskId: nil, sortKey: "b")])
        #expect(ids(p, "l2") == ["c", "b"])
        #expect(ids(p, "l1") == ["a", "s"])
        let q = Projection(base)
        q.add([moveTask(try t("s"), listId: "l1", parentTaskId: "b", sortKey: "a")])
        #expect(q.childrenOf("b").map(\.id) == ["s"])
        #expect(q.childrenOf("a").isEmpty)
    }

    @Test func keepsReadsRightWhenOneRowChangesAgainBetweenReads() throws {
        let p = Projection(base)
        #expect(ids(p, "l2") == ["c"])
        p.add([moveTask(try t("a"), listId: "l2", parentTaskId: nil, sortKey: "b")])
        #expect(ids(p, "l2") == ["c", "a"])
        p.add([moveTask(try #require(p.tasks["a"]), listId: "l2", parentTaskId: nil, sortKey: "0V")])
        #expect(ids(p, "l2") == ["a", "c"])
        p.add([moveTask(try #require(p.tasks["a"]), listId: "l1", parentTaskId: nil, sortKey: "a")])
        #expect(ids(p, "l2") == ["c"])
        #expect(ids(p, "l1") == ["a", "s", "b"])
        p.add([trashTask(try #require(p.tasks["a"]))])
        #expect(p.tasksIn("l1").first?.hasDeletedAt == true)
    }

    @Test func iteratesBaseAndCreatedRowsAndKeepsEveryMutationInOrder() throws {
        let p = Projection(base)
        let m1 = setPriority(try t("a"), 2)
        let m2 = new("n1", "l1", "z")
        p.add([m1])
        p.add([m2])
        #expect(p.mutations == [m1, m2])
        #expect(Set(p.tasks.keys) == ["a", "b", "c", "n1", "s"])
        #expect(p.tasks.count == 5)
        #expect(p.tasks.values.first { $0.id == "a" }?.priority == 2)
        #expect(p.lists == base.lists)
    }

    @Test func aPurgedRowLeavesTheReadsAndTheIndexes() throws {
        let p = Projection(base)
        var purge = PbMutation()
        purge.id = "b"
        purge.entity = .task
        purge.op = .purge
        p.add([purge])
        #expect(p.tasks["b"] == nil)
        #expect(p.task("b") == nil)
        #expect(ids(p, "l1") == ["a", "s"])
    }
}
