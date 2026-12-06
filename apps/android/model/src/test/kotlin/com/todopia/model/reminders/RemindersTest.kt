package com.todopia.model.reminders

import com.todopia.model.pbReminders
import com.todopia.model.reminder
import com.todopia.model.schedule.Schedule
import java.time.Instant
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue
import todopia.sync.v1.Reminder as PbReminder
import todopia.sync.v1.ScheduleKind
import todopia.sync.v1.Task
import todopia.sync.v1.UserSettings

// Port of web/src/lib/model/reminders.test.ts (labels excluded: presentation) and the Go reminder tests' ordering
class RemindersTest {
    private val r = ::reminder
    private fun codes(list: List<Reminder>?) = list?.map { it.code }
    private fun undated(reminders: List<PbReminder> = emptyList()) =
        Task(id = "t", schedule_kind = ScheduleKind.SCHEDULE_KIND_NONE, reminders = reminders)
    private fun allDay(reminders: List<PbReminder> = emptyList()) = Task(
        id = "t",
        schedule_kind = ScheduleKind.SCHEDULE_KIND_ALL_DAY,
        start_date = "2026-11-16",
        end_date = "2026-11-16",
        reminders = reminders
    )
    private fun timed(reminders: List<PbReminder> = emptyList()) = Task(
        id = "t",
        schedule_kind = ScheduleKind.SCHEDULE_KIND_TIMED,
        start_at = Instant.ofEpochMilli(1_800_000_000_000),
        end_at = Instant.ofEpochMilli(1_800_003_600_000),
        tz = "Europe/Berlin",
        reminders = reminders
    )
    private fun defaults(timed: List<String>, allDay: List<String>) = ReminderDefaults(timed.map(r), allDay.map(r))

    private val timedNext = Schedule.Timed(Instant.EPOCH, Instant.EPOCH.plusSeconds(3600), "Europe/Berlin")
    private val allDayNext = Schedule.AllDay("2026-11-16", "2026-11-16")

    @Test
    fun codesAreBeforeMinAndDaysBeforeMinute() {
        assertEquals("b15", Reminder.Timed(15).code)
        assertEquals("d1m540", Reminder.AllDay(1, 540).code)
    }

    @Test
    fun presetsPerKind() {
        assertEquals(
            listOf("b0", "b5", "b10", "b15", "b30", "b60", "b120", "b1440"),
            codes(presets(ReminderKind.TIMED))
        )
        assertEquals(listOf("d0m540", "d1m540", "d2m540", "d7m540"), codes(presets(ReminderKind.ALL_DAY)))
    }

    @Test
    fun theBasicRemindersAndTheEmptyDefaults() {
        assertEquals(Reminder.Timed(0), basicReminder(ReminderKind.TIMED))
        assertEquals(Reminder.AllDay(0, 540), basicReminder(ReminderKind.ALL_DAY))
        assertEquals(ReminderDefaults(emptyList(), emptyList()), NO_DEFAULTS)
        assertEquals(5, MAX_REMINDERS)
    }

    @Test
    fun canonicalSortsByTheEarliestFireFirst() {
        assertEquals(listOf("b60", "b15", "b0"), codes(canonical(listOf("b0", "b60", "b15").map(r))))
        assertEquals(
            listOf("d7m0", "d1m540", "d1m600", "d0m540"),
            codes(canonical(listOf("d0m540", "d1m600", "d1m540", "d7m0").map(r)))
        )
        assertEquals(emptyList(), canonical(emptyList()))
    }

    @Test
    fun canonicalRefusesSixRemindersDuplicatesMixedKindsAndOutOfBoundsValues() {
        assertEquals(5, canonical(listOf("b0", "b5", "b10", "b15", "b30").map(r))?.size)
        assertNull(canonical(listOf("b0", "b5", "b10", "b15", "b30", "b60").map(r)))
        assertNull(canonical(listOf("b15", "b15").map(r)))
        assertNull(canonical(listOf("b15", "d0m540").map(r)))
        assertNotNull(canonical(listOf(r("b40320"))))
        assertNull(canonical(listOf(r("b40321"))))
        assertNotNull(canonical(listOf(r("d28m1439"))))
        assertNull(canonical(listOf(r("d29m540"))))
        assertNull(canonical(listOf(r("d0m1440"))))
        assertNull(canonical(listOf(Reminder.Timed(-1))))
    }

    @Test
    fun theCanonicalOrderIsTheServersLess() {
        // The server's reminder.Less: timed first, timed by before_min descending, all-day by days_before descending then minute ascending.
        val sorted = listOf("d0m0", "b0", "d2m10", "b60", "d2m5").map(r).sortedWith(REMINDER_ORDER)
        assertEquals(listOf("b60", "b0", "d2m5", "d2m10", "d0m0"), codes(sorted))
    }

