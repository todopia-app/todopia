// Port of web/src/lib/commands/defs/task.ts: task.move (moveStep, moveTasks), task.moveUp / task.moveDown (orderStep,
// orderParts; the list order: the web's header-bar path of a calendar selection is `task.headerMove` here),
// task.indent, task.outdent (over `model/placement`) and task.pickList (its picker is the UI's).
package com.todopia.appmands

import com.todopia.model.placement.indentMutations
import com.todopia.model.placement.outdentMutations
import com.todopia.model.placement.placeTask
import com.todopia.model.placement.siblingsOf
import com.todopia.model.task.canNest
import com.todopia.model.task.isOpen
import todopia.sync.v1.Mutation
import todopia.sync.v1.Task

object TaskPlaceCommands {
    /**
     * The step that moves [t] under [parentId] of [listId] to open position [index] (M2c R1: [index] counts the shown
     * open siblings without it, and under a parent the closed subtasks shown ([placeable]); the key's neighbours are
     * the live rows, open or done, around that point): right before the task found there, or to the end. Already in
     * its place (same list, same parent, same neighbours): nothing.
     */
    internal fun moveStep(ctx: CommandContext, t: Task, listId: String, parentId: String?, index: Int): List<Mutation> {
        val before = siblingsOf(ctx.reader, listId, parentId)
            .filter { it.id != t.id }
            .filter(ctx.placeable(parentId))
            .getOrNull(index)?.id
        val siblings = siblingsOf(ctx.reader, listId, parentId)
        val others = siblings.filter { it.id != t.id }
        val at = if (before == null) others.size else others.indexOfFirst { it.id == before }
        val here = t.list_id == listId && t.parent_task_id.ifEmpty { null } == parentId &&
            siblings.indexOfFirst { it.id == t.id } == at
        return if (here) emptyList() else placeTask(ctx.reader, t, listId, parentId, siblings, at)
    }

    /** The task when it may go there (`canNest`: depth at most 10, no cycle, a live parent in that list, A6). */
    private fun moving(ctx: CommandContext, a: TaskMove): Task? =
        ctx.liveTask(a.id)?.takeIf { a.index >= 0 && canNest(ctx.reader, a.id, a.parentId, a.listId) }

    val move = Command<TaskMove>(
        id = "task.move",
        title = "Move task",
        available = { ctx, a -> moving(ctx, a) != null }
    ) { ctx, a ->
        moving(ctx, a)?.let { stepOf(moveStep(ctx, it, a.listId, a.parentId, a.index)) }
    }

    private class Order(val t: Task, val parentId: String?, val index: Int)

    /**
     * An open task and its position among its shown siblings ([placeable]: under a parent, the closed subtasks shown
     * count) after a step of [by]; null past either end.
     */
    private fun orderStep(ctx: CommandContext, id: String, by: Int): Order? {
        val t = ctx.liveTask(id)?.takeIf { it.isOpen } ?: return null
        val parentId = t.parent_task_id.ifEmpty { null }
        val open = siblingsOf(ctx.reader, t.list_id, parentId).filter(ctx.placeable(parentId, id))
        val index = open.indexOfFirst { it.id == id } + by
        return if (index >= 0 && index < open.size) Order(t, parentId, index) else null
    }

    /**
     * One press: the step `task.move` would write for that position (a rebalance included, ADR 0006). Coalesced per
     * task (ADR 0008): a run of presses is one undo step; a press that rebalances touches other tasks, so it falls
     * outside the entry's footprint and is its own step.
     */
    private fun order(id: String, title: String, by: Int) = Command<TaskRef>(
        id = id,
        title = title,
        available = { ctx, a -> orderStep(ctx, a.id, by) != null }
    ) { ctx, a ->
        orderStep(ctx, a.id, by)?.let { s ->
            stepOf(moveStep(ctx, s.t, s.t.list_id, s.parentId, s.index), coalesce = "order:${a.id}")
        }
    }

    val moveUp = order("task.moveUp", "Move up", -1)

    val moveDown = order("task.moveDown", "Move down", 1)

    /**
     * Make subtask: the end of the previous open sibling's children. In the sidebar it nests under the previous sibling
     * shown there (scheduled siblings it hides are skipped); elsewhere (the editor's subtask list) under any open one.
     */
    val indent = Command<TaskIndent>("task.indent", "Make subtask") { ctx, a ->
        val visible = if (a.inSidebar) ctx.shown(a.id) else { t: Task -> t.isOpen }
        stepOf(indentMutations(ctx.reader, a.id, visible))
    }

    /** Move out: right after its parent among the parent's siblings. */
    val outdent = Command<TaskRef>("task.outdent", "Move out") { ctx, a -> stepOf(outdentMutations(ctx.reader, a.id)) }

    /** "Move to list…": the UI picks a list ([PickList]), then runs `task.move` to its top level at [TaskMove.END]. */
    val pickList = Command<TaskRef>("task.pickList", "Move to list…") { ctx, a ->
        ctx.liveTask(a.id)?.let { CommandResult.Effect(PickList(it.id)) }
    }
}
