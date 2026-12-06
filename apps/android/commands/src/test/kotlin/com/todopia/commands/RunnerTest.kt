// Port of web/src/lib/commands/runner.svelte.test.ts and runner.run.test.ts (the history: stamping, undo / redo from
// the pre-image, stacks, rejects, coalescing ADR 0008, `undo:false` ADR 0011). Keys, sequences, the palette's meta and
// the reject notice are the UI's on Android, so their cases are not ported.
package com.todopia.appmands

import com.todopia.model.settings.setWeekStart
import com.todopia.model.task.renameTask
import com.todopia.model.task.setPriority
import com.todopia.model.task.trashTask
import com.todopia.sync.accessOf
import kotlin.test.BeforeTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertNotEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue
import todopia.sync.v1.Entitlement
import todopia.sync.v1.Op
import todopia.sync.v1.Plan

private fun live(ctx: CommandContext, id: String) = ctx.reader.tasks[id]?.takeIf { it.deleted_at == null }

private data class Rename(val id: String, val title: String)

private val rename = Command<Rename>("task.rename", "Rename task", { ctx, a -> live(ctx, a.id) != null }) { ctx, a ->
    CommandResult.Data(listOf(renameTask(live(ctx, a.id)!!, a.title)))
}

private val delete = Command<TaskRef>("task.delete", "Delete task", { ctx, a -> live(ctx, a.id) != null }) { ctx, a ->
    CommandResult.Data(listOf(trashTask(live(ctx, a.id)!!)))
}

private val empty = Command<TaskRef>("task.toggleDone", "Complete") { _, _ -> CommandResult.Data(emptyList()) }

private val nothing = Command<TaskRef>("task.startRename", "Rename") { _, _ -> null }

private val effect = Command<Unit>("account.signOut", "Sign out") { _, _ -> CommandResult.Effect("signed out") }

class RunnerTest {
    private lateinit var h: Harness

    private fun setup(depth: Int = Runner.DEFAULT_DEPTH) {
        h = Harness(FakeStore(tasks = listOf(task("t1") { it.copy(title = "old") })), depth = depth)
    }

    private fun title() = h.task("t1")?.title

    @BeforeTest
    fun before() = setup()

    @Test
    fun whenUnavailableNothingIsSentAndNothingIsOnTheStack() {
        assertFalse(h.available(rename, Rename("nope", "x")))
        assertEquals(RunOutcome.Unavailable, h.run(rename, Rename("nope", "x")))
        assertFalse(h.runner.run(rename, Rename("nope", "x")))
        assertTrue(h.store.calls.isEmpty())
        assertFalse(h.runner.canUndo.value)
    }

    @Test
    fun aNullResultOrAnEmptyStepIsUnavailableAndChangesNothing() {
        assertEquals(RunOutcome.Unavailable, h.run(nothing, TaskRef("t1")))
        assertEquals(RunOutcome.Unavailable, h.run(empty, TaskRef("t1")))
        assertFalse(h.available(nothing, TaskRef("t1")))
        assertTrue(h.store.calls.isEmpty())
        assertFalse(h.runner.canUndo.value)
    }

    @Test
    fun renameUndoRedoEveryApplicationHasFreshClientMutIds() {
        assertTrue(h.runner.run(rename, Rename("t1", "new")))
        assertEquals("new", title())
        assertTrue(h.runner.canUndo.value)
        assertEquals(UndoLabel("task.rename", "Rename task"), h.runner.lastUndoLabel.value)
        assertTrue(h.runner.undo())
        assertEquals("old", title())
        assertEquals(false to true, h.runner.canUndo.value to h.runner.canRedo.value)
        assertNull(h.runner.lastUndoLabel.value)
        assertTrue(h.runner.redo())
        assertEquals("new", title())
        assertEquals(true to false, h.runner.canUndo.value to h.runner.canRedo.value)
        h.runner.undo()
        assertEquals("old", title())
        val ids = h.store.sent.map { it.client_mut_id }
        assertEquals(4, ids.size)
        assertTrue(ids.all { it.isNotEmpty() })
        assertEquals(4, ids.toSet().size)
        assertFalse(h.runner.undo(), "nothing left to undo")
    }

