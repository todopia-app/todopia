// Port of the command shapes of web/src/lib/commands/types.ts (Command, CommandResult; ADRs 0004, 0008, 0011).
package com.todopia.appmands

import todopia.sync.v1.Mutation

/**
 * One user action (root invariant 2). [id] is the web's id (the UI localises the title by it); [title] is the English
 * menu label. [run] describes what the action does now and never writes anything: it returns [CommandResult.Data]
 * (mutations: one undo step), [CommandResult.Effect] (a UI-only result, e.g. a question to ask first) or null (not
 * applicable now). [available] is the web's `when`: whether a menu offers the action with these arguments (a row may
 * stay available while running it changes nothing, e.g. the current colour); without it a command is available when
 * [run] gives a result. [internal]: never offered in a menu or palette (the data half of a command that asks first,
 * run after the answer, or a save the UI runs itself). Commands without arguments take [Unit].
 */
class Command<A>(
    val id: String,
    val title: String,
    val available: ((CommandContext, A) -> Boolean)? = null,
    val internal: Boolean = false,
    val run: (CommandContext, A) -> CommandResult?
)

sealed interface CommandResult {
    /**
     * One undo step (ADR 0004): the runner stamps [mutations], computes their inverse from the pre-image and sends them.
     * [coalesce] (ADR 0008): a run with the key of the entry the previous data run opened merges into it when it only
     * UPDATEs fields that entry's inverse restores. [undo] false (ADR 0011: a preference, Delete forever): sent, but
     * no undo entry, redo kept and an open coalescing run left open. [info] is what the UI shows about the step (a
     * notice, a celebration, where the selection goes): one of the types in `Info.kt`, or null.
     */
    data class Data(
        val mutations: List<Mutation>,
        val coalesce: String? = null,
        val undo: Boolean = true,
        val info: Any? = null
    ) : CommandResult

    /** A UI-only result (no mutation, never on the undo stack): [value] tells the caller what to do (`Info.kt`). */
    data class Effect(val value: Any?) : CommandResult
}

/** What [Runner.execute] did. */
sealed interface RunOutcome {
    /** Not available, nothing applicable, or an empty step: nothing was sent and the history is unchanged. */
    data object Unavailable : RunOutcome

    /** A data step was sent; [info] is its [CommandResult.Data.info]. */
    data class Ran(val info: Any?) : RunOutcome

    /** An effect: [value] is its [CommandResult.Effect.value], for the caller to carry out. */
    data class Effect(val value: Any?) : RunOutcome

    /**
     * Refused because the account cannot edit (billing spec §5.4, the web's `"paywall"`): the step held a mutation of a
     * kind other than `user_settings` while `Access.canEdit` was false. Nothing was sent and the history is unchanged;
     * the shell says "Editing is paused" (`Runner.addPaywallListener`).
     */
    data object Paywall : RunOutcome

    /**
     * Computing the step threw ([error], reported to `Faults`): nothing was sent and the history is unchanged. The shell
     * says "Couldn't do that" (`Runner.addFailureListener`).
     */
    data class Failed(val error: Throwable) : RunOutcome
}
