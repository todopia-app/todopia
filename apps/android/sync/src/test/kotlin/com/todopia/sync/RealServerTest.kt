package com.todopia.sync

import androidx.sqlite.driver.bundled.BundledSQLiteDriver
import com.todopia.core.Ids
import java.io.File
import java.time.Instant
import java.time.temporal.ChronoUnit
import java.util.concurrent.Executors
import kotlin.test.AfterTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertTrue
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.asCoroutineDispatcher
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.junit.Assume.assumeTrue
import todopia.sync.v1.List as PbList
import todopia.sync.v1.ListKind
import todopia.sync.v1.Op
import todopia.sync.v1.ScheduleKind
import todopia.sync.v1.Task
import todopia.sync.v1.TaskStatus
import todopia.sync.v1.UserSettings

/**
 * The engine against the real Go server and Postgres (`make test-android-sync`, scripts/android-sync-it.sh): two
 * devices of one user exchange mutations and deltas over the real WebSocket with a bearer session, a restart
 * hydrates from SQLite, and revoking the session stops both; an account whose access ended holds its edits until
 * access returns (ADR 0064). Skipped unless TP_SYNC_IT_URL is set.
 */
class RealServerTest {
    private val url = System.getenv("TP_SYNC_IT_URL").orEmpty()
    private val token = System.getenv("TP_SYNC_IT_TOKEN").orEmpty()
    private val userId = System.getenv("TP_SYNC_IT_USER").orEmpty()
    private val workspaceId = System.getenv("TP_SYNC_IT_WORKSPACE").orEmpty()
    private val inboxId = System.getenv("TP_SYNC_IT_INBOX").orEmpty()

    // The billing case's own account and the worker that sets its access (`dev-billing-set`, dev only).
    private val billingEmail = System.getenv("TP_SYNC_IT_BILLING_EMAIL").orEmpty()
    private val billingToken = System.getenv("TP_SYNC_IT_BILLING_TOKEN").orEmpty()
    private val billingUser = System.getenv("TP_SYNC_IT_BILLING_USER").orEmpty()
    private val billingWorkspace = System.getenv("TP_SYNC_IT_BILLING_WORKSPACE").orEmpty()
    private val billingInbox = System.getenv("TP_SYNC_IT_BILLING_INBOX").orEmpty()
    private val workerBin = System.getenv("TP_SYNC_IT_WORKER").orEmpty()
    private val databaseUrl = System.getenv("TP_SYNC_IT_DATABASE_URL").orEmpty()

    private val main = Executors.newSingleThreadExecutor { Thread(it, "it-main") }.asCoroutineDispatcher()
    private val http = OkHttpClient()
    private val dir = File(System.getProperty("java.io.tmpdir"), "tp-sync-it-${System.nanoTime()}").apply { mkdirs() }
    private val engines = ArrayList<Engine>()

    @AfterTest
    fun tearDown() {
        runBlocking { withContext(main) { engines.forEach { it.stop() } } }
        main.close()
        dir.deleteRecursively()
    }

    private fun engine(name: String, ws: String = workspaceId, user: String = userId, bearer: String = token): Engine =
        Engine(
            config = EngineConfig(url, ws, user) { bearer },
            persistence = SqlitePersistence(BundledSQLiteDriver(), File(dir, "$name.db").path, Dispatchers.IO),
            network = OkHttpNetwork.create(http),
            main = main,
            io = Dispatchers.IO
        ).also { engines += it }

    private suspend fun <T> onMain(block: suspend () -> T): T = withContext(main) { block() }

    private suspend fun until(what: String, timeoutMs: Long = 15_000, check: () -> Boolean) {
        try {
            withTimeout(timeoutMs) { while (!onMain { check() }) delay(50) }
        } catch (e: kotlinx.coroutines.TimeoutCancellationException) {
            throw AssertionError("timed out waiting for: $what", e)
        }
    }

