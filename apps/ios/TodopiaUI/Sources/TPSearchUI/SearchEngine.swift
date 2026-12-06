// Port of apps/android/feature/search/src/main/kotlin/com/todopia/feature/search/SearchEngine.kt
// The app's search index off the main actor: TPModel's SearchIndex (web/src/lib/search/client.ts, over an in-memory
// core instead of a Web Worker) built on open and brought up to date from each revision of the store.
public import TPModel
public import TPProto

/// What the index reads of the store, copied on the main actor: the three dictionaries are values (copy on write), so a
/// copy is a consistent snapshot another isolation may read, at no cost until the store writes again.
public nonisolated struct IndexInput: Sendable {
    public let tasks: [String: PbTask]
    public let tags: [String: PbTag]
    public let taskTags: [String: PbTaskTag]

    public init(tasks: [String: PbTask], tags: [String: PbTag], taskTags: [String: PbTaskTag]) {
        self.tasks = tasks
        self.tags = tags
        self.taskTags = taskTags
    }

    /// The store's rows as they are now (main actor: the reader is the store's).
    @MainActor
    public static func of(_ reader: any PlannerReader) -> IndexInput {
        IndexInput(tasks: reader.tasks, tags: reader.tags, taskTags: reader.taskTags)
    }

    /// A reader the index can use: the tasks, tags and links as copied (the links bucketed by task), nothing else.
    func reader() -> IndexReader { IndexReader(self) }
}

/// The ids of the tasks whose document may differ between `prev` and `next`: a task row that changed, was added or was
/// removed, and the task of every link that did. A tag rename or trash needs no ids (`SearchIndex.update` reads the live
/// tags again). Kotlin compares by identity; a protobuf message here compares its storage's identity first, so an
/// unchanged row costs a pointer check.
nonisolated func changedTasks(_ prev: IndexInput, _ next: IndexInput) -> Set<String> {
    var out = Set<String>()
    for (id, t) in next.tasks where prev.tasks[id] != t { out.insert(id) }
    for id in prev.tasks.keys where next.tasks[id] == nil { out.insert(id) }
    for (id, link) in next.taskTags where prev.taskTags[id] != link { out.insert(link.taskID) }
    for (id, link) in prev.taskTags where next.taskTags[id] == nil { out.insert(link.taskID) }
    return out
}

/// The index and its isolation: one call at a time. `sync` builds the index on its first call and updates it afterwards
/// from the tasks that changed; `search` answers from the latest sync (empty before the first).
public actor SearchEngine {
    /// The web's caps (`SearchResults.svelte`): hits past them are the footer's count.
    public static let openLimit = 100
    public static let doneLimit = 100

    private var index: SearchIndex?
    private var seen: IndexInput?

    public init() {}

    /// Brings the index to `input`; returns when the next `search` sees it.
    public func sync(_ input: IndexInput) {
        if var built = index, let prev = seen {
            let changed = changedTasks(prev, input)
            // A tag's rename or trash changes no task id but every document carrying it: `update` reads the tags again.
            if !changed.isEmpty || prev.tags != input.tags {
                built.update(input.reader(), changed)
                index = built
            }
        } else {
            index = SearchIndex.build(input.reader())
        }
        seen = input
    }

    /// Forgets the index: the next `sync` builds it afresh.
    public func reset() {
        index = nil
        seen = nil
    }

    /// The answer for `query` (the field's text, `#tag` tokens included); empty before the first `sync`.
    public func search(_ query: String) -> SearchResult {
        index?.search(query, openLimit: Self.openLimit, doneLimit: Self.doneLimit) ?? .empty
    }

    /// The number of indexed tasks.
    public var size: Int { index?.size ?? 0 }
}

/// The index's reader: the snapshot's tasks, tags and links; the tree indexes the index never asks for are empty.
nonisolated final class IndexReader: PlannerReader, Sendable {
    let tasks: [String: PbTask]
    let tags: [String: PbTag]
    let taskTags: [String: PbTaskTag]
    let lists: [String: PbList] = [:]
    let attachments: [String: PbAttachment] = [:]
    let settings: PbUserSettings? = nil
    let revision = 0
    private let linksByTask: [String: [PbTaskTag]]

    init(_ input: IndexInput) {
        tasks = input.tasks
        tags = input.tags
        taskTags = input.taskTags
        linksByTask = Dictionary(grouping: input.taskTags.values, by: \.taskID)
            .mapValues { $0.sorted { $0.id.utf8.lexicographicallyPrecedes($1.id.utf8) } }
    }

    func tagsOf(_ taskId: String) -> [PbTaskTag] { linksByTask[taskId] ?? [] }
    func tasksIn(_ listId: String) -> [PbTask] { [] }
    func childrenOf(_ taskId: String) -> [PbTask] { [] }
    func listsIn(_ parentId: String) -> [PbList] { [] }
    func taggedWith(_ tagId: String) -> [PbTaskTag] { [] }
    func attachmentsOf(_ taskId: String) -> [PbAttachment] { [] }
    func repeatingTasks() -> [PbTask] { [] }
    func inBatch(_ batchId: String) -> PlannerBatch { .empty }
    func trashBatches() -> [String] { [] }
}
