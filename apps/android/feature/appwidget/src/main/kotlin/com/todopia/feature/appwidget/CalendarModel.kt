// The Calendar widget's content as a pure function of the store's calendar items (spec 2026-11-25 §3, §4): the same cards
// and bars as the calendar (model/calendar via WidgetWindow), its cascade (layoutDay) and header lanes (layoutHeader), placed
// as minutes of hour bands and fractions of day columns.
package com.todopia.feature.appwidget

import com.todopia.core.DayStyle
import com.todopia.core.civilOfEpochDay
import com.todopia.core.formatDay
import com.todopia.core.formatHour
import com.todopia.core.formatMonthSpan
import com.todopia.core.formatWeekday
import com.todopia.core.isoOfEpochDay
import com.todopia.core.localDateOfEpochDay
import com.todopia.core.wallClock
import com.todopia.core.weekdayOfEpochDay
import com.todopia.model.calendar.DayRange
import com.todopia.model.calendar.GridItem
import com.todopia.model.calendar.Lane
import com.todopia.model.calendar.layoutDay
import com.todopia.model.calendar.layoutHeader
import kotlin.math.ceil

internal object CalendarModel {
    /** A day column is at least this wide when the day count follows the width (Auto). */
    const val AUTO_DAY_DP = 72

    /** The days an Auto widget shows before the launcher has reported its size. */
    const val AUTO_FALLBACK_DAYS = 3

    /** Below this width the header is compact (no day chip, no Today, the first day's date as its title). */
    const val COMPACT_HEADER_DP = 200

    /** The hour gutter at the default text: wide enough for "13:00" / "11 AM". */
    const val GUTTER_24H_DP = 36
    const val GUTTER_12H_DP = 40

    /** The widest label's width in ems of the gutter's text ("13:00", "11 AM" in the system font) and the label's end padding. */
    private const val LABEL_24H_EM = 2.6f
    private const val LABEL_12H_EM = 3.0f
    private const val LABEL_PAD_DP = 6

    /** The all-day lanes a widget shows by its height (dp): one below 220, two below 360, three above. */
    private const val ONE_LANE_BELOW_DP = 220
    private const val TWO_LANES_BELOW_DP = 360
    private const val DEFAULT_LANES = 2
    private const val MAX_LANES = 3

    private const val SATURDAY = 6
    private const val SUNDAY = 7

    /** The days the header's chip cycles through (Auto is restored in the configuration). */
    val CYCLE = listOf(1, 2, 3, 5, 7)

    /**
     * The gutter of a widget on a 12-hour ([hour12]) or 24-hour clock: its default width, wider when the configured text
     * at the user's [fontScale] needs it (the labels are one line: a narrower gutter would cut "11 AM" to "11").
     */
    fun gutterDp(hour12: Boolean, textSize: WidgetTextSize, fontScale: Float): Int {
        val label = textSize.chipSp * fontScale * (if (hour12) LABEL_12H_EM else LABEL_24H_EM)
        return maxOf(if (hour12) GUTTER_12H_DP else GUTTER_24H_DP, ceil(label).toInt() + LABEL_PAD_DP)
    }

    /** The gutter of a widget with [config] in [env]. */
    fun gutterDp(config: WidgetConfig, env: WidgetEnv): Int = gutterDp(env.prefs.hour12, config.textSize, env.fontScale)

    /** The days a Calendar widget with [config] shows in [env] at its reported width (none yet: [AUTO_FALLBACK_DAYS]). */
    fun dayCount(config: WidgetConfig, env: WidgetEnv): Int {
        if (config.days != AUTO_DAYS) return config.days
        val widthDp = env.size?.widthDp ?: return AUTO_FALLBACK_DAYS
        return ((widthDp - gutterDp(config, env)) / AUTO_DAY_DP).coerceIn(1, MAX_DAYS)
    }

    /** The chip's next day count after [shown]: the next of [CYCLE], back to the first after the last. */
    fun nextDays(shown: Int): Int = CYCLE.firstOrNull { it > shown } ?: CYCLE.first()

    /** The local days shown, as epoch days. */
    fun span(config: WidgetConfig, env: WidgetEnv, state: WidgetState): IntRange {
        val first = env.today + state.effective(env.today).pageOffset
        return first until first + dayCount(config, env)
    }

