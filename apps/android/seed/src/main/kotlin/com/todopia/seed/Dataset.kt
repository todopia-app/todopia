package com.todopia.seed

import com.squareup.wire.FieldMask
import com.squareup.wire.Instant
import com.todopia.core.Ids
import com.todopia.core.SortKeys
import com.todopia.model.tasktag.addTag
import com.todopia.sync.StoreReader
import java.time.LocalDate
import java.time.ZoneId
import todopia.sync.v1.CoverSource
import todopia.sync.v1.EntityKind
import todopia.sync.v1.List as PbList
import todopia.sync.v1.ListKind
import todopia.sync.v1.Mutation
import todopia.sync.v1.Op
import todopia.sync.v1.RepeatMode
import todopia.sync.v1.ScheduleKind
import todopia.sync.v1.Tag
import todopia.sync.v1.Task
import todopia.sync.v1.TaskCover
import todopia.sync.v1.TaskStatus

/**
 * The smoke account's dataset (docs/specs/2026-11-23-android-reliability-design.md §A): shaped like the owner's, never
 * his data. [TASKS] generated tasks over a list tree four levels deep, in blocks of ten (every other block a parent with
 * subtasks three levels deep), with done, won't-do, backlog tasks and notes, repeating series, Markdown descriptions
 * (some ~30 000 characters), covers and tags, and timed and all-day tasks scheduled within three weeks of today; and the
 * scenarios' fixtures ("Smoke …" at the top of the Inbox), put back as they were on every run.
 *
 * [plan] is pure: given the account's current rows it returns the mutations that top it up, in an order the server
 * accepts (a list before its children and tasks, a parent before its subtasks). It never deletes or rewrites what it
 * finds, except the fixtures, which it resets field by field; run twice, the second plan holds nothing.
 */
class Dataset(private val today: LocalDate, private val zone: ZoneId, private val ids: () -> String = Ids::uuidv7) {
    /** A list of the tree: its path from the root ("Work/Projects"), its colour, whether it has a cover. */
    data class ListSpec(val path: String, val color: String, val cover: Boolean = false) {
        val name: String get() = path.substringAfterLast('/')
        val parent: String? get() = path.substringBeforeLast('/', "").ifEmpty { null }
    }

    /** One fixture of the scenarios: its title, its parent's title, and how it is put back. */
    data class Fixture(
        val title: String,
        val key: String,
        val parent: String? = null,
        val description: String = "",
        val cover: Boolean = false,
        /** An all-day date (ISO) the fixture stands on. */
        val allDay: String? = null,
        /**
         * Its header key: the bars lead their day's lanes (keyed bars sort before the dataset's unkeyed daily series
         * there), back in this order on every run.
         */
        val headerKey: String = ""
    )

    fun plan(store: StoreReader): List<Mutation> {
        val out = ArrayList<Mutation>()
        val inbox = store.lists.values.first { it.kind == ListKind.LIST_KIND_INBOX && it.deleted_at == null }.id
        val listIds = planLists(store, out)
        val tagIds = planTags(store, out)
        planTasks(store, inbox, listIds, tagIds, out)
        planFixtures(store, inbox, out)
        return out
    }

    private fun planLists(store: StoreReader, out: MutableList<Mutation>): Map<String, String> {
        val live = store.lists.values.filter { it.deleted_at == null && it.kind == ListKind.LIST_KIND_CUSTOM }
        val ids = HashMap<String, String>()
        LISTS.forEachIndexed { i, spec ->
            val parentId = spec.parent?.let { ids.getValue(it) }.orEmpty()
            val found = live.firstOrNull { it.name == spec.name && it.parent_id == parentId }
            if (found != null) {
                ids[spec.path] = found.id
                return@forEachIndexed
            }
            val id = ids()
            ids[spec.path] = id
            val list = PbList(
                id = id,
                parent_id = parentId,
                name = spec.name,
                color = spec.color,
                sort_key = "L${i.toString().padStart(2, '0')}V",
                kind = ListKind.LIST_KIND_CUSTOM,
                cover = if (spec.cover) COVER else null
            )
            val paths =
                listOf("parent_id", "name", "color", "emoji", "sort_key", "kind") +
                    if (spec.cover) listOf("cover") else emptyList()
            out +=
                Mutation(
                    client_mut_id = ids(),
                    entity = EntityKind.ENTITY_KIND_LIST,
                    id = id,
                    op = Op.OP_CREATE,
                    mask = FieldMask(paths),
                    list = list
                )
        }
        return ids
    }

