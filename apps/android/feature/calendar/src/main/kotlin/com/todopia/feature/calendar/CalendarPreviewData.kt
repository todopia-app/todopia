package com.todopia.feature.calendar

import com.todopia.appponents.PlannerSnapshot
import com.todopia.core.atWallTime
import com.todopia.core.toIso
import com.todopia.model.settings.preferences
import com.todopia.model.store.MapPlannerReader
import com.todopia.model.task.Priority
import com.todopia.model.view.weekStartDay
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

/**
 * A realistic week for previews, screenshots and the app's demo mode: five coloured lists; on the week of [today]
 * (weeks start on Monday) overlapping meetings, a daily stand-up (a repeating task: its later days are virtual
 * occurrences), done and won't-do tasks, a task with subtasks, one- and two-day all-day bars and a flight across
 * midnight (a timed bar). Ids are stable strings, so a screenshot is the same every time.
 */
object CalendarPreviewData {
    /** The default day: Monday 23 November 2026. */
    val TODAY: LocalDate = LocalDate.of(2026, 11, 23)

    val ZONE: ZoneId = ZoneId.of("Europe/Berlin")

    /** The store of the week of [today] in [zone]. */
    fun reader(today: LocalDate = TODAY, zone: ZoneId = ZONE, revision: Long = 1): MapPlannerReader {
        val monday = LocalDate.ofEpochDay(weekStartDay(today.toEpochDay().toInt(), 1).toLong())
        val b = Builder(zone)
        b.list(INBOX, "Inbox", "", ListKind.LIST_KIND_INBOX)
        b.list(WORK, "Work", "blue")
        b.list(PERSONAL, "Personal", "green")
        b.list(HEALTH, "Health", "red")
        b.list(HOME, "Home", "amber")
        b.list(STUDY, "Study", "purple")

        // Monday: overlapping meetings, a repeating stand-up, a done workout, a parent with subtasks.
        b.timed("standup", WORK, "Stand-up", monday, 9 * 60, 9 * 60 + 15, rrule = "FREQ=DAILY;COUNT=5")
        b.timed("design-review", WORK, "Design review", monday, 10 * 60, 11 * 60 + 30, priority = Priority.HIGH)
        b.timed("one-on-one", WORK, "1:1 with Sam", monday, 10 * 60 + 30, 11 * 60, priority = Priority.MEDIUM)
        b.timed("budget", WORK, "Budget sync", monday, 11 * 60, 12 * 60)
        b.timed("lunch", PERSONAL, "Lunch with Ana", monday, 12 * 60 + 30, 13 * 60 + 30)
        b.timed("plan-trip", PERSONAL, "Plan the trip", monday, 15 * 60, 16 * 60)
        b.child("trip-flights", "plan-trip", PERSONAL, "Book flights", TaskStatus.TASK_STATUS_DONE)
        b.child("trip-hotel", "plan-trip", PERSONAL, "Book a hotel", TaskStatus.TASK_STATUS_TODO)
        b.child("trip-pack", "plan-trip", PERSONAL, "Packing list", TaskStatus.TASK_STATUS_TODO)
        b.timed("gym", HEALTH, "Gym", monday, 7 * 60, 8 * 60, status = TaskStatus.TASK_STATUS_DONE)
        b.allDay("passport", HOME, "Renew passport", monday, monday, status = TaskStatus.TASK_STATUS_DONE)

        // Tuesday: a long block, a won't-do appointment.
        val tuesday = monday.plusDays(1)
        b.timed("report", WORK, "Write the quarterly report", tuesday, 14 * 60, 16 * 60, priority = Priority.LOW)
        b.timed(
            "dentist",
            HEALTH,
            "Dentist",
            tuesday,
            9 * 60 + 30,
            10 * 60 + 15,
            status = TaskStatus.TASK_STATUS_WONT_DO
        )
        b.timed("course", STUDY, "Kotlin course", tuesday, 19 * 60, 20 * 60 + 30)

        // Wednesday and Thursday: a two-day offsite, a parcel, a flight across midnight.
        val wednesday = monday.plusDays(2)
        b.allDay("offsite", WORK, "Team offsite", wednesday, wednesday.plusDays(1))
        b.allDay("parcel", HOME, "Pick up the parcel", wednesday, wednesday)
        b.timed("retro", WORK, "Retro", wednesday, 16 * 60, 17 * 60)
        val thursday = monday.plusDays(3)
        b.timedAcross("flight", PERSONAL, "Flight to Lisbon", thursday, 22 * 60, thursday.plusDays(1), 90)

        // Friday to Sunday.
        val friday = monday.plusDays(4)
        b.allDay("rent", HOME, "Pay the rent", friday, friday, priority = Priority.HIGH)
        b.timed("movie", PERSONAL, "Movie night", friday, 20 * 60, 22 * 60 + 30)
        b.allDay("hike", HEALTH, "Hike", monday.plusDays(5), monday.plusDays(5))
        b.timed("brunch", PERSONAL, "Brunch", monday.plusDays(6), 11 * 60, 12 * 60 + 30)
        b.timed("call-mum", PERSONAL, "Call Mum", monday.plusDays(6), 18 * 60, 18 * 60 + 30)

        return MapPlannerReader(
            lists = b.lists,
            tasks = b.tasks,
            settings = UserSettings(
                id = "settings",
                week_start = 1,
                time_format = TimeFormat.TIME_FORMAT_H12, // the preview week reads 12-hour (its tests assert "9:00 AM")
                default_duration_min = 60,
                highlight_weekends = true
            ),
            revision = revision
        )
    }

