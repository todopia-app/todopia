// Android's own (spec 2026-11-23 reliability §B): a command whose step cannot be computed applies nothing, is reported
// and returns a failure the shell shows; an exception from the sink (the engine) and a VM error still propagate.
package com.todopia.appmands

import com.todopia.core.Faults
import com.todopia.model.task.renameTask
import kotlin.coroutines.cancellation.CancellationException
import kotlin.test.AfterTest
import kotlin.test.BeforeTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertIs
import kotlin.test.assertSame
import kotlin.test.assertTrue
import todopia.sync.v1.Mutation

private val rename = Command<String>("task.rename", "Rename task") { ctx, title ->
    CommandResult.Data(listOf(renameTask(ctx.reader.tasks.getValue("t1"), title)))
}

private fun throwing(error: Throwable, available: Boolean = false) = Command<Unit>(
    "task.move",
    "Move task",
    available = if (available) { _, _ -> throw error } else null
) { _, _ -> throw error }

class RunnerFailureTest {
    private val reported = mutableListOf<Pair<String, Throwable>>()
    private val failures = mutableListOf<CommandFailure>()
    private lateinit var h: Harness

    @BeforeTest
    fun before() {
        Faults.install { area, e -> reported += area to e }
        h = Harness(FakeStore(tasks = listOf(task("t1") { it.copy(title = "old") })))
        h.runner.addFailureListener { failures += it }
    }

    @AfterTest
    fun after() = Faults.reset()

    @Test
    fun aCommandThatThrowsComputesNothingAppliesNothingReportsAndFails() {
        h.run(rename, "first")
        val sentBefore = h.store.calls.size
        val boom = IllegalArgumentException("bad regex")
        val out = h.run(throwing(boom), Unit)
        assertEquals(RunOutcome.Failed(boom), out)
        assertEquals(sentBefore, h.store.calls.size, "nothing reached the store")
        assertEquals("first", h.task("t1")?.title)
        assertEquals(listOf("command:task.move" to boom as Throwable), reported)
        assertEquals(listOf(CommandFailure(UndoLabel("task.move", "Move task"), boom)), failures)
        // The history is as it was: the earlier step is still the one undone.
        assertEquals(UndoLabel("task.rename", "Rename task"), h.runner.lastUndoLabel.value)
        assertFalse(h.runner.run(throwing(boom), Unit), "run says nothing ran")
        assertTrue(h.runner.undo())
        assertEquals("old", h.task("t1")?.title)
    }

    @Test
    fun theRunnerKeepsWorkingAfterAFailure() {
        h.run(throwing(IllegalStateException("x")), Unit)
        assertIs<RunOutcome.Ran>(h.run(rename, "new"))
        assertEquals("new", h.task("t1")?.title)
    }

    @Test
    fun anAvailableThatThrowsIsNotOfferedAndIsReported() {
        val boom = IllegalStateException("x")
        assertFalse(h.available(throwing(boom, available = true), Unit))
        assertEquals("command:task.move", reported.single().first)
        assertEquals(RunOutcome.Failed(boom), h.run(throwing(boom, available = true), Unit))
    }

    @Test
    fun cancellationAndVmErrorsPassThrough() {
        for (e in listOf<Throwable>(CancellationException("left"), OutOfMemoryError("heap"), StackOverflowError())) {
            assertSame(e, assertFailsWith<Throwable> { h.run(throwing(e), Unit) })
        }
        assertTrue(reported.isEmpty())
        assertTrue(failures.isEmpty())
        // The run counter was released: the next run is not a "nested" one.
        assertIs<RunOutcome.Ran>(h.run(rename, "new"))
    }

    @Test
    fun anExceptionFromTheEngineIsNotIsolated() {
        val engine = object : MutationSink {
            override fun mutate(m: List<Mutation>) = throw IllegalStateException("apply failed half-way")
        }
        val runner = Runner(engine, h.store::reader, h.store::addRejectListener, h.clock, { h.env })
        assertFailsWith<IllegalStateException> { runner.execute(rename, "new") }
        assertTrue(reported.isEmpty())
    }

    @Test
    fun anUndoWhoseRedoCannotBeComputedSendsNothingAndKeepsTheEntry() {
        var broken = false
        val store = h.store
        val runner = Runner(
            store,
            { if (broken) throw IllegalStateException("store unreadable") else store.reader() },
            store::addRejectListener,
            h.clock,
            { h.env }
        )
        runner.addFailureListener { failures += it }
        runner.execute(rename, "new")
        val sent = store.calls.size
        broken = true
        assertFalse(runner.undo())
        assertEquals(sent, store.calls.size)
        assertEquals("command:task.rename", reported.single().first)
        assertEquals(UndoLabel("task.rename", "Rename task"), failures.single().label)
        broken = false
        assertTrue(runner.canUndo.value, "the entry stays")
        assertTrue(runner.undo())
        assertEquals("old", h.task("t1")?.title)
    }
}
