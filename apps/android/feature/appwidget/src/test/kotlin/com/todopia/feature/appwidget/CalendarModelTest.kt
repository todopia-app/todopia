package com.todopia.feature.appwidget

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue
import todopia.sync.v1.TaskStatus

/** Monday 23 November 2026, 11:00 in Berlin ([NOW]); Berlin is UTC+1 in November. */
class CalendarModelTest {
    private val monday = day("2026-11-23")

    // --- Hour bands ---

    @Test
    fun anEmptyDayIsTwentyFourOneHourBands() {
        val bands = hourBands(emptyList())
        assertEquals(24, bands.size)
        assertEquals(0 until 1, bands.first())
        assertEquals(23 until 24, bands.last())
    }

    @Test
    fun aCardJoinsTheHoursItCrossesIntoOneBand() {
        val bands = hourBands(listOf(TimeSpan(9 * 60 + 30, 11 * 60 + 15)))
        assertTrue(9..11 in bands.map { it.first..it.last })
        assertEquals(22, bands.size)
    }

    @Test
    fun aCardThatStartsOrEndsOnTheHourCutsNothing() {
        assertEquals(24, hourBands(listOf(TimeSpan(9 * 60, 10 * 60))).size)
    }

    @Test
    fun aShortCardCountsItsPackedFifteenMinutes() {
        // 9:50-9:55 is packed to 9:50-10:05: it crosses 10:00.
        val bands = hourBands(listOf(TimeSpan(9 * 60 + 50, 9 * 60 + 55)))
        assertTrue(9..10 in bands.map { it.first..it.last })
    }

    @Test
    fun aLateShortCardAndAMidnightEndStayInTheLastBand() {
        val late = hourBands(listOf(TimeSpan(23 * 60 + 55, 23 * 60 + 58)))
        assertEquals(23 until 24, late.last())
        assertEquals(24, late.size)
        val toMidnight = hourBands(listOf(TimeSpan(22 * 60 + 30, DAY_MIN)))
        assertEquals(22 until 24, toMidnight.last())
    }

    @Test
    fun theListStartsAnHourBeforeNowOnTheFirstCardsHourOrAtEight() {
        assertEquals(10, startHour(emptyList(), nowMin = 11 * 60 + 20, earlier = false))
        assertEquals(0, startHour(emptyList(), nowMin = 30, earlier = false))
        assertEquals(8, startHour(emptyList(), nowMin = null, earlier = false))
        assertEquals(6, startHour(listOf(TimeSpan(6 * 60 + 30, 7 * 60)), nowMin = null, earlier = false))
        assertEquals(8, startHour(listOf(TimeSpan(14 * 60, 15 * 60)), nowMin = null, earlier = false))
        assertEquals(0, startHour(emptyList(), nowMin = 15 * 60, earlier = true))
        // A card across the hour before now does not pull the start up to its own: the list starts where it should.
        assertEquals(10, startHour(listOf(TimeSpan(8 * 60 + 30, 10 * 60 + 30)), nowMin = 11 * 60, earlier = false))
    }

    // --- Card fit ---

    @Test
    fun aCardShowsTwoLinesOneOrNoneByItsHeight() {
        val hour = HourHeight.NORMAL.dp.toFloat()
        assertEquals(0, CardFit.lines(hour / 4, WidgetTextSize.MEDIUM, 1f))
        assertEquals(1, CardFit.lines(hour / 2, WidgetTextSize.MEDIUM, 1f))
        assertEquals(2, CardFit.lines(hour, WidgetTextSize.MEDIUM, 1f))
        assertEquals(1, CardFit.lines(hour * 3 / 4, WidgetTextSize.LARGE, 1.3f))
    }

    // --- Days ---

    private fun sized(widthDp: Int?) = env(emptyList(), size = widthDp?.let { WidgetSize(it, 300) })

