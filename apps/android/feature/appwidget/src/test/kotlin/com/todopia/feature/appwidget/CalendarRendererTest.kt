package com.todopia.feature.appwidget

import android.content.Intent
import android.view.View
import android.view.ViewGroup
import android.widget.CheckBox
import android.widget.LinearLayout
import android.widget.ListView
import android.widget.TextView
import androidx.compose.ui.graphics.toArgb
import com.todopia.ui.theme.ThemeId
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import todopia.sync.v1.Task

/** The Calendar widget's RemoteViews applied as a launcher does (spec 2026-11-25 §3). [NOW] is Monday 11:00 in Berlin. */
@RunWith(RobolectricTestRunner::class)
internal class CalendarRendererTest : WidgetTestBase() {
    private val monday = day("2026-11-23")

    /** 14:30-15:30 Berlin on Monday. */
    private val call = timed("call", "2026-11-23T13:30:00Z", "2026-11-23T14:30:00Z").copy(title = "Call")
    private val trip = allDay("trip", "2026-11-23", "2026-11-24").copy(title = "Trip")

    private fun content(
        tasks: List<Task>,
        config: WidgetConfig = DEFAULT_CALENDAR.copy(days = 3),
        state: WidgetState = WidgetState.NONE,
        size: WidgetSize? = WidgetSize(330, 400),
        now: String = NOW
    ) = calendar(config, env(tasks, size = size, now = now), state)

    private fun views(content: CalendarContent, id: Int = 11): View = inflate(WidgetRenderer.render(app, content, id))

    private val View.list: ListView get() = findViewById(R.id.widget_list)

    private fun ListView.item(position: Int): View = adapter.getView(position, null, this)

    private fun ListView.band(startHour: Int): View {
        val position = (0 until adapter.count).first { adapter.getItemId(it) == startHour.toLong() }
        return item(position)
    }

    private fun View.text(id: Int): String = findViewById<TextView>(id).text.toString()

    private fun clickedActivity(view: View): Intent? {
        view.performClick()
        return shadowOf(app).nextStartedActivity
    }

    /** [root] measured and laid out as a tall launcher cell, so the list holds its items as children (and taps reach them). */
    private fun laidOut(root: View): View {
        val spec = { px: Int -> View.MeasureSpec.makeMeasureSpec(px, View.MeasureSpec.EXACTLY) }
        root.measure(spec(WIDTH_PX), spec(HEIGHT_PX))
        root.layout(0, 0, WIDTH_PX, HEIGHT_PX)
        return root
    }

    /** A band's empty hours, by their accessible name ("New task at 10 AM"): a cell, or a one-hour column's cells view. */
    private fun View.emptyHours(): List<View> {
        val out = ArrayList<View>()
        fun walk(v: View) {
            if (v.contentDescription?.startsWith("New task at") == true) out += v
            if (v is ViewGroup) for (i in 0 until v.childCount) walk(v.getChildAt(i))
        }
        walk(this)
        return out
    }

    private fun View.descendants(id: Int): List<View> {
        val out = ArrayList<View>()
        fun walk(v: View) {
            if (v.id == id) out += v
            if (v is ViewGroup) for (i in 0 until v.childCount) walk(v.getChildAt(i))
        }
        walk(this)
        return out
    }

    // --- Header and date row ---

    @Test
    fun theHeaderNamesTheMonthsAndShowsTheDayCountAndNoTodayOnTheFirstPage() {
        val root = views(content(emptyList()))
        assertEquals("November 2026", root.text(R.id.header_title))
        assertEquals("3d", root.text(R.id.cal_days_text))
        assertEquals(View.GONE, root.findViewById<View>(R.id.cal_today).visibility)
        assertEquals(View.VISIBLE, root.findViewById<View>(R.id.cal_days).visibility)
    }

    @Test
    fun aPagedWidgetOffersToday() {
        val root = views(content(emptyList(), state = WidgetState(3, monday)))
        assertEquals(View.VISIBLE, root.findViewById<View>(R.id.cal_today).visibility)
    }

    @Test
    fun aNarrowWidgetDropsTheChipAndToday() {
        val root = views(content(emptyList(), DEFAULT_CALENDAR, WidgetState(3, monday), WidgetSize(150, 300)))
        assertEquals(View.GONE, root.findViewById<View>(R.id.cal_days).visibility)
        assertEquals(View.GONE, root.findViewById<View>(R.id.cal_today).visibility)
        assertEquals(View.VISIBLE, root.findViewById<View>(R.id.cal_next).visibility)
    }