    @Test
    fun deleteUndoRedoUndoAFreshBatchPerDeleteEachRestoreCarriesItsDeletesBatch() {
        h.run(delete, TaskRef("t1"))
        assertNotNull(h.task("t1")?.deleted_at)
        h.runner.undo()
        h.runner.redo()
        h.runner.undo()
        val (d1, r1, d2, r2) = h.store.sent
        assertEquals(
            listOf(Op.OP_DELETE, Op.OP_RESTORE, Op.OP_DELETE, Op.OP_RESTORE),
            listOf(d1.op, r1.op, d2.op, r2.op)
        )
        assertNotEquals("", d1.trash_batch_id)
        assertNotEquals("", d2.trash_batch_id)
        assertNotEquals(d1.trash_batch_id, d2.trash_batch_id)
        assertEquals(d1.trash_batch_id, r1.trash_batch_id)
        assertEquals(d2.trash_batch_id, r2.trash_batch_id)
        assertNull(h.task("t1")?.deleted_at)
    }

    @Test
    fun aRemoteEditBetweenUndoAndRedoIsRestoredByTheNextUndoNotTheStaleValue() {
        h.run(rename, Rename("t1", "new"))
        h.runner.undo()
        h.store.tasks["t1"] = task("t1") { it.copy(title = "remote") }
        h.runner.redo()
        assertEquals("new", title())
        h.runner.undo()
        assertEquals("remote", title())
    }

    @Test
    fun eachStackHoldsAtMost100EntriesTheOldestIsDropped() {
        for (i in 0..100) h.run(rename, Rename("t1", "v$i"))
        repeat(100) {
            assertTrue(h.runner.canUndo.value)
            h.runner.undo()
        }
        assertFalse(h.runner.canUndo.value)
        assertEquals("v0", title())
        // The redo stack is bounded too.
        repeat(100) { assertTrue(h.runner.redo()) }
        assertFalse(h.runner.redo())
        assertEquals("v100", title())
    }

    @Test
    fun theDepthOptionOverridesTheDefault() {
        setup(depth = 2)
        for (t in listOf("a", "b", "c")) h.run(rename, Rename("t1", t))
        h.runner.undo()
        h.runner.undo()
        assertFalse(h.runner.canUndo.value)
        assertEquals("a", title())
    }

    @Test
    fun aNewCommandAfterAnUndoClearsRedo() {
        h.run(rename, Rename("t1", "new"))
        h.runner.undo()
        assertTrue(h.runner.canRedo.value)
        h.run(rename, Rename("t1", "other"))
        assertFalse(h.runner.canRedo.value)
    }

    @Test
    fun aRejectOfAnUndoDropsItsRedoEntry() {
        h.run(rename, Rename("t1", "new"))
        h.runner.undo()
        assertTrue(h.runner.canRedo.value)
        h.store.reject(h.store.calls[1][0])
        assertFalse(h.runner.canRedo.value)
        assertFalse(h.runner.canUndo.value)
        // No stuck state: the runner keeps working.
        h.run(rename, Rename("t1", "again"))
        assertTrue(h.runner.canUndo.value)
    }

    @Test
    fun aRejectRemovesExactlyTheEntryHoldingThatMutationsInverse() {
        h.run(rename, Rename("t1", "a"))
        h.run(rename, Rename("t1", "b"))
        h.store.reject(h.store.calls[1][0])
        h.runner.undo() // undoes "a" (the inverse of "b" is gone)
        assertEquals("old", title())
        assertFalse(h.runner.canUndo.value)
        // A reject of a mutation whose entry already left the stacks changes nothing.
        h.store.reject(h.store.calls[0][0])
        assertTrue(h.runner.canRedo.value)
    }

