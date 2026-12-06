package com.todopia.app.shell

import androidx.activity.compose.BackHandler
import androidx.activity.compose.ReportDrawnAfter
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.movableContentOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.todopia.app.R
import com.todopia.app.wiring.AppGraph
import com.todopia.app.wiring.DeepLink
import com.todopia.app.wiring.PlannerSession
import com.todopia.app.wiring.ViewPrefs
import com.todopia.appmands.Subject
import com.todopia.appmands.TaskCloseCommands
import com.todopia.appponents.LocalPlanner
import com.todopia.appponents.cover.LocalCoverImages
import com.todopia.appponents.drag.DropZones
import com.todopia.auth.PhotosApi
import com.todopia.feature.calendar.CalendarHighlight
import com.todopia.feature.calendar.CalendarScreen
import com.todopia.feature.calendar.CalendarState
import com.todopia.feature.covers.CoverPickerSheet
import com.todopia.feature.covers.sendDownloadTrigger
import com.todopia.feature.tasks.TasksScreen
import com.todopia.feature.tasks.TasksState
import com.todopia.model.schedule.Schedule
import com.todopia.model.sidebar.clampSidebarWidth
import com.todopia.ui.IconButton
import com.todopia.ui.SnackbarHost
import com.todopia.ui.icons.DopeIcons
import com.todopia.ui.moment.MomentLayer
import com.todopia.ui.sound.CompletionSound
import com.todopia.ui.sound.CompletionSoundChoice
import com.todopia.ui.sound.completionVoice
import com.todopia.ui.theme.Dope
import com.todopia.ui.theme.ThemeChoice

/**
 * The signed-in app: the two destinations, New task, the overlays and the editor (spec §8.1); on a wide window the
 * calendar and the Tasks panel side by side (landscape spec §2), a task dragged between them through [DropZones].
 */
