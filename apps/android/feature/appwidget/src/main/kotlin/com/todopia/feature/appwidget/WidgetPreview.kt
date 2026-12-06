// No web twin: the configuration screen's live preview. Compose draws the same WidgetContent the RemoteViews renderer
// gets (the same rows, header, ring and chips), with the :ui primitives, because a RemoteViews with a collection cannot
// be applied outside a launcher before API 31.
package com.todopia.feature.appwidget

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.todopia.ui.CheckMark
import com.todopia.ui.Checkbox
import com.todopia.ui.Icon
import com.todopia.ui.ProgressRing
import com.todopia.ui.Text
import com.todopia.ui.icons.DopeIcons
import com.todopia.ui.theme.Dope
import com.todopia.ui.theme.DopeTheme

/** The widget as it will look, in its own theme and at its own opacity (over whatever [modifier] puts behind it). */
@Composable
internal fun WidgetPreview(content: WidgetContent, modifier: Modifier = Modifier) {
    val style = content.style
    DopeTheme(style.theme) {
        val colors = Dope.colors
        val corner = minOf(Dope.shapes.radiusPanel, PREVIEW_MAX_CORNER)
        Box(
            modifier
                .clip(RoundedCornerShape(corner))
                .background(colors.background.copy(alpha = style.opacity / PERCENT))
        ) {
            when (content) {
                is DayContent -> DayPreview(content)
                is DaysContent -> DaysPreview(content)
                is WeekContent -> WeekPreview(content)
                is CalendarContent -> CalendarPreview(content)
            }
        }
    }
}

@Composable
private fun DayPreview(content: DayContent) {
    Column(Modifier.fillMaxSize()) {
        PreviewHeader(content.style, content.header)
        if (content.rows.isEmpty()) {
            Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                Text(content.empty, color = Dope.colors.mutedForeground)
            }
        } else {
            for (row in content.rows) RowPreview(row, content.style)
        }
    }
}

@Composable
private fun DaysPreview(content: DaysContent) {
    Column(Modifier.fillMaxSize()) {
        PreviewHeader(content.style, content.header)
        for (item in content.items) {
            when (item) {
                is AgendaItem.Day -> DayHeaderPreview(item, content.style)

                is AgendaItem.Row -> RowPreview(item.row, content.style)

                is AgendaItem.Empty -> Text(
                    item.text,
                    Modifier.padding(horizontal = 20.dp, vertical = 8.dp),
                    style = Dope.type.body.copy(fontSize = content.style.textSize.secondarySp.sp),
                    color = Dope.colors.mutedForeground
                )
            }
        }
    }
}

