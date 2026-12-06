// Port of web/src/lib/model/sidebar.ts (SidebarRowsOptions, listTreeOrder, assembleRows, sidebarRows)
package com.todopia.model.sidebar

import com.todopia.model.store.PlannerReader
import java.time.Instant
import java.util.Locale

// The sidebar's flat row list (M2b spec §4.1). Drop maths, windowed rendering and keyboard navigation all work on this
// one list. It is built from per-section functions (`listSection`, `priorityBuckets`, `tagBuckets`) that read one
// list's tasks, plus an assembly that walks the tree and applies the view state (collapsed, done open, draft). The
// reads include trashed rows, so every read filters `deleted_at`. M2c §5.2 adds the subtask tree (List mode) and Tag
// mode; M5a §4.1 the backlog mode: the same sections over other facts, assembled with only the groups that hold rows.

/**
 * What the rows are built from. [collapsed]: list ids and task ids (List mode), priority groups `p0`-`p3` (Priority
 * mode), tag groups `t:<tagId>` / `t:none` (Tag mode); keys of other modes are ignored. [doneOpen]: the lists whose
 * "Completed" is open (List mode). [lingering]: tasks closed moments ago, which keep their place among the open ones.
 * [hideScheduled]: hide the open tasks that are on the calendar (any schedule; Lists mode only: the backlog has no
 * dates, and the "Completed" rows are history); a scheduled task stays when an open, unscheduled descendant (or a
 * lingering one) needs its place in the tree, and counts follow what is listed. [hideCompleted] (the synced
 * `hide_completed`): hide every list's "Completed" block; a lingering task keeps its place. [hideNotes] (the synced
 * `hide_notes`): hide every note with its subtree, in every mode. [hideCompletedSubtasks] (the synced
 * `hide_completed_subtasks`, owner 2026-11-24): hide the closed subtasks under an open parent (List mode; a lingering
 * one keeps its place). The synced preference shows them by default (a parent's progress reads in its subtree); the
 * screens always pass it, so the plain options here hide them, the rows every older test was written for (the web's
 * tests keep that mode the same way). [draft]: an inline input.
 */
data class SidebarOptions(
    val groupBy: GroupBy = GroupBy.LIST,
    val mode: SidebarMode = SidebarMode.LISTS,
    val collapsed: Set<String> = emptySet(),
    val doneOpen: Set<String> = emptySet(),
    val lingering: Set<String> = emptySet(),
    val hideScheduled: Boolean = false,
    val hideCompleted: Boolean = false,
    val hideNotes: Boolean = false,
    val hideCompletedSubtasks: Boolean = true,
    val draft: Draft? = null,
    /** The locale whose collation orders the tag groups. */
    val locale: Locale = Locale.ROOT
)

/** Where [assembleRows] gets the sections from. */
internal interface SectionSource {
    /** The section of the list; null when it does not exist. */
    fun list(id: String): ListSection?

    fun buckets(id: String): PriorityBuckets

    fun tags(id: String): TagBuckets
}

/**
 * The live lists in tree order (Inbox first, then depth-first), as the flat modes walk them. A `seen` set stops a
 * transient cycle in the optimistic view; lists reachable only through a cycle are not listed.
 */
fun listTreeOrder(r: PlannerReader): List<String> {
    val seen = HashSet<String>()
    val order = ArrayList<String>()
    fun visit(id: String) {
        seen += id
        order += id
        for (child in liveLists(r, id)) if (child.id !in seen) visit(child.id)
    }
    inboxId(r)?.let(::visit)
    for (l in liveLists(r, null)) if (l.id !in seen) visit(l.id)
    return order
}

private val PRIORITIES = intArrayOf(3, 2, 1, 0)

/**
 * The row list from sections: Inbox first, then the live lists depth-first with their task trees (List mode); or the
 * four priority groups (Priority mode), or one group per live tag, alphabetical, then "No tags" (Tag mode), each over
 * all live lists in that tree order. In backlog mode a group is emitted only when it has task rows or holds the task
 * draft (a list also when a descendant list does: the ancestors keep the tree, without add rows of their own), and
 * there is no "Completed", list draft or "New list"; empty, it is `[]`.
 */