    private fun planTags(store: StoreReader, out: MutableList<Mutation>): List<String> = TAGS.mapIndexed { i, name ->
        store.tags.values.firstOrNull { it.name == name && it.deleted_at == null }?.id ?: ids().also { id ->
            val tag = Tag(id = id, name = name, color = "", sort_key = "T${i}V")
            out += Mutation(
                client_mut_id = ids(),
                entity = EntityKind.ENTITY_KIND_TAG,
                id = id,
                op = Op.OP_CREATE,
                mask = FieldMask(listOf("name", "color", "sort_key")),
                tag = tag
            )
        }
    }

    private fun planTasks(
        store: StoreReader,
        inbox: String,
        listIds: Map<String, String>,
        tagIds: List<String>,
        out: MutableList<Mutation>
    ) {
        // The generated tasks are recognised by their title, `<phrase> <n>`; a task the scenarios trashed stays trashed.
        val have = HashMap<Int, Task>()
        for (t in store.tasks.values) {
            val n = t.title.substringAfterLast(' ').toIntOrNull() ?: continue
            if (n in 0 until TASKS && t.title == title(n)) have[n] = t
        }
        val made = HashMap<Int, String>()
        val lists = listOf(inbox) + LISTS.map { listIds.getValue(it.path) }
        for (n in 0 until TASKS) {
            have[n]?.let {
                made[n] = it.id
                continue
            }
            val parentN = parentOf(n)
            val id = ids()
            made[n] = id
            val task = generated(n, id, parentN?.let { made.getValue(it) }.orEmpty(), lists[(n / BLOCK) % lists.size])
            out += create(task)
            if (n % TAG_EVERY ==
                0
            ) {
                out += addTag(id, tagIds[(n / TAG_EVERY) % tagIds.size], Ids::uuidv5).copy(client_mut_id = ids())
            }
        }
    }

    /** The parent of task [n] in its block of ten: odd blocks are flat, even ones hold a parent with three levels under it. */
    internal fun parentOf(n: Int): Int? {
        if ((n / BLOCK) % 2 == 1) return null
        val base = n - n % BLOCK
        return when (n % BLOCK) {
            1, 2 -> base
            3 -> base + 2
            4 -> base + 3
            else -> null
        }
    }

    internal fun title(n: Int): String = "${PHRASES[n % PHRASES.size]} $n"

    private fun generated(n: Int, id: String, parentId: String, listId: String): Task {
        val sub = parentId.isNotEmpty()
        val status = when {
            !sub && n % BLOCK == 9 && n % 40 == 9 -> TaskStatus.TASK_STATUS_NOTE

            n % 37 == 5 -> TaskStatus.TASK_STATUS_DONE

            n % 53 == 6 -> TaskStatus.TASK_STATUS_WONT_DO

            // Backlog only on tasks without subtasks (a scheduled subtask of a backlog task is not a state the app makes).
            !sub && n % 41 == 7 && ((n / BLOCK) % 2 == 1 || n % BLOCK >= 5) -> TaskStatus.TASK_STATUS_BACKLOG

            else -> TaskStatus.TASK_STATUS_TODO
        }
        val canSchedule = status != TaskStatus.TASK_STATUS_NOTE && status != TaskStatus.TASK_STATUS_BACKLOG
        val scheduled = canSchedule && if (sub) n % 30 == 1 else n % 3 == 0
        val repeating = scheduled && !sub && status == TaskStatus.TASK_STATUS_TODO && n % 90 == 0
        val description = when {
            n % LONG_EVERY == 3 -> longMarkdown(n)
            n % 11 == 0 -> mediumMarkdown(n)
            else -> ""
        }
        var task = Task(
            id = id,
            list_id = listId,
            parent_task_id = parentId,
            title = title(n),
            description_md = description,
            status = status,
            priority = if (status == TaskStatus.TASK_STATUS_NOTE) 0 else (n * 3) % 4,
            sort_key = "N${n.toString().padStart(5, '0')}V",
            schedule_kind = ScheduleKind.SCHEDULE_KIND_NONE,
            cover = if (!sub && n % 73 == 0) COVER else null
        )
        if (scheduled) task = schedule(task, n)
        if (repeating) {
            val rule = RULES[(n / 90) % RULES.size]
            task = task.copy(
                rrule = rule.first,
                repeat_mode = if (rule.second) RepeatMode.REPEAT_MODE_COMPLETION else RepeatMode.REPEAT_MODE_DUE
            )
        }
        return task
    }