    @Test
    fun theFillsBehindTodaysNumberAndTheHeaderChipsCoverTheirText() {
        // A FrameLayout that wraps its content measures a lone match_parent child once, at its own (zero) size: the
        // pill and the chips' fills must come out as large as the text they sit behind.
        val root = laidOut(views(content(emptyList(), state = WidgetState(3, monday))))
        for ((fill, text) in listOf(
            R.id.cal_days_fill to R.id.cal_days_text,
            R.id.cal_today_fill to R.id.cal_today_text
        )) {
            val f = root.findViewById<View>(fill)
            val t = root.findViewById<View>(text)
            assertTrue(f.width > 0 && f.width == t.width, "fill ${f.width} px, text ${t.width} px")
        }
        val today = laidOut(views(content(emptyList()))).findViewById<ViewGroup>(R.id.cal_heads).getChildAt(0)
        val pill = today.findViewById<View>(R.id.head_pill)
        val number = today.findViewById<View>(R.id.head_number)
        assertTrue(pill.width > 0 && pill.width == number.width, "pill ${pill.width} px, number ${number.width} px")
        assertEquals(number.height, pill.height)
    }

    @Test
    fun theDateRowHasADayPerColumnWithTodayInThePill() {
        val heads = views(content(emptyList())).findViewById<ViewGroup>(R.id.cal_heads)
        assertEquals(3, heads.childCount)
        assertEquals("Mon", heads.getChildAt(0).text(R.id.head_weekday))
        assertEquals("23", heads.getChildAt(0).text(R.id.head_number))
        assertEquals(View.VISIBLE, heads.getChildAt(0).findViewById<View>(R.id.head_pill).visibility)
        assertEquals(View.INVISIBLE, heads.getChildAt(1).findViewById<View>(R.id.head_pill).visibility)
        val open = assertNotNull(clickedActivity(heads.getChildAt(2)))
        assertEquals(WidgetIntents.ACTION_OPEN_DAY, open.action)
        assertEquals("2026-11-25", open.getStringExtra(WidgetIntents.EXTRA_DAY))
    }

    @Test
    fun reapplyingOntoTheOldViewsKeepsOneSetOfDaysAndLanes() {
        val first = WidgetRenderer.render(app, content(listOf(trip, call)), 11)
        val second = WidgetRenderer.render(app, content(listOf(trip)), 11)
        val root = inflate(first)
        second.reapply(app, root)
        first.reapply(app, root)
        assertEquals(3, root.findViewById<ViewGroup>(R.id.cal_heads).childCount)
        assertEquals(1, root.findViewById<ViewGroup>(R.id.cal_lanes).childCount)
    }

    @Test
    fun thePlusOpensTheCaptureWindow() {
        val capture = assertNotNull(clickedActivity(views(content(emptyList())).findViewById(R.id.header_add)))
        assertEquals(WidgetIntents.CAPTURE_ACTIVITY, capture.component?.className)
    }

    // --- The grid ---

    @Test
    fun theListStartsWithTheFoldedEarlierHoursThenTheBandsFromAnHourBeforeNow() {
        val list = views(content(listOf(call))).list
        assertEquals(-1L, list.adapter.getItemId(0))
        assertEquals("Earlier", list.item(0).text(R.id.earlier_text))
        assertEquals(10L, list.adapter.getItemId(1))
        assertEquals(23L, list.adapter.getItemId(list.adapter.count - 1))
    }

    @Test
    fun aBandIsAsTallAsItsHoursWithALabelAndACellPerHourAndDay() {
        val band = views(content(listOf(call))).list.band(14)
        val density = app.resources.displayMetrics.density
        val hourPx = Math.round(HourHeight.NORMAL.dp * density)
        assertEquals(2 * hourPx, band.findViewById<TextView>(R.id.band_strut).minHeight)
        assertEquals(listOf("2 PM", "3 PM"), band.descendants(R.id.hour_label).map { (it as TextView).text.toString() })
        assertEquals(3, band.findViewById<ViewGroup>(R.id.band_columns).childCount)
        assertEquals(2 * 3, band.emptyHours().size)
    }

