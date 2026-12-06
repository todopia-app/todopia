// No web twin: how much of a card's text fits its height (the web's "short cards fit their line or show none",
// Card.svelte's container queries). RemoteViews cannot measure, so the dp are counted from the layout's fixed sizes and the
// text's sp times the user's font scale, as WeekMetrics does for the Week widget's chips.
package com.todopia.feature.appwidget

internal object CardFit {
    /** widget_cal_card.xml: the text's top padding, the card's bottom margin, the title row's check box. */
    const val TOP_PADDING_DP = 2f
    const val BOTTOM_MARGIN_DP = 1f
    const val BOX_DP = 18f

    /**
     * A line of a TextView is its text size times this: the system font's top to bottom (font padding included, which
     * a widget's TextView keeps).
     */
    const val LINE_FACTOR = 1.33f

    /**
     * The text lines a card [heightDp] tall shows: 2 (the title row and the time), 1 (the title row: its box and title) or
     * 0 (a coloured sliver), for the [textSize]'s card text at [fontScale]. What it shows never outgrows the card (a card
     * that did would stretch its band's item).
     */
    fun lines(heightDp: Float, textSize: WidgetTextSize, fontScale: Float): Int {
        val line = lineDp(textSize, fontScale)
        val title = TOP_PADDING_DP + maxOf(BOX_DP, line) + BOTTOM_MARGIN_DP
        return when {
            heightDp >= title + line -> 2
            heightDp >= title -> 1
            else -> 0
        }
    }

    /** The height of one line of card text. */
    fun lineDp(textSize: WidgetTextSize, fontScale: Float): Float = textSize.secondarySp * fontScale * LINE_FACTOR
}