    @Test
    fun anEffectReturnsItsValueAndLeavesTheStacksAlone() {
        h.run(rename, Rename("t1", "new"))
        h.run(rename, Rename("t1", "newer"))
        h.runner.undo()
        assertEquals(RunOutcome.Effect("signed out"), h.run(effect, Unit))
        assertTrue(h.runner.run(effect, Unit))
        assertEquals(true to true, h.runner.canUndo.value to h.runner.canRedo.value)
    }

    @Test
    fun aDataStepReturnsItsInfo() {
        val withInfo = Command<Unit>("task.rename", "Rename task") { ctx, _ ->
            CommandResult.Data(listOf(renameTask(live(ctx, "t1")!!, "x")), info = TaskCreated("t1"))
        }
        assertEquals(RunOutcome.Ran(TaskCreated("t1")), h.run(withInfo, Unit))
    }

    @Test
    fun historyListenersFireBeforeTheCommandRunsOncePerRunUndoOrRedo() {
        val order = ArrayList<String>()
        val logged = Command<Rename>("task.rename", "Rename task") { ctx, a ->
            order += "run"
            CommandResult.Data(listOf(renameTask(live(ctx, a.id)!!, a.title)))
        }
        val off = h.runner.addHistoryListener { order += "change" }
        h.run(logged, Rename("t1", "new"))
        h.runner.undo()
        h.runner.redo()
        assertEquals(listOf("change", "run", "change", "change"), order)
        // An unavailable command fires nothing.
        h.run(rename, Rename("nope", "x"))
        assertEquals(4, order.size)
        off.close()
        h.runner.undo()
        assertEquals(4, order.size)
    }

    @Test
    fun aRejectThatDropsAnEntryFiresTheHistoryListeners() {
        h.run(rename, Rename("t1", "new"))
        var changes = 0
        h.runner.addHistoryListener { changes++ }
        h.store.reject(h.store.calls[0][0])
        assertEquals(1, changes)
        h.store.reject(h.store.calls[0][0])
        assertEquals(1, changes, "no entry left to drop")
    }

    @Test
    fun closeUnsubscribesFromRejects() {
        assertEquals(1, h.store.rejectListenerCount)
        h.runner.close()
        assertEquals(0, h.store.rejectListenerCount)
    }

    @Test
    fun aRunInsideARunningCommandThrows() {
        val nested = Command<Unit>("task.rename", "Rename task") { _, _ ->
            h.run(rename, Rename("t1", "inner"))
            CommandResult.Data(emptyList())
        }
        assertFailsWith<IllegalStateException> { h.run(nested, Unit) }
        assertTrue(h.store.calls.isEmpty())
        // The runner recovers.
        assertTrue(h.runner.run(rename, Rename("t1", "after")))
    }

    @Test
    fun theLabelFollowsTheTopOfTheUndoStack() {
        val prio = Command<Int>("task.setPriority", "Set priority") { ctx, p ->
            CommandResult.Data(listOf(setPriority(live(ctx, "t1")!!, p)))
        }
        h.run(rename, Rename("t1", "new"))
        h.run(prio, 2)
        assertEquals("task.setPriority", h.runner.lastUndoLabel.value?.id)
        h.runner.undo()
        assertEquals("task.rename", h.runner.lastUndoLabel.value?.id)
        h.runner.redo()
        assertEquals("task.setPriority", h.runner.lastUndoLabel.value?.id)
    }
}

class CoalescingTest {
    private var key: String? = "desc:t1:s1"

    /** Another task the next rename also renames (a run outside the entry's footprint). */
    private var also: String? = null

    private val coalescing = Command<Rename>("task.rename", "Rename task") { ctx, a ->
        CommandResult.Data(listOfNotNull(a.id, also).map { renameTask(live(ctx, it)!!, a.title) }, coalesce = key)
    }
    private val priority = Command<Int>("task.setPriority", "Set priority") { ctx, p ->
        CommandResult.Data(listOf(setPriority(live(ctx, "t1")!!, p)))
    }

    /** A data step without an inverse (its target is unknown): applied, but nothing is pushed. */
    private val ghost = Command<Unit>("task.delete", "Rename a task the store does not have") { _, _ ->
        CommandResult.Data(listOf(renameTask(task("ghost"), "x")))
    }

