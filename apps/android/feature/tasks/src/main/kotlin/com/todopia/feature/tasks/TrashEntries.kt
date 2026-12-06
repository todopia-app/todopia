// Port of web/src/lib/features/trash/entries.ts: the trash's entries (M5a spec §7.1, A19, A20, A35), pure over the batch
// index and a clock. The texts (titles, day labels) are the screen's, in the user's language; this holds their data.
package com.todopia.feature.tasks

import com.todopia.model.store.PlannerReader
import com.todopia.model.task.isNote
import com.todopia.model.task.isWontDo
import com.todopia.model.trash.Container
import com.todopia.model.trash.TrashKind
import com.todopia.model.trash.TrashRoot
import com.todopia.model.trash.batchInfo
import com.todopia.model.trash.rootName
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min

/** The server purges a batch this many days after its deletion (the worker's `trash-purge`). */
internal const val TRASH_DAYS = 30

private const val DAY_MS = 86_400_000L

/** The trashed container of a nested entry (A20): its name is "" when untitled. */
internal data class BlockedBy(val isList: Boolean, val name: String)

/**
 * One batch of the trash. [name] is the root's stored name or title ("" = untitled); [subLists] and [subTasks] count what
 * went with the root as the title names them (a list: its sublists and its tasks; a task: its subtasks; a tag: none).
 * [blockedBy] is set when the entry is nested in a trashed container: Restore is unavailable. [daysAgo] and [daysLeft]
 * are whole days on the clock the entries were built with.
 */
internal data class TrashEntry(
    val root: TrashRoot,
    val name: String,
    val subLists: Int,
    val subTasks: Int,
    val deletedAt: Long,
    val daysAgo: Int,
    val daysLeft: Int,
    val blockedBy: BlockedBy?,
    val note: Boolean,
    val wontDo: Boolean
)

/** Whole days left before the purge: `ceil((deletedAt + 30 d - now) / 1 d)`, within 0 ... 30. */
internal fun daysLeft(deletedAtMs: Long, nowMs: Long): Int =
    min(TRASH_DAYS, max(0, ceil((deletedAtMs + TRASH_DAYS * DAY_MS - nowMs).toDouble() / DAY_MS).toInt()))

/**
 * One entry per batch with a single root whose container is not missing (a batch being purged is hidden), newest
 * deletion first (ties by batch id, newest first too: UUIDv7 ids sort by time).
 */
internal fun trashEntries(r: PlannerReader, nowMs: Long): List<TrashEntry> {
    val out = ArrayList<TrashEntry>()
    for (batch in r.trashBatches()) {
        val info = batchInfo(r, batch)
        val root = info.root ?: continue
        if (info.container == Container.MISSING) continue
        val blockedBy = if (info.container == Container.TRASHED) info.containerId?.let { blockedBy(r, it) } else null
        val task = if (root.kind == TrashKind.TASK) r.tasks[root.id] else null
        val lists = info.rows.lists.size
        val tasks = info.rows.tasks.size
        out += TrashEntry(
            root = root,
            name = rootName(r, root),
            subLists = if (root.kind == TrashKind.LIST && lists > 1) lists - 1 else 0,
            subTasks = when (root.kind) {
                TrashKind.LIST -> tasks
                TrashKind.TASK -> if (tasks > 1) tasks - 1 else 0
                TrashKind.TAG -> 0
            },
            deletedAt = info.deletedAt,
            daysAgo = max(0, floor((nowMs - info.deletedAt).toDouble() / DAY_MS).toInt()),
            daysLeft = daysLeft(info.deletedAt, nowMs),
            blockedBy = blockedBy,
            note = task?.isNote == true,
            wontDo = task?.isWontDo == true
        )
    }
    return out.sortedWith(compareByDescending<TrashEntry> { it.deletedAt }.thenByDescending { it.root.batch })
}

private fun blockedBy(r: PlannerReader, containerId: String): BlockedBy {
    val list = r.lists[containerId]
    return if (list != null) BlockedBy(true, list.name) else BlockedBy(false, r.tasks[containerId]?.title.orEmpty())
}
