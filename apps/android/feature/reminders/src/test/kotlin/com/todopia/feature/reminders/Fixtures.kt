package com.todopia.feature.reminders

import android.Manifest
import android.app.Application
import android.app.Notification
import android.app.PendingIntent
import android.content.Intent
import com.todopia.core.Clock
import com.todopia.model.reminders.Fire
import com.todopia.model.reminders.OccurrenceStart
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.util.Locale
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import org.junit.After
import org.junit.Before
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.shadows.ShadowAlarmManager

/** Monday 23 November 2026, 11:00 in Berlin (UTC+1). */
internal const val NOW = "2026-11-23T10:00:00Z"
internal val BERLIN: ZoneId = ZoneId.of("Europe/Berlin")

internal fun at(iso: String): Instant = Instant.parse(iso)

/** A timed occurrence starting at [startIso] with a reminder at [fireIso] (the start's day is the occurrence's). */
internal fun timedFire(
    task: String = "t1",
    code: String = "r1",
    startIso: String = "2026-11-23T11:00:00Z",
    fireIso: String = "2026-11-23T10:50:00Z",
    dueSeries: Boolean = false
): Fire {
    val start = at(startIso)
    val day = LocalDate.parse(startIso.substring(0, 10))
    return Fire(task, code, day, at(fireIso), OccurrenceStart.Timed(day, start, start.plusSeconds(3600)), dueSeries)
}

internal fun allDayFire(
    task: String = "t1",
    dayIso: String = "2026-11-24",
    fireIso: String = "2026-11-24T07:00:00Z"
): Fire {
    val day = LocalDate.parse(dayIso)
    return Fire(task, "r1", day, at(fireIso), OccurrenceStart.AllDay(day), dueSeries = false)
}

/** The app's side, faked: fires and words to hand out, what it was asked to complete, a way to be slow or fail. */
internal class FakeHook : ReminderHook {
    var fires: List<Fire> = emptyList()
    val infos = mutableMapOf<String, TaskInfo>()
    val completed = mutableListOf<Pair<String, LocalDate?>>()
    var computes = 0
    var hangs = false
    var fails = false

    override suspend fun computeFires(now: Instant): List<Fire> {
        computes++
        if (hangs) awaitCancellation()
        check(!fails) { "the store is broken" }
        return fires
    }

    /** False: the app refuses the complete (editing paused on the account). */
    var accepts = true

    override suspend fun complete(taskId: String, occurrenceDate: LocalDate?): Boolean {
        if (hangs) awaitCancellation()
        if (!accepts) return false
        completed += taskId to occurrenceDate
        return true
    }

    override fun taskInfo(taskId: String): TaskInfo? = infos[taskId]

    /** The user's clock style the app answers: 12-hour (the tests read English 12-hour times); null = not loaded. */
    var userHour12: Boolean? = true

    override fun hour12(): Boolean? = userHour12
}

/** The app wiring, faked (fixed clock, zone, English; the hook's user on a 12-hour clock), over the real objects. */
@OptIn(ExperimentalCoroutinesApi::class)
internal abstract class ReminderTestBase {
    protected val app: Application get() = RuntimeEnvironment.getApplication()
    protected var now: Instant = at(NOW)
    protected val hook = FakeHook()
    protected val wiring: Reminders.Wiring get() = Reminders.wiring(app)
    private val alarms get() = shadowOf(app.getSystemService(android.app.AlarmManager::class.java))
    protected val notifications get() = shadowOf(app.getSystemService(android.app.NotificationManager::class.java))

    @Before
    fun installTheApp() {
        shadowOf(app).grantPermissions(Manifest.permission.POST_NOTIFICATIONS)
        ShadowAlarmManager.setCanScheduleExactAlarms(true)
        install(hook)
    }

    @After
    fun forgetTheApp() {
        Reminders.reset()
    }

    protected fun install(hook: ReminderHook?) = Reminders.install(
        hook,
        Clock { now },
        { BERLIN },
        { Locale.US },
        CoroutineScope(UnconfinedTestDispatcher())
    )

    /** An alarm as the tests read it (the shadow's fields are deprecated Java; they are read here, once). */
    protected class Armed(
        val atMs: Long,
        val windowMs: Long,
        val idle: Boolean,
        val type: Int,
        val operation: PendingIntent
    )

    @Suppress("DEPRECATION")
    protected fun allArmed(): List<Armed> = alarms.scheduledAlarms.map {
        Armed(it.triggerAtTime, it.windowLengthMs, it.isAllowWhileIdle, it.type, requireNotNull(it.operation))
    }

    protected fun armed(): Armed? = allArmed().minByOrNull { it.atMs }

    /** The notification showing under [tag]. */
    protected fun shown(tag: String): Notification? = notifications.getNotification(tag, 0)

    protected fun titleOf(n: Notification): String = n.extras.getString(Notification.EXTRA_TITLE).orEmpty()

    protected fun intentOf(p: PendingIntent?): Intent = shadowOf(requireNotNull(p)).savedIntent
}