    fun build(
        config: WidgetConfig,
        env: WidgetEnv,
        window: WidgetWindow,
        style: WidgetStyle,
        state: WidgetState
    ): CalendarContent {
        val now = state.effective(env.today)
        val span = span(config, env, now)
        val hour12 = env.prefs.hour12
        val cards = cardsOf(config, env, window, span)
        val nowMin = if (env.today in span) wallClock(env.now, env.zone).minute else null
        val start = startHour(cards.values.flatten().map { TimeSpan(it.startMin, it.endMin) }, nowMin, now.earlier)
        val from = start * MINUTES_PER_HOUR
        // What ends by the start folds under "Earlier"; a card across the start is shown from there (cut, as the
        // calendar's viewport cuts it), so no band reaches above the start.
        val shown = cards.mapValues { (_, day) -> day.filter { TimeSpan(it.startMin, it.endMin).packedEnd > from } }
        val bands = hourBands(shown.values.flatten().map { TimeSpan(maxOf(it.startMin, from), it.endMin) })
            .filter { it.first >= start }
        val dayCount = span.last - span.first + 1
        return CalendarContent(
            style = style,
            header = headerOf(env, span, now.pageOffset != 0, dayCount),
            days = span.map { dayHead(env, it) },
            lanes = lanesOf(config, env, window, span, style),
            earlier = earlierOf(env, cards, from),
            bands = bands.map { band ->
                Band(
                    startHour = band.first,
                    hours = band.last - band.first + 1,
                    labels = band.map { formatHour(it, hour12) },
                    columns = span.map { day ->
                        val dayNow = nowMin?.takeIf { day == env.today }
                        columnOf(config, env, style, day, band, from, shown[day].orEmpty(), dayNow)
                    }
                )
            },
            gutterDp = gutterDp(config, env),
            hourDp = config.hourHeight.dp
        )
    }

    // --- Header and date row ---

    private fun headerOf(env: WidgetEnv, span: IntRange, paged: Boolean, dayCount: Int): CalendarHeader {
        val compact = (env.size?.widthDp ?: Int.MAX_VALUE) < COMPACT_HEADER_DP
        val title = if (compact) {
            formatDay(localDateOfEpochDay(span.first), DayStyle.DATE, env.locale)
        } else {
            formatMonthSpan(span.first, span.last, env.locale)
        }
        return CalendarHeader(
            title = title,
            firstDayIso = isoOfEpochDay(span.first),
            paged = paged,
            daysLabel = env.strings.daysChip(dayCount),
            dayCount = dayCount,
            compact = compact
        )
    }

    private fun dayHead(env: WidgetEnv, day: Int): DayHead {
        val weekday = weekdayOfEpochDay(day)
        return DayHead(
            dayIso = isoOfEpochDay(day),
            weekday = formatWeekday(weekday, env.locale),
            number = civilOfEpochDay(day).day.toString(),
            today = day == env.today,
            weekend = isWeekend(env, weekday),
            label = formatDay(localDateOfEpochDay(day), DayStyle.CHIP, env.locale)
        )
    }

    private fun isWeekend(env: WidgetEnv, isoWeekday: Int): Boolean =
        env.prefs.highlightWeekends && (isoWeekday == SATURDAY || isoWeekday == SUNDAY)

    // --- Cards ---

    /** Every shown day's timed cards, closed ones only with [WidgetConfig.showCompleted], at most [WidgetModel.MAX_ROWS]. */
    private fun cardsOf(
        config: WidgetConfig,
        env: WidgetEnv,
        window: WidgetWindow,
        span: IntRange
    ): Map<Int, List<GridItem>> {
        val out = LinkedHashMap<Int, List<GridItem>>()
        var room = WidgetModel.MAX_ROWS
        for (day in span) {
            val items = window.grid
                .filter {
                    it.day == day && (config.showCompleted || !(it.done || it.wontDo)) &&
                        env.reader.tasks[it.task] != null
                }
                .sortedWith(compareBy<GridItem> { it.startMin }.thenByDescending { it.endMin }.thenBy { it.id })
            val kept = items.take(room)
            room -= kept.size
            out[day] = kept
        }
        return out
    }

