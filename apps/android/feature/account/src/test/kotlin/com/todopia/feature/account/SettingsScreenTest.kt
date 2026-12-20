package com.todopia.feature.account

import android.content.Context
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.SemanticsNodeInteraction
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.click
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isDialog
import androidx.compose.ui.test.isPopup
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onAllNodesWithContentDescription
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.dp
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.todopia.model.settings.AppIconChoice
import com.todopia.ui.sound.CompletionSoundChoice as UiSound
import com.todopia.ui.theme.DopeTheme
import com.todopia.ui.theme.ThemeChoice
import com.todopia.ui.theme.ThemeId
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import org.junit.Rule
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import todopia.sync.v1.CompletionSound
import todopia.sync.v1.Reminder
import todopia.sync.v1.TimeFormat
import todopia.sync.v1.UserSettings

private const val WAIT_MS = 5_000L

private class RecordingSettingsActions : SettingsActions {
    val calls = mutableListOf<String>()
    var pending = 0

    override fun back() {
        calls += "back"
    }

    override fun requestAddTile() {
        calls += "requestAddTile"
    }

    override fun setCaptureNotification(enabled: Boolean) {
        calls += "setCaptureNotification:$enabled"
    }

    override fun setCaptureWithoutUnlocking(enabled: Boolean) {
        calls += "setCaptureWithoutUnlocking:$enabled"
    }

    override fun requestExactAlarms() {
        calls += "requestExactAlarms"
    }

    override fun requestNotifications() {
        calls += "requestNotifications"
    }

    override fun pendingChanges(): Int = pending

    override fun openErrorJournal() {
        calls += "openErrorJournal"
    }

    override fun openPage(context: Context, url: String) {
        calls += "openPage:$url"
    }

    override fun setLanguage(tag: String) {
        calls += "setLanguage:$tag"
    }

    override fun setLauncherIcon(style: AppIconChoice) {
        calls += "setLauncherIcon:$style"
    }
}

@RunWith(AndroidJUnit4::class)
@Config(qualifiers = "w400dp-h6000dp")
class SettingsScreenTest : AccountFixture() {
    @get:Rule
    val rule = createComposeRule()

    private val actions = RecordingSettingsActions()
    private val previews = mutableListOf<UiSound>()
    private lateinit var controller: AccountController

    /** The page shown (the shell's state, hoisted here) and every page the screen asked for. */
    private var page by mutableStateOf<SettingsPage?>(null)
    private val pages = mutableListOf<SettingsPage?>()

    private fun show(
        store: SettingsStore = SettingsStore(),
        device: SettingsDevice = SettingsDevice(version = "1.2.3"),
        signedIn: Boolean = true,
        at: SettingsPage? = null,
        backOnHub: Boolean = true,
        under: () -> Unit = {}
    ): SettingsStore {
        page = at
        if (signedIn) {
            sessions.account = storedAccount
            stores.ownerId = "u1"
        }
        server.route("GET", "me", 200, meJson(token = null))
        controller = controller().also { it.start() }
        rule.setContent {
            DopeTheme(ThemeChoice()) {
                Box(Modifier.fillMaxSize()) {
                    // The screen the shell keeps composed under the overlay (the calendar's top bar).
                    Box(Modifier.fillMaxSize().clickable(onClick = under))
                    SettingsBody(
                        store.state,
                        store.runner,
                        controller,
                        actions,
                        device,
                        { previews += it },
                        page = page,
                        onPage = {
                            pages += it
                            page = it
                        },
                        showBackOnHub = backOnHub
                    )
                }
            }
        }
        if (signedIn) rule.waitUntil(WAIT_MS) { controller.state.value is AccountState.SignedIn }
        rule.waitForIdle()
        return store
    }

    private fun exists(text: String) = rule.onAllNodesWithText(text).fetchSemanticsNodes().isNotEmpty()

    private fun node(text: String): SemanticsNodeInteraction = rule.onNodeWithText(text).performScrollTo()

