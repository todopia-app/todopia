package com.todopia.feature.appwidget

import com.todopia.ui.theme.DONE_OPACITY
import com.todopia.ui.theme.ListHue
import com.todopia.ui.theme.OCCURRENCE_OPACITY
import com.todopia.ui.theme.Priority
import com.todopia.ui.theme.ThemeId
import com.todopia.ui.theme.WONT_DO_OPACITY
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue
import todopia.sync.v1.TaskStatus
import todopia.sync.v1.UserSettings

class WidgetModelTest {
    private val t1 = timed("t1", "2026-11-23T08:00:00Z", "2026-11-23T09:00:00Z") // 09:00-10:00 Berlin
    private val t2 = timed("t2", "2026-11-23T12:00:00Z", "2026-11-23T13:30:00Z") // 13:00-14:30 Berlin
    private val ad = allDay("ad", "2026-11-23")

    // --- Day ---

    @Test
    fun theDayListsAllDayItemsFirstThenTimedItemsInTimeOrder() {
        val content = day(DEFAULT_DAY, env(listOf(t2, ad, t1)))
        assertEquals(listOf("ad", "t1", "t2"), content.rows.map { it.taskId })
    }

    @Test
    fun timeRangesDropARepeatedMeridiemOnATwelveHourClock() {
        val rows = day(DEFAULT_DAY, env(listOf(t1, t2))).rows
        assertEquals("9:00–10:00 AM", rows[0].time)
        assertEquals("1:00–2:30 PM", rows[1].time)
    }

    @Test
    fun aTwentyFourHourClockShowsPlainRanges() {
        val rows = day(DEFAULT_DAY, env(listOf(t1, t2), settings = H24)).rows
        assertEquals("09:00–10:00", rows[0].time)
        assertEquals("13:00–14:30", rows[1].time)
    }

    @Test
    fun anAllDayRowHasNoTime() {
        assertNull(day(DEFAULT_DAY, env(listOf(ad))).rows.single().time)
    }

    @Test
    fun aRowCarriesItsListsHueAndItsPriority() {
        val blue = task("a", listId = "l").copy(priority = 3)
        val withDate = blue.copy(schedule_kind = ad.schedule_kind, start_date = "2026-11-23", end_date = "2026-11-23")
        val row = day(DEFAULT_DAY, env(listOf(withDate), lists = listOf(list("l", "blue")))).rows.single()
        assertEquals(ListHue.Blue, row.hue)
        assertEquals(Priority.High, row.priority)
    }

    @Test
    fun aTaskWithoutAKnownListIsNeutralAndHasNoPriority() {
        val row = day(DEFAULT_DAY, env(listOf(ad))).rows.single()
        assertEquals(ListHue.Neutral, row.hue)
        assertEquals(Priority.None, row.priority)
    }

    @Test
    fun theDayHeaderNamesTodayAndItsDate() {
        val header = day(DEFAULT_DAY, env(listOf(ad))).header
        assertEquals("Today", header.title)
        assertEquals("Mon 23 Nov", header.subtitle)
        assertEquals("2026-11-23", header.dayIso)
    }

    @Test
    fun aNarrowDayWidgetDropsTheRingAndShortensTheDateSoTheTitleFits() {
        val done = allDay("d", "2026-11-23", status = TaskStatus.TASK_STATUS_DONE)
        val narrow = day(DEFAULT_DAY, env(listOf(ad, done), size = WidgetSize(110, 110))).header
        assertEquals("Today", narrow.title)
        assertEquals("23 Nov", narrow.subtitle)
        assertNull(narrow.ring)
        val wide = day(DEFAULT_DAY, env(listOf(ad, done), size = WidgetSize(250, 110))).header
        assertEquals("Mon 23 Nov", wide.subtitle)
        assertNotNull(wide.ring)
    }

    @Test
    fun aWidgetOfUnknownSizeIsNotCompact() {
        assertEquals("Mon 23 Nov", day(DEFAULT_DAY, env(listOf(ad))).header.subtitle)
    }

    @Test
    fun tomorrowShowsTomorrowsTasks() {
        val tomorrow = allDay("tm", "2026-11-24")
        val content = day(DEFAULT_DAY.copy(dayOffset = DayOffset.TOMORROW), env(listOf(ad, tomorrow)))
        assertEquals("Tomorrow", content.header.title)
        assertEquals("2026-11-24", content.header.dayIso)
        assertEquals(listOf("tm"), content.rows.map { it.taskId })
    }

