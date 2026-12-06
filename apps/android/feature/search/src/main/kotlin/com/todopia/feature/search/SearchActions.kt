package com.todopia.feature.search

import androidx.compose.runtime.Stable
import com.todopia.appmands.Closed

/**
 * Everything the search screen asks of the app besides data changes (those go through the runner it is given, invariant
 * 3). All calls come on the main thread and return at once.
 */
@Stable
interface SearchActions {
    /** A tap on a result: the compact editor. */
    fun openTask(taskId: String)

    /** A result's calendar button (a task with a date): the calendar on its day (owner 2026-11-24). */
    fun showInCalendar(taskId: String) = Unit

    /** The back arrow and the system back press: leave the search. */
    fun close()

    /**
     * A result's checkbox closed a task ([Closed.celebrate] names the ids a completion moment celebrates): the app plays
     * the sound and shows the occurrence's notice. Not called for a reopen.
     */
    fun closed(info: Closed) = Unit
}

/** Does nothing: previews and tests that look at the screen without driving it. */
object NoSearchActions : SearchActions {
    override fun openTask(taskId: String) = Unit

    override fun close() = Unit
}