    private fun click(text: String) {
        node(text).performClick()
        rule.waitForIdle()
    }

    private fun clickDescribed(description: String) {
        rule.onNodeWithContentDescription(description).performScrollTo().performClick()
        rule.waitForIdle()
    }

    private fun inMenu(text: String) = rule.onNode(hasText(text) and hasAnyAncestor(isPopup()))

    private fun chooseFromMenu(trigger: String, option: String) {
        clickDescribed(trigger)
        inMenu(option).performClick()
        rule.waitForIdle()
    }

    private fun switchOf(label: String) = rule.onNode(
        SemanticsMatcher.expectValue(SemanticsProperties.Role, androidx.compose.ui.semantics.Role.Switch) and
            hasText(label)
    ).performScrollTo()

    // The page.

    private fun described(description: String) =
        rule.onAllNodesWithContentDescription(description).fetchSemanticsNodes().isNotEmpty()

    @Test
    fun theHubListsTheSectionsWithTheirValues() {
        show(SettingsStore(UserSettings(id = "s1", user_id = "u1", theme = "mint")))
        for (name in listOf("Calendar", "Tasks", "Reminders", "Lock screen and widgets")) {
            assertTrue(described(name), name)
        }
        assertTrue(described("Appearance, Mint"))
        assertTrue(described("Account, a@b.co"))
        assertTrue(described("About, 1.2.3"))
        assertTrue(!exists("Week starts on")) // no page's rows on the hub
    }

    @Test
    fun underMatchSystemTheHubSaysSo() {
        show()
        assertTrue(described("Appearance, Match system"))
    }

    @Test
    fun theRemindersRowSaysOffWhileNotificationsAreNotAllowed() {
        show(device = SettingsDevice(reminders = ReminderPermissions(notifications = PermissionState.NOT_GRANTED)))
        assertTrue(described("Reminders, Off"))
    }

    @Test
    fun aRowOpensItsPageAndBackReturnsToTheHub() {
        show()
        clickDescribed("Calendar")
        assertEquals(listOf<SettingsPage?>(SettingsPage.Calendar), pages)
        assertTrue(exists("Week starts on"))
        rule.onNodeWithContentDescription("Back").performClick()
        rule.waitForIdle()
        assertEquals(listOf(SettingsPage.Calendar, null), pages)
        assertTrue(described("Appearance, Match system"))
        assertTrue(actions.calls.isEmpty()) // a page's back stays in settings
    }

    @Test
    fun onAPageTheTitleIsThePagesName() {
        show(at = SettingsPage.LockScreen)
        assertTrue(exists("Lock screen and widgets"))
        assertTrue(!exists("Settings"))
    }

    @Test
    fun anAccountPageLeftBySigningOutShowsTheHub() {
        show(signedIn = false, at = SettingsPage.Account)
        rule.waitUntil(WAIT_MS) { controller.state.value is AccountState.SignedOut }
        rule.waitForIdle()
        assertTrue(!exists("Sign out"))
        assertTrue(described("Calendar"))
    }

    @Test
    fun aboutOpensTheErrorJournal() {
        show(at = SettingsPage.About)
        click("Error journal")
        assertEquals(listOf("openErrorJournal"), actions.calls)
    }

    @Test
    fun aboutOpensThePrivacyPolicyAndTheTerms() {
        show(at = SettingsPage.About)
        click("Privacy policy")
        click("Terms of service")
        assertEquals(
            listOf("openPage:https://todopia.app/privacy", "openPage:https://todopia.app/terms"),
            actions.calls
        )
    }

    @Test
    fun aboutOpensTheAiAssistantsPage() {
        show(at = SettingsPage.About)
        click("AI assistants")
        assertEquals(listOf("openPage:https://todopia.app/ai"), actions.calls)
    }

    @Test
    fun theAccountGroupHostsTheAccountSection() {
        show(at = SettingsPage.Account)
        node("Sign out").assertExists()
        node("Delete account").assertExists()
        node("a@b.co").assertExists()
    }

