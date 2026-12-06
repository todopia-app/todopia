package com.todopia.feature.appwidget

import com.todopia.model.schedule.Schedule
import com.todopia.model.settings.CompletionSoundChoice
import com.todopia.ui.theme.ThemeId
import com.todopia.ui.theme.Voice
import java.time.LocalDate
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import todopia.sync.v1.TaskStatus

class SheetModelTest {
    private val call = timed("call", "2026-11-23T13:30:00Z", "2026-11-23T14:30:00Z").copy(title = "Call", priority = 1)
    private val gym = timed("gym", "2026-11-23T16:00:00Z", "2026-11-23T17:00:00Z").copy(title = "Gym")

    private fun of(
        taskId: String?,
        occurrence: String? = null,
        day: String = "2026-11-23",
        vararg tasks: todopia.sync.v1.Task
    ) = SheetModel.of(day, taskId, occurrence, env(tasks.toList()), DEFAULT_CALENDAR)

    @Test
    fun aTimedTaskIsASlotOnItsDayWithTheDaysOtherItemsAsContext() {
        val data = assertNotNull(of("call", null, "2026-11-23", call, gym))
        val task = assertNotNull(data.task)
        assertEquals(LocalDate.of(2026, 11, 23), data.day)
        assertEquals(Slot(14 * 60 + 30, 15 * 60 + 30), task.slot)
        assertEquals("Call", task.title)
        assertEquals(RowMark.OPEN, task.mark)
        assertEquals(listOf("Gym"), data.others.map { it.title })
        assertEquals(11 * 60, data.nowMin)
        assertEquals(true, data.hour12)
    }

    @Test
    fun theDaysOtherItemsCascadeAsTheCalendarDoesSoTheirTextsNeverStack() {
        // 17:00-19:00, 17:30-18:00 and 18:00-18:30 Berlin beside the call: the calendar's columns (layoutDay).
        val a = timed("a", "2026-11-23T16:00:00Z", "2026-11-23T18:00:00Z").copy(title = "A")
        val b = timed("b", "2026-11-23T16:30:00Z", "2026-11-23T17:00:00Z").copy(title = "B")
        val c = timed("c", "2026-11-23T17:00:00Z", "2026-11-23T17:30:00Z").copy(title = "C")
        val data = assertNotNull(of("call", null, "2026-11-23", call, a, b, c))
        assertEquals(mapOf("A" to 0f, "B" to 0.5f, "C" to 0.5f), data.others.associate { it.title to it.left })
    }

    @Test
    fun anOccurrenceIsReadAtItsDayOnlyWhileItIsOneAndATaskThatStoppedRepeatingIsItself() {
        val daily = call.copy(rrule = "FREQ=DAILY", repeat_mode = todopia.sync.v1.RepeatMode.REPEAT_MODE_DUE)
        val tuesday = assertNotNull(assertNotNull(of("call", "2026-11-24", "2026-11-23", daily)).task)
        assertEquals(LocalDate.of(2026, 11, 24), tuesday.day)
        assertEquals("2026-11-24", tuesday.occurrence)
        assertEquals(RowMark.OPEN, tuesday.mark)
        // Closed by a copy (an exdate) or skipped: no occurrence there any more, the sheet closes.
        assertNull(of("call", "2026-11-24", "2026-11-23", daily.copy(exdates = listOf("2026-11-24"))))
        // Its last occurrence detached or closed the task itself: the occurrence is the task.
        val plain = assertNotNull(assertNotNull(of("call", "2026-11-23", "2026-11-23", call)).task)
        assertNull(plain.occurrence)
        assertEquals(LocalDate.of(2026, 11, 23), plain.day)
    }

    @Test
    fun anAllDayTaskHasNoSlot() {
        val data = assertNotNull(of("trip", null, "2026-11-23", allDay("trip", "2026-11-25")))
        assertNull(data.task?.slot)
        assertEquals(LocalDate.of(2026, 11, 25), data.day)
        assertNull(data.nowMin)
    }

