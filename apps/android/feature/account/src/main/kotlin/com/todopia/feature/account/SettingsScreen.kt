// Port of web/src/lib/features/account/SettingsScreen.svelte as a phone screen (spec §8.3; android settings 2026-12-02): a
// hub of sections (SettingsHub) and one page per section — Appearance (themes, app icon, language, list photos),
// Calendar, Tasks (with completion), Reminders, Lock screen and widgets, Account, About (the version, the privacy and terms
// pages, the error journal); the open page is the caller's (the shell keeps it across re-creation). Every preference control runs its settings command through the runner (a synced preference: no undo
// step); what only the platform can do (the app's language, the launcher icon, the capture tile and notification, the
// notification and exact-alarm permissions) is a callback of [SettingsActions] with the current state passed in.
package com.todopia.feature.account

import android.content.Context
import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.State
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.core.net.toUri
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.todopia.appmands.Runner
import com.todopia.appponents.PlannerSnapshot
import com.todopia.model.settings.AppIconChoice
import com.todopia.ui.IconButton
import com.todopia.ui.Text
import com.todopia.ui.icons.DopeIcons
import com.todopia.ui.sound.CompletionSound
import com.todopia.ui.sound.CompletionSoundChoice
import com.todopia.ui.theme.Dope

/**
 * What the settings screen asks of the app besides data changes (those go through the runner it is given, invariant 3).
 * All calls come on the main thread and return at once; the platform side of each is the app's.
 */
@Stable
interface SettingsActions {
    /** The back arrow and the system back press: leave the settings. */
    fun back()

    /** "Add the New task tile": ask the system to add the Quick Settings tile (`CaptureTiles.requestAdd`). */
    fun requestAddTile()

    /** The ongoing "New task" notification switch (`CaptureNotification.setEnabled`). */
    fun setCaptureNotification(enabled: Boolean)

    /** The "Capture without unlocking" switch (`CaptureSettings`). */
    fun setCaptureWithoutUnlocking(enabled: Boolean)

    /** "Allow exact alarms": open the system's screen for it. */
    fun requestExactAlarms()

    /** "Allow notifications": ask for the permission (or open the system's screen when it was refused for good). */
    fun requestNotifications()

    /** The sync engine's unacknowledged mutations: Sign out asks first when it is above zero (`AccountSection`). */
    fun pendingChanges(): Int = 0

    /**
     * Lock-screen captures still in the queue (`Capture.queued`, read off the main thread): Sign out asks first too.
     * Null: the queue could not be read, and Sign out asks all the same.
     */
    suspend fun queuedCaptures(): Int? = 0

    /** About → "Error journal": open the journal screen (`ErrorJournalScreen`, the app hosts it). */
    fun openErrorJournal() = Unit

    /**
     * About → "Privacy policy" / "Terms of service": open the page at [url] (a Custom Tab by default; with no browser on
     * the phone nothing can show it, which the default leaves as it is).
     */
    fun openPage(context: Context, url: String) {
        openCustomTab(context, url.toUri())
    }

    /** Language: the app's language on this device, a tag of [LanguageState.languages] or `""` for the system's. */
    fun setLanguage(tag: String) = Unit

    /** App icon: the launcher icon's [style] on this device (applied once the app is in the background). */
    fun setLauncherIcon(style: AppIconChoice) = Unit
}

/** Does nothing: previews and tests that look at the screen without driving it. */
object NoSettingsActions : SettingsActions {
    override fun back() = Unit

    override fun requestAddTile() = Unit

    override fun setCaptureNotification(enabled: Boolean) = Unit

    override fun setCaptureWithoutUnlocking(enabled: Boolean) = Unit

    override fun requestExactAlarms() = Unit

    override fun requestNotifications() = Unit
}

/** The device's state the settings screen shows and the store does not hold: [version] is the app's version name. */
@Immutable
data class SettingsDevice(
    val capture: CaptureSettingsState = CaptureSettingsState(),
    val reminders: ReminderPermissions = ReminderPermissions(),
    val version: String = "",
    val language: LanguageState = LanguageState(),
    /** The launcher icons' drawables (the app's mipmaps) for the App icon tiles. */
    val appIcons: AppIconArt = AppIconArt.None,
    /** The launcher icon on this device: its style and the entry enabled now. */
    val launcherIcon: LauncherIconState = LauncherIconState()
)

/**
 * The settings screen: the hub while [page] is null, else that page; a row of the hub and a page's back arrow or the
 * system back call [onPage] (null: back to the hub), Back on the hub calls [SettingsActions.back]. The hub shows a back
 * arrow only when [showBackOnHub] (the phone layout leaves settings by its bottom bar). [planner] is the app's snapshot (the preferences and the user's settings row are read from it),
 * [runner] runs the settings commands, [account] is the signed-in account (the Account group), [actions] is everything the
 * platform does, [device] the platform's current state. Choosing a completion sound plays it through [CompletionSound].
 */
