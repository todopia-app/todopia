package com.todopia.app.shell

import android.os.SystemClock
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.todopia.appmands.AskDeleteScope
import com.todopia.appmands.BacklogMoved
import com.todopia.appmands.Closed
import com.todopia.appmands.Command
import com.todopia.appmands.ConfirmEmpty
import com.todopia.appmands.ConfirmListDelete
import com.todopia.appmands.ConfirmPurge
import com.todopia.appmands.ConfirmTagDelete
import com.todopia.appmands.DateRemoved
import com.todopia.appmands.DeleteNotice
import com.todopia.appmands.Deleted
import com.todopia.appmands.ListCommands
import com.todopia.appmands.OccurrenceNotice
import com.todopia.appmands.Restored
import com.todopia.appmands.RunOutcome
import com.todopia.appmands.Runner
import com.todopia.appmands.Skipped
import com.todopia.appmands.TagCommands
import com.todopia.appmands.TaskCloseCommands
import com.todopia.appmands.TaskEditCommands
import com.todopia.appmands.TaskPlaceCommands
import com.todopia.appmands.TaskRepeatCommands
import com.todopia.appmands.TaskScheduleCommands
import com.todopia.appmands.TrashCommands
import com.todopia.appmands.UndoStep
import com.todopia.core.DayStyle
import com.todopia.core.formatDay
import com.todopia.model.trash.TrashKind
import com.todopia.ui.SnackbarMessage
import com.todopia.ui.SnackbarResult
import com.todopia.ui.SnackbarState
import com.todopia.ui.sound.CompletionPlayer
import com.todopia.ui.theme.Voice
import java.time.LocalDate
import java.util.Locale
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import todopia.sync.v1.TaskStatus

/**
 * Runs commands for the screens and answers what a command hands back: a question (delete scope, a confirm) becomes a
 * dialog, and an undo step a short notice with Undo (a phone has no ⌘Z). A completion, whoever ran it, plays its voice
 * on [sound] ([voice]: the shown theme's own, else the user's Bubble / Glass, null for Off), and a day's ring that
 * closes right after one plays the fanfare while [celebrations] are on. A step refused because the account cannot edit
 * (billing spec §5.4, `RunOutcome.Paywall`, whoever ran it) says "Editing is paused"; [canEdit] lets the shell show the
 * same words in place of an input it would otherwise open ([editOrSayPaused]). Main thread.
 */
