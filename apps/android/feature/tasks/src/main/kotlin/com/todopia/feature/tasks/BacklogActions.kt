package com.todopia.feature.tasks

import androidx.compose.runtime.Stable
import com.todopia.appmands.Closed

/**
 * What the Backlog screen asks of the app besides data changes ("Move to list", the checkbox and the rest run through the
 * [com.todopia.appmands.Runner] it is given, invariant 3). Calls come on the main thread and return at once.
 */
@Stable
interface BacklogActions {
    /** The back arrow and the system back press: leave the backlog. */
    fun back()

    /** A tap on a task: the compact editor. */
    fun openTask(taskId: String)

    /** A left swipe: the editor's date panel for the task (a date takes a task out of the backlog, M5a A15). */
    fun scheduleTask(taskId: String)

    /** A checkbox closed a task: the app plays the sound and shows the occurrence's notice. Not called for a reopen. */
    fun closed(info: Closed) = Unit

    /** "Move to list" ran: the app says "Moved out of backlog" with Undo (the step is on the runner's undo stack). */
    fun movedOut() = Unit
}

/** Does nothing: previews and tests that look at the screen without driving it. */
object NoBacklogActions : BacklogActions {
    override fun back() = Unit

    override fun openTask(taskId: String) = Unit

    override fun scheduleTask(taskId: String) = Unit
}