    private val h =
        Harness(
            FakeStore(
                tasks = listOf(
                    task("t1") {
                        it.copy(title = "old")
                    },
                    task("t2") { it.copy(title = "other") }
                )
            )
        )

    private fun title() = h.task("t1")?.title

    private fun rename(t: String) = assertTrue(h.runner.run(coalescing, Rename("t1", t)))

    /** Undoes until the stack is empty; the number of entries it held. */
    private fun undoAll(): Int {
        var n = 0
        while (h.runner.canUndo.value) {
            h.runner.undo()
            n++
        }
        return n
    }

    @Test
    fun twoRunsWithTheSameKeyBothSentOneUndoEntry() {
        rename("B")
        rename("C")
        assertEquals(2, h.store.calls.size)
        assertEquals("C", title())
        h.runner.undo()
        assertEquals("old", title())
        assertFalse(h.runner.canUndo.value)
    }

    @Test
    fun redoReappliesTheLatestForwardState() {
        rename("B")
        rename("C")
        rename("D")
        h.runner.undo()
        assertEquals("old", title())
        h.runner.redo()
        assertEquals("D", title())
        assertFalse(h.runner.canRedo.value)
        h.runner.undo()
        assertEquals("old", title())
    }

    @Test
    fun aDifferentCommandInBetweenEndsTheMerge() {
        rename("B")
        assertTrue(h.runner.run(priority, 2))
        rename("C")
        h.runner.undo()
        assertEquals("B", title())
        assertEquals(2, h.task("t1")?.priority)
        assertEquals(2, undoAll())
        assertEquals("old", title())
        assertEquals(0, h.task("t1")?.priority)
    }

    @Test
    fun aDifferentKeyStartsANewEntry() {
        rename("B")
        key = "desc:t1:s2"
        rename("C")
        h.runner.undo()
        assertEquals("B", title())
        assertEquals(1, undoAll())
        assertEquals("old", title())
    }

    @Test
    fun aResultWithoutAKeyNeverMerges() {
        key = null
        rename("B")
        rename("C")
        assertEquals(2, undoAll())
        assertEquals("old", title())
    }

    @Test
    fun afterAnUndoOrARedoARunWithTheOldKeyStartsANewEntry() {
        rename("B")
        rename("C")
        h.runner.undo()
        h.runner.redo()
        assertEquals("C", title())
        rename("D")
        h.runner.undo()
        assertEquals("C", title())
        h.runner.undo()
        assertEquals("old", title())
        assertFalse(h.runner.canUndo.value)

        rename("E")
        h.runner.undo()
        rename("F")
        h.runner.undo()
        assertEquals("old", title())
        assertFalse(h.runner.canUndo.value)
    }

    @Test
    fun anEffectRunAndAnUnavailableRunInBetweenKeepTheMergeOpen() {
        rename("B")
        assertEquals(RunOutcome.Effect("signed out"), h.run(effect, Unit))
        assertEquals(RunOutcome.Unavailable, h.run(nothing, TaskRef("t1")))
        rename("C")
        assertEquals(1, undoAll())
        assertEquals("old", title())
    }

    @Test
    fun aDataRunThatPushesNothingInBetweenEndsTheMerge() {
        rename("B")
        assertTrue(h.runner.run(ghost, Unit))
        rename("C")
        h.runner.undo()
        assertEquals("B", title())
        assertEquals(1, undoAll())
        assertEquals("old", title())
    }

    @Test
    fun aSameKeyRunOutsideTheEntrysFootprintIsItsOwnEntry() {
        rename("B")
        also = "t2"
        rename("C")
        assertEquals("C", h.task("t2")?.title)
        h.runner.undo()
        assertEquals("B", title())
        assertEquals("other", h.task("t2")?.title)
        h.runner.undo()
        assertEquals("old", title())
        assertFalse(h.runner.canUndo.value)
    }

