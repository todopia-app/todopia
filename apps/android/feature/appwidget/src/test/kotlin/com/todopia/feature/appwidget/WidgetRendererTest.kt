package com.todopia.feature.appwidget

import android.content.Intent
import android.view.View
import android.widget.CheckBox
import android.widget.ImageView
import android.widget.ListView
import android.widget.TextView
import androidx.compose.ui.graphics.toArgb
import com.todopia.ui.theme.ListHue
import com.todopia.ui.theme.ThemeId
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import todopia.sync.v1.TaskStatus

@RunWith(RobolectricTestRunner::class)
internal class WidgetRendererTest : WidgetTestBase() {
    private val t1 = timed("t1", "2026-11-23T08:00:00Z", "2026-11-23T09:00:00Z")
    private val ad = allDay("ad", "2026-11-23")

    private fun dayViews(tasks: List<todopia.sync.v1.Task>, config: WidgetConfig = DEFAULT_DAY): View =
        inflate(WidgetRenderer.render(app, day(config, env(tasks)), 7))

    private fun clicked(view: View): Intent? {
        view.performClick()
        return shadowOf(app).nextStartedActivity
    }

    private fun ListView.row(position: Int): View = adapter.getView(position, null, this)

    // --- Day ---

    @Test
    fun theDayWidgetShowsItsHeaderAndOneAdapterRowPerTask() {
        val root = dayViews(listOf(ad, t1))
        assertEquals("Today", root.findViewById<TextView>(R.id.header_title).text.toString())
        assertEquals("Mon 23 Nov", root.findViewById<TextView>(R.id.header_subtitle).text.toString())
        val list = root.findViewById<ListView>(R.id.widget_list)
        assertEquals(View.VISIBLE, list.visibility)
        assertEquals(View.GONE, root.findViewById<View>(R.id.widget_empty).visibility)
        assertEquals(2, list.adapter.count)
        assertEquals("ad", list.row(0).findViewById<TextView>(R.id.row_title).text.toString())
        assertEquals("t1", list.row(1).findViewById<TextView>(R.id.row_title).text.toString())
    }

    @Test
    fun anEmptyDayShowsTheMessageAndANewTaskButtonInPlaceOfTheList() {
        val root = dayViews(emptyList())
        assertEquals(View.GONE, root.findViewById<View>(R.id.widget_list).visibility)
        assertEquals(View.VISIBLE, root.findViewById<View>(R.id.widget_empty).visibility)
        assertEquals("Nothing planned", root.findViewById<TextView>(R.id.empty_text).text.toString())
        val capture = assertNotNull(clicked(root.findViewById(R.id.empty_add)))
        assertEquals(WidgetIntents.CAPTURE_ACTIVITY, capture.component?.className)
    }

    @Test
    fun thePlusInTheHeaderOpensTheCaptureWindowByItsName() {
        val capture = assertNotNull(clicked(dayViews(listOf(ad)).findViewById(R.id.header_add)))
        assertEquals(WidgetIntents.CAPTURE_ACTIVITY, capture.component?.className)
        assertEquals(app.packageName, capture.component?.packageName)
        assertEquals(WidgetIntents.ACTION_CAPTURE, capture.action)
    }

    @Test
    fun aTapOnTheHeaderOpensTheAppOnThatDay() {
        val open = assertNotNull(clicked(dayViews(listOf(ad)).findViewById(R.id.widget_header)))
        assertEquals(WidgetIntents.ACTION_OPEN_DAY, open.action)
        assertEquals("2026-11-23", open.getStringExtra(WidgetIntents.EXTRA_DAY))
        assertEquals(app.packageName, open.component?.packageName ?: open.`package`)
    }

    @Test
    fun tomorrowsWidgetOpensTomorrow() {
        val root = dayViews(listOf(ad), DEFAULT_DAY.copy(dayOffset = DayOffset.TOMORROW))
        val open = assertNotNull(clicked(root.findViewById(R.id.widget_header)))
        assertEquals("2026-11-24", open.getStringExtra(WidgetIntents.EXTRA_DAY))
    }

    @Test
    fun theRingAppearsOnlyWhenTheDayHasSomethingDone() {
        val done = allDay("d", "2026-11-23", status = TaskStatus.TASK_STATUS_DONE)
        val none = dayViews(listOf(ad)).findViewById<ImageView>(R.id.header_ring)
        assertEquals(View.GONE, none.visibility)
        val ring = dayViews(listOf(ad, done)).findViewById<ImageView>(R.id.header_ring)
        assertEquals(View.VISIBLE, ring.visibility)
        assertEquals("Done: 1 of 2", ring.contentDescription.toString())
    }

