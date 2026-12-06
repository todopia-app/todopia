// Port of web/src/lib/commands/runner.svelte.ts (spec M1c §2.3, ADRs 0004, 0005, 0008, 0011; billing spec §5.4): runs
// commands, sends data steps through the sync engine and keeps the undo / redo stacks of one engine. Keys, the palette
// and notices are the UI's on Android; this is the history.
package com.todopia.appmands

import com.todopia.core.Clock
import com.todopia.core.Faults
import com.todopia.core.Ids
import com.todopia.model.store.PlannerReader
import com.todopia.sync.Access
import com.todopia.sync.Rejection
import com.todopia.sync.accessOf
import java.time.Instant
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import todopia.sync.v1.EntityKind
import todopia.sync.v1.Mutation
import todopia.sync.v1.Op

/** Where a step goes: the app passes `engine::mutate` (stamped mutations, main thread, synchronous). */
fun interface MutationSink {
    fun mutate(m: List<Mutation>)
}

/** The command whose step an undo (or redo) entry holds: [id] for a localised label, [title] as the fallback. */
data class UndoLabel(val id: String, val title: String)

/** A data run that became a new undo entry: its command ([label]) and the [info] its step returned. */
data class UndoStep(val label: UndoLabel, val info: Any?)

/** A run, an undo or a redo whose step could not be computed ([RunOutcome.Failed]): nothing was sent. */
data class CommandFailure(val label: UndoLabel, val error: Throwable)

/**
 * The runtime of one signed-in session's history; main-thread confined like the store it writes (apps/android
 * invariant 1). [reader] is the visible state now (read before each step: the inverse is computed from it, so it must
 * reflect every step sent so far); [rejections] subscribes to the engine's rejects (`engine::addRejectListener`); [ids]
 * makes every `client_mut_id`, DELETE batch and new entity id. [close] unsubscribes. The reject notice is the app's
 * (it listens to the engine); the runner only drops the step a reject made meaningless. [access] is what the account
 * may do now (`accessOf(engine.entitlement(), now)`, read on every run): while it cannot edit, a step holding a
 * mutation of any kind but `user_settings` is refused ([RunOutcome.Paywall], billing spec §5.4).
 */