    private fun columnOf(
        config: WidgetConfig,
        env: WidgetEnv,
        style: WidgetStyle,
        day: Int,
        band: IntRange,
        from: Int,
        cards: List<GridItem>,
        nowMin: Int?
    ): BandColumn {
        val bandStart = band.first * MINUTES_PER_HOUR
        val bandEnd = (band.last + 1) * MINUTES_PER_HOUR
        // A card that began above the list's start ([from]) lies in the first band, from its top.
        val inBand = cards.filter { maxOf(it.startMin, from) in bandStart until bandEnd }
        val placement = layoutDay(inBand)
        val slots = inBand.mapNotNull { item ->
            val row = WidgetModel.rowOf(env, item, day, style.theme) ?: return@mapNotNull null
            val place = placement.getValue(item.id)
            val top = maxOf(item.startMin, bandStart)
            val end = minOf(bandEnd, TimeSpan(item.startMin, item.endMin).packedEnd)
            val height = end - top
            CardSlot(
                row = row,
                topMin = top - bandStart,
                heightMin = height,
                left = place.column.toFloat() / place.columns,
                lines = CardFit.lines(
                    height * config.hourHeight.dp / MINUTES_PER_HOUR.toFloat(),
                    config.textSize,
                    env.fontScale
                ),
                dayIso = isoOfEpochDay(day),
                startMin = item.startMin,
                endMin = item.endMin
            ) to place.column
        }
            // Later cascade columns draw on top; within a column by start (the calendar's drawing order).
            .sortedWith(compareBy<Pair<CardSlot, Int>> { it.second }.thenBy { it.first.startMin })
            .map { it.first }
        return BandColumn(
            dayIso = isoOfEpochDay(day),
            cards = slots,
            nowMin = nowMin?.takeIf { it in bandStart until bandEnd }?.minus(bandStart),
            weekend = isWeekend(env, weekdayOfEpochDay(day))
        )
    }

    /** The row over a list that starts at [from] (minutes): it counts the open cards folded away, wholly before it. */
    private fun earlierOf(env: WidgetEnv, cards: Map<Int, List<GridItem>>, from: Int): EarlierRow? {
        if (from == 0) return null
        val open = cards.values.sumOf { day ->
            day.count { TimeSpan(it.startMin, it.endMin).packedEnd <= from && !it.done && !it.wontDo }
        }
        return EarlierRow(env.strings.earlier(open))
    }

    // --- All-day lanes ---

    private fun lanesOf(
        config: WidgetConfig,
        env: WidgetEnv,
        window: WidgetWindow,
        span: IntRange,
        style: WidgetStyle
    ): List<List<LaneSlot>> {
        val bars = window.header.filter {
            it.to >= span.first && it.from <= span.last && (config.showCompleted || !(it.done || it.wontDo))
        }
        if (bars.isEmpty()) return emptyList()
        val byId = bars.associateBy { it.id }
        val layout = layoutHeader(DayRange(span.first, span.last), bars)
        val max = maxLanes(env)
        val placed = layout.lanes.filter { byId[it.id] != null }
        val hidden = placed.filter { it.lane >= max }
        val lanes = List(minOf(layout.laneCount, max)) { ArrayList<LaneSlot>() }
        val last = max - 1
        // The columns the hidden bars cover take a "+N" in the last lane, which folds that lane's bars over them; a folded
        // bar is counted on every day it covers (a week-long bar never just vanishes from six of them), which may fold
        // more of the lane's bars, until nothing changes.
        val moreCols = hidden.flatMap { it.cols() }.toSortedSet()
        val folded = HashSet<Lane>()
        do {
            val more = placed.filter { it.lane == last && it !in folded && it.cols().any(moreCols::contains) }
            folded += more
            more.forEach { moreCols += it.cols() }
        } while (more.isNotEmpty())
        for (lane in placed) {
            if (lane.lane >= max || lane in folded) continue
            val item = byId.getValue(lane.id)
            val row = WidgetModel.rowOf(env, item, maxOf(item.from, span.first), style.theme) ?: continue
            lanes[lane.lane] += LaneSlot.Bar(row, lane.startCol, lane.span)
        }
        for (col in moreCols) {
            val count = (hidden + folded).count { col in it.cols() }
            lanes[last] += LaneSlot.More(col, count, env.strings.more(count), isoOfEpochDay(span.first + col))
        }
        return lanes.map { lane -> lane.sortedBy { it.col } }.filter { it.isNotEmpty() }
    }

    /** The columns a header lane's bar covers. */
    private fun Lane.cols(): IntRange = startCol until startCol + span

    private fun maxLanes(env: WidgetEnv): Int {
        val height = env.size?.heightDp ?: return DEFAULT_LANES
        return when {
            height < ONE_LANE_BELOW_DP -> 1
            height < TWO_LANES_BELOW_DP -> DEFAULT_LANES
            else -> MAX_LANES
        }
    }

    private const val MAX_DAYS = 7
}
