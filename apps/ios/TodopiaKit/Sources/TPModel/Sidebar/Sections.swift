// Port of apps/android/model/src/main/kotlin/com/todopia/model/sidebar/Sections.kt
// web/src/lib/model/sidebar.ts (ListSection, listSection, PriorityBuckets, priorityBuckets, tagIdsByTask, TagBuckets,
// tagBuckets).
import TPProto

@inline(__always)
private func taskRow(
    _ key: String,
    _ id: String,
    _ depth: Int,
    _ parent: String,
    _ done: Bool,
    _ lingering: Bool,
    hasChildren: Bool = false,
    note: Bool = false,
    wontDo: Bool = false
) -> TaskRow {
    TaskRow(
        key: key, id: id, depth: depth, parent: parent, done: done, lingering: lingering, hasChildren: hasChildren,
        collapsed: false, note: note, wontDo: wontDo
    )
}

/// A list's rows in List mode before the view state is applied: its row's data, its open section and "Completed".
struct ListSection {
    let id: String
    let depth: Int
    let inbox: Bool
    let hue: Hue
    /// To-do top-level tasks (lingering ones, notes and subtasks are not counted): the list's badge.
    let openCount: Int
    /// The open top-level rows, to-dos and notes (lingering ones not counted).
    let topCount: Int
    /// The open and lingering task rows as a tree: each top-level task, then its shown children depth-first, each one
    /// level deeper, in the order the store keeps the tasks (a lingering task is done in the store but keeps its place;
    /// a closed subtask has a row in its place while closed subtasks are shown).
    let tasks: [TaskRow]
    /// The closed top-level task rows that do not linger, newest closing first, without children: "Completed (N)".
    let done: [TaskRow]
}

/// `depth` is the list's; top-level task rows share it. A top-level task is shown when it is to do or a note, or closed
/// and lingering; a child when it is, or when it is closed and `doneSubtasks` (the synced "hide completed subtasks" off,
/// owner 2026-11-24: a parent's progress reads in its subtree, and what hangs under a closed subtask shows with it). A
/// shown task's shown children follow it (so a done parent's children and a trashed parent's subtree never show, and a
/// lingering parent keeps its lingering subtree). A row's `lingering` is set only for a task in `lingering`. The tree is
/// walked from the top-level tasks down, so a transient cycle in the parent links (not reachable from a top-level task)
/// is never entered. A closed top-level task completed before `since` (epoch ms, `doneSince`) is left out of `done`.
func listSection(
    _ list: PbList,
    _ depth: Int,
    _ facts: [TaskFact],
    _ lingering: Set<String>,
    since: Int64 = Int64.min,
    scheduled: Set<String> = noIds,
    doneSubtasks: Bool = false
) -> ListSection {
    let id = list.id
    let children = childrenOf(facts)
    let hidden = hiddenIds(facts, lingering, scheduled, children)

    // A child row: open, lingering, or closed while `doneSubtasks`.
    func shown(_ f: TaskFact) -> Bool {
        (doneSubtasks || !f.closed || lingering.contains(f.id)) && !hidden.contains(f.id)
    }
    var tasks: [TaskRow] = []
    var done: [Completion] = []
    var openCount = 0
    var topCount = 0

    func emit(_ f: TaskFact, _ d: Int) {
        let kids = children?[f.id]?.filter(shown) ?? []
        let closed = f.closed
        let lingers = closed && lingering.contains(f.id)
        tasks.append(taskRow(
            "t:\(f.id)", f.id, d, id, closed, lingers, hasChildren: !kids.isEmpty, note: f.isNote,
            wontDo: f.status == .wontDo
        ))
        for k in kids { emit(k, d + 1) }
    }
    for f in facts where f.parent == nil && !hidden.contains(f.id) {
        if !f.closed {
            if f.status == .todo { openCount += 1 }
            topCount += 1
            emit(f, depth)
        } else if lingering.contains(f.id) {
            emit(f, depth)
        } else {
            let at = completedMs(f.task)
            if at >= since { done.append(Completion(id: f.id, at: at, wontDo: f.status == .wontDo)) }
        }
    }
    done.sort(by: newestFirst)
    return ListSection(
        id: id,
        depth: depth,
        inbox: list.kind == .inbox,
        hue: hueOf(list.color),
        openCount: openCount,
        topCount: topCount,
        tasks: tasks,
        done: done.map { taskRow("t:\($0.id)", $0.id, depth, id, true, false, wontDo: $0.wontDo) }
    )
}

/// One list's contribution to Priority mode, indexed by priority 0...3: its task rows and its open count.
struct PriorityBuckets {
    let rows: [[TaskRow]]
    let open: [Int]

    static let empty = PriorityBuckets(rows: [[], [], [], []], open: [0, 0, 0, 0])
}

