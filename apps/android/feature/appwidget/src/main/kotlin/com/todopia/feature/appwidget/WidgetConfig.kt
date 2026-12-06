// No web twin: the per-widget settings of the home-screen widgets (spec §9).
package com.todopia.feature.appwidget

/** The three agenda widgets and the Calendar grid; Quick add is `:feature:capture`'s. */
enum class WidgetKind(
    /** The day counts the configuration offers, the default first. */
    val dayOptions: List<Int>
) {
    /** One day (today or tomorrow). */
    DAY(listOf(1)),

    /** An agenda of 2-7 days in one scrolling list. */
    DAYS(listOf(3, 2, 4, 5, 6, 7)),

    /** 3, 5 or 7 day columns side by side. */
    WEEK(listOf(5, 3, 7)),

    /** The calendar's time grid: [AUTO_DAYS] (as many days as the width fits) or 1-7 day columns. */
    CALENDAR(listOf(AUTO_DAYS, 1, 2, 3, 4, 5, 6, 7))
    ;

    val defaultDays: Int get() = dayOptions.first()
}

/** The Calendar widget's day count that follows the widget's width. */
const val AUTO_DAYS = 0

/** The Calendar widget's height of an hour of the grid. */
enum class HourHeight(val dp: Int) {
    COMPACT(40),
    NORMAL(52),
    LARGE(68)
}

/** Which day the Day widget shows. */
enum class DayOffset(val days: Int) { TODAY(0), TOMORROW(1) }

/** The text size of the configuration: S / M / L around the app's 15 sp interface text. */
enum class WidgetTextSize(val titleSp: Float, val secondarySp: Float, val chipSp: Float) {
    SMALL(13f, 11f, 10f),
    MEDIUM(15f, 12f, 11f),
    LARGE(17f, 14f, 12f)
}

/**
 * What one placed widget is configured with ([opacity] is the background's, 0-100). [theme] is a [com.todopia.ui.theme.ThemeId]
 * `id`, or [FOLLOW_APP] (the empty string) to wear the theme the app shows.
 */
internal data class WidgetConfig(
    val kind: WidgetKind,
    val dayOffset: DayOffset = DayOffset.TODAY,
    val days: Int = kind.defaultDays,
    val showCompleted: Boolean = true,
    val textSize: WidgetTextSize = WidgetTextSize.MEDIUM,
    val opacity: Int = FULL_OPACITY,
    val theme: String = FOLLOW_APP,
    /** The Calendar widget's hour height (the other kinds ignore it). */
    val hourHeight: HourHeight = HourHeight.NORMAL
) {
    /** The config with every value inside what its kind allows (a stored value from an older build, a bad edit). */
    fun normalized(): WidgetConfig = copy(
        days = if (days in kind.dayOptions) days else kind.defaultDays,
        opacity = opacity.coerceIn(0, FULL_OPACITY)
    )

    /** The first day shown, in days after today. */
    val firstOffset: Int get() = if (kind == WidgetKind.DAY) dayOffset.days else 0

    /** The number of days shown; [AUTO_DAYS] for a Calendar widget that fits its width (the model resolves it). */
    val dayCount: Int get() = if (kind == WidgetKind.DAY) 1 else days

    companion object {
        const val FOLLOW_APP = ""
        const val FULL_OPACITY = 100

        fun default(kind: WidgetKind): WidgetConfig = WidgetConfig(kind)
    }
}