    @Test
    fun anEmptyDayHasNoRowsAndSaysNothingIsPlanned() {
        val content = day(DEFAULT_DAY, env(emptyList()))
        assertTrue(content.rows.isEmpty())
        assertEquals("Nothing planned", content.empty)
    }

    @Test
    fun doneAndWontDoRowsAreMarkedAndFaded() {
        val done = allDay("d", "2026-11-23", status = TaskStatus.TASK_STATUS_DONE)
        val wont = allDay("w", "2026-11-23", status = TaskStatus.TASK_STATUS_WONT_DO)
        val open = allDay("o", "2026-11-23")
        val rows = day(DEFAULT_DAY, env(listOf(open, done, wont))).rows.associateBy { it.taskId }
        assertEquals(RowMark.OPEN, rows.getValue("o").mark)
        assertEquals(1f, rows.getValue("o").fade)
        assertEquals(RowMark.DONE, rows.getValue("d").mark)
        assertEquals(DONE_OPACITY, rows.getValue("d").fade)
        assertEquals(RowMark.WONT_DO, rows.getValue("w").mark)
        assertEquals(WONT_DO_OPACITY, rows.getValue("w").fade)
    }

    @Test
    fun aTapOnTheBoxAsksForTheOppositeState() {
        val done = allDay("d", "2026-11-23", status = TaskStatus.TASK_STATUS_DONE)
        val wont = allDay("w", "2026-11-23", status = TaskStatus.TASK_STATUS_WONT_DO)
        val rows = day(DEFAULT_DAY, env(listOf(ad, done, wont))).rows.associateBy { it.taskId }
        assertTrue(rows.getValue("ad").toggleTo)
        assertFalse(rows.getValue("d").toggleTo)
        assertFalse(rows.getValue("w").toggleTo)
    }

    @Test
    fun hidingCompletedTasksDropsClosedRowsAndSaysAllDoneWhenNothingIsLeft() {
        val done = allDay("d", "2026-11-23", status = TaskStatus.TASK_STATUS_DONE)
        val wont = allDay("w", "2026-11-23", status = TaskStatus.TASK_STATUS_WONT_DO)
        val config = DEFAULT_DAY.copy(showCompleted = false)
        assertEquals(listOf("ad"), day(config, env(listOf(ad, done, wont))).rows.map { it.taskId })
        val none = day(config, env(listOf(done, wont)))
        assertTrue(none.rows.isEmpty())
        assertEquals("All done", none.empty)
    }

    @Test
    fun aNoteNeverReachesTheWidget() {
        val note = allDay("n", "2026-11-23", status = TaskStatus.TASK_STATUS_NOTE)
        assertTrue(day(DEFAULT_DAY, env(listOf(note))).rows.isEmpty())
    }

    @Test
    fun aBacklogTaskIsNotShown() {
        val backlog = allDay("b", "2026-11-23", status = TaskStatus.TASK_STATUS_BACKLOG)
        assertTrue(day(DEFAULT_DAY, env(listOf(backlog))).rows.isEmpty())
    }

    @Test
    fun aTaskThatCrossesMidnightShowsItsStartOnTheFirstDayOnly() {
        val night = timed("night", "2026-11-23T21:00:00Z", "2026-11-24T05:00:00Z") // 22:00 Mon - 06:00 Tue Berlin
        val e = env(listOf(night))
        assertEquals("10:00 PM", day(DEFAULT_DAY, e).rows.single().time)
        assertNull(day(DEFAULT_DAY.copy(dayOffset = DayOffset.TOMORROW), e).rows.single().time)
    }

    @Test
    fun aBlankTitleReadsUntitledAndTitleCaseCapitalisesEveryWord() {
        val blank = allDay("blank", "2026-11-23").copy(title = "  ")
        assertEquals("Untitled task", day(DEFAULT_DAY, env(listOf(blank))).rows.single().title)
        val words = allDay("w", "2026-11-23").copy(title = "buy oat milk, ASAP")
        val on = env(listOf(words), settings = UserSettings(title_case = true))
        assertEquals("Buy Oat Milk, ASAP", day(DEFAULT_DAY, on).rows.single().title)
        assertEquals("buy oat milk, ASAP", day(DEFAULT_DAY, env(listOf(words))).rows.single().title)
    }

    @Test
    fun theCheckboxIsNamedByWhatATapDoes() {
        val done = allDay("d", "2026-11-23", status = TaskStatus.TASK_STATUS_DONE).copy(title = "Pay rent")
        val open = allDay("o", "2026-11-23").copy(title = "Call Sam")
        val rows = day(DEFAULT_DAY, env(listOf(open, done))).rows.associateBy { it.taskId }
        assertEquals("Complete Call Sam", rows.getValue("o").checkLabel)
        assertEquals("Reopen Pay rent", rows.getValue("d").checkLabel)
    }

