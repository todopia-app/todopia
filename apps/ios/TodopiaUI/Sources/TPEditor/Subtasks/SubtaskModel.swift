// Port of apps/android/feature/editor/src/main/kotlin/com/todopia/feature/editor/subtasks/SubtaskModel.kt
// (web/src/lib/model/subtask-list.ts openChildren / doneChildren, subtask-drop.ts resolveSubtaskDrop): the editor's
// subtask list. Closed means done or won't do.
import TPModel
import TPProto

/// The live children of a task that are open, in order: with a row (to do, or a note), or, under a backlog parent, not
/// closed (its backlog subtasks, the tolerated to-do ones and its notes).
func openChildren(_ r: any PlannerReader, _ id: String) -> [PbTask] {
    let backlogParent = r.tasks[id]?.status == .backlog
    return r.childrenOf(id).filter { !$0.hasDeletedAt && (backlogParent ? !$0.isClosed : $0.isOpen) }
}

/// The live closed children of a task (done and won't do), in order.
func doneChildren(_ r: any PlannerReader, _ id: String) -> [PbTask] {
    r.childrenOf(id).filter { !$0.hasDeletedAt && $0.isClosed }
}

/// "1/3": the heading's progress counts tasks only (a note is never done, a won't-do subtask is in neither number).
nonisolated struct SubtaskProgress: Hashable, Sendable {
    let done: Int
    let total: Int
}

nonisolated func subtaskProgress(_ open: [PbTask], _ closed: [PbTask]) -> SubtaskProgress {
    let done = closed.count { !$0.isWontDo }
    return SubtaskProgress(done: done, total: done + open.count { $0.status != .note })
}

/// Where a dragged subtask would land: the open siblings' `index` without it, and the row boundary `slot` a line shows
/// at.
nonisolated struct SubtaskDrop: Hashable, Sendable {
    let index: Int
    let slot: Int
}

/// Where a subtask dragged in the list lands: among its parent's open children only (open rows first, then closed). The
/// slot is the row boundary nearest the pointer (over the closed rows: the end of the open ones); `index` counts the
/// open children without the moved one; its own place is nil. `y` is the distance from the list's top to the dragged
/// row's centre, `rowHeight` one row's height; `openIds` the open rows in order.
nonisolated func resolveSubtaskDrop(_ openIds: [String], _ id: String, y: Double, rowHeight: Double) -> SubtaskDrop? {
    guard let from = openIds.firstIndex(of: id), y >= 0, rowHeight > 0 else { return nil }
    // Kotlin's `Math.round` (half up).
    let slot = min(Int((y / rowHeight + 0.5).rounded(.down)), openIds.count)
    let index = slot - (from < slot ? 1 : 0)
    return index == from ? nil : SubtaskDrop(index: index, slot: slot)
}
