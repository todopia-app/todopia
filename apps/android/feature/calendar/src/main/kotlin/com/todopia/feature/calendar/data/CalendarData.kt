// The calendar's derived views, memoised per store revision (web features/calendar/calendar-state.svelte.ts
// `CalendarDay`, `lookOf`; web model/tasks.ts `subtaskProgress`): the day items of each rendered day (the task's own
// items and the virtual occurrences, own first), their cascade (`layoutDay`), the day's progress, the header of the
// rendered window (`mergeHeader`, `layoutHeader` with the last lanes kept) and each task's look (its cover the model's
// `shownCover`: a list's cover change makes new looks for that list's tasks at the next revision, nothing per frame). Every result is an
// immutable value; a day or header equal to the last one is the last object, so a reader that compares skips.
package com.todopia.feature.calendar.data

import android.os.Trace
import com.todopia.appponents.cover.coverPhoto
import com.todopia.core.DayStyle
import com.todopia.core.epochDayInt
import com.todopia.core.formatDay
import com.todopia.core.formatTime
import com.todopia.core.formatTimeRange
import com.todopia.core.localDateOfEpochDay
import com.todopia.core.localDay
import com.todopia.model.calendar.CalendarSeries
import com.todopia.model.calendar.DayItems
import com.todopia.model.calendar.DayRange
import com.todopia.model.calendar.GridItem
import com.todopia.model.calendar.HeaderItem
import com.todopia.model.calendar.calendarSeries
import com.todopia.model.calendar.dayItems
import com.todopia.model.calendar.dayProgress
import com.todopia.model.calendar.layoutDay
import com.todopia.model.calendar.layoutHeader
import com.todopia.model.calendar.mergeHeader
import com.todopia.model.calendar.occurrenceItems
import com.todopia.model.calendar.on
import com.todopia.model.cover.CoverSize
import com.todopia.model.cover.shownCover
import com.todopia.model.repeat.Series
import com.todopia.model.store.PlannerReader
import com.todopia.model.task.Priority as TaskPriority
import com.todopia.model.view.Memo
import com.todopia.model.view.RevisionCache
import com.todopia.ui.theme.ListHue
import com.todopia.ui.theme.Priority
import java.time.Instant
import java.time.ZoneId
import java.util.Locale
import todopia.sync.v1.TaskStatus

/** A header's window and the rest it is drawn after (a new rest packs the lanes afresh). */
internal data class HeaderKey(val from: Int, val to: Int, val rest: Int)

/** What the derived views depend on besides the store: a new value of any of these makes a new [CalendarData]. */
internal data class DataKey(
    val zone: ZoneId,
    val today: Int,
    val hour12: Boolean,
    val titleCase: Boolean,
    val celebrations: Boolean,
    val locale: Locale
)

/** The derived views of one [DataKey]; main thread only (it reads the snapshot's reader, which is). */

internal class CalendarData(private val key: DataKey, private val now: Instant, private val labels: ItemLabels) {
    private var current: PlannerReader? = null
    private val reader: PlannerReader get() = checkNotNull(current) { "read before a snapshot" }
    private var revision = Long.MIN_VALUE

    private val series = Memo<Int, List<CalendarSeries>> { calendarSeries(reader) }

    // A week of days per pass over the tasks (a new day in view reads no store when its week is read).
    private val weeks = RevisionCache<Int, DayItems>(CACHE_WEEKS) { w ->
        dayItems(reader, w * WEEK_DAYS, w * WEEK_DAYS + WEEK_DAYS - 1, key.zone)
    }
    private val own =
        RevisionCache<Int, DayItems>(CACHE_DAYS) { weeks.get(revision, Math.floorDiv(it, WEEK_DAYS)).on(it) }
    private val occurrences = RevisionCache<Int, DayItems>(CACHE_DAYS) {
        occurrenceItems(series.get(revision, 0), it, it, key.zone, ::todayIn)
    }
    private val looks = RevisionCache<String, TaskLook>(CACHE_LOOKS) { lookOf(it) }
    private val days = RevisionCache<Int, DayModel>(CACHE_DAYS) { traced(TRACE_DAY) { buildDay(it) } }
    private val lastDays = HashMap<Int, DayModel>()
    private val headers =
        Memo<HeaderKey, HeaderModel> { traced(TRACE_HEADER) { buildHeader(it) } }
    private var lastHeader: HeaderModel = HeaderModel.EMPTY

