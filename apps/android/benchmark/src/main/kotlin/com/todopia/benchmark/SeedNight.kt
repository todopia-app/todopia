package com.todopia.benchmark

import androidx.sqlite.driver.AndroidSQLiteDriver
import androidx.test.platform.app.InstrumentationRegistry
import com.squareup.wire.FieldMask
import com.todopia.auth.AuthApi
import com.todopia.auth.AuthResult
import com.todopia.core.Ids
import com.todopia.sync.Engine
import com.todopia.sync.EngineConfig
import com.todopia.sync.OkHttpNetwork
import com.todopia.sync.SqlitePersistence
import com.todopia.sync.SyncStatus
import java.io.File
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import okhttp3.OkHttpClient
import org.junit.Test
import todopia.sync.v1.EntityKind
import todopia.sync.v1.Mutation
import todopia.sync.v1.Op
import todopia.sync.v1.UserSettings

/**
 * Hides the demo account's night or shows it again (instrumentation argument `tp.night` = `on` / `off`), through the
 * real sync engine, so `CalendarNightBenchmark` measures the calendar with the night collapsed ("Hide the night", spec
 * 2026-11-30 §10: the calendar's budgets also run with the night on). The night is 23:00–07:00, wrapped: two strips,
 * and every seeded task (07:00–21:00) is drawn. `scripts/android-bench.sh` runs it on before and off after.
 */
class SeedNight {
    @Test
    fun night(): Unit = runBlocking {
        val args = InstrumentationRegistry.getArguments()
        val on = args.getString("tp.night") == "on"
        val server = args.getString("tp.server") ?: DEFAULT_SERVER
        val http = OkHttpClient()
        val signedIn = AuthApi(server, http).signIn(Targets.email, Targets.password)
        val session = (signedIn as? AuthResult.Ok)?.value ?: error("seeding the night could not sign in: $signedIn")
        val file = File(InstrumentationRegistry.getInstrumentation().targetContext.cacheDir, "seed-night.db")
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
                val row = checkNotNull(engine.settings) { "no settings row" }
                val patch = UserSettings(id = row.id, night_hidden = on, night_start_min = START, night_end_min = END)
                engine.mutate(
                    listOf(
                        Mutation(
                            client_mut_id = Ids.uuidv7(),
                            entity = EntityKind.ENTITY_KIND_USER_SETTINGS,
                            id = row.id,
                            op = Op.OP_UPDATE,
                            mask = FieldMask(listOf("night_hidden", "night_start_min", "night_end_min")),
                            user_settings = patch
                        )
                    )
                )
                withTimeout(SYNC_TIMEOUT_MS) {
                    engine.status.first { it == SyncStatus.Synced && engine.pending.value == 0 }
                }
            }
        } finally {
            withContext(Dispatchers.Main.immediate) { engine.stop() }
            file.delete()
        }
    }

    private companion object {
        const val DEFAULT_SERVER = "http://10.0.2.2:8190"
        const val START = 23 * 60
        const val END = 7 * 60
        const val SYNC_TIMEOUT_MS = 120_000L
    }
}