    // --- Rings ---

    @Test
    fun theHeaderRingCountsTheDaysDoneAndTotalAndHidesAtZeroDone() {
        val done = allDay("d", "2026-11-23", status = TaskStatus.TASK_STATUS_DONE)
        assertNull(day(DEFAULT_DAY, env(listOf(ad, t1))).header.ring)
        val ring = assertNotNull(day(DEFAULT_DAY, env(listOf(ad, t1, done))).header.ring)
        assertEquals(1, ring.done)
        assertEquals(3, ring.total)
        assertFalse(ring.closed)
    }

    @Test
    fun wontDoCountsInNeitherNumberAndAClosedDayIsClosed() {
        val done = allDay("d", "2026-11-23", status = TaskStatus.TASK_STATUS_DONE)
        val wont = allDay("w", "2026-11-23", status = TaskStatus.TASK_STATUS_WONT_DO)
        val ring = assertNotNull(day(DEFAULT_DAY, env(listOf(done, wont))).header.ring)
        assertEquals(1, ring.total)
        assertTrue(ring.closed)
    }

    @Test
    fun theRingStillCountsRowsThatAreHidden() {
        val done = allDay("d", "2026-11-23", status = TaskStatus.TASK_STATUS_DONE)
        val content = day(DEFAULT_DAY.copy(showCompleted = false), env(listOf(ad, done)))
        assertEquals(1, content.rows.size)
        assertEquals(2, assertNotNull(content.header.ring).total)
    }

    @Test
    fun withDayProgressOnTodayOnlyAnotherDaysRingIsHiddenUntilItIsClosed() {
        val doneTomorrow = allDay("d", "2026-11-24", status = TaskStatus.TASK_STATUS_DONE)
        val openTomorrow = allDay("o", "2026-11-24")
        val config = DEFAULT_DAY.copy(dayOffset = DayOffset.TOMORROW)
        val todayOnly = UserSettings(time_format = H12.time_format, day_progress_today_only = true)
        assertNull(day(config, env(listOf(doneTomorrow, openTomorrow), settings = todayOnly)).header.ring)
        assertNotNull(day(config, env(listOf(doneTomorrow, openTomorrow))).header.ring)
        assertNotNull(day(config, env(listOf(doneTomorrow), settings = todayOnly)).header.ring)
    }

    // --- Occurrences ---

    @Test
    fun aRepeatingTasksCurrentOccurrenceIsARowThatNamesItsDate() {
        val row = day(DEFAULT_DAY, env(listOf(repeatingAllDay("r", "FREQ=DAILY", "2026-11-23")))).rows.single()
        assertEquals("r", row.taskId)
        assertEquals("2026-11-23", row.occurrence)
        assertEquals(1f, row.fade)
    }

    @Test
    fun upcomingOccurrencesAreRowsOfTheirOwnDayFaded() {
        val series = repeatingAllDay("r", "FREQ=DAILY", "2026-11-23")
        val content = days(DEFAULT_DAYS, env(listOf(series)))
        val rows = content.items.filterIsInstance<AgendaItem.Row>().map { it.row }
        assertEquals(listOf("2026-11-23", "2026-11-24", "2026-11-25"), rows.map { it.occurrence })
        assertEquals(listOf(1f, OCCURRENCE_OPACITY, OCCURRENCE_OPACITY), rows.map { it.fade })
        assertEquals(3, rows.map { it.key }.toSet().size)
    }

    // --- Days ---

    @Test
    fun theAgendaNamesTodayTomorrowAndThenTheDate() {
        val titles = days(DEFAULT_DAYS.copy(days = 4), env(emptyList())).items.filterIsInstance<AgendaItem.Day>()
        assertEquals(listOf("Today", "Tomorrow", "Wed 25 Nov", "Thu 26 Nov"), titles.map { it.title })
        assertEquals(listOf("Mon 23 Nov", "Tue 24 Nov", "", ""), titles.map { it.subtitle })
        assertEquals(listOf("2026-11-23", "2026-11-24", "2026-11-25", "2026-11-26"), titles.map { it.dayIso })
    }

    @Test
    fun theAgendaDefaultsToThreeDaysAndKeepsWithinTwoToSeven() {
        assertEquals(3, days(DEFAULT_DAYS, env(emptyList())).items.count { it is AgendaItem.Day })
        assertEquals(7, days(DEFAULT_DAYS.copy(days = 7), env(emptyList())).items.count { it is AgendaItem.Day })
        assertEquals(3, days(DEFAULT_DAYS.copy(days = 1), env(emptyList())).items.count { it is AgendaItem.Day })
        assertEquals(3, days(DEFAULT_DAYS.copy(days = 99), env(emptyList())).items.count { it is AgendaItem.Day })
    }

