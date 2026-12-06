package com.todopia.feature.tasks

import com.todopia.appponents.PlannerSnapshot
import com.todopia.model.settings.Preferences
import com.todopia.model.settings.preferences
import com.todopia.model.store.MapPlannerReader
import java.time.Instant
import java.time.ZoneId
import java.util.Locale
import todopia.sync.v1.List as PbList
import todopia.sync.v1.ListKind
import todopia.sync.v1.ScheduleKind
import todopia.sync.v1.Tag
import todopia.sync.v1.Task
import todopia.sync.v1.TaskStatus
import todopia.sync.v1.TaskTag

/**
 * A small seeded store for previews and tests: the Inbox, Work with a nested Roadmap (and its own Launch), Home; open
 * tasks of every priority, subtasks, a repeating task, a note, tasks on the calendar (hidden by default), done and
 * won't-do tasks, two tags. Ids are the names below (`inbox`, `work`, `t-report` ...).
 */
internal object TasksPreviewData {
    /** The clock of the seed: its done tasks are inside the "Completed" window. */
    val NOW: Instant = Instant.parse("2026-11-23T09:00:00Z")
    val ZONE: ZoneId = ZoneId.of("UTC")

    private fun list(id: String, name: String, sortKey: String, color: String, parent: String = "") = PbList(
        id = id,
        name = name,
        sort_key = sortKey,
        color = color,
        parent_id = parent,
        kind = ListKind.LIST_KIND_CUSTOM
    )

    private fun task(
        id: String,
        listId: String,
        title: String,
        sortKey: String,
        parent: String = "",
        priority: Int = 0,
        status: TaskStatus = TaskStatus.TASK_STATUS_TODO
    ) = Task(
        id = id,
        list_id = listId,
        title = title,
        sort_key = sortKey,
        parent_task_id = parent,
        priority = priority,
        status = status
    )

    private fun Task.closed(at: String) = copy(completed_at = Instant.parse(at))

    private fun Task.onTheCalendar() = copy(
        schedule_kind = ScheduleKind.SCHEDULE_KIND_ALL_DAY,
        start_date = "2026-11-23",
        end_date = "2026-11-23"
    )

    val lists: List<PbList> = listOf(
        PbList(id = "inbox", name = "Inbox", sort_key = "a0", color = "neutral", kind = ListKind.LIST_KIND_INBOX),
        list("work", "Work", "a1", "blue"),
        list("roadmap", "Roadmap", "a0", "green", parent = "work"),
        list("launch", "Launch", "a0", "purple", parent = "roadmap"),
        list("home", "Home", "a2", "orange"),
        list("someday", "Someday", "a3", "pink")
    )

    val tasks: List<Task> = listOf(
        task("t-milk", "inbox", "Buy milk", "a0"),
        task("t-dentist", "inbox", "Call the dentist", "a1", priority = 3),
        task("t-ideas", "inbox", "Gift ideas", "a2", status = TaskStatus.TASK_STATUS_NOTE),
        task("t-report", "work", "Write the report", "a0", priority = 2)
            .copy(description_md = "The [spec](att:att-1) is attached."),
        task("t-outline", "work", "Outline", "a0", parent = "t-report", priority = 1),
        task("t-draft", "work", "Draft", "a1", parent = "t-report"),
        task("t-sent", "work", "Send the draft", "a2", parent = "t-report", status = TaskStatus.TASK_STATUS_DONE)
            .closed("2026-11-22T10:00:00Z"),
        task("t-review", "work", "Review pull requests", "a1", priority = 1),
        task("t-standup", "work", "Standup", "a2").onTheCalendar(),
        task("t-weekly", "work", "Weekly review", "a3").onTheCalendar().copy(rrule = "FREQ=WEEKLY"),
        task("t-invoice", "work", "Send the invoice", "a4", status = TaskStatus.TASK_STATUS_DONE)
            .closed("2026-11-20T10:00:00Z"),
        task("t-licence", "work", "Renew the licence", "a5", status = TaskStatus.TASK_STATUS_WONT_DO)
            .closed("2026-11-19T10:00:00Z"),
        task("t-q1", "roadmap", "Plan the first quarter", "a0", priority = 3),
        task("t-beta", "launch", "Invite the beta users", "a0"),
        task("t-kitchen", "home", "Clean the kitchen", "a0"),
        task("t-bulbs", "home", "Change the light bulbs", "a1", priority = 2)
    )

    val tags: List<Tag> = listOf(
        Tag(id = "g-home", name = "home", color = "green"),
        Tag(id = "g-urgent", name = "urgent", color = "red")
    )

    val taskTags: List<TaskTag> = listOf(
        TaskTag(id = "t-kitchen+g-home", task_id = "t-kitchen", tag_id = "g-home"),
        TaskTag(id = "t-bulbs+g-home", task_id = "t-bulbs", tag_id = "g-home"),
        TaskTag(id = "t-dentist+g-urgent", task_id = "t-dentist", tag_id = "g-urgent")
    )

    /** Everything above as a store, at [revision]. */
    fun reader(lists: List<PbList> = this.lists, tasks: List<Task> = this.tasks, revision: Long = 1): MapPlannerReader =
        MapPlannerReader(
            lists = lists.associateBy { it.id },
            tasks = tasks.associateBy { it.id },
            tags = tags.associateBy { it.id },
            taskTags = taskTags.associateBy { it.id },
            revision = revision
        )

    /** The default preferences with "Completed" visible (a new user's default hides it). */
    fun prefs(): Preferences = preferences(null, Locale.US).copy(hideCompleted = false)

    fun snapshot(reader: MapPlannerReader = reader(), prefs: Preferences = prefs()) =
        PlannerSnapshot(reader, prefs, ZONE, Locale.US, NOW)
}
