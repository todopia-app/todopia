// No web twin: the Calendar sheet's state and its writes (spec 2026-11-25 §5). Every edit is computed from a store read made
// just before it and is one write through [SheetIo]; edits run one at a time (a second tap waits for the first's write and
// re-read), so quick taps add up instead of being lost. A dropped slot shows at once ([pending]) until the store has it.
package com.todopia.feature.appwidget

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.todopia.core.epochDayOfIso
import com.todopia.core.localDateOfEpochDay
import com.todopia.core.toIso
import com.todopia.model.repeat.DeleteScope
import com.todopia.model.schedule.Schedule
import com.todopia.model.schedule.ScheduleCtx
import com.todopia.model.schedule.slotSchedule
import com.todopia.ui.theme.ListHue
import com.todopia.ui.theme.Priority
import java.time.Instant
import java.time.ZoneId
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/** What the sheet reads and writes: the app's store through the widgets' seams (the activity's), fakes in tests. */
internal interface SheetIo {
    /** The sheet's data for the task [taskId] (its [occurrence]) or, creating, the day [dayIso]; null: the task is gone. */
    suspend fun load(dayIso: String, taskId: String?, occurrence: String?): SheetData?

    suspend fun reschedule(taskId: String, occurrence: String?, schedule: Schedule): String?

    /** Returns the task that now shows the asked state (an occurrence's closed copy), null when nothing ran. */
    suspend fun toggleDone(taskId: String, occurrence: String?, done: Boolean): String?

    suspend fun create(title: String, schedule: Schedule)

    /**
     * Deletes the task (to the trash), or — [scope] given — the occurrence [occurrence] of a repeating one by the delete
     * question's answer. True when it ran.
     */
    suspend fun delete(taskId: String, occurrence: String?, scope: DeleteScope?): Boolean

    fun now(): Instant

    /** Whether the account may edit now ([WidgetActions.canEdit]): false, no write runs and the sheet says so. */
    suspend fun canEdit(): Boolean = true

    /** The week start the All day switch's rules read (`Preferences.weekStart`). */
    val weekStart: Int
}

/** What the sheet shows of its task (or of the new task's draft): its schedule placed on its day, and its look. */
internal data class Subject(
    val schedule: Schedule,
    val dayIso: String,
    val slot: Slot?,
    val look: CardLook,
    val priority: Priority,
    val mark: RowMark
) {
    val allDay: Boolean get() = schedule is Schedule.AllDay
}

internal class SheetState(val seed: SheetSeed, private val io: SheetIo) {
    var taskId: String? = seed.taskId
        private set
    var occurrence: String? = seed.occurrence
        private set

    /** The latest store read; null until the first one has arrived (the seed draws meanwhile). */
    var data by mutableStateOf<SheetData?>(null)
        private set

    /** The task was deleted (or lost its date) elsewhere: the sheet closes. */
    var gone by mutableStateOf(false)
        private set

    /** A dropped slot shown until the store has it. */
    var pending by mutableStateOf<Slot?>(null)
        private set

    /** Creating: the new task's schedule (a slot of the seed's hour, the default length once the data says it). */
    private var draft by mutableStateOf<Schedule?>(null)

    /** Creating: the task was created (a second Add before the sheet is gone creates nothing). */
    private var created = false

    private val lock = Mutex()

    /**
     * Editing is paused on the account and the sheet says so: an edit was refused, or a new task's sheet read it (no
     * title field then, nothing typed in vain). Cleared once access is back ([recheckAccess], the next read or edit).
     */
    var paused by mutableStateOf(false)
        private set

    /** Whether the account could edit at the last read or edit (a completion's voice plays only then). */
    var canEdit by mutableStateOf(true)
        private set

    /** True when the account may edit; else the notice shows and the caller writes nothing (a dropped slot goes back). */
    private suspend fun mayEdit(): Boolean {
        canEdit = io.canEdit()
        if (canEdit) {
            paused = false
            return true
        }
        paused = true
        pending = null
        return false
    }