    @Test
    fun theGutterIsAsWideAsTheContentSaysInTheDateRowAndEveryBand() {
        val content =
            calendar(DEFAULT_CALENDAR.copy(days = 3), env(emptyList(), settings = H24, size = WidgetSize(330, 400)))
        val root = laidOut(views(content))
        val px = Math.round(content.gutterDp * app.resources.displayMetrics.density)
        assertEquals(px, root.findViewById<View>(R.id.cal_heads_gutter).width)
        val band = (0 until root.list.childCount).map(root.list::getChildAt).first {
            it.findViewById<View>(R.id.band_strut) !=
                null
        }
        assertEquals(px, band.findViewById<View>(R.id.band_gutter).width)
        assertTrue(band.descendants(R.id.hour_label).all { it.width == px })
    }

    @Test
    fun aCardIsPlacedByItsStrutsAndShowsItsTitleTimeAndBox() {
        val band = views(content(listOf(call))).list.band(14)
        val card = band.descendants(R.id.card_root).single()
        val density = app.resources.displayMetrics.density
        val minutePx = HourHeight.NORMAL.dp * density / 60
        val slot = band.descendants(R.id.slot_outer).single() as LinearLayout
        assertEquals(Math.round(30 * minutePx), slot.paddingTop)
        // The edge is the strut: its 1 dp bottom margin completes the card's height.
        assertEquals(
            Math.round(90 * minutePx) - Math.round(30 * minutePx) - Math.round(density),
            card.findViewById<TextView>(R.id.card_strut).minHeight
        )
        // A card in the first cascade column keeps the layout's weight sum (unset: its one weight, the whole column).
        assertTrue(slot.weightSum <= 0f)
        assertEquals("Call", card.text(R.id.card_title))
        assertEquals("2:30–3:30 PM", card.text(R.id.card_time))
        assertEquals("Call, 2:30–3:30 PM", card.contentDescription.toString())
        val box = card.findViewById<CheckBox>(R.id.row_check)
        assertEquals(View.VISIBLE, box.visibility)
        assertTrue(!box.isChecked)
    }

    @Test
    fun aCardAndABarWearTheThemesCardInks() {
        // Neon (round 14) lights the calendar's fills with near-black text; another theme keeps its foreground.
        for (theme in listOf(ThemeId.Neon, ThemeId.Light)) {
            val root = views(content(listOf(call, trip), DEFAULT_CALENDAR.copy(days = 3, theme = theme.id)))
            val colors = theme.tokens.colors
            val card = root.list.band(14).descendants(R.id.card_root).single()
            assertEquals(
                colors.cardText.toArgb(),
                card.findViewById<TextView>(R.id.card_title).currentTextColor,
                theme.id
            )
            assertEquals(
                colors.cardTextMuted.toArgb(),
                card.findViewById<TextView>(R.id.card_time).currentTextColor,
                theme.id
            )
            val bar = root.findViewById<ViewGroup>(R.id.cal_lanes).descendants(R.id.bar_root).single()
            assertEquals(
                colors.cardText.toArgb(),
                bar.findViewById<TextView>(R.id.bar_title).currentTextColor,
                theme.id
            )
        }
    }

    @Test
    @GraphicsMode(GraphicsMode.Mode.NATIVE)
    fun noCardNorTheNowLineMakesABandTallerThanItsHours() {
        // Cards of every length from 10 to 60 minutes ending at their band's end (the text that fits, no more), at every
        // text size, and the now line in a band's last minutes: each band is exactly as tall as its hours. Native graphics:
        // the legacy mode's text is far taller than a device's.
        for (size in WidgetTextSize.entries) {
            val tasks = (10..60 step 5).mapIndexed { i, length ->
                val end = java.time.Instant.parse("2026-11-24T00:00:00Z").plusSeconds(i * 3600L + 3600)
                timed("t$i", end.minusSeconds(length * 60L).toString(), end.toString()).copy(title = "A title $i")
            }
            val list = laidOut(
                views(content(tasks, DEFAULT_CALENDAR.copy(days = 2, textSize = size), WidgetState(1, monday)))
            )
                .list
            val bands = (0 until list.childCount).map(list::getChildAt).filter {
                it.findViewById<View>(R.id.band_strut) !=
                    null
            }
            assertTrue(bands.isNotEmpty())
            for (band in bands) {
                val strut = band.findViewById<TextView>(R.id.band_strut).minHeight
                val cards = band.descendants(R.id.card_root).map {
                    it.findViewById<TextView>(R.id.card_strut).minHeight
                }
                assertEquals(strut, band.height, "$size text, cards of $cards px")
            }
        }
        val late = laidOut(views(content(emptyList(), now = "2026-11-23T10:58:00Z"))).list
        val nowBand = (0 until late.childCount).map(late::getChildAt).first {
            it.descendants(R.id.now_line).isNotEmpty()
        }
        assertEquals(nowBand.findViewById<TextView>(R.id.band_strut).minHeight, nowBand.height)
    }

