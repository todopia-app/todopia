// The list and tag reads of web/src/lib/model/{list,tag,tasks}.ts the sidebar needs (listDepth, liveLists, liveTags,
// inboxId, completedMs, compareCompletion, doneSince)
package com.todopia.model.sidebar

import com.todopia.model.store.PlannerReader
import java.text.Collator
import java.util.Locale
import todopia.sync.v1.List as PbList
import todopia.sync.v1.ListKind
import todopia.sync.v1.Tag
import todopia.sync.v1.Task

/** A list's "Completed" keeps the tasks completed within this many days (A28). */
const val DONE_WINDOW_DAYS = 90

private const val MS_PER_DAY = 86_400_000L

/** Tasks completed before this instant (epoch ms) are out of List mode's "Completed". */
fun doneSince(nowMs: Long): Long = nowMs - DONE_WINDOW_DAYS * MS_PER_DAY

/** The most levels a list or task tree has (the web's `MAX_DEPTH`); a guard against a cycle in corrupt data. */
private const val MAX_DEPTH = 10

/** The list's depth: 1 for a top-level list. */
internal fun listDepth(r: PlannerReader, id: String): Int {
    var depth = 1
    var cur = r.lists[id]
    while (cur != null && cur.parent_id.isNotEmpty() && depth <= MAX_DEPTH * 10) {
        cur = r.lists[cur.parent_id]
        if (cur != null) depth++
    }
    return depth
}

/** The live child lists of [parentId] (null = top level), the Inbox never among them, in sort-key order. */
internal fun liveLists(r: PlannerReader, parentId: String?): List<PbList> =
    r.listsIn(parentId.orEmpty()).filter { it.deleted_at == null && it.kind != ListKind.LIST_KIND_INBOX }

/** The id of the live Inbox list, once the first bootstrap has delivered it. */
fun inboxId(r: PlannerReader): String? =
    r.listsIn("").firstOrNull { it.kind == ListKind.LIST_KIND_INBOX && it.deleted_at == null }?.id

/** Live tags, alphabetical (the collation of [locale]; the web's `localeCompare`), then by id. */
fun liveTags(r: PlannerReader, locale: Locale = Locale.ROOT): List<Tag> {
    val collator = Collator.getInstance(locale)
    return r.tags.values.filter { it.deleted_at == null }
        .sortedWith { a, b -> collator.compare(a.name, b.name).takeIf { it != 0 } ?: a.id.compareTo(b.id) }
}

/** When a task was completed, in epoch ms; a task without `completed_at` (completed here, delta not yet arrived) is the newest of all. */
internal fun completedMs(t: Task): Long = t.completed_at?.toEpochMilli() ?: Long.MAX_VALUE

/** Newest completion first, ties by id. */
internal class Completion(val id: String, val at: Long, val wontDo: Boolean)

internal val NEWEST_FIRST: Comparator<Completion> = Comparator { a, b ->
    val byTime = b.at.compareTo(a.at)
    if (byTime != 0) byTime else a.id.compareTo(b.id)
}
