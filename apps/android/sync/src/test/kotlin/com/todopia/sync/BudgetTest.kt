// A loose budget (the idea of web/src/lib/sync/engine.budget.test.ts): it logs the timings and fails only on a
// regression by an order of magnitude, never on a slow machine.
package com.todopia.sync

import java.io.File
import java.nio.file.Files
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import kotlinx.coroutines.test.runTest

class BudgetTest {
    private val limitMs = 3_000L

    @Test
    fun hydrate10000TasksFromSqliteAndRebase1000DeltasOverPendingEdits() {
        val dir = Files.createTempDirectory("tp-budget").toFile()
        val file = File(dir, "tp.db").path
        val tasks =
            (0 until 10_000).map {
                task("t%05d".format(it), "task $it").copy(description_md = "some words ".repeat(10), sort_key = "a$it")
            }
        try {
            runTest {
                val seed = Rig(this, file)
                seed.persistence.queue(PersistOp.ReplaceWorkspace(WS, tasks, cursor = 10))
                seed.persistence.queue(PersistOp.PutMeta(Meta.kinds(WS), Kind.SNAPSHOT_SHAPE))
                seed.persistence.close()

                val r = Rig(this, file)
                var t0 = System.nanoTime()
                r.engine.hydrate()
                val hydrateMs = (System.nanoTime() - t0) / 1_000_000
                assertEquals(10_000, r.engine.tasks.size)

                r.engine.start()
                r.run()
                r.handshake()
                r.engine.mutate((0 until 1_000).map { update(tasks[it].id, "m%04d".format(it), "edited $it") })
                t0 = System.nanoTime()
                for (i in 0 until 1_000) {
                    val row = tasks[i].copy(priority = 3)
                    r.delta(10L + i, 11L + i, change(11L + i, row))
                }
                val deltasMs = (System.nanoTime() - t0) / 1_000_000
                assertEquals("edited 999", r.engine.tasks[tasks[999].id]?.title)
                assertEquals(3, r.engine.tasks[tasks[999].id]?.priority)
                println(
                    "budget: hydrate 10 000 tasks $hydrateMs ms; 1 000 deltas over 1 000 pending edits $deltasMs ms"
                )
                assertTrue(hydrateMs < limitMs, "hydrate took $hydrateMs ms")
                assertTrue(deltasMs < limitMs, "1 000 deltas took $deltasMs ms")
                r.engine.stop()
                r.run()
                r.persistence.close()
            }
        } finally {
            dir.deleteRecursively()
        }
    }
}
