package com.todopia.app.shell

import android.content.Context
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.todopia.app.BuildConfig
import com.todopia.app.R
import com.todopia.app.wiring.AppGraph
import com.todopia.app.wiring.AppLanguage
import com.todopia.app.wiring.LauncherIcons
import com.todopia.app.wiring.PlannerSession
import com.todopia.feature.account.AppIconArt
import com.todopia.feature.account.CaptureSettingsState
import com.todopia.feature.account.ErrorJournalScreen
import com.todopia.feature.account.LanguageState
import com.todopia.feature.account.LauncherIconState
import com.todopia.feature.account.PermissionState
import com.todopia.feature.account.ReminderPermissions as ReminderPermissionState
import com.todopia.feature.account.SettingsActions
import com.todopia.feature.account.SettingsDevice
import com.todopia.feature.account.SettingsScreen
import com.todopia.feature.capture.Capture
import com.todopia.feature.capture.CaptureNotification
import com.todopia.feature.capture.CaptureSettings
import com.todopia.feature.capture.CaptureTiles
import com.todopia.feature.capture.TileRequest
import com.todopia.feature.reminders.ReminderPermissions as Permissions
import com.todopia.feature.search.SearchActions
import com.todopia.feature.search.SearchScreen
import com.todopia.feature.tasks.BacklogActions
import com.todopia.feature.tasks.BacklogScreen
import com.todopia.feature.tasks.TrashActions
import com.todopia.feature.tasks.TrashScreen
import com.todopia.model.settings.AppIconChoice
import com.todopia.ui.SnackbarMessage
import com.todopia.ui.theme.Dope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * The full-screen overlay on top of the tabs (one at a time, the top of [ShellNavigation.overlays]); [aboveBar] (Settings
 * in the phone layout) leaves the bottom bar under it visible and tappable.
 */
@Composable
fun OverlayHost(
    overlay: Overlay,
    graph: AppGraph,
    session: PlannerSession,
    nav: ShellNavigation,
    host: CommandHost,
    wide: Boolean,
    aboveBar: Boolean = false
) {
    val planner = session.snapshot
    val runner = session.runner
    Box(
        if (aboveBar) {
            Modifier.fillMaxSize().shellInsetsPadding().padding(bottom = BAR_HEIGHT + 1.dp)
                .background(Dope.colors.background)
        } else {
            Modifier.fillMaxSize().background(Dope.colors.background).shellInsetsPadding()
        }
    ) {
        when (overlay) {
            Overlay.Search -> SearchScreen(
                planner,
                runner,
                object : SearchActions {
                    override fun openTask(taskId: String) = nav.openTask(taskId, null)

                    override fun showInCalendar(taskId: String) = nav.showInCalendar(taskId, null)

                    override fun close() {
                        nav.back()
                    }
                }
            )

            Overlay.Backlog -> BacklogScreen(
                planner,
                runner,
                object : BacklogActions {
                    override fun back() {
                        nav.back()
                    }

                    override fun openTask(taskId: String) = nav.openTask(taskId, null)

                    override fun scheduleTask(taskId: String) = nav.openTask(taskId, null)
                }
            )

            Overlay.Trash -> TrashScreen(
                planner,
                runner,
                object : TrashActions {
                    override fun back() {
                        nav.back()
                    }
                }
            )

            Overlay.Settings -> Settings(graph, session, nav, host, wide)

            Overlay.Journal -> ErrorJournalScreen(
                journal = graph.errorJournal,
                onBack = { nav.back() },
                zone = planner.value.zone,
                locale = planner.value.locale
            )
        }
    }
}