    @Test
    fun autoFitsADayPerSeventyTwoDpOfTheWidthAndThreeBeforeTheLauncherSays() {
        val auto = DEFAULT_CALENDAR
        assertEquals(1, CalendarModel.dayCount(auto, sized(110)))
        assertEquals(4, CalendarModel.dayCount(auto, sized(330)))
        assertEquals(7, CalendarModel.dayCount(auto, sized(900)))
        assertEquals(3, CalendarModel.dayCount(auto, sized(null)))
        assertEquals(5, CalendarModel.dayCount(auto.copy(days = 5), sized(110)))
    }

    @Test
    fun theDaysChipCyclesOneTwoThreeFiveSeven() {
        assertEquals(listOf(2, 3, 5, 7, 1), listOf(1, 2, 3, 5, 7).map(CalendarModel::nextDays))
        assertEquals(5, CalendarModel.nextDays(4))
        assertEquals(1, CalendarModel.nextDays(6).let { CalendarModel.nextDays(it) })
    }

    @Test
    fun theWidgetShowsItsDaysFromTodayAndPagesFromThere() {
        val e = env(emptyList(), size = WidgetSize(330, 400))
        val shown = calendar(DEFAULT_CALENDAR, e)
        assertEquals(listOf("2026-11-23", "2026-11-24", "2026-11-25", "2026-11-26"), shown.days.map { it.dayIso })
        assertTrue(shown.days.first().today)
        assertFalse(shown.header.paged)
        assertEquals("4d", shown.header.daysLabel)
        assertEquals("November 2026", shown.header.title)

        val paged = calendar(DEFAULT_CALENDAR, e, WidgetState(pageOffset = 4, pagedOn = monday))
        assertEquals("2026-11-27", paged.days.first().dayIso)
        assertTrue(paged.header.paged)
        assertTrue(paged.days.none { it.today })

        // Paged yesterday: back to today.
        val stale = calendar(DEFAULT_CALENDAR, e, WidgetState(pageOffset = 4, pagedOn = monday - 1))
        assertEquals("2026-11-23", stale.days.first().dayIso)
        assertFalse(stale.header.paged)
    }

    @Test
    fun aNarrowWidgetHasACompactHeader() {
        val shown = calendar(DEFAULT_CALENDAR, env(emptyList(), size = WidgetSize(150, 300)))
        assertTrue(shown.header.compact)
        assertEquals("23 Nov", shown.header.title)
        assertEquals(1, shown.days.size)
    }

    @Test
    fun weekendsAreTintedOnlyWithTheSyncedPreference() {
        val week = DEFAULT_CALENDAR.copy(days = 7)
        val plain = calendar(week, env(emptyList()))
        assertTrue(plain.days.none { it.weekend })
        val tinted = calendar(week, env(emptyList(), settings = H12.copy(highlight_weekends = true)))
        assertEquals(listOf("2026-11-28", "2026-11-29"), tinted.days.filter { it.weekend }.map { it.dayIso })
        assertTrue(tinted.bands.first().columns.filter { it.weekend }.size == 2)
    }

    // --- Grid ---

    @Test
    fun todaysGridStartsAnHourBeforeNowWithTheEarlierHoursFolded() {
        val tasks = listOf(
            timed("early", "2026-11-23T06:00:00Z", "2026-11-23T07:00:00Z"),
            timed("done", "2026-11-23T07:00:00Z", "2026-11-23T07:30:00Z", status = TaskStatus.TASK_STATUS_DONE),
            timed("later", "2026-11-23T13:00:00Z", "2026-11-23T14:00:00Z")
        )
        val shown = calendar(DEFAULT_CALENDAR.copy(days = 1), env(tasks))
        assertEquals(10, shown.bands.first().startHour)
        assertEquals("Earlier · 1", shown.earlier?.text)
        assertEquals(23, shown.bands.last().startHour)

        val unfolded = calendar(DEFAULT_CALENDAR.copy(days = 1), env(tasks), WidgetState(0, monday, earlier = true))
        assertEquals(0, unfolded.bands.first().startHour)
        assertNull(unfolded.earlier)
    }