    /** Adding a new task (the seed's empty hour) until another task of the day is picked. */
    var creating by mutableStateOf(seed.creating)
        private set

    /** What the sheet shows now: the store's task, the draft, or (before the first read) the seed. */
    val subject: Subject?
        get() {
            val d = data
            if (creating) {
                val schedule = draft ?: return seedSubject()
                val zone = d?.zone ?: ZoneId.systemDefault()
                val (day, slot) = SheetModel.placeOf(schedule, zone) ?: return seedSubject()
                return Subject(
                    schedule,
                    day.toIso(),
                    slot,
                    CardLook(seed.title, ListHue.Neutral, 1f),
                    Priority.None,
                    RowMark.OPEN
                )
            }
            val task = d?.task ?: return seedSubject()
            return Subject(
                task.schedule,
                task.day.toIso(),
                pending ?: task.slot,
                CardLook(task.title, task.hue, task.fade, task.mark, task.priority),
                task.priority,
                task.mark
            )
        }

    /** The first read: the edits wait for it (they need the store's schedule and zone). */
    suspend fun start() = lock.withLock { load() }

    /** Asks whether the account may edit again (the sheet asks while [paused]): access back clears the notice. */
    suspend fun recheckAccess() = lock.withLock {
        canEdit = io.canEdit()
        if (canEdit) paused = false
    }

    /** A read: the first, and one after every write. */
    private suspend fun load() {
        val shownDay = subject?.dayIso ?: seed.dayIso
        val next = io.load(shownDay, taskId, occurrence)
        canEdit = io.canEdit()
        // A new task's sheet that cannot be saved shows the notice in place of its title field; a sheet on a task waits for
        // an edit to say it. Access back: the notice goes.
        if (!canEdit && creating) paused = true
        if (canEdit) paused = false
        if (next == null) {
            if (!creating) gone = true
            return
        }
        // The store names the task the sheet shows now (an occurrence that stopped being one is the task itself).
        next.task?.let {
            taskId = it.id
            occurrence = it.occurrence
        }
        if (creating && draft == null) {
            val start = seed.startMin ?: (DEFAULT_START_HOUR * MINUTES_PER_HOUR)
            val length = minOf(next.defaultDurationMin, DAY_MIN - start)
            val day = epochDayOfIso(seed.dayIso)?.let(::localDateOfEpochDay) ?: next.day
            draft = slotSchedule(day, start, length, next.zone)
        }
        data = next
        pending = null
    }

    /** A drop (or an accessibility action) on the timeline. */
    suspend fun commitSlot(slot: Slot) = edit { s, zone ->
        val place = SheetModel.placeOf(s, zone) ?: return@edit null
        pending = slot.takeIf { !creating }
        SheetEdits.scheduleOf(place.first, slot, zone)
    }

    /** The quick shifts: [minutes] earlier or later. */
    suspend fun shift(minutes: Int) = edit { s, zone ->
        val slot = SheetModel.placeOf(s, zone)?.second
        if (slot != null) {
            val day = SheetModel.placeOf(s, zone)?.first ?: return@edit null
            SheetEdits.shifted(slot, minutes)?.let { SheetEdits.scheduleOf(day, it, zone) }
        } else {
            SheetEdits.shiftedSchedule(s, zone, minutes)
        }
    }

    /** The day arrows: [days] whole days, the times kept. */
    suspend fun stepDay(days: Int) = edit { s, zone -> SheetEdits.dayStep(s, zone, days) }

    /** The All day switch. */
    suspend fun setAllDay(on: Boolean) = edit { s, zone ->
        SheetEdits.allDay(s, on, ScheduleCtx(zone, io.now(), data?.defaultDurationMin ?: DEFAULT_LENGTH, io.weekStart))
    }