    @Test
    fun sameRemindersComparesByCodeInOrder() {
        assertTrue(sameReminders(listOf(r("b15")), listOf(r("b15"))))
        assertFalse(sameReminders(listOf(r("b15"), r("b0")), listOf(r("b0"), r("b15"))))
        assertFalse(sameReminders(emptyList(), listOf(r("b0"))))
    }

    @Test
    fun remindersOfAndToPbRoundTripBothKinds() {
        val list = listOf("d1m540", "d0m600").map(r)
        assertEquals(list, remindersOf(toPb(list)))
        val pb = toPb(listOf(r("b15")))
        assertEquals(15, pb[0].before_min)
        assertEquals(listOf(r("b15")), remindersOf(pb))
    }

    @Test
    fun remindersOfSkipsAnArmLessEntry() {
        assertEquals(listOf(r("b5")), remindersOf(listOf(PbReminder()) + pbReminders("b5")))
    }

    @Test
    fun defaultsAreEmptyWhileTheSettingsRowIsAbsent() {
        assertEquals(NO_DEFAULTS, reminderDefaults(null))
    }

    @Test
    fun defaultsReadBothListsOfTheUsersRow() {
        val s =
            UserSettings(
                default_reminders_timed = pbReminders("b15"),
                default_reminders_all_day = pbReminders("d1m540")
            )
        assertEquals(defaults(listOf("b15"), listOf("d1m540")), reminderDefaults(s))
    }

    @Test
    fun defaultsDropAListThatIsNotValidForItsKind() {
        val s =
            UserSettings(
                default_reminders_timed = pbReminders("d1m540"),
                default_reminders_all_day = pbReminders("d1m540", "d1m540")
            )
        assertEquals(NO_DEFAULTS, reminderDefaults(s))
    }

    @Test
    fun convertKeepsEmptyAndSameKindListsAndTakesTheKindsDefaultOrTheBasicOneOtherwise() {
        val d = defaults(listOf("b15"), listOf("d1m540"))
        assertEquals(emptyList(), convertReminders(emptyList(), ReminderKind.ALL_DAY, d))
        assertEquals(listOf("b30", "b0"), codes(convertReminders(listOf("b30", "b0").map(r), ReminderKind.TIMED, d)))
        assertEquals(listOf("d1m540"), codes(convertReminders(listOf(r("b30")), ReminderKind.ALL_DAY, d)))
        assertEquals(listOf("b15"), codes(convertReminders(listOf(r("d0m540")), ReminderKind.TIMED, d)))
        assertEquals(listOf("d0m540"), codes(convertReminders(listOf(r("b30")), ReminderKind.ALL_DAY, NO_DEFAULTS)))
        assertEquals(listOf("b0"), codes(convertReminders(listOf(r("d0m540")), ReminderKind.TIMED, NO_DEFAULTS)))
    }

    private val d = defaults(listOf("b15"), listOf("d1m540"))

    @Test
    fun aFirstDateOfATaskWithNoneGetsTheKindsDefaultNothingWhenItIsEmpty() {
        assertEquals(listOf("b15"), codes(remindersFor(undated(), timedNext, d)))
        assertEquals(listOf("d1m540"), codes(remindersFor(undated(), allDayNext, d)))
        assertNull(remindersFor(undated(), timedNext, NO_DEFAULTS))
    }

    @Test
    fun aMoveWithinAKindLeavesThemAlone() {
        assertNull(remindersFor(timed(pbReminders("b15")), timedNext, d))
        assertNull(remindersFor(timed(), timedNext, d))
        assertNull(remindersFor(allDay(pbReminders("d0m540")), allDayNext, d))
    }

    @Test
    fun aKindChangeOfATaskWithRemindersGetsTheNewKindsDefaultElseTheBasicOne() {
        assertEquals(listOf("d1m540"), codes(remindersFor(timed(pbReminders("b15")), allDayNext, d)))
        assertEquals(listOf("d0m540"), codes(remindersFor(timed(pbReminders("b15")), allDayNext, NO_DEFAULTS)))
        assertEquals(listOf("b0"), codes(remindersFor(allDay(pbReminders("d1m540")), timedNext, NO_DEFAULTS)))
    }

    @Test
    fun aKindChangeOfATaskWithNoneWritesNothing() {
        assertNull(remindersFor(timed(), allDayNext, d))
        assertNull(remindersFor(allDay(), timedNext, d))
    }

    @Test
    fun noDateClearsTheRemindersWhenTheTaskHasThem() {
        assertEquals(emptyList(), remindersFor(timed(pbReminders("b15")), Schedule.None, d))
        assertNull(remindersFor(timed(), Schedule.None, d))
        assertNull(remindersFor(undated(), Schedule.None, d))
    }
}