    @Test
    fun signedOutThereIsNoAccountGroup() {
        show(signedIn = false)
        rule.waitUntil(WAIT_MS) { controller.state.value is AccountState.SignedOut }
        rule.waitForIdle()
        assertTrue(!exists("Sign out"))
        assertTrue(
            !described("Account") && !rule.onAllNodesWithContentDescription("Account", substring = true)
                .fetchSemanticsNodes().any()
        )
    }

    @Test
    fun signOutAsksFirstWhenTheAppReportsUnsyncedChanges() {
        actions.pending = 2
        show(at = SettingsPage.Account)
        click("Sign out")
        rule.waitUntil(WAIT_MS) { exists("Sign out anyway") }
    }

    @Test
    fun theBackArrowLeaves() {
        show()
        rule.onNodeWithContentDescription("Back").performClick()
        assertEquals(listOf("back"), actions.calls)
    }

    @Test
    fun aTapOnTheTitleBarsEmptyPartStaysInSettings() {
        // 2026-12-02 review: a tap beside "Settings" reached the calendar's Search under the overlay.
        var underneath = 0
        show(backOnHub = false, under = { underneath++ })
        rule.onRoot().performTouchInput { click(Offset(width - 10f, 28.dp.toPx())) }
        rule.onRoot().performTouchInput { click(Offset(width / 2f, height - 10f)) } // below the hub's card
        rule.waitForIdle()
        assertEquals(0, underneath)
    }

    @Test
    fun withoutBackOnTheHubThereIsNoArrowButAPageHasOne() {
        show(backOnHub = false)
        assertTrue(!described("Back"))
        clickDescribed("About, 1.2.3")
        assertTrue(described("Back"))
    }

    // Appearance.

    @Test
    fun everyThemeHasATileAndMatchSystemMarksTheDefaults() {
        show(at = SettingsPage.Appearance)
        for (t in ThemeId.entries) assertTrue(exists(t.title), t.title)
        rule.onNode(hasText("Light") and hasClickAction()).performScrollTo().assertIsSelected()
        rule.onNode(hasText("Dark") and hasClickAction()).performScrollTo().assertIsSelected()
        node("Paper").assert(
            SemanticsMatcher.keyNotDefined(SemanticsProperties.Selected).or(
                SemanticsMatcher.expectValue(SemanticsProperties.Selected, false)
            )
        )
    }

    @Test
    fun matchSystemTilesPickTheLightAndTheDarkTheme() {
        val store = show(at = SettingsPage.Appearance)
        click("Paper")
        click("Midnight")
        assertEquals("paper", store.row?.theme_light)
        assertEquals("midnight", store.row?.theme_dark)
        assertEquals("", store.row?.theme)
        node("Paper").assertIsSelected()
        node("Midnight").assertIsSelected()
    }

    @Test
    fun singleThemeKeepsWhatIsOnScreenThenAnyTileChoosesIt() {
        val store =
            show(
                SettingsStore(UserSettings(id = "s1", user_id = "u1", theme_light = "paper")),
                at = SettingsPage.Appearance
            )
        click("Single theme")
        assertEquals("paper", store.row?.theme)
        click("Mint")
        assertEquals("mint", store.row?.theme)
        node("Mint").assertIsSelected()
        click("Match system")
        assertEquals("", store.row?.theme)
        assertEquals("paper", store.row?.theme_light)
    }

    @Test
    fun aMatchSystemPickOnASingleThemeSwitchesToMatchSystem() {
        val store =
            show(SettingsStore(UserSettings(id = "s1", user_id = "u1", theme = "mint")), at = SettingsPage.Appearance)
        click("Match system")
        assertEquals("", store.row?.theme)
    }

    private val sakura = SettingsStore(UserSettings(id = "s1", user_id = "u1", theme = "blossom"))

