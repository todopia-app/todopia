// No web twin: the configuration screen's preview of the Calendar widget: Compose drawing the same CalendarContent the
// RemoteViews renderer gets (CalendarViews), with the :ui primitives; the bands stack from the list's start and the preview
// clips them as the widget's list would.
package com.todopia.feature.appwidget

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.todopia.ui.Icon
import com.todopia.ui.Text
import com.todopia.ui.icons.DopeIcons
import com.todopia.ui.theme.Dope

@Composable
internal fun CalendarPreview(content: CalendarContent) {
    val style = content.style
    val colors = Dope.colors
    val small = Dope.type.body.copy(fontSize = style.textSize.secondarySp.sp)
    val tiny = Dope.type.body.copy(fontSize = style.textSize.chipSp.sp)
    Column(Modifier.fillMaxSize()) {
        Row(
            Modifier.fillMaxWidth().height(44.dp).padding(start = 14.dp, end = 4.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text(
                content.header.title,
                Modifier.weight(1f),
                style = Dope.type.cardTitle.copy(fontSize = style.textSize.titleSp.sp),
                maxLines = 1
            )
            Icon(DopeIcons.ChevronLeft, Modifier.padding(horizontal = 8.dp), tint = colors.foreground)
            Icon(DopeIcons.ChevronRight, Modifier.padding(horizontal = 8.dp), tint = colors.foreground)
            if (!content.header.compact) {
                Text(
                    content.header.daysLabel,
                    Modifier.clip(RoundedCornerShape(Dope.shapes.radiusControl)).background(colors.secondary)
                        .padding(horizontal = 8.dp, vertical = 4.dp),
                    style = small,
                    color = colors.secondaryForeground
                )
            }
            Box(
                Modifier.padding(start = 6.dp).size(30.dp).clip(CircleShape).background(colors.brand),
                contentAlignment = Alignment.Center
            ) { Icon(DopeIcons.Plus, tint = colors.brandForeground) }
        }
        Row(Modifier.fillMaxWidth().padding(start = content.gutterDp.dp)) {
            for (day in content.days) {
                Column(Modifier.weight(1f).padding(bottom = 4.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                    Text(day.weekday, style = tiny, color = colors.mutedForeground, maxLines = 1)
                    Text(
                        day.number,
                        Modifier.clip(RoundedCornerShape(Dope.shapes.radiusControl))
                            .background(if (day.today) colors.brand else Color.Transparent)
                            .padding(horizontal = 6.dp),
                        style = Dope.type.bodyMedium.copy(fontSize = style.textSize.titleSp.sp),
                        color = if (day.today) colors.brandForeground else colors.foreground,
                        maxLines = 1
                    )
                }
            }
        }
        for (lane in content.lanes) {
            BoxWithConstraints(Modifier.fillMaxWidth().height(24.dp).padding(start = content.gutterDp.dp)) {
                val col = maxWidth / content.days.size
                for (slot in lane) {
                    val place = Modifier.offset(x = col * slot.col).width(col * slot.span).fillMaxHeight().padding(1.dp)
                    when (slot) {
                        is LaneSlot.Bar -> SheetCardLine(slot.row, place)

                        is LaneSlot.More -> Text(
                            slot.text,
                            place,
                            style = small,
                            color = colors.mutedForeground,
                            textAlign = TextAlign.Center
                        )
                    }
                }
            }
        }
        Box(Modifier.fillMaxWidth().height(1.dp).background(colors.border))
        Column(Modifier.fillMaxWidth()) {
            content.earlier?.let {
                Text(
                    it.text,
                    Modifier.fillMaxWidth().padding(vertical = 6.dp),
                    style = small,
                    color = colors.mutedForeground,
                    textAlign = TextAlign.Center
                )
            }
            for (band in content.bands) BandPreview(content, band)
        }
    }
}

@Composable
private fun BandPreview(content: CalendarContent, band: Band) {
    val colors = Dope.colors
    val tiny = Dope.type.body.copy(fontSize = content.style.textSize.chipSp.sp)
    val hour = content.hourDp.dp
    Box(Modifier.fillMaxWidth().height(hour * band.hours)) {
        Column(Modifier.fillMaxSize()) {
            for (label in band.labels) {
                Row(Modifier.fillMaxWidth().height(hour)) {
                    Text(
                        label,
                        Modifier.width(content.gutterDp.dp).padding(end = 6.dp),
                        style = tiny,
                        color = colors.mutedForeground,
                        textAlign = TextAlign.End,
                        maxLines = 1
                    )
                    Box(Modifier.weight(1f).height(1.dp).background(colors.border))
                }
            }
        }
        Row(Modifier.fillMaxSize().padding(start = content.gutterDp.dp)) {
            for (column in band.columns) {
                BoxWithConstraints(Modifier.weight(1f).fillMaxHeight()) {
                    Box(Modifier.width(1.dp).fillMaxHeight().background(colors.border))
                    for (card in column.cards) {
                        val top = hour * card.topMin / MINUTES_PER_HOUR
                        val height = hour * card.heightMin / MINUTES_PER_HOUR
                        Box(
                            Modifier
                                .offset(x = maxWidth * card.left, y = top)
                                .width(maxWidth * (1f - card.left))
                                .height(height)
                                .padding(start = 1.dp, end = 2.dp, bottom = 1.dp)
                        ) {
                            SheetCard(
                                card.row.title,
                                card.row.time.orEmpty(),
                                card.row.hue,
                                card.row.fade,
                                Modifier.fillMaxSize()
                            )
                        }
                    }
                    column.nowMin?.let {
                        Box(
                            Modifier.offset(y = hour * it / MINUTES_PER_HOUR).fillMaxWidth().height(2.dp)
                                .background(colors.brandLine)
                        )
                    }
                }
            }
        }
    }
}

/** An all-day bar: the card's look on one line. */
@Composable
private fun SheetCardLine(row: RowContent, modifier: Modifier) {
    val palette = Dope.colors.hue(row.hue)
    Box(
        modifier.alpha(row.fade).clip(RoundedCornerShape(Dope.shapes.radiusCalendarCard)).background(palette.card)
            .padding(horizontal = 6.dp),
        contentAlignment = Alignment.CenterStart
    ) {
        Text(row.title, style = Dope.type.small, color = Dope.colors.cardText, maxLines = 1)
    }
}
