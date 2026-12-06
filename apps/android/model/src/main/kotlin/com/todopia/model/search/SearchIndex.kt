// The task search index of the app (web/src/lib/search/client.ts `docFrom` and the sidebar's `#tag` resolution of
// web/src/lib/features/sidebar/SearchResults.svelte, over an in-memory core instead of a Web Worker)
package com.todopia.model.search

import com.todopia.model.store.PlannerReader
import com.todopia.model.task.isClosed
import todopia.sync.v1.Task

/**
 * The in-memory index of the live tasks' titles, descriptions and tags. Build it on a background thread
 * ([build]: 10 000 tasks well under 200 ms), then keep it current with [update] from the changed task ids; confine it
 * to one thread (the app's search thread), the reads it makes are of the immutable snapshot it is handed.
 *
 * Trashed tasks are not indexed (a trashed task arrives as changed and is dropped; a restored one is indexed again).
 * A note is an open document; a closed task (done or won't do) is a done document, listed under "Completed" by its
 * completion time. The device archive of old closed tasks (ADR 0014) is not part of v1.
 */
class SearchIndex private constructor() {
    private val core = IndexCore()
    private var liveTags: List<TagName> = emptyList()
    private var knownTags: Set<String> = emptySet()

    /** The number of indexed tasks. */
    val size: Int get() = core.size

    private fun docFrom(r: PlannerReader, t: Task) = IndexDoc(
        id = t.id,
        title = t.title,
        description = plainText(t.description_md),
        // Trashed tags included: only live ones are named, so a restored tag matches again.
        tagIds = r.tagsOf(t.id).map { it.tag_id },
        done = t.isClosed,
        completedAt = t.completed_at?.toEpochMilli() ?: 0L
    )

    private fun syncTags(r: PlannerReader) {
        val live = ArrayList<TagName>()
        for (t in r.tags.values) if (t.deleted_at == null) live += TagName(t.id, t.name)
        val liveIds = live.mapTo(HashSet()) { it.id }
        core.tags(live, knownTags.filter { it !in liveIds })
        knownTags = liveIds
        liveTags = live
    }

    private fun load(r: PlannerReader, ids: Collection<String>) {
        val upserts = ArrayList<IndexDoc>(ids.size)
        val removals = ArrayList<String>()
        for (id in ids) {
            val t = r.tasks[id]
            if (t == null || t.deleted_at != null) removals += id else upserts += docFrom(r, t)
        }
        if (removals.isNotEmpty()) core.remove(removals)
        if (upserts.isNotEmpty()) core.upsert(upserts)
    }

    /**
     * Brings the index to [r] after tasks changed: each id of [changedTaskIds] is indexed anew, or dropped when the task
     * is gone or trashed. A changed link or tag changes the tasks it carries, so the caller passes the link's task id
     * (a tag rename or trash needs no ids: the live tags are read again here and the documents carrying a changed
     * one are re-indexed).
     */
    fun update(r: PlannerReader, changedTaskIds: Collection<String>) {
        // Tags first: a document indexed below is named by the current tags.
        syncTags(r)
        load(r, changedTaskIds)
    }

    /**
     * [text] with its `#tag` tokens: the words must match the title, the description or a tag name, the tokens narrow
     * to tasks carrying a tag whose name starts with each (a token no live tag starts with finds nothing). Open hits
     * first (best first), the closed ones apart; each list cut at its limit, the totals count every match.
     */
    fun search(query: String, openLimit: Int = 100, doneLimit: Int = 100): SearchResult {
        val parsed = parseQuery(query)
        val groups = matchTags(parsed.tagTokens, liveTags) ?: return SearchResult.EMPTY
        return core.query(parsed.text, groups, openLimit, doneLimit)
    }

    /** The ids of the best [limit] matches of [text]: open tasks first, then closed ones. */
    fun query(text: String, limit: Int): List<String> {
        val r = search(text, limit, limit)
        val out = ArrayList<String>(minOf(limit, r.open.size + r.done.size))
        for (hit in r.open) if (out.size < limit) out += hit.id
        for (hit in r.done) if (out.size < limit) out += hit.id
        return out
    }

    companion object {
        /** An index of every live task of [r]. */
        fun build(r: PlannerReader): SearchIndex {
            val index = SearchIndex()
            index.syncTags(r)
            val docs = ArrayList<IndexDoc>(r.tasks.size)
            for (t in r.tasks.values) if (t.deleted_at == null) docs += index.docFrom(r, t)
            index.core.upsert(docs)
            return index
        }
    }
}
