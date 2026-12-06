package com.todopia.app.shell

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import com.todopia.app.R
import com.todopia.app.wiring.HeadingFoldPrefs
import com.todopia.app.wiring.PlannerSession
import com.todopia.feature.covers.CoverTarget
import com.todopia.feature.editor.EditorActions
import com.todopia.feature.editor.EditorTarget
import com.todopia.feature.editor.TaskEditorSheet
import com.todopia.feature.reminders.ReminderPermissions as Permissions
import com.todopia.ui.SnackbarMessage
import com.todopia.ui.SnackbarResult
import kotlinx.coroutines.launch

/** The task editor above both tabs and the overlays, for as long as [request] is open. */
@Composable
fun EditorHost(request: EditorRequest, session: PlannerSession, host: CommandHost, nav: ShellNavigation) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val allowExact = stringResource(R.string.allow_exact_alarms)
    val allow = stringResource(R.string.allow)
    val notifications = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) {}
    val folds = remember { HeadingFoldPrefs(context) }
    // One target per request: a draft stays a draft after it became a task (the editor's contract).
    val target = remember(request) {
        when (request) {
            is EditorRequest.Existing -> EditorTarget.Existing(request.taskId, request.occurrence)
            is EditorRequest.Draft -> EditorTarget.Draft(schedule = request.schedule, listId = request.listId)
        }
    }
    TaskEditorSheet(
        planner = session.snapshot,
        runner = session.runner,
        target = target,
        folds = folds,
        actions = object : EditorActions {
            override fun close() = nav.closeEditor()

            override fun openTask(taskId: String, occurrenceDate: String?) =
                nav.openTaskFromEditor(taskId, occurrenceDate)

            // A task the editor came from opens again on Back instead of the sheet closing (the sheet asks this first).
            override val canGoBack: Boolean get() = nav.editorCanGoBack

            override fun back() {
                nav.editorBack()
            }

            override fun pickCover(taskId: String) {
                if (host.editOrSayPaused()) nav.openCoverPicker(CoverTarget.Task(taskId))
            }

            // A lapsed account reads only (billing spec): the editor's fields read only and its pickers say so.
            override val canEdit: Boolean get() = session.access.value.canEdit

            override fun editingPaused() {
                host.editOrSayPaused()
            }

            override fun showInCalendar(taskId: String, occurrenceDate: String?) =
                nav.showInCalendar(taskId, occurrenceDate)

            override fun reminderAdded() {
                if (Permissions.needsNotificationPermission(context)) {
                    notifications.launch(Permissions.NOTIFICATION_PERMISSION)
                } else if (!Permissions.canScheduleExact(context)) {
                    scope.launch {
                        if (host.snackbar.show(SnackbarMessage(allowExact, allow)) == SnackbarResult.Action) {
                            context.startActivity(Permissions.exactAlarmSettingsIntent(context))
                        }
                    }
                }
            }
        }
    )
}
