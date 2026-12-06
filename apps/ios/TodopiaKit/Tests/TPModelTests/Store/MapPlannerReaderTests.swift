// Port of apps/android/model/src/test/kotlin/com/todopia/model/store/MapPlannerReaderTest.kt
import Testing
import TPProto
@testable import TPModel

struct MapPlannerReaderTests {
    private func task(_ id: String, _ list: String, _ key: String, parent: String = "", batch: String = "") -> PbTask {
        var t = PbTask()
        t.id = id
        t.listID = list
        t.sortKey = key
        t.parentTaskID = parent
        t.trashBatchID = batch
        return t
    }

    @Test func indexesKeepSortKeyThenIdOrderAndEveryState() {
        let tasks = [task("b", "l1", "V"), task("a", "l1", "V"), task("c", "l1", "U"), task("s", "l1", "V", parent: "a")]
        let r = MapPlannerReader(tasks: byId(tasks, \.id))
        #expect(r.tasksIn("l1").map(\.id) == ["c", "a", "b", "s"])
        #expect(r.childrenOf("a").map(\.id) == ["s"])
        #expect(r.childrenOf("b").isEmpty)
    }

    @Test func listsByParentLinksAndBatches() {
        var x = PbList()
        x.id = "x"
        x.sortKey = "V"
        var y = PbList()
        y.id = "y"
        y.parentID = "x"
        y.sortKey = "V"
        y.trashBatchID = "t1"
        let r = MapPlannerReader(
            lists: byId([x, y], \.id),
            tasks: ["a": task("a", "x", "V", batch: "t1")],
            taskTags: byId([link("k", "a", "g")], \.id)
        )
        #expect(r.listsIn("").map(\.id) == ["x"])
        #expect(r.listsIn("x").map(\.id) == ["y"])
        #expect(r.tagsOf("a").map(\.id) == ["k"])
        #expect(r.taggedWith("g").map(\.id) == ["k"])
        #expect(r.trashBatches() == ["t1"])
        #expect(r.inBatch("t1").lists.map(\.id) == ["y"])
        #expect(r.inBatch("t1").tasks.map(\.id) == ["a"])
    }
}
