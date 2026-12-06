// Port of the convergence property of web/test/sync-e2e/convergence.test.ts and
// server/internal/sync/convergence_integration_test.go, against the in-process FakeServer: N engines issue random
// mutations over lists, tasks, tags and links (create, update, move, delete, restore, batch purge, row purge,
// settings) while links break, connects fail, the HTTP fallback takes over, the server resets cursors, deliveries
// interleave at random and engines restart from SQLite. Afterwards every engine's visible state equals the server's.
// Seeded and reproducible: a failure names its seed (TP_SEED=<seed> replays one).
package com.todopia.sync

import androidx.sqlite.driver.bundled.BundledSQLiteDriver
import com.squareup.wire.FieldMask
import com.todopia.core.Ids
import java.io.File
import java.nio.file.Files
import kotlin.random.Random
import kotlin.test.Test
import kotlin.test.fail
import kotlin.time.Duration.Companion.minutes
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import todopia.sync.v1.EntityKind
import todopia.sync.v1.List as PbList
import todopia.sync.v1.ListKind
import todopia.sync.v1.Mutation
import todopia.sync.v1.Op
import todopia.sync.v1.Tag
import todopia.sync.v1.Task
import todopia.sync.v1.TaskStatus
import todopia.sync.v1.TaskTag
import todopia.sync.v1.UserSettings

/** Deterministic, time-ordered UUIDv7s from a seeded random (so a seed replays exactly). */
class TestIds(private val rnd: Random) {
    private var ms = 1_700_000_000_000L

    fun next(): String {
        ms++
        val a = rnd.nextInt(0x1000)
        val b = 0x8000 or rnd.nextInt(0x4000)
        val c = rnd.nextLong() and 0xffffffffffffL
        return "%08x-%04x-7%03x-%04x-%012x".format(ms ushr 16, ms and 0xffff, a, b, c)
    }
}

private const val LINK_NS = "b22bf3e1-46d9-4d64-85c8-2ba2376bf4b2"

class ConvergenceTest {
    /** What the runs exercised (printed, so a generator that stops reaching a path is visible). */
    private val stats = sortedMapOf<String, Int>()

    private fun count(key: String, n: Int = 1) {
        stats[key] = (stats[key] ?: 0) + n
    }
    private class Client(val name: String, val file: File) {
        lateinit var persistence: SqlitePersistence
        lateinit var engine: Engine
        val log = ArrayList<String>()
    }

    @Test
    fun everyEngineConvergesOnTheServerState() {
        val only = System.getenv("TP_SEED")?.toLongOrNull()
        val seeds = if (only != null) listOf(only) else (1L..250L).toList()
        val started = System.nanoTime()
        for (seed in seeds) runSeed(seed, clients = 3 + (seed % 2).toInt(), steps = 600)
        println("convergence: ${seeds.size} seeds in ${(System.nanoTime() - started) / 1_000_000} ms; $stats")
    }

    private fun runSeed(seed: Long, clients: Int, steps: Int) = runTest(timeout = 2.minutes) {
        val dir = Files.createTempDirectory("tp-conv").toFile()
        try {
            simulate(this, seed, clients, steps, dir)
        } catch (e: Throwable) {
            throw AssertionError("convergence failed for seed $seed (TP_SEED=$seed replays it): ${e.message}", e)
        } finally {
            dir.deleteRecursively()
        }
    }