@Composable
fun MainShell(graph: AppGraph, session: PlannerSession, systemDark: Boolean) {
    val planner = session.snapshot
    val prefsTheme = planner.value.prefs.theme
    LaunchedEffect(prefsTheme, systemDark) {
        graph.themeState.update(ThemeChoice(prefsTheme.theme, prefsTheme.light, prefsTheme.dark), systemDark)
    }
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val strings = shellStrings()
    val chosen = when (planner.value.prefs.completionSound.name) {
        "GLASS" -> CompletionSoundChoice.Glass
        "OFF" -> CompletionSoundChoice.Off
        else -> CompletionSoundChoice.Bubble
    }
    val voice by rememberUpdatedState(completionVoice(chosen, Dope.theme))
    // Only while the app is on screen: a completion in the Calendar widget's sheet plays the sheet's own voice.
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    val host = remember(session) {
        CommandHost(
            session.runner,
            scope,
            strings,
            { planner.value.locale },
            sound = CompletionSound(context),
            voice = { voice.takeIf { lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED) } },
            celebrations = { planner.value.prefs.celebrations },
            canEdit = { session.currentAccess().canEdit }
        )
    }
    DisposableEffect(host) { onDispose { host.release() } }
    // The shown theme's voice is readied before its first completion (rendered, or its clips decoded).
    LaunchedEffect(host, voice) { voice?.let(host.sound::prepare) }
    val nav = rememberSaveable(session, saver = ShellNavigation.Saver) { ShellNavigation() }
    // A new app language re-creates the activity, not the session: its snapshot catches up with the locale.
    val locales = LocalConfiguration.current.locales
    LaunchedEffect(session, locales) { session.catchUp() }
    val viewPrefs = remember { ViewPrefs(context) }
    var tasksState by remember { mutableStateOf(TasksState.of(viewPrefs.sidebarView())) }
    // The commands count the rows the Tasks screen shows (a drop's index): they read its "hide scheduled".
    SideEffect { session.hideScheduled = tasksState.hideScheduled }
    var calendarState by remember {
        // The web opens at today on every start: keep the view and zoom, not the position.
        mutableStateOf(
            CalendarState.fromMap(viewPrefs.readMap(ViewPrefs.KEY_CALENDAR)).copy(firstDay = null, scrollMinute = null)
        )
    }
    // The task "Show in the calendar" points out once the calendar is on its day.
    var calendarHighlight by remember { mutableStateOf<CalendarHighlight?>(null) }
    // Billing spec §5.4: New task opens no field while editing is paused; the notice says why (as a drawn draft).
    val newTask = { schedule: Schedule? -> if (host.editOrSayPaused()) nav.openDraft(schedule) }
    val calendarActions = remember(session) {
        CalendarHost(host, nav) { next ->
            calendarState = next
            viewPrefs.writeMap(ViewPrefs.KEY_CALENDAR, next.toMap())
        }
    }
    val zones = remember(session) { DropZones() }
    val tasksActions = remember(session) {
        TasksHost(host, { planner.value }, nav, zones) { next ->
            tasksState = next
            val stored = viewPrefs.sidebarView()
            viewPrefs.saveSidebarView(next.toView().copy(width = stored.width, hidden = stored.hidden))
        }
    }
    // The wide layout's panel (the web's sidebar): its width and whether it is hidden, per device.
    val storedPanel = remember { viewPrefs.sidebarView() }
    var panelHidden by remember { mutableStateOf(storedPanel.hidden) }
    var panelWidthDp by remember { mutableIntStateOf(storedPanel.width) }
    val savePanel = {
        viewPrefs.saveSidebarView(viewPrefs.sidebarView().copy(width = panelWidthDp, hidden = panelHidden))
    }
    val onPanelDrop = { drop: PanelDrop ->
        when (drop) {
            is PanelDrop.Shown -> {
                panelHidden = false
                panelWidthDp = clampSidebarWidth(drop.widthDp.toDouble())
            }

            PanelDrop.Hidden -> panelHidden = true
        }
        savePanel()
    }
    val widthDp = windowWidthDp()
    val wide = isWide(widthDp)

    // Movable: a change of layout (a rotation) moves the screens with their state instead of making them anew.
    val calendarContent = remember(session) {
        movableContentOf { wideNow: Boolean ->
            CalendarScreen(
                planner,
                calendarState,
                calendarActions,
                compact = !wideNow,
                zones = zones,
                highlight = calendarHighlight,
                topBarEnd = {
                    if (wideNow) {
                        IconButton(DopeIcons.Plus, stringResource(R.string.new_task), onClick = { newTask(null) })
                        // The panel's own picture: its pane filled while it shows, empty while hidden.
                        val label = if (panelHidden) R.string.tasks_panel_show else R.string.tasks_panel_hide
                        IconButton(
                            if (panelHidden) DopeIcons.Sidebar else DopeIcons.SidebarOpen,
                            stringResource(label),
                            onClick = {
                                panelHidden = !panelHidden
                                savePanel()
                            },
                            tint = if (panelHidden) Dope.colors.mutedForeground else Dope.colors.foreground
                        )
                    }
                }
            )
        }
    }
    val tasksContent = remember(session) {
        movableContentOf { wideNow: Boolean ->
            TasksScreen(planner, tasksState, tasksActions, zones = zones, showSearch = !wideNow)
        }
    }

    val link by graph.deepLinks.link.collectAsStateWithLifecycle()
    LaunchedEffect(link) {
        when (val l = link) {
            is DeepLink.OpenTask -> nav.openTask(l.taskId, l.occurrence)

            is DeepLink.OpenDay -> {
                nav.overlays.clear()
                nav.tab = Tab.Calendar
                calendarState = calendarState.copy(firstDay = l.day)
            }

            null -> return@LaunchedEffect
        }
        graph.deepLinks.consume()
    }

    // "Show in the calendar": the calendar opens on the task's day, an hour before a timed one's start at the top.
    LaunchedEffect(nav.reveal) {
        val r = nav.reveal ?: return@LaunchedEffect
        nav.reveal = null
        val snap = planner.value
        val place = revealPlace(snap.reader, snap.zone, r.taskId, r.occurrence) ?: return@LaunchedEffect
        calendarState = calendarState.copy(
            firstDay = place.day,
            scrollMinute = place.minute?.let { (it - REVEAL_LEAD_MIN).coerceAtLeast(0) } ?: calendarState.scrollMinute
        )
        calendarHighlight = CalendarHighlight(r.taskId, r.occurrence, System.nanoTime())
    }

    ReportFullyDrawn(session)

    val crashNotice by graph.crashNotice.collectAsStateWithLifecycle()
    CrashNotice(crashNotice, host.snackbar, graph::crashNoticeShown)

    // The editor handles Back itself (its panels stack above it); the shell closes the top overlay.
    BackHandler(enabled = nav.editor == null && nav.overlays.isNotEmpty()) { nav.back() }
    // Back ends a placement (landscape spec §5.1) once nothing is open above the calendar.
    BackHandler(enabled = zones.placing != null && nav.editor == null && nav.overlays.isEmpty()) { zones.endPlacing() }

    // The cover proxy's client with the session's current bearer (search and the download trigger).
    val photos = remember(session) { PhotosApi(graph.serverUrl, graph.okHttp) { session.account.token } }

    // Settings in the phone layout sits above the bottom bar, whose gear is lit (android settings 2026-12-02).
    val settingsAboveBar = !wide && nav.overlays.lastOrNull() == Overlay.Settings

    // The read-only strip (billing spec §5.4): the edits the server holds and the captures the queue keeps.
    val heldChanges by session.engine.held.collectAsStateWithLifecycle()

    CompositionLocalProvider(LocalPlanner provides planner, LocalCoverImages provides graph.coverImages) {
        // The themes' completion moments draw over everything (a card that clips its content does not cut them).
        MomentLayer(Modifier.fillMaxSize()) {
            ShellLayout(
                wide = wide,
                tab = nav.tab,
                onTab = {
                    // Leaving the calendar ends a placement there; a tab tapped under settings closes it.
                    if (it != Tab.Calendar) zones.endPlacing()
                    nav.closeSettings()
                    nav.tab = it
                },
                onNewTask = { newTask(null) },
                panelVisible = !panelHidden,
                panelWidth = panelWidth(panelWidthDp, widthDp),
                zones = zones,
                calendar = { calendarContent(wide) },
                tasks = { tasksContent(wide) },
                modifier = Modifier.shellInsetsPadding(),
                windowDp = widthDp,
                onPanelDrop = onPanelDrop,
                onPanelShow = {
                    panelHidden = false
                    savePanel()
                },
                onTrash = { item -> host.run(TaskCloseCommands.delete, Subject(item.taskId, item.occurrence)) },
                settingsOpen = settingsAboveBar,
                onSettings = {
                    zones.endPlacing()
                    nav.openSettings()
                },
                access = session.access.value,
                heldChanges = heldChanges,
                heldCaptures = session.heldCaptures.value
            )
            nav.overlays.lastOrNull()?.let {
                OverlayHost(it, graph, session, nav, host, wide, aboveBar = settingsAboveBar)
            }
            nav.editor?.let { EditorHost(it, session, host, nav) }
            nav.coverPicker?.let { target ->
                // One sheet per target: a new target starts afresh.
                key(target) {
                    CoverPickerSheet(
                        planner = planner,
                        runner = session.runner,
                        target = target,
                        photos = photos,
                        onChosen = { photo -> graph.mainScope.sendDownloadTrigger(photos, photo) },
                        onClose = nav::closeCoverPicker
                    )
                }
            }
            SnackbarHost(
                host.snackbar,
                Modifier.align(Alignment.BottomCenter).navigationBarsPadding()
                    .padding(bottom = if (wide) 16.dp else 64.dp)
            )
            Questions(host)
        }
    }
}

