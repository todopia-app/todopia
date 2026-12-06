// Port of apps/android/model/src/main/kotlin/com/todopia/model/trash/Trash.kt
// web/src/lib/model/trash.ts: the trash's batches as the commands see them (M5a §4.3, A19-A23, ADR 0016): a batch's
// root, its container, the batch RESTORE and PURGE. Pure over the reader's batch index; titles, counts and day labels are
// the trash panel's.
public import TPProto

public enum TrashKind: Sendable, Hashable, CaseIterable {
    case list
    case task
    case tag

    public var entity: PbEntityKind {
        switch self {
        case .list: .list
        case .task: .task
        case .tag: .tag
        }
    }
}

/// A batch's root: what `trash.restore` / `trash.purge` act on.
public struct TrashRoot: Hashable, Sendable {
    public let kind: TrashKind
    public let id: String
    public let batch: String

    public init(_ kind: TrashKind, _ id: String, _ batch: String) {
        self.kind = kind
        self.id = id
        self.batch = batch
    }
}

/// The root's container: live (restorable), trashed (nested: restore is unavailable), missing (being purged: hidden).
public enum Container: Sendable, Hashable {
    case live
    case trashed
    case missing
}

/// A batch as the trash shows it. `root` is the single root, nil when the batch has none or several (a corrupt or
/// partial batch); `containerId` is the trashed container's id when `container` is `.trashed`; `deletedAt` is the root's
/// `deleted_at` in epoch milliseconds (0 without a root).
public struct BatchInfo: Sendable, Equatable {
    public let root: TrashRoot?
    public let container: Container
    public let containerId: String?
    public let deletedAt: Int64
    public let rows: PlannerBatch
}

private let maxRoots = 2

private func deletedMillis(_ has: Bool, _ ts: Google_Protobuf_Timestamp) -> Int64 { has ? Instants.millis(ts) : 0 }

public func batchInfo(_ r: any PlannerReader, _ batch: String) -> BatchInfo {
    let rows = r.inBatch(batch)
    let lists = r.lists
    let tasks = r.tasks
    let listIds = Set(rows.lists.map(\.id))
    let taskIds = Set(rows.tasks.map(\.id))
    var root: TrashRoot?
    var deletedAt: Int64 = 0
    var top = false
    var container: (id: String, trashed: Bool)?
    var roots = rows.tags.count
    if roots == 1 {
        let g = rows.tags[0]
        root = TrashRoot(.tag, g.id, batch)
        deletedAt = deletedMillis(g.hasDeletedAt, g.deletedAt)
        top = true
    }
    for l in rows.lists {
        if roots >= maxRoots { break }
        let parent = l.parentID.isEmpty ? nil : lists[l.parentID]
        if let parent, listIds.contains(parent.id) { continue }
        roots += 1
        if roots == 1 {
            root = TrashRoot(.list, l.id, batch)
            deletedAt = deletedMillis(l.hasDeletedAt, l.deletedAt)
            top = l.parentID.isEmpty
            container = parent.map { ($0.id, $0.hasDeletedAt) }
        }
    }
    for t in rows.tasks {
        if roots >= maxRoots { break }
        let parent = t.parentTaskID.isEmpty ? nil : tasks[t.parentTaskID]
        var c: (id: String, trashed: Bool, inBatch: Bool)?
        if let parent {
            c = (parent.id, parent.hasDeletedAt, taskIds.contains(parent.id))
        } else if t.parentTaskID.isEmpty, let l = lists[t.listID] {
            c = (l.id, l.hasDeletedAt, listIds.contains(l.id))
        }
        if let c, c.inBatch { continue }
        roots += 1
        if roots == 1 {
            root = TrashRoot(.task, t.id, batch)
            deletedAt = deletedMillis(t.hasDeletedAt, t.deletedAt)
            container = c.map { ($0.id, $0.trashed) }
        }
    }
    guard roots == 1, let root else {
        return BatchInfo(root: nil, container: .missing, containerId: nil, deletedAt: 0, rows: rows)
    }
    // A tag and a top-level list sit in nothing: live.
    if top { return BatchInfo(root: root, container: .live, containerId: nil, deletedAt: deletedAt, rows: rows) }
    guard let c = container else {
        return BatchInfo(root: root, container: .missing, containerId: nil, deletedAt: deletedAt, rows: rows)
    }
    if c.trashed { return BatchInfo(root: root, container: .trashed, containerId: c.id, deletedAt: deletedAt, rows: rows) }
    return BatchInfo(root: root, container: .live, containerId: nil, deletedAt: deletedAt, rows: rows)
}

