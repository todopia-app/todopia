package com.todopia.feature.appwidget

import com.todopia.core.Clock
import com.todopia.model.settings.Preferences
import com.todopia.model.settings.preferences
import com.todopia.model.store.MapPlannerReader
import com.todopia.model.store.PlannerReader
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.util.Locale
import todopia.sync.v1.List as PbList
import todopia.sync.v1.ListKind
import todopia.sync.v1.RepeatMode
import todopia.sync.v1.ScheduleKind
import todopia.sync.v1.Task
import todopia.sync.v1.TaskStatus
import todopia.sync.v1.TimeFormat
import todopia.sync.v1.UserSettings

// Fixtures of the widget tests: small rows built with the wire classes' `copy`, an environment with English words.

internal val BERLIN: ZoneId = ZoneId.of("Europe/Berlin")

/** Monday 23 November 2026, 11:00 in Berlin. */
internal const val NOW = "2026-11-23T10:00:00Z"

internal fun day(iso: String): Int = LocalDate.parse(iso).toEpochDay().toInt()

internal fun at(iso: String): Instant = Instant.parse(iso)

internal fun task(
    id: String,
    listId: String = "",
    status: TaskStatus = TaskStatus.TASK_STATUS_TODO,
    title: String = id
) = Task(id = id, list_id = listId, status = status, title = title, sort_key = id)

internal fun timed(
    id: String,
    start: String,
    end: String,
    tz: String = "Europe/Berlin",
    status: TaskStatus = TaskStatus.TASK_STATUS_TODO
) = task(id, status = status).copy(
    schedule_kind = ScheduleKind.SCHEDULE_KIND_TIMED,
    start_at = at(start),
    end_at = at(end),
    tz = tz
)

internal fun allDay(id: String, from: String, to: String = from, status: TaskStatus = TaskStatus.TASK_STATUS_TODO) =
    task(id, status = status).copy(
        schedule_kind = ScheduleKind.SCHEDULE_KIND_ALL_DAY,
        start_date = from,
        end_date = to
    )

internal fun repeatingAllDay(id: String, rule: String, from: String) =
    allDay(id, from).copy(rrule = rule, repeat_mode = RepeatMode.REPEAT_MODE_DUE)

internal fun list(id: String, color: String = "") =
    PbList(id = id, color = color, kind = ListKind.LIST_KIND_CUSTOM, sort_key = id)

internal fun reader(
    tasks: List<Task>,
    lists: List<PbList> = emptyList(),
    settings: UserSettings? = null
): PlannerReader = MapPlannerReader(
    lists = lists.associateBy { it.id },
    tasks = tasks.associateBy { it.id },
    settings = settings
)

internal val H12 = UserSettings(time_format = TimeFormat.TIME_FORMAT_H12)
internal val H24 = UserSettings(time_format = TimeFormat.TIME_FORMAT_H24)

internal fun prefs(settings: UserSettings? = H12): Preferences = preferences(settings, Locale.US)

/** English words, so the model tests need no resources. */
internal object FakeStrings : WidgetStrings {
    override val today = "Today"
    override val tomorrow = "Tomorrow"
    override val nothingPlanned = "Nothing planned"
    override val allDone = "All done"
    override val untitled = "Untitled task"

    override fun more(count: Int) = "+$count"

    override fun complete(title: String) = "Complete $title"

    override fun reopen(title: String) = "Reopen $title"

    override fun progress(done: Int, total: Int) = "Done: $done of $total"

    override fun earlier(open: Int) = if (open == 0) "Earlier" else "Earlier · $open"

    override fun daysChip(days: Int) = "${days}d"
}

internal fun env(
    tasks: List<Task>,
    lists: List<PbList> = emptyList(),
    settings: UserSettings? = H12,
    now: String = NOW,
    systemDark: Boolean = false,
    size: WidgetSize? = null,
    fontScale: Float = 1f
) = WidgetEnv(
    reader = reader(tasks, lists, settings),
    prefs = prefs(settings),
    zone = BERLIN,
    locale = Locale.US,
    now = at(now),
    systemDark = systemDark,
    fontScale = fontScale,
    strings = FakeStrings,
    size = size
)

internal fun clockAt(iso: String): Clock = Clock { at(iso) }

internal fun day(config: WidgetConfig, e: WidgetEnv) =
    WidgetModel.build(config.copy(kind = WidgetKind.DAY), e) as DayContent

internal fun days(config: WidgetConfig, e: WidgetEnv) =
    WidgetModel.build(config.copy(kind = WidgetKind.DAYS), e) as DaysContent

internal fun week(config: WidgetConfig, e: WidgetEnv) =
    WidgetModel.build(config.copy(kind = WidgetKind.WEEK), e) as WeekContent

internal fun calendar(config: WidgetConfig, e: WidgetEnv, state: WidgetState = WidgetState.NONE) =
    WidgetModel.build(config.copy(kind = WidgetKind.CALENDAR), e, state = state) as CalendarContent

internal val DEFAULT_CALENDAR = WidgetConfig(WidgetKind.CALENDAR)
internal val DEFAULT_DAY = WidgetConfig(WidgetKind.DAY)
internal val DEFAULT_DAYS = WidgetConfig(WidgetKind.DAYS)
internal val DEFAULT_WEEK = WidgetConfig(WidgetKind.WEEK)
