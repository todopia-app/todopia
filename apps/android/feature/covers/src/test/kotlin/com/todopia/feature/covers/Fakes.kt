// A store that applies each step with the sync layer's pure rebase (as the editor's tests), a runner over it, and a
// cover proxy that answers from a table.
package com.todopia.feature.covers

import androidx.compose.runtime.State
import androidx.compose.runtime.mutableStateOf
import com.todopia.appmands.CommandEnvironment
import com.todopia.appmands.MutationSink
import com.todopia.appmands.Runner
import com.todopia.appponents.PlannerSnapshot
import com.todopia.auth.Photo
import com.todopia.auth.PhotoPage
import com.todopia.auth.PhotoResult
import com.todopia.auth.Photos
import com.todopia.core.Clock
import com.todopia.model.settings.preferences
import com.todopia.model.store.MapPlannerReader
import com.todopia.sync.Rebase
import java.time.Instant
import java.time.ZoneId
import java.util.Locale
import todopia.sync.v1.EntityKind
import todopia.sync.v1.List as PbList
import todopia.sync.v1.Mutation
import todopia.sync.v1.Task

val NOW: Instant = Instant.parse("2026-11-23T09:00:00Z")
val ZONE: ZoneId = ZoneId.of("Europe/Berlin")

fun photo(n: Int, alt: String = "") = Photo(
    id = "p$n",
    raw = "https://images.unsplash.com/photo-$n?ixid=x",
    color = "#336699",
    width = 3000,
    height = 2000,
    alt = alt,
    authorName = "Author $n",
    authorUsername = "author$n",
    downloadLocation = "https://api.unsplash.com/photos/p$n/download"
)

/** Answers `search` from [pages] (query to its pages); records every call. */
class FakePhotos(private val pages: Map<String, List<List<Photo>>> = emptyMap()) : Photos {
    val searches = ArrayList<Pair<String, Int>>()
    val used = ArrayList<Photo>()

    override suspend fun search(query: String, page: Int): PhotoResult<PhotoPage> {
        searches.add(query to page)
        val all = pages[query] ?: emptyList()
        return PhotoResult.Ok(PhotoPage(all.getOrElse(page - 1) { emptyList() }, all.size))
    }

    override suspend fun use(photo: Photo): PhotoResult<Unit> {
        used.add(photo)
        return PhotoResult.Ok(Unit)
    }
}

class Store(lists: List<PbList>, tasks: List<Task> = emptyList()) : MutationSink {
    val lists = LinkedHashMap(lists.associateBy { it.id })
    val tasks = LinkedHashMap(tasks.associateBy { it.id })
    val calls = ArrayList<List<Mutation>>()

    private fun snapshot() = PlannerSnapshot(
        MapPlannerReader(lists = HashMap(lists), tasks = HashMap(tasks), revision = calls.size.toLong()),
        preferences(null, Locale.UK),
        ZONE,
        Locale.UK,
        NOW
    )

    private val state = mutableStateOf(snapshot())
    val planner: State<PlannerSnapshot> get() = state

    private var n = 0
    val runner = Runner(
        sink = this,
        reader = { snapshot().reader },
        rejections = { AutoCloseable { } },
        clock = Clock { NOW },
        environment = { CommandEnvironment(ZONE, Locale.UK, { null }) },
        ids = { "018f0000-0000-7000-8000-%012d".format(++n) }
    )

    override fun mutate(m: List<Mutation>) {
        calls.add(m)
        for (x in m) {
            when (x.entity) {
                EntityKind.ENTITY_KIND_LIST -> lists[x.id] = Rebase.rebase(lists[x.id], listOf(x)) as PbList
                EntityKind.ENTITY_KIND_TASK -> tasks[x.id] = Rebase.rebase(tasks[x.id], listOf(x)) as Task
                else -> error("unexpected kind ${x.entity}")
            }
        }
        state.value = snapshot()
    }
}