    @Test
    fun aCardAcrossTheStartIsCutThereWithItsOwnTimesAndTheEarlierRowCountsOnlyWhatIsHidden() {
        // Now is 11:00 Berlin: the list starts at 10:00. 9:30-12:15 crosses it, 8:00-9:00 is folded away.
        val tasks = listOf(
            timed("long", "2026-11-23T08:30:00Z", "2026-11-23T11:15:00Z").copy(title = "Long"),
            timed("gone", "2026-11-23T07:00:00Z", "2026-11-23T08:00:00Z")
        )
        val shown = calendar(DEFAULT_CALENDAR.copy(days = 1), env(tasks))
        val first = shown.bands.first()
        assertEquals(10, first.startHour)
        assertEquals(3, first.hours)
        val card = first.columns.single().cards.single()
        assertEquals("long", card.row.taskId)
        assertEquals(0, card.topMin)
        assertEquals(135, card.heightMin)
        assertEquals(9 * 60 + 30, card.startMin)
        assertEquals(12 * 60 + 15, card.endMin)
        assertEquals("9:30 AM–12:15 PM", card.row.time)
        assertEquals(2, card.lines)
        assertEquals("Earlier · 1", shown.earlier?.text)
        assertTrue(shown.bands.flatMap { b -> b.columns.flatMap { it.cards } }.none { it.row.taskId == "gone" })

        val whole = calendar(DEFAULT_CALENDAR.copy(days = 1), env(tasks), WidgetState(0, monday, earlier = true))
        val uncut = whole.bands.flatMap { b -> b.columns.flatMap { it.cards } }.single { it.row.taskId == "long" }
        assertEquals(30, uncut.topMin)
        assertEquals(165, uncut.heightMin)
    }

    @Test
    fun anotherDayStartsAtItsFirstCardOrAtEight() {
        val tasks = listOf(timed("dawn", "2026-11-25T05:30:00Z", "2026-11-25T06:00:00Z"))
        val wednesday = WidgetState(pageOffset = 2, pagedOn = monday)
        assertEquals(6, calendar(DEFAULT_CALENDAR.copy(days = 1), env(tasks), wednesday).bands.first().startHour)
        val thursday = WidgetState(pageOffset = 3, pagedOn = monday)
        val shown = calendar(DEFAULT_CALENDAR.copy(days = 1), env(tasks), thursday)
        assertEquals(8, shown.bands.first().startHour)
        assertEquals("Earlier", shown.earlier?.text)
    }

    @Test
    fun aCardIsPlacedInMinutesOfItsBandWithItsTimeAndTheLinesThatFit() {
        // 14:30-15:30 Berlin.
        val tasks = listOf(timed("call", "2026-11-23T13:30:00Z", "2026-11-23T14:30:00Z"))
        val shown = calendar(DEFAULT_CALENDAR.copy(days = 1), env(tasks))
        val band = shown.bands.single { b -> b.columns.any { it.cards.isNotEmpty() } }
        assertEquals(14, band.startHour)
        assertEquals(2, band.hours)
        val card = band.columns.single().cards.single()
        assertEquals(30, card.topMin)
        assertEquals(60, card.heightMin)
        assertEquals(0f, card.left)
        assertEquals(2, card.lines)
        assertEquals("2:30–3:30 PM", card.row.time)
        assertEquals("2026-11-23", card.dayIso)
        assertEquals(14 * 60 + 30, card.startMin)
        assertEquals(listOf("2 PM", "3 PM"), band.labels)
    }

    @Test
    fun overlappingCardsCascadeAndLaterColumnsDrawOnTop() {
        val tasks = listOf(
            timed("a", "2026-11-23T13:00:00Z", "2026-11-23T15:00:00Z"),
            timed("b", "2026-11-23T13:30:00Z", "2026-11-23T14:00:00Z"),
            timed("c", "2026-11-23T14:00:00Z", "2026-11-23T14:30:00Z")
        )
        val cards = calendar(DEFAULT_CALENDAR.copy(days = 1), env(tasks)).bands
            .flatMap { b -> b.columns.flatMap { it.cards } }
        assertEquals(listOf("a", "b", "c"), cards.map { it.row.taskId })
        assertEquals(listOf(0f, 0.5f, 0.5f), cards.map { it.left })
    }