    // The last lane assignment, the revision and rest it was packed at and its window (the web's calendar-state
    // `prev`, `packedAt`, `packedWin`): only a layout for a moved window keeps the lanes (bars entering or leaving at
    // its edges never move the others while the ribbon scrolls); a change of the bars themselves (a reorder, a drop, a
    // delete) and a rest pack afresh, so the lanes follow the header order (owner 2026-11-24: a reorder in the
    // all-day lanes wrote its keys and showed nothing, every bar kept its old lane).
    private var lanes: Map<String, Int>? = null
    private var packedRevision = Long.MIN_VALUE
    private var packedRest = Int.MIN_VALUE
    private var packedFrom = 0
    private var packedTo = -1

    private fun todayIn(zone: ZoneId): Int = localDay(now, zone).epochDayInt

    private fun at(r: PlannerReader) {
        current = r
        revision = r.revision
    }

    /** The day [day] of the store [r]. */
    fun day(r: PlannerReader, day: Int): DayModel {
        at(r)
        return days.get(revision, day)
    }

    /**
     * The header of the days [from]..[to] of the store [r]; [rest] counts the ribbon's rests (`CalendarController.rests`):
     * a new one packs the lanes afresh.
     */
    fun header(r: PlannerReader, from: Int, to: Int, rest: Int = 0): HeaderModel {
        at(r)
        return headers.get(revision, HeaderKey(from, to, rest))
    }

    /** The look of task [id] (a missing task reads as untitled and neutral). */
    fun look(r: PlannerReader, id: String): TaskLook {
        at(r)
        return looks.get(revision, id)
    }

    private fun buildDay(day: Int): DayModel {
        val mine = own.get(revision, day)
        val virtual = occurrences.get(revision, day)
        val grid: List<GridItem> = if (virtual.grid.isEmpty()) mine.grid else mine.grid + virtual.grid
        val header: List<HeaderItem> = if (virtual.header.isEmpty()) mine.header else mine.header + virtual.header
        val columns = layoutDay(grid)
        val label = formatDay(localDateOfEpochDay(day), DayStyle.CHIP, key.locale)
        val cards = ArrayList<CardModel>(grid.size)
        for (item in grid) {
            val place = columns.getValue(item.id)
            cards += card(item, place.column, place.columns, label)
        }
        cards.sortWith(DRAW_ORDER)
        val built = DayModel(day, cards, dayProgress(day, grid, header))
        val last = lastDays[day]
        if (lastDays.size > CACHE_DAYS) lastDays.clear()
        return if (last == built) {
            last
        } else {
            lastDays[day] = built
            built
        }
    }

    private fun card(item: GridItem, column: Int, columns: Int, dayLabel: String): CardModel {
        val look = looks.get(revision, item.task)
        val ends = if (item.endMin > item.startMin) formatTimeRange(item.startMin, item.endMin, key.hour12) else null
        val start = ends?.start ?: formatTime(item.startMin, key.hour12)
        val range = if (ends == null) start else "$start–${ends.end}"
        val state = ItemState(item.done, item.wontDo, item.virtual)
        return CardModel(
            key = item.id,
            task = item.task,
            occ = item.occ,
            day = item.day,
            startMin = item.startMin,
            endMin = item.endMin,
            column = column,
            columns = columns,
            state = state,
            look = look,
            start = start,
            end = ends?.end,
            label = "${look.title}, $dayLabel, $range${kindOf(state, look)}"
        )
    }

