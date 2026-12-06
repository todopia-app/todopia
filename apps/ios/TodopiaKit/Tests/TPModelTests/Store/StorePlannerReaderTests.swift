// Port of apps/android/model/src/test/kotlin/com/todopia/model/store/StorePlannerReaderTest.kt
import Testing
import TPProto
import TPSync
@testable import TPModel

@MainActor
private final class FakeStore: StoreReader {
    var lists: [String: PbList] = [:]
    var tasks: [String: PbTask] = [:]
    var tags: [String: PbTag] = [:]
    var taskTags: [String: PbTaskTag] = [:]
    var attachments: [String: PbAttachment] = [:]
    var settings: PbUserSettings?
    var listeners: [Int: @MainActor (StoreChange) -> Void] = [:]
    private var next = 0

    func revision(_ kind: Kind) -> Int { 0 }

    func addListener(_ listener: @escaping @MainActor (StoreChange) -> Void) -> ListenerToken {
        let key = next
        next += 1
        listeners[key] = listener
        return ListenerToken { [weak self] in self?.listeners[key] = nil }
    }

    func emit(_ ids: (Kind, String)...) {
        var grouped: [Kind: Set<String>] = [:]
        for (k, id) in ids { grouped[k, default: []].insert(id) }
        let change = StoreChange(ids: grouped)
        for key in listeners.keys.sorted() { listeners[key]?(change) }
    }
}

@MainActor
struct StorePlannerReaderTests {
    private func task(
        _ id: String,
        _ list: String,
        _ key: String,
        parent: String = "",
        rrule: String = "",
        batch: String = ""
    ) -> PbTask {
        var t = PbTask()
        t.id = id
        t.listID = list
        t.sortKey = key
        t.parentTaskID = parent
        t.rrule = rrule
        t.trashBatchID = batch
        if !batch.isEmpty { t.deletedAt = ts(instant(ms: 1)) }
        return t
    }

    @Test func startsFromTheStoresRowsWithTheMapReadersOrder() {
        let store = FakeStore()
        for t in [task("b", "l", "V"), task("a", "l", "V"), task("c", "l", "U")] { store.tasks[t.id] = t }
        let r = StorePlannerReader(store)
        #expect(r.tasksIn("l").map(\.id) == ["c", "a", "b"])
    }

    @Test func aMoveUpdatesOnlyTheTouchedBucketsAndListenersRunAfterTheIndexes() {
        let store = FakeStore()
        for t in [task("a", "l1", "V"), task("b", "l1", "W")] { store.tasks[t.id] = t }
        let r = StorePlannerReader(store)
        #expect(r.tasksIn("l1").map(\.id) == ["a", "b"])
        var seen: [String]?
        let token = r.addListener { _ in seen = r.tasksIn("l2").map(\.id) }

        store.tasks["a"] = task("a", "l2", "V")
        store.emit((.task, "a"))

        #expect(r.tasksIn("l1").map(\.id) == ["b"])
        #expect(r.tasksIn("l2").map(\.id) == ["a"])
        #expect(seen == ["a"])
        #expect(r.revision == 1)
        token.cancel()
    }

    @Test func aChangedRowIsReadFreshAndAPurgedRowLeavesEveryIndex() {
        let store = FakeStore()
        for t in [task("p", "l", "V"), task("s", "l", "V", parent: "p", rrule: "FREQ=DAILY", batch: "t")] {
            store.tasks[t.id] = t
        }
        let r = StorePlannerReader(store)
        store.tasks["s"] = task("s", "l", "A", parent: "p", rrule: "FREQ=DAILY", batch: "t")
        store.emit((.task, "s"))
        #expect(r.childrenOf("p").map(\.sortKey) == ["A"])
        #expect(r.repeatingTasks().map(\.id) == ["s"])
        #expect(r.trashBatches() == ["t"])

        store.tasks["s"] = nil
        store.emit((.task, "s"))
        #expect(r.childrenOf("p").isEmpty)
        #expect(r.repeatingTasks().isEmpty)
        #expect(r.trashBatches().isEmpty)
        #expect(r.tasksIn("l").map(\.id) == ["p"])
    }

    @Test func linksListsAndAttachmentsFollowTheirChanges() {
        let store = FakeStore()
        let r = StorePlannerReader(store)
        var x = PbList()
        x.id = "x"
        x.sortKey = "V"
        store.lists["x"] = x
        store.taskTags["k"] = link("k", "a", "g")
        var f = PbAttachment()
        f.id = "f"
        f.taskID = "a"
        store.attachments["f"] = f
        store.emit((.list, "x"), (.taskTag, "k"), (.attachment, "f"))
        #expect(r.listsIn("").map(\.id) == ["x"])
        #expect(r.tagsOf("a").map(\.id) == ["k"])
        #expect(r.taggedWith("g").map(\.id) == ["k"])
        #expect(r.attachmentsOf("a").map(\.id) == ["f"])

        store.taskTags["k"] = nil
        store.emit((.taskTag, "k"))
        #expect(r.tagsOf("a").isEmpty)
        #expect(r.taggedWith("g").isEmpty)
    }

    @Test func closingDetachesFromTheStore() {
        let store = FakeStore()
        let r = StorePlannerReader(store)
        r.close()
        #expect(store.listeners.isEmpty)
    }

    @Test func releasingDetachesFromTheStore() {
        let store = FakeStore()
        var r: StorePlannerReader? = StorePlannerReader(store)
        #expect(store.listeners.count == 1)
        r = nil
        #expect(r == nil)
        #expect(store.listeners.isEmpty)
    }

    @Test func onlyTrashedRowsAreIndexedByBatch() {
        let store = FakeStore()
        // A live row that still carries a batch id (as the web, the batch is read from trashed rows only).
        var live = PbTask()
        live.id = "live"
        live.listID = "l"
        live.trashBatchID = "b1"
        store.tasks["live"] = live
        var liveList = PbList()
        liveList.id = "live"
        liveList.trashBatchID = "b1"
        store.lists["live"] = liveList
        var liveTag = PbTag()
        liveTag.id = "live"
        liveTag.trashBatchID = "b1"
        store.tags["live"] = liveTag
        let r = StorePlannerReader(store)
        #expect(r.trashBatches().isEmpty)

        var trashed = live
        trashed.deletedAt = ts(instant(ms: 5))
        store.tasks["live"] = trashed
        store.emit((.task, "live"))
        #expect(r.trashBatches() == ["b1"])
        #expect(r.inBatch("b1").tasks.map(\.id) == ["live"])
        #expect(r.inBatch("b1").lists.isEmpty)
        #expect(r.inBatch("b1").tags.isEmpty)

        store.tasks["live"] = live // restored, batch id left over
        store.emit((.task, "live"))
        #expect(r.trashBatches().isEmpty)
    }

    @Test func readsThroughThePlannerReaderProtocol() {
        let store = FakeStore()
        store.tasks["a"] = task("a", "l", "V")
        let r: any PlannerReader = StorePlannerReader(store)
        #expect(r.tasksIn("l").map(\.id) == ["a"])
        #expect(taskDepth(r, "a") == 1)
    }
}