    private suspend fun simulate(scope: TestScope, seed: Long, n: Int, steps: Int, dir: File) {
        val rnd = Random(seed)
        val ids = TestIds(Random(seed * 31 + 7))
        val server = FakeServer()
        val dispatcher = StandardTestDispatcher(scope.testScheduler)
        val nets = (0 until n).map { SimNet(server, Random(seed * 17 + it)) }
        val cs = (0 until n).map { Client("engine$it", File(dir, "c$it.db")) }

        fun boot(i: Int) {
            val c = cs[i]
            c.persistence =
                SqlitePersistence(BundledSQLiteDriver(), c.file.path, dispatcher) { e ->
                    c.log.add("persist error $e all")
                    throw AssertionError("${c.name}: write failed", e)
                }
            c.engine =
                Engine(
                    EngineConfig("https://tp.test", WS, USER) { "token" },
                    c.persistence,
                    nets[i].network,
                    dispatcher,
                    dispatcher,
                    scope.testScheduler.timeSource,
                    Random(seed * 101 + i)
                )
            c.engine.addRejectListener { r ->
                count("rejects")
                c.log.add("reject ${r.code} ${r.mutation.op} ${r.mutation.id} all")
            }
            c.engine.start()
        }
        for (i in 0 until n) boot(i)
        scope.runCurrent()

        fun settle() {
            scope.runCurrent()
            for (net in nets) net.openPending()
            scope.runCurrent()
        }

        for (step in 0 until steps) {
            val i = rnd.nextInt(n)
            val c = cs[i]
            val net = nets[i]
            when (rnd.nextInt(100)) {
                in 0..34 -> {
                    val ms = generate(c.engine, rnd, ids)
                    if (ms.isNotEmpty() && c.engine.isHydrated) {
                        for (m in ms) {
                            c.log.add(
                                "#$step ${m.op} ${m.entity} ${m.id} ${m.mask?.paths.orEmpty()} mut=${m.client_mut_id} ${m.task_tag?.task_id ?: ""} ${m.task?.parent_task_id ?: ""} b=${m.trash_batch_id}"
                            )
                        }
                        c.engine.mutate(ms)
                        count("mutations", ms.size)
                    }
                }

                in 35..54 -> net.live().randomOrNull(rnd)?.deliverToServer(1 + rnd.nextInt(3))

                in 55..79 -> net.live().randomOrNull(rnd)?.deliverToClient(1 + rnd.nextInt(4))

                in 80..83 -> net.live().randomOrNull(rnd)?.kill()

                in 84..85 -> net.failConnects = 1 + rnd.nextInt(4)

                // enough to reach the HTTP fallback
                86 -> net.httpDown = !net.httpDown

                87 -> if (rnd.nextInt(4) == 0) server.resetBelow = server.lastSyncId

                // prune the change log
                88 -> {
                    // Restart: a graceful stop (the outbox and the cursor are on disk), then a fresh engine.
                    c.log.add("#$step restart all")
                    count("restarts")
                    c.engine.stop()
                    scope.runCurrent()
                    c.persistence.close()
                    for (l in net.links) l.kill()
                    boot(i)
                }

                89 -> c.engine.onConnectivity(rnd.nextBoolean())

                else -> scope.advanceTimeBy(rnd.nextLong(1, 3_000))
            }
            settle()
            for (net2 in nets) net2.prune()
        }

        // Heal: the network works again and every frame arrives.
        for (net in nets) {
            net.failConnects = 0
            net.httpDown = false
        }
        server.resetBelow = 0
        for (c in cs) c.engine.onConnectivity(true)
        var problems: List<String> = emptyList()
        for (round in 0 until 300) {
            repeat(4) {
                for (net in nets) {
                    for (l in net.live()) {
                        l.deliverToServer()
                        scope.runCurrent()
                        l.deliverToClient()
                        scope.runCurrent()
                    }
                }
                settle()
            }
            problems = cs.flatMap { diff(it, server) }
            if (problems.isEmpty()) break
            scope.advanceTimeBy(1_000)
            settle()
            for (net in nets) net.prune()
        }
        if (problems.isNotEmpty()) {
            for (c in cs) c.engine.stop() // runTest must not run their timers forever while it fails
            fail(problems.take(20).joinToString("\n") + "\n" + dump(problems, cs, server))
        }
        count("changes", server.log.size)
        for (op in Op.entries) count(op.name, server.log.count { it.op == op })
        for (net in nets) {
            count("bootstraps", net.http.requests.count { "/sync/bootstrap" in it.url })
            count("http pulls", net.http.requests.count { "/sync/pull" in it.url })
            count("http pushes", net.http.requests.count { "/sync/push" in it.url })
            count("sockets", net.sockets.sockets.size)
        }
        for (c in cs) {
            c.engine.stop()
            scope.runCurrent()
            c.persistence.close()
        }
    }

    /** The history of the first ids in [problems]: the server's changes and every client's log and state. */
    private fun dump(problems: List<String>, cs: List<Client>, server: FakeServer): String {
        val uuid = Regex("[0-9a-f]{8}-[0-9a-f-]{27}")
        return problems.mapNotNull { uuid.find(it)?.value }.distinct().take(3).joinToString("\n") { id ->
            val changes =
                server.log.filter { it.toString().contains(id) }
                    .joinToString("\n  ") {
                        "${it.sync_id} ${it.op} ${it.entity} ${it.entity_id} cm=${it.client_mut_id}"
                    }
            val clients =
                cs.joinToString("\n") { c ->
                    val st = c.engine.syncState
                    val confirmed = st.stores.values.any { it.confirmed.containsKey(id) }
                    " ${c.name}: cursor=${st.cursor} confirmed=$confirmed outbox=${st.outbox.size} " +
                        "acked=${st.ackedCount}\n   " +
                        c.log.filter { it.contains(id) || it.contains(" all") }.joinToString("\n   ")
                }
            "== $id\n server: $changes\n$clients"
        }
    }

