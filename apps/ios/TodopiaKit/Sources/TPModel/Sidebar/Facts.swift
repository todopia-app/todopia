// Port of apps/android/model/src/main/kotlin/com/todopia/model/sidebar/Facts.kt
// web/src/lib/model/sidebar.ts (TaskFact, listFacts, backlogFacts, scheduledIds, hiddenInSidebar, shownOpen, underNote,
// withoutNotes, hiddenIds).
public import TPProto

/// What the rows need of one task: its place in the tree and its status. A fact's `status` is to do, done, won't do or
/// note (done and won't do are the closed facts, alike everywhere but the row's `wontDo`). `task` is the task, for the
/// fields only one mode reads (priority, completion time).
public struct TaskFact: Sendable {
    public let id: String
    public let parent: String?
    public let status: PbTaskStatus
    public let task: PbTask

    public init(id: String, parent: String?, status: PbTaskStatus, task: PbTask) {
        self.id = id
        self.parent = parent
        self.status = status
        self.task = task
    }

    public var closed: Bool { isClosedStatus(status) }
    public var isNote: Bool { status == .note }
}

/// The list's facts in the order the store keeps the tasks (sort key, then id). Reads the list's index only (never
/// `childrenOf`): the tree is built from these.
///
/// `.lists`: its live to-do, note and closed tasks, subtasks included (a backlog task is no fact, so its whole subtree
/// stays out of the tree).
///
/// `.backlog`: a task is in view when it is backlog, or to-do or a note with its parent in view; each in-view task is an
/// open (TODO) fact, a note a NOTE one, a root when its parent is not in view (a subtask moved alone; never a note,
/// which is in view only under its parent). Closed tasks are facts too, so a task closed in this session can linger in
/// place: under their parent when it is in view or closed itself, else a root. A parent is looked up in this list only;
/// a memo of "in view" with a cycle guard keeps it one pass over the list's index.
public func listFacts(_ r: any PlannerReader, _ listId: String, _ mode: SidebarMode = .lists) -> [TaskFact] {
    if mode == .backlog { return backlogFacts(r.tasksIn(listId)) }
    var facts: [TaskFact] = []
    for t in r.tasksIn(listId) where !t.hasDeletedAt {
        let s = t.status
        if s != .todo && s != .note && !isClosedStatus(s) { continue }
        facts.append(TaskFact(id: t.id, parent: t.parentTaskID.isEmpty ? nil : t.parentTaskID, status: s, task: t))
    }
    return facts
}

private func backlogFacts(_ all: [PbTask]) -> [TaskFact] {
    var tasks: [PbTask] = []
    var nested = false
    var hasBacklog = false
    var hasDone = false
    for t in all where !t.hasDeletedAt {
        if t.status == .backlog {
            hasBacklog = true
        } else if isClosedStatus(t.status) {
            hasDone = true
        }
        tasks.append(t)
        if !t.parentTaskID.isEmpty { nested = true }
    }
    if !hasBacklog && !hasDone { return [] }
    let n = tasks.count
    // The index of a task's live parent in this list, -1 when it has none here.
    var parentAt = [Int](repeating: -1, count: n)
    // "In view", memoized: 0 unknown, 1 in, 2 out (also while being decided: a cycle in the parent links ends there).
    var view = [UInt8](repeating: 0, count: n)
    if nested {
        var at: [String: Int] = [:]
        at.reserveCapacity(n)
        for k in 0..<n { at[tasks[k].id] = k }
        for k in 0..<n {
            let p = tasks[k].parentTaskID
            if !p.isEmpty { parentAt[k] = at[p] ?? -1 }
        }
    }

    func isIn(_ k: Int) -> Bool {
        if !hasBacklog { return false }
        if !nested { return tasks[k].status == .backlog }
        if view[k] == 0 {
            view[k] = 2
            let s = tasks[k].status
            let p = parentAt[k]
            if s == .backlog || ((s == .todo || s == .note) && p >= 0 && isIn(p)) { view[k] = 1 }
        }
        return view[k] == 1
    }

    var facts: [TaskFact] = []
    for k in 0..<n {
        let p = parentAt[k]
        let t = tasks[k]
        let s = t.status
        if isClosedStatus(s) {
            let upClosed = p >= 0 && isClosedStatus(tasks[p].status)
            let under = p >= 0 && (upClosed || isIn(p))
            facts.append(TaskFact(id: t.id, parent: under ? tasks[p].id : nil, status: s, task: t))
        } else if isIn(k) {
            let open: PbTaskStatus = t.isNote ? .note : .todo
            facts.append(TaskFact(id: t.id, parent: p >= 0 && isIn(p) ? tasks[p].id : nil, status: open, task: t))
        }
    }
    return facts
}

/// The empty id set (no allocation).
let noIds: Set<String> = []