    private fun buildHeader(k: HeaderKey): HeaderModel {
        val from = k.from
        val to = k.to
        if (from > to) return HeaderModel.EMPTY
        val perDay = ArrayList<List<HeaderItem>>(to - from + 1)
        for (d in from..to) {
            perDay += own.get(revision, d).header
            perDay += occurrences.get(revision, d).header
        }
        val items = mergeHeader(perDay)
        val fresh = revision != packedRevision || k.rest != packedRest || (from == packedFrom && to == packedTo)
        val layout = layoutHeader(DayRange(from, to), items, if (fresh) null else lanes)
        lanes = layout.lanes.associate { it.id to it.lane }
        packedRevision = revision
        packedRest = k.rest
        packedFrom = from
        packedTo = to
        val byId = items.associateBy { it.id }
        val bars = layout.lanes.map { lane ->
            val item = byId.getValue(lane.id)
            bar(item, lane.lane, lane.startCol, lane.span, from, to)
        }
        val built = HeaderModel(from, to, bars, layout.laneCount)
        return if (built == lastHeader) {
            lastHeader
        } else {
            lastHeader = built
            built
        }
    }

    private fun bar(item: HeaderItem, lane: Int, startCol: Int, span: Int, from: Int, to: Int): BarModel {
        val look = looks.get(revision, item.task)
        val state = ItemState(item.done, item.wontDo, item.virtual)
        val time = item.startMin?.let { formatTime(it, key.hour12) }
        val first = formatDay(localDateOfEpochDay(item.from), DayStyle.CHIP, key.locale)
        val dates = if (item.to == item.from) {
            first
        } else {
            "$first – ${formatDay(localDateOfEpochDay(item.to), DayStyle.CHIP, key.locale)}"
        }
        val at = if (time == null) "" else ", $time"
        return BarModel(
            key = item.id,
            task = item.task,
            occ = item.occ,
            from = item.from,
            to = item.to,
            headerKey = item.key,
            lane = lane,
            startCol = startCol,
            span = span,
            clippedStart = item.from < from,
            clippedEnd = item.to > to,
            state = state,
            look = look,
            time = time,
            label = "${look.title}, $dates$at${kindOf(state, look)}"
        )
    }

    private fun kindOf(state: ItemState, look: TaskLook): String = when {
        state.virtual -> labels.upcoming
        look.repeats -> labels.repeats
        else -> ""
    }

    private fun lookOf(id: String): TaskLook {
        val t = reader.tasks[id]
        val raw = t?.title.orEmpty()
        val title = if (raw.isBlank()) {
            labels.untitled
        } else if (key.titleCase) {
            titleCase(raw)
        } else {
            raw
        }
        val list = t?.let { reader.lists[it.list_id] }
        val hue = ListHue.fromKey(list?.color.orEmpty())
        val priority = when (t?.priority ?: TaskPriority.NONE) {
            TaskPriority.HIGH -> Priority.High
            TaskPriority.MEDIUM -> Priority.Medium
            TaskPriority.LOW -> Priority.Low
            else -> Priority.None
        }
        val repeats = t != null && t.rrule.isNotEmpty() && Series.of(t) != null
        var done = 0
        var total = 0
        if (key.celebrations && t != null) {
            for (c in reader.childrenOf(id)) {
                if (c.deleted_at != null) continue
                if (c.status == TaskStatus.TASK_STATUS_NOTE || c.status == TaskStatus.TASK_STATUS_WONT_DO) continue
                total++
                if (c.status == TaskStatus.TASK_STATUS_DONE) done++
            }
        }
        val cover = t?.let { coverPhoto(shownCover(it, list), CoverSize.CARD) }
        return TaskLook(title, hue, priority, repeats, done, total, cover)
    }

    private companion object {
        /** Trace sections (Perfetto, the macrobenchmarks): a day's items and cards built, the window's header built. */
        const val TRACE_DAY = "cal.day"
        const val TRACE_HEADER = "cal.header"

        const val CACHE_DAYS = 48
        const val CACHE_WEEKS = 8
        const val WEEK_DAYS = 7
        const val CACHE_LOOKS = 2048

        /** Later columns draw on top (the cascade); within a column by start, longer first, then key. */
        val DRAW_ORDER: Comparator<CardModel> = compareBy<CardModel>({ it.column }, { it.startMin })
            .thenByDescending { it.endMin }
            .thenBy { it.key }
    }
}

private inline fun <T> traced(section: String, block: () -> T): T {
    Trace.beginSection(section)
    try {
        return block()
    } finally {
        Trace.endSection()
    }
}

/** The words the accessibility labels add after a card's title (resolved from resources by the screen). */
internal class ItemLabels(val upcoming: String, val repeats: String, val untitled: String)