/// A task's priority as a group index: 0...3, anything else counts as 0.
@inline(__always)
private func priorityOf(_ t: PbTask) -> Int { t.priority <= 3 ? Int(t.priority) : 0 }

/// When `scheduled` is non-empty and the list has subtasks, the tree-aware hidden set; flat lists check `scheduled`
/// directly.
private func hiddenFlat(_ facts: [TaskFact], _ lingering: Set<String>, _ scheduled: Set<String>) -> Set<String>? {
    if scheduled.isEmpty { return nil }
    guard let children = childrenOf(facts) else { return nil }
    return hiddenIds(facts, lingering, scheduled, children)
}

@inline(__always)
private func isHidden(_ f: TaskFact, _ hidden: Set<String>?, _ scheduled: Set<String>) -> Bool {
    if let hidden { return hidden.contains(f.id) }
    return !scheduled.isEmpty && !f.isNote && scheduled.contains(f.id)
}

/// Priority mode: the list's open top-level tasks (and lingering closed ones) split by priority, in store order; a note
/// sits in "No priority" (its priority is not read). `open` counts to-do tasks only (not a note).
func priorityBuckets(_ facts: [TaskFact], _ lingering: Set<String>, _ scheduled: Set<String> = noIds) -> PriorityBuckets {
    if facts.isEmpty { return .empty }
    var rows: [[TaskRow]] = [[], [], [], []]
    var open = [0, 0, 0, 0]
    let hidden = hiddenFlat(facts, lingering, scheduled)
    for f in facts where f.parent == nil {
        let done = f.closed
        if done && !lingering.contains(f.id) { continue }
        // A lingering task keeps its place though dated: a completion moves it to today (owner 2026-12-11).
        if isHidden(f, hidden, scheduled) && !lingering.contains(f.id) { continue }
        let note = f.isNote
        let p = note ? 0 : priorityOf(f.task)
        if f.status == .todo { open[p] += 1 }
        rows[p].append(taskRow("t:\(f.id)", f.id, 1, priorityKey(p), done, done, note: note, wontDo: f.status == .wontDo))
    }
    return PriorityBuckets(rows: rows, open: open)
}

/// The live tag ids of every task that has one, by task id: one pass over the links. Links to trashed or absent tags are
/// left out, so a task whose tags are all trashed belongs to "No tags"; links of trashed tasks stay in (their tasks are
/// not in any facts). The order of a task's tags is the links' map order (Kotlin's too): invisible, since each of a
/// task's rows lands in another group.
func tagIdsByTask(_ r: any PlannerReader) -> [String: [String]] {
    var live = Set<String>()
    for t in r.tags.values where !t.hasDeletedAt { live.insert(t.id) }
    var out: [String: [String]] = [:]
    for l in r.taskTags.values where live.contains(l.tagID) {
        out[l.taskID, default: []].append(l.tagID)
    }
    return out
}

/// One list's contribution to Tag mode: its task rows in store order, a task once per live tag (or once for "No tags"),
/// with the row's tag at the same index in `tags` (nil = "No tags").
struct TagBuckets {
    let rows: [TaskRow]
    let tags: [String?]

    static let empty = TagBuckets(rows: [], tags: [])
}

/// Tag mode: the list's open top-level tasks (and lingering closed ones) under each of their live tags (`tagIds`), or
/// under nil; store order. A note's rows carry `note` (the assembly's group counts leave them out).
func tagBuckets(
    _ facts: [TaskFact],
    _ tagIds: [String: [String]],
    _ lingering: Set<String>,
    _ scheduled: Set<String> = noIds
) -> TagBuckets {
    if facts.isEmpty { return .empty }
    var rows: [TaskRow] = []
    var tags: [String?] = []
    let hidden = hiddenFlat(facts, lingering, scheduled)

    func add(_ tagId: String?, _ f: TaskFact, _ done: Bool, _ note: Bool, _ wontDo: Bool) {
        let group = tagGroupKey(tagId)
        rows.append(taskRow("\(group):\(f.id)", f.id, 1, group, done, done, note: note, wontDo: wontDo))
        tags.append(tagId)
    }
    for f in facts where f.parent == nil {
        let wontDo = f.status == .wontDo
        let done = f.closed
        if done && !lingering.contains(f.id) { continue }
        // A lingering task keeps its place though dated: a completion moves it to today (owner 2026-12-11).
        if isHidden(f, hidden, scheduled) && !lingering.contains(f.id) { continue }
        let note = f.isNote
        if let ids = tagIds[f.id] {
            for t in ids { add(t, f, done, note, wontDo) }
        } else {
            add(nil, f, done, note, wontDo)
        }
    }
    return TagBuckets(rows: rows, tags: tags)
}
