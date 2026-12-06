// The read side the model works on: the visible rows and the engine's secondary indexes.
// Port of the index accessors of web/src/lib/sync/engine.ts (tasksIn, childrenOf, listsIn, tagsOf, taggedWith,
// settingsOf, attachmentsOf, tasksInDays, repeatingTasks, scheduledIn, trashBatches, inBatch).
package com.todopia.model.store

import todopia.sync.v1.Attachment
import todopia.sync.v1.List as PbList
import todopia.sync.v1.Tag
import todopia.sync.v1.Task
import todopia.sync.v1.TaskTag
import todopia.sync.v1.UserSettings

/**
 * The visible state as the model reads it (main thread). Every index returns rows of every state (live, closed,
 * trashed) in sort-key order (then id) unless it says otherwise; callers filter. The app adapts the sync engine to
 * it; tests use [MapPlannerReader].
 */
interface PlannerReader {
    val lists: Map<String, PbList>
    val tasks: Map<String, Task>
    val tags: Map<String, Tag>
    val taskTags: Map<String, TaskTag>
    val attachments: Map<String, Attachment>

    /** The signed-in user's settings row, or null before the first bootstrap. */
    val settings: UserSettings?

    /** Every task whose `list_id` is [listId] (any parent). */
    fun tasksIn(listId: String): List<Task>

    /** The direct subtasks of [taskId]. */
    fun childrenOf(taskId: String): List<Task>

    /** The direct child lists of [parentId]; "" for the top level. */
    fun listsIn(parentId: String): List<PbList>

    /** The links of [taskId]. */
    fun tagsOf(taskId: String): List<TaskTag>

    /** The links to [tagId]. */
    fun taggedWith(tagId: String): List<TaskTag>

    /** The attachments of [taskId]. */
    fun attachmentsOf(taskId: String): List<Attachment>

    /** Tasks with an `rrule` (any state). */
    fun repeatingTasks(): List<Task>

    /** The rows of every kind trashed with [batchId]. */
    fun inBatch(batchId: String): Batch

    /** Every trash batch id, sorted. */
    fun trashBatches(): List<String>

    /** A revision that moves whenever anything visible changes (memoisation key). */
    val revision: Long

    data class Batch(val lists: List<PbList>, val tasks: List<Task>, val tags: List<Tag>)
}
