package com.todopia.app.shell

import androidx.compose.runtime.saveable.SaverScope
import com.todopia.feature.account.SettingsPage
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

class ShellNavigationTest {
    @Test
    fun backFromASubtaskOpenedInTheEditorReturnsToItsParent() {
        val nav = ShellNavigation()
        nav.openTask("parent", null)
        nav.openTaskFromEditor("child", null)
        assertTrue(nav.editorCanGoBack)
        assertTrue(nav.back())
        assertEquals(EditorRequest.Existing("parent", null), nav.editor)
        assertFalse(nav.editorCanGoBack)
        assertTrue(nav.back())
        assertNull(nav.editor)
    }

    @Test
    fun theHistoryKeepsEveryStepAndAnOccurrence() {
        val nav = ShellNavigation()
        nav.openTask("a", "2026-11-23")
        nav.openTaskFromEditor("b", null)
        nav.openTaskFromEditor("c", null)
        assertTrue(nav.editorBack())
        assertEquals(EditorRequest.Existing("b", null), nav.editor)
        assertTrue(nav.editorBack())
        assertEquals(EditorRequest.Existing("a", "2026-11-23"), nav.editor)
        assertFalse(nav.editorBack())
    }

    @Test
    fun aTaskOpenedFromOutsideTheEditorStartsAnewAndClosingForgets() {
        val nav = ShellNavigation()
        nav.openTask("a", null)
        nav.openTaskFromEditor("b", null)
        nav.openTask("x", null)
        assertFalse(nav.editorCanGoBack)
        nav.openTaskFromEditor("y", null)
        nav.closeEditor()
        assertFalse(nav.editorCanGoBack)
        assertNull(nav.editor)
    }

    @Test
    fun aDraftIsNotKeptInTheHistory() {
        val nav = ShellNavigation()
        nav.openDraft(null)
        nav.openTaskFromEditor("created", null)
        assertFalse(nav.editorCanGoBack)
    }

    @Test
    fun theTabAndTheOverlaysSurviveARecreationTheEditorDoesNot() {
        // A new app language re-creates the activity while Settings is open (2026-11-25): it stays open.
        val nav = ShellNavigation()
        nav.tab = Tab.Tasks
        nav.open(Overlay.Search)
        nav.open(Overlay.Settings)
        nav.openTask("t", null)
        val saved = with(ShellNavigation.Saver) { SaverScope { true }.save(nav) }
        val back = ShellNavigation.Saver.restore(checkNotNull(saved))!!
        assertEquals(Tab.Tasks, back.tab)
        assertEquals(listOf(Overlay.Search, Overlay.Settings), back.overlays.toList())
        assertNull(back.editor)
    }

    // ---- Settings: the hub and its pages (android settings 2026-12-02) ------------------------------------------------

    @Test
    fun theSettingsPageSurvivesARecreation() {
        // The language row is on Appearance: the re-created activity comes back there.
        val nav = ShellNavigation()
        nav.openSettings()
        nav.settingsPage = SettingsPage.Appearance
        val saved = with(ShellNavigation.Saver) { SaverScope { true }.save(nav) }
        val back = ShellNavigation.Saver.restore(checkNotNull(saved))!!
        assertEquals(SettingsPage.Appearance, back.settingsPage)
        assertEquals(listOf(Overlay.Settings), back.overlays.toList())
        val atHub = ShellNavigation.Saver.restore(
            checkNotNull(
                with(ShellNavigation.Saver) {
                    SaverScope { true }.save(ShellNavigation())
                }
            )
        )!!
        assertNull(atHub.settingsPage)
    }

    @Test
    fun backOnASettingsPageReturnsToTheHubThenCloses() {
        val nav = ShellNavigation()
        nav.openSettings()
        nav.settingsPage = SettingsPage.Calendar
        assertTrue(nav.back())
        assertNull(nav.settingsPage)
        assertEquals(listOf(Overlay.Settings), nav.overlays.toList())
        assertTrue(nav.back())
        assertTrue(nav.overlays.isEmpty())
        assertFalse(nav.back())
    }

    @Test
    fun openSettingsStartsAtTheHub() {
        val nav = ShellNavigation()
        nav.openSettings()
        nav.settingsPage = SettingsPage.Tasks
        nav.closeSettings()
        nav.openSettings()
        assertNull(nav.settingsPage)
        assertEquals(listOf(Overlay.Settings), nav.overlays.toList())
    }

    @Test
    fun backFromTheJournalReturnsToTheSamePage() {
        val nav = ShellNavigation()
        nav.openSettings()
        nav.settingsPage = SettingsPage.About
        nav.open(Overlay.Journal)
        assertTrue(nav.back())
        assertEquals(listOf(Overlay.Settings), nav.overlays.toList())
        assertEquals(SettingsPage.About, nav.settingsPage)
    }

    @Test
    fun closeSettingsDropsWhatItOpenedAndKeepsWhatWasUnder() {
        val nav = ShellNavigation()
        nav.open(Overlay.Search)
        nav.openSettings()
        nav.settingsPage = SettingsPage.About
        nav.open(Overlay.Journal)
        nav.closeSettings()
        assertEquals(listOf(Overlay.Search), nav.overlays.toList())
        assertNull(nav.settingsPage)
    }
}
