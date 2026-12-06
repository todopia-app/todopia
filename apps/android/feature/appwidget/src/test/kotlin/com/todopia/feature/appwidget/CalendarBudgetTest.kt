package com.todopia.feature.appwidget

import android.os.Parcel
import android.view.View
import android.view.ViewGroup
import android.widget.ListView
import java.time.LocalDate
import java.time.ZoneId
import kotlin.test.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * What a Calendar widget hands the launcher: every byte is parsed and every view inflated on the launcher's main thread
 * (a MIUI launcher froze for a second on a 312 KB widget of 2 500 views). The ceilings are a regression guard over the
 * sizes after the 2026-11-27 diet, not a target.
 */
@RunWith(RobolectricTestRunner::class)
internal class CalendarBudgetTest : WidgetTestBase() {
    /** [perDay] timed tasks on each of 7 days from Monday, 30 to 120 minutes, spread over 7:00-20:00. */
    private fun week(perDay: Int) = (0 until 7).flatMap { d ->
        (0 until perDay).map { i ->
            val start = LocalDate.of(2026, 11, 23).plusDays(d.toLong()).atStartOfDay(ZoneId.of("Europe/Berlin"))
                .plusMinutes((7 * 60 + (i * 37) % (13 * 60)).toLong()).toInstant()
            timed("t$d-$i", start.toString(), start.plusSeconds((30 + (i % 4) * 30) * 60L).toString())
                .copy(title = "A task title $i")
        }
    }

    private fun handedOver(perDay: Int, days: Int): Pair<Int, Int> {
        val content = calendar(DEFAULT_CALENDAR.copy(days = days), env(week(perDay), size = WidgetSize(330, 400)))
        val views = WidgetRenderer.render(app, content, 11)
        val parcel = Parcel.obtain()
        val bytes = try {
            views.writeToParcel(parcel, 0)
            parcel.dataSize()
        } finally {
            parcel.recycle()
        }
        val list = inflate(views).findViewById<ListView>(R.id.widget_list)
        val itemViews = (0 until list.adapter.count).sumOf { count(list.adapter.getView(it, null, list)) }
        return bytes to itemViews
    }

    private fun count(v: View): Int =
        1 + if (v is ViewGroup) (0 until v.childCount).sumOf { count(v.getChildAt(it)) } else 0

    @Test
    fun aTypicalThreeDayWidgetStaysSmall() {
        val (bytes, views) = handedOver(perDay = 15, days = 3)
        assertTrue(bytes < 96 * 1024, "$bytes bytes")
        assertTrue(views < 800, "$views views in the list's items")
    }

    @Test
    fun aFullWeekAtTheCardCapStaysFarFromTheBinderLimit() {
        val (bytes, _) = handedOver(perDay = 40, days = 7)
        assertTrue(bytes < 256 * 1024, "$bytes bytes")
    }
}