    /** Run the server's worker (blocking, off main); fails the test on a non-zero exit. */
    private suspend fun worker(vararg args: String) = withContext(Dispatchers.IO) {
        val pb = ProcessBuilder(listOf(workerBin) + args).redirectErrorStream(true)
        pb.environment()["DATABASE_URL"] = databaseUrl
        val p = pb.start()
        val out = p.inputStream.bufferedReader().readText()
        check(p.waitFor() == 0) { "worker ${args.joinToString(" ")} failed: $out" }
    }

    /**
     * Runnable once the server track's push gate (billing spec §5.3) and `worker dev-billing-set` land: the command
     * must write the entitlement through the sync engine, so the device receives its delta.
     */
    @Test
    fun expiredAccountHoldsThenSyncs() = runBlocking {
        assumeTrue("set TP_SYNC_IT_WORKER (scripts/android-sync-it.sh)", url.isNotEmpty() && workerBin.isNotEmpty())
        val ended = Instant.now().minus(1, ChronoUnit.HOURS).truncatedTo(ChronoUnit.SECONDS)
        worker("dev-billing-set", "--email", billingEmail, "--access-until", ended.toString())
        val d = engine("billing", billingWorkspace, billingUser, billingToken)
        val rejects = ArrayList<Rejection>()
        onMain {
            d.addRejectListener { rejects += it }
            d.hydrate()
            d.start()
        }
        until("synced with the ended entitlement") {
            d.status.value == SyncStatus.Synced && d.entitlement()?.access_until == ended
        }
        assertFalse(onMain { accessOf(d.entitlement(), Instant.now()).canEdit })

        // A task written after the end: refused with PAYMENT_REQUIRED, held, still on screen.
        val taskId = Ids.uuidv7()
        onMain {
            d.mutate(
                listOf(
                    mut(
                        Ids.uuidv7(),
                        Op.OP_CREATE,
                        taskId,
                        Task(
                            id = taskId,
                            list_id = billingInbox,
                            title = "Written after the trial",
                            status = TaskStatus.TASK_STATUS_TODO,
                            schedule_kind = ScheduleKind.SCHEDULE_KIND_NONE,
                            sort_key = "V"
                        ),
                        listOf("list_id", "title", "status", "priority", "schedule_kind", "sort_key")
                    )
                )
            )
        }
        until("the task is held") { d.held.value == 1 }
        assertEquals(1, onMain { d.pending.value })
        assertEquals("Written after the trial", onMain { d.tasks[taskId]?.title })

        // Display preferences still apply while the task waits.
        val settingsId = onMain { assertNotNull(d.settings).id }
        onMain {
            d.mutate(
                listOf(mut(Ids.uuidv7(), Op.OP_UPDATE, settingsId, UserSettings(motto = "Paused"), listOf("motto")))
            )
        }
        until("the settings change is delivered") { d.pending.value == 1 && d.settings?.motto == "Paused" }
        assertEquals(1, onMain { d.held.value })

        // Access returns: the entitlement's delta releases the held task, the server takes it.
        worker("dev-billing-set", "--email", billingEmail, "--access-until", "none")
        // The worker has no hub: the connected device sees the change on its next connect, so reconnect it.
        onMain {
            d.stop()
            d.start()
        }
        until("the held task is delivered") { d.held.value == 0 && d.pending.value == 0 }
        assertEquals(emptyList(), onMain { rejects.toList() })
        assertTrue(onMain { accessOf(d.entitlement(), Instant.now()).canEdit })

        // A second device of the account bootstraps it from the server.
        val e = engine("billing-2", billingWorkspace, billingUser, billingToken)
        onMain {
            e.hydrate()
            e.start()
        }
        until("the second device has the task") { e.tasks[taskId]?.title == "Written after the trial" }
    }

