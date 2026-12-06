// Port of apps/android/model/src/main/kotlin/com/todopia/model/subtasks/Subtasks.kt
// web/src/lib/model/subtasks.ts (subtask completion rules, M2c §2, §5.1), pure over the reader. They only compute the
// mutations; the commands put them in one undo step. The reader includes trashed rows, so every walk skips them (and
// never writes one). "Open" is a task with a row (to do or a note) wherever rows are shown or ordered; the sweeps here
// (`closeTree`, the reopen guards) use "not closed" (done or won't do), so a closed subtask keeps its own closed status.
// A note subtask follows its parent and keeps being a note: no sweep writes its status. Under a backlog parent the
// backlog's rule applies (`Backlog`): its open children are the not-closed ones, and a task reopened there reopens as
// backlog.
public import TPProto

/// The task's mutation to the closed `status` plus one for every open (to-do, backlog) live descendant, parents before
/// children. A trashed task's subtree is skipped; a closed task's is not (an open child of a closed parent can arrive
/// from another device). A closed descendant keeps its own status (completing a parent leaves a won't-do subtask won't
/// do); a note descendant is skipped (it stays a note); the open subtasks of either close.
public func closeTree(_ r: any PlannerReader, _ t: PbTask, _ status: PbTaskStatus) -> [PbMutation] {
    var out = [closeTask(t, status)]
    var seen: Set<String> = [t.id]
    func walk(_ id: String) {
        for c in r.childrenOf(id) where !c.hasDeletedAt && seen.insert(c.id).inserted {
            if c.status == .todo || c.status == .backlog { out.append(closeTask(c, status)) }
            walk(c.id)
        }
    }
    walk(t.id)
    return out
}

/// The UPDATE that reopens a task as `status`: to-do (status only), or backlog (`intoBacklog`, the date cleared).
private func reopen(_ t: PbTask, _ status: PbTaskStatus) -> PbMutation {
    status == .todo ? setDone(t, false) : intoBacklog(t)
}

private struct Up {
    let out: [PbMutation]
    let parent: PbTask?
}

/// The reopen of the parent chain: one UPDATE for the parent and every ancestor above it that is closed (done or won't
/// do), nearest first, and the parent as it is once they apply (its status). Each reopened task takes `openStatusUnder`
/// its own parent as it will be, so a closed chain under a backlog ancestor reopens as backlog throughout, under
/// anything else as to-do; `backlog` reopens the run of undated closed ancestors right above the task as backlog (a
/// reopen in the backlog panel); from the first open or dated ancestor up the usual rule applies, so a date is kept. The
/// walk goes past open ancestors.
private func reopenUp(_ r: any PlannerReader, _ parentId: String?, backlog: Bool = false) -> Up {
    let tasks = r.tasks
    var chain: [PbTask] = [] // nearest first
    var seen = Set<String>()
    var cur = parentId.flatMap { tasks[$0] }
    while let c = cur, seen.insert(c.id).inserted {
        chain.append(c)
        cur = c.parentTaskID.isEmpty ? nil : tasks[c.parentTaskID]
    }
    // `backlog` forces only the undated closed run right above the task (chain[0 ..< forced]); from the first open or
    // dated ancestor up the usual rule (a dated one keeps its day).
    func reopens(_ t: PbTask) -> Bool { !t.hasDeletedAt && t.isClosed }
    let stop = chain.firstIndex { !reopens($0) || $0.isScheduled }
    let forced = !backlog ? 0 : (stop ?? chain.count)
    // From the top down, so each task knows its parent as it will be after the reopen.
    var out: [PbMutation] = []
    var above: PbTask?
    for i in chain.indices.reversed() {
        let c = chain[i]
        if reopens(c) {
            let status = i < forced ? PbTaskStatus.backlog : openStatusUnder(above)
            out.append(reopen(c, status))
            var stand = PbTask()
            stand.status = status
            above = stand
        } else {
            above = c
        }
    }
    out.reverse()
    return Up(out: out, parent: above)
}