/// The ids of the list's tasks that are on the calendar, for "hide scheduled". Trashed and done tasks are in it (the
/// sections only ask about their facts).
public func scheduledIds(_ r: any PlannerReader, _ listId: String) -> Set<String> {
    var ids: Set<String>?
    for t in r.tasksIn(listId) where t.isScheduled {
        if ids == nil { ids = [] }
        ids?.insert(t.id)
    }
    return ids ?? noIds
}

private let walkCap = 11

/// Whether the lists panel hides a live task while "hide scheduled" is on: the one-task form of `hiddenIds`, read from
/// the store (no lingering: a linger is a few frames). A note is never hidden, and a note child keeps a scheduled parent
/// only through an open to-do descendant it keeps. The walk is capped at the deepest tree plus one, so a transient
/// cycle in the parent links ends.
public func hiddenInSidebar(_ r: any PlannerReader, _ t: PbTask, level: Int = 0) -> Bool {
    if !t.isScheduled || level > walkCap { return false }
    return !keptBelow(r, t.id, level)
}

/// Whether a live child of `id` keeps it in the sidebar: a shown to-do child, or a note child that a kept descendant
/// keeps.
private func keptBelow(_ r: any PlannerReader, _ id: String, _ level: Int) -> Bool {
    if level > walkCap { return true } // the cap: an unknown tree is shown
    for c in r.childrenOf(id) where !c.hasDeletedAt {
        let kept = switch c.status {
        case .todo: !hiddenInSidebar(r, c, level: level + 1)
        case .note: keptBelow(r, c.id, level + 1)
        default: false
        }
        if kept { return true }
    }
    return false
}

/// The open tasks the sidebar lists, as a filter over siblings: with a row (to do, or a note), and not hidden by "hide
/// scheduled" (`hide`) nor, with `hideNotes`, under a note, so an index or a step counts rows the user sees. `except`
/// stays in (the task a command acts on, shown or not).
public func shownOpen(
    _ r: any PlannerReader,
    _ hide: Bool,
    except: String? = nil,
    hideNotes: Bool = false
) -> (PbTask) -> Bool {
    { t in
        (t.status == .todo || t.status == .note)
            && (t.id == except || ((!hide || !hiddenInSidebar(r, t)) && !(hideNotes && underNote(r, t))))
    }
}

/// Whether "hide notes" hides a task: it is a note or under one. The walk up is capped at the deepest tree plus one, so
/// a transient cycle in the parent links ends.
public func underNote(_ r: any PlannerReader, _ task: PbTask?) -> Bool {
    var t = task
    var level = 0
    let tasks = r.tasks
    while let c = t, level <= walkCap {
        if c.status == .note { return true }
        t = c.parentTaskID.isEmpty ? nil : tasks[c.parentTaskID]
        level += 1
    }
    return false
}

/// The facts without the notes and everything under them ("hide notes").
public func withoutNotes(_ r: any PlannerReader, _ facts: [TaskFact]) -> [TaskFact] { facts.filter { !underNote(r, $0.task) } }

/// Children by parent id, in fact order; nil when the list has no subtask.
func childrenOf(_ facts: [TaskFact]) -> [String: [TaskFact]]? {
    var children: [String: [TaskFact]]?
    for f in facts {
        guard let parent = f.parent else { continue }
        if children == nil { children = [:] }
        children?[parent, default: []].append(f)
    }
    return children
}

/// The shown tasks the "hide scheduled" filter hides: scheduled ones with no kept shown child. "Shown" is what the
/// sections show (to do, or closed and lingering: a lingering task counts as the open task it was); the walk goes from
/// the top-level tasks down like the sections do, and a kept descendant keeps every ancestor (the tree stays whole), so
/// a scheduled task whose whole open subtree is scheduled is hidden with it. A note is never hidden: shown where its
/// parent is, a top-level one always; it keeps its parent only through a kept descendant of its own (a note child alone
/// does not keep a scheduled parent). `scheduled` is `scheduledIds` (empty = no filter). Every mode asks the same, so a
/// task is hidden or shown alike in all three groupings.
func hiddenIds(
    _ facts: [TaskFact],
    _ lingering: Set<String>,
    _ scheduled: Set<String>,
    _ children: [String: [TaskFact]]? = nil
) -> Set<String> {
    if scheduled.isEmpty { return noIds }
    let kids = children ?? childrenOf(facts)
    var hidden = Set<String>()

    // Whether the task, shown, stays in the sidebar. Every shown child is visited (no short-circuit).
    func keep(_ f: TaskFact) -> Bool {
        if f.closed && !lingering.contains(f.id) { return false }
        let note = f.isNote
        // A lingering task keeps its place though dated: a completion moves it to today (owner 2026-12-11).
        var kept = !note && (!scheduled.contains(f.id) || lingering.contains(f.id))
        if let under = kids?[f.id] { for k in under where keep(k) { kept = true } }
        if !kept && !note { hidden.insert(f.id) }
        return kept
    }
    for f in facts where f.parent == nil { _ = keep(f) }
    return hidden
}
