// Port of apps/android/model/src/main/kotlin/com/todopia/model/store/StorePlannerReader.kt
// The engine's visible store as a PlannerReader, with the secondary indexes of web/src/lib/sync/engine.ts kept up to
// date incrementally from each StoreChange (only the touched ids move), so a keystroke never rebuilds the indexes.
public import TPProto
public import TPSync

/// Main actor only, like the store. Create it before anything that reads it registers on the store: listeners added
/// here run after the indexes are updated. `close()` (or releasing it) detaches it from the store.
///
/// Everything it needs is on `TPSync.StoreReader` (the rows and `StoreChange`); it keeps its own indexes rather than
/// reading the engine's.
@MainActor
public final class StorePlannerReader {
    private let store: any StoreReader
    public private(set) var revision = 0

    private let tasksByList = Buckets<PbTask>(taskOrder)
    private let tasksByParent = Buckets<PbTask>(taskOrder)
    private let listsByParent = Buckets<PbList>(listOrder)
    private let linksByTask = Buckets<PbTaskTag> { codeUnitLess($0.id, $1.id) }
    private let linksByTag = Buckets<PbTaskTag> { codeUnitLess($0.id, $1.id) }
    private let attachmentsByTask = Buckets<PbAttachment> { codeUnitLess($0.id, $1.id) }
    private let repeating = Buckets<PbTask>(taskOrder)
    private let taskBatches = Buckets<PbTask>(taskOrder)
    private let listBatches = Buckets<PbList>(listOrder)
    private let tagBatches = Buckets<PbTag> { codeUnitLess($0.id, $1.id) }

    private var listeners: [Int: @MainActor (StoreChange) -> Void] = [:]
    private var nextListener = 0
    private var subscription: ListenerToken?

    private static let repeatKey = "1"

    public init(_ store: any StoreReader) {
        self.store = store
        for t in store.tasks.values { indexTask(t) }
        for l in store.lists.values { indexList(l) }
        for k in store.taskTags.values { indexLink(k) }
        for a in store.attachments.values { indexAttachment(a) }
        for g in store.tags.values { indexTag(g) }
        subscription = store.addListener { [weak self] change in self?.onChange(change) }
    }

    /// Runs after the indexes caught up with a store change. Cancel the returned token to remove it.
    public func addListener(_ listener: @escaping @MainActor (StoreChange) -> Void) -> ListenerToken {
        let key = nextListener
        nextListener += 1
        listeners[key] = listener
        return ListenerToken { [weak self] in self?.listeners[key] = nil }
    }

    /// Detaches from the store and drops the listeners.
    public func close() {
        subscription?.cancel()
        subscription = nil
        listeners.removeAll()
    }

    private func onChange(_ change: StoreChange) {
        let tasks = store.tasks
        for id in change[.task] {
            unindexTask(id)
            if let t = tasks[id] { indexTask(t) }
        }
        let lists = store.lists
        for id in change[.list] {
            unindexList(id)
            if let l = lists[id] { indexList(l) }
        }
        let links = store.taskTags
        for id in change[.taskTag] {
            linksByTask.remove(id)
            linksByTag.remove(id)
            if let k = links[id] { indexLink(k) }
        }
        let attachments = store.attachments
        for id in change[.attachment] {
            attachmentsByTask.remove(id)
            if let a = attachments[id] { indexAttachment(a) }
        }
        let tags = store.tags
        for id in change[.tag] {
            tagBatches.remove(id)
            if let g = tags[id] { indexTag(g) }
        }
        revision += 1
        for key in listeners.keys.sorted() { listeners[key]?(change) }
    }

    private func indexTask(_ t: PbTask) {
        tasksByList.put(t.listID, t.id)
        if !t.parentTaskID.isEmpty { tasksByParent.put(t.parentTaskID, t.id) }
        if !t.rrule.isEmpty { repeating.put(Self.repeatKey, t.id) }
        if t.hasDeletedAt, !t.trashBatchID.isEmpty { taskBatches.put(t.trashBatchID, t.id) }
    }

