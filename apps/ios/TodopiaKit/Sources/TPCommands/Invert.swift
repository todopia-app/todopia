// Port of apps/android/commands/src/main/kotlin/com/todopia/commands/Invert.kt
// web/src/lib/commands/invert.ts (spec M1c §2.3, ADR 0004): the inverse of a step is computed from the visible
// pre-image of the entities it touches, walking the mutations in order over a scratch overlay advanced with the sync
// layer's pure `rebase`. Inverses carry an empty `client_mut_id`: the runner gives every mutation a fresh identity when
// it applies a step.
import TPModel
import TPProto
import TPSync

/// Client-settable fields on CREATE (mirror of `server/internal/sync/entity/{task,list,tag,task_tag}.go`). Everything
/// else is server-owned and never sent: task `id, workspace_id, completed_at, created_at, updated_at, deleted_at,
/// trash_batch_id`; list and tag the same without `completed_at`; link `id, workspace_id, created_at, updated_at`.
let taskCreateFields = [
    "list_id", "parent_task_id", "title", "description_md", "status", "priority", "sort_key", "schedule_kind",
    "start_date", "end_date", "start_at", "end_at", "tz", "rrule", "repeat_mode", "exdates", "reminders",
    "header_sort_key", "cover",
]
let listCreateFields = ["parent_id", "name", "color", "emoji", "sort_key", "kind"]
let tagCreateFields = ["name", "color", "sort_key"]
let taskTagCreateFields = ["task_id", "tag_id"]

/// The kinds the runner inverts; a mutation of any other kind (an attachment: `attachment.create` is no undo step,
/// M5d A22) has no inverse. Links (ADR 0007) have no trash state and are immutable: only CREATE and PURGE invert. The
/// server accepts only an UPDATE of a settings row, so it has no create fields.
private enum Invertible {
    case task
    case list
    case tag
    case taskTag
    case userSettings

    static func of(_ entity: PbEntityKind) -> Invertible? {
        switch entity {
        case .task: .task
        case .list: .list
        case .tag: .tag
        case .taskTag: .taskTag
        case .userSettings: .userSettings
        default: nil
        }
    }

    var createFields: [String] {
        switch self {
        case .task: taskCreateFields
        case .list: listCreateFields
        case .tag: tagCreateFields
        case .taskTag: taskTagCreateFields
        case .userSettings: []
        }
    }

    var link: Bool { self == .taskTag }

    func read(_ pre: any PlannerReader, _ id: String) -> Row? {
        switch self {
        case .task: pre.tasks[id].map(Row.task)
        case .list: pre.lists[id].map(Row.list)
        case .tag: pre.tags[id].map(Row.tag)
        case .taskTag: pre.taskTags[id].map(Row.taskTag)
        case .userSettings: pre.settings.flatMap { $0.id == id ? Row.userSettings($0) : nil }
        }
    }

    /// An empty row of this kind with only `id`: what a patch is built on.
    func empty(_ id: String) -> Row {
        switch self {
        case .task:
            var r = PbTask()
            r.id = id
            return .task(r)
        case .list:
            var r = PbList()
            r.id = id
            return .list(r)
        case .tag:
            var r = PbTag()
            r.id = id
            return .tag(r)
        case .taskTag:
            var r = PbTaskTag()
            r.id = id
            return .taskTag(r)
        case .userSettings:
            var r = PbUserSettings()
            r.id = id
            return .userSettings(r)
        }
    }
}

extension PbMutation {
    /// The mutation with `row` as its patch (the oneof arm of the row's kind).
    fileprivate func withPatch(_ row: Row) -> PbMutation {
        var m = self
        switch row {
        case let .task(r): m.task = r
        case let .list(r): m.list = r
        case let .tag(r): m.tag = r
        case let .taskTag(r): m.taskTag = r
        case let .userSettings(r): m.userSettings = r
        case let .attachment(r): m.attachment = r
        }
        return m
    }
}

private func mask(_ paths: [String]) -> Google_Protobuf_FieldMask {
    var m = Google_Protobuf_FieldMask()
    m.paths = paths
    return m
}