    @Test
    fun afterARunOutsideTheFootprintTheNextRunWithTheKeyMergesIntoTheNewEntry() {
        rename("B")
        also = "t2"
        rename("C")
        rename("D")
        assertEquals(2, undoAll())
        assertEquals("old", title())
        assertEquals("other", h.task("t2")?.title)
    }

    @Test
    fun aRejectOfTheMergedRunsMutationDropsTheCoalescedEntry() {
        rename("B")
        rename("C")
        var changes = 0
        h.runner.addHistoryListener { changes++ }
        h.store.reject(h.store.calls[1][0])
        assertFalse(h.runner.canUndo.value)
        assertEquals(1, changes)
        // The first run's id still belonged to the same (now dropped) entry: nothing else to drop.
        h.store.reject(h.store.calls[0][0])
        assertEquals(1, changes)
    }

    @Test
    fun aRejectOfTheFirstRunsMutationDropsTheCoalescedEntryToo() {
        rename("B")
        rename("C")
        h.store.reject(h.store.calls[0][0])
        assertFalse(h.runner.canUndo.value)
        rename("D")
        h.runner.undo()
        assertEquals("C", title())
    }
}

class NonUndoableTest {
    private data class Pref(val day: Int)

    private val renameKeyed = Command<Rename>("task.rename", "Rename task") { ctx, a ->
        CommandResult.Data(listOf(renameTask(live(ctx, a.id)!!, a.title)), coalesce = "desc:t1:s1")
    }
    private val priority = Command<Int>("task.setPriority", "Set priority") { ctx, p ->
        CommandResult.Data(listOf(setPriority(live(ctx, "t1")!!, p)))
    }
    private val pref = Command<Pref>("settings.weekStart", "Week start") { ctx, a ->
        CommandResult.Data(listOf(setWeekStart(ctx.reader.settings!!, a.day)!!), undo = false)
    }

    private val h = Harness(
        FakeStore(
            tasks = listOf(
                task("t1") {
                    it.copy(title = "old")
                }
            ),
            settings = settings { it.copy(week_start = 1) }
        )
    )

    private fun title() = h.task("t1")?.title

    private fun weekStart() = h.store.settings?.week_start

    private fun pref(day: Int) = assertTrue(h.runner.run(pref, Pref(day)))

    @Test
    fun sendsTheMutationWithAFreshIdAndPushesNoUndoEntry() {
        pref(7)
        assertEquals(7, weekStart())
        assertEquals(1, h.store.calls.size)
        assertNotEquals("", h.store.calls[0][0].client_mut_id)
        assertFalse(h.runner.canUndo.value)
        assertFalse(h.runner.canRedo.value)
    }

    @Test
    fun undoAfterARenameAndAPreferenceUndoesTheRenameThePreferenceStays() {
        h.run(renameKeyed, Rename("t1", "new"))
        pref(7)
        assertTrue(h.runner.canUndo.value)
        h.runner.undo()
        assertEquals("old", title())
        assertEquals(7, weekStart())
        assertFalse(h.runner.canUndo.value)
    }

    @Test
    fun leavesRedoAsItWas() {
        h.run(renameKeyed, Rename("t1", "new"))
        h.runner.undo()
        assertTrue(h.runner.canRedo.value)
        pref(7)
        assertTrue(h.runner.canRedo.value)
        h.runner.redo()
        assertEquals("new", title())
        assertEquals(7, weekStart())
    }

    @Test
    fun doesNotMakeRedoAppearWhenThereWasNone() {
        h.run(renameKeyed, Rename("t1", "new"))
        pref(7)
        assertFalse(h.runner.canRedo.value)
    }

    @Test
    fun aCoalescingRunContinuesAcrossIt() {
        h.run(renameKeyed, Rename("t1", "B"))
        pref(7)
        h.run(renameKeyed, Rename("t1", "C"))
        assertEquals("C", title())
        assertEquals(3, h.store.calls.size)
        h.runner.undo()
        assertEquals("old", title())
        assertFalse(h.runner.canUndo.value)
    }

