// The test twins of web/test/sync-fixtures.ts (rows) and web/test/commands-fixtures.ts (a fake engine): a store that
// applies every mutation with the sync layer's pure rebase, so undo / redo round trips are asserted on real state.
package com.todopia.appmands

import com.todopia.core.Clock
import com.todopia.core.atWallTime
import com.todopia.core.parseIsoDate
import com.todopia.model.schedule.Schedule
import com.todopia.model.settings.ThemeScheme
import com.todopia.model.store.MapPlannerReader
import com.todopia.model.store.PlannerReader
import com.todopia.sync.Access
import com.todopia.sync.Rebase
import com.todopia.sync.Rejection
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
import todopia.sync.v1.RejectCode
import todopia.sync.v1.RepeatMode
import todopia.sync.v1.ScheduleKind
import todopia.sync.v1.Tag
import todopia.sync.v1.Task
import todopia.sync.v1.TaskStatus
import todopia.sync.v1.TaskTag
import todopia.sync.v1.UserSettings

/** A UUID-shaped id from a small number (a link id needs UUIDs: it is a UUIDv5 over their raw bytes). */
fun uid(n: Int): String = "00000000-0000-4000-8000-%012d".format(n)

const val INBOX = "00000000-0000-4000-8000-0000000000aa"
const val L1 = "00000000-0000-4000-8000-0000000000a1"

fun task(id: String, over: (Task) -> Task = { it }): Task =
    over(Task(id = id, list_id = L1, title = id, sort_key = "a", status = TaskStatus.TASK_STATUS_TODO))

fun list(id: String, over: (PbList) -> PbList = { it }): PbList =
    over(PbList(id = id, name = id, sort_key = "a", kind = ListKind.LIST_KIND_CUSTOM))

fun inbox(): PbList = PbList(id = INBOX, name = "Inbox", sort_key = "a1", kind = ListKind.LIST_KIND_INBOX)

fun tag(
    id: String,
    name: String = id,
    over: (Tag) -> Tag = {
        it
    }
): Tag = over(Tag(id = id, name = name, sort_key = "a"))

fun settings(
    over: (UserSettings) -> UserSettings = {
        it
    }
): UserSettings = over(UserSettings(id = "s1", user_id = "u1"))

/** A to-do all-day series on [start] in due mode. */
fun allDaySeries(id: String, rrule: String, start: String, over: (Task) -> Task = { it }): Task = task(id) {
    over(
        it.copy(
            schedule_kind = ScheduleKind.SCHEDULE_KIND_ALL_DAY,
            start_date = start,
            end_date = start,
            rrule = rrule,
            repeat_mode = RepeatMode.REPEAT_MODE_DUE
        )
    )
}

fun allDay(t: Task, start: String, end: String = start): Task =
    t.copy(schedule_kind = ScheduleKind.SCHEDULE_KIND_ALL_DAY, start_date = start, end_date = end)

/** UUIDv7-shaped ids from a counter (the rebase stamps a DELETE with the time in its id). */
class TestIds {
    private var n = 0
    val gen: () -> String = { "018f0000-0000-7000-8000-%012d".format(++n) }
}

/** The visible state of every kind, by id. */
data class State(
    val lists: Map<String, PbList>,
    val tasks: Map<String, Task>,
    val tags: Map<String, Tag>,
    val links: Map<String, TaskTag>,
    val settings: UserSettings?
) {
    /** The state with each trashed row's time and batch replaced by markers (a redo trashes in a fresh batch). */
    fun trashBlind(): State = copy(
        lists = lists.mapValues { (_, l) ->
            if (l.deleted_at ==
                null
            ) {
                l
            } else {
                l.copy(deleted_at = Instant.EPOCH, trash_batch_id = "b")
            }
        },
        tasks = tasks.mapValues { (_, t) ->
            if (t.deleted_at ==
                null
            ) {
                t
            } else {
                t.copy(deleted_at = Instant.EPOCH, trash_batch_id = "b")
            }
        },
        tags = tags.mapValues { (_, g) ->
            if (g.deleted_at ==
                null
            ) {
                g
            } else {
                g.copy(deleted_at = Instant.EPOCH, trash_batch_id = "b")
            }
        }
    )
}

