// Port of apps/android/commands/src/main/kotlin/com/todopia/commands/TaskPlaceCommands.kt
// web/src/lib/commands/defs/task.ts: task.move (moveStep, moveTasks), task.moveUp / task.moveDown (orderStep,
// orderParts; the list order: the web's header-bar path of a calendar selection is `task.headerMove` here),
// task.indent, task.outdent (over TPModel's `Placement/`) and task.pickList (its
// picker is the UI's).
import TPModel
import TPProto

public enum TaskPlaceCommands {
    /// The step that moves `t` under `parentId` of `listId` to open position `index` (M2c R1: `index` counts the shown
    /// open siblings without it, and under a parent the closed subtasks shown (`placeable`); the key's neighbours are
    /// the live rows, open or done, around that point): right before the task found there, or to the end. Already in
    /// its place (same list, same parent, same neighbours): nothing.
    static func moveStep(
        _ ctx: CommandContext,
        _ t: PbTask,
        listId: String,
        parentId: String?,
        index: Int
    ) throws -> [PbMutation] {
        let siblings = siblingsOf(ctx.reader, listId, parentId)
        let others = siblings.filter { $0.id != t.id }
        let counted = others.filter(ctx.placeable(parentId))
        let before = counted.indices.contains(index) ? counted[index].id : nil
        let at = before.flatMap { b in others.firstIndex { $0.id == b } } ?? others.count
        let here = t.listID == listId && (t.parentTaskID.isEmpty ? nil : t.parentTaskID) == parentId
            && siblings.firstIndex { $0.id == t.id } == at
        if here { return [] }
        return try placeTask(ctx.reader, t, listId: listId, parentId: parentId, siblings: siblings, at: at)
    }

    /// The task when it may go there (`canNest`: depth at most 10, no cycle, a live parent in that list, A6).
    private static func moving(_ ctx: CommandContext, _ a: TaskMove) -> PbTask? {
        guard let t = ctx.liveTask(a.id), a.index >= 0,
              canNest(ctx.reader, a.id, newParentId: a.parentId, listId: a.listId) else { return nil }
        return t
    }

    public static let move = Command<TaskMove>(
        "task.move",
        "Move task",
        available: { ctx, a in moving(ctx, a) != nil }
    ) { ctx, a in
        guard let t = moving(ctx, a) else { return nil }
        return stepOf(try moveStep(ctx, t, listId: a.listId, parentId: a.parentId, index: a.index))
    }

    private struct Order {
        let t: PbTask
        let parentId: String?
        let index: Int
    }

    /// An open task and its position among its shown siblings (`placeable`: under a parent, the closed subtasks shown
    /// count) after a step of `by`; nil past either end.
    private static func orderStep(_ ctx: CommandContext, _ id: String, _ by: Int) -> Order? {
        guard let t = ctx.liveTask(id), t.isOpen else { return nil }
        let parentId = t.parentTaskID.isEmpty ? nil : t.parentTaskID
        let open = siblingsOf(ctx.reader, t.listID, parentId).filter(ctx.placeable(parentId, except: id))
        let index = (open.firstIndex { $0.id == id } ?? -1) + by
        return index >= 0 && index < open.count ? Order(t: t, parentId: parentId, index: index) : nil
    }

    /// One press: the step `task.move` would write for that position (a rebalance included, ADR 0006). Coalesced per
    /// task (ADR 0008): a run of presses is one undo step; a press that rebalances touches other tasks, so it falls
    /// outside the entry's footprint and is its own step.
    private static func order(_ id: String, _ title: String, _ by: Int) -> Command<TaskRef> {
        Command<TaskRef>(id, title, available: { ctx, a in orderStep(ctx, a.id, by) != nil }) { ctx, a in
            guard let s = orderStep(ctx, a.id, by) else { return nil }
            return stepOf(
                try moveStep(ctx, s.t, listId: s.t.listID, parentId: s.parentId, index: s.index),
                coalesce: "order:\(a.id)"
            )
        }
    }

    public static let moveUp = order("task.moveUp", "Move up", -1)

    public static let moveDown = order("task.moveDown", "Move down", 1)

    /// Make subtask: the end of the previous open sibling's children. On the Tasks screen it nests under the previous
    /// sibling shown there (scheduled siblings it hides are skipped); elsewhere (the editor's subtask list) under any
    /// open one.
    public static let indent = Command<TaskIndent>("task.indent", "Make subtask") { ctx, a in
        let visible: (PbTask) -> Bool = a.inSidebar ? ctx.shown(except: a.id) : { $0.isOpen }
        return stepOf(try indentMutations(ctx.reader, a.id, visible: visible))
    }

    /// Move out: right after its parent among the parent's siblings.
    public static let outdent = Command<TaskRef>("task.outdent", "Move out") { ctx, a in
        stepOf(try outdentMutations(ctx.reader, a.id))
    }

    /// "Move to list…": the UI picks a list (`.pickList`), then runs `task.move` to its top level at `TaskMove.end`.
    public static let pickList = Command<TaskRef>("task.pickList", "Move to list…") { ctx, a in
        ctx.liveTask(a.id).map { .effect(.pickList(id: $0.id)) }
    }
}
