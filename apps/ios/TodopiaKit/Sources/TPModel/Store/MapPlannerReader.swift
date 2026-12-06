// Port of apps/android/model/src/main/kotlin/com/todopia/model/store/MapPlannerReader.kt
public import TPProto

/// A `PlannerReader` over plain dictionaries with its indexes built once, eagerly (O(n log n)). Used by tests and by the
/// app as the snapshot it rebuilds when the store's revision moves. Immutable, so any thread may read it.
public final class MapPlannerReader: PlannerReader, Sendable {
    public let lists: [String: PbList]
    public let tasks: [String: PbTask]
    public let tags: [String: PbTag]
    public let taskTags: [String: PbTaskTag]
    public let attachments: [String: PbAttachment]
    public let settings: PbUserSettings?
    public let revision: Int

    private let byList: [String: [PbTask]]
    private let byParent: [String: [PbTask]]
    private let listsByParent: [String: [PbList]]
    private let linksByTask: [String: [PbTaskTag]]
    private let linksByTag: [String: [PbTaskTag]]
    private let attachmentsByTask: [String: [PbAttachment]]
    private let repeating: [PbTask]
    private let batches: [String: PlannerBatch]

    public init(
        lists: [String: PbList] = [:],
        tasks: [String: PbTask] = [:],
        tags: [String: PbTag] = [:],
        taskTags: [String: PbTaskTag] = [:],
        attachments: [String: PbAttachment] = [:],
        settings: PbUserSettings? = nil,
        revision: Int = 0
    ) {
        self.lists = lists
        self.tasks = tasks
        self.tags = tags
        self.taskTags = taskTags
        self.attachments = attachments
        self.settings = settings
        self.revision = revision
        byList = Dictionary(grouping: tasks.values, by: \.listID).mapValues { $0.sorted(by: taskOrder) }
        byParent = Dictionary(grouping: tasks.values.filter { !$0.parentTaskID.isEmpty }, by: \.parentTaskID)
            .mapValues { $0.sorted(by: taskOrder) }
        listsByParent = Dictionary(grouping: lists.values, by: \.parentID).mapValues { $0.sorted(by: listOrder) }
        // Kotlin keeps a link bucket in map order; here by id, so equal inputs read equally.
        linksByTask = Dictionary(grouping: taskTags.values, by: \.taskID).mapValues { $0.sorted { codeUnitLess($0.id, $1.id) } }
        linksByTag = Dictionary(grouping: taskTags.values, by: \.tagID).mapValues { $0.sorted { codeUnitLess($0.id, $1.id) } }
        attachmentsByTask = Dictionary(grouping: attachments.values, by: \.taskID)
            .mapValues { $0.sorted { codeUnitLess($0.id, $1.id) } }
        repeating = tasks.values.filter { !$0.rrule.isEmpty }.sorted(by: taskOrder)
        batches = Self.buildBatches(lists: lists, tasks: tasks, tags: tags)
    }

    public func tasksIn(_ listId: String) -> [PbTask] { byList[listId] ?? [] }

    public func childrenOf(_ taskId: String) -> [PbTask] { byParent[taskId] ?? [] }

    public func listsIn(_ parentId: String) -> [PbList] { listsByParent[parentId] ?? [] }

    public func tagsOf(_ taskId: String) -> [PbTaskTag] { linksByTask[taskId] ?? [] }

    public func taggedWith(_ tagId: String) -> [PbTaskTag] { linksByTag[tagId] ?? [] }

    public func attachmentsOf(_ taskId: String) -> [PbAttachment] { attachmentsByTask[taskId] ?? [] }

    public func repeatingTasks() -> [PbTask] { repeating }

    public func inBatch(_ batchId: String) -> PlannerBatch { batches[batchId] ?? .empty }

    public func trashBatches() -> [String] { batches.keys.sorted(by: codeUnitLess) }

    /// The batches of every row that carries a batch id (as the Kotlin: trashed or not; a restored row keeps none).
    private static func buildBatches(
        lists: [String: PbList],
        tasks: [String: PbTask],
        tags: [String: PbTag]
    ) -> [String: PlannerBatch] {
        var batchLists: [String: [PbList]] = [:]
        var batchTasks: [String: [PbTask]] = [:]
        var batchTags: [String: [PbTag]] = [:]
        for l in lists.values where !l.trashBatchID.isEmpty { batchLists[l.trashBatchID, default: []].append(l) }
        for t in tasks.values where !t.trashBatchID.isEmpty { batchTasks[t.trashBatchID, default: []].append(t) }
        for g in tags.values where !g.trashBatchID.isEmpty { batchTags[g.trashBatchID, default: []].append(g) }
        var ids = Set(batchLists.keys)
        ids.formUnion(batchTasks.keys)
        ids.formUnion(batchTags.keys)
        var out: [String: PlannerBatch] = [:]
        out.reserveCapacity(ids.count)
        for b in ids {
            out[b] = PlannerBatch(
                lists: (batchLists[b] ?? []).sorted(by: listOrder),
                tasks: (batchTasks[b] ?? []).sorted(by: taskOrder),
                tags: (batchTags[b] ?? []).sorted { codeUnitLess($0.id, $1.id) }
            )
        }
        return out
    }
}