    private func unindexTask(_ id: String) {
        tasksByList.remove(id)
        tasksByParent.remove(id)
        repeating.remove(id)
        taskBatches.remove(id)
    }

    private func indexList(_ l: PbList) {
        listsByParent.put(l.parentID, l.id)
        if l.hasDeletedAt, !l.trashBatchID.isEmpty { listBatches.put(l.trashBatchID, l.id) }
    }

    private func unindexList(_ id: String) {
        listsByParent.remove(id)
        listBatches.remove(id)
    }

    private func indexLink(_ k: PbTaskTag) {
        linksByTask.put(k.taskID, k.id)
        linksByTag.put(k.tagID, k.id)
    }

    private func indexAttachment(_ a: PbAttachment) { attachmentsByTask.put(a.taskID, a.id) }

    private func indexTag(_ g: PbTag) {
        if g.hasDeletedAt, !g.trashBatchID.isEmpty { tagBatches.put(g.trashBatchID, g.id) }
    }
}

extension StorePlannerReader: @MainActor PlannerReader {
    public var lists: [String: PbList] { store.lists }
    public var tasks: [String: PbTask] { store.tasks }
    public var tags: [String: PbTag] { store.tags }
    public var taskTags: [String: PbTaskTag] { store.taskTags }
    public var attachments: [String: PbAttachment] { store.attachments }
    public var settings: PbUserSettings? { store.settings }

    public func tasksIn(_ listId: String) -> [PbTask] { tasksByList.rows(listId, in: store.tasks) }

    public func childrenOf(_ taskId: String) -> [PbTask] { tasksByParent.rows(taskId, in: store.tasks) }

    public func listsIn(_ parentId: String) -> [PbList] { listsByParent.rows(parentId, in: store.lists) }

    public func tagsOf(_ taskId: String) -> [PbTaskTag] { linksByTask.rows(taskId, in: store.taskTags) }

    public func taggedWith(_ tagId: String) -> [PbTaskTag] { linksByTag.rows(tagId, in: store.taskTags) }

    public func attachmentsOf(_ taskId: String) -> [PbAttachment] {
        attachmentsByTask.rows(taskId, in: store.attachments)
    }

    public func repeatingTasks() -> [PbTask] { repeating.rows(Self.repeatKey, in: store.tasks) }

    public func inBatch(_ batchId: String) -> PlannerBatch {
        PlannerBatch(
            lists: listBatches.rows(batchId, in: store.lists),
            tasks: taskBatches.rows(batchId, in: store.tasks),
            tags: tagBatches.rows(batchId, in: store.tags)
        )
    }

    public func trashBatches() -> [String] {
        var ids = taskBatches.keys
        ids.formUnion(listBatches.keys)
        ids.formUnion(tagBatches.keys)
        return ids.sorted(by: codeUnitLess)
    }
}

/// Ids grouped by a key, each member in exactly one bucket; a bucket's sorted rows are materialised on first read and
/// dropped whenever a member joins, leaves or changes. A bucket's order is total (sort key then id, or id), so its
/// members need no order of their own.
private final class Buckets<T> {
    private let order: (T, T) -> Bool
    private var members: [String: Set<String>] = [:]
    private var keyOf: [String: String] = [:]
    private var sorted: [String: [T]] = [:]

    init(_ order: @escaping (T, T) -> Bool) { self.order = order }

    func put(_ key: String, _ id: String) {
        members[key, default: []].insert(id)
        keyOf[id] = key
        sorted[key] = nil
    }

    func remove(_ id: String) {
        guard let key = keyOf.removeValue(forKey: id) else { return }
        sorted[key] = nil
        members[key]?.remove(id)
        if members[key]?.isEmpty == true { members[key] = nil }
    }

    /// The bucket's rows in order, read from `table` once and cached until the bucket changes.
    func rows(_ key: String, in table: [String: T]) -> [T] {
        if let hit = sorted[key] { return hit }
        guard let ids = members[key] else { return [] }
        let out = ids.compactMap { table[$0] }.sorted(by: order)
        sorted[key] = out
        return out
    }

    var keys: Set<String> { Set(members.keys) }
}
