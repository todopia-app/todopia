package com.todopia.feature.tasks

import androidx.compose.runtime.Stable
import com.todopia.model.trash.TrashKind

/**
 * What the Trash screen asks of the app besides data changes (Restore, Delete forever and Empty trash run through the
 * [com.todopia.appmands.Runner] it is given, invariant 3). Calls come on the main thread and return at once.
 */
@Stable
interface TrashActions {
    /** The back arrow and the system back press: leave the trash. */
    fun back()

    /** A restore ran: the app says "List / Task / Tag restored" with Undo (the step is on the runner's undo stack). */
    fun restored(kind: TrashKind) = Unit
}

/** Does nothing: previews and tests that look at the screen without driving it. */
object NoTrashActions : TrashActions {
    override fun back() = Unit
}
