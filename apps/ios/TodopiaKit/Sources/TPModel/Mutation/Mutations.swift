// Port of apps/android/model/src/main/kotlin/com/todopia/model/mutation/Mutations.kt
// The Mutation shapes every builder makes. Port of the generic builders of web/src/lib/model/task-update.ts
// (`updateTask`) and of the `update` helpers of list.ts, tag.ts, settings.ts.
//
// Like every builder here these leave `client_mut_id` empty, and a DELETE its `trash_batch_id`: the command runner
// stamps both (a fresh UUIDv7 each). A RESTORE or batch PURGE names the batch it acts on, which the builder knows.
public import TPProto

/// One UPDATE of a task, built field by field: each `set` edits the patch row and masks the paths it writes.
public struct TaskPatch: Sendable {
    private let id: String
    private var row: PbTask
    private var masked: [String] = []

    init(id: String) {
        self.id = id
        var row = PbTask()
        row.id = id
        self.row = row
    }

    /// The patch row so far.
    public var task: PbTask { row }

    /// The mask paths so far, in the order written (each once).
    public var paths: [String] { masked }

    /// Edits the patch row with `edit` and masks `paths`.
    public mutating func set(_ paths: String..., edit: (inout PbTask) -> Void) {
        edit(&row)
        mask(paths)
    }

    /// Edits the patch row with `edit` and masks `paths` (an array of paths, e.g. `schedulePaths`).
    public mutating func set(paths: [String], edit: (inout PbTask) -> Void) {
        edit(&row)
        mask(paths)
    }

    /// Edits the patch row without masking it: the server ignores what the mask leaves out.
    public mutating func write(_ edit: (inout PbTask) -> Void) { edit(&row) }

    /// Masks `paths` (a row field written by `write`).
    public mutating func mask(_ paths: String...) { mask(paths) }

    private mutating func mask(_ paths: [String]) {
        for p in paths where !masked.contains(p) { masked.append(p) }
    }

    fileprivate func toMutation() -> PbMutation {
        var m = mutation(id: id, entity: .task, op: .update, paths: masked)
        m.task = row
        return m
    }
}

/// One UPDATE of `task`: what `fill` writes under its mask (a `fill` that masks nothing is a bug).
public func updateTask(_ task: PbTask, _ fill: (inout TaskPatch) -> Void) -> PbMutation {
    var p = TaskPatch(id: task.id)
    fill(&p)
    precondition(!p.paths.isEmpty, "an UPDATE of \(task.id) with an empty mask")
    return p.toMutation()
}

/// A mutation without a patch; `paths` nil leaves the mask unset (Wire's null `mask`), empty sets an empty one.
func mutation(id: String, entity: PbEntityKind, op: PbOp, paths: [String]?) -> PbMutation {
    var m = PbMutation()
    m.id = id
    m.entity = entity
    m.op = op
    if let paths {
        var mask = Google_Protobuf_FieldMask()
        mask.paths = paths
        m.mask = mask
    }
    return m
}

func listUpdate(_ id: String, _ row: PbList, _ paths: [String]) -> PbMutation {
    var m = mutation(id: id, entity: .list, op: .update, paths: paths)
    m.list = row
    return m
}

func tagUpdate(_ id: String, _ row: PbTag, _ paths: [String]) -> PbMutation {
    var m = mutation(id: id, entity: .tag, op: .update, paths: paths)
    m.tag = row
    return m
}

func settingsUpdate(_ id: String, _ row: PbUserSettings, _ paths: [String]) -> PbMutation {
    var m = mutation(id: id, entity: .userSettings, op: .update, paths: paths)
    m.userSettings = row
    return m
}

func taskTagCreate(_ row: PbTaskTag) -> PbMutation {
    var m = mutation(id: row.id, entity: .taskTag, op: .create, paths: ["task_id", "tag_id"])
    m.taskTag = row
    return m
}

/// A soft delete (trash) of one row; the runner gives it its batch.
func deleteOf(_ entity: PbEntityKind, _ id: String) -> PbMutation {
    mutation(id: id, entity: entity, op: .delete, paths: nil)
}

extension PbMutation {
    /// The mask paths of a mutation (empty without a mask).
    public var paths: [String] { mask.paths }
}