/** The notices' words in the current locale. */
@Composable
internal fun shellStrings() = ShellStrings(
    undo = stringResource(R.string.undo),
    completed = stringResource(R.string.completed),
    completedNext = stringResource(R.string.completed_next),
    completedSeriesEnded = stringResource(R.string.completed_series_ended),
    wontDo = stringResource(R.string.wont_do),
    wontDoNext = stringResource(R.string.wont_do_next),
    wontDoSeriesEnded = stringResource(R.string.wont_do_series_ended),
    reopened = stringResource(R.string.reopened),
    taskDeleted = stringResource(R.string.task_deleted),
    occurrenceDeleted = stringResource(R.string.occurrence_deleted),
    repeatEndsBefore = stringResource(R.string.repeat_ends_before),
    listDeleted = stringResource(R.string.list_deleted),
    tagDeleted = stringResource(R.string.tag_deleted),
    taskRestored = stringResource(R.string.task_restored),
    listRestored = stringResource(R.string.list_restored),
    tagRestored = stringResource(R.string.tag_restored),
    movedToBacklog = stringResource(R.string.moved_to_backlog),
    movedOutOfBacklog = stringResource(R.string.moved_out_of_backlog),
    convertedToNote = stringResource(R.string.converted_to_note),
    convertedToTask = stringResource(R.string.converted_to_task),
    skipped = stringResource(R.string.skipped),
    skippedNext = stringResource(R.string.skipped_next),
    moved = stringResource(R.string.moved),
    rescheduled = stringResource(R.string.rescheduled),
    priorityChanged = stringResource(R.string.priority_changed),
    dateRemoved = stringResource(R.string.date_removed),
    failed = stringResource(R.string.command_failed),
    editingPaused = stringResource(R.string.editing_paused)
)

/**
 * Start to the calendar with data (spec §12.1): the store hydrated and the frame that draws it (the shell shows only
 * with a hydrated store, and the calendar composes its cards in its first frame: `CalendarController.placeGridEarly`).
 * Through the activity's `FullyDrawnReporter` the report is made inside a draw, so the frame that carries it is the one
 * the platform (and the macrobenchmark's `timeToFullDisplayMs`) ends the start on — a bare `reportFullyDrawn()` between
 * frames waits for whatever frame comes next, which on an idle screen is the next scroll or tick.
 */
@Composable
private fun ReportFullyDrawn(session: PlannerSession) {
    ReportDrawnAfter { session.awaitHydrated() }
}