class Runner(
    private val sink: MutationSink,
    private val reader: () -> PlannerReader,
    rejections: (listener: (Rejection) -> Unit) -> AutoCloseable,
    private val clock: Clock,
    private val environment: () -> CommandEnvironment,
    private val ids: () -> String = Ids::uuidv7,
    private val depth: Int = DEFAULT_DEPTH,
    private val access: () -> Access = { EDITABLE }
) : AutoCloseable {
    /**
     * A stack entry: the step that undoes (or redoes) one application, and the `client_mut_id`s of that application,
     * whose reject makes the entry meaningless. A coalesced entry (ADR 0008) keeps the inverse of its first run and
     * the ids of every merged run.
     */
    private class Entry(val mutations: List<Mutation>, val sent: MutableList<String>, val label: UndoLabel)

    private val undoStack = ArrayDeque<Entry>()
    private val redoStack = ArrayDeque<Entry>()

    /** Forward `client_mut_id` -> the entry holding its inverse (on either stack). */
    private val owner = HashMap<String, Entry>()
    private val historyListeners = LinkedHashSet<() -> Unit>()
    private val stepListeners = LinkedHashSet<(UndoStep) -> Unit>()
    private val failureListeners = LinkedHashSet<(CommandFailure) -> Unit>()
    private val paywallListeners = LinkedHashSet<() -> Unit>()
    private var running = 0

    /** An [executeSaved] is running: its step is not refused for the account's access. */
    private var saved = false

    /**
     * True from the moment a step reaches [sink] until the run (or undo / redo) ends: what throws before it was only
     * computed, so it is isolated; what throws after it is a crash (see [execute]).
     */
    private var sending = false

    /** The entry the last data run pushed or merged into, and its key, while the next run may merge into it. */
    private var open: Pair<Entry, String>? = null

    private val undoable = MutableStateFlow(false)
    private val redoable = MutableStateFlow(false)
    private val label = MutableStateFlow<UndoLabel?>(null)

    val canUndo: StateFlow<Boolean> = undoable.asStateFlow()
    val canRedo: StateFlow<Boolean> = redoable.asStateFlow()

    /** The command at the top of the undo stack ("Undo rename"), null when there is none. */
    val lastUndoLabel: StateFlow<UndoLabel?> = label.asStateFlow()

    private val offReject: AutoCloseable = rejections { r -> onReject(r) }

    /** Runs [command] with [args]; true when a data step was sent or an effect returned. */
    fun <A> run(command: Command<A>, args: A): Boolean = when (execute(command, args)) {
        is RunOutcome.Ran, is RunOutcome.Effect -> true
        RunOutcome.Unavailable, RunOutcome.Paywall, is RunOutcome.Failed -> false
    }

    /**
     * [execute] without the refusal for the account's access (billing spec §5.4): only for an editor's save of text typed
     * before the access ended (the editor at the access-end timer), so nothing typed is lost. The server holds the step
     * (`PAYMENT_REQUIRED`) and it syncs once access returns.
     */
    fun <A> executeSaved(command: Command<A>, args: A): RunOutcome {
        saved = true
        try {
            return execute(command, args)
        } finally {
            saved = false
        }
    }

    /**
     * Whether [command] is offered with [args] now (its `available`, else whether it has a result). One that throws is
     * reported and not offered (a menu row of a command that cannot be computed would only fail).
     */
    fun <A> available(command: Command<A>, args: A): Boolean = Faults.guard("command:${command.id}", { false }) {
        val ctx = context()
        command.available?.invoke(ctx, args) ?: (command.run(ctx, args) != null)
    }

    /**
     * Runs [command] with [args] and says what happened (an effect's value or a step's info for the caller).
     *
     * **Failures** (spec 2026-11-23 reliability §B): a command's mutations are computed — its `available` and `run`,
     * the stamping, the inverse — before anything reaches [sink], so an exception there has changed nothing; it is
     * reported (`Faults`, area `command:<id>`), the failure listeners hear of it and the outcome is
     * [RunOutcome.Failed]. An exception once the step reached [sink] (the engine validating or applying it, or a step
     * listener after it) is not caught: the engine may have applied part of it and the history no longer matches the
     * store, so the process must not go on with that state — it crashes, and the crash journal records it. A
     * cancellation or a VM error (`Faults.isFatal`) is never isolated.
     */
    fun <A> execute(command: Command<A>, args: A): RunOutcome {
        // ADR 0005: no nested steps (a store listener running a command inside `sink.mutate`).
        if (running != 0) throw NestedRun("commands: run inside a running command")
        running++
        sending = false
        try {
            return compute(command, args)
        } catch (e: Throwable) {
            // A nested run is a bug of the caller (ADR 0005), not of this command: it stays loud.
            if (sending || e is NestedRun) throw e
            Faults.isolate("command:${command.id}", e)
            emitFailure(CommandFailure(UndoLabel(command.id, command.title), e))
            return RunOutcome.Failed(e)
        } finally {
            running--
            sending = false
        }
    }

    private fun <A> compute(command: Command<A>, args: A): RunOutcome {
        val ctx = context()
        if (command.available?.invoke(ctx, args) == false) return RunOutcome.Unavailable
        emitChange()
        return when (val r = command.run(ctx, args)) {
            null -> RunOutcome.Unavailable

            is CommandResult.Effect -> RunOutcome.Effect(r.value)

            is CommandResult.Data -> if (r.mutations.isEmpty()) {
                RunOutcome.Unavailable
            } else if (refused(r.mutations)) {
                emitPaywall()
                RunOutcome.Paywall
            } else {
                data(command, r)
                RunOutcome.Ran(r.info)
            }
        }
    }

    /**
     * Billing spec §5.4: the account cannot edit and [muts] change more than its preferences. One check here covers every
     * command, gesture, menu, undo and redo; the server refuses the same (PAYMENT_REQUIRED), this only spares the round
     * trip and keeps the history clean.
     */
    private fun refused(muts: List<Mutation>): Boolean =
        !saved && muts.any { it.entity != EntityKind.ENTITY_KIND_USER_SETTINGS } && !access().canEdit

    /** Sends a stamped step: from here on a failure is not isolated ([execute]). */
    private fun send(m: List<Mutation>) {
        sending = true
        sink.mutate(m)
    }

    private fun <A> data(command: Command<A>, r: CommandResult.Data) {
        if (!r.undo) {
            // ADR 0011: sent like any step, but the history stays as it is: no entry, redo kept, and an open
            // coalescing run stays open. A reject has no entry to drop (`owner` has no record of these ids).
            send(stamp(r.mutations))
            return
        }
        val top = undoStack.lastOrNull()
        val o = open
        // ADR 0008: only a run straight after the one that opened the entry, with the same key and within its footprint.
        var pushed: Entry? = null
        if (r.coalesce != null && o != null && o.second == r.coalesce && o.first === top && covers(top, r.mutations)) {
            merge(top, r.mutations)
        } else {
            pushed = apply(r.mutations, UndoLabel(command.id, command.title))
            if (pushed != null) push(undoStack, pushed)
            open = if (pushed != null && r.coalesce != null) pushed to r.coalesce else null
        }
        clear(redoStack)
        refresh()
        if (pushed != null) emitStep(UndoStep(pushed.label, r.info))
    }

    /**
     * Undoes the top step (recomputing its forward step for redo from the visible state); false when there is none, its
     * redo could not be computed (reported like a failed run: nothing sent, the entry kept) or the account cannot edit
     * (the paywall listeners hear of it; the entry kept).
     */
    fun undo(): Boolean = step(undoStack, redoStack)

    /** Redoes the top undone step; false when there is none or it could not be computed (as [undo]). */
    fun redo(): Boolean = step(redoStack, undoStack)

    /**
     * [listener] runs before the history changes: a command runs, an undo or redo executes, or a reject drops an
     * entry (a notice's "Undo" must not outlive its step). Close to unsubscribe.
     */
    fun addHistoryListener(listener: () -> Unit): AutoCloseable {
        historyListeners.add(listener)
        return AutoCloseable { historyListeners.remove(listener) }
    }

    /**
     * [listener] runs after a data run pushed a new undo entry (the phone's "Completed · Undo" notice): not for a run
     * merged into an open entry (ADR 0008), a run with `undo = false` (ADR 0011), an undo or a redo. It runs inside the
     * run, so it must not run a command (ADR 0005). Close to unsubscribe.
     */
    fun addStepListener(listener: (UndoStep) -> Unit): AutoCloseable {
        stepListeners.add(listener)
        return AutoCloseable { stepListeners.remove(listener) }
    }

    /**
     * [listener] runs when a run, an undo or a redo failed before anything was sent ([RunOutcome.Failed]): the phone's
     * "Couldn't do that". It runs inside the run, so it must not run a command (ADR 0005). Close to unsubscribe.
     */
    fun addFailureListener(listener: (CommandFailure) -> Unit): AutoCloseable {
        failureListeners.add(listener)
        return AutoCloseable { failureListeners.remove(listener) }
    }

    /**
     * [listener] runs when a run, an undo or a redo was refused because the account cannot edit ([RunOutcome.Paywall]):
     * the phone's "Editing is paused" notice. It runs inside the run, so it must not run a command (ADR 0005). Close to
     * unsubscribe.
     */
    fun addPaywallListener(listener: () -> Unit): AutoCloseable {
        paywallListeners.add(listener)
        return AutoCloseable { paywallListeners.remove(listener) }
    }

    override fun close() = offReject.close()

    private fun context() = CommandContext(reader(), clock, environment(), ids, Ids::uuidv5)

    private fun refresh() {
        undoable.value = undoStack.isNotEmpty()
        redoable.value = redoStack.isNotEmpty()
        label.value = undoStack.lastOrNull()?.label
    }

    private fun forget(e: Entry) {
        for (id in e.sent) owner.remove(id)
    }

    private fun push(stack: ArrayDeque<Entry>, e: Entry) {
        stack.addLast(e)
        for (id in e.sent) owner[id] = e
        if (stack.size > depth) forget(stack.removeFirst())
    }

    private fun clear(stack: ArrayDeque<Entry>) {
        stack.forEach(::forget)
        stack.clear()
    }

    private fun emitChange() {
        for (l in historyListeners.toList()) l()
    }

    private fun emitStep(s: UndoStep) {
        for (l in stepListeners.toList()) l(s)
    }

    private fun emitFailure(f: CommandFailure) {
        for (l in failureListeners.toList()) l(f)
    }

    private fun emitPaywall() {
        for (l in paywallListeners.toList()) l()
    }

    /** Each mutation with a fresh `client_mut_id` and, on a DELETE, a fresh `trash_batch_id`. */
    private fun stamp(muts: List<Mutation>): List<Mutation> = muts.map { m ->
        if (m.op == Op.OP_DELETE) {
            m.copy(client_mut_id = ids(), trash_batch_id = ids())
        } else {
            m.copy(client_mut_id = ids())
        }
    }

    /** Spec §2.3 "Applying a step": fresh identity, inverse from the pre-image, sent. Null when nothing inverts. */
    private fun apply(muts: List<Mutation>, label: UndoLabel): Entry? {
        val fresh = stamp(muts)
        val inverse = invertStep(fresh, reader())
        send(fresh)
        return if (inverse.isEmpty()) null else Entry(inverse, fresh.mapTo(ArrayList()) { it.client_mut_id }, label)
    }

    /** ADR 0008: sends [muts] as part of [e]; no inverse is computed (it keeps its first run's), the new ids join it. */
    private fun merge(e: Entry, muts: List<Mutation>) {
        val fresh = stamp(muts)
        send(fresh)
        for (m in fresh) {
            e.sent.add(m.client_mut_id)
            owner[m.client_mut_id] = e
        }
    }

    /** A merged run may only UPDATE fields the entry's (first) inverse restores, or undo would leave part of it applied. */
    private fun covers(e: Entry, muts: List<Mutation>): Boolean = muts.all { m ->
        val paths = m.mask?.paths
        m.op == Op.OP_UPDATE && paths != null && e.mutations.any { i ->
            i.op == Op.OP_UPDATE && i.entity == m.entity && i.id == m.id && i.mask?.paths?.containsAll(paths) == true
        }
    }

    private fun step(from: ArrayDeque<Entry>, to: ArrayDeque<Entry>): Boolean {
        val e = from.lastOrNull() ?: return false
        if (running != 0) throw NestedRun("commands: undo / redo inside a running command")
        // Refused without touching the stacks: the entry is there again once editing resumes.
        if (refused(e.mutations)) {
            emitPaywall()
            return false
        }
        sending = false
        try {
            emitChange()
            open = null
            val back = apply(e.mutations, e.label)
            from.removeLast()
            forget(e)
            if (back != null) push(to, back)
            refresh()
            return true
        } catch (t: Throwable) {
            // As [execute]: the step's inverse is computed before it is sent; a failure after that is a crash.
            if (sending || t is NestedRun) throw t
            Faults.isolate("command:${e.label.id}", t)
            emitFailure(CommandFailure(e.label, t))
            return false
        } finally {
            sending = false
        }
    }

    private fun onReject(r: Rejection) {
        val e = owner[r.mutation.client_mut_id] ?: return
        emitChange()
        forget(e)
        undoStack.remove(e)
        redoStack.remove(e)
        if (open?.first === e) open = null
        refresh()
    }

    /** ADR 0005's refusal: a run or an undo started while a command runs. Never isolated. */
    private class NestedRun(message: String) : IllegalStateException(message)

    companion object {
        /** Entries per stack. */
        const val DEFAULT_DEPTH = 100

        /** No entitlement row: the account can edit (the default for a runner nothing gates). */
        private val EDITABLE: Access = accessOf(null, Instant.EPOCH)
    }
}