    @Test
    fun theWidgetsRootsExistInEveryLayoutTheRendererUses() {
        assertNotNull(dayViews(listOf(ad)).findViewById<View>(R.id.widget_bg))
        val days = inflate(WidgetRenderer.render(app, days(DEFAULT_DAYS, env(listOf(ad))), 8))
        assertNotNull(days.findViewById<View>(R.id.widget_bg))
        val week = inflate(WidgetRenderer.render(app, week(DEFAULT_WEEK, env(listOf(ad))), 9))
        assertNotNull(week.findViewById<View>(R.id.widget_bg))
    }

    // --- Rows ---

    private fun row(vararg tasks: todopia.sync.v1.Task, config: WidgetConfig = DEFAULT_DAY): View {
        val content = day(config, env(tasks.toList()))
        return inflate(RowViews.task(app, content.rows.first(), content.style))
    }

    @Test
    fun aRowShowsItsTitleAndTimeAndNamesItself() {
        val view = row(t1.copy(title = "Stand-up"))
        assertEquals("Stand-up", view.findViewById<TextView>(R.id.row_title).text.toString())
        assertEquals("9:00–10:00 AM", view.findViewById<TextView>(R.id.row_time).text.toString())
        assertEquals("Stand-up, 9:00–10:00 AM", view.findViewById<View>(R.id.row_root).contentDescription.toString())
    }

    @Test
    fun anAllDayRowHidesItsTimeLine() {
        assertEquals(View.GONE, row(ad).findViewById<View>(R.id.row_time).visibility)
    }

    @Test
    fun anOpenRowHasAnUncheckedBoxNamedByWhatATapDoes() {
        val box = row(ad.copy(title = "Pay rent")).findViewById<CheckBox>(R.id.row_check)
        assertEquals(View.VISIBLE, box.visibility)
        assertTrue(!box.isChecked)
        assertEquals("Complete Pay rent", box.contentDescription.toString())
    }

    @Test
    fun aDoneRowHasACheckedBox() {
        val view = row(allDay("d", "2026-11-23", status = TaskStatus.TASK_STATUS_DONE).copy(title = "Pay rent"))
        val box = view.findViewById<CheckBox>(R.id.row_check)
        assertTrue(box.isChecked)
        assertEquals("Reopen Pay rent", box.contentDescription.toString())
    }

    @Test
    fun aWontDoRowShowsTheCrossInsteadOfTheBox() {
        val view = row(allDay("w", "2026-11-23", status = TaskStatus.TASK_STATUS_WONT_DO).copy(title = "Skip"))
        assertEquals(View.GONE, view.findViewById<View>(R.id.row_check).visibility)
        val mark = view.findViewById<ImageView>(R.id.row_mark)
        assertEquals(View.VISIBLE, mark.visibility)
        assertEquals("Reopen Skip", mark.contentDescription.toString())
    }

    @Test
    fun aRowThatIsNotWontDoHidesTheCross() {
        assertEquals(View.GONE, row(ad).findViewById<View>(R.id.row_mark).visibility)
    }

    @Test
    @Config(sdk = [26])
    fun belowApi31ARowUsesAnImageForTheBoxAndStillInflates() {
        val view = row(ad.copy(title = "Pay rent"))
        val box = view.findViewById<View>(R.id.row_check)
        assertTrue(box is ImageView)
        assertEquals("Complete Pay rent", box.contentDescription.toString())
        assertEquals(View.GONE, view.findViewById<View>(R.id.row_mark).visibility)
        val wont = row(allDay("w", "2026-11-23", status = TaskStatus.TASK_STATUS_WONT_DO))
        assertEquals(View.VISIBLE, wont.findViewById<View>(R.id.row_mark).visibility)
    }

    @Test
    @Config(sdk = [26])
    fun belowApi31TheOtherLayoutsInflateToo() {
        val content = days(DEFAULT_DAYS, env(listOf(ad)))
        for (item in content.items) {
            when (item) {
                is AgendaItem.Day -> inflate(RowViews.day(app, item, content.style, 2f))
                is AgendaItem.Empty -> inflate(RowViews.empty(app, item, content.style))
                is AgendaItem.Row -> inflate(RowViews.task(app, item.row, content.style))
            }
        }
        val week = inflate(WidgetRenderer.render(app, week(DEFAULT_WEEK, env(listOf(ad, t1))), 3))
        assertNotNull(week.findViewById<View>(R.id.week_columns))
    }

    // --- Days ---

