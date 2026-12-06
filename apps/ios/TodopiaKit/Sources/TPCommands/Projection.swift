// Port of apps/android/commands/src/main/kotlin/com/todopia/commands/Projection.kt
// web/src/lib/model/projection.ts (multi-selection plan R5, F2): the task reads of a reader with the step built so far
// laid over them. A step that is built in parts adds each part's mutations here, and the next part reads through the
// overlay. The base is never touched; the overlay is the sync layer's `rebase` of the base row (or of nothing, for a
// CREATE) with the mutations of that row. Only task mutations overlay: lists, tags, links, attachments, settings and
// the batch index pass through (a step never reads a link or a list it wrote). Like the Kotlin (unlike the web's,
// which splices touched ids into each index key incrementally for large sets), an index read after an add rebuilds
// that key's rows: steps here are single-item forms with a few mutations.
import TPCore
import TPModel
import TPProto
import TPSync

final class Projection: PlannerReader {
    private let base: any PlannerReader
    private var added: [PbMutation] = []

    // The task mutations of each row they touch (in first-touch order), and the row they make (nil = purged / never
    // existed), memoised.
    private var overlay: [String: [PbMutation]] = [:]
    private var touched: [String] = []
    private var rows: [String: PbTask?] = [:]

    // Reads memoised until the next add.
    private var indexes: [String: [PbTask]] = [:]
    private var allTasks: [String: PbTask]?

    init(_ base: any PlannerReader) { self.base = base }

    /// Every mutation added so far, in order.
    var mutations: [PbMutation] { added }

    /// Lay `ms` over the reads, in order.
    func add(_ ms: [PbMutation]) {
        for m in ms {
            added.append(m)
            if m.entity != .task { continue }
            if overlay[m.id] == nil { touched.append(m.id) }
            overlay[m.id, default: []].append(m)
            rows[m.id] = nil
        }
        if !ms.isEmpty {
            indexes = [:]
            allTasks = nil
        }
    }

    private func rowOf(_ id: String) -> PbTask? {
        if let hit = rows[id] { return hit }
        let row: PbTask? = if case let .task(t)? = Rebase.rebase(base.tasks[id].map(Row.task), overlay[id] ?? []) {
            t
        } else {
            nil
        }
        rows.updateValue(row, forKey: id)
        return row
    }

    /// One task through the overlay (a cheaper read than `tasks[id]`).
    func task(_ id: String) -> PbTask? { overlay[id] != nil ? rowOf(id) : base.tasks[id] }

    var tasks: [String: PbTask] {
        if overlay.isEmpty { return base.tasks }
        if let allTasks { return allTasks }
        var out = base.tasks
        for id in touched { out[id] = rowOf(id) }
        allTasks = out
        return out
    }

    /// The rows of an index key in sort-key order: the base's, those the overlay touched replaced by their projected
    /// row.
    private func indexed(_ key: String, _ baseRows: () -> [PbTask], _ has: (PbTask) -> Bool) -> [PbTask] {
        if overlay.isEmpty { return baseRows() }
        if let hit = indexes[key] { return hit }
        var out = baseRows().filter { overlay[$0.id] == nil }
        for id in touched { if let t = rowOf(id), has(t) { out.append(t) } }
        out.sort { SortKeys.less($0.sortKey, $0.id, $1.sortKey, $1.id) }
        indexes[key] = out
        return out
    }

    func tasksIn(_ listId: String) -> [PbTask] {
        indexed("l:\(listId)", { base.tasksIn(listId) }) { $0.listID == listId }
    }

    func childrenOf(_ taskId: String) -> [PbTask] {
        indexed("p:\(taskId)", { base.childrenOf(taskId) }) { $0.parentTaskID == taskId }
    }

    var lists: [String: PbList] { base.lists }
    var tags: [String: PbTag] { base.tags }
    var taskTags: [String: PbTaskTag] { base.taskTags }
    var attachments: [String: PbAttachment] { base.attachments }
    var settings: PbUserSettings? { base.settings }
    var revision: Int { base.revision }

    func listsIn(_ parentId: String) -> [PbList] { base.listsIn(parentId) }

    func tagsOf(_ taskId: String) -> [PbTaskTag] { base.tagsOf(taskId) }

    func taggedWith(_ tagId: String) -> [PbTaskTag] { base.taggedWith(tagId) }

    func attachmentsOf(_ taskId: String) -> [PbAttachment] { base.attachmentsOf(taskId) }

    func repeatingTasks() -> [PbTask] { base.repeatingTasks() }

    func inBatch(_ batchId: String) -> PlannerBatch { base.inBatch(batchId) }

    func trashBatches() -> [String] { base.trashBatches() }
}
