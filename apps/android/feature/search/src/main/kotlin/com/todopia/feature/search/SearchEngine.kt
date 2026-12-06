// The app's search index off the main thread: the model's SearchIndex (web/src/lib/search/client.ts, over an in-memory
// core instead of a Web Worker) built on open and brought up to date from each revision of the store.
package com.todopia.feature.search

import com.todopia.model.search.SearchIndex
import com.todopia.model.search.SearchResult
import com.todopia.model.store.MapPlannerReader
import com.todopia.model.store.PlannerReader
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.withContext
import todopia.sync.v1.Tag
import todopia.sync.v1.Task
import todopia.sync.v1.TaskTag

/**
 * What the index reads of the store, copied on the main thread (the store is confined to it; the rows are immutable
 * messages, so a shallow copy of the three maps is a consistent snapshot another thread may read).
 */
internal class IndexInput(
    val tasks: Map<String, Task>,
    val tags: Map<String, Tag>,
    val taskTags: Map<String, TaskTag>
) {
    /** A reader the index can use: the tasks as copied, the tags and links as copied, nothing else. */
    fun reader(): PlannerReader = IndexReader(tasks, MapPlannerReader(tags = tags, taskTags = taskTags))

    companion object {
        fun of(reader: PlannerReader) =
            IndexInput(HashMap(reader.tasks), HashMap(reader.tags), HashMap(reader.taskTags))
    }
}

/** [base] answers everything but the task map, which is the snapshot's (a [MapPlannerReader] without tasks is cheap). */
private class IndexReader(override val tasks: Map<String, Task>, base: PlannerReader) : PlannerReader by base

/**
 * The ids of the tasks whose document may differ between [prev] and [next]: a task row that was replaced, added or
 * removed (the store replaces a message on every change, so identity is the test), and the task of every link that
 * was. A tag rename or trash needs no ids ([SearchIndex.update] reads the live tags again).
 */
internal fun changedTasks(prev: IndexInput, next: IndexInput): Set<String> {
    val out = HashSet<String>()
    for ((id, t) in next.tasks) if (prev.tasks[id] !== t) out += id
    for (id in prev.tasks.keys) if (id !in next.tasks) out += id
    for ((id, link) in next.taskTags) if (prev.taskTags[id] !== link) out += link.task_id
    for ((id, link) in prev.taskTags) if (id !in next.taskTags) out += link.task_id
    return out
}

/**
 * The index and the thread it is confined to: every call runs on [dispatcher], which must run one call at a time (the
 * screen passes a single-threaded one). [sync] builds the index ([build]) on its first call and updates it afterwards;
 * a call that throws leaves an index that may be half-updated, so the screen [reset]s before it tries again.
 */
internal class SearchEngine(
    private val dispatcher: CoroutineDispatcher,
    private val build: (PlannerReader) -> SearchIndex = SearchIndex::build
) {
    private var index: SearchIndex? = null
    private var seen: IndexInput? = null

    /** Brings the index to [input]; returns when the next [search] sees it. */
    suspend fun sync(input: IndexInput) = withContext(dispatcher) {
        val built = index
        val prev = seen
        if (built == null || prev == null) {
            index = build(input.reader())
        } else if (prev !== input) {
            built.update(input.reader(), changedTasks(prev, input))
        }
        seen = input
    }

    /** Forgets the index: the next [sync] builds it afresh (after a failure). */
    suspend fun reset() = withContext(dispatcher) {
        index = null
        seen = null
    }

    /** The answer for [query] (the field's text, `#tag` tokens included); empty before the first [sync]. */
    suspend fun search(query: String): SearchResult = withContext(dispatcher) {
        index?.search(query, OPEN_LIMIT, DONE_LIMIT) ?: SearchResult.EMPTY
    }

    companion object {
        /** The web's caps (`SearchResults.svelte`): hits past them are the footer's count. */
        const val OPEN_LIMIT = 100
        const val DONE_LIMIT = 100
    }
}