internal fun assembleRows(r: PlannerReader, o: SidebarOptions, src: SectionSource): List<Row> {
    val backlog = o.mode == SidebarMode.BACKLOG
    val seen = HashSet<String>()
    val inbox = inboxId(r)
    val rows = ArrayList<Row>()
    val draft = o.draft
    val topDraft = (draft as? Draft.NewTask)?.takeIf { it.top }?.target
    val taskDraft = (draft as? Draft.NewTask)?.takeIf { !it.top }?.target
    val listDraft = draft as? Draft.NewList
    val subtaskDraft = (draft as? Draft.NewSubtask)?.parentId

    /** The add row of a group, or its task draft when that is the one open. */
    fun addRow(group: AddTarget, depth: Int, empty: Boolean): Row {
        val key = group.key()
        return if (taskDraft != null && taskDraft == group) {
            TaskDraftRow("n:$key", group, depth)
        } else {
            AddTaskRow("a:$key", group, depth, empty)
        }
    }

    if (o.groupBy == GroupBy.PRIORITY) {
        val all = listTreeOrder(r).map(src::buckets)
        for (priority in PRIORITIES) {
            val key = priorityKey(priority)
            val collapsed = key in o.collapsed
            var openCount = 0
            var count = 0
            for (b in all) {
                openCount += b.open[priority]
                count += b.rows[priority].size
            }
            if (backlog && count == 0 && taskDraft != AddTarget.ByPriority(priority)) continue
            rows += GroupRow("g:$key", Group.ByPriority(priority), collapsed, openCount)
            if (collapsed) continue
            for (b in all) rows += b.rows[priority]
            rows += addRow(AddTarget.ByPriority(priority), 1, openCount == 0)
        }
        return rows
    }

    if (o.groupBy == GroupBy.TAG) {
        class TagGroup(val rows: ArrayList<TaskRow> = ArrayList(), var open: Int = 0)

        val groups: List<String?> = liveTags(r, o.locale).map { it.id } + listOf(null)
        val byGroup = LinkedHashMap<String?, TagGroup>()
        for (g in groups) byGroup[g] = TagGroup()
        for (id in listTreeOrder(r)) {
            val b = src.tags(id)
            for (k in b.rows.indices) {
                val g = byGroup[b.tags[k]] ?: continue // a tag that is no longer live (defensive)
                val row = b.rows[k]
                g.rows += row
                if (!row.done && !row.note) g.open++ // to-dos only
            }
        }
        for (tagId in groups) {
            val key = tagGroupKey(tagId)
            val collapsed = key in o.collapsed
            val g = byGroup.getValue(tagId)
            if (backlog && g.rows.isEmpty() && taskDraft != AddTarget.ByTag(tagId)) continue
            rows += GroupRow("g:$key", Group.ByTag(tagId), collapsed, g.open)
            if (collapsed) continue
            rows += g.rows
            rows += addRow(AddTarget.ByTag(tagId), 1, g.open == 0)
        }
        return rows
    }

    val anyDraft = taskDraft ?: topDraft
    val draftList = (anyDraft as? AddTarget.ByList)?.listId
    // Backlog mode reads a section twice (`shows`, then `visit`): a cold source would build it twice.
    val sections = HashMap<String, ListSection?>()
    fun section(id: String): ListSection? {
        if (!backlog) return src.list(id)
        return sections.getOrPut(id) { src.list(id) }
    }
    // Backlog mode: whether a list is emitted (it, a descendant list or the draft's list has backlog rows; an
    // ancestor of one is emitted to keep the tree). Memoized per assembly; the `false` set first stops a list cycle.
    val shown = HashMap<String, Boolean>()
    fun shows(id: String): Boolean {
        shown[id]?.let { return it }
        shown[id] = false
        val s = section(id)
        var v = s != null && (s.tasks.isNotEmpty() || draftList == id)
        if (!v && s != null && !s.inbox) {
            for (child in liveLists(r, id)) if (shows(child.id)) v = true
        }
        shown[id] = v
        return v
    }

    fun visit(id: String) {
        seen += id
        if (backlog && !shows(id)) return
        val s = section(id) ?: return
        val collapsed = id in o.collapsed
        rows += ListRow("l:$id", id, s.depth, s.inbox, collapsed, s.openCount, s.topCount, s.hue)
        if (collapsed) return // a collapsed list hides its tasks and its subtree (and its draft)
        if (topDraft is AddTarget.ByList && topDraft.listId == id) {
            rows += TaskDraftRow("o:$id", topDraft, s.depth)
        }
        // A collapsed task hides the rows below it that are deeper (its subtree). The subtask draft goes after its
        // parent's last shown descendant: the first shown row no deeper than the parent.
        var hideBelow = Int.MAX_VALUE
        var draftAfter: Int? = null // the parent's depth while its subtree is being emitted

        fun placeDraft() {
            rows += SubtaskDraftRow("s:$subtaskDraft", subtaskDraft.orEmpty(), (draftAfter ?: 0) + 1)
            draftAfter = null
        }
        for (row in s.tasks) {
            if (row.depth > hideBelow) continue
            hideBelow = Int.MAX_VALUE
            val after = draftAfter
            if (after != null && row.depth <= after) placeDraft()
            if (row.hasChildren && row.id in o.collapsed) {
                rows += row.copy(collapsed = true)
                hideBelow = row.depth
            } else {
                rows += row
            }
            if (row.id == subtaskDraft && !row.done) draftAfter = row.depth
        }
        if (draftAfter != null) placeDraft()
        // In the backlog, a list kept only as an ancestor has no add row of its own.
        if (!backlog || s.tasks.isNotEmpty() || draftList == id) {
            rows += addRow(AddTarget.ByList(id), s.depth, s.openCount == 0)
        }
        if (!backlog && !o.hideCompleted && s.done.isNotEmpty()) {
            val open = id in o.doneOpen
            rows += DoneToggleRow("d:$id", id, s.depth, s.done.size, open)
            if (open) rows += s.done
        }
        if (s.inbox) return // the Inbox has no sublists
        for (child in liveLists(r, id)) if (child.id !in seen) visit(child.id)
        if (!backlog && listDraft?.parentId == id) rows += ListDraftRow("draft", id, s.depth + 1)
    }
    inbox?.let(::visit)
    for (l in liveLists(r, null)) if (l.id !in seen) visit(l.id)
    if (backlog) return rows
    if (listDraft != null && listDraft.parentId == null) rows += ListDraftRow("draft", null, 1)
    rows += NewListRow
    return rows
}

