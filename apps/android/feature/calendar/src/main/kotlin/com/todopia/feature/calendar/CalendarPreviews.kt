package com.todopia.feature.calendar

import android.content.res.Configuration
import androidx.compose.runtime.Composable
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.ui.tooling.preview.Preview
import com.todopia.model.view.CalendarViewKind
import com.todopia.ui.theme.DopeTheme
import com.todopia.ui.theme.ThemeChoice

// The calendar on a phone over [CalendarPreviewData]'s week, in Default Light and Default Dark (the theme follows the
// preview's night mode): Week, 3 days and Day at 10:40 on Monday.

/** A 360 x 760 dp phone, light and dark. */
@Preview(name = "Light", widthDp = 360, heightDp = 760)
@Preview(
    name = "Dark",
    widthDp = 360,
    heightDp = 760,
    uiMode =
        Configuration.UI_MODE_NIGHT_YES or Configuration.UI_MODE_TYPE_NORMAL
)
private annotation class PhoneLightDark

@Composable
private fun PreviewCalendar(kind: CalendarViewKind) {
    val planner = remember { mutableStateOf(CalendarPreviewData.snapshot()) }
    val initial = CalendarState.initial()
    val state = initial.copy(view = initial.view.copy(view = kind), scrollMinute = 8 * 60)
    DopeTheme(ThemeChoice()) {
        CalendarScreen(planner, state, NoCalendarActions)
    }
}

@PhoneLightDark
@Composable
private fun CalendarWeekPreview() = PreviewCalendar(CalendarViewKind.WEEK)

@PhoneLightDark
@Composable
private fun CalendarThreeDaysPreview() = PreviewCalendar(CalendarViewKind.DAYS)

@PhoneLightDark
@Composable
private fun CalendarDayPreview() = PreviewCalendar(CalendarViewKind.DAY)