    @Test
    fun theAgendaPutsEachRowUnderItsDayAndGivesAnEmptyDayItsOwnLine() {
        val tomorrow = allDay("tm", "2026-11-24")
        val items = days(DEFAULT_DAYS, env(listOf(ad, tomorrow))).items
        val shape = items.map {
            when (it) {
                is AgendaItem.Day -> "day ${it.dayIso}"
                is AgendaItem.Row -> "row ${it.row.taskId}"
                is AgendaItem.Empty -> "empty ${it.dayIso}"
            }
        }
        assertEquals(
            listOf("day 2026-11-23", "row ad", "day 2026-11-24", "row tm", "day 2026-11-25", "empty 2026-11-25"),
            shape
        )
        assertEquals("Nothing planned", items.filterIsInstance<AgendaItem.Empty>().single().text)
    }

    @Test
    fun aMultiDayTaskShowsOnEveryDayItCovers() {
        val trip = allDay("trip", "2026-11-23", "2026-11-24")
        val rows = days(DEFAULT_DAYS, env(listOf(trip))).items.filterIsInstance<AgendaItem.Row>()
        assertEquals(2, rows.size)
        assertEquals(2, rows.map { it.row.key }.toSet().size)
    }

    @Test
    fun theAgendaHeaderNamesTheMonthsItSpans() {
        assertEquals("November 2026", days(DEFAULT_DAYS, env(emptyList())).header.title)
        assertEquals(
            "November – December 2026",
            days(DEFAULT_DAYS.copy(days = 7), env(emptyList(), now = "2026-11-28T10:00:00Z")).header.title
        )
    }

    @Test
    fun aWidgetIsAGlanceSoItsRowsAreCapped() {
        val many = (1..WidgetModel.MAX_ROWS + 30).map { allDay("a$it", "2026-11-23") }
        assertEquals(WidgetModel.MAX_ROWS, day(DEFAULT_DAY, env(many)).rows.size)
        val agenda = days(DEFAULT_DAYS, env(many + allDay("late", "2026-11-25"))).items
        assertEquals(WidgetModel.MAX_ROWS, agenda.count { it is AgendaItem.Row })
        // The days past the cap keep their header but never claim to be empty.
        assertEquals(3, agenda.count { it is AgendaItem.Day })
        assertEquals(0, agenda.count { it is AgendaItem.Empty })
    }

    // --- Week ---

    @Test
    fun theWeekHasTheChosenNumberOfColumnsStartingToday() {
        for (n in listOf(3, 5, 7)) {
            val columns = week(DEFAULT_WEEK.copy(days = n), env(emptyList())).columns
            assertEquals(n, columns.size)
            assertEquals("2026-11-23", columns.first().dayIso)
            assertTrue(columns.first().today)
            assertTrue(columns.drop(1).none { it.today })
        }
        assertEquals(5, week(DEFAULT_WEEK, env(emptyList())).columns.size)
    }

    @Test
    fun aColumnNamesItsWeekdayAndDate() {
        val first = week(DEFAULT_WEEK, env(emptyList())).columns.first()
        assertEquals("Mon", first.weekday)
        assertEquals("23", first.number)
    }

    @Test
    fun aChipCarriesTheTimeAndTheTitleOnItsListsHue() {
        val blue = t1.copy(list_id = "l", title = "Stand-up")
        val chip = week(
            DEFAULT_WEEK.copy(days = 3),
            env(listOf(blue), lists = listOf(list("l", "green")))
        ).columns.first().chips.single()
        assertEquals("Stand-up", chip.title)
        assertEquals("9:00 AM", chip.time)
        assertEquals(ListHue.Green, chip.hue)
    }

    @Test
    fun narrowColumnsDropTheMeridiemOfAChipsTime() {
        val chip = week(DEFAULT_WEEK.copy(days = 7), env(listOf(t1))).columns.first().chips.single()
        assertEquals("9:00", chip.time)
    }

    @Test
    fun anAllDayChipHasNoTime() {
        assertNull(week(DEFAULT_WEEK, env(listOf(ad))).columns.first().chips.single().time)
    }