    private fun inDialog(text: String) = rule.onNode(hasText(text) and hasAnyAncestor(isDialog()))

    private fun clickInDialog(text: String) {
        inDialog(text).performClick()
        rule.waitForIdle()
    }

    private fun asked() = rule.onAllNodes(isDialog()).fetchSemanticsNodes().isNotEmpty()

    private fun showIcons(launcher: LauncherIconState, art: AppIconArt = AppIconArt.None) = show(
        sakura,
        SettingsDevice(version = "1.2.3", appIcons = art, launcherIcon = launcher),
        at = SettingsPage.Appearance
    )

    @Test
    fun theAppIconTilesShowTheChosenThemesIconInEachStyleOverTheDeviceChoice() {
        val asked = mutableSetOf<String>()
        val art = AppIconArt { name ->
            asked += name
            0
        }
        val store = showIcons(LauncherIconState(applied = "standard"), art)
        assertEquals(setOf("plastic-sakura", "real-sakura", "standard"), asked)
        node("Standard").assertIsSelected() // the device's default, whatever the synced row says (Plastic)
        click("Standard") // the current one changes nothing
        assertTrue(actions.calls.isEmpty())
        assertTrue(store.sent.isEmpty())
    }

    @Test
    fun underMatchSystemTheAppIconTilesShowTheLightPicksIcon() {
        val asked = mutableSetOf<String>()
        val art = AppIconArt { name ->
            asked += name
            0
        }
        show(
            SettingsStore(UserSettings(id = "s1", user_id = "u1", theme_light = "paper", theme_dark = "midnight")),
            SettingsDevice(version = "1.2.3", appIcons = art),
            at = SettingsPage.Appearance
        )
        assertEquals(setOf("plastic-paper", "real-paper", "standard"), asked)
    }

    @Test
    fun aStyleThatKeepsTheLauncherEntryAsksNothingAndNeverWritesTheSyncedRow() {
        val store = showIcons(LauncherIconState(style = AppIconChoice.PLASTIC, applied = "standard"))
        node("Minimal").assertIsSelected()
        click("Standard")
        assertEquals(listOf("setLauncherIcon:STANDARD"), actions.calls)
        assertTrue(!asked())
        assertTrue(store.sent.isEmpty())
    }

    @Test
    fun aChangeAsksFirstAndChangeSavesTheChoice() {
        val store = showIcons(LauncherIconState(applied = "standard"))
        click("Realistic")
        inDialog("Change the app icon?").assertExists()
        rule.onNode(hasText("Some launchers remove Todopia", substring = true) and hasAnyAncestor(isDialog()))
            .assertExists()
        rule.onNode(hasText("add it back from All apps.", substring = true) and hasAnyAncestor(isDialog()))
            .assertExists()
        assertTrue(
            rule.onAllNodes(
                SemanticsMatcher.expectValue(SemanticsProperties.Role, androidx.compose.ui.semantics.Role.Switch) and
                    hasAnyAncestor(isDialog())
            ).fetchSemanticsNodes().isEmpty()
        )
        assertTrue(actions.calls.isEmpty())
        clickInDialog("Change")
        assertEquals(listOf("setLauncherIcon:REALISTIC"), actions.calls)
        assertTrue(!asked())
        assertTrue(store.sent.isEmpty())
    }

    @Test
    fun cancelChangesNothing() {
        val store = showIcons(LauncherIconState(applied = "standard"))
        click("Realistic")
        clickInDialog("Cancel")
        assertTrue(actions.calls.isEmpty())
        assertTrue(!asked())
        node("Standard").assertIsSelected()
        assertTrue(store.sent.isEmpty())
    }

    // Calendar.

    @Test
    fun weekStartRunsTheCommandFromItsMenu() {
        val store = show(at = SettingsPage.Calendar)
        chooseFromMenu("Week starts on: Locale default", "Monday")
        assertEquals(1, store.row?.week_start)
        chooseFromMenu("Week starts on: Monday", "Locale default")
        assertEquals(0, store.row?.week_start)
    }

