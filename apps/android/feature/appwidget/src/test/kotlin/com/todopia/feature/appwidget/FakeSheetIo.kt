package com.todopia.feature.appwidget

import com.todopia.model.repeat.DeleteScope
import com.todopia.model.schedule.Schedule
import com.todopia.ui.theme.ListHue
import com.todopia.ui.theme.Priority
import com.todopia.ui.theme.ThemeId
import com.todopia.ui.theme.Voice
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import kotlinx.coroutines.CompletableDeferred

internal val BERLIN_ZONE: ZoneId = ZoneId.of("Europe/Berlin")
internal val MONDAY: LocalDate = LocalDate.of(2026, 11, 23)

/** A timed schedule of [slot] on [day] in Berlin. */
internal fun slotOn(slot: Slot, day: LocalDate = MONDAY): Schedule = SheetEdits.scheduleOf(day, slot, BERLIN_ZONE)

/** The seed of a sheet on "Call" (or, with no task, a new task) on Monday 23 November. */
internal fun seed(taskId: String? = "call", occurrence: String? = null, start: Int? = 600, end: Int? = 660) = SheetSeed(
    widgetId = 1,
    taskId = taskId,
    occurrence = occurrence,
    dayIso = "2026-11-23",
    startMin = start,
    endMin = end,
    title = "Call",
    hue = ListHue.Blue,
    priority = Priority.None,
    mark = RowMark.OPEN,
    theme = ThemeId.Light.id
)

/**
 * A store of one task: its schedule changes with every write; [holder] answers who holds a write, [closedBy] who holds a
 * toggle (an occurrence's closed copy).
 */
internal class FakeSheetIo(
    var schedule: Schedule?,
    var holder: (String) -> String? = { it },
    var closedBy: (String) -> String? = { it },
    var others: List<SheetItem> = emptyList()
) : SheetIo {
    val writes = mutableListOf<Triple<String, String?, Schedule>>()
    val creates = mutableListOf<Pair<String, Schedule>>()
    val toggles = mutableListOf<Boolean>()
    val toggled = mutableListOf<Pair<String, String?>>()
    val loads = mutableListOf<Triple<String, String?, String?>>()
    val deletes = mutableListOf<Triple<String, String?, DeleteScope?>>()
    var done = false

    /** The voice the store's data names (the theme's or the user's sound). */
    var voice: Voice? = null

    /** False: editing is paused on the account (every write is refused before it runs). */
    var editable = true

    override suspend fun canEdit(): Boolean = editable

    /** While set, a read waits for it (the first frame before the store answers). */
    var gate: CompletableDeferred<Unit>? = null

    override suspend fun load(dayIso: String, taskId: String?, occurrence: String?): SheetData? {
        gate?.await()
        loads += Triple(dayIso, taskId, occurrence)
        val s = schedule
        val task = if (taskId == null || s == null) {
            null
        } else {
            val (day, slot) = SheetModel.placeOf(s, BERLIN_ZONE) ?: return null
            val mark = if (done) RowMark.DONE else RowMark.OPEN
            SheetTask(taskId, occurrence, "Call", s, day, slot, ListHue.Blue, Priority.None, mark, 1f)
        }
        if (taskId != null && task == null) return null
        val day = task?.day ?: LocalDate.parse(dayIso)
        return SheetData(
            task,
            day,
            others.filter { it.taskId != taskId },
            BERLIN_ZONE,
            hour12 = true,
            ThemeId.Light,
            defaultDurationMin = 45,
            nowMin = null,
            voice = voice
        )
    }

    override suspend fun reschedule(taskId: String, occurrence: String?, schedule: Schedule): String? {
        writes += Triple(taskId, occurrence, schedule)
        this.schedule = schedule
        return holder(taskId)
    }

    override suspend fun toggleDone(taskId: String, occurrence: String?, done: Boolean): String? {
        toggles += done
        toggled += taskId to occurrence
        this.done = done
        return closedBy(taskId)
    }

    override suspend fun create(title: String, schedule: Schedule) {
        creates += title to schedule
    }

    override suspend fun delete(taskId: String, occurrence: String?, scope: DeleteScope?): Boolean {
        deletes += Triple(taskId, occurrence, scope)
        schedule = null
        return true
    }

    override fun now(): Instant = Instant.parse(NOW)

    override val weekStart: Int = 1
}