    @Test
    fun twoDevicesConvergeOverTheRealServerAndARevokedSessionStopsThem() = runBlocking {
        assumeTrue("set TP_SYNC_IT_URL (scripts/android-sync-it.sh)", url.isNotEmpty())
        val a = engine("a")
        val b = engine("b")
        onMain {
            a.hydrate()
            b.hydrate()
            a.start()
            b.start()
        }
        until("both synced") { a.status.value == SyncStatus.Synced && b.status.value == SyncStatus.Synced }
        until("the inbox arrived on b") { b.lists.containsKey(inboxId) }
        assertEquals(ListKind.LIST_KIND_INBOX, onMain { b.lists[inboxId]?.kind })

        // A list and a task created on a, seen live on b, acked on a.
        val listId = Ids.uuidv7()
        val taskId = Ids.uuidv7()
        onMain {
            a.mutate(
                listOf(
                    mut(
                        Ids.uuidv7(),
                        Op.OP_CREATE,
                        listId,
                        PbList(
                            id = listId,
                            name = "Errands",
                            sort_key = "V",
                            kind = ListKind.LIST_KIND_CUSTOM,
                            color = "green"
                        ),
                        listOf("name", "parent_id", "color", "emoji", "sort_key", "kind")
                    ),
                    mut(
                        Ids.uuidv7(),
                        Op.OP_CREATE,
                        taskId,
                        Task(
                            id = taskId,
                            list_id = listId,
                            title = "Buy milk",
                            status = TaskStatus.TASK_STATUS_TODO,
                            schedule_kind = ScheduleKind.SCHEDULE_KIND_NONE,
                            sort_key = "V"
                        ),
                        listOf("list_id", "title", "status", "priority", "schedule_kind", "sort_key")
                    )
                )
            )
        }
        until("b received the task") { b.tasks[taskId]?.title == "Buy milk" }
        until("a's outbox drained") { a.pending.value == 0 }
        assertNotNull(onMain { b.tasks[taskId]?.created_at }, "the server stamps created_at")

        // A field edit on b reaches a (field-level LWW, full-row delta).
        onMain {
            b.mutate(listOf(mut(Ids.uuidv7(), Op.OP_UPDATE, taskId, Task(title = "Buy oat milk"), listOf("title"))))
        }
        until("a saw the rename") { a.tasks[taskId]?.title == "Buy oat milk" }

        // A trash on a reaches b with the batch id.
        val batch = Ids.uuidv7()
        onMain {
            a.mutate(
                listOf(
                    mut(
                        Ids.uuidv7(),
                        Op.OP_DELETE,
                        taskId,
                        batch = batch,
                        entity = todopia.sync.v1.EntityKind.ENTITY_KIND_TASK
                    )
                )
            )
        }
        until("b saw the trash") { b.tasks[taskId]?.deleted_at != null }
        assertEquals(batch, onMain { b.tasks[taskId]?.trash_batch_id })
        onMain { a.flush() }

        // A third device starts from a's database without the network and shows the same state.
        onMain { a.stop() }
        val c = Engine(
            config = EngineConfig(url, workspaceId, userId) { token },
            persistence = SqlitePersistence(BundledSQLiteDriver(), File(dir, "a.db").path, Dispatchers.IO),
            network = OkHttpNetwork.create(http),
            main = main,
            io = Dispatchers.IO
        ).also { engines += it }
        onMain { c.hydrate() }
        assertEquals("Buy oat milk", onMain { c.tasks[taskId]?.title })
        assertEquals("Errands", onMain { c.lists[listId]?.name })

        // Revoking the session (sign out with the bearer) closes b's socket with 4401: the session is lost.
        val signOut = Request.Builder().url("$url/api/auth/signout")
            .header("Authorization", "Bearer $token")
            .header("X-TP-Client", "native")
            .post(ByteArray(0).toRequestBody())
            .build()
        http.newCall(signOut).execute().use { assertEquals(204, it.code) }
        until("b lost its session") { b.status.value == SyncStatus.SessionLost }
    }
}