    @Test
    fun timeFormatDefaultDurationWeekendsAndDayProgressRunTheirCommands() {
        val store = show(at = SettingsPage.Calendar)
        // UNSPECIFIED reads as 24-hour, and there is no Locale default (owner 2026-12-15).
        node("24-hour").assertIsSelected()
        val radio =
            SemanticsMatcher.expectValue(SemanticsProperties.Role, androidx.compose.ui.semantics.Role.RadioButton)
        assertTrue(rule.onAllNodes(radio and hasText("Locale default")).fetchSemanticsNodes().isEmpty())
        click("12-hour")
        assertEquals(TimeFormat.TIME_FORMAT_H12, store.row?.time_format)
        click("24-hour")
        assertEquals(TimeFormat.TIME_FORMAT_H24, store.row?.time_format)
        chooseFromMenu("Default duration: 1 h", "45 min")
        assertEquals(45, store.row?.default_duration_min)
        switchOf("Highlight weekends").assertIsOff().performClick()
        assertEquals(true, store.row?.highlight_weekends)
        rule.waitForIdle()
        switchOf("Highlight weekends").assertIsOn()
        click("Today only")
        assertEquals(true, store.row?.day_progress_today_only)
        click("Every day")
        assertEquals(false, store.row?.day_progress_today_only)
    }

    @Test
    fun hideNightHoursAndItsRangeRunTheirCommands() {
        val store = show(at = SettingsPage.Calendar)
        switchOf("Hide night hours").assertIsOff().performClick()
        assertEquals(true, store.row?.night_hidden)
        rule.waitForIdle()
        switchOf("Hide night hours").assertIsOn()
        // The row has no range yet: it shows the default 23:00–07:00 (on the default 24-hour clock).
        chooseFromMenu("From: 23:00", "01:00")
        assertEquals(60 to 420, store.row?.night_start_min to store.row?.night_end_min)
        clickDescribed("To: 07:00")
        inMenu("08:00").performScrollTo().performClick()
        rule.waitForIdle()
        assertEquals(60 to 480, store.row?.night_start_min to store.row?.night_end_min)
        assertTrue(exists("A night is 1 to 18 hours; a time outside that moves the other end and keeps the length"))
    }

    @Test
    fun aTimeThatBreaksTheRuleMovesTheOtherEndSoAnyRangeIsReachableFromEitherField() {
        // 23:00–07:00 → 09:00–13:00: From first (09:00–07:00 is 22 h: To moves to keep 8 h, 17:00), then To.
        val store =
            show(
                SettingsStore(UserSettings(id = "s1", user_id = "u1", night_start_min = 1380, night_end_min = 420)),
                at = SettingsPage.Calendar
            )
        clickDescribed("From: 23:00")
        inMenu("09:00").performScrollTo().assertTextContains("→ 17:00").performClick()
        rule.waitForIdle()
        assertEquals(540 to 1020, store.row?.night_start_min to store.row?.night_end_min)
        clickDescribed("To: 17:00")
        inMenu("13:00").performScrollTo().performClick()
        rule.waitForIdle()
        assertEquals(540 to 780, store.row?.night_start_min to store.row?.night_end_min)
    }

    @Test
    fun theRangeRulesTwoHelpersKeepTheLengthWhereTheRuleBreaks() {
        val n = com.todopia.model.view.Night(true, 1380, 420)
        assertEquals(com.todopia.appmands.NightHours(540, 1020), nightWithStart(n, 540))
        assertEquals(com.todopia.appmands.NightHours(1380, 780), nightWithEnd(n, 780))
        // To first: 23:00–13:00 (14 h) is kept, then From 09:00 with it.
        assertEquals(
            com.todopia.appmands.NightHours(540, 780),
            nightWithStart(com.todopia.model.view.Night(true, 1380, 780), 540)
        )
        // 01:30 as the end of 01:00–08:00 is half an hour: the start moves to keep 7 h.
        assertEquals(
            com.todopia.appmands.NightHours(1110, 90),
            nightWithEnd(com.todopia.model.view.Night(true, 60, 480), 90)
        )
    }

