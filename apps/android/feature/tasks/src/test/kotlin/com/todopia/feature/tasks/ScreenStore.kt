package com.todopia.feature.tasks

import androidx.compose.runtime.State
import androidx.compose.runtime.mutableStateOf
import com.todopia.appmands.CommandEnvironment
import com.todopia.appmands.MutationSink
import com.todopia.appmands.Panel
import com.todopia.appmands.Runner
import com.todopia.appponents.PlannerSnapshot
import com.todopia.core.Clock
import com.todopia.model.settings.Preferences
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
import todopia.sync.v1.Op
import todopia.sync.v1.Tag
import todopia.sync.v1.Task
import todopia.sync.v1.TaskStatus

internal val SCREEN_NOW: Instant = Instant.parse("2026-11-23T09:00:00Z")
internal val SCREEN_ZONE: ZoneId = ZoneId.of("UTC")
internal const val DAY_MS = 86_400_000L

/** Rows of the screens' tests; ids are the names. */
internal object Rows {
    fun list(id: String, name: String, color: String = "neutral", parent: String = "") = PbList(
        id = id,
        name = name,
        sort_key = id,
        color = color,
        parent_id = parent,
        kind = if (id == "inbox") ListKind.LIST_KIND_INBOX else ListKind.LIST_KIND_CUSTOM
    )

    fun task(
        id: String,
        title: String,
        list: String = "inbox",
        parent: String = "",
        status: TaskStatus = TaskStatus.TASK_STATUS_TODO
    ) = Task(id = id, list_id = list, title = title, sort_key = id, parent_task_id = parent, status = status)

    /** A row deleted [days] days (and [extraMs]) before the tests' clock, in [batch]. */
    fun Task.gone(batch: String, days: Int, extraMs: Long = 0) = copy(
        deleted_at = Instant.ofEpochMilli(SCREEN_NOW.toEpochMilli() - days * DAY_MS - extraMs),
        trash_batch_id = batch
    )

    fun PbList.gone(batch: String, days: Int, extraMs: Long = 0) = copy(
        deleted_at = Instant.ofEpochMilli(SCREEN_NOW.toEpochMilli() - days * DAY_MS - extraMs),
        trash_batch_id = batch
    )

    fun Tag.gone(batch: String, days: Int, extraMs: Long = 0) = copy(
        deleted_at = Instant.ofEpochMilli(SCREEN_NOW.toEpochMilli() - days * DAY_MS - extraMs),
        trash_batch_id = batch
    )
}

/**
 * A store that applies the runner's mutations with the sync layer's pure rebase (a batch RESTORE and PURGE over every row
 * of the batch, as the engine mirrors them, ADR 0016) and publishes a new snapshot after each one.
 */
internal class ScreenStore(
    lists: List<PbList> = emptyList(),
    tasks: List<Task> = emptyList(),
    tags: List<Tag> = emptyList(),
    private val panel: Panel = Panel.LISTS,
    private val prefs: Preferences = preferences(null, Locale.US),
    /** The view's "hide scheduled", as the app hands it to the commands (`CommandEnvironment.hideScheduled`). */
    private val hideScheduled: Boolean = true
) : MutationSink {
    val lists = LinkedHashMap((listOf(Rows.list("inbox", "Inbox")) + lists).associateBy { it.id })
    val tasks = LinkedHashMap(tasks.associateBy { it.id })
    val tags = LinkedHashMap(tags.associateBy { it.id })
    private var revision = 1L
    val planner = mutableStateOf(snapshot())
    val sent = ArrayList<Mutation>()

    val runner = Runner(
        sink = this,
        reader = { snapshot().reader },
        rejections = { AutoCloseable { } },
        clock = Clock { SCREEN_NOW },
        environment = { CommandEnvironment(SCREEN_ZONE, Locale.US, { null }, panel, hideScheduled) }
    )

    val state: State<PlannerSnapshot> get() = planner

    fun snapshot() = PlannerSnapshot(
        MapPlannerReader(
            lists = HashMap(lists),
            tasks = HashMap(tasks),
            tags = HashMap(tags),
            revision = revision
        ),
        prefs,
        SCREEN_ZONE,
        Locale.US,
        SCREEN_NOW
    )

    override fun mutate(m: List<Mutation>) {
        sent += m
        for (x in m) {
            if (x.trash_batch_id.isNotEmpty() &&
                (x.op == Op.OP_RESTORE || x.op == Op.OP_PURGE)
            ) {
                batch(x.op, x.trash_batch_id)
            }
            when (x.entity) {
                EntityKind.ENTITY_KIND_TASK -> step(tasks, x)
                EntityKind.ENTITY_KIND_LIST -> step(lists, x)
                EntityKind.ENTITY_KIND_TAG -> step(tags, x)
                else -> Unit
            }
        }
        revision++
        planner.value = snapshot()
    }

    @Suppress("UNCHECKED_CAST")
    private fun <T : Row> step(map: MutableMap<String, T>, m: Mutation) {
        val next = Rebase.rebase(map[m.id], listOf(m)) as T?
        if (next == null) map.remove(m.id) else map[m.id] = next
    }

    /** The engine shows a batch op over every row of the batch at once. */
    private fun batch(op: Op, b: String) {
        val restore = op == Op.OP_RESTORE
        for (id in lists.keys.toList()) {
            val l = lists.getValue(id)
            if (l.trash_batch_id != b) continue
            if (restore) lists[id] = l.copy(deleted_at = null, trash_batch_id = "") else lists.remove(id)
        }
        for (id in tasks.keys.toList()) {
            val t = tasks.getValue(id)
            if (t.trash_batch_id != b) continue
            if (restore) tasks[id] = t.copy(deleted_at = null, trash_batch_id = "") else tasks.remove(id)
        }
        for (id in tags.keys.toList()) {
            val g = tags.getValue(id)
            if (g.trash_batch_id != b) continue
            if (restore) tags[id] = g.copy(deleted_at = null, trash_batch_id = "") else tags.remove(id)
        }
    }
}
