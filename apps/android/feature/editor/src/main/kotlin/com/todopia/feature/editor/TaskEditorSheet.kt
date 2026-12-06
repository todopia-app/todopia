// The task editor (port of web widgets/TaskEditor.svelte, spec §8.3): a bottom sheet in the compact form (the web
// popover's anatomy) that drags up to full screen and down, or back, to close. The date panel is a second sheet over it;
// the delete question of a repeating task a modal card. Every control runs a command of the runner; nothing is written
// until the user changes something, and a draft becomes a task on its first non-empty title.
package com.todopia.feature.editor

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.State
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import com.todopia.appmands.Runner
import com.todopia.appponents.PlannerSnapshot
import com.todopia.feature.editor.schedule.SchedulePanelContent
import com.todopia.feature.editor.widgets.ChoiceDialog
import com.todopia.model.repeat.DeleteScope
import com.todopia.ui.Sheet
import com.todopia.ui.SheetDetent
import com.todopia.ui.SheetState
import com.todopia.ui.rememberSheetState
import com.todopia.ui.theme.Dope
import kotlinx.coroutines.delay

private const val GONE_FRAMES = 3

/**
 * The editor for [target], over the whole screen (it fills its parent: place it at the root, above both tabs, and only
 * while a target is open). It reads [planner] and writes only through [runner]; [actions] tells the host what to do
 * (close, re-target, notices, sounds). Keep [target] while the editor is on screen: a new one re-targets it, and the
 * old target's pending title and description are saved first.
 */
@Composable
fun TaskEditorSheet(
    planner: State<PlannerSnapshot>,
    runner: Runner,
    target: EditorTarget,
    actions: EditorActions,
    modifier: Modifier = Modifier,
    folds: HeadingFolds? = null
) {
    val latest = rememberUpdatedState(actions)
    val proxy = remember { LatestEditorActions { latest.value } }
    // Without the host's folds they last while the sheet does.
    val memory = remember { MemoryHeadingFolds() }
    val controller =
        remember(runner, target) { EditorController(runner, planner, target, proxy, folds = folds ?: memory) }
    EditorHost(controller, proxy, modifier)
}

@Composable
private fun EditorHost(c: EditorController, actions: EditorActions, modifier: Modifier) {
    var visible by remember { mutableStateOf(true) }
    val sheet = rememberSheetState(SheetDetent.Half)
    val motion = Dope.motion
    val full = sheet.detent == SheetDetent.Full
    // The previous target may have been closing when the host re-targeted: the sheet is for the new one.
    LaunchedEffect(c) { visible = true }

    // What was typed is saved when the editor goes away (a re-target, the host removing it) and when the app stops.
    DisposableEffect(c) { onDispose { c.flushAll() } }
    LifecycleEventEffect(Lifecycle.Event.ON_STOP) { c.flushAll() }
    // Access ending while the user types (the host's exact timer at its end, billing spec §5.4): what was typed before
    // it is saved (the server holds it until access returns), then the fields read only.
    val canEdit = c.canEdit
    val couldEdit = remember(c) { booleanArrayOf(canEdit) }
    LaunchedEffect(c, canEdit) {
        if (couldEdit[0] && !canEdit) c.saveTypedAtAccessEnd()
        couldEdit[0] = canEdit
    }

    // The task is gone (deleted elsewhere): close. A draft just created has no published row for a frame or two.
    val gone = c.taskId != null && c.task == null
    LaunchedEffect(gone) {
        if (gone) {
            repeat(GONE_FRAMES) { withFrameNanos { } }
            if (c.taskId != null && c.task == null) c.finish()
        }
    }
    // A close from inside (a delete, "Close"): the sheet slides out, then the host removes it.
    LaunchedEffect(c.closing) {
        if (c.closing) {
            visible = false
            delay(if (motion.enabled) motion.slowMs + EXIT_MARGIN_MS else 0L)
            actions.close()
        }
    }

    Box(modifier.fillMaxSize()) {
        Sheet(
            visible = visible,
            onDismiss = {
                c.flushAll()
                visible = false
                actions.close()
            },
            label = stringResource(R.string.editor_label),
            state = sheet
        ) {
            // A re-target keeps the sheet (and its size) and starts the content afresh.
            key(c) {
                // Back to the task the editor came from. Composed in the sheet's content, so registered after the
                // sheet's own Back (which closes it) and asked first; a handler of the host's, composed outside the
                // sheet, is asked after it (the sheet registers inside its layout) and never got Back (2026-11-23).
                BackHandler(enabled = actions.canGoBack) { actions.back() }
                EditorContent(c, full, onExpand = sheet::expand, onCollapse = sheet::collapse)
            }
        }
        // The date panel opens full height; each opening starts afresh.
        val panel = remember(c.scheduleSession) { SheetState(SheetDetent.Full) }
        Sheet(
            visible = c.scheduleOpen,
            onDismiss = c::closeSchedule,
            label = stringResource(R.string.schedule_title),
            state = panel
        ) {
            key(c) { SchedulePanelContent(c) }
        }
        c.question?.let { q ->
            ChoiceDialog(
                title = stringResource(R.string.delete_title, q.title),
                body = stringResource(R.string.delete_body),
                choices = listOf(
                    DeleteScope.THIS to stringResource(R.string.delete_this),
                    DeleteScope.FUTURE to stringResource(R.string.delete_future),
                    DeleteScope.UNFINISHED to stringResource(R.string.delete_unfinished)
                ),
                cancelLabel = stringResource(R.string.cancel),
                onAnswer = c::answer
            )
        }
    }
}

private const val EXIT_MARGIN_MS = 40L

/**
 * The actions the editor holds for its lifetime: each call goes to the host's [latest] ones (a host recomposes with new
 * lambdas; the controller keeps this object). Every member of [EditorActions] is forwarded: one left out falls to the
 * interface's default, which does nothing (the footer's calendar button did nothing this way, 2026-11-25), and
 * `LatestEditorActionsTest` calls each member through it.
 */
internal class LatestEditorActions(private val latest: () -> EditorActions) : EditorActions {
    override fun close() = latest().close()

    override fun openTask(taskId: String, occurrenceDate: String?) = latest().openTask(taskId, occurrenceDate)

    override val canGoBack: Boolean get() = latest().canGoBack

    override fun back() = latest().back()

    override fun celebrate(taskIds: List<String>) = latest().celebrate(taskIds)

    override fun reported(info: Any) = latest().reported(info)

    override fun reminderAdded() = latest().reminderAdded()

    override fun pickCover(taskId: String) = latest().pickCover(taskId)

    override val canEdit: Boolean get() = latest().canEdit

    override fun editingPaused() = latest().editingPaused()

    override fun showInCalendar(taskId: String, occurrenceDate: String?) =
        latest().showInCalendar(taskId, occurrenceDate)
}