/// The roots of every batch whose container is live, newest deletion first (Empty trash).
public func topRoots(_ r: any PlannerReader) -> [TrashRoot] {
    var out: [(root: TrashRoot, at: Int64)] = []
    for b in r.trashBatches() {
        let info = batchInfo(r, b)
        if let root = info.root, info.container == .live { out.append((root, info.deletedAt)) }
    }
    // Ties by batch id, newest first too (UUIDv7 ids sort by time).
    return out.sorted { a, b in a.at != b.at ? a.at > b.at : codeUnitLess(b.root.batch, a.root.batch) }.map(\.root)
}

/// Whether some batch's container is a row of `batch` (the purge confirm's "and what was deleted from it before").
public func hasNested(_ r: any PlannerReader, _ batch: String) -> Bool {
    let rows = r.inBatch(batch)
    var ids = Set(rows.lists.map(\.id))
    ids.formUnion(rows.tasks.map(\.id))
    if ids.isEmpty { return false }
    for b in r.trashBatches() where b != batch {
        let info = batchInfo(r, b)
        if info.container == .trashed, let c = info.containerId, ids.contains(c) { return true }
    }
    return false
}

/// The root's name for the trash's texts: the stored name or title, "" when empty (the UI says "Untitled ...").
public func rootName(_ r: any PlannerReader, _ root: TrashRoot) -> String {
    switch root.kind {
    case .list: r.lists[root.id]?.name ?? ""
    case .task: r.tasks[root.id]?.title ?? ""
    case .tag: r.tags[root.id]?.name ?? ""
    }
}

/// Whether `root` is its batch's single root (any container).
public func isBatchRoot(_ r: any PlannerReader, _ root: TrashRoot) -> Bool {
    guard let found = batchInfo(r, root.batch).root else { return false }
    return found.kind == root.kind && found.id == root.id
}

/// The batch RESTORE of a root (the store shows the whole batch at once, ADR 0016), plus for an open task the reopening
/// of a closed parent chain (a closed root, done or won't do, reopens nothing); an open task that lands under a backlog
/// parent, as that parent is once the chain reopens, goes back into the backlog with the batch's open rows, its subtree;
/// a note among them, the root included, stays a note, and a note root reopens no done parent chain (a note under a
/// done parent is a valid state). Nil when `root` is not its batch's root or its container is not live.
public func restoreStep(_ r: any PlannerReader, _ root: TrashRoot) -> [PbMutation]? {
    let info = batchInfo(r, root.batch)
    guard let found = info.root, found.kind == root.kind, found.id == root.id, info.container == .live else { return nil }
    var restore = mutation(id: root.id, entity: root.kind.entity, op: .restore, paths: nil)
    restore.trashBatchID = root.batch
    var out = [restore]
    guard root.kind == .task, let t = r.tasks[root.id], !t.isClosed else { return out }
    let up = reopenUnderTask(r, t, t.parentTaskID.isEmpty ? nil : t.parentTaskID)
    out += up.mutations
    if up.status == .backlog && t.status != .backlog {
        // The batch is the root's trashed subtree: the root first, then its rows that are to do (not done, backlog or a
        // note).
        for c in [t] + info.rows.tasks.filter({ $0.id != t.id }) where c.status == .todo { out.append(intoBacklog(c)) }
    }
    return out
}

/// The batch PURGE of a root (ADR 0016): the server deletes the batch and what is nested in it.
public func purgeBatch(_ root: TrashRoot) -> PbMutation {
    var m = mutation(id: root.id, entity: root.kind.entity, op: .purge, paths: nil)
    m.trashBatchID = root.batch
    return m
}
