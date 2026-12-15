package com.todopia.feature.reminders

import com.todopia.model.reminders.OccurrenceStart
import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
internal class ReminderStoreTest {
    private fun file(): File = File.createTempFile("reminders", ".json").also { it.deleteOnExit() }

    @Test
    fun aMissingFileReadsEmpty() {
        val f = file().also { it.delete() }
        assertEquals(emptyList(), ReminderStore(f).read())
    }

    @Test
    fun firesRoundTripTimedAndAllDay() {
        val store = ReminderStore(file())
        val rows = listOf(
            StoredFire(timedFire(dueSeries = true), "Call mum", "Family", hour12 = true),
            StoredFire(allDayFire("t2"), "", null)
        )
        store.write(rows)
        assertEquals(rows, store.read())
        assertTrue(store.read()[0].fire.start is OccurrenceStart.Timed)
    }

    @Test
    fun aRowStoredBeforeTheClockStyleWasKeptReads24Hour() {
        val f = file()
        ReminderStore(f).write(listOf(StoredFire(timedFire("t1"), "a", null, hour12 = true)))
        f.writeText(f.readText().replace(",\"h12\":true", ""))
        assertEquals(listOf(false), ReminderStore(f).read().map { it.hour12 })
    }

    @Test
    fun aCorruptFileReadsEmpty() {
        val f = file().also { it.writeText("{not json") }
        assertEquals(emptyList(), ReminderStore(f).read())
    }

    @Test
    fun aBadRowIsDroppedAndTheRestKept() {
        val f = file()
        val store = ReminderStore(f)
        store.write(listOf(StoredFire(timedFire("t1"), "a", null), StoredFire(timedFire("t2"), "b", null)))
        f.writeText(f.readText().replaceFirst("\"at\":\"2026-11-23T10:50:00Z\"", "\"at\":\"not an instant\""))
        assertEquals(listOf("t2"), store.read().map { it.fire.taskId })
    }

    @Test
    fun clearForgetsEverything() {
        val store = ReminderStore(file())
        store.write(listOf(StoredFire(timedFire(), "a", null)))
        store.clear()
        assertEquals(emptyList(), store.read())
    }
}