/// The mutations of `reopenUnder` and the status the child takes.
public struct ReopenUnder: Sendable {
    public let mutations: [PbMutation]
    public let status: PbTaskStatus

    public init(mutations: [PbMutation], status: PbTaskStatus) {
        self.mutations = mutations
        self.status = status
    }
}

/// The reopen mutations for a parent and every ancestor above it that is closed (none for an open chain or no parent),
/// nearest first, plus the status an open child of `parentId` takes once they apply (`openStatusUnder` the parent as it
/// will be; to-do without a parent): a new or moved child under a closed parent whose grandparent is backlog is backlog
/// too.
public func reopenUnder(_ r: any PlannerReader, _ parentId: String?) -> ReopenUnder {
    let up = reopenUp(r, parentId)
    return ReopenUnder(mutations: up.out, status: openStatusUnder(up.parent))
}

/// `reopenUnder` for the task that lands under `parentId`: a note reopens nothing (a note under a closed parent is a
/// valid state) and takes the status answer of the parent as it is; any other task reopens the closed chain above it.
public func reopenUnderTask(_ r: any PlannerReader, _ t: PbTask, _ parentId: String?) -> ReopenUnder {
    if t.isNote { return ReopenUnder(mutations: [], status: openStatusUnder(parentId.flatMap { r.tasks[$0] })) }
    return reopenUnder(r, parentId)
}

/// The task's reopen mutation (backlog under a backlog parent, `openStatusUnder`) plus one for every closed ancestor,
/// nearest first. `backlog` (unchecking in the backlog panel keeps the task there; the caller passes it for an undated
/// task only) reopens the run of undated closed ancestors right above it as backlog, and the task as backlog unless its
/// parent, as it will be, is an open to-do task (then to-do); from the first open or dated ancestor up the usual rule.
public func reopenChain(_ r: any PlannerReader, _ t: PbTask, backlog: Bool = false) -> [PbMutation] {
    let up = reopenUp(r, t.parentTaskID.isEmpty ? nil : t.parentTaskID, backlog: backlog)
    let status = backlog && up.parent?.status != .todo ? PbTaskStatus.backlog : openStatusUnder(up.parent)
    return [reopen(t, status)] + up.out
}

/// One `list_id` UPDATE per live descendant of the task whose list is not `listId`, parents first. The server cascades a
/// parent's list move to its live subtasks; the optimistic view only applies the parent's own mutation, so the commands
/// that move a task to another list append these in the same step to keep the local view right (also offline).
public func subtreeListMoves(_ r: any PlannerReader, _ id: String, _ listId: String) -> [PbMutation] {
    var out: [PbMutation] = []
    var seen: Set<String> = [id]
    func walk(_ parent: String) {
        for c in r.childrenOf(parent) where !c.hasDeletedAt && seen.insert(c.id).inserted {
            if c.listID != listId { out.append(setTaskList(c, listId)) }
            walk(c.id)
        }
    }
    walk(id)
    return out
}

/// The ids with every task that has an ancestor among `covers` (default: the ids themselves) left out (a selected
/// task's subtree is acted on as a whole), input order kept, each id once. An id the store does not know stays (nothing
/// says it hangs under another).
public func topmost(_ r: any PlannerReader, _ ids: [String], covers: Set<String>? = nil) -> [String] {
    let covers = covers ?? Set(ids)
    let tasks = r.tasks
    var out: [String] = []
    var once = Set<String>()
    for id in ids where once.insert(id).inserted {
        var seen: Set<String> = [id]
        var covered = false
        var p = tasks[id]?.parentTaskID ?? ""
        while !p.isEmpty, !seen.contains(p) {
            if covers.contains(p) {
                covered = true
                break
            }
            seen.insert(p)
            p = tasks[p]?.parentTaskID ?? ""
        }
        if !covered { out.append(id) }
    }
    return out
}