class CommandHost(
    val runner: Runner,
    private val scope: CoroutineScope,
    private val strings: ShellStrings,
    private val locale: () -> Locale = Locale::getDefault,
    /** The completion sound; released with the shell. */
    val sound: CompletionPlayer,
    private val voice: () -> Voice?,
    private val celebrations: () -> Boolean = { true },
    /** A monotonic clock (ms). */
    private val now: () -> Long = SystemClock::uptimeMillis,
    /** Whether the account can edit now (`Access.canEdit`). */
    private val canEdit: () -> Boolean = { true }
) {
    val snackbar = SnackbarState()

    /** This session's last completion (ms on [now]), for the day-closed fanfare. */
    private var completedAt: Long? = null
    private var fanfareAt = Long.MIN_VALUE / 2

    // A notice's Undo belongs to its step: any later change of the history (another command, an undo, a reject)
    // takes the notice away, as the web's toast does.
    private val history = runner.addHistoryListener { snackbar.dismiss() }

    // Every new undo step, whoever ran it (the tabs through [run], the editor and the overlays through the runner
    // itself), may say what happened with Undo.
    private val steps = runner.addStepListener(::onStep)

    // A command that could not be computed changed nothing (reliability spec §B): a quiet "Couldn't do that".
    private val failures = runner.addFailureListener {
        scope.launch { snackbar.show(SnackbarMessage(strings.failed)) }
    }

    // Billing spec §5.4: a refused step changed nothing; the words say why, with nothing to tap (Google Play).
    private val paywalls = runner.addPaywallListener(::sayPaused)

    /** True while [run] runs a command: the step came from a tab's gesture, not from a field of the editor. */
    private var fromTabs = false

    fun release() {
        history.close()
        steps.close()
        failures.close()
        paywalls.close()
        sound.release()
    }

    /** The question on screen, or null. */
    var question: Any? by mutableStateOf(null)
        private set

    fun <A> run(command: Command<A>, args: A) {
        fromTabs = true
        val outcome = try {
            runner.execute(command, args)
        } finally {
            fromTabs = false
        }
        if (outcome is RunOutcome.Effect) onEffect(outcome.value)
    }

    /** Whether the account can edit now (`Access.canEdit`, read when asked). */
    val editable: Boolean get() = canEdit()

    /**
     * Before an input or a gesture that starts an edit (New task, a drawn draft, the features' fields and drags): true
     * when the account can edit; else the shell says "Editing is paused" instead of opening a field nobody could save
     * (billing spec §5.4).
     */
    fun editOrSayPaused(): Boolean {
        if (canEdit()) return true
        sayPaused()
        return false
    }

    private fun sayPaused() {
        scope.launch { snackbar.show(SnackbarMessage(strings.editingPaused)) }
    }

    fun dismissQuestion() {
        question = null
    }

    /** Answers the open question with the follow-up command (the data half of a confirm). */
    fun <A> answer(command: Command<A>, args: A) {
        question = null
        run(command, args)
    }

    private fun onEffect(value: Any?) {
        when (value) {
            is AskDeleteScope, is ConfirmListDelete, is ConfirmTagDelete, is ConfirmPurge, is ConfirmEmpty ->
                question = value

            else -> Unit
        }
    }

    /**
     * A day's progress ring closed on screen (the web's `createDayClosedCue`): the fanfare in the completion's voice, only
     * while celebrations are on and the sound is not Off, right after a completion here (another device's or a sync's
     * closing is silent), once for days that close together.
     */
    fun dayClosed() {
        val t = now()
        val at = completedAt ?: return
        if (!celebrations() || t - at > RECENT_MS || t - fanfareAt < ONCE_MS) return
        val v = voice() ?: return
        fanfareAt = t
        sound.dayClosed(v)
    }

    private fun onStep(step: UndoStep) {
        // A completion from any surface (a tab, the editor, search, an overlay) is one new step; won't do celebrates
        // nothing. An undo or a redo is no new step, so it plays nothing.
        val info = step.info
        if (info is Closed && info.celebrate.isNotEmpty()) {
            val t = now()
            completedAt = t
            voice()?.let { sound.play(it, t) }
        }
        val text = noticeOf(step) ?: return
        scope.launch {
            if (snackbar.show(SnackbarMessage(text, strings.undo)) == SnackbarResult.Action) runner.undo()
        }
    }

    /**
     * What a step says, or null for a step that is its own feedback: typed text (a rename, a description, a motto), a
     * new task or list, and what the editor's fields show as they change (its schedule, priority, list, tags,
     * reminders, repeat). Preferences and Delete forever are no undo steps (`undo = false`), so they never get here.
     */
    internal fun noticeOf(step: UndoStep): String? {
        val info = step.info
        return when (step.label.id) {
            TaskCloseCommands.toggleDone.id, TaskCloseCommands.toggleWontDo.id ->
                if (info is Closed) closed(info) else strings.reopened

            TaskCloseCommands.delete.id, TaskCloseCommands.deleteRepeat.id ->
                (info as? Deleted)?.let { deleted(it.notice) }

            ListCommands.delete.id, ListCommands.trash.id -> strings.listDeleted

            TagCommands.delete.id, TagCommands.trash.id -> strings.tagDeleted

            TrashCommands.restore.id -> (info as? Restored)?.let { restored(it.kind) }

            TaskCloseCommands.toggleBacklog.id ->
                (info as? BacklogMoved)?.let { if (it.into) strings.movedToBacklog else strings.movedOutOfBacklog }

            TaskEditCommands.toNote.id -> strings.convertedToNote

            TaskEditCommands.toTask.id -> strings.convertedToTask

            TaskRepeatCommands.skipOccurrence.id ->
                (info as? Skipped)?.let { s -> s.nextDay?.let { strings.skippedNext.withDay(it) } ?: strings.skipped }

            TaskPlaceCommands.move.id, ListCommands.move.id -> strings.moved.takeIf { fromTabs }

            TaskScheduleCommands.setSchedule.id, TaskScheduleCommands.headerMove.id ->
                strings.rescheduled.takeIf { fromTabs }

            TaskEditCommands.setPriority.id -> strings.priorityChanged.takeIf { fromTabs }

            TaskScheduleCommands.unscheduleTo.id -> strings.dateRemoved

            // Remove date (the editor's "Remove from calendar"); the other presets are the date panel's own feedback.
            TaskScheduleCommands.schedulePreset.id -> strings.dateRemoved.takeIf { info is DateRemoved }

            else -> null
        }
    }

    private fun closed(c: Closed): String {
        val wontDo = c.status == TaskStatus.TASK_STATUS_WONT_DO
        return when (val n = c.notice) {
            is OccurrenceNotice.Next -> (if (wontDo) strings.wontDoNext else strings.completedNext).withDay(n.day)
            OccurrenceNotice.SeriesEnded -> if (wontDo) strings.wontDoSeriesEnded else strings.completedSeriesEnded
            OccurrenceNotice.CopyClosed, null -> if (wontDo) strings.wontDo else strings.completed
        }
    }

    private fun deleted(n: DeleteNotice): String = when (n) {
        DeleteNotice.TaskDeleted -> strings.taskDeleted
        DeleteNotice.OccurrenceDeleted -> strings.occurrenceDeleted
        is DeleteNotice.RepeatEnds -> strings.repeatEndsBefore.withDay(n.beforeDay)
    }

    private fun restored(kind: TrashKind): String = when (kind) {
        TrashKind.TASK -> strings.taskRestored
        TrashKind.LIST -> strings.listRestored
        TrashKind.TAG -> strings.tagRestored
    }

    private companion object {
        /** A day closing this long after the last completion is not its doing. */
        const val RECENT_MS = 1000L

        /** Days closing together (a series' completion touches several) play one fanfare. */
        const val ONCE_MS = 600L
    }

    /** The text with its `%1$s` filled by the day ("Mon 23 Nov") the command computed on the device's clock. */
    private fun String.withDay(epochDay: Int): String {
        val l = locale()
        return String.format(l, this, formatDay(LocalDate.ofEpochDay(epochDay.toLong()), DayStyle.CHIP, l))
    }
}

/**
 * The shell's own words (resolved from resources by the composable that creates the host). The `*Next` and
 * [repeatEndsBefore] texts take the day as their one `%1$s`.
 */
class ShellStrings(
    val undo: String,
    val completed: String,
    val completedNext: String,
    val completedSeriesEnded: String,
    val wontDo: String,
    val wontDoNext: String,
    val wontDoSeriesEnded: String,
    val reopened: String,
    val taskDeleted: String,
    val occurrenceDeleted: String,
    val repeatEndsBefore: String,
    val listDeleted: String,
    val tagDeleted: String,
    val taskRestored: String,
    val listRestored: String,
    val tagRestored: String,
    val movedToBacklog: String,
    val movedOutOfBacklog: String,
    val convertedToNote: String,
    val convertedToTask: String,
    val skipped: String,
    val skippedNext: String,
    val moved: String,
    val rescheduled: String,
    val priorityChanged: String,
    val dateRemoved: String,
    /** A command that failed before it changed anything. */
    val failed: String,
    /** A step refused because the account cannot edit (billing spec §5.4). */
    val editingPaused: String
)
