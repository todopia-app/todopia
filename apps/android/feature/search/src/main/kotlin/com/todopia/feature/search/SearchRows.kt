// Port of web/src/lib/features/sidebar/results.ts: the rows of an answer and the second line of a result (pure).
package com.todopia.feature.search

import com.todopia.model.schedule.ScheduleLabel
import com.todopia.model.schedule.scheduleLabel
import com.todopia.model.schedule.scheduleOf
import com.todopia.model.search.SearchHit
import com.todopia.model.search.SearchResult
import com.todopia.model.search.Snippet
import com.todopia.model.sidebar.Hue
import com.todopia.model.sidebar.hueOf
import com.todopia.model.store.PlannerReader
import com.todopia.model.task.isClosed
import com.todopia.model.task.isWontDo
import java.time.LocalDate
import java.time.ZoneId
import todopia.sync.v1.Task
import todopia.sync.v1.TaskStatus

/** A row of the results; [key] is unique in one list and stable across answers (the lazy list's key). */
internal sealed interface ResultRow {
    val key: String

    /** A hit whose task the store holds, not trashed. Key `o:<id>` (the open section) or `c:<id>` (Completed). */
    data class Hit(override val key: String, val id: String, val hit: SearchHit) : ResultRow

    /** "Completed (N)": [count] is the answer's `doneTotal`. */
    data class Toggle(val count: Int, val open: Boolean) : ResultRow {
        override val key: String get() = "toggle"
    }

    /** "N more — refine the search": hits past the caps that are not shown. */
    data class More(val count: Int) : ResultRow {
        override val key: String get() = "more"
    }
}

/**
 * The rows of an answer: the open hits, then "Completed (N)" when any closed task matches, then the closed hits when it
 * is open, then a footer when a shown section is capped. A hit whose task is not [live] (gone or trashed by now) is
 * skipped.
 */
internal fun resultRows(r: SearchResult, doneOpen: Boolean, live: (String) -> Boolean): List<ResultRow> {
    val rows = ArrayList<ResultRow>()
    for (hit in r.open) if (live(hit.id)) rows += ResultRow.Hit("o:${hit.id}", hit.id, hit)
    var more = r.openTotal - r.open.size
    if (r.doneTotal > 0) {
        rows += ResultRow.Toggle(r.doneTotal, doneOpen)
        if (doneOpen) {
            for (hit in r.done) if (live(hit.id)) rows += ResultRow.Hit("c:${hit.id}", hit.id, hit)
            if (r.done.isNotEmpty()) more += r.doneTotal - r.done.size
        }
    }
    if (more > 0) rows += ResultRow.More(more)
    return rows
}

/** A closed task's closing day, for the meta of a result without a schedule ("Done 3 Mar 2025"). */
internal data class ClosedOn(val wontDo: Boolean, val day: LocalDate)

/**
 * A result's second line as data (the text is the screen's, in the user's language): the list's hue first. A
 * description-only hit shows its [snippet]; any other shows the list's name, the schedule or the closing day, and "in
 * <parent>" for a subtask whose parent the store holds ([parentTitle] may be blank: the screen says "Untitled task"). A backlog task's
 * line starts with the "Backlog" mark either way.
 */
internal data class ResultMeta(
    val hue: Hue,
    val backlog: Boolean,
    val snippet: Snippet? = null,
    val listName: String? = null,
    val schedule: ScheduleLabel? = null,
    val closedOn: ClosedOn? = null,
    val parentTitle: String? = null
)

internal fun resultMeta(t: Task, hit: SearchHit, reader: PlannerReader, zone: ZoneId, today: LocalDate): ResultMeta {
    val list = reader.lists[t.list_id]?.takeIf { it.deleted_at == null }
    val hue = hueOf(list?.color.orEmpty())
    val backlog = t.status == TaskStatus.TASK_STATUS_BACKLOG
    val snippet = hit.snippet
    if (!hit.inTitle && snippet != null) return ResultMeta(hue, backlog, snippet = snippet)
    val schedule = scheduleLabel(scheduleOf(t), zone, today)
    val closedAt = t.completed_at
    val closedOn = if (schedule == null && t.isClosed && closedAt != null) {
        ClosedOn(t.isWontDo, closedAt.atZone(zone).toLocalDate())
    } else {
        null
    }
    val parent = if (t.parent_task_id.isEmpty()) {
        null
    } else {
        reader.tasks[t.parent_task_id]?.takeIf {
            it.deleted_at ==
                null
        }
    }
    return ResultMeta(
        hue = hue,
        backlog = backlog,
        listName = list?.name,
        schedule = schedule,
        closedOn = closedOn,
        parentTitle = parent?.title
    )
}
