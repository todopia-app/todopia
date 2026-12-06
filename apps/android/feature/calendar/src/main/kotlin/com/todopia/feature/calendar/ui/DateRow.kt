// Port of the date cells of web/src/lib/features/calendar/Calendar.svelte and DayProgress.svelte.
package com.todopia.feature.calendar.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.sizeIn
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.todopia.core.localDateOfEpochDay
import com.todopia.feature.calendar.CalendarController
import com.todopia.feature.calendar.R
import com.todopia.model.calendar.DayProgress
import com.todopia.model.view.CalendarViewKind
import com.todopia.model.view.isoWeekday
import com.todopia.ui.ProgressRing
import com.todopia.ui.Text
import com.todopia.ui.theme.Dope
import java.time.format.TextStyle
import java.util.Locale

/** The test tag of a date cell. */
const val DATE_CELL_TAG = "calendar-date"

/** The test tag of the date row's corner over the gutter (nothing of the ribbon draws there). */
const val DATE_CORNER_TAG = "calendar-date-corner"

/** The date row's height (Ribbon.svelte: 3.875 rem). */
internal val DATE_ROW_HEIGHT = 62.dp

/** The one-line date row's height on a short calendar ([DENSE_BELOW]). */
internal val DENSE_DATE_ROW_HEIGHT = 32.dp

/**
 * A calendar shorter than this shows the one-line date row (owner 2026-11-23: in landscape the date row took the
 * grid's room). Android's compact height class is a window under 480 dp; this is the calendar's own height, so a phone
 * in landscape and a short split-screen window both get it, a phone in portrait does not.
 */
internal val DENSE_BELOW = 480.dp

/** The date row's height: one line on a [dense] (short) calendar, two otherwise. */
internal fun dateRowHeight(dense: Boolean) = if (dense) DENSE_DATE_ROW_HEIGHT else DATE_ROW_HEIGHT

private val NUMBER_BOX = 32.dp
private val DENSE_NUMBER_BOX = 24.dp
private val RING_TOP = 5.dp
private val RING_END = 8.dp

/** A date cell's accessible name: "Monday 23 November", ", today" on today. */
internal fun dateLabel(day: Int, today: Int, locale: Locale): String {
    val d = localDateOfEpochDay(day)
    val name = "${d.dayOfWeek.getDisplayName(
        TextStyle.FULL,
        locale
    )} ${d.dayOfMonth} ${d.month.getDisplayName(TextStyle.FULL, locale)}"
    return if (day == today) "$name, today" else name
}

/**
 * The date row: the corner over the gutter, then a cell per composed day on the ribbon, clipped to the ribbon's own
 * box (a day scrolled past the gutter never shows in the corner, nor beyond the screen's sides: owner 2026-11-23, the
 * previous day's date drew by the camera in landscape). [dense]: one line, the weekday and the number side by side.
 */
@Composable
internal fun DateRow(
    controller: CalendarController,
    from: Int,
    to: Int,
    gutterW: Int,
    colW: Int,
    today: Int,
    progress: (Int) -> DayProgress,
    rings: Boolean,
    todayOnly: Boolean,
    highlightWeekends: Boolean,
    locale: Locale,
    modifier: Modifier = Modifier,
    dense: Boolean = false,
    onDayClosed: () -> Unit = {}
) {
    val line = Dope.colors.border
    val wash = if (highlightWeekends) weekendWash() else Color.Transparent
    Row(
        modifier
            .fillMaxWidth()
            .height(dateRowHeight(dense))
            .drawBehind {
                drawLine(line, Offset(0f, size.height - 0.5f), Offset(size.width, size.height - 0.5f), 1f)
            }
    ) {
        val widthDp = with(LocalDensity.current) { gutterW.toDp() }
        Spacer(Modifier.width(widthDp).fillMaxHeight().testTag(DATE_CORNER_TAG))
        // One day on screen: its date sits at the screen's centre, not its column's (owner 2026-11-23: the gutter
        // pushed it off centre).
        val shift = if (controller.shownKind == CalendarViewKind.DAY) -widthDp / 2 else 0.dp
        RibbonDays(controller, from, to, 0, colW, Modifier.weight(1f).fillMaxHeight().clipToBounds()) { day ->
            val p = progress(day)
            val weekend = if (isoWeekday(day) >= 6) wash else Color.Transparent
            DateCell(day, today, p, rings, todayOnly, weekend, locale, shift, dense, onDayClosed)
        }
    }
}