    /** Within three weeks of today: all-day every fifth (some over three days), else timed between 7:00 and 20:00. */
    private fun schedule(task: Task, n: Int): Task {
        val day = today.plusDays(((n * 7) % 43 - 21).toLong())
        return if (n % 5 == 0) {
            val end = if (n % 25 == 0) day.plusDays(2) else day
            task.copy(
                schedule_kind = ScheduleKind.SCHEDULE_KIND_ALL_DAY,
                start_date = day.toString(),
                end_date = end.toString()
            )
        } else {
            val start = day.atStartOfDay(zone).plusMinutes((7 * 60 + (n * 37) % (13 * 60)).toLong()).toInstant()
            val minutes = 30 + (n % 4) * 30
            task.copy(
                schedule_kind = ScheduleKind.SCHEDULE_KIND_TIMED,
                start_at = Instant.ofEpochMilli(start.toEpochMilli()),
                end_at = Instant.ofEpochMilli(start.toEpochMilli() + minutes * 60_000L),
                tz = zone.id
            )
        }
    }

    private fun planFixtures(store: StoreReader, inbox: String, out: MutableList<Mutation>) {
        val live = store.tasks.values.filter { it.deleted_at == null }
        val ids = HashMap<String, String>()
        for (f in FIXTURES) {
            val parentId = f.parent?.let { ids.getValue(it) }.orEmpty()
            val found = live.firstOrNull { it.title == f.title }
            val want = Task(
                id = found?.id ?: ids(),
                list_id = inbox,
                parent_task_id = parentId,
                title = f.title,
                description_md = f.description,
                status = TaskStatus.TASK_STATUS_TODO,
                priority = 0,
                sort_key = f.key,
                schedule_kind = if (f.allDay ==
                    null
                ) {
                    ScheduleKind.SCHEDULE_KIND_NONE
                } else {
                    ScheduleKind.SCHEDULE_KIND_ALL_DAY
                },
                start_date = f.allDay.orEmpty(),
                end_date = f.allDay.orEmpty(),
                header_sort_key = f.headerKey,
                cover = if (f.cover) COVER else null
            )
            ids[f.title] = want.id
            if (found == null) {
                out += create(want)
                continue
            }
            val changed = FIXTURE_FIELDS.filter { field(found, it) != field(want, it) }
            if (changed.isNotEmpty()) {
                out += Mutation(
                    client_mut_id = ids(),
                    entity = EntityKind.ENTITY_KIND_TASK,
                    id = found.id,
                    op = Op.OP_UPDATE,
                    mask = FieldMask(changed),
                    task = want
                )
            }
        }
        // What the capture scenario wrote last time goes to the trash (it keeps a run's own title).
        for (t in live.filter { it.title.startsWith(CAPTURED) }) {
            out +=
                Mutation(
                    client_mut_id = ids(),
                    entity = EntityKind.ENTITY_KIND_TASK,
                    id = t.id,
                    op = Op.OP_DELETE,
                    trash_batch_id = ids()
                )
        }
        // The Trash screen has something to show: one task, trashed once.
        if (store.tasks.values.none { it.title == TRASHED && it.deleted_at != null }) {
            val id = ids()
            out +=
                create(
                    Task(
                        id = id,
                        list_id = inbox,
                        title = TRASHED,
                        status = TaskStatus.TASK_STATUS_TODO,
                        schedule_kind = ScheduleKind.SCHEDULE_KIND_NONE,
                        sort_key = "Z1V"
                    )
                )
            out +=
                Mutation(
                    client_mut_id = ids(),
                    entity = EntityKind.ENTITY_KIND_TASK,
                    id = id,
                    op = Op.OP_DELETE,
                    trash_batch_id = ids()
                )
        }
    }