    @Test
    fun aNormalDataRunBetweenStillEndsTheCoalescingRun() {
        h.run(renameKeyed, Rename("t1", "B"))
        h.run(priority, 1)
        h.run(renameKeyed, Rename("t1", "C"))
        var n = 0
        while (h.runner.canUndo.value) {
            h.runner.undo()
            n++
        }
        assertEquals(3, n)
    }

    @Test
    fun aRejectOfAPreferenceTouchesNoHistory() {
        h.run(renameKeyed, Rename("t1", "new"))
        h.runner.undo()
        pref(7)
        h.store.reject(h.store.calls[2][0])
        assertTrue(h.runner.canRedo.value)
        assertFalse(h.runner.canUndo.value)
        h.runner.redo()
        assertEquals("new", title())
    }

    @Test
    fun aRejectOfTheEarlierRenameStillDropsItsEntryAfterAPreferenceRan() {
        h.run(renameKeyed, Rename("t1", "new"))
        pref(7)
        h.store.reject(h.store.calls[0][0])
        assertFalse(h.runner.canUndo.value)
    }
}

/** `addStepListener` (Android: the phone's Undo notice): one event per new undo entry, nothing else. */
class StepListenerTest {
    private data class Pref(val day: Int)

    private val keyed = Command<Rename>("task.rename", "Rename task") { ctx, a ->
        CommandResult.Data(listOf(renameTask(live(ctx, a.id)!!, a.title)), coalesce = "desc:t1:s1")
    }
    private val withInfo = Command<Int>("task.setPriority", "Set priority") { ctx, p ->
        CommandResult.Data(listOf(setPriority(live(ctx, "t1")!!, p)), info = TaskCreated("t1"))
    }
    private val pref = Command<Pref>("settings.weekStart", "Week start") { ctx, a ->
        CommandResult.Data(listOf(setWeekStart(ctx.reader.settings!!, a.day)!!), undo = false)
    }
    private val ghost = Command<Unit>("task.rename", "Rename a task the store does not have") { _, _ ->
        CommandResult.Data(listOf(renameTask(task("ghost"), "x")))
    }

    private val h = Harness(
        FakeStore(
            tasks = listOf(
                task("t1") {
                    it.copy(title = "old")
                }
            ),
            settings = settings { it.copy(week_start = 1) }
        )
    )
    private val steps = ArrayList<UndoStep>()
    private val off = h.runner.addStepListener { steps += it }

    @Test
    fun aNewEntryReportsItsCommandAndInfoAfterItIsOnTheStack() {
        var canUndoThen = false
        h.runner.addStepListener { canUndoThen = h.runner.canUndo.value }
        h.run(withInfo, 2)
        assertEquals(listOf(UndoStep(UndoLabel("task.setPriority", "Set priority"), TaskCreated("t1"))), steps)
        assertTrue(canUndoThen)
    }

    @Test
    fun aMergedRunAPreferenceAnUndoARedoAndAnUnavailableRunReportNothing() {
        h.run(keyed, Rename("t1", "a"))
        h.run(keyed, Rename("t1", "ab"))
        assertEquals(1, steps.size, "the merged run is part of the first entry")
        h.run(pref, Pref(7))
        h.runner.undo()
        h.runner.redo()
        h.run(rename, Rename("nope", "x"))
        h.run(ghost, Unit)
        h.run(effect, Unit)
        assertEquals(1, steps.size)
    }

    @Test
    fun closeUnsubscribes() {
        off.close()
        h.run(withInfo, 2)
        assertTrue(steps.isEmpty())
    }
}

/**
 * Billing spec §5.4 (port of web/src/lib/commands/runner.billing.test.ts): while the account cannot edit, a step that
 * holds a mutation of any kind but `user_settings` is refused before anything is sent; preferences still apply.
 * Not ported: "refuses an input command before its run" (Android has no input flag; effects ask first and are refused on
 * the answer, and the shell's New task asks `editOrSayPaused` before opening a field) and "opens the paywall once for
 * refusals in one turn" (the paywall opens once per turn on the web; here one snackbar per refusal, as
 * `refusesDataMutationWhenExpired` counts).
 */
