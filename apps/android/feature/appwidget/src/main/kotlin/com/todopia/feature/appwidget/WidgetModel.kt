// The widgets' content as pure functions of the store's views (spec §9). The cards and bars come from
// model/calendar (the calendar's own items, occurrences included); the rows follow the calendar card's anatomy
// (web/src/lib/features/calendar/Card.svelte: list-coloured edge, priority-toned box, done / won't-do / upcoming fades).
package com.todopia.feature.appwidget

import com.todopia.core.DayStyle
import com.todopia.core.civilOfEpochDay
import com.todopia.core.formatDay
import com.todopia.core.formatMonthSpan
import com.todopia.core.formatTime
import com.todopia.core.formatTimeRange
import com.todopia.core.formatWeekday
import com.todopia.core.isoOfEpochDay
import com.todopia.core.localDateOfEpochDay
import com.todopia.core.wallClock
import com.todopia.core.weekdayOfEpochDay
import com.todopia.model.calendar.CalendarItem
import com.todopia.model.calendar.DayProgress
import com.todopia.model.calendar.GridItem
import com.todopia.model.calendar.HeaderItem
import com.todopia.model.calendar.dayProgress
import com.todopia.model.settings.Preferences
import com.todopia.model.store.PlannerReader
import com.todopia.ui.theme.DONE_OPACITY
import com.todopia.ui.theme.ListHue
import com.todopia.ui.theme.OCCURRENCE_OPACITY
import com.todopia.ui.theme.Priority
import com.todopia.ui.theme.ThemeChoice
import com.todopia.ui.theme.ThemeId
import com.todopia.ui.theme.resolveTheme
import java.time.Instant
import java.time.ZoneId
import java.util.Locale

/** The widget's size in dp as the launcher reports it (only the Week widget fits its chips by it). */
internal data class WidgetSize(val widthDp: Int, val heightDp: Int)

/** Below this width (dp) a widget is compact: a 2-cell Day widget is about 110 dp wide, a 3-cell one about 180. */
private const val COMPACT_WIDTH_DP = 150

/** Everything a content build reads besides the config. */
internal class WidgetEnv(
    val reader: PlannerReader,
    val prefs: Preferences,
    val zone: ZoneId,
    val locale: Locale,
    val now: Instant,
    /** The system's night mode: what "Match system" follows. */
    val systemDark: Boolean,
    val fontScale: Float,
    val strings: WidgetStrings,
    val size: WidgetSize? = null
) {
    /** Today as an epoch day of [zone]. */
    val today: Int = wallClock(now, zone).day

    /** A narrow widget (2 cells and less): its header drops the ring and shortens the date so the title still fits. */
    val compact: Boolean get() = (size?.widthDp ?: Int.MAX_VALUE) < COMPACT_WIDTH_DP

    /** The same environment for a widget of another [size]. */
    fun sized(size: WidgetSize?): WidgetEnv =
        WidgetEnv(reader, prefs, zone, locale, now, systemDark, fontScale, strings, size)

    companion object {
        /** The environment of an update: what the app's [WidgetData] says, [now] and the device's look. */
        fun of(
            data: WidgetData,
            now: Instant,
            systemDark: Boolean,
            fontScale: Float,
            strings: WidgetStrings,
            locale: Locale = Locale.getDefault()
        ): WidgetEnv = WidgetEnv(data.reader, data.preferences, data.zone, locale, now, systemDark, fontScale, strings)
    }
}

/** The theme a widget wears: its own pick, or the one the app shows (spec §9: "follow the app" is the default). */
internal fun resolveWidgetTheme(config: WidgetConfig, prefs: Preferences, systemDark: Boolean): ThemeId =
    ThemeId.byId(config.theme)
        ?: resolveTheme(ThemeChoice(prefs.theme.theme, prefs.theme.light, prefs.theme.dark), systemDark)

internal object WidgetModel {
    /**
     * The local days a widget with [config] shows, as an epoch-day range from [env]'s today: the Calendar widget's also
     * depend on its width (Auto) and on its page ([state]).
     */
    fun span(config: WidgetConfig, env: WidgetEnv, state: WidgetState = WidgetState.NONE): IntRange {
        val normal = config.normalized()
        if (normal.kind == WidgetKind.CALENDAR) return CalendarModel.span(normal, env, state)
        val first = env.today + normal.firstOffset
        return first..(first + normal.dayCount - 1)
    }

    fun build(
        config: WidgetConfig,
        env: WidgetEnv,
        window: WidgetWindow? = null,
        state: WidgetState = WidgetState.NONE
    ): WidgetContent {
        val normal = config.normalized()
        val span = span(normal, env, state)
        val items = window ?: WidgetWindow.of(env.reader, span.first, span.last, env.zone, env.now)
        val style = WidgetStyle(resolveWidgetTheme(normal, env.prefs, env.systemDark), normal.textSize, normal.opacity)
        return when (normal.kind) {
            WidgetKind.DAY -> day(normal, env, items, style, span.first)
            WidgetKind.DAYS -> days(normal, env, items, style, span)
            WidgetKind.WEEK -> week(normal, env, items, style, span)
            WidgetKind.CALENDAR -> CalendarModel.build(normal, env, items, style, state)
        }
    }