/** A store that applies mutations with the pure rebase (the engine's optimistic view without a server). */
class FakeStore(
    lists: List<PbList> = emptyList(),
    tasks: List<Task> = emptyList(),
    tags: List<Tag> = emptyList(),
    links: List<TaskTag> = emptyList(),
    settings: UserSettings? = null
) : MutationSink {
    val lists = LinkedHashMap(lists.associateBy { it.id })
    val tasks = LinkedHashMap(tasks.associateBy { it.id })
    val tags = LinkedHashMap(tags.associateBy { it.id })
    val links = LinkedHashMap(links.associateBy { it.id })
    var settings: UserSettings? = settings

    /** Every batch sent, in order. */
    val calls = ArrayList<List<Mutation>>()
    private val rejectListeners = LinkedHashSet<(Rejection) -> Unit>()

    val sent: List<Mutation> get() = calls.flatten()

    override fun mutate(m: List<Mutation>) {
        calls.add(m)
        for (x in m) apply(x)
    }

    @Suppress("UNCHECKED_CAST")
    private fun <T : Row> step(map: MutableMap<String, T>, m: Mutation) {
        val next = Rebase.rebase(map[m.id], listOf(m)) as T?
        if (next == null) map.remove(m.id) else map[m.id] = next
    }

    private fun apply(m: Mutation) {
        // The engine mirrors a batch RESTORE / PURGE over every row of the batch (ADR 0016).
        if (m.trash_batch_id.isNotEmpty() &&
            (m.op == Op.OP_RESTORE || m.op == Op.OP_PURGE)
        ) {
            batch(m.op, m.trash_batch_id)
        }
        when (m.entity) {
            EntityKind.ENTITY_KIND_LIST -> step(lists, m)
            EntityKind.ENTITY_KIND_TASK -> step(tasks, m)
            EntityKind.ENTITY_KIND_TAG -> step(tags, m)
            EntityKind.ENTITY_KIND_TASK_TAG -> step(links, m)
            EntityKind.ENTITY_KIND_USER_SETTINGS -> settings = Rebase.rebase(settings, listOf(m)) as UserSettings?
            else -> error("unexpected kind ${m.entity}")
        }
    }

    private fun batch(op: Op, b: String) {
        val restore = op == Op.OP_RESTORE
        fun <T : Any> each(map: MutableMap<String, T>, batchOf: (T) -> String, restored: (T) -> T) {
            for (id in map.keys.toList()) {
                val row = map.getValue(id)
                if (batchOf(row) != b) continue
                if (restore) map[id] = restored(row) else map.remove(id)
            }
        }
        each(lists, { it.trash_batch_id }) { it.copy(deleted_at = null, trash_batch_id = "") }
        each(tasks, { it.trash_batch_id }) { it.copy(deleted_at = null, trash_batch_id = "") }
        each(tags, { it.trash_batch_id }) { it.copy(deleted_at = null, trash_batch_id = "") }
    }

    fun reader(): PlannerReader = MapPlannerReader(
        lists = HashMap(lists),
        tasks = HashMap(tasks),
        tags = HashMap(tags),
        taskTags = HashMap(links),
        settings = settings
    )

    fun state(): State = State(HashMap(lists), HashMap(tasks), HashMap(tags), HashMap(links), settings)

    fun addRejectListener(listener: (Rejection) -> Unit): AutoCloseable {
        rejectListeners.add(listener)
        return AutoCloseable { rejectListeners.remove(listener) }
    }

    /** The server refused [m] (the engine's rollback is not modelled: the runner only reads the rejection). */
    fun reject(m: Mutation, code: RejectCode = RejectCode.REJECT_CODE_INVALID) {
        for (l in rejectListeners.toList()) l(Rejection(m, code, ""))
    }

    val rejectListenerCount: Int get() = rejectListeners.size
}

val ZONE: ZoneId = ZoneId.of("Europe/Berlin")

/** 2026-11-23 (a Monday) 10:00 in Berlin. */
val NOW: Instant = Instant.parse("2026-11-23T09:00:00Z")

/** Ids of the theme catalogue the tests know: `default-light`, `paper` light; `default-dark`, `midnight` dark. */
fun themeScheme(id: String): ThemeScheme? = when (id) {
    "default-light", "paper" -> ThemeScheme.LIGHT
    "default-dark", "midnight" -> ThemeScheme.DARK
    else -> null
}