    @Test
    fun aTwentyFourHourClockLabelsTheGutterAndWidensNothing() {
        val shown = calendar(DEFAULT_CALENDAR.copy(days = 1), env(emptyList(), settings = H24))
        assertEquals("10:00", shown.bands.first().labels.first())
        assertEquals(CalendarModel.GUTTER_24H_DP, shown.gutterDp)
        assertEquals(CalendarModel.GUTTER_12H_DP, calendar(DEFAULT_CALENDAR, env(emptyList())).gutterDp)
    }

    @Test
    fun theGutterWidensWithTheTextSoTheHourLabelsNeverWrap() {
        val large = DEFAULT_CALENDAR.copy(textSize = WidgetTextSize.LARGE)
        val scaled = env(emptyList(), fontScale = 1.3f)
        assertTrue(calendar(large, scaled).gutterDp > CalendarModel.GUTTER_12H_DP)
        assertTrue(calendar(large, scaled).gutterDp > calendar(large, env(emptyList())).gutterDp)
        assertEquals(CalendarModel.GUTTER_24H_DP, calendar(DEFAULT_CALENDAR, env(emptyList(), settings = H24)).gutterDp)
    }

    @Test
    fun theHourHeightIsTheConfigured() {
        assertEquals(68, calendar(DEFAULT_CALENDAR.copy(hourHeight = HourHeight.LARGE), env(emptyList())).hourDp)
    }

    @Test
    fun theNowLineIsInTodaysColumnOfTheBandHoldingNow() {
        val shown = calendar(DEFAULT_CALENDAR.copy(days = 2), env(emptyList(), now = "2026-11-23T10:20:00Z"))
        val band = shown.bands.single { b -> b.columns.any { it.nowMin != null } }
        assertEquals(11, band.startHour)
        assertEquals(20, band.columns[0].nowMin)
        assertNull(band.columns[1].nowMin)
        val tomorrow = calendar(DEFAULT_CALENDAR.copy(days = 1), env(emptyList()), WidgetState(1, monday))
        assertTrue(tomorrow.bands.all { b -> b.columns.all { it.nowMin == null } })
    }

    @Test
    fun closedCardsHideWhenTheConfigHidesThemAndKeepTheirColourOtherwise() {
        val tasks = listOf(
            timed("open", "2026-11-23T13:00:00Z", "2026-11-23T14:00:00Z"),
            timed("done", "2026-11-23T15:00:00Z", "2026-11-23T16:00:00Z", status = TaskStatus.TASK_STATUS_DONE)
        )
        val all = calendar(DEFAULT_CALENDAR.copy(days = 1), env(tasks)).bands.flatMap { b ->
            b.columns.flatMap { it.cards }
        }
        assertEquals(RowMark.DONE, all.single { it.row.taskId == "done" }.row.mark)
        val hidden = calendar(DEFAULT_CALENDAR.copy(days = 1, showCompleted = false), env(tasks))
        assertEquals(listOf("open"), hidden.bands.flatMap { b -> b.columns.flatMap { it.cards } }.map { it.row.taskId })
    }

    @Test
    fun theCardsAreCappedForTheBinderLimit() {
        val tasks = (0 until 200).map { i ->
            timed("t$i", "2026-11-23T12:00:00Z", "2026-11-23T13:00:00Z").copy(id = "t$i", sort_key = "t$i")
        }
        val shown = calendar(DEFAULT_CALENDAR.copy(days = 1), env(tasks))
        assertEquals(WidgetModel.MAX_ROWS, shown.bands.sumOf { b -> b.columns.sumOf { it.cards.size } })
    }

