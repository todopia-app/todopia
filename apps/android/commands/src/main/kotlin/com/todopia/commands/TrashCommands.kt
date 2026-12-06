// Port of web/src/lib/commands/defs/trash.ts (M5a §5.1, A21-A23, ADR 0016): Restore is an ordinary undoable step;
// Delete forever and Empty trash ask first ([ConfirmPurge], [ConfirmEmpty]) and then run their data half with
// `undo = false` (no undo entry, redo kept: "forever" is not undone). They act on a batch's root (`model/trash`).
package com.todopia.appmands

import com.todopia.model.trash.TrashRoot
import com.todopia.model.trash.hasNested
import com.todopia.model.trash.isBatchRoot
import com.todopia.model.trash.purgeBatch
import com.todopia.model.trash.restoreStep
import com.todopia.model.trash.topRoots

object TrashCommands {
    /** The batch RESTORE (and an open task's reopen of a closed parent chain); unavailable for a nested entry. */
    val restore = Command<TrashRoot>("trash.restore", "Restore") { ctx, a ->
        stepOf(restoreStep(ctx.reader, a), info = Restored(a.kind))
    }

    /** A nested entry may go (only its restore waits for its container, A20); a non-root may not. */
    val purge = Command<TrashRoot>("trash.purge", "Delete forever") { ctx, a ->
        if (isBatchRoot(ctx.reader, a)) CommandResult.Effect(ConfirmPurge(a, hasNested(ctx.reader, a.batch))) else null
    }

    /** One batch PURGE (the server takes the nested older batches too); no undo entry (ADR 0016). */
    val purgeNow = Command<TrashRoot>("trash.purgeNow", "Delete forever", internal = true) { ctx, a ->
        if (isBatchRoot(ctx.reader, a)) stepOf(purgeBatch(a), undo = false) else null
    }

    val empty = Command<Unit>("trash.empty", "Empty trash") { ctx, _ ->
        topRoots(ctx.reader).takeIf { it.isNotEmpty() }?.let { CommandResult.Effect(ConfirmEmpty(it.size)) }
    }

    /** One batch PURGE per entry that is not nested (the nested ones go with their container, A23), no undo entry. */
    val emptyNow = Command<Unit>("trash.emptyNow", "Empty trash", internal = true) { ctx, _ ->
        topRoots(ctx.reader).takeIf { it.isNotEmpty() }?.let { CommandResult.Data(it.map(::purgeBatch), undo = false) }
    }
}
