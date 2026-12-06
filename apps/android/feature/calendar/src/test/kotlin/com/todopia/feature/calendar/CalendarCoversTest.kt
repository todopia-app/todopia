package com.todopia.feature.calendar

import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.todopia.appponents.PlannerSnapshot
import com.todopia.appponents.cover.CoverRef
import com.todopia.model.cover.NONE_COVER
import com.todopia.model.settings.preferences
import com.todopia.model.store.MapPlannerReader
import com.todopia.model.view.CalendarViewKind
import com.todopia.ui.theme.DopeTheme
import com.todopia.ui.theme.ThemeChoice
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import todopia.sync.v1.CoverSource
import todopia.sync.v1.TaskCover

/** List covers spec §4.3 on the calendar: a list's cover on its tasks' cards and bars, a task's own or NONE winning. */
@RunWith(AndroidJUnit4::class)
class CalendarCoversTest {
    @get:Rule
    val rule = createComposeRule()

    private val listRef = "https://images.unsplash.com/photo-list?ixid=l"
    private val ownRef = "https://images.unsplash.com/photo-own?ixid=o"
    private fun cover(ref: String) =
        TaskCover(source = CoverSource.COVER_SOURCE_UNSPLASH, ref = ref, color = "#336699", focus_x = 50, focus_y = 50)

    private lateinit var planner: MutableState<PlannerSnapshot>

    /** The preview week with the Work list's cover; [tasks] overrides tasks by id. */
    private fun snapshot(tasks: Map<String, (todopia.sync.v1.Task) -> todopia.sync.v1.Task>, revision: Long) =
        CalendarPreviewData.snapshot().let { base ->
            val r = base.reader as MapPlannerReader
            val lists = r.lists.mapValues { (id, l) -> if (id == WORK) l.copy(cover = cover(listRef)) else l }
            val changed = r.tasks.mapValues { (id, t) -> tasks[id]?.invoke(t) ?: t }
            val reader = MapPlannerReader(lists = lists, tasks = changed, settings = r.settings, revision = revision)
            PlannerSnapshot(reader, preferences(reader.settings, base.locale), base.zone, base.locale, base.now)
        }

    private fun show(kind: CalendarViewKind, tasks: Map<String, (todopia.sync.v1.Task) -> todopia.sync.v1.Task>) {
        planner = mutableStateOf(snapshot(tasks, 1))
        val initial = CalendarState.initial()
        val state = CalendarState(initial.view.copy(view = kind), null, 8 * 60)
        rule.setContent {
            DopeTheme(ThemeChoice()) {
                CalendarScreen(planner, state, RecordingActions(), Modifier.fillMaxSize())
            }
        }
        rule.waitForIdle()
    }

    /** The card or bar of [title] (its label starts "<title>, <day>"; the checkbox's is "Complete <title>"). */
    private fun item(title: String) = rule.onNodeWithContentDescription("$title, ", substring = true)

    private fun covered(ref: String) = SemanticsMatcher.expectValue(CoverRef, ref)

    private val noCover = SemanticsMatcher.keyNotDefined(CoverRef)

    @Test
    fun aListsCoverShowsOnItsTasksCardsAndATasksOwnOrNoneWins() {
        show(
            CalendarViewKind.DAY,
            mapOf(
                "design-review" to { t -> t.copy(cover = NONE_COVER) },
                "one-on-one" to { t -> t.copy(cover = cover(ownRef)) }
            )
        )
        item("Budget sync").assert(covered(listRef))
        item("Stand-up, Mon 23 Nov").assert(covered(listRef))
        // An upcoming occurrence follows its series.
        item("Stand-up, Tue 24 Nov").assert(covered(listRef))
        item("Design review").assert(noCover)
        item("1:1 with Sam").assert(covered(ownRef))
        // Another list without a cover: a plain card.
        item("Lunch with Ana").assert(noCover)
    }

    @Test
    fun removingATasksCoverUnderAListCoverHidesItAndUsingTheListCoverBringsItBack() {
        show(CalendarViewKind.DAY, emptyMap())
        item("Budget sync").assert(covered(listRef))
        // task.removeCover under a list cover writes NONE.
        planner.value = snapshot(mapOf("budget" to { t -> t.copy(cover = NONE_COVER) }), 2)
        rule.waitForIdle()
        item("Budget sync").assert(noCover)
        // task.useListCover clears the field again.
        planner.value = snapshot(emptyMap(), 3)
        rule.waitForIdle()
        item("Budget sync").assert(covered(listRef))
    }

    @Test
    fun aListsCoverShowsOnItsTasksHeaderBars() {
        show(CalendarViewKind.WEEK, emptyMap())
        item("Team offsite").assert(covered(listRef))
        item("Renew passport").assert(noCover)
    }

    private companion object {
        const val WORK = "list-work"
    }
}