    // Tasks.

    @Test
    fun theTaskSwitchesRunTheirCommands() {
        val store = show(at = SettingsPage.Tasks)
        switchOf("Hide completed tasks").performClick()
        assertEquals(true, store.row?.hide_completed)
        switchOf("Hide notes").performClick()
        assertEquals(true, store.row?.hide_notes)
        switchOf("Hide completed subtasks").performClick()
        assertEquals(true, store.row?.hide_completed_subtasks)
        switchOf("Title case").performClick()
        assertEquals(true, store.row?.title_case)
        rule.waitForIdle()
        switchOf("Hide notes").assertIsOn()
        switchOf("Hide notes").performClick()
        assertEquals(false, store.row?.hide_notes)
    }

    // Completion.

    @Test
    fun choosingASoundSavesItAndPlaysIt() {
        val store = show(at = SettingsPage.Tasks)
        click("Glass")
        assertEquals(CompletionSound.COMPLETION_SOUND_GLASS, store.row?.completion_sound)
        assertEquals(listOf(UiSound.Glass), previews)
        click("Glass") // the current one plays again and changes nothing
        assertEquals(listOf(UiSound.Glass, UiSound.Glass), previews)
        assertEquals(1, store.sent.size)
        click("Off")
        assertEquals(CompletionSound.COMPLETION_SOUND_OFF, store.row?.completion_sound)
        assertEquals(2, previews.size)
    }

    @Test
    fun celebrationsRunTheirCommand() {
        val store = show(at = SettingsPage.Tasks)
        switchOf("Celebrations").assertIsOn().performClick()
        assertEquals(true, store.row?.celebrations_off)
    }

    // Reminders.

    @Test
    fun weeklyReportEmailRunsItsCommandAndIsOnByDefault() {
        val store = show(at = SettingsPage.Reminders)
        switchOf("Weekly report e-mail").assertIsOn().performClick()
        assertEquals(true, store.row?.weekly_report_off)
        switchOf("Weekly report e-mail").assertIsOff().performClick()
        assertEquals(false, store.row?.weekly_report_off)
    }

    @Test
    fun defaultRemindersAreAddedFromThePresetsAndRemoved() {
        val store = show(at = SettingsPage.Reminders)
        chooseFromMenu("Add reminder to Default reminders: timed tasks", "At start")
        assertEquals(listOf(Reminder(before_min = 0)), store.row?.default_reminders_timed)
        chooseFromMenu("Add reminder to Default reminders: timed tasks", "1 h before")
        assertEquals(listOf(60, 0), store.row?.default_reminders_timed?.map { it.before_min })
        clickDescribed("Remove At start")
        assertEquals(listOf(60), store.row?.default_reminders_timed?.map { it.before_min })
        assertTrue(store.sent.none { it.entity != todopia.sync.v1.EntityKind.ENTITY_KIND_USER_SETTINGS })
        assertTrue(!store.runner.canUndo.value)
    }

    @Test
    fun allDayDefaultsHaveTheirOwnPresets() {
        val store = show(at = SettingsPage.Reminders)
        chooseFromMenu("Add reminder to Default reminders: all-day tasks", "On the day · 09:00")
        assertEquals(1, store.row?.default_reminders_all_day?.size)
        assertEquals(540, store.row?.default_reminders_all_day?.single()?.day?.minute)
    }

    @Test
    fun addingADefaultAsksForNotificationsWhenTheyAreOff() {
        val device = SettingsDevice(reminders = ReminderPermissions(notifications = PermissionState.NOT_GRANTED))
        show(device = device, at = SettingsPage.Reminders)
        chooseFromMenu("Add reminder to Default reminders: timed tasks", "At start")
        assertEquals(listOf("requestNotifications"), actions.calls)
    }

