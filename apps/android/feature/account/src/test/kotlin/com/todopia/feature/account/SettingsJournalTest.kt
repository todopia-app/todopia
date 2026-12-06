package com.todopia.feature.account

import android.content.ClipboardManager
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.todopia.ui.theme.DopeTheme
import com.todopia.ui.theme.ThemeChoice
import java.time.Instant
import java.time.ZoneId
import java.util.Locale
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import org.junit.Rule
import org.junit.runner.RunWith
import org.robolectric.annotation.Config

private const val WAIT_MS = 5_000L

private class FakeJournal(var list: List<JournalEntry>) : ErrorJournal {
    var cleared = 0

    override suspend fun entries(): List<JournalEntry> = list

    override suspend fun clear() {
        cleared++
        list = emptyList()
    }
}

private fun entry(id: String, at: String, crash: Boolean, area: String?, summary: String) = JournalEntry(
    id = id,
    at = Instant.parse(at),
    crash = crash,
    area = area,
    summary = summary,
    text = "todopia error journal\nkind: ${if (crash) "crash" else "failure"}\n\n" +
        "$summary\n\tat com.example.$id(r8-map-id-ab:1)\n"
)

/** Reliability spec §C: Settings → About → Error journal. */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = TALL_WINDOW)
class SettingsJournalTest {
    @get:Rule
    val rule = createComposeRule()

    private val crash = entry("b", "2026-11-23T15:30:00Z", true, null, "java.lang.IllegalArgumentException: clipboard")
    private val failure =
        entry("a", "2026-11-23T09:00:00Z", false, "search.index", "java.util.regex.PatternSyntaxException")
    private var backs = 0

    private fun show(journal: ErrorJournal) {
        rule.setContent {
            DopeTheme(ThemeChoice()) {
                Box(Modifier.fillMaxSize()) {
                    ErrorJournalScreen(journal, { backs++ }, ZoneId.of("UTC"), Locale.US)
                }
            }
        }
    }

    private fun exists(text: String, substring: Boolean = false) =
        rule.onAllNodesWithText(text, substring = substring).fetchSemanticsNodes().isNotEmpty()

    @Test
    fun listsTheEntriesNewestFirstAndExpandsOneToItsReport() {
        show(FakeJournal(listOf(crash, failure)))
        rule.waitUntil(WAIT_MS) { exists("java.lang.IllegalArgumentException: clipboard") }
        val crashTop = rule.onNodeWithText("The app closed", substring = true).fetchSemanticsNode().boundsInRoot.top
        val failureTop = rule.onNodeWithText(
            "Failed: search.index",
            substring = true
        ).fetchSemanticsNode().boundsInRoot.top
        assertTrue(crashTop < failureTop, "newest first")
        assertTrue(!exists("at com.example.b", substring = true), "collapsed: the report is hidden")

        rule.onNodeWithText("The app closed", substring = true).performClick()
        rule.waitForIdle()
        assertTrue(exists("at com.example.b(r8-map-id-ab:1)", substring = true))
        assertTrue(!exists("at com.example.a", substring = true), "only the tapped entry opens")
    }

    @Test
    fun copyAllPutsEveryReportOnTheClipboard() {
        show(FakeJournal(listOf(crash, failure)))
        rule.waitUntil(WAIT_MS) { exists("Copy all") }
        rule.onNodeWithText("Copy all").performClick()
        rule.waitForIdle()
        val clipboard = ApplicationProvider.getApplicationContext<android.content.Context>()
            .getSystemService(ClipboardManager::class.java)
        val copied = clipboard.primaryClip!!.getItemAt(0).text.toString()
        assertEquals(copyText(listOf(crash, failure)), copied)
        assertTrue(copied.indexOf("com.example.b") < copied.indexOf("com.example.a"))
        assertTrue(exists("Copied"))
    }

    @Test
    fun clearEmptiesTheJournal() {
        val journal = FakeJournal(listOf(crash, failure))
        show(journal)
        rule.waitUntil(WAIT_MS) { exists("Clear") }
        rule.onNodeWithText("Clear").performClick()
        rule.waitUntil(WAIT_MS) { exists("No errors recorded on this device.") }
        assertEquals(1, journal.cleared)
        assertTrue(!exists("Copy all"))
    }

    @Test
    fun theArrowGoesBack() {
        show(FakeJournal(emptyList()))
        rule.waitUntil(WAIT_MS) { exists("No errors recorded on this device.") }
        rule.onNodeWithContentDescription("Back").performClick()
        assertEquals(1, backs)
    }
}