    @Test
    fun aTaskOverMidnightHasNoSlot() {
        val night = timed("night", "2026-11-23T21:00:00Z", "2026-11-24T02:00:00Z")
        assertNull(assertNotNull(of("night", null, "2026-11-23", night)).task?.slot)
    }

    @Test
    fun aGoneTaskOrOneWithoutADateClosesTheSheet() {
        assertNull(of("missing", null, "2026-11-23", call))
        assertNull(of("plain", null, "2026-11-23", task("plain")))
        assertNull(of("deleted", null, "2026-11-23", call.copy(id = "deleted", deleted_at = at(NOW))))
    }

    @Test
    fun creatingShowsTheSeedsDayWithItsItems() {
        val data = assertNotNull(of(null, null, "2026-11-23", call))
        assertNull(data.task)
        assertEquals(listOf("Call"), data.others.map { it.title })
    }

    @Test
    fun theDaysOtherCardsCarryTheirBoxAsTheTaskWouldShowIt() {
        val doneGym = gym.copy(status = TaskStatus.TASK_STATUS_DONE)
        val other = assertNotNull(of("call", null, "2026-11-23", call, doneGym)).others.single()
        assertEquals(RowMark.DONE, other.mark)
        // The call seen from the gym: the same priority as the call's own sheet reads.
        val callAsOther = assertNotNull(of("gym", null, "2026-11-23", call, gym)).others.single()
        assertEquals(assertNotNull(of("call", null, "2026-11-23", call)?.task).priority, callAsOther.priority)
        assertEquals(RowMark.OPEN, callAsOther.mark)
    }

    @Test
    fun theVoiceIsTheThemesOwnElseTheChosenSoundAndOffIsSilent() {
        assertEquals(Voice.Glass, SheetModel.voiceOf(CompletionSoundChoice.GLASS, ThemeId.Light))
        assertEquals(Voice.Bubble, SheetModel.voiceOf(CompletionSoundChoice.BUBBLE, ThemeId.Dark))
        assertEquals(Voice.Drop, SheetModel.voiceOf(CompletionSoundChoice.GLASS, ThemeId.Paper))
        assertNull(SheetModel.voiceOf(CompletionSoundChoice.OFF, ThemeId.Paper))
        // The sheet's data carries it (the default sound is Bubble, the default widget theme has no voice of its own).
        assertEquals(Voice.Bubble, of("call", null, "2026-11-23", call)?.voice)
    }

    @Test
    fun aClosedTaskIsMarkedAndFaded() {
        val done = call.copy(status = TaskStatus.TASK_STATUS_DONE)
        val task = assertNotNull(of("call", null, "2026-11-23", done)?.task)
        assertEquals(RowMark.DONE, task.mark)
        assertEquals(com.todopia.ui.theme.DONE_OPACITY, task.fade)
    }

    @Test
    fun aFutureOccurrenceIsItsSeriesScheduleAtItsDateAndOpen() {
        val series = repeatingAllDay("run", "FREQ=DAILY", "2026-11-23").copy(status = TaskStatus.TASK_STATUS_TODO)
        val task = assertNotNull(of("run", "2026-11-26", "2026-11-26", series)?.task)
        assertEquals(Schedule.AllDay("2026-11-26", "2026-11-26"), task.schedule)
        assertEquals(LocalDate.of(2026, 11, 26), task.day)
        assertEquals(RowMark.OPEN, task.mark)
    }

    @Test
    fun placeOfPutsASlotOnlyOnAOneDayTimedSchedule() {
        val berlin = java.time.ZoneId.of("Europe/Berlin")
        val one = SheetEdits.scheduleOf(LocalDate.of(2026, 11, 23), Slot(600, 660), berlin)
        assertEquals(LocalDate.of(2026, 11, 23) to Slot(600, 660), SheetModel.placeOf(one, berlin))
        assertNull(SheetModel.placeOf(Schedule.None, berlin))
    }
}
