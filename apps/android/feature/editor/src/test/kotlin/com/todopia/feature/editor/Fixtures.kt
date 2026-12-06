// Test fixtures: a store that applies every mutation with the sync layer's pure rebase (the engine's optimistic view
// without a server, as `:commands`' own tests), a runner over it, and the planner snapshot state the editor reads. The
// snapshot is republished by every step, so what the editor shows follows what the commands did.
package com.todopia.feature.editor

import androidx.compose.runtime.State
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.todopia.appmands.CommandEnvironment
import com.todopia.appmands.MutationSink
import com.todopia.appmands.Runner
import com.todopia.appponents.PlannerSnapshot
import com.todopia.core.Clock
import com.todopia.core.atWallTime
import com.todopia.core.parseIsoDate
import com.todopia.model.schedule.Schedule
import com.todopia.model.settings.preferences
import com.todopia.model.store.MapPlannerReader
import com.todopia.sync.Access
import com.todopia.sync.Rebase
import com.todopia.sync.Row
import com.todopia.sync.accessOf
import java.time.Instant
import java.time.ZoneId
import java.util.Locale
import todopia.sync.v1.EntityKind
import todopia.sync.v1.List as PbList
import todopia.sync.v1.ListKind
import todopia.sync.v1.Mutation
import todopia.sync.v1.Op
import todopia.sync.v1.RepeatMode
import todopia.sync.v1.ScheduleKind
import todopia.sync.v1.Tag
import todopia.sync.v1.Task
import todopia.sync.v1.TaskStatus
import todopia.sync.v1.TaskTag
import todopia.sync.v1.UserSettings

val ZONE: ZoneId = ZoneId.of("Europe/Berlin")

/** 2026-11-23 (a Monday) 10:00 in Berlin. */
val NOW: Instant = Instant.parse("2026-11-23T09:00:00Z")

const val INBOX = "00000000-0000-4000-8000-0000000000aa"
const val WORK = "00000000-0000-4000-8000-0000000000a1"

fun uid(n: Int): String = "00000000-0000-4000-8000-%012d".format(n)

fun task(id: String, over: (Task) -> Task = { it }): Task =
    over(Task(id = id, list_id = INBOX, title = id, sort_key = "a", status = TaskStatus.TASK_STATUS_TODO))

fun allDayTask(id: String, day: String, over: (Task) -> Task = { it }): Task = task(id) {
    over(it.copy(schedule_kind = ScheduleKind.SCHEDULE_KIND_ALL_DAY, start_date = day, end_date = day))
}

fun allDaySeries(id: String, rrule: String, start: String, over: (Task) -> Task = { it }): Task =
    allDayTask(id, start) { over(it.copy(rrule = rrule, repeat_mode = RepeatMode.REPEAT_MODE_DUE)) }

fun timed(day: String, from: Int, to: Int): Schedule.Timed {
    val d = checkNotNull(parseIsoDate(day))
    return Schedule.Timed(atWallTime(d, from, ZONE), atWallTime(d, to, ZONE), ZONE.id)
}

fun child(id: String, parent: String, key: String, over: (Task) -> Task = { it }): Task =
    task(id) { over(it.copy(parent_task_id = parent, sort_key = key)) }

class TestIds(private val prefix: String = "018f0000") {
    private var n = 0
    val gen: () -> String = { "$prefix-0000-7000-8000-%012d".format(++n) }
}

/** What the editor's actions were told. */
class RecordingActions : EditorActions {
    var closed = 0
    val opened = ArrayList<Pair<String, String?>>()
    val celebrated = ArrayList<List<String>>()
    val reports = ArrayList<Any>()
    var reminders = 0
    val shown = ArrayList<Pair<String, String?>>()

    /** Whether the account may edit (false: editing paused); a snapshot state, as the host's. */
    var editable by mutableStateOf(true)
    var pausedNotices = 0

    override val canEdit: Boolean get() = editable

    override fun editingPaused() {
        pausedNotices++
    }

    override fun close() {
        closed++
    }

    override fun openTask(taskId: String, occurrenceDate: String?) {
        opened.add(taskId to occurrenceDate)
    }

