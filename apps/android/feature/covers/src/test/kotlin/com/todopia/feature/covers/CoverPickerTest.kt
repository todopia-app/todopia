// The picker through its semantics: a tile sets the target's cover (one command), tells the app the photo for the
// download trigger and closes; Remove cover shows while the command is available.
package com.todopia.feature.covers

import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.todopia.auth.Photo
import com.todopia.model.cover.NONE_COVER
import com.todopia.ui.theme.DopeTheme
import com.todopia.ui.theme.ThemeChoice
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue
import org.junit.Rule
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import todopia.sync.v1.CoverSource
import todopia.sync.v1.List as PbList
import todopia.sync.v1.ListKind
import todopia.sync.v1.Task
import todopia.sync.v1.TaskCover

@RunWith(AndroidJUnit4::class)
@Config(qualifiers = "w360dp-h1600dp-mdpi")
class CoverPickerTest {
    @get:Rule
    val rule = createAndroidComposeRule<ComponentActivity>()

    private val photos = FakePhotos(
        mapOf(
            "" to listOf(listOf(photo(1, "A lake"), photo(2))),
            "Work" to listOf(listOf(photo(1, "A lake"), photo(2)))
        )
    )
    private val chosen = ArrayList<Photo>()
    private var closed = 0

    private fun show(store: Store, target: CoverTarget) {
        rule.setContent {
            DopeTheme(ThemeChoice()) {
                Box(Modifier.fillMaxSize()) {
                    CoverPickerSheet(store.planner, store.runner, target, photos, { chosen.add(it) }, { closed++ })
                }
            }
        }
        rule.waitForIdle()
    }

    private val work = PbList(id = "work", name = "Work", sort_key = "a1", kind = ListKind.LIST_KIND_CUSTOM)

    @Test
    fun aTileSetsTheListsCoverAtTheCentreTellsTheAppAndCloses() {
        val store = Store(listOf(work))
        show(store, CoverTarget.List("work"))
        rule.onNodeWithText("Remove cover").assertDoesNotExist()
        rule.onNodeWithContentDescription("Photo by Author 1: A lake").performClick()
        rule.mainClock.advanceTimeBy(1000)
        rule.waitForIdle()
        val cover = store.lists.getValue("work").cover
        assertEquals(CoverSource.COVER_SOURCE_UNSPLASH, cover?.source)
        assertEquals("p1", cover?.photo_id)
        assertEquals(photo(1).raw, cover?.ref)
        assertEquals(50 to 50, cover?.focus_x to cover?.focus_y)
        assertEquals("Author 1", cover?.author_name)
        assertEquals(listOf(photo(1, "A lake")), chosen)
        assertEquals(1, store.calls.size)
        assertEquals(1, closed)
    }

    @Test
    fun theSearchStartsWithTheTasksTitle() {
        val store =
            Store(listOf(work), listOf(Task(id = "t", list_id = "work", title = "  Walk the dog ", sort_key = "a")))
        show(store, CoverTarget.Task("t"))
        rule.onNodeWithText("Walk the dog").assertExists()
        assertEquals(listOf("Walk the dog" to 1), photos.searches)
    }

    @Test
    fun aLongTitleIsCutAtAWord() {
        assertEquals("Walk the dog", suggestedQuery("Walk\nthe   dog"))
        assertEquals("", suggestedQuery(null))
        val long = "word ".repeat(20)
        val q = suggestedQuery(long)
        assertTrue(q.length <= SUGGESTED_MAX && q.endsWith("word"))
    }

    @Test
    fun aTilesPhotoIsTheTasksOwnCoverAndRemoveUnderAListCoverWritesNone() {
        val listCover = TaskCover(source = CoverSource.COVER_SOURCE_UNSPLASH, ref = "https://images.unsplash.com/l")
        val store = Store(
            listOf(work.copy(cover = listCover)),
            listOf(Task(id = "t", list_id = "work", title = "T", sort_key = "a"))
        )
        show(store, CoverTarget.Task("t"))
        // The list's cover shows on the task: Remove is offered.
        rule.onNodeWithText("Remove cover").performClick()
        rule.mainClock.advanceTimeBy(1000)
        rule.waitForIdle()
        assertEquals(NONE_COVER, store.tasks.getValue("t").cover)
        assertEquals(1, closed)
        assertNull(store.lists.getValue("work").cover?.takeIf { it != listCover })
    }
}