    /** A snapshot of [reader] at [minute] of [today] in [zone] ("now" 10:40 by default). */
    fun snapshot(
        today: LocalDate = TODAY,
        zone: ZoneId = ZONE,
        minute: Int = 10 * 60 + 40,
        locale: Locale = Locale.US
    ): PlannerSnapshot {
        val r = reader(today, zone)
        return PlannerSnapshot(r, preferences(r.settings, locale), zone, locale, atWallTime(today, minute, zone))
    }

    private const val INBOX = "list-inbox"
    private const val WORK = "list-work"
    private const val PERSONAL = "list-personal"
    private const val HEALTH = "list-health"
    private const val HOME = "list-home"
    private const val STUDY = "list-study"

    private class Builder(private val zone: ZoneId) {
        val lists = LinkedHashMap<String, PbList>()
        val tasks = LinkedHashMap<String, Task>()
        private var order = 0

        /** A valid sort key (base-62 digits, never ending in 0), increasing with each call. */
        private fun key(): String = "a" + (order++).toString().padStart(3, '0') + "V"

        fun list(id: String, name: String, color: String, kind: ListKind = ListKind.LIST_KIND_CUSTOM) {
            lists[id] = PbList(id = id, name = name, color = color, kind = kind, sort_key = key())
        }

        fun timed(
            id: String,
            list: String,
            title: String,
            day: LocalDate,
            from: Int,
            to: Int,
            priority: Int = Priority.NONE,
            status: TaskStatus = TaskStatus.TASK_STATUS_TODO,
            rrule: String = ""
        ) {
            tasks[id] = Task(
                id = id,
                list_id = list,
                title = title,
                status = status,
                priority = priority,
                sort_key = key(),
                schedule_kind = ScheduleKind.SCHEDULE_KIND_TIMED,
                start_at = atWallTime(day, from, zone),
                end_at = atWallTime(day, to, zone),
                tz = zone.id,
                rrule = rrule,
                repeat_mode = if (rrule.isEmpty()) RepeatMode.REPEAT_MODE_UNSPECIFIED else RepeatMode.REPEAT_MODE_DUE
            )
        }

        fun timedAcross(
            id: String,
            list: String,
            title: String,
            day: LocalDate,
            from: Int,
            endDay: LocalDate,
            to: Int
        ) {
            tasks[id] = Task(
                id = id,
                list_id = list,
                title = title,
                status = TaskStatus.TASK_STATUS_TODO,
                sort_key = key(),
                schedule_kind = ScheduleKind.SCHEDULE_KIND_TIMED,
                start_at = atWallTime(day, from, zone),
                end_at = atWallTime(endDay, to, zone),
                tz = zone.id
            )
        }

        fun allDay(
            id: String,
            list: String,
            title: String,
            from: LocalDate,
            to: LocalDate,
            priority: Int = Priority.NONE,
            status: TaskStatus = TaskStatus.TASK_STATUS_TODO
        ) {
            tasks[id] = Task(
                id = id,
                list_id = list,
                title = title,
                status = status,
                priority = priority,
                sort_key = key(),
                schedule_kind = ScheduleKind.SCHEDULE_KIND_ALL_DAY,
                start_date = from.toIso(),
                end_date = to.toIso()
            )
        }

        fun child(id: String, parent: String, list: String, title: String, status: TaskStatus) {
            tasks[id] = Task(
                id = id,
                list_id = list,
                parent_task_id = parent,
                title = title,
                status = status,
                sort_key = key()
            )
        }
    }
}
