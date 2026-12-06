// No web twin: what a Calendar widget hands the sheet (spec 2026-11-25 §5 "First frame"): enough of the card to draw the
// sheet's first frame before the store is read, and the widget whose theme it wears.
package com.todopia.feature.appwidget

import android.content.Intent
import com.todopia.ui.theme.ListHue
import com.todopia.ui.theme.Priority

/**
 * The sheet's start: the task [taskId] (and its [occurrence]) as the widget drew it, or a new task at [startMin] of
 * [dayIso] when [taskId] is null. [startMin] / [endMin] are wall minutes of [dayIso]; both null for an all-day task.
 */
internal data class SheetSeed(
    val widgetId: Int,
    val taskId: String?,
    val occurrence: String?,
    val dayIso: String,
    val startMin: Int?,
    val endMin: Int?,
    val title: String,
    val hue: ListHue,
    val priority: Priority,
    val mark: RowMark,
    /** The theme the widget wears (a `ThemeId` id): the sheet's first frame wears it too. */
    val theme: String
) {
    val creating: Boolean get() = taskId == null

    /** What tells two items of one widget apart (the pending intents' data). */
    fun key(): String = "${taskId.orEmpty()}/${occurrence.orEmpty()}/$dayIso/${startMin ?: -1}"

    /**
     * Into [intent]: one packed string and the title (the fill-ins of every card and empty hour are parceled inside the
     * widget's RemoteViews; eleven long keys cost them a kilobyte each).
     */
    fun into(intent: Intent): Intent = intent
        .putExtra(EXTRA_SEED, pack())
        .putExtra(EXTRA_TITLE, title)

    private fun pack(): String = listOf(
        widgetId,
        taskId.orEmpty(),
        occurrence.orEmpty(),
        dayIso,
        startMin ?: NONE,
        endMin ?: NONE,
        hue.key,
        priority.ordinal,
        mark.ordinal,
        theme
    ).joinToString(SEP)

    companion object {
        private const val EXTRA_SEED = "tp.s"
        private const val EXTRA_TITLE = "tp.n"
        private const val SEP = "|"
        private const val FIELDS = 10
        private const val NONE = -1

        /** The seed of [intent], or null when it carries none (a foreign or broken intent). */
        fun from(intent: Intent): SheetSeed? {
            val f = intent.getStringExtra(EXTRA_SEED)?.split(SEP)?.takeIf { it.size == FIELDS } ?: return null
            val day = f[3].takeIf { it.isNotEmpty() } ?: return null
            val start = f[4].toIntOrNull()?.takeIf { it in 0..DAY_MIN }
            val end = f[5].toIntOrNull()?.takeIf { it in 0..DAY_MIN }
            return SheetSeed(
                widgetId = f[0].toIntOrNull() ?: NONE,
                taskId = f[1].ifEmpty { null },
                occurrence = f[2].ifEmpty { null },
                dayIso = day,
                startMin = start,
                endMin = end?.takeIf { start != null },
                title = intent.getStringExtra(EXTRA_TITLE).orEmpty(),
                hue = ListHue.fromKey(f[6]),
                priority = Priority.entries.getOrElse(f[7].toIntOrNull() ?: 0) { Priority.None },
                mark = RowMark.entries.getOrElse(f[8].toIntOrNull() ?: 0) { RowMark.OPEN },
                theme = f[9]
            )
        }

        /** The seed of a card the widget drew in [theme]. */
        fun of(widgetId: Int, card: CardSlot, theme: String): SheetSeed =
            of(widgetId, card.row, card.dayIso, theme, card.startMin, card.endMin)

        /** The seed of a bar (an all-day task, or a timed one over several days: the sheet reads its schedule). */
        fun of(
            widgetId: Int,
            row: RowContent,
            dayIso: String,
            theme: String,
            startMin: Int? = null,
            endMin: Int? = null
        ): SheetSeed = SheetSeed(
            widgetId = widgetId,
            taskId = row.taskId,
            occurrence = row.occurrence,
            dayIso = dayIso,
            startMin = startMin,
            endMin = endMin,
            title = row.title,
            hue = row.hue,
            priority = row.priority,
            mark = row.mark,
            theme = theme
        )

        /** The seed of a new task at [hour] of [dayIso]. */
        fun create(widgetId: Int, dayIso: String, hour: Int, theme: String): SheetSeed = SheetSeed(
            widgetId = widgetId,
            taskId = null,
            occurrence = null,
            dayIso = dayIso,
            startMin = hour * MINUTES_PER_HOUR,
            endMin = null,
            title = "",
            hue = ListHue.Neutral,
            priority = Priority.None,
            mark = RowMark.OPEN,
            theme = theme
        )
    }
}
