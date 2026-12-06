// An engine on virtual time with a scriptable socket and HTTP (the web's sync-harness `startEngine`).
package com.todopia.sync

import androidx.sqlite.SQLiteConnection
import androidx.sqlite.SQLiteDriver
import androidx.sqlite.driver.bundled.BundledSQLiteDriver
import java.time.Instant
import kotlin.random.Random
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runCurrent
import todopia.sync.v1.Ack
import todopia.sync.v1.Change
import todopia.sync.v1.Delta
import todopia.sync.v1.Entitlement
import todopia.sync.v1.HelloAck
import todopia.sync.v1.List as PbList
import todopia.sync.v1.MutationResult
import todopia.sync.v1.Op
import todopia.sync.v1.PullResponse
import todopia.sync.v1.PushResult
import todopia.sync.v1.Reject
import todopia.sync.v1.RejectCode
import todopia.sync.v1.ServerMessage
import todopia.sync.v1.Snapshot
import todopia.sync.v1.Tag
import todopia.sync.v1.Task
import todopia.sync.v1.TaskTag
import todopia.sync.v1.UserSettings

/** The engine's wall clock in tests (Rig.now). */
val NOW: Instant = Instant.parse("2026-12-04T12:00:00Z")

class Rig(
    val scope: TestScope,
    val file: String = ":memory:",
    val sockets: FakeWebSockets = FakeWebSockets(),
    val http: FakeHttp = FakeHttp(),
    random: Random = Random(1),
    driver: SQLiteDriver = BundledSQLiteDriver()
) {
    val dispatcher = StandardTestDispatcher(scope.testScheduler)
    val persistence = SqlitePersistence(driver, file, dispatcher)

    /** The wall clock the engine reads for the access check. */
    var now: Instant = NOW
    val engine =
        Engine(
            EngineConfig("https://tp.test", WS, USER) { "secret" },
            persistence,
            SyncNetwork(sockets, http),
            dispatcher,
            dispatcher,
            scope.testScheduler.timeSource,
            random
        ) { now }
    val changes = ArrayList<StoreChange>()
    val rejects = ArrayList<Rejection>()

    /** The snapshot GET /sync/bootstrap answers; [bootstrapStatus] other than 200 fails it. */
    var snapshot = Snapshot(sync_id = 1)
    var bootstrapStatus = 200
    var pull: (Long) -> SyncResponse = { since -> SyncResponse(200, PullResponse(to_sync_id = since).encode()) }
    var push: (ByteArray) -> SyncResponse = { SyncResponse(500, ByteArray(0)) }

    init {
        engine.addListener { changes.add(it) }
        engine.addRejectListener { rejects.add(it) }
        http.handler = { req ->
            when {
                "/sync/bootstrap" in req.url -> SyncResponse(
                    bootstrapStatus,
                    if (bootstrapStatus ==
                        200
                    ) {
                        snapshot.encode()
                    } else {
                        ByteArray(0)
                    }
                )

                "/sync/pull" in req.url -> pull(req.url.substringAfter("since=").toLong())

                "/sync/push" in req.url -> push(req.body ?: ByteArray(0))

                else -> SyncResponse(404, ByteArray(0))
            }
        }
    }

    fun run() = scope.runCurrent()

    val socket: FakeSocket get() = sockets.last

    /** Start, bootstrap, open the socket and catch up (an empty caught-up delta). */
    fun connect(): FakeSocket {
        engine.start()
        run()
        return handshake()
    }

    /** Open the newest socket, HelloAck, and an empty caught-up delta at the engine's cursor. */
    fun handshake(caughtUp: Boolean = true): FakeSocket {
        val s = socket
        s.open()
        run()
        s.receive(ServerMessage(hello_ack = HelloAck(protocol_version = PROTOCOL_VERSION)))
        val cursor = s.hellos().last().subscriptions.first().since
        if (caughtUp) s.receive(ServerMessage(delta = Delta(WS, cursor, cursor, caught_up = true)))
        run()
        return s
    }

    fun delta(from: Long, to: Long, vararg changes: Change, caughtUp: Boolean = false) {
        socket.receive(ServerMessage(delta = Delta(WS, from, to, caught_up = caughtUp, changes = changes.toList())))
        run()
    }

    fun ack(vararg pairs: Pair<String, Long>) {
        socket.receive(
            ServerMessage(
                push_result = PushResult(
                    results = pairs.map { (id, sync) ->
                        MutationResult(client_mut_id = id, ack = Ack(sync_id = sync))
                    }
                )
            )
        )
        run()
    }

    fun reject(id: String, code: RejectCode) {
        socket.receive(
            ServerMessage(
                push_result = PushResult(
                    results = listOf(MutationResult(client_mut_id = id, reject = Reject(code = code, message = "no")))
                )
            )
        )
        run()
    }

    /** The ids of the mutations in each push the socket sent. */
    fun pushed(): List<List<String>> = socket.pushes().map { p -> p.mutations.map { it.client_mut_id } }
}

/** A change carrying [row] as its post-image (or none: a PURGE). */
fun change(
    syncId: Long,
    row: Row?,
    op: Op = Op.OP_UPDATE,
    clientMutId: String = "",
    id: String? = null,
    kind: Kind? = null
): Change = Change(
    sync_id = syncId,
    entity = (kind ?: row?.let { Rows.kindOf(it) } ?: Kind.TASK).entity,
    entity_id = id ?: row?.let { Rows.id(it) } ?: "",
    op = if (row == null) Op.OP_PURGE else op,
    client_mut_id = clientMutId,
    list = row as? PbList,
    task = row as? Task,
    tag = row as? Tag,
    task_tag = row as? TaskTag,
    user_settings = row as? UserSettings,
    entitlement = row as? Entitlement
)

/** A driver that counts the connections it opened and the ones still open. */
class CountingDriver(private val real: SQLiteDriver = BundledSQLiteDriver()) : SQLiteDriver by real {
    @Volatile
    var opened = 0
        private set

    @Volatile
    var open = 0
        private set

    override fun open(fileName: String): SQLiteConnection {
        val c = real.open(fileName)
        opened++
        open++
        return object : SQLiteConnection by c {
            override fun close() {
                open--
                c.close()
            }
        }
    }
}