@Composable
private fun PreviewHeader(style: WidgetStyle, header: WidgetHeader) {
    val colors = Dope.colors
    Row(
        Modifier.fillMaxWidth().height(52.dp).padding(start = 16.dp, end = 8.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Column(Modifier.weight(1f)) {
            Text(
                header.title,
                style = Dope.type.cardTitle.copy(fontSize = (style.textSize.titleSp + HEADER_EXTRA_SP).sp),
                maxLines = 1
            )
            if (header.subtitle.isNotEmpty()) {
                Text(
                    header.subtitle,
                    style = Dope.type.body.copy(fontSize = style.textSize.secondarySp.sp),
                    color = colors.mutedForeground,
                    maxLines = 1
                )
            }
        }
        header.ring?.let { ProgressRing(it.done, it.total, it.label, Modifier.padding(end = 8.dp), size = 20.dp) }
        Box(Modifier.size(32.dp).clip(CircleShape).background(colors.brand), contentAlignment = Alignment.Center) {
            Icon(DopeIcons.Plus, tint = colors.brandForeground)
        }
    }
}

@Composable
private fun DayHeaderPreview(item: AgendaItem.Day, style: WidgetStyle) {
    Row(
        Modifier.fillMaxWidth().padding(start = 12.dp, end = 12.dp, top = 8.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Text(item.title, style = Dope.type.cardTitle.copy(fontSize = style.textSize.titleSp.sp), maxLines = 1)
        if (item.subtitle.isNotEmpty()) {
            Text(
                item.subtitle,
                Modifier.padding(start = 8.dp),
                style = Dope.type.body.copy(fontSize = style.textSize.secondarySp.sp),
                color = Dope.colors.mutedForeground,
                maxLines = 1
            )
        }
        Spacer(Modifier.weight(1f))
        item.ring?.let { ProgressRing(it.done, it.total, it.label, size = 20.dp) }
    }
}

@Composable
private fun RowPreview(row: RowContent, style: WidgetStyle) {
    val colors = Dope.colors
    Row(
        Modifier.fillMaxWidth().alpha(row.fade).padding(horizontal = 12.dp).heightIn(min = 44.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Box(Modifier.width(3.dp).height(28.dp).background(colors.hue(row.hue).ink))
        Checkbox(
            checked = row.mark != RowMark.OPEN,
            onCheckedChange = {},
            label = row.checkLabel,
            priority = row.priority,
            mark = if (row.mark == RowMark.WONT_DO) CheckMark.Cross else CheckMark.Check,
            enabled = false
        )
        Column(Modifier.padding(vertical = 6.dp)) {
            Text(row.title, style = Dope.type.cardTitle.copy(fontSize = style.textSize.titleSp.sp), maxLines = 2)
            if (row.time != null) {
                Text(
                    row.time,
                    style = Dope.type.body.copy(fontSize = style.textSize.secondarySp.sp),
                    color = colors.mutedForeground,
                    maxLines = 1
                )
            }
        }
    }
}

@Composable
private fun WeekPreview(content: WeekContent) {
    Row(Modifier.fillMaxSize().padding(6.dp)) {
        for (column in content.columns) {
            Column(Modifier.weight(1f)) { ColumnPreview(column, content.style) }
        }
    }
}

@Composable
private fun ColumnPreview(column: WeekColumn, style: WidgetStyle) {
    val colors = Dope.colors
    Text(
        column.weekday,
        Modifier.fillMaxWidth(),
        style = Dope.type.body.copy(fontSize = style.textSize.secondarySp.sp),
        color = if (column.today) colors.foreground else colors.mutedForeground,
        textAlign = TextAlign.Center,
        maxLines = 1
    )
    Box(
        Modifier.fillMaxWidth().height(28.dp),
        contentAlignment = Alignment.Center
    ) {
        if (column.today) Box(Modifier.size(28.dp).clip(Dope.shapes.control).background(colors.brand))
        Text(
            column.number,
            style = Dope.type.body.copy(fontSize = (style.textSize.titleSp + NUMBER_EXTRA_SP).sp),
            color = if (column.today) colors.brandForeground else colors.foreground,
            maxLines = 1
        )
    }
    Spacer(Modifier.height(2.dp))
    for (chip in column.chips) ChipPreview(chip, style)
    if (column.more > 0) {
        Text(
            column.moreText,
            Modifier.fillMaxWidth(),
            style = Dope.type.body.copy(fontSize = style.textSize.chipSp.sp),
            color = colors.mutedForeground,
            textAlign = TextAlign.Center,
            maxLines = 1
        )
    }
}

@Composable
private fun ChipPreview(chip: WeekChip, style: WidgetStyle) {
    val colors = Dope.colors
    val palette = colors.hue(chip.hue)
    val surface = cardFill(colors, chip.hue, chip.mark)
    Row(
        Modifier.fillMaxWidth().padding(horizontal = 2.dp).padding(bottom = 2.dp).alpha(chip.fade)
            .clip(Dope.shapes.calendarCard).background(surface),
        horizontalArrangement = Arrangement.Start
    ) {
        if (Dope.shapes.cardEdge.value > 0f) Box(Modifier.width(3.dp).heightIn(min = 14.dp).background(palette.ink))
        Column(Modifier.padding(start = 6.dp, top = 3.dp, end = 3.dp, bottom = 3.dp)) {
            if (chip.time != null) {
                Text(
                    chip.time,
                    style = Dope.type.body.copy(fontSize = style.textSize.chipSp.sp),
                    color = colors.cardTextMuted,
                    maxLines = 1
                )
            }
            Text(
                chip.title,
                style = Dope.type.cardTitle.copy(fontSize = style.textSize.chipSp.sp, fontWeight = FontWeight.SemiBold),
                color = colors.cardText,
                maxLines = 1
            )
        }
    }
}

private const val PERCENT = 100f
private val PREVIEW_MAX_CORNER = 28.dp
private const val HEADER_EXTRA_SP = 2f
private const val NUMBER_EXTRA_SP = 2f