    @Test
    fun theDaysWidgetListsDayHeadersAndRowsInOneAdapter() {
        val content = days(DEFAULT_DAYS, env(listOf(ad)))
        val root = inflate(WidgetRenderer.render(app, content, 8))
        val list = root.findViewById<ListView>(R.id.widget_list)
        assertEquals(content.items.size, list.adapter.count)
        assertEquals("Today", list.row(0).findViewById<TextView>(R.id.agenda_title).text.toString())
        assertEquals("ad", list.row(1).findViewById<TextView>(R.id.row_title).text.toString())
        assertEquals("Nothing planned", list.row(3).findViewById<TextView>(R.id.empty_text).text.toString())
        assertEquals("November 2026", root.findViewById<TextView>(R.id.header_title).text.toString())
    }

    @Test
    fun aDayHeaderInTheAgendaShowsItsRingOnlyWhenThereIsOne() {
        val done = allDay("d", "2026-11-23", status = TaskStatus.TASK_STATUS_DONE)
        val root = inflate(WidgetRenderer.render(app, days(DEFAULT_DAYS, env(listOf(ad, done))), 8))
        val list = root.findViewById<ListView>(R.id.widget_list)
        assertEquals(View.VISIBLE, list.row(0).findViewById<View>(R.id.agenda_ring).visibility)
        val second = list.row(list.adapter.count - 1)
        assertNull(second.findViewById<View>(R.id.agenda_ring)?.takeIf { it.visibility == View.VISIBLE })
    }

    @Test
    fun theDaysPlusOpensTheCaptureWindowAndItsHeaderTheFirstDay() {
        val root = inflate(WidgetRenderer.render(app, days(DEFAULT_DAYS, env(listOf(ad))), 8))
        assertEquals(WidgetIntents.CAPTURE_ACTIVITY, clicked(root.findViewById(R.id.header_add))?.component?.className)
        assertEquals(
            "2026-11-23",
            clicked(root.findViewById(R.id.widget_header))?.getStringExtra(WidgetIntents.EXTRA_DAY)
        )
    }

    // --- Week ---

    @Test
    fun theWeekWidgetHasOneColumnPerDayWithItsChips() {
        val content = week(DEFAULT_WEEK.copy(days = 3), env(listOf(ad, t1), size = WidgetSize(300, 300)))
        val root = inflate(WidgetRenderer.render(app, content, 9))
        val columns = root.findViewById<android.view.ViewGroup>(R.id.week_columns)
        assertEquals(3, columns.childCount)
        val first = columns.getChildAt(0)
        assertEquals("Mon", first.findViewById<TextView>(R.id.column_weekday).text.toString())
        assertEquals("23", first.findViewById<TextView>(R.id.column_number).text.toString())
        assertEquals(2, first.findViewById<android.view.ViewGroup>(R.id.column_chips).childCount)
        assertEquals(0, columns.getChildAt(1).findViewById<android.view.ViewGroup>(R.id.column_chips).childCount)
    }

    @Test
    fun reapplyingTheWeekWidgetOntoTheOldViewsKeepsOneSetOfColumns() {
        val first = WidgetRenderer.render(app, week(DEFAULT_WEEK.copy(days = 3), env(listOf(ad, t1))), 9)
        val second = WidgetRenderer.render(app, week(DEFAULT_WEEK.copy(days = 3), env(listOf(ad))), 9)
        val root = inflate(first)
        second.reapply(app, root)
        first.reapply(app, root)
        val columns = root.findViewById<android.view.ViewGroup>(R.id.week_columns)
        assertEquals(3, columns.childCount)
    }

    @Test
    fun onlyTodaysColumnHasTheHighlightPill() {
        val root = inflate(WidgetRenderer.render(app, week(DEFAULT_WEEK.copy(days = 3), env(emptyList())), 9))
        val columns = root.findViewById<android.view.ViewGroup>(R.id.week_columns)
        assertEquals(View.VISIBLE, columns.getChildAt(0).findViewById<View>(R.id.column_pill).visibility)
        assertEquals(View.GONE, columns.getChildAt(1).findViewById<View>(R.id.column_pill).visibility)
    }

    @Test
    fun aTapOnAColumnOpensTheCalendarOnThatDay() {
        val root = inflate(WidgetRenderer.render(app, week(DEFAULT_WEEK.copy(days = 3), env(listOf(ad))), 9))
        val columns = root.findViewById<android.view.ViewGroup>(R.id.week_columns)
        val open = assertNotNull(clicked(columns.getChildAt(1).findViewById(R.id.column_root)))
        assertEquals(WidgetIntents.ACTION_OPEN_DAY, open.action)
        assertEquals("2026-11-24", open.getStringExtra(WidgetIntents.EXTRA_DAY))
        val third = assertNotNull(clicked(columns.getChildAt(2).findViewById(R.id.column_root)))
        assertEquals("2026-11-25", third.getStringExtra(WidgetIntents.EXTRA_DAY))
    }