@Composable
fun SettingsScreen(
    planner: State<PlannerSnapshot>,
    runner: Runner,
    account: AccountController,
    actions: SettingsActions,
    modifier: Modifier = Modifier,
    device: SettingsDevice = SettingsDevice(),
    page: SettingsPage? = null,
    onPage: (SettingsPage?) -> Unit = {},
    showBackOnHub: Boolean = true
) {
    val context = LocalContext.current
    val sound = remember { CompletionSound(context) }
    DisposableEffect(sound) { onDispose { sound.release() } }
    val preview = remember(sound) { { choice: CompletionSoundChoice -> sound.preview(choice) } }
    SettingsBody(planner, runner, account, actions, device, preview, modifier, page, onPage, showBackOnHub)
}

/** [SettingsScreen] with the sound preview as a parameter (tests play nothing). */
@Composable
internal fun SettingsBody(
    planner: State<PlannerSnapshot>,
    runner: Runner,
    account: AccountController,
    actions: SettingsActions,
    device: SettingsDevice,
    preview: (CompletionSoundChoice) -> Unit,
    modifier: Modifier = Modifier,
    page: SettingsPage? = null,
    onPage: (SettingsPage?) -> Unit = {},
    showBackOnHub: Boolean = true
) {
    val colors = Dope.colors
    val motion = Dope.motion
    val accountState by account.state.collectAsStateWithLifecycle()
    val email = (accountState as? AccountState.SignedIn)?.account?.email
    // A page left by a sign-out (Account) falls back to the hub.
    val shown = page?.takeUnless { it == SettingsPage.Account && email == null }
    val back = { if (shown != null) onPage(null) else actions.back() }
    BackHandler { back() }
    // The screen takes every touch on it: the tab under the overlay stays composed, and a tap on an empty part (the
    // title bar beside "Settings", below the hub's card) reached it (the calendar's Search, 2026-12-02 review).
    Column(modifier.fillMaxSize().background(colors.background).pointerInput(Unit) {}) {
        Row(
            Modifier.fillMaxWidth().height(56.dp).padding(start = 4.dp, end = 12.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            if (shown != null || showBackOnHub) {
                IconButton(DopeIcons.ArrowLeft, stringResource(R.string.settings_back), back)
            } else {
                Spacer(Modifier.width(12.dp))
            }
            Text(
                stringResource(shown?.title ?: R.string.settings_title),
                Modifier.weight(1f).semantics { heading() },
                style = Dope.type.title,
                maxLines = 1
            )
        }
        AnimatedContent(
            targetState = shown,
            modifier = Modifier.weight(1f).fillMaxWidth(),
            transitionSpec = {
                // Forward (into a page) slides from the end, back to the hub from the start; a quarter of the width.
                val forward = targetState != null
                val dir = if (forward) 1 else -1
                (
                    slideInHorizontally(motion.base()) { it / 4 * dir } + fadeIn(motion.base())
                    ) togetherWith (slideOutHorizontally(motion.base()) { -it / 4 * dir } + fadeOut(motion.fast()))
            },
            label = "settings-page"
        ) { current ->
            Column(
                Modifier
                    .fillMaxSize()
                    .verticalScroll(rememberScrollState())
                    .padding(start = 16.dp, end = 16.dp, top = 8.dp, bottom = 32.dp),
                verticalArrangement = Arrangement.spacedBy(24.dp)
            ) {
                SettingsPageContent(current, planner, runner, account, actions, device, preview, email, onPage)
            }
        }
    }
}

/** One page's groups, or the hub when [page] is null. */
@Composable
private fun SettingsPageContent(
    page: SettingsPage?,
    planner: State<PlannerSnapshot>,
    runner: Runner,
    account: AccountController,
    actions: SettingsActions,
    device: SettingsDevice,
    preview: (CompletionSoundChoice) -> Unit,
    email: String?,
    onPage: (SettingsPage?) -> Unit
) {
    val snapshot = planner.value
    val reader = snapshot.reader
    val prefs = snapshot.prefs
    val loaded = reader.settings != null
    val context = LocalContext.current
    if (!loaded && page != null && page != SettingsPage.About && page != SettingsPage.Account) {
        Text(
            stringResource(R.string.settings_loading),
            Modifier.padding(horizontal = 16.dp),
            color = Dope.colors.mutedForeground
        )
    }
    when (page) {
        null -> SettingsHub(prefs, device, email, onPage)

        SettingsPage.Appearance -> AppearanceSection(
            prefs,
            runner,
            device.appIcons,
            loaded,
            device.launcherIcon,
            actions::setLauncherIcon,
            device.language,
            actions::setLanguage
        )

        SettingsPage.Calendar -> CalendarSection(
            prefs,
            reader.settings?.week_start ?: 0,
            runner,
            snapshot.locale,
            loaded
        )

        SettingsPage.Tasks -> TasksSection(prefs, runner, loaded, preview)

        SettingsPage.Reminders -> RemindersSection(
            reader,
            prefs,
            runner,
            snapshot.zone,
            device.reminders,
            actions,
            loaded
        )

        SettingsPage.LockScreen -> LockScreenSection(device.capture, actions)

        SettingsPage.Account -> SettingsGroup(null) {
            AccountSection(
                account,
                pendingChanges = actions::pendingChanges,
                queuedCaptures = actions::queuedCaptures
            )
        }

        SettingsPage.About -> AboutSection(device.version, actions::openErrorJournal) { actions.openPage(context, it) }
    }
}