@Composable
private fun DateCell(
    day: Int,
    today: Int,
    progress: DayProgress,
    rings: Boolean,
    todayOnly: Boolean,
    wash: Color,
    locale: Locale,
    shift: Dp,
    dense: Boolean,
    onDayClosed: () -> Unit
) {
    val colors = Dope.colors
    val isToday = day == today
    val border = colors.border.copy(alpha = colors.border.alpha * 0.5f)
    val ring = rings && progress.present
    Box(
        Modifier
            .fillMaxSize()
            .drawBehind {
                if (wash.alpha > 0f) drawRect(wash)
                drawLine(border, Offset(0f, 0f), Offset(0f, size.height), 1f)
            }
            .testTag(DATE_CELL_TAG)
            .clearAndSetSemantics {
                heading()
                contentDescription = dateLabel(day, today, locale)
            }
    ) {
        if (dense) {
            // One line: the weekday (it gives way first in a narrow column), the number, the ring.
            Row(
                Modifier.fillMaxSize().offset(x = shift).padding(horizontal = 2.dp),
                horizontalArrangement = Arrangement.spacedBy(4.dp, Alignment.CenterHorizontally),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Weekday(day, isToday, locale, Modifier.weight(1f, fill = false))
                DayNumber(day, isToday, dense = true)
                if (ring) DayRing(progress, isToday, todayOnly, Modifier, onDayClosed)
            }
            return@Box
        }
        Column(
            Modifier.fillMaxSize().offset(x = shift),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.Center
        ) {
            Weekday(day, isToday, locale)
            DayNumber(day, isToday, dense = false)
        }
        if (ring) {
            DayRing(
                progress,
                isToday,
                todayOnly,
                Modifier.align(Alignment.TopEnd).padding(top = RING_TOP, end = RING_END),
                onDayClosed
            )
        }
    }
}

@Composable
private fun Weekday(day: Int, isToday: Boolean, locale: Locale, modifier: Modifier = Modifier) {
    val colors = Dope.colors
    Text(
        localDateOfEpochDay(day).dayOfWeek.getDisplayName(TextStyle.SHORT, locale).uppercase(locale),
        modifier,
        style = Dope.type.weekday,
        color = if (isToday) colors.foreground else colors.mutedForeground,
        maxLines = 1,
        overflow = TextOverflow.Clip
    )
}

/** The day's number, today's on the brand's mark: the big figure in two lines, the body's figures in one ([dense]). */
@Composable
private fun DayNumber(day: Int, isToday: Boolean, dense: Boolean) {
    val colors = Dope.colors
    val box = if (dense) DENSE_NUMBER_BOX else NUMBER_BOX
    Box(
        Modifier
            .sizeIn(minWidth = box, minHeight = box)
            .let { if (isToday) it.background(colors.brand, Dope.shapes.control) else it }
            .padding(horizontal = 4.dp),
        contentAlignment = Alignment.Center
    ) {
        Text(
            localDateOfEpochDay(day).dayOfMonth.toString(),
            style = if (dense) Dope.type.figures else Dope.type.dayNumber,
            color = if (isToday) colors.brandForeground else colors.foreground,
            maxLines = 1
        )
    }
}

@Composable
private fun DayRing(
    progress: DayProgress,
    isToday: Boolean,
    todayOnly: Boolean,
    modifier: Modifier,
    onDayClosed: () -> Unit
) {
    ProgressRing(
        done = progress.done,
        total = progress.total,
        label = stringResource(R.string.cal_day_progress, progress.done, progress.total),
        modifier = modifier.alpha(if (progress.quiet(isToday, todayOnly)) 0f else 1f),
        onClose = onDayClosed
    )
}