    @Test
    fun aColumnThatCouldNotFitEveryChipSaysHowManyAreLeft() {
        val tasks = (1..10).map { allDay("a$it", "2026-11-23") }
        val content = WidgetModel.build(DEFAULT_WEEK, env(tasks, size = WidgetSize(300, 110))) as WeekContent
        val root = inflate(WidgetRenderer.render(app, content, 9))
        val first = root.findViewById<android.view.ViewGroup>(R.id.week_columns).getChildAt(0)
        val more = first.findViewById<TextView>(R.id.column_more)
        assertEquals(View.VISIBLE, more.visibility)
        assertEquals(content.columns.first().moreText, more.text.toString())
        assertEquals(
            content.columns.first().chips.size,
            first.findViewById<android.view.ViewGroup>(R.id.column_chips).childCount
        )
        val second = root.findViewById<android.view.ViewGroup>(R.id.week_columns).getChildAt(1)
        assertEquals(View.GONE, second.findViewById<View>(R.id.column_more).visibility)
    }

    @Test
    fun aTimedChipHasATimeLineAndAnAllDayChipDoesNot() {
        val root =
            inflate(
                WidgetRenderer.render(
                    app,
                    week(DEFAULT_WEEK.copy(days = 3), env(listOf(ad, t1), size = WidgetSize(300, 300))),
                    9
                )
            )
        val chips = root.findViewById<android.view.ViewGroup>(
            R.id.week_columns
        ).getChildAt(0).findViewById<android.view.ViewGroup>(R.id.column_chips)
        val titles = (0 until chips.childCount).map { chips.getChildAt(it) }
        val timed = titles.single { it.findViewById<TextView>(R.id.chip_title).text.toString() == "t1" }
        val plain = titles.single { it.findViewById<TextView>(R.id.chip_title).text.toString() == "ad" }
        assertEquals("9:00 AM", timed.findViewById<TextView>(R.id.chip_time).text.toString())
        assertNull(plain.findViewById<View>(R.id.chip_time))
    }

    // --- Theme ---

    @Test
    fun theHeaderWearsTheWidgetsThemeNotTheSystems() {
        for (theme in listOf(ThemeId.Paper, ThemeId.Oled)) {
            val root = dayViews(listOf(ad), DEFAULT_DAY.copy(theme = theme.id))
            val expected = theme.tokens.colors.foreground.toArgb()
            assertEquals(expected, root.findViewById<TextView>(R.id.header_title).currentTextColor)
        }
    }

    @Test
    fun aWeekChipWearsTheThemesCardInksOnItsCardFill() {
        // Neon (round 14) lights the calendar's fills with near-black text; another theme keeps the foreground.
        for (theme in listOf(ThemeId.Neon, ThemeId.Paper)) {
            val config = DEFAULT_WEEK.copy(days = 3, theme = theme.id)
            val root =
                inflate(WidgetRenderer.render(app, week(config, env(listOf(t1), size = WidgetSize(300, 300))), 9))
            val chips = root.findViewById<android.view.ViewGroup>(R.id.week_columns).getChildAt(0)
                .findViewById<android.view.ViewGroup>(R.id.column_chips)
            val chip = chips.getChildAt(0)
            val colors = theme.tokens.colors
            assertEquals(
                colors.cardText.toArgb(),
                chip.findViewById<TextView>(R.id.chip_title).currentTextColor,
                theme.id
            )
            assertEquals(
                colors.cardTextMuted.toArgb(),
                chip.findViewById<TextView>(R.id.chip_time).currentTextColor,
                theme.id
            )
        }
    }

    @Test
    fun aCardsFillIsTheListsCardFillAndAWontDoCardTheThemesTint() {
        val neon = ThemeId.Neon.tokens.colors
        assertEquals(neon.hues.green.card, cardFill(neon, ListHue.Green, RowMark.OPEN))
        assertEquals(neon.hues.green.card, cardFill(neon, ListHue.Green, RowMark.DONE))
        assertEquals(neon.wontDoTint, cardFill(neon, ListHue.Green, RowMark.WONT_DO))
        assertTrue(neon.hues.green.card != neon.hues.green.surface, "Neon's card is lit")
        val paper = ThemeId.Paper.tokens.colors
        assertEquals(paper.hues.green.surface, cardFill(paper, ListHue.Green, RowMark.OPEN))
    }
}