@Composable
private fun Settings(graph: AppGraph, session: PlannerSession, nav: ShellNavigation, host: CommandHost, wide: Boolean) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val tileAlready = stringResource(R.string.tile_already_added)
    val tileHowTo = stringResource(R.string.tile_add_by_hand)
    // Bumped after a permission answer or a toggle so the device state below is read again.
    var deviceVersion by remember { mutableIntStateOf(0) }
    val notifications =
        rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { deviceVersion++ }
    val device = remember(deviceVersion) { settingsDevice(context, graph) }
    SettingsScreen(
        planner = session.snapshot,
        runner = session.runner,
        account = graph.account,
        device = device,
        page = nav.settingsPage,
        onPage = { nav.settingsPage = it },
        showBackOnHub = wide,
        actions = object : SettingsActions {
            override fun back() {
                nav.back()
            }

            override fun requestAddTile() {
                // The system's answer, or nothing (HyperOS shows no dialog and calls back never, or after a refusal):
                // without a dialog the user learns where the tile is added by hand (owner 2026-11-23).
                var answered = false
                fun tell(text: String) {
                    scope.launch { host.snackbar.show(SnackbarMessage(text)) }
                }
                val asked = CaptureTiles.requestAdd(context) { outcome ->
                    answered = true
                    deviceVersion++
                    when (outcome) {
                        TileRequest.ALREADY_THERE -> tell(tileAlready)
                        TileRequest.NOT_ADDED -> tell(tileHowTo)
                        TileRequest.ADDED -> Unit
                    }
                }
                if (!asked) {
                    tell(tileHowTo)
                } else {
                    scope.launch {
                        delay(TILE_ANSWER_MS)
                        if (!answered) tell(tileHowTo)
                    }
                }
            }

            override fun setCaptureNotification(enabled: Boolean) {
                if (enabled && Permissions.needsNotificationPermission(context)) {
                    notifications.launch(Permissions.NOTIFICATION_PERMISSION)
                }
                CaptureNotification.setEnabled(context, enabled)
                deviceVersion++
            }

            override fun setCaptureWithoutUnlocking(enabled: Boolean) {
                CaptureSettings.setCaptureWithoutUnlocking(context, enabled)
                deviceVersion++
            }

            override fun requestExactAlarms() {
                context.startActivity(Permissions.exactAlarmSettingsIntent(context))
            }

            override fun requestNotifications() {
                if (Permissions.needsNotificationPermission(context)) {
                    notifications.launch(Permissions.NOTIFICATION_PERMISSION)
                }
            }

            override fun pendingChanges(): Int = session.engine.pending.value

            override suspend fun queuedCaptures(): Int? = withContext(Dispatchers.IO) { Capture.queued(context) }

            override fun openErrorJournal() = nav.open(Overlay.Journal)

            // The activity is re-created in the new language; Settings stays open (ShellNavigation.Saver).
            override fun setLanguage(tag: String) {
                AppLanguage.set(context, tag)
                deviceVersion++
            }

            // The alias switches once the app is in the background (AppIconSwitcher).
            override fun setLauncherIcon(style: AppIconChoice) {
                graph.launcherIcon.setStyle(style)
                deviceVersion++
            }
        }
    )
}

private fun settingsDevice(context: Context, graph: AppGraph) = SettingsDevice(
    capture = CaptureSettingsState(
        addTileAvailable = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU,
        notification = CaptureNotification.isEnabled(context),
        withoutUnlocking = CaptureSettings.captureWithoutUnlocking(context)
    ),
    reminders = ReminderPermissionState(
        notifications = when {
            Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU -> PermissionState.NOT_NEEDED
            Permissions.needsNotificationPermission(context) -> PermissionState.NOT_GRANTED
            else -> PermissionState.GRANTED
        },
        exactAlarms = when {
            Build.VERSION.SDK_INT < Build.VERSION_CODES.S -> PermissionState.NOT_NEEDED
            Permissions.canScheduleExact(context) -> PermissionState.GRANTED
            else -> PermissionState.NOT_GRANTED
        }
    ),
    version = BuildConfig.VERSION_NAME,
    language = LanguageState(
        available = AppLanguage.available,
        current = AppLanguage.current(context),
        languages = AppLanguage.TAGS
    ),
    appIcons = launcherIconArt,
    launcherIcon = LauncherIconState(
        style = graph.launcherIcon.style(),
        applied = LauncherIcons.applied(context)
    )
)

/** The App icon tiles draw the launcher's own mipmaps. */
private val launcherIconArt = AppIconArt(LauncherIcons::mipmapOf)

/** How long the system has to show its add-tile dialog before the app explains the manual way. */
private const val TILE_ANSWER_MS = 1500L