    @Test
    fun aTallWidgetFitsEveryChipAndAShortOneKeepsAtMostWhatFitsAndCountsTheRest() {
        val tasks = (1..8).map { allDay("a$it", "2026-11-23") }
        val tall = week(DEFAULT_WEEK, env(tasks, size = WidgetSize(300, 600))).columns.first()
        assertEquals(8, tall.chips.size)
        assertEquals(0, tall.more)
        assertEquals("", tall.moreText)
        val short = week(DEFAULT_WEEK, env(tasks, size = WidgetSize(300, 110))).columns.first()
        assertTrue(short.chips.size < 8)
        assertEquals(8 - short.chips.size, short.more)
        assertEquals("+${short.more}", short.moreText)
    }

    @Test
    fun aTallerWidgetNeverFitsFewerChips() {
        val tasks = (1..20).map { allDay("a$it", "2026-11-23") }
        val counts = listOf(80, 110, 150, 220, 400).map {
            week(DEFAULT_WEEK, env(tasks, size = WidgetSize(300, it))).columns.first().chips.size
        }
        assertEquals(counts.sorted(), counts)
    }

    @Test
    fun largerTextFitsNoMoreChips() {
        val tasks = (1..20).map { allDay("a$it", "2026-11-23") }
        val e = env(tasks, size = WidgetSize(300, 300))
        val small = week(DEFAULT_WEEK.copy(textSize = WidgetTextSize.SMALL), e).columns.first().chips.size
        val large = week(DEFAULT_WEEK.copy(textSize = WidgetTextSize.LARGE), e).columns.first().chips.size
        assertTrue(small >= large)
    }

    @Test
    fun aWontDoChipIsFadedAndStillMarked() {
        val wont = allDay("w", "2026-11-23", status = TaskStatus.TASK_STATUS_WONT_DO)
        val chip = week(DEFAULT_WEEK, env(listOf(wont))).columns.first().chips.single()
        assertEquals(RowMark.WONT_DO, chip.mark)
        assertEquals(WONT_DO_OPACITY, chip.fade)
    }

    @Test
    fun hidingCompletedTasksDropsTheirChips() {
        val done = allDay("d", "2026-11-23", status = TaskStatus.TASK_STATUS_DONE)
        val config = DEFAULT_WEEK.copy(showCompleted = false)
        assertTrue(week(config, env(listOf(done))).columns.first().chips.isEmpty())
        assertEquals(1, week(DEFAULT_WEEK, env(listOf(done))).columns.first().chips.size)
    }

    // --- Theme ---

    @Test
    fun aWidgetFollowsTheAppsThemeByDefault() {
        val single = env(emptyList(), settings = UserSettings(theme = "paper"))
        assertEquals(ThemeId.Paper, day(DEFAULT_DAY, single).style.theme)
    }

    @Test
    fun matchSystemFollowsTheSystemsSchemeForTheAppsPicks() {
        val settings = UserSettings(theme_light = "mint", theme_dark = "oled")
        assertEquals(ThemeId.Mint, day(DEFAULT_DAY, env(emptyList(), settings = settings)).style.theme)
        assertEquals(
            ThemeId.Oled,
            day(DEFAULT_DAY, env(emptyList(), settings = settings, systemDark = true)).style.theme
        )
    }

    @Test
    fun anUnpickedMatchSystemIsTheDefaultPair() {
        assertEquals(ThemeId.Light, day(DEFAULT_DAY, env(emptyList())).style.theme)
        assertEquals(ThemeId.Dark, day(DEFAULT_DAY, env(emptyList(), systemDark = true)).style.theme)
    }

    @Test
    fun aWidgetsOwnThemeWinsOverTheApps() {
        val e = env(emptyList(), settings = UserSettings(theme = "paper"))
        assertEquals(ThemeId.Forest, day(DEFAULT_DAY.copy(theme = "forest"), e).style.theme)
    }

    @Test
    fun anUnknownOwnThemeFollowsTheAppAgain() {
        val e = env(emptyList(), settings = UserSettings(theme = "paper"))
        assertEquals(ThemeId.Paper, day(DEFAULT_DAY.copy(theme = "no-such-theme"), e).style.theme)
    }

    @Test
    fun theStyleCarriesTheTextSizeAndTheOpacity() {
        val style = day(DEFAULT_DAY.copy(textSize = WidgetTextSize.LARGE, opacity = 40), env(emptyList())).style
        assertEquals(WidgetTextSize.LARGE, style.textSize)
        assertEquals(40, style.opacity)
        assertEquals(0, day(DEFAULT_DAY.copy(opacity = -5), env(emptyList())).style.opacity)
        assertEquals(100, day(DEFAULT_DAY.copy(opacity = 500), env(emptyList())).style.opacity)
    }
}