    @Test
    fun theAllDayZoneIsUsedFromTheDevice() {
        val store = show(at = SettingsPage.Reminders)
        click("Use Europe/Berlin")
        assertEquals("Europe/Berlin", store.row?.timezone)
        rule.waitForIdle()
        assertTrue(!exists("Use Europe/Berlin"))
    }

    @Test
    fun theAllowRowsCallTheAppAndGrantedOnesShowTheirState() {
        val device = SettingsDevice(
            reminders = ReminderPermissions(PermissionState.NOT_GRANTED, PermissionState.NOT_GRANTED)
        )
        show(device = device, at = SettingsPage.Reminders)
        clickDescribed("Notifications")
        clickDescribed("Exact alarms")
        assertEquals(listOf("requestNotifications", "requestExactAlarms"), actions.calls)
    }

    @Test
    fun grantedAndNotNeededPermissionsShowAsText() {
        show(
            device = SettingsDevice(
                reminders = ReminderPermissions(PermissionState.GRANTED, PermissionState.NOT_NEEDED)
            ),
            at = SettingsPage.Reminders
        )
        assertTrue(exists("Allowed"))
        assertTrue(exists("Not needed"))
        assertTrue(rule.onAllNodesWithText("Allow").fetchSemanticsNodes().isEmpty())
    }

    // Lock screen and widgets.

    @Test
    fun theCaptureRowsCallTheApp() {
        show(
            device = SettingsDevice(capture = CaptureSettingsState(notification = false, withoutUnlocking = true)),
            at = SettingsPage.LockScreen
        )
        clickDescribed("Add the New task tile")
        switchOf("Ongoing New task notification").assertIsOff().performClick()
        switchOf("Capture without unlocking").assertIsOn().performClick()
        assertEquals(
            listOf("requestAddTile", "setCaptureNotification:true", "setCaptureWithoutUnlocking:false"),
            actions.calls
        )
    }

    @Test
    fun theTileRowIsHiddenWhereThePlatformCannotAddIt() {
        show(
            device = SettingsDevice(capture = CaptureSettingsState(addTileAvailable = false)),
            at = SettingsPage.LockScreen
        )
        assertTrue(!exists("Add the New task tile"))
        assertTrue(exists("Capture without unlocking"))
    }

    // Language (owner 2026-11-25).

    @Test
    fun theLanguageIsTheSystemsOrOneTheAppShipsNamedInItself() {
        show(
            device = SettingsDevice(language = LanguageState(available = true, languages = listOf("en", "ru"))),
            at = SettingsPage.Appearance
        )
        chooseFromMenu("App language: System", "Русский")
        assertEquals(listOf("setLanguage:ru"), actions.calls)
    }

    @Test
    fun theChosenLanguageShowsAndTheSystemsCanBeChosenBack() {
        show(
            device = SettingsDevice(language = LanguageState(true, current = "ru", languages = listOf("en", "ru"))),
            at = SettingsPage.Appearance
        )
        chooseFromMenu("App language: Русский", "System")
        assertEquals(listOf("setLanguage:"), actions.calls)
    }

    @Test
    fun theLanguageGroupIsHiddenWhereThePlatformHasNoAppLanguage() {
        show(
            device = SettingsDevice(language = LanguageState(available = false, languages = listOf("en", "ru"))),
            at = SettingsPage.Appearance
        )
        assertTrue(!exists("App language"))
    }

    // Before the settings row arrives.

    @Test
    fun withoutTheRowTheControlsAreDisabledAndTheScreenSaysSo() {
        show(SettingsStore(initial = null), at = SettingsPage.Tasks)
        assertTrue(exists("Your preferences are still loading."))
        switchOf("Title case").assertIsNotEnabled()
        rule.onAllNodes(hasText("24-hour") and hasClickAction()).fetchSemanticsNodes()
    }
}
