// Port of apps/android/feature/tasks/src/main/kotlin/com/todopia/feature/tasks/TrashEntries.kt
// web/src/lib/features/trash/entries.ts: the trash's entries (M5a spec §7.1, A19, A20, A35), pure over the batch index
// and a clock. The texts (titles, day labels) are the screen's, in the user's language; this holds their data.
import TPCore
import TPModel
import TPProto

/// The server purges a batch this many days after its deletion (the worker's `trash-purge`).
let trashDays = 30

private let dayMs: Int64 = 86_400_000

/// The trashed container of a nested entry (A20): its name is "" when untitled.
struct BlockedBy: Hashable, Sendable {
    let isList: Bool
    let name: String
}

/// One batch of the trash. `name` is the root's stored name or title ("" = untitled); `subLists` and `subTasks` count
/// what went with the root as the title names them (a list: its sublists and its tasks; a task: its subtasks; a tag:
/// none). `blockedBy` is set when the entry is nested in a trashed container: Restore is unavailable. `daysAgo` and
/// `daysLeft` are whole days on the clock the entries were built with.
struct TrashEntry: Hashable, Sendable, Identifiable {
    let root: TrashRoot
    let name: String
    let subLists: Int
    let subTasks: Int
    let deletedAt: Int64
    let daysAgo: Int
    let daysLeft: Int
    let blockedBy: BlockedBy?
    let note: Bool
    let wontDo: Bool

    var id: String { root.batch }
}

/// Whole days left before the purge: `ceil((deletedAt + 30 d - now) / 1 d)`, within 0 ... 30.
func daysLeft(_ deletedAtMs: Int64, _ nowMs: Int64) -> Int {
    let left = (Double(deletedAtMs + Int64(trashDays) * dayMs - nowMs) / Double(dayMs)).rounded(.up)
    return min(trashDays, max(0, Int(left)))
}

/// One entry per batch with a single root whose container is not missing (a batch being purged is hidden), newest
/// deletion first (ties by batch id, newest first too: UUIDv7 ids sort by time).
func trashEntries(_ r: any PlannerReader, _ nowMs: Int64) -> [TrashEntry] {
    var out: [TrashEntry] = []
    for batch in r.trashBatches() {
        let info = batchInfo(r, batch)
        guard let root = info.root, info.container != .missing else { continue }
        let blockedBy: BlockedBy? = if info.container == .trashed, let id = info.containerId {
            blocked(r, id)
        } else {
            nil
        }
        let task = root.kind == .task ? r.tasks[root.id] : nil
        let lists = info.rows.lists.count
        let tasks = info.rows.tasks.count
        let subTasks = switch root.kind {
        case .list: tasks
        case .task: tasks > 1 ? tasks - 1 : 0
        case .tag: 0
        }
        out.append(TrashEntry(
            root: root,
            name: rootName(r, root),
            subLists: root.kind == .list && lists > 1 ? lists - 1 : 0,
            subTasks: subTasks,
            deletedAt: info.deletedAt,
            daysAgo: max(0, Int((Double(nowMs - info.deletedAt) / Double(dayMs)).rounded(.down))),
            daysLeft: daysLeft(info.deletedAt, nowMs),
            blockedBy: blockedBy,
            note: task?.isNote == true,
            wontDo: task?.isWontDo == true
        ))
    }
    return out.sorted { a, b in
        a.deletedAt != b.deletedAt ? a.deletedAt > b.deletedAt : SortKeys.compareCodeUnits(b.root.batch, a.root.batch) < 0
    }
}

private func blocked(_ r: any PlannerReader, _ containerId: String) -> BlockedBy {
    if let list = r.lists[containerId] { return BlockedBy(isList: true, name: list.name) }
    return BlockedBy(isList: false, name: r.tasks[containerId]?.title ?? "")
}
