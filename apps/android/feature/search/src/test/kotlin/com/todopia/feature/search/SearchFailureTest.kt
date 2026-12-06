package com.todopia.feature.search

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.todopia.core.Faults
import com.todopia.model.search.SearchIndex
import com.todopia.ui.theme.DopeTheme
import com.todopia.ui.theme.ThemeChoice
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.atomic.AtomicInteger
import java.util.regex.PatternSyntaxException
import kotlin.test.AfterTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertIs
import kotlin.test.assertTrue
import kotlinx.coroutines.Dispatchers
import org.junit.Rule
import org.junit.runner.RunWith
import org.robolectric.annotation.Config

private const val WAIT_MS = 5_000L

/** Reliability spec §B: an index that throws degrades the screen, it does not end the app. */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = "w360dp-h2000dp-mdpi")
class SearchFailureTest {
    @get:Rule
    val rule = createComposeRule()

    private val reported = CopyOnWriteArrayList<Pair<String, Throwable>>()

    @AfterTest
    fun after() = Faults.reset()

    private fun exists(text: String) = rule.onAllNodesWithText(text).fetchSemanticsNodes().isNotEmpty()

    @Test
    fun anIndexBuildThatThrowsShowsSearchUnavailableAndTryAgainBuildsItAfresh() {
        Faults.install { area, e -> reported += area to e }
        val builds = AtomicInteger(0)
        // The first build fails as ICU refused the JVM's `(?U)` flag on the owner's phone; the next one works.
        val engine = SearchEngine(Dispatchers.Default.limitedParallelism(1)) { reader ->
            if (builds.getAndIncrement() == 0) throw PatternSyntaxException("(?U)", "\\w+", 0)
            SearchIndex.build(reader)
        }
        val store = SearchStore()
        rule.setContent {
            DopeTheme(ThemeChoice()) {
                Box(Modifier.fillMaxSize()) { SearchScreen(store.state, store.runner, NoSearchActions, engine) }
            }
        }
        rule.waitUntil(WAIT_MS) { exists("Search is unavailable right now") }
        assertEquals(SEARCH_AREA, reported.single().first)
        assertIs<PatternSyntaxException>(reported.single().second)
        // The field still takes text; nothing is asked of the broken index.
        rule.onNodeWithContentDescription("Search").performTextInput("milk")
        rule.waitForIdle()
        assertTrue(!exists("Buy milk"))

        rule.onNodeWithText("Try again").performClick()
        rule.waitUntil(WAIT_MS) { exists("Buy milk") }
        assertTrue(!exists("Search is unavailable right now"))
        assertEquals(2, builds.get())
    }
}