/** A runner over a [FakeStore] with deterministic ids and a fixed clock. */
class Harness(
    val store: FakeStore,
    var env: CommandEnvironment = CommandEnvironment(ZONE, Locale.UK, ::themeScheme, hideScheduled = false),
    now: Instant = NOW,
    depth: Int = Runner.DEFAULT_DEPTH
) {
    val ids = TestIds()
    var clock: Clock = Clock { now }

    /** What the account may do (billing spec §5.4): no entitlement row, so it can edit, unless a test ends it. */
    var access: Access = accessOf(null, now)
    val runner = Runner(
        store,
        store::reader,
        store::addRejectListener,
        { clock.now() },
        { env },
        ids.gen,
        depth,
        access = { access }
    )

    fun <A> run(command: Command<A>, args: A): RunOutcome = runner.execute(command, args)

    fun <A> available(command: Command<A>, args: A): Boolean = runner.available(command, args)

    /** The mutations [command] would send now (its step), without running it. */
    fun <A> step(command: Command<A>, args: A): List<Mutation>? {
        val ctx = CommandContext(store.reader(), clock, env, TestIds().gen, com.todopia.core.Ids::uuidv5)
        return (command.run(ctx, args) as? CommandResult.Data)?.mutations
    }

    /** What [command] returns now, without running it. */
    fun <A> result(command: Command<A>, args: A): CommandResult? {
        val ctx = CommandContext(store.reader(), clock, env, TestIds().gen, com.todopia.core.Ids::uuidv5)
        return command.run(ctx, args)
    }

    fun task(id: String): Task? = store.tasks[id]

    fun state(): State = store.state()

    /**
     * Runs [command], then asserts the round trips: undo gives back the state before it, redo the state after it
     * (trashed rows compared without their time and batch: a redo trashes in a fresh batch). Returns the step sent.
     */
    fun <A> roundTrip(command: Command<A>, args: A): List<Mutation> {
        val before = state()
        val calls = store.calls.size
        val out = run(command, args)
        check(out is RunOutcome.Ran) { "${command.id} did not run: $out" }
        val sent = store.calls[calls]
        val after = state()
        check(runner.undo()) { "nothing to undo" }
        kotlin.test.assertEquals(before.trashBlind(), state().trashBlind(), "undo of ${command.id}")
        check(runner.redo()) { "nothing to redo" }
        kotlin.test.assertEquals(after.trashBlind(), state().trashBlind(), "redo of ${command.id}")
        return sent
    }
}

val TODO = TaskStatus.TASK_STATUS_TODO
val DONE = TaskStatus.TASK_STATUS_DONE
val BACKLOG = TaskStatus.TASK_STATUS_BACKLOG
val NOTE = TaskStatus.TASK_STATUS_NOTE

fun top(id: String, key: String, list: String = INBOX, status: TaskStatus = TODO) =
    task(id) { it.copy(list_id = list, sort_key = key, status = status) }

fun sub(id: String, parent: String, key: String, list: String = INBOX, status: TaskStatus = TODO) =
    task(id) { it.copy(list_id = list, parent_task_id = parent, sort_key = key, status = status) }

fun berlin(day: String, from: Int, to: Int): Schedule.Timed {
    val d = checkNotNull(parseIsoDate(day))
    return Schedule.Timed(atWallTime(d, from, ZONE), atWallTime(d, to, ZONE), "Europe/Berlin")
}

fun harness(
    tasks: List<todopia.sync.v1.Task> = emptyList(),
    lists: List<todopia.sync.v1.List> = emptyList(),
    tags: List<todopia.sync.v1.Tag> = emptyList(),
    links: List<TaskTag> = emptyList(),
    settings: todopia.sync.v1.UserSettings? = null,
    panel: Panel = Panel.LISTS,
    hideScheduled: Boolean = false,
    now: Instant = NOW
) = Harness(
    FakeStore(lists = listOf(inbox()) + lists, tasks = tasks, tags = tags, links = links, settings = settings),
    CommandEnvironment(ZONE, Locale.UK, ::themeScheme, panel, hideScheduled),
    now
)