class ExpiredAccessTest {
    private data class Pref(val day: Int)

    private val pref = Command<Pref>("settings.weekStart", "Week start") { ctx, a ->
        CommandResult.Data(listOf(setWeekStart(ctx.reader.settings!!, a.day)!!), undo = false)
    }

    private val h = Harness(
        FakeStore(
            tasks = listOf(
                task("t1") {
                    it.copy(title = "old")
                }
            ),
            settings = settings { it.copy(week_start = 1) }
        )
    )
    private var paywalls = 0

    init {
        h.runner.addPaywallListener { paywalls++ }
    }

    private fun expire() {
        h.access = accessOf(
            Entitlement(id = "u1", user_id = "u1", plan = Plan.PLAN_TRIAL, access_until = NOW.minusSeconds(60)),
            NOW
        )
    }

    @Test
    fun refusesDataMutationWhenExpired() {
        expire()
        assertEquals(RunOutcome.Paywall, h.run(rename, Rename("t1", "new")))
        assertFalse(h.runner.run(rename, Rename("t1", "newer")))
        assertEquals("old", h.task("t1")?.title)
        assertTrue(h.store.calls.isEmpty(), "nothing reached the engine")
        assertFalse(h.runner.canUndo.value, "no undo entry")
        assertEquals(2, paywalls)
    }

    @Test
    fun runSavedAppliesAnEditorsSaveWithoutThePaywall() {
        // The web's "runSaved applies an editor's save of text typed before the end, without the paywall".
        expire()
        assertEquals(RunOutcome.Ran(null), h.runner.executeSaved(rename, Rename("t1", "new")))
        assertEquals("new", h.task("t1")?.title)
        assertEquals(1, h.store.calls.size)
        assertTrue(h.runner.canUndo.value, "one ordinary step")
        assertEquals(0, paywalls)
        // Only that call: a plain run is still refused.
        assertEquals(RunOutcome.Paywall, h.run(rename, Rename("t1", "newer")))
        assertEquals("new", h.task("t1")?.title)
    }

    @Test
    fun allowsSettingsWhenExpired() {
        expire()
        assertTrue(h.runner.run(pref, Pref(7)))
        assertEquals(7, h.store.settings?.week_start)
        assertEquals(1, h.store.calls.size)
        assertEquals(0, paywalls)
    }

    @Test
    fun undoRefusedWhenExpired() {
        assertTrue(h.runner.run(rename, Rename("t1", "new")))
        expire()
        assertFalse(h.runner.undo())
        assertEquals("new", h.task("t1")?.title)
        assertTrue(h.runner.canUndo.value, "the entry stays for when editing resumes")
        assertEquals(1, h.store.calls.size)
        assertEquals(1, paywalls)
        // Access back: the same entry undoes.
        h.access = accessOf(null, NOW)
        assertTrue(h.runner.undo())
        assertEquals("old", h.task("t1")?.title)
    }

    @Test
    fun runsEverythingAsBeforeWhileAccessLasts() {
        assertEquals(RunOutcome.Effect("signed out"), h.run(effect, Unit))
        assertTrue(h.runner.run(rename, Rename("t1", "new")))
        assertEquals("new", h.task("t1")?.title)
        assertEquals(0, paywalls)
    }

    @Test
    fun anEffectStillRunsWhileExpired() {
        // The web's "keeps the order of an effect's side effects": its held ports play in order; here an effect is a
        // value the host plays, and the runner refuses none (it holds no mutation).
        expire()
        assertEquals(RunOutcome.Effect("signed out"), h.run(effect, Unit))
        assertEquals(0, paywalls)
    }

    @Test
    fun editsAgainOnceAccessReturns() {
        expire()
        assertEquals(RunOutcome.Paywall, h.run(rename, Rename("t1", "new")))
        h.access = accessOf(null, NOW)
        assertTrue(h.runner.run(rename, Rename("t1", "new")))
        assertEquals("new", h.task("t1")?.title)
    }
}
