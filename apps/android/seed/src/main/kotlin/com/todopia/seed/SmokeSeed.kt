package com.todopia.seed

import androidx.sqlite.driver.bundled.BundledSQLiteDriver
import com.todopia.auth.AuthApi
import com.todopia.auth.AuthResult
import com.todopia.sync.Engine
import com.todopia.sync.EngineConfig
import com.todopia.sync.OkHttpNetwork
import com.todopia.sync.Rejection
import com.todopia.sync.SqlitePersistence
import com.todopia.sync.StoreReader
import com.todopia.sync.SyncStatus
import java.io.File
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.util.concurrent.Executors
import kotlin.system.exitProcess
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.asCoroutineDispatcher
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import okhttp3.OkHttpClient
import todopia.sync.v1.Mutation

/**
 * Tops the smoke account up to [Dataset] through the real sync engine (the approach of `:benchmark`'s `SeedTasks`, run on
 * the host: the dev server is local, and a JVM engine needs neither the device nor the minified app). Idempotent.
 *
 *   TP_SMOKE_SERVER (default http://127.0.0.1:8191), TP_SMOKE_EMAIL, TP_SMOKE_PASSWORD, TP_SMOKE_ZONE (default: the
 *   host's zone; the device's, so "today" is the same day there)
 *
 * `TP_SEED_DATASET=showcase` seeds [Showcase] instead (the store screenshots' week, on an account of its own) and
 * `TP_SEED_THEME` sets its theme id ("" = Match system).
 */
fun main() {
    val server = System.getenv("TP_SMOKE_SERVER") ?: "http://127.0.0.1:8191"
    val email = System.getenv("TP_SMOKE_EMAIL") ?: fail("set TP_SMOKE_EMAIL")
    val password = System.getenv("TP_SMOKE_PASSWORD") ?: fail("set TP_SMOKE_PASSWORD")
    val zone = System.getenv("TP_SMOKE_ZONE")?.takeIf { it.isNotBlank() }?.let(ZoneId::of) ?: ZoneId.systemDefault()
    val showcase = System.getenv("TP_SEED_DATASET") == "showcase"
    val theme = System.getenv("TP_SEED_THEME").orEmpty()
    val rejected = runBlocking {
        seed(server, email, password) { store ->
            val today = LocalDate.now(zone)
            if (showcase) Showcase(today, zone, Instant.now(), theme).plan(store) else Dataset(today, zone).plan(store)
        }
    }
    if (rejected.isNotEmpty()) {
        rejected.take(MAX_SHOWN).forEach {
            System.err.println("rejected ${it.mutation.entity} ${it.mutation.op}: ${it.code} ${it.message}")
        }
        fail("the server rejected ${rejected.size} seed mutations")
    }
}

private suspend fun seed(
    server: String,
    email: String,
    password: String,
    plan: (StoreReader) -> List<Mutation>
): List<Rejection> {
    val http = OkHttpClient()
    val session = when (val r = AuthApi(server, http).signIn(email, password)) {
        is AuthResult.Ok -> r.value
        else -> fail("could not sign in to $server as $email: $r")
    }
    val dir = File(System.getProperty("java.io.tmpdir"), "tp-smoke-seed-${System.nanoTime()}").apply { mkdirs() }
    val main = Executors.newSingleThreadExecutor { Thread(it, "seed-main") }.asCoroutineDispatcher()
    val engine = Engine(
        config = EngineConfig(server, session.me.workspaceId, session.me.userId) { session.token },
        persistence = SqlitePersistence(BundledSQLiteDriver(), File(dir, "seed.db").path, Dispatchers.IO),
        network = OkHttpNetwork.create(http),
        main = main,
        io = Dispatchers.IO
    )
    val rejected = ArrayList<Rejection>()
    try {
        return withContext(main) {
            engine.addRejectListener { rejected += it }
            engine.hydrate()
            engine.start()
            withTimeout(SYNC_TIMEOUT_MS) { engine.status.first { it == SyncStatus.Synced } }
            val plan = plan(engine)
            val before = engine.tasks.values.count { it.deleted_at == null }
            println("smoke seed: ${engine.lists.size} lists, $before tasks; applying ${plan.size} mutations")
            plan.chunked(CHUNK).forEach { engine.mutate(it) }
            withTimeout(SYNC_TIMEOUT_MS) {
                engine.status.first { it == SyncStatus.Synced && engine.pending.value == 0 }
            }
            println("smoke seed: ${engine.tasks.values.count { it.deleted_at == null }} tasks")
            rejected
        }
    } finally {
        withContext(main) { engine.stop() }
        main.close()
        dir.deleteRecursively()
        http.dispatcher.executorService.shutdown()
        http.connectionPool.evictAll()
    }
}

private fun fail(message: String): Nothing {
    System.err.println("smoke seed: $message")
    exitProcess(1)
}

private const val SYNC_TIMEOUT_MS = 300_000L
private const val CHUNK = 500
private const val MAX_SHOWN = 10