    override fun celebrate(taskIds: List<String>) {
        celebrated.add(taskIds)
    }

    override fun reported(info: Any) {
        reports.add(info)
    }

    override fun reminderAdded() {
        reminders++
    }

    override fun showInCalendar(taskId: String, occurrenceDate: String?) {
        shown.add(taskId to occurrenceDate)
    }
}

class Env(
    tasks: List<Task> = emptyList(),
    lists: List<PbList> = emptyList(),
    tags: List<Tag> = emptyList(),
    links: List<TaskTag> = emptyList(),
    settings: UserSettings? =
        UserSettings(
            id = "s1",
            user_id = "u1",
            week_start = 1,
            time_format = todopia.sync.v1.TimeFormat.TIME_FORMAT_H24
        )
) : MutationSink {
    val lists =
        LinkedHashMap(
            (
                listOf(
                    inbox(),
                    PbList(id = WORK, name = "Work", sort_key = "a2", kind = ListKind.LIST_KIND_CUSTOM, color = "green")
                ) +
                    lists
                ).associateBy { it.id }
        )
    val tasks = LinkedHashMap(tasks.associateBy { it.id })
    val tags = LinkedHashMap(tags.associateBy { it.id })
    val links = LinkedHashMap(links.associateBy { it.id })
    var settings: UserSettings? = settings
    val calls = ArrayList<List<Mutation>>()
    val sent: List<Mutation> get() = calls.flatten()

    /** What the account may do, as the runner reads it on every run (default: no row, it can edit). */
    var access: Access = accessOf(null, NOW)
    private val ids = TestIds()

    private fun snapshot() = PlannerSnapshot(
        reader = MapPlannerReader(
            lists = HashMap(lists),
            tasks = HashMap(tasks),
            tags = HashMap(tags),
            taskTags = HashMap(links),
            settings = settings,
            revision = calls.size.toLong()
        ),
        prefs = preferences(settings, Locale.UK),
        zone = ZONE,
        locale = Locale.UK,
        now = NOW
    )

    private val state = mutableStateOf(snapshot())
    val planner: State<PlannerSnapshot> get() = state

    /** The runner reads the live store (the app passes a snapshot of the visible state). */
    val runner = Runner(
        sink = this,
        reader = { snapshot().reader },
        rejections = { AutoCloseable { } },
        clock = Clock { NOW },
        environment = { CommandEnvironment(ZONE, Locale.UK, { null }, hideScheduled = false) },
        ids = ids.gen,
        access = { access }
    )

    @Suppress("UNCHECKED_CAST")
    private fun <T : Row> step(map: MutableMap<String, T>, m: Mutation) {
        val next = Rebase.rebase(map[m.id], listOf(m)) as T?
        if (next == null) map.remove(m.id) else map[m.id] = next
    }

    override fun mutate(m: List<Mutation>) {
        calls.add(m)
        for (x in m) {
            if (x.op == Op.OP_PURGE && x.trash_batch_id.isNotEmpty()) continue
            when (x.entity) {
                EntityKind.ENTITY_KIND_LIST -> step(lists, x)
                EntityKind.ENTITY_KIND_TASK -> step(tasks, x)
                EntityKind.ENTITY_KIND_TAG -> step(tags, x)
                EntityKind.ENTITY_KIND_TASK_TAG -> step(links, x)
                EntityKind.ENTITY_KIND_USER_SETTINGS -> settings = Rebase.rebase(settings, listOf(x)) as UserSettings?
                else -> error("unexpected kind ${x.entity}")
            }
        }
        state.value = snapshot()
    }

    internal fun controller(target: EditorTarget, actions: EditorActions = RecordingActions()) =
        EditorController(runner, planner, target, actions, TestIds("018f2222").gen)

    /** The live tasks other than the ones the test started with. */
    fun created(known: Set<String>): List<Task> = tasks.values.filter { it.id !in known && it.deleted_at == null }
}

fun inbox(): PbList = PbList(id = INBOX, name = "Inbox", sort_key = "a1", kind = ListKind.LIST_KIND_INBOX)

fun tag(id: String, name: String = id): Tag = Tag(id = id, name = name, sort_key = "a")