    /**
     * The checkbox: completes an open task, reopens a closed one, as the store has it now. Closing an occurrence of a
     * series makes a closed copy: the sheet follows the copy, so its box stays ticked and a second tap reopens it.
     */
    suspend fun toggleDone() = lock.withLock {
        if (!mayEdit() || !refresh()) return@withLock
        val id = taskId ?: return@withLock
        val mark = subject?.mark ?: return@withLock
        val holder = io.toggleDone(id, occurrence, mark == RowMark.OPEN)
        follow(id, holder)
        load()
    }

    /**
     * Another card's box on the timeline: completes or reopens that task as the store has it now; the sheet stays on its
     * own task.
     */
    suspend fun toggleOther(key: String) = lock.withLock {
        if (!mayEdit() || !refresh()) return@withLock
        val item = data?.others?.firstOrNull { it.key == key } ?: return@withLock
        io.toggleDone(item.taskId, item.occurrence, item.mark == RowMark.OPEN)
        load()
    }

    /** Whether the delete asks which occurrences (the task is an occurrence of a repeating series). */
    val repeats: Boolean get() = !creating && occurrence != null

    /**
     * Deletes the sheet's task ([scope]: the answer for an occurrence of a series, see [repeats]); the sheet closes once it
     * ran.
     */
    suspend fun delete(scope: DeleteScope?) = lock.withLock {
        if (creating || !mayEdit() || !refresh()) return@withLock
        val id = taskId ?: return@withLock
        if (io.delete(id, occurrence, scope.takeIf { repeats })) gone = true else load()
    }

    /**
     * Creates the new task titled [title] (trimmed); a blank title creates nothing, nor does a second Add. True when it
     * was created.
     */
    suspend fun create(title: String): Boolean = lock.withLock {
        val name = title.trim()
        val schedule = draft ?: return@withLock false
        if (!creating || created || name.isEmpty() || !mayEdit()) return@withLock false
        io.create(name, schedule)
        created = true
        true
    }

    /**
     * One edit: the next schedule from the store's current one (read again first: sync may have moved the task while the
     * sheet was open), written (or, creating, kept as the draft), then read back.
     */
    private suspend fun edit(next: (Schedule, ZoneId) -> Schedule?) = lock.withLock {
        if (!mayEdit() || !refresh()) return@withLock
        val current = subject?.schedule ?: return@withLock
        val zone = data?.zone ?: return@withLock
        val schedule = next(current, zone)
        if (schedule == null || schedule == current) {
            pending = null
            return@withLock
        }
        if (creating) {
            draft = schedule
        } else {
            val id = taskId ?: return@withLock
            follow(id, io.reschedule(id, occurrence, schedule))
        }
        load()
    }

    /**
     * Moves the sheet to another task of the day (a tap on its card in the timeline): its edits, box and Open act on it
     * from now on; a draft being added is dropped.
     */
    suspend fun select(taskId: String, occurrence: String?) = lock.withLock {
        if (taskId == this.taskId && occurrence == this.occurrence) return@withLock
        creating = false
        draft = null
        this.taskId = taskId
        this.occurrence = occurrence
        pending = null
        load()
    }

    /** Before an edit of an existing task, the store's latest (creating edits only the draft); false when it is gone. */
    private suspend fun refresh(): Boolean {
        if (creating) return true
        load()
        return !gone
    }

    /** A write of [id] answered [holder]: another task holds it now (an occurrence's copy), which the sheet follows. */
    private fun follow(id: String, holder: String?) {
        if (holder != null && holder != id) {
            taskId = holder
            occurrence = null
        }
    }

    private fun seedSubject(): Subject {
        val start = seed.startMin
        val slot = start?.let { Slot(it, seed.endMin ?: minOf(DAY_MIN, it + DEFAULT_LENGTH)) }
        val schedule = if (slot == null) Schedule.AllDay(seed.dayIso, seed.dayIso) else Schedule.None
        return Subject(
            schedule,
            seed.dayIso,
            slot,
            CardLook(seed.title, seed.hue, 1f, seed.mark, seed.priority),
            seed.priority,
            seed.mark
        )
    }

    private companion object {
        const val DEFAULT_LENGTH = 60
    }
}
