// Port of apps/android/model/src/main/kotlin/com/todopia/model/backlog/Backlog.kt
// web/src/lib/model/backlog.ts: the backlog's membership rule (an open subtask of a backlog task is in the backlog). A
// client rule (the server does not enforce it): these builders keep it when a task goes in or out with its subtree;
// `createTask` and the reopen builders (`Subtasks`) keep it for a task created or reopened under a backlog parent. Only
// mutations: the commands put them in one undo step. The reader includes trashed rows, so every walk skips them and
// what hangs under them.
public import TPProto

extension PbTask {
    /// A task with a date: going into the backlog clears it (a backlog task has none, `planner.Normalize`).
    @inlinable public var isScheduled: Bool { scheduleKind == .allDay || scheduleKind == .timed }
}

/// The UPDATE that makes `t` backlog whatever its status: `status` alone, or with the six schedule fields cleared for a
/// scheduled task (the server's `Normalize` turns a dated backlog task to-do, so the optimistic view would disagree),
/// the repeat cleared with them for a repeating one and the reminders for one that has any - written explicitly, so undo
/// restores them. The one builder of a backlog entry: `toBacklog`, the reopens of `Subtasks` and `Trash`'s restore use
/// it.
public func intoBacklog(_ t: PbTask) -> PbMutation {
    updateTask(t) { p in
        p.set("status") { $0.status = .backlog }
        if !t.rrule.isEmpty || t.isScheduled { p.schedule(.none) }
        if !t.rrule.isEmpty { p.noRepeat() }
        if !t.reminders.isEmpty { p.set("reminders") { $0.reminders = [] } }
    }
}

/// The task's live descendants, parents before children; a `seen` set against a transient cycle.
func eachDescendant(_ r: any PlannerReader, _ t: PbTask, _ visit: (PbTask) -> Void) {
    var seen: Set<String> = [t.id]
    func walk(_ id: String) {
        for c in r.childrenOf(id) where !c.hasDeletedAt && seen.insert(c.id).inserted {
            visit(c)
            walk(c.id)
        }
    }
    walk(t.id)
}

/// The UPDATEs that put `t` and its live to-do descendants into the backlog, parents first. Empty for a closed (done or
/// won't do) or trashed task; a task already in the backlog gives only its descendants; a closed descendant keeps its
/// status. A note is skipped (it stays a note and travels with the subtree, a child row of its backlog parent); its own
/// to-do subtasks go in.
public func toBacklog(_ r: any PlannerReader, _ t: PbTask) -> [PbMutation] {
    if t.hasDeletedAt || t.isClosed { return [] }
    var out: [PbMutation] = []
    if t.status == .todo { out.append(intoBacklog(t)) }
    eachDescendant(r, t) { c in if c.status == .todo { out.append(intoBacklog(c)) } }
    return out
}

/// The UPDATEs (`status` alone) that turn `t` (when backlog) and its live backlog descendants to-do, parents first; `t`
/// itself is left out with `includeSelf: false` (a date already changes its status, `setSchedule`). Empty for a trashed
/// task.
public func fromBacklog(_ r: any PlannerReader, _ t: PbTask, includeSelf: Bool = true) -> [PbMutation] {
    if t.hasDeletedAt { return [] }
    var out: [PbMutation] = []
    func take(_ c: PbTask) {
        if c.status == .backlog { out.append(updateTask(c) { p in p.set("status") { $0.status = .todo } }) }
    }
    if includeSelf { take(t) }
    eachDescendant(r, t) { take($0) }
    return out
}

/// The status an open task gets under `parent` (backlog under a backlog parent, else to-do).
public func openStatusUnder(_ parent: PbTask?) -> PbTaskStatus { parent?.status == .backlog ? .backlog : .todo }