    private fun diff(c: Client, server: FakeServer): List<String> {
        val e = c.engine
        val out = ArrayList<String>()
        if (e.status.value != SyncStatus.Synced) out.add("${c.name}: status ${e.status.value}")
        if (e.pending.value != 0) out.add("${c.name}: ${e.pending.value} pending")
        fun cmp(kind: Kind, mine: Map<String, Row>) {
            val srv = server.rows.getValue(kind)
            for ((id, row) in mine) {
                val o = srv[id]
                if (o ==
                    null
                ) {
                    out.add("${c.name}: $kind $id not on server")
                } else if (o !=
                    row
                ) {
                    out.add("${c.name}: $kind $id differs: $row vs server $o")
                }
            }
            for (id in srv.keys) if (id !in mine) out.add("${c.name}: $kind $id missing")
        }
        cmp(Kind.LIST, e.lists)
        cmp(Kind.TASK, e.tasks)
        cmp(Kind.TAG, e.tags)
        cmp(Kind.TASK_TAG, e.taskTags)
        if (e.settings != server.rows.getValue(Kind.USER_SETTINGS)[SETTINGS]) out.add("${c.name}: settings differ")
        return out
    }

    // ---- random mutations (from what the engine shows, like a user) ----

    private fun <T> List<T>.pick(rnd: Random): T? = if (isEmpty()) null else this[rnd.nextInt(size)]

    private fun stamp(ids: TestIds, m: Mutation): Mutation = m.copy(client_mut_id = ids.next())