    @Test
    fun aCascadedCardStartsAtItsColumnsFraction() {
        val other = timed("other", "2026-11-23T13:45:00Z", "2026-11-23T14:15:00Z")
        val band = views(content(listOf(call, other))).list.band(14)
        val sums = band.descendants(R.id.slot_outer).map { (it as LinearLayout).weightSum }
        assertTrue(sums[0] <= 0f)
        assertEquals(2f, sums[1])
    }

    @Test
    fun aShortCardIsASliverWithoutText() {
        val short = timed("short", "2026-11-23T13:00:00Z", "2026-11-23T13:10:00Z")
        val card = views(content(listOf(short))).list.band(14).descendants(R.id.card_root).single()
        assertEquals(View.GONE, card.findViewById<View>(R.id.card_text).visibility)
    }

    @Test
    fun aCardsTapOpensTheSheetOnItsTaskThroughTheTrampoline() {
        val list = laidOut(views(content(listOf(call)))).list
        val card = list.descendants(R.id.card_root).single()
        val tap = assertNotNull(clickedActivity(card))
        assertEquals(WidgetTrampolineActivity::class.java.name, tap.component?.className)
        assertEquals(WidgetIntents.OP_EDIT, tap.getStringExtra(WidgetIntents.EXTRA_OP))
        val seed = assertNotNull(SheetSeed.from(tap))
        assertEquals("call", seed.taskId)
        assertEquals("2026-11-23", seed.dayIso)
        assertEquals(14 * 60 + 30, seed.startMin)
        assertEquals(15 * 60 + 30, seed.endMin)
        assertEquals("Call", seed.title)
        assertEquals(11, seed.widgetId)
    }

    @Test
    fun anEmptyHoursTapOpensTheSheetToAddATaskAtThatHour() {
        val list = laidOut(views(content(listOf(call)))).list
        // The list starts with the Earlier row, then the 10:00 band: its second day's first cell.
        val band = (0 until list.childCount).map(list::getChildAt).first {
            it.findViewById<View>(R.id.band_strut) !=
                null
        }
        val cells = band.emptyHours()
        val tap = assertNotNull(clickedActivity(cells[1]))
        assertEquals(WidgetIntents.OP_CREATE, tap.getStringExtra(WidgetIntents.EXTRA_OP))
        val seed = assertNotNull(SheetSeed.from(tap))
        assertEquals(null, seed.taskId)
        assertEquals("2026-11-24", seed.dayIso)
        assertEquals(10 * 60, seed.startMin)
        assertEquals("New task at 10 AM", cells[1].contentDescription.toString())
    }

    @Test
    fun theEarlierRowsTapAsksForTheWholeDay() {
        val list = laidOut(views(content(listOf(call)))).list
        val row = list.getChildAt(0).findViewById<View>(R.id.earlier_root)
        val tap = assertNotNull(clickedActivity(row))
        assertEquals(WidgetIntents.OP_EARLIER, tap.getStringExtra(WidgetIntents.EXTRA_OP))
        assertEquals(11, tap.getIntExtra(WidgetIntents.FILL_WIDGET, -1))
    }

    @Test
    fun theNowLineIsInTodaysColumnOnly() {
        val band = views(content(emptyList())).list.band(11)
        assertEquals(1, band.descendants(R.id.now_line).size)
    }

    // --- All-day lanes ---

    @Test
    fun aBarSpansItsDaysByWeightAndOpensTheSheetDirectly() {
        val lanes = views(content(listOf(trip))).findViewById<ViewGroup>(R.id.cal_lanes)
        assertEquals(1, lanes.childCount)
        val bar = lanes.descendants(R.id.bar_root).single()
        assertEquals("Trip", bar.text(R.id.bar_title))
        val outer = lanes.descendants(R.id.slot_outer).single() as LinearLayout
        val inner = lanes.descendants(R.id.slot_inner).single() as LinearLayout
        assertEquals(1f, outer.weightSum)
        assertEquals(1.5f, inner.weightSum)
        val open = assertNotNull(clickedActivity(bar))
        assertEquals(WidgetSheetActivity::class.java.name, open.component?.className)
        assertEquals("trip", SheetSeed.from(open)?.taskId)
    }