/**
 * The row list built cold, from [r] as it is at [now] (the 90-day window of "Completed", [doneSince]). A list's section
 * is not rebuilt by the passing of time alone: memoise this on `PlannerReader.revision` and the options.
 */
fun sidebarRows(r: PlannerReader, o: SidebarOptions, now: Instant): List<Row> {
    val since = doneSince(now.toEpochMilli())
    val lists = o.mode == SidebarMode.LISTS
    var byTask: Map<String, List<String>>? = null
    fun hide(id: String): Set<String> = if (o.hideScheduled && lists) scheduledIds(r, id) else NO_IDS
    fun facts(id: String): List<TaskFact> {
        val all = listFacts(r, id, o.mode)
        return if (o.hideNotes) withoutNotes(r, all) else all
    }
    return assembleRows(
        r,
        o,
        object : SectionSource {
            override fun list(id: String): ListSection? {
                val l = r.lists[id] ?: return null
                val doneSubtasks = !o.hideCompletedSubtasks
                return listSection(l, listDepth(r, id), facts(id), o.lingering, since, hide(id), doneSubtasks)
            }

            override fun buckets(id: String): PriorityBuckets = priorityBuckets(facts(id), o.lingering, hide(id))

            override fun tags(id: String): TagBuckets =
                tagBuckets(facts(id), byTask ?: tagIdsByTask(r).also { byTask = it }, o.lingering, hide(id))
        }
    )
}
