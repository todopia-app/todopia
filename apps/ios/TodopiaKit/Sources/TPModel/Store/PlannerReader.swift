// Port of apps/android/model/src/main/kotlin/com/todopia/model/store/PlannerReader.kt
// The read side the model works on: the visible rows and the engine's secondary indexes. Port of the index accessors
// of web/src/lib/sync/engine.ts (tasksIn, childrenOf, listsIn, tagsOf, taggedWith, settingsOf, attachmentsOf,
// repeatingTasks, trashBatches, inBatch).
public import TPProto
import TPCore

/// The visible state as the model reads it. Every index returns rows of every state (live, closed, trashed) in sort-key
/// order (then id) unless it says otherwise; callers filter. The app adapts the sync engine to it
/// (`StorePlannerReader`, main actor); tests and snapshots use `MapPlannerReader`.
public protocol PlannerReader: AnyObject {
    var lists: [String: PbList] { get }
    var tasks: [String: PbTask] { get }
    var tags: [String: PbTag] { get }
    var taskTags: [String: PbTaskTag] { get }
    var attachments: [String: PbAttachment] { get }

    /// The signed-in user's settings row, or nil before the first bootstrap.
    var settings: PbUserSettings? { get }

    /// Every task whose `list_id` is `listId` (any parent).
    func tasksIn(_ listId: String) -> [PbTask]

    /// The direct subtasks of `taskId`.
    func childrenOf(_ taskId: String) -> [PbTask]

    /// The direct child lists of `parentId`; "" for the top level.
    func listsIn(_ parentId: String) -> [PbList]

    /// The links of `taskId`.
    func tagsOf(_ taskId: String) -> [PbTaskTag]

    /// The links to `tagId`.
    func taggedWith(_ tagId: String) -> [PbTaskTag]

    /// The attachments of `taskId`.
    func attachmentsOf(_ taskId: String) -> [PbAttachment]

    /// Tasks with an `rrule` (any state).
    func repeatingTasks() -> [PbTask]

    /// The rows of every kind trashed with `batchId`.
    func inBatch(_ batchId: String) -> PlannerBatch

    /// Every trash batch id, sorted.
    func trashBatches() -> [String]

    /// A revision that moves whenever anything visible changes (memoisation key).
    var revision: Int { get }
}

/// The rows of one trash batch (Kotlin's `PlannerReader.Batch`): lists and tasks in sort-key order, tags by id.
public struct PlannerBatch: Sendable, Equatable {
    public let lists: [PbList]
    public let tasks: [PbTask]
    public let tags: [PbTag]

    public init(lists: [PbList], tasks: [PbTask], tags: [PbTag]) {
        self.lists = lists
        self.tasks = tasks
        self.tags = tags
    }

    public static let empty = PlannerBatch(lists: [], tasks: [], tags: [])
}

/// The sibling order of tasks: `(sort_key, id)` by code units.
@inline(__always)
func taskOrder(_ a: PbTask, _ b: PbTask) -> Bool { SortKeys.less(a.sortKey, a.id, b.sortKey, b.id) }

/// The sibling order of lists: `(sort_key, id)` by code units.
@inline(__always)
func listOrder(_ a: PbList, _ b: PbList) -> Bool { SortKeys.less(a.sortKey, a.id, b.sortKey, b.id) }

/// Code-unit order of two strings (Kotlin's `String.compareTo` for the ASCII ids, keys and dates it orders).
@inline(__always)
func codeUnitLess(_ a: String, _ b: String) -> Bool { SortKeys.compareCodeUnits(a, b) < 0 }
