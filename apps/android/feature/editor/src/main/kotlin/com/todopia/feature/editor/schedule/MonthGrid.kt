// The month grid of the date panel (web ui/MonthGrid.svelte): a month at a time, weeks starting on the synced week
// start, today ringed, the picked day or range filled. A day is a button named by its date; the range is announced
// as selected on each of its days. Dates before [minDay] cannot be picked.
package com.todopia.feature.editor.schedule

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.todopia.core.DayStyle
import com.todopia.core.formatDay
import com.todopia.core.formatMonth
import com.todopia.core.formatWeekday
import com.todopia.ui.DISABLED_ALPHA
import com.todopia.ui.IconButton
import com.todopia.ui.Text
import com.todopia.ui.icons.DopeIcons
import com.todopia.ui.pressable
import com.todopia.ui.theme.Dope
import java.time.LocalDate
import java.time.YearMonth
import java.util.Locale

private const val WEEKS = 6
private const val DAYS = 7
private val CellHeight = 44.dp
private val CellGap = 2.dp

/** The first day shown for [month] when weeks start on ISO weekday [weekStart] (1 Monday ... 7 Sunday). */
internal fun gridStart(month: YearMonth, weekStart: Int): LocalDate {
    val first = month.atDay(1)
    return first.minusDays(((first.dayOfWeek.value - weekStart + DAYS) % DAYS).toLong())
}

@Composable
internal fun MonthGrid(
    month: YearMonth,
    weekStart: Int,
    selectedFrom: LocalDate?,
    selectedTo: LocalDate?,
    today: LocalDate,
    locale: Locale,
    previousLabel: String,
    nextLabel: String,
    onPick: (LocalDate) -> Unit,
    onMonth: (YearMonth) -> Unit,
    modifier: Modifier = Modifier,
    minDay: LocalDate? = null
) {
    val colors = Dope.colors
    val start = remember(month, weekStart) { gridStart(month, weekStart) }
    Column(modifier.fillMaxWidth()) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            IconButton(DopeIcons.ChevronLeft, previousLabel, { onMonth(month.minusMonths(1)) })
            Text(
                formatMonth(month.year, month.monthValue, locale),
                Modifier.weight(1f),
                style = Dope.type.bodyMedium,
                textAlign = androidx.compose.ui.text.style.TextAlign.Center
            )
            IconButton(DopeIcons.ChevronRight, nextLabel, { onMonth(month.plusMonths(1)) })
        }
        Row(Modifier.fillMaxWidth()) {
            repeat(DAYS) { i ->
                val iso = (weekStart - 1 + i) % DAYS + 1
                Text(
                    formatWeekday(iso, locale).uppercase(locale),
                    Modifier.weight(1f).padding(vertical = 4.dp),
                    style = Dope.type.weekday,
                    color = colors.mutedForeground,
                    textAlign = androidx.compose.ui.text.style.TextAlign.Center,
                    maxLines = 1
                )
            }
        }
        repeat(WEEKS) { w ->
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.Center) {
                repeat(DAYS) { d ->
                    val day = start.plusDays((w * DAYS + d).toLong())
                    val inRange = selectedFrom != null && selectedTo != null && day >= selectedFrom && day <= selectedTo
                    val edge = inRange && (day == selectedFrom || day == selectedTo)
                    val allowed = minDay == null || day >= minDay
                    Box(
                        Modifier
                            .weight(1f)
                            .height(CellHeight)
                            // The days' faces keep a gap, so a picked day, a range and today never touch (owner
                            // 2026-11-23: neighbouring circles glued together).
                            .padding(CellGap)
                            .alpha(if (allowed) 1f else DISABLED_ALPHA)
                            .then(
                                if (day == today) {
                                    Modifier.border(1.dp, colors.brand, Dope.shapes.control)
                                } else {
                                    Modifier
                                }
                            )
                            .background(
                                when {
                                    edge -> colors.primary
                                    inRange -> colors.accent
                                    else -> androidx.compose.ui.graphics.Color.Transparent
                                },
                                Dope.shapes.control
                            )
                            .pressable({ onPick(day) }, Dope.shapes.control, enabled = allowed, role = Role.Button)
                            .semantics {
                                contentDescription = formatDay(day, DayStyle.CHIP, locale)
                                selected = inRange
                            },
                        contentAlignment = Alignment.Center
                    ) {
                        Text(
                            day.dayOfMonth.toString(),
                            style = Dope.type.figures,
                            color = when {
                                edge -> colors.primaryForeground
                                YearMonth.from(day) != month -> colors.mutedForeground
                                else -> colors.foreground
                            },
                            maxLines = 1
                        )
                    }
                }
            }
        }
    }
}
