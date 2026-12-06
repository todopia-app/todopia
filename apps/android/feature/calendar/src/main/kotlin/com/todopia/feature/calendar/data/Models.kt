package com.todopia.feature.calendar.data

import androidx.compose.runtime.Immutable
import com.todopia.appponents.cover.CoverPhoto
import com.todopia.model.calendar.DayProgress
import com.todopia.ui.theme.ListHue
import com.todopia.ui.theme.Priority

/** How a task looks wherever the calendar draws it (web calendar-state `lookOf`, plus the priority and subtasks). */
@Immutable
internal data class TaskLook(
    val title: String,
    val hue: ListHue,
    val priority: Priority,
    val repeats: Boolean,
    /** Done subtasks and counted ones (0 = no ring: none, or celebrations off; web `subtaskProgress`). */
    val subtasksDone: Int,
    val subtasksTotal: Int,
    /** The cover the task shows (its own, else its list's: the model's `shownCover`), as a card rendition; null: none. */
    val cover: CoverPhoto? = null
)

/** What an item is, for its checkbox, opacity and accessible state. */
@Immutable
internal data class ItemState(val done: Boolean, val wontDo: Boolean, val virtual: Boolean)

/**
 * A timed card of one day, placed: [startMin] / [endMin] wall minutes, [column] of [columns] (the cascade). [key] is
 * the item key (`itemKey`), [task] the task (the series for an occurrence), [occ] the due-mode occurrence date.
 * [range] is the time text ("9:00–10:30 AM", the start alone for a zero-length task), [label] the accessible name.
 */
@Immutable
internal data class CardModel(
    val key: String,
    val task: String,
    val occ: String?,
    val day: Int,
    val startMin: Int,
    val endMin: Int,
    val column: Int,
    val columns: Int,
    val state: ItemState,
    val look: TaskLook,
    val start: String,
    val end: String?,
    val label: String
)

/**
 * A header bar placed in the window: [lane], [startCol] and [span] in days of the window; [from] / [to] its whole
 * span (epoch days); [clippedStart] / [clippedEnd] when the window cuts it; [time] the start of a timed bar.
 */
@Immutable
internal data class BarModel(
    val key: String,
    val task: String,
    val occ: String?,
    val from: Int,
    val to: Int,
    val headerKey: String?,
    val lane: Int,
    val startCol: Int,
    val span: Int,
    val clippedStart: Boolean,
    val clippedEnd: Boolean,
    val state: ItemState,
    val look: TaskLook,
    val time: String?,
    val label: String
)

/** One day of the window: its cards in drawing order (column, then start) and its progress. */
@Immutable
internal data class DayModel(val day: Int, val cards: List<CardModel>, val progress: DayProgress) {
    /** A card by item key (gestures and the lift read it), or null. */
    fun card(key: String): CardModel? = cards.firstOrNull { it.key == key }
}

/** The header of a window of days [from]..[to]: every bar placed, and the lanes they use. */
@Immutable
internal data class HeaderModel(val from: Int, val to: Int, val bars: List<BarModel>, val laneCount: Int) {
    fun bar(key: String): BarModel? = bars.firstOrNull { it.key == key }

    companion object {
        val EMPTY = HeaderModel(0, -1, emptyList(), 0)
    }
}