    @Test
    fun barsOfDifferentTasksKeepTheirOwnPendingIntents() {
        val rent = allDay("rent", "2026-11-25").copy(title = "Rent")
        val bars = views(content(listOf(trip, rent))).findViewById<ViewGroup>(R.id.cal_lanes).descendants(R.id.bar_root)
        assertEquals(
            setOf("trip", "rent"),
            bars.map {
                SheetSeed.from(assertNotNull(clickedActivity(it)))?.taskId
            }.toSet()
        )
    }

    @Test
    fun aBarsBoxCompletesItsTaskByABroadcast() {
        val bar = views(
            content(listOf(trip))
        ).findViewById<ViewGroup>(R.id.cal_lanes).descendants(R.id.bar_root).single()
        bar.findViewById<CheckBox>(R.id.row_check).performClick()
        val sent = shadowOf(app).broadcastIntents.last { it.action == WidgetIntents.ACTION_TOGGLE }
        assertEquals("trip", sent.getStringExtra(WidgetIntents.EXTRA_TASK_ID))
    }

    // --- Taps on every API level ---

    /**
     * The grid's taps on the platform versions whose collections treat nested RemoteViews differently: up to API 32 a
     * nested RemoteViews of an item is not a collection child (its fill-ins are dropped, its pending intents work); from
     * API 33 it is one (fill-ins work, pending intents are refused).
     */
    @Test
    @Config(sdk = [26, 30, 32, 33, 36])
    fun aCardItsBoxAndAnEmptyHourAnswerTheirTapsOnEveryApiLevel() {
        val list = laidOut(views(content(listOf(call)))).list
        val card = list.descendants(R.id.card_root).single()
        assertEquals(
            "call",
            SheetSeed.from(sheetOf(assertNotNull(clickedActivity(card)), WidgetIntents.OP_EDIT))?.taskId
        )

        val box = card.findViewById<View>(R.id.row_check)
        box.performClick()
        val viaTrampoline = shadowOf(app).nextStartedActivity?.takeIf {
            it.getStringExtra(WidgetIntents.EXTRA_OP) == WidgetIntents.OP_TOGGLE
        }?.getStringExtra(WidgetIntents.FILL_TASK)
        val viaBroadcast = shadowOf(app).broadcastIntents.lastOrNull { it.action == WidgetIntents.ACTION_TOGGLE }
            ?.getStringExtra(WidgetIntents.EXTRA_TASK_ID)
        assertEquals("call", viaTrampoline ?: viaBroadcast, "the box's tap toggles")

        val band = (0 until list.childCount).map(list::getChildAt).first {
            it.findViewById<View>(R.id.band_strut) !=
                null
        }
        val cell = band.emptyHours()[1]
        val create = SheetSeed.from(sheetOf(assertNotNull(clickedActivity(cell)), WidgetIntents.OP_CREATE))
        assertEquals("2026-11-24", create?.dayIso)
        assertEquals(10 * 60, create?.startMin)
    }

    /** The sheet's intent behind a tap: the sheet itself (a pending intent), or the trampoline with [op] (a fill-in). */
    private fun sheetOf(tap: Intent, op: String): Intent {
        if (tap.component?.className == WidgetSheetActivity::class.java.name) return tap
        assertEquals(WidgetTrampolineActivity::class.java.name, tap.component?.className)
        assertEquals(op, tap.getStringExtra(WidgetIntents.EXTRA_OP))
        return tap
    }

    // --- API 26 ---

    @Test
    @Config(sdk = [26])
    fun belowApi31TheCalendarInflatesWithImageBoxes() {
        val root = views(content(listOf(trip, call)))
        assertEquals("November 2026", root.text(R.id.header_title))
        val card = root.list.band(14).descendants(R.id.card_root).single()
        assertEquals("Call", card.text(R.id.card_title))
        assertTrue(card.findViewById<View>(R.id.row_check) !is CheckBox)
    }

    private companion object {
        const val WIDTH_PX = 900
        const val HEIGHT_PX = 6000
    }
}
