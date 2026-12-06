package com.todopia.feature.calendar.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.todopia.feature.calendar.R
import com.todopia.ui.Chip
import com.todopia.ui.HighlightChip
import com.todopia.ui.Icon
import com.todopia.ui.IconButton
import com.todopia.ui.Menu
import com.todopia.ui.MenuHeader
import com.todopia.ui.Text
import com.todopia.ui.icons.DopeIcons
import com.todopia.ui.pressable
import com.todopia.ui.theme.Dope

/** The top bar's height on a phone (Shell.svelte: 52 px under 768 px). */
internal val TOP_BAR_HEIGHT = 52.dp

/** Between the top bar's chips. */
private val CHIP_GAP = 6.dp

/** A choice of the view switch: [days] on screen, named [label] (Day, 2 days … 6 days, Week). */
internal class DayChoice(val days: Int, val label: String)

/**
 * The calendar's top bar (spec §8.1): the month label of the visible days, the view switch (a chip naming the days
 * shown, a menu with a row of the day counts the window has room for: 1–3 narrow, 1–7 wide), Today (filled with the
 * highlight while [todayAway]), Search and the
 * app's [end] buttons (the wide layout's New task and Tasks panel).
 */
@Composable
internal fun TopBar(
    month: () -> String,
    days: Int,
    choices: List<DayChoice>,
    onDays: (Int) -> Unit,
    onToday: () -> Unit,
    onSearch: () -> Unit,
    modifier: Modifier = Modifier,
    todayAway: () -> Boolean = { false },
    end: @Composable RowScope.() -> Unit = {}
) {
    val colors = Dope.colors
    val line = colors.border.copy(alpha = colors.border.alpha * 0.5f)
    var open by remember { mutableStateOf(false) }
    Row(
        modifier
            .fillMaxWidth()
            .height(TOP_BAR_HEIGHT)
            .drawBehind { drawLine(line, Offset(0f, size.height - 0.5f), Offset(size.width, size.height - 0.5f), 1f) }
            .padding(start = 16.dp, end = 4.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Text(
            month(),
            Modifier.weight(1f).semantics { heading() },
            style = Dope.type.title,
            maxLines = 1
        )
        Box {
            Chip(onClick = { open = true }, onClickLabel = stringResource(R.string.cal_change_view)) {
                Text(choices.firstOrNull { it.days == days }?.label.orEmpty(), maxLines = 1)
                Icon(DopeIcons.ChevronDown, Modifier.padding(start = 4.dp), size = 14.dp)
            }
            Menu(expanded = open, onDismissRequest = { open = false }) {
                MenuHeader(stringResource(R.string.cal_days_shown))
                Row(
                    Modifier.padding(horizontal = 4.dp, vertical = 4.dp).selectableGroup(),
                    horizontalArrangement = Arrangement.spacedBy(2.dp)
                ) {
                    for (c in choices) {
                        DaySegment(c, selected = c.days == days) {
                            open = false
                            onDays(c.days)
                        }
                    }
                }
            }
        }
        // A filled Today needs air from the view chip (owner 2026-11-24: they touched).
        Spacer(Modifier.width(CHIP_GAP))
        // Today off screen: the chip takes the highlight, the way back (the web's UX polish 2).
        HighlightChip(onClick = onToday, highlighted = todayAway()) {
            Text(stringResource(R.string.cal_today), maxLines = 1)
        }
        IconButton(DopeIcons.Search, stringResource(R.string.cal_search), onClick = onSearch)
        end()
    }
}

/** One count of the view menu's row: its figure, named by its [DayChoice.label] ("3 days"), the chosen one filled. */
@Composable
private fun DaySegment(choice: DayChoice, selected: Boolean, onClick: () -> Unit) {
    val colors = Dope.colors
    Box(
        Modifier
            .let { if (selected) it.background(colors.brand, Dope.shapes.control) else it }
            .pressable(onClick, role = Role.RadioButton)
            .semantics {
                this.selected = selected
                contentDescription = choice.label
            },
        contentAlignment = Alignment.Center
    ) {
        Text(
            choice.days.toString(),
            Modifier.clearAndSetSemantics {},
            style = Dope.type.figures,
            color = if (selected) colors.brandForeground else colors.popoverForeground,
            maxLines = 1
        )
    }
}