/// A patch of `k`'s kind with only `id` and `p`'s values of `paths` (unset stays unset): the masked fields of the
/// pre-image laid over an empty row by the sync layer's own UPDATE rule. A link is immutable there, so its two create
/// fields are copied by hand.
private func patchFrom(_ k: Invertible, _ p: Row, _ id: String, _ paths: [String]) -> Row {
    if case let .taskTag(link) = p {
        var r = PbTaskTag()
        r.id = id
        r.taskID = link.taskID
        r.tagID = link.tagID
        return .taskTag(r)
    }
    var lay = PbMutation()
    lay.id = id
    lay.entity = p.kind.entity
    lay.op = .update
    lay.mask = mask(paths)
    let empty = k.empty(id)
    // An UPDATE of a live, mutable row always yields a row (`Rebase` keeps it).
    return Rebase.rebase(empty, [lay.withPatch(p)]) ?? empty
}

private func invertOne(_ k: Invertible, _ m: PbMutation, _ p: Row?) -> PbMutation? {
    var base = PbMutation()
    base.clientMutID = ""
    base.id = m.id
    base.entity = m.entity
    switch m.op {
    case .create:
        // A link id is deterministic and its CREATE idempotent (ADR 0007): over an existing link it changes nothing,
        // and a PURGE would remove a link the user had before the step.
        if k.link && p != nil { return nil }
        base.op = .purge
        return base
    case .purge:
        // The server reads only masked fields on create; a done task's `completed_at` is set again by its Normalize.
        guard let p else { return nil }
        base.op = .create
        base.mask = mask(k.createFields)
        return base.withPatch(patchFrom(k, p, m.id, k.createFields))
    case .update:
        guard !k.link, let p, !p.trashed, m.hasMask else { return nil }
        base.op = .update
        base.mask = mask(m.mask.paths)
        return base.withPatch(patchFrom(k, p, m.id, m.mask.paths))
    case .delete:
        guard !k.link, let p, !p.trashed else { return nil }
        base.op = .restore
        base.trashBatchID = m.trashBatchID
        return base
    case .restore:
        guard !k.link, let p, p.trashed, p.batch == m.trashBatchID else { return nil }
        base.op = .delete
        base.trashBatchID = m.trashBatchID
        return base
    case .unspecified, .UNRECOGNIZED:
        return nil
    }
}

private struct OverlayKey: Hashable {
    let entity: Int
    let id: String
}

/// The inverse of one step, in reverse order. Each mutation is inverted against the overlay (pre-image plus the step's
/// earlier mutations; a row trashed in a batch an earlier RESTORE of the step brought back reads as restored); a
/// mutation without an inverse (missing target, UPDATE / DELETE of a trashed entity, RESTORE of a live one or of
/// another batch, anything but CREATE / PURGE of a link, an unknown kind) contributes none. `muts` must already carry
/// their final `trash_batch_id`s: a DELETE's inverse RESTOREs that batch.
func invertStep(_ muts: [PbMutation], _ pre: any PlannerReader) -> [PbMutation] {
    var overlay: [OverlayKey: Row?] = [:]
    var inverses: [PbMutation] = []
    // A RESTORE brings its whole batch back (ADR 0016): the batch id -> that RESTORE, so a later mutation of another
    // row of the batch sees it live and gets its inverse (M5a: `restoreStep`'s backlog UPDATEs of the restored subtree).
    var restored: [String: PbMutation] = [:]
    for m in muts {
        guard let k = Invertible.of(m.entity) else { continue }
        let key = OverlayKey(entity: m.entity.rawValue, id: m.id)
        var p: Row? = if let o = overlay[key] { o } else { k.read(pre, m.id) }
        if let cur = p, !k.link, cur.trashed, let r = restored[cur.batch] { p = Rebase.rebase(cur, [r]) }
        let inv = invertOne(k, m, p)
        if let inv {
            inverses.append(inv)
            if m.op == .restore && !m.trashBatchID.isEmpty { restored[m.trashBatchID] = m }
        }
        overlay.updateValue(Rebase.rebase(p, [m]), forKey: key)
    }
    return inverses.reversed()
}