    // --- Day ---

    private fun day(
        config: WidgetConfig,
        env: WidgetEnv,
        window: WidgetWindow,
        style: WidgetStyle,
        day: Int
    ): DayContent {
        val shown = rowsOf(env, window, day, style.theme, config.showCompleted, MAX_ROWS)
        val (title, subtitle) = namesOf(env, day)
        val header = if (env.compact) {
            WidgetHeader(
                title,
                formatDay(localDateOfEpochDay(day), DayStyle.DATE, env.locale),
                isoOfEpochDay(day),
                null
            )
        } else {
            WidgetHeader(title, subtitle, isoOfEpochDay(day), ringOf(env, window, day))
        }
        return DayContent(
            style = style,
            header = header,
            rows = shown.rows,
            empty = emptyText(env, shown)
        )
    }

    // --- Days ---

    private fun days(
        config: WidgetConfig,
        env: WidgetEnv,
        window: WidgetWindow,
        style: WidgetStyle,
        span: IntRange
    ): DaysContent {
        val items = ArrayList<AgendaItem>()
        var room = MAX_ROWS
        for (day in span) {
            val (title, subtitle) = namesOf(env, day)
            items += AgendaItem.Day(isoOfEpochDay(day), title, subtitle, ringOf(env, window, day))
            val shown = rowsOf(env, window, day, style.theme, config.showCompleted, room)
            room -= shown.rows.size
            when {
                shown.rows.isNotEmpty() -> for (row in shown.rows) items += AgendaItem.Row(row)

                // Past the cap a day shows its header only: "nothing planned" would be untrue.
                room > 0 -> items += AgendaItem.Empty(isoOfEpochDay(day), emptyText(env, shown))
            }
        }
        val title = formatMonthSpan(span.first, span.last, env.locale)
        return DaysContent(style, WidgetHeader(title, "", isoOfEpochDay(span.first), null), items)
    }

    // --- Week ---

    private fun week(
        config: WidgetConfig,
        env: WidgetEnv,
        window: WidgetWindow,
        style: WidgetStyle,
        span: IntRange
    ): WeekContent {
        val budget = WeekMetrics.budgetDp(env.size?.heightDp ?: WeekMetrics.DEFAULT_HEIGHT_DP)
        val columns = span.map { day ->
            val all = chipsOf(env, window, day, style.theme, config.showCompleted, compactTimes = config.days > 3)
            val fitted = all.take(WeekMetrics.fit(all.map { it.lines }, budget, style.textSize, env.fontScale))
            val more = all.size - fitted.size
            WeekColumn(
                dayIso = isoOfEpochDay(day),
                weekday = formatWeekday(weekdayOfEpochDay(day), env.locale),
                number = civilOfEpochDay(day).day.toString(),
                today = day == env.today,
                chips = fitted,
                more = more,
                moreText = if (more > 0) env.strings.more(more) else ""
            )
        }
        return WeekContent(style, columns)
    }

    // --- Rows ---

    private class Shown(val rows: List<RowContent>, val hiddenClosed: Boolean)

    private fun rowsOf(
        env: WidgetEnv,
        window: WidgetWindow,
        day: Int,
        theme: ThemeId,
        showCompleted: Boolean,
        limit: Int
    ): Shown {
        val out = ArrayList<RowContent>()
        var hidden = false
        for (item in window.entries(day)) {
            if (out.size >= limit) break
            val closed = item.done || item.wontDo
            if (closed && !showCompleted) {
                hidden = true
                continue
            }
            out += rowOf(env, item, day, theme) ?: continue
        }
        return Shown(out, hidden)
    }

    /** The row (the card's look and words) of [item] on [day]; null when its task is not in the store. */
    fun rowOf(env: WidgetEnv, item: CalendarItem, day: Int, theme: ThemeId): RowContent? {
        val task = env.reader.tasks[item.task] ?: return null
        val title = displayTitle(task.title, env.prefs.titleCase, env.strings.untitled)
        val time = timeOf(item, day, env.prefs.hour12)
        val mark = markOf(item)
        return RowContent(
            key = "$day|${item.id}".hashCode().toLong() and KEY_MASK,
            taskId = item.task,
            occurrence = item.occ,
            title = title,
            time = time,
            mark = mark,
            hue = hueOf(env.reader, task.list_id),
            priority = priorityOf(task.priority),
            fade = fadeOf(item, theme),
            checkLabel = if (mark == RowMark.OPEN) env.strings.complete(title) else env.strings.reopen(title),
            description = if (time == null) title else "$title, $time"
        )
    }

