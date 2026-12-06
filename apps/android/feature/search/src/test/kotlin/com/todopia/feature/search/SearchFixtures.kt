package com.todopia.feature.search

import androidx.compose.runtime.State
import androidx.compose.runtime.mutableStateOf
import com.todopia.appmands.CommandEnvironment
import com.todopia.appmands.MutationSink
import com.todopia.appmands.Runner
import com.todopia.appponents.PlannerSnapshot
import com.todopia.core.Clock
import com.todopia.model.settings.preferences
import com.todopia.model.store.MapPlannerReader
import com.todopia.sync.Rebase
import com.todopia.sync.Row
import java.time.Instant
import java.time.ZoneId
import java.util.Locale
import todopia.sync.v1.EntityKind
import todopia.sync.v1.List as PbList
import todopia.sync.v1.ListKind
import todopia.sync.v1.Mutation
import todopia.sync.v1.Tag
import todopia.sync.v1.Task
import todopia.sync.v1.TaskStatus
import todopia.sync.v1.TaskTag

val NOW: Instant = Instant.parse("2026-11-23T09:00:00Z")
val ZONE: ZoneId = ZoneId.of("UTC")

/** The ids of every test's rows are the names below; UUID-shaped ones where a command needs them. */
internal object Seed {
    private fun list(id: String, name: String, color: String, kind: ListKind = ListKind.LIST_KIND_CUSTOM) =
        PbList(id = id, name = name, sort_key = id, color = color, kind = kind)

    fun task(
        id: String,
        title: String,
        list: String = "inbox",
        description: String = "",
        status: TaskStatus = TaskStatus.TASK_STATUS_TODO,
        closedAt: String? = null
    ) = Task(
        id = id,
        list_id = list,
        title = title,
        description_md = description,
        sort_key = id,
        status = status,
        completed_at = closedAt?.let(Instant::parse)
    )

    val lists = listOf(
        list("inbox", "Inbox", "neutral", ListKind.LIST_KIND_INBOX),
        list("work", "Work", "blue")
    )

    val tasks = listOf(
        task("t-milk", "Buy milk", description = "Oat milk, not the dairy one"),
        task("t-report", "Write the report", "work", description = "Quarterly numbers for the board"),
        task("t-bills", "Pay the milk bill", "work"),
        task("t-groceries", "Groceries", description = "Remember to buy milk tomorrow"),
        task("t-cow", "Milk the cow", status = TaskStatus.TASK_STATUS_DONE, closedAt = "2026-11-20T10:00:00Z"),
        task("t-ideas", "Gift ideas", status = TaskStatus.TASK_STATUS_NOTE),
        task(
            "t-dropped",
            "Renew the licence",
            "work",
            status = TaskStatus.TASK_STATUS_WONT_DO,
            closedAt = "2026-11-19T10:00:00Z"
        )
    )

    val tags = listOf(
        Tag(id = "g-home", name = "home", sort_key = "a"),
        Tag(id = "g-urgent", name = "urgent", sort_key = "b")
    )

    val links = listOf(
        TaskTag(id = "t-milk+g-home", task_id = "t-milk", tag_id = "g-home"),
        TaskTag(id = "t-groceries+g-home", task_id = "t-groceries", tag_id = "g-home"),
        TaskTag(id = "t-milk+g-urgent", task_id = "t-milk", tag_id = "g-urgent"),
        TaskTag(id = "t-cow+g-home", task_id = "t-cow", tag_id = "g-home")
    )
}

/**
 * A store that applies the runner's mutations with the sync layer's pure rebase and publishes a new snapshot after each
 * one, as the app does when the engine's revision moves.
 */
internal class SearchStore(
    tasks: List<Task> = Seed.tasks,
    tags: List<Tag> = Seed.tags,
    links: List<TaskTag> = Seed.links
) : MutationSink {
    val lists = LinkedHashMap(Seed.lists.associateBy { it.id })
    val tasks = LinkedHashMap(tasks.associateBy { it.id })
    val tags = LinkedHashMap(tags.associateBy { it.id })
    val links = LinkedHashMap(links.associateBy { it.id })
    private var revision = 1L
    val planner = mutableStateOf(snapshot())
    val sent = ArrayList<Mutation>()

    val runner = Runner(
        sink = this,
        reader = { snapshot().reader },
        rejections = { AutoCloseable { } },
        clock = Clock { NOW },
        environment = { CommandEnvironment(ZONE, Locale.US, { null }) }
    )

    val state: State<PlannerSnapshot> get() = planner

    fun snapshot() = PlannerSnapshot(
        MapPlannerReader(
            lists = HashMap(lists),
            tasks = HashMap(tasks),
            tags = HashMap(tags),
            taskTags = HashMap(links),
            revision = revision
        ),
        preferences(null, Locale.US),
        ZONE,
        Locale.US,
        NOW
    )

    /** Changes the store the way a sync delta would: [change] edits the maps, then a new snapshot is published. */
    fun edit(change: SearchStore.() -> Unit) {
        change()
        publish()
    }

    private fun publish() {
        revision++
        planner.value = snapshot()
    }

    override fun mutate(m: List<Mutation>) {
        sent += m
        for (x in m) {
            when (x.entity) {
                EntityKind.ENTITY_KIND_TASK -> step(tasks, x)
                EntityKind.ENTITY_KIND_LIST -> step(lists, x)
                EntityKind.ENTITY_KIND_TAG -> step(tags, x)
                EntityKind.ENTITY_KIND_TASK_TAG -> step(links, x)
                else -> Unit
            }
        }
        publish()
    }

    @Suppress("UNCHECKED_CAST")
    private fun <T : Row> step(map: MutableMap<String, T>, m: Mutation) {
        val next = Rebase.rebase(map[m.id], listOf(m)) as T?
        if (next == null) map.remove(m.id) else map[m.id] = next
    }
}
