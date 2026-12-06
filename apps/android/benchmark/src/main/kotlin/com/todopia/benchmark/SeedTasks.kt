package com.todopia.benchmark

import androidx.sqlite.driver.AndroidSQLiteDriver
import androidx.test.platform.app.InstrumentationRegistry
import com.squareup.wire.FieldMask
import com.squareup.wire.Instant
import com.todopia.auth.AuthApi
import com.todopia.auth.AuthResult
import com.todopia.core.Ids
import com.todopia.sync.Engine
import com.todopia.sync.EngineConfig
import com.todopia.sync.OkHttpNetwork
import com.todopia.sync.SqlitePersistence
import com.todopia.sync.SyncStatus
import java.io.File
import java.time.LocalDate
import java.time.ZoneId
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import okhttp3.OkHttpClient
import org.junit.Test
import todopia.sync.v1.EntityKind
import todopia.sync.v1.ListKind
import todopia.sync.v1.Mutation
import todopia.sync.v1.Op
import todopia.sync.v1.ScheduleKind
import todopia.sync.v1.Task
import todopia.sync.v1.TaskStatus

/**
 * Tops the demo account up to [TARGET] scheduled tasks ("500 tasks", spec §12.1) through the real sync engine, so the
 * calendar and list benchmarks measure a loaded store. It is a test only because it runs on the device (the dev
 * server is reachable from there); `make bench-android` runs it before the benchmarks, and it is idempotent: tasks it
 * made are recognised by their title prefix.
 */
class SeedTasks {
    @Test
    fun seed(): Unit = runBlocking {
        val args = InstrumentationRegistry.getArguments()
        val server = args.getString("tp.server") ?: DEFAULT_SERVER
        val http = OkHttpClient()
        val signedIn = AuthApi(server, http).signIn(Targets.email, Targets.password)
        val session = (signedIn as? AuthResult.Ok)?.value ?: error("seeding could not sign in: $signedIn")
        val file = File(InstrumentationRegistry.getInstrumentation().targetContext.cacheDir, "seed.db")
        file.delete()
        val engine = Engine(
            config = EngineConfig(server, session.me.workspaceId, session.me.userId) { session.token },
            persistence = SqlitePersistence(AndroidSQLiteDriver(), file.path, Dispatchers.IO),
            network = OkHttpNetwork.create(http),
            main = Dispatchers.Main.immediate,
            io = Dispatchers.IO
        )
        try {
            withContext(Dispatchers.Main.immediate) {
                engine.start()
                withTimeout(SYNC_TIMEOUT_MS) { engine.status.first { it == SyncStatus.Synced } }
                val inbox = engine.lists.values.first { it.kind == ListKind.LIST_KIND_INBOX }.id
                val have = engine.tasks.values.count { it.title.startsWith(PREFIX) }
                val zone = ZoneId.systemDefault()
                val today = LocalDate.now(zone)
                engine.mutate((have until TARGET).map { create(inbox, it, today, zone) })
                withTimeout(SYNC_TIMEOUT_MS) {
                    engine.status.first { it == SyncStatus.Synced && engine.pending.value == 0 }
                }
            }
        } finally {
            withContext(Dispatchers.Main.immediate) { engine.stop() }
            file.delete()
        }
    }

    /** Task [n]: spread over [DAYS] days from three weeks back, 7 a day between 7:00 and 21:00, a few all-day. */
    private fun create(inbox: String, n: Int, today: LocalDate, zone: ZoneId): Mutation {
        val day = today.minusDays(PAST_DAYS.toLong()).plusDays((n * DAYS / TARGET).toLong())
        val allDay = n % ALL_DAY_EVERY == 0
        val startMinute = 7 * 60 + (n * 37) % (14 * 60)
        val start = day.atStartOfDay(zone).plusMinutes(startMinute.toLong()).toInstant()
        val id = Ids.uuidv7()
        val task = Task(
            id = id,
            list_id = inbox,
            title = "$PREFIX$n",
            status = TaskStatus.TASK_STATUS_TODO,
            sort_key = "N" + n.toString().padStart(KEY_DIGITS, '0'),
            schedule_kind = if (allDay) ScheduleKind.SCHEDULE_KIND_ALL_DAY else ScheduleKind.SCHEDULE_KIND_TIMED,
            start_date = if (allDay) day.toString() else "",
            end_date = if (allDay) day.toString() else "",
            start_at = if (allDay) null else Instant.ofEpochMilli(start.toEpochMilli()),
            end_at = if (allDay) null else Instant.ofEpochMilli(start.toEpochMilli() + (30 + n % 4 * 30) * 60_000L),
            tz = if (allDay) "" else zone.id
        )
        val paths =
            listOf("list_id", "title", "status", "priority", "sort_key", "schedule_kind", "start_date", "end_date") +
                listOf("start_at", "end_at", "tz")
        return Mutation(
            client_mut_id = Ids.uuidv7(),
            entity = EntityKind.ENTITY_KIND_TASK,
            id = id,
            op = Op.OP_CREATE,
            mask = FieldMask(paths),
            task = task
        )
    }

    private companion object {
        const val DEFAULT_SERVER = "http://10.0.2.2:8190"
        const val PREFIX = "Bench "
        const val TARGET = 500
        const val DAYS = 70
        const val PAST_DAYS = 21
        const val ALL_DAY_EVERY = 9
        const val KEY_DIGITS = 5
        const val SYNC_TIMEOUT_MS = 120_000L
    }
}
