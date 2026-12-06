// Port of apps/android/model/src/main/kotlin/com/todopia/model/placement/Placement.kt
// placeTask (web/src/lib/commands/defs/task.ts), siblingsOf (model/task.ts), indentTarget and outdentTarget
// (defs/task.ts): where a task goes in the tree and the mutations of putting it there.
public import TPProto

/// The live siblings in order: the children of `parentId`, or the list's top-level tasks (nil).
public func siblingsOf(_ r: any PlannerReader, _ listId: String, _ parentId: String?) -> [PbTask] {
    guard let parentId else { return liveTopLevel(r.tasksIn(listId)) }
    return liveChildren(r.childrenOf(parentId))
}

/// The step that puts `t` under `parentId` (nil = top level) of `listId` at position `at` of `siblings` without it
/// (ADR 0006: a rebalance rewrites the changed live siblings in the same step). A done parent chain above the new
/// parent is reopened (an open child of a done parent is a state the UI avoids), and a task that changes list takes its
/// live subtree along locally: the server cascades it, the optimistic view only applies what is sent. `r` is what it
/// reads: the store, or a set step's projection. Throws when a sibling's stored sort key is not a valid key.
public func placeTask(
    _ r: any PlannerReader,
    _ t: PbTask,
    listId: String,
    parentId: String?,
    siblings: [PbTask],
    at: Int
) throws -> [PbMutation] {
    let drop = try keyForDrop(siblings.map { Keyed($0.id, $0.sortKey) }, movedId: t.id, index: at)
    var out = [moveTask(t, listId: listId, parentTaskId: parentId, sortKey: drop.sortKey)]
    if case let .rebalance(_, changed) = drop {
        var byId: [String: PbTask] = [:]
        for s in siblings { byId[s.id] = s }
        for c in changed {
            guard let s = byId[c.id] else { continue }
            out.append(moveTask(
                s, listId: s.listID, parentTaskId: s.parentTaskID.isEmpty ? nil : s.parentTaskID, sortKey: c.sortKey
            ))
        }
    }
    // Only an unfinished task reopens the chain above it: a closed task under a closed parent is consistent, and so is
    // a note (it reopens nothing; `reopenUnderTask`). Under a parent that is (or reopens as) backlog, it goes into the
    // backlog with its subtree.
    if !t.isClosed {
        let up = reopenUnderTask(r, t, parentId)
        out += up.mutations
        if up.status == .backlog && t.status != .backlog { out += toBacklog(r, t) }
    }
    if t.listID != listId { out += subtreeListMoves(r, t.id, listId) }
    return out
}

private func liveTask(_ r: any PlannerReader, _ id: String) -> PbTask? {
    guard let t = r.tasks[id], !t.hasDeletedAt else { return nil }
    return t
}

/// The previous open sibling `into` that `t` may become a subtask of.
public struct IndentTarget: Sendable {
    public let t: PbTask
    public let into: PbTask
}

/// The previous sibling of a task that it may become a subtask of, if the tree rules allow it; nil for a trashed or
/// backlog task (the order commands assume open = to-do). `visible` picks the siblings the user sees: in the sidebar
/// (the task selected there) one that it shows, skipping scheduled siblings it hides; elsewhere (the editor's subtask
/// list shows every subtask) any open one.
public func indentTarget(
    _ r: any PlannerReader,
    _ id: String,
    visible: (PbTask) -> Bool = { $0.isOpen }
) -> IndentTarget? {
    guard let t = liveTask(r, id), !t.isBacklog else { return nil }
    let siblings = siblingsOf(r, t.listID, t.parentTaskID.isEmpty ? nil : t.parentTaskID)
    let i = siblings.firstIndex { $0.id == id } ?? 0
    guard let into = siblings[..<i].reversed().first(where: visible),
          canNest(r, id, newParentId: into.id, listId: into.listID)
    else { return nil }
    return IndentTarget(t: t, into: into)
}

/// Make subtask: at the end of the new parent's children (done and open alike). Nil when there is no target.
public func indentMutations(
    _ r: any PlannerReader,
    _ id: String,
    visible: (PbTask) -> Bool = { $0.isOpen }
) throws -> [PbMutation]? {
    guard let target = indentTarget(r, id, visible: visible) else { return nil }
    let siblings = siblingsOf(r, target.into.listID, target.into.id)
    return try placeTask(
        r, target.t, listId: target.into.listID, parentId: target.into.id, siblings: siblings, at: siblings.count
    )
}

/// Where a subtask goes when it moves out: right after its `parent` among the parent's `siblings` under `grand`.
public struct OutdentTarget: Sendable {
    public let t: PbTask
    public let parent: PbTask
    public let grand: String?
    public let siblings: [PbTask]
}

public func outdentTarget(_ r: any PlannerReader, _ id: String) -> OutdentTarget? {
    guard let t = liveTask(r, id), !t.parentTaskID.isEmpty, let parent = liveTask(r, t.parentTaskID), !t.isBacklog else {
        return nil
    }
    let grand = parent.parentTaskID.isEmpty ? nil : parent.parentTaskID
    let siblings = siblingsOf(r, parent.listID, grand)
    guard siblings.contains(where: { $0.id == parent.id }), canNest(r, id, newParentId: grand, listId: parent.listID) else {
        return nil
    }
    return OutdentTarget(t: t, parent: parent, grand: grand, siblings: siblings)
}

/// Move out: one step after its parent. Nil when there is no target.
public func outdentMutations(_ r: any PlannerReader, _ id: String) throws -> [PbMutation]? {
    guard let target = outdentTarget(r, id) else { return nil }
    let at = (target.siblings.firstIndex { $0.id == target.parent.id } ?? -1) + 1
    return try placeTask(r, target.t, listId: target.parent.listID, parentId: target.grand, siblings: target.siblings, at: at)
}