    private fun field(t: Task, path: String): Any? = when (path) {
        "list_id" -> t.list_id

        "parent_task_id" -> t.parent_task_id

        "description_md" -> t.description_md

        "status" -> t.status

        "priority" -> t.priority

        "sort_key" -> t.sort_key

        "schedule_kind" -> if (t.schedule_kind ==
            ScheduleKind.SCHEDULE_KIND_UNSPECIFIED
        ) {
            ScheduleKind.SCHEDULE_KIND_NONE
        } else {
            t.schedule_kind
        }

        "start_date" -> t.start_date

        "end_date" -> t.end_date

        "start_at" -> t.start_at

        "end_at" -> t.end_at

        "tz" -> t.tz

        "rrule" -> t.rrule

        "header_sort_key" -> t.header_sort_key

        "cover" -> t.cover?.ref

        else -> error("no field $path")
    }

    private fun create(task: Task): Mutation = Mutation(
        client_mut_id = ids(),
        entity = EntityKind.ENTITY_KIND_TASK,
        id = task.id,
        op = Op.OP_CREATE,
        mask = FieldMask(TASK_FIELDS),
        task = task
    )

    companion object {
        const val TASKS = 5_000
        const val BLOCK = 10
        const val TAG_EVERY = 6
        const val LONG_EVERY = 250
        const val TRASHED = "Smoke trashed"

        /** The day the reorder scenario's bars stand on: far from the dataset's weeks, so nothing else is there. */
        const val BAR_DAY = "2031-03-12"
        val BAR_KEY_A: String = SortKeys.between(null, null)
        val BAR_KEY_B: String = SortKeys.between(BAR_KEY_A, null)

        /** The checklist fixtures' description (the toggle and the copy scenarios have one each). */
        const val CHECKLIST = "## Checklist\n\n- [ ] First item\n- [ ] Second item\n"

        /** The capture scenario's titles start so (`CaptureSmokeTest`); the next run trashes them. */
        const val CAPTURED = "Smoke capture"

        /** The cover of the lists and tasks that have one (the picker scenario may reach the real proxy; these never do). */
        val COVER = TaskCover(
            source = CoverSource.COVER_SOURCE_UNSPLASH,
            ref = "https://images.unsplash.com/photo-1500530855697-b586d89ba3ee?ixid=smoke",
            color = "#40593c",
            focus_x = 50,
            focus_y = 50,
            photo_id = "smoke-cover",
            author_name = "Smoke Photographer",
            author_username = "smoke"
        )

        val LISTS = listOf(
            ListSpec("Work", "blue", cover = true),
            ListSpec("Work/Projects", "green"),
            ListSpec("Work/Projects/Atlas", "purple"),
            ListSpec("Work/Projects/Atlas/Research", "pink"),
            ListSpec("Work/Meetings", "amber"),
            ListSpec("Home", "orange", cover = true),
            ListSpec("Home/Garden", "green"),
            ListSpec("Home/Garden/Vegetables", "green"),
            ListSpec("Reading", "amber"),
            ListSpec("Errands", "red"),
            ListSpec("Journal", "pink"),
            ListSpec("Someday", "neutral")
        )

        val TAGS = listOf("focus", "calls", "waiting", "errand", "deep-work", "review")

        /** The rules of the repeating tasks (the canonical subset, ADR 0017) and whether they repeat from completion. */
        val RULES = listOf(
            "FREQ=DAILY" to false,
            "FREQ=WEEKLY;BYDAY=MO,WE,FR" to false,
            "FREQ=MONTHLY;BYMONTHDAY=15" to false,
            "FREQ=WEEKLY;INTERVAL=2" to false,
            "FREQ=DAILY;INTERVAL=3" to true
        )

        val PHRASES = listOf(
            "Review the quarterly budget", "Call the dentist", "Draft the project brief", "Water the vegetables",
            "Send the invoice", "Read a chapter", "Plan the sprint", "Buy groceries", "Fix the bike light",
            "Write the weekly summary", "Prepare the slides", "Book the train tickets", "Clean the garage",
            "Reply to Anna", "Update the roadmap", "Renew the passport", "Back up the laptop", "Order printer ink",
            "Сходить в магазин", "Позвонить маме", "Разобрать почту", "Подготовить отчёт"
        )

        val FIXTURES = listOf(
            Fixture("Smoke scratch", "A01V"),
            Fixture("Smoke complete me", "A02V"),
            Fixture("Smoke place me", "A03V"),
            Fixture("Smoke drag me", "A031V"),
            Fixture("Smoke format", "A011V"),
            Fixture("Smoke checklist", "A04V", description = CHECKLIST),
            Fixture("Smoke copy", "A041V", description = CHECKLIST),
            Fixture("Smoke reorder A", "A05V"),
            Fixture("Smoke reorder B", "A06V"),
            Fixture("Smoke cover", "A07V", description = longMarkdown(0), cover = true),
            Fixture("Smoke parent", "A08V", description = "The parent of the breadcrumbs scenario."),
            Fixture("Smoke child", "A01V", parent = "Smoke parent"),
            Fixture("Smoke grandchild", "A01V", parent = "Smoke child"),
            // The all-day reorder scenario: two bars alone on a far day (reached through Search's calendar button).
            Fixture("Smoke bar A", "A09V", allDay = BAR_DAY, headerKey = BAR_KEY_A),
            Fixture("Smoke bar B", "A091V", allDay = BAR_DAY, headerKey = BAR_KEY_B)
        )

        val TASK_FIELDS = listOf(
            "list_id", "parent_task_id", "title", "description_md", "status", "priority", "sort_key", "schedule_kind",
            "start_date", "end_date", "start_at", "end_at", "tz", "rrule", "repeat_mode", "exdates", "reminders",
            "header_sort_key", "cover"
        )

        private val FIXTURE_FIELDS = listOf(
            "list_id", "parent_task_id", "description_md", "status", "priority", "sort_key", "schedule_kind",
            "start_date", "end_date", "start_at", "end_at", "tz", "rrule", "cover", "header_sort_key"
        )

        /** A short description: a heading, a paragraph with bold and a link, a checklist. */
        fun mediumMarkdown(n: Int): String = buildString {
            append("## Notes for $n\n\n")
            append("Some **bold** words, some *italic* ones and a [link](https://todopia.app/$n).\n\n")
            append("- [ ] Check the numbers\n- [x] Ask Anna\n- [ ] Send it\n\n")
            append("1. First\n2. Second\n\n> A quote to remember.\n")
        }

        /** A description of about 30 000 characters: sections of headings, paragraphs, checklists, lists and code. */
        fun longMarkdown(n: Int): String = buildString {
            var s = 0
            while (length < LONG_LENGTH) {
                append("# Section ${s + 1} of $n\n\n")
                append("## Background\n\n")
                repeat(3) {
                    append("This paragraph talks about **important** things, with *emphasis*, `inline code` and ")
                    append("a [reference](https://example.com/$n/$s/$it). Это строка по-русски для проверки текста. ")
                    append("It goes on for a while so the editor has real wrapping work to do on a narrow screen.\n\n")
                }
                append("### Checklist\n\n")
                repeat(5) { append("- [${if (it % 2 == 0) " " else "x"}] Step ${it + 1} of section ${s + 1}\n") }
                append("\n- A bullet\n  - A nested bullet\n- Another bullet\n\n")
                append("```\nval answer = 42\nprintln(answer)\n```\n\n")
                s++
            }
        }

        private const val LONG_LENGTH = 30_000
    }
}