    // --- All-day lanes ---

    @Test
    fun barsSpanTheirShownDaysClippedToTheRange() {
        val tasks = listOf(allDay("trip", "2026-11-22", "2026-11-24"), allDay("rent", "2026-11-25"))
        val lanes = calendar(DEFAULT_CALENDAR.copy(days = 4), env(tasks)).lanes
        val bars = lanes.flatten().filterIsInstance<LaneSlot.Bar>().associateBy { it.row.taskId }
        assertEquals(0, bars.getValue("trip").col)
        assertEquals(2, bars.getValue("trip").span)
        assertEquals(2, bars.getValue("rent").col)
        assertEquals(1, bars.getValue("rent").span)
    }

    @Test
    fun barsThatDoNotFitBecomeAPlusNPerDayInTheLastLane() {
        val tasks = listOf(
            allDay("a", "2026-11-23"),
            allDay("b", "2026-11-23"),
            allDay("c", "2026-11-23"),
            allDay("d", "2026-11-24")
        )
        // A short widget shows one lane.
        val lanes = calendar(DEFAULT_CALENDAR.copy(days = 2), env(tasks, size = WidgetSize(330, 200))).lanes
        assertEquals(1, lanes.size)
        val more = lanes.single().filterIsInstance<LaneSlot.More>().single()
        assertEquals(0, more.col)
        assertEquals(3, more.count)
        assertEquals("+3", more.text)
        assertEquals("2026-11-23", more.dayIso)
        assertEquals(listOf("d"), lanes.single().filterIsInstance<LaneSlot.Bar>().map { it.row.taskId })

        val tall = calendar(DEFAULT_CALENDAR.copy(days = 2), env(tasks, size = WidgetSize(330, 500))).lanes
        assertEquals(3, tall.size)
        assertTrue(tall.flatten().none { it is LaneSlot.More })
    }

    @Test
    fun aLongBarFoldedIntoTheLastLanesPlusNIsCountedOnEveryDayItCoversNotLost() {
        // One lane: the week-long trip takes it; the rent on Wednesday does not fit and folds the trip with it.
        val tasks = listOf(allDay("trip", "2026-11-23", "2026-11-29"), allDay("rent", "2026-11-25"))
        val lane = calendar(DEFAULT_CALENDAR.copy(days = 7), env(tasks, size = WidgetSize(600, 200))).lanes.single()
        assertTrue(lane.none { it is LaneSlot.Bar })
        val more = lane.filterIsInstance<LaneSlot.More>()
        assertEquals((0..6).toList(), more.map { it.col })
        assertEquals(listOf(1, 1, 2, 1, 1, 1, 1), more.map { it.count })
    }

    @Test
    fun noAllDayItemsNoLanes() {
        assertTrue(calendar(DEFAULT_CALENDAR, env(emptyList())).lanes.isEmpty())
    }

    @Test
    fun aTimedTaskOverSeveralDaysIsABarWithItsStart() {
        val tasks = listOf(timed("conf", "2026-11-23T08:00:00Z", "2026-11-24T16:00:00Z"))
        val shown = calendar(DEFAULT_CALENDAR.copy(days = 3), env(tasks))
        val bar = shown.lanes.flatten().filterIsInstance<LaneSlot.Bar>().single()
        assertEquals(2, bar.span)
        assertEquals("9:00 AM", bar.row.time)
        assertTrue(shown.bands.all { b -> b.columns.all { it.cards.isEmpty() } })
    }

    @Test
    fun aDeletedListOrUnknownTaskNeverCrashesTheBuild() {
        val orphan = timed("x", "2026-11-23T12:00:00Z", "2026-11-23T13:00:00Z").copy(list_id = "gone")
        val shown = calendar(DEFAULT_CALENDAR, env(listOf(orphan)))
        assertNotNull(shown.bands.flatMap { b -> b.columns.flatMap { it.cards } }.singleOrNull())
    }
}