    // --- Chips ---

    private fun chipsOf(
        env: WidgetEnv,
        window: WidgetWindow,
        day: Int,
        theme: ThemeId,
        showCompleted: Boolean,
        compactTimes: Boolean
    ): List<WeekChip> {
        val out = ArrayList<WeekChip>()
        for (item in window.entries(day)) {
            if ((item.done || item.wontDo) && !showCompleted) continue
            val task = env.reader.tasks[item.task] ?: continue
            val start = startMinOf(item, day)
            val hour12 = env.prefs.hour12
            val time = start?.let {
                formatTime(it, hour12).let { t ->
                    if (hour12 &&
                        compactTimes
                    ) {
                        t.dropLast(MERIDIEM_LENGTH)
                    } else {
                        t
                    }
                }
            }
            out += WeekChip(
                taskId = item.task,
                title = displayTitle(task.title, env.prefs.titleCase, env.strings.untitled),
                time = time,
                hue = hueOf(env.reader, task.list_id),
                mark = markOf(item),
                fade = fadeOf(item, theme)
            )
        }
        return out
    }

    // --- Pieces ---

    private fun emptyText(env: WidgetEnv, shown: Shown): String =
        if (shown.hiddenClosed) env.strings.allDone else env.strings.nothingPlanned

    /** A day's two names: "Today" / "Tomorrow" over its date, else the date alone ("Wed 25 Nov") and no second line. */
    private fun namesOf(env: WidgetEnv, day: Int): Pair<String, String> {
        val date = formatDay(localDateOfEpochDay(day), DayStyle.CHIP, env.locale)
        val relative = relativeName(env, day) ?: return date to ""
        return relative to date
    }

    private fun relativeName(env: WidgetEnv, day: Int): String? = when (day - env.today) {
        0 -> env.strings.today
        1 -> env.strings.tomorrow
        else -> null
    }

    private fun ringOf(env: WidgetEnv, window: WidgetWindow, day: Int): RingContent? {
        val progress: DayProgress = dayProgress(day, window.grid, window.header)
        if (!progress.present || progress.quiet(day == env.today, env.prefs.dayProgressTodayOnly)) return null
        return RingContent(progress.done, progress.total, env.strings.progress(progress.done, progress.total))
    }

    private fun markOf(item: CalendarItem): RowMark = when {
        item.wontDo -> RowMark.WONT_DO
        item.done -> RowMark.DONE
        else -> RowMark.OPEN
    }

    private fun fadeOf(item: CalendarItem, theme: ThemeId): Float = when {
        item.wontDo -> theme.tokens.shapes.wontDoOpacity
        item.done -> DONE_OPACITY
        item.virtual -> OCCURRENCE_OPACITY
        else -> 1f
    }

    private fun hueOf(reader: PlannerReader, listId: String): ListHue =
        ListHue.fromKey(reader.lists[listId]?.color.orEmpty())

    private fun priorityOf(value: Int): Priority = Priority.entries.getOrElse(value) { Priority.None }

    private fun startMinOf(item: CalendarItem, day: Int): Int? = when (item) {
        is GridItem -> item.startMin
        is HeaderItem -> if (day == item.from) item.startMin else null
    }

    private fun timeOf(item: CalendarItem, day: Int, hour12: Boolean): String? = when (item) {
        is GridItem -> {
            if (item.endMin <= item.startMin) {
                formatTime(item.startMin, hour12)
            } else {
                val range = formatTimeRange(item.startMin, item.endMin, hour12)
                "${range.start}–${range.end}"
            }
        }

        is HeaderItem -> startMinOf(item, day)?.let { formatTime(it, hour12) }
    }

    private const val MERIDIEM_LENGTH = 3

    /** A widget is a glance, not a list: its rows are capped, which also keeps the update inside the 1 MB binder limit. */
    const val MAX_ROWS = 120

    /** Row keys are non-negative (the Days agenda gives its day headers negative ones). */
    private const val KEY_MASK = 0xFFFFFFFFL
}

/**
 * A task's title as a widget shows it: "Untitled task" when blank; with the Title case preference every word capitalised
 * (the web's `text-transform: capitalize`, display only: the rest of a word is left as typed).
 */
internal fun displayTitle(title: String, titleCase: Boolean, untitled: String): String {
    val trimmed = title.trim()
    if (trimmed.isEmpty()) return untitled
    return if (titleCase) capitalizeWords(trimmed) else trimmed
}

private fun capitalizeWords(s: String): String {
    val out = StringBuilder(s.length)
    var atWordStart = true
    for (c in s) {
        out.append(if (atWordStart && c.isLetter()) c.titlecaseChar() else c)
        if (c.isWhitespace()) {
            atWordStart = true
        } else if (c.isLetterOrDigit()) {
            atWordStart = false
        }
    }
    return out.toString()
}