    private fun generate(e: Engine, rnd: Random, ids: TestIds): List<Mutation> {
        val lists = e.lists.values.sortedBy { it.id }
        val tasks = e.tasks.values.sortedBy { it.id }
        val tags = e.tags.values.sortedBy { it.id }
        val links = e.taskTags.values.sortedBy { it.id }
        val liveLists = lists.filter { it.deleted_at == null }
        val liveTasks = tasks.filter { it.deleted_at == null }
        val liveTags = tags.filter { it.deleted_at == null }
        val trashed: List<Row> = (
            lists.filter { it.deleted_at != null } + tasks.filter { it.deleted_at != null } +
                tags.filter { it.deleted_at != null }
            )
        val word = { "w" + rnd.nextInt(1000) }
        fun m(
            op: Op,
            entity: EntityKind,
            id: String,
            patch: Row? = null,
            paths: List<String>? = null,
            batch: String = ""
        ) = stamp(
            ids,
            Mutation(
                entity = entity, id = id, op = op, mask = paths?.let { FieldMask(it) }, trash_batch_id = batch,
                list = patch as? PbList, task = patch as? Task, tag = patch as? Tag, task_tag = patch as? TaskTag,
                user_settings = patch as? UserSettings
            )
        )
        val kl = EntityKind.ENTITY_KIND_LIST
        val kt = EntityKind.ENTITY_KIND_TASK
        val kg = EntityKind.ENTITY_KIND_TAG
        val ktt = EntityKind.ENTITY_KIND_TASK_TAG
        return when (rnd.nextInt(20)) {
            0 -> {
                val id = ids.next()
                val parent = if (rnd.nextBoolean()) {
                    liveLists.filter {
                        it.kind != ListKind.LIST_KIND_INBOX
                    }.pick(rnd)?.id.orEmpty()
                } else {
                    ""
                }
                listOf(
                    m(
                        Op.OP_CREATE,
                        kl,
                        id,
                        PbList(
                            id = id,
                            name = word(),
                            parent_id = parent,
                            color = "red",
                            sort_key = "V",
                            kind = ListKind.LIST_KIND_CUSTOM
                        ),
                        listOf("name", "parent_id", "color", "emoji", "sort_key", "kind")
                    )
                )
            }

            1, 2, 3 -> {
                val list = liveLists.pick(rnd) ?: return emptyList()
                val parent = if (rnd.nextInt(3) ==
                    0
                ) {
                    liveTasks.filter { it.list_id == list.id }.pick(rnd)?.id.orEmpty()
                } else {
                    ""
                }
                val id = ids.next()
                val create =
                    m(
                        Op.OP_CREATE,
                        kt,
                        id,
                        Task(
                            id = id,
                            list_id = list.id,
                            parent_task_id = parent,
                            title = word(),
                            status = TaskStatus.TASK_STATUS_TODO,
                            sort_key = "V"
                        ),
                        listOf("list_id", "parent_task_id", "title", "status", "priority", "schedule_kind", "sort_key")
                    )
                val tag = liveTags.pick(rnd)
                if (tag != null && rnd.nextInt(3) == 0) {
                    val link = Ids.uuidv5(LINK_NS, Ids.bytes(id) + Ids.bytes(tag.id))
                    listOf(
                        create,
                        m(
                            Op.OP_CREATE,
                            ktt,
                            link,
                            TaskTag(id = link, task_id = id, tag_id = tag.id),
                            listOf("task_id", "tag_id")
                        )
                    )
                } else {
                    listOf(create)
                }
            }

            4 -> {
                val id = ids.next()
                listOf(
                    m(
                        Op.OP_CREATE,
                        kg,
                        id,
                        Tag(id = id, name = word(), color = "blue", sort_key = "V"),
                        listOf("name", "color", "sort_key")
                    )
                )
            }

            5 -> {
                val t = liveTasks.pick(rnd) ?: return emptyList()
                val g = liveTags.pick(rnd) ?: return emptyList()
                val link = Ids.uuidv5(LINK_NS, Ids.bytes(t.id) + Ids.bytes(g.id))
                listOf(
                    m(
                        Op.OP_CREATE,
                        ktt,
                        link,
                        TaskTag(id = link, task_id = t.id, tag_id = g.id),
                        listOf("task_id", "tag_id")
                    )
                )
            }

            6 -> listOf(m(Op.OP_PURGE, ktt, (links.pick(rnd) ?: return emptyList()).id))

            7, 8, 9 -> {
                // Sometimes a trashed task: the server answers DELETED and the edit rolls back.
                val t = (if (rnd.nextInt(8) == 0) tasks else liveTasks).pick(rnd) ?: return emptyList()
                val all = listOf("title", "priority", "status", "description_md", "sort_key")
                val paths = all.filter { rnd.nextBoolean() }.ifEmpty { listOf("title") }
                val status = listOf(
                    TaskStatus.TASK_STATUS_TODO,
                    TaskStatus.TASK_STATUS_DONE,
                    TaskStatus.TASK_STATUS_WONT_DO,
                    TaskStatus.TASK_STATUS_BACKLOG
                ).pick(rnd)!!
                val patch =
                    Task(
                        title = word(),
                        priority = rnd.nextInt(4),
                        status = status,
                        description_md = word(),
                        sort_key =
                            "V" + (1 + rnd.nextInt(9))
                    )
                listOf(m(Op.OP_UPDATE, kt, t.id, patch, paths))
            }

            10 -> {
                val t = liveTasks.filter { it.parent_task_id.isEmpty() }.pick(rnd) ?: return emptyList()
                val to = liveLists.pick(rnd) ?: return emptyList()
                listOf(m(Op.OP_UPDATE, kt, t.id, Task(list_id = to.id, sort_key = "W"), listOf("list_id", "sort_key")))
            }

            11 -> {
                val l = liveLists.filter { it.kind != ListKind.LIST_KIND_INBOX }.pick(rnd) ?: return emptyList()
                listOf(
                    m(
                        Op.OP_UPDATE,
                        kl,
                        l.id,
                        PbList(name = word(), color = "green"),
                        listOf(if (rnd.nextBoolean()) "name" else "color")
                    )
                )
            }

            12 -> {
                val g = liveTags.pick(rnd) ?: return emptyList()
                listOf(m(Op.OP_UPDATE, kg, g.id, Tag(name = word()), listOf("name")))
            }

            13 -> {
                val s = e.settings ?: return emptyList()
                val paths = listOf("week_start", "title_case", "motto").filter {
                    rnd.nextBoolean()
                }.ifEmpty { listOf("motto") }
                listOf(
                    m(
                        Op.OP_UPDATE,
                        EntityKind.ENTITY_KIND_USER_SETTINGS,
                        s.id,
                        UserSettings(week_start = rnd.nextInt(7), title_case = rnd.nextBoolean(), motto = word()),
                        paths
                    )
                )
            }

            14, 15 -> {
                val r: Row =
                    listOf<List<Row>>(
                        liveLists.filter {
                            it.kind != ListKind.LIST_KIND_INBOX
                        },
                        liveTasks,
                        liveTags
                    ).filter { it.isNotEmpty() }.pick(rnd)?.pick(rnd)
                        ?: return emptyList()
                listOf(m(Op.OP_DELETE, Rows.kindOf(r).entity, Rows.id(r), batch = ids.next()))
            }

            16, 17 -> {
                val r = trashed.sortedBy { Rows.id(it) }.pick(rnd) ?: return emptyList()
                listOf(m(Op.OP_RESTORE, Rows.kindOf(r).entity, Rows.id(r), batch = Rows.batchOf(r)))
            }

            18 -> {
                val r = trashed.sortedBy { Rows.id(it) }.pick(rnd) ?: return emptyList()
                listOf(m(Op.OP_PURGE, Rows.kindOf(r).entity, Rows.id(r), batch = Rows.batchOf(r)))
            }

            else -> {
                // A per-row purge (the undo of a create): a leaf task or a tag; HAS_CHILDREN otherwise.
                val r: Row = (if (rnd.nextBoolean()) liveTasks else liveTags).pick(rnd) ?: return emptyList()
                listOf(m(Op.OP_PURGE, Rows.kindOf(r).entity, Rows.id(r)))
            }
        }
    }
}
