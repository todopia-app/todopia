// Port of apps/android/app/src/main/kotlin/com/todopia/app/shell/CommandHost.kt (the undo surface and the completion
// sound; the questions and the day-closed fanfare are the later rounds') and web/src/app/reject.ts (the reject notice,
// which Android does not show): what the shell says after a command. A new undo step says what happened with Undo (a
// phone has no visible history), a failed run says "Couldn't do that", a mutation the server rejected says why.
public import Foundation
public import Observation
public import TPCommands
import TPCore
public import TPDesign
import TPModel
import TPProto
public import TPSync

/// Runs commands for the screens and answers what the runner reports: the snackbar the shell mounts once at its root
/// (`UndoSurface`), the undo and redo of `⌘Z` / `⇧⌘Z` and shake. A completion, whoever ran it, plays its voice on
/// `sound` (`voice`: the shown theme's own, else the user's Bubble / Glass, nil for Off). One per signed-in session (its
/// runner). Main actor.
@MainActor
@Observable
public final class CommandHost {
    public let runner: Runner
    public let snackbar: SnackbarState
    /// While true (a text field's editing owns `⌘Z`), the undo key commands are off. The editor round sets it.
    public var suspendsUndoKeys = false
    /// The completion sound (the shell's, one per process); nil plays nothing.
    @ObservationIgnored public var sound: (any CompletionPlayer)?
    /// The voice a completion plays now (``completionVoice(_:theme:)``), nil for none (Off, the app not on screen).
    @ObservationIgnored public var voice: @MainActor () -> Voice? = { nil }

    @ObservationIgnored private let locale: () -> Locale
    /// A monotonic clock (ms): the streak of completions climbs within its window.
    @ObservationIgnored private let now: () -> Double
    @ObservationIgnored private var tokens: [ListenerToken] = []
    @ObservationIgnored private var notice: Task<Void, Never>?
    /// True while `run` runs a command: the step came from a tab's gesture, not from a field of the editor.
    @ObservationIgnored private var fromTabs = false

    /// - Parameters:
    ///   - rejections: the engine's `addRejectListener` (subscribed after the runner's, so the step a reject dropped
    ///     has left the history before its notice shows).
    public init(
        runner: Runner,
        rejections: (@escaping @MainActor (Rejection) -> Void) -> ListenerToken,
        snackbar: SnackbarState = SnackbarState(),
        locale: @escaping () -> Locale = { Locale.autoupdatingCurrent },
        now: @escaping () -> Double = { ProcessInfo.processInfo.systemUptime * 1000 }
    ) {
        self.runner = runner
        self.snackbar = snackbar
        self.locale = locale
        self.now = now
        // A notice's Undo belongs to its step: any later change of the history (another command, an undo, a reject)
        // takes it away, as the web's toast does.
        tokens.append(runner.addHistoryListener { [weak self] in self?.dismissNotice() })
        // Every new undo step, whoever ran it (the tabs through `run`, the editor and the overlays through the runner).
        tokens.append(runner.addStepListener { [weak self] step in self?.onStep(step) })
        // A command that could not be computed changed nothing (reliability spec §B): a quiet "Couldn't do that".
        tokens.append(runner.addFailureListener { [weak self] _ in
            self?.say(SnackbarMessage(NoticeTexts.failed))
        })
        tokens.append(rejections { [weak self] rejection in
            guard let self, let text = Self.rejectNotice(rejection) else { return }
            self.say(SnackbarMessage(text))
        })
    }

    /// Unsubscribes and takes the notice away (the session ends).
    public func release() {
        for t in tokens { t.cancel() }
        tokens = []
        dismissNotice()
    }

    /// Runs a command from a tab's gesture (a move or a reschedule there says so with Undo; from the editor's fields it
    /// is the field's own feedback). The caller carries out an effect (`.effect`): the questions are a later round's.
    @discardableResult
    public func run<A>(_ command: Command<A>, _ args: A) -> RunOutcome {
        fromTabs = true
        defer { fromTabs = false }
        return runner.execute(command, args)
    }

    /// `run` under the runner's name (the calendar's `CalendarCommandRunner`: its gestures are a tab's).
    @discardableResult
    public func execute<A>(_ command: Command<A>, _ args: A) -> RunOutcome { run(command, args) }

    /// `⌘Z`, shake's Undo, a notice's Undo.
    @discardableResult
    public func undo() -> Bool { runner.undo() }

    /// `⇧⌘Z`, shake's Redo.
    @discardableResult
    public func redo() -> Bool { runner.redo() }

    // MARK: - Notices

    private func onStep(_ step: UndoStep) {
        // A completion from any surface (a tab, the editor, search) is one new step; won't do celebrates nothing. An undo
        // or a redo is no new step, so it plays nothing.
        if case .closed(let c) = step.info, !c.celebrate.isEmpty, let voice = voice() {
            sound?.play(voice, nowMs: now())
        }
        guard let text = noticeOf(step) else { return }
        say(SnackbarMessage(text, actionLabel: NoticeTexts.undo)) { [weak self] in self?.runner.undo() }
    }

    private func say(_ message: SnackbarMessage, onAction: (@MainActor () -> Void)? = nil) {
        notice?.cancel()
        let snackbar = snackbar
        notice = Task {
            if await snackbar.show(message) == .action { onAction?() }
        }
    }

    private func dismissNotice() {
        notice?.cancel()
        notice = nil
        snackbar.dismiss()
    }

    /// What a step says, or nil for a step that is its own feedback: typed text (a rename, a description, a motto), a
    /// new task or list, and what the editor's fields show as they change (its schedule, priority, list, tags,
    /// reminders, repeat). Preferences and Delete forever are no undo steps (`undo: false`), so they never get here.
    func noticeOf(_ step: UndoStep) -> String? {
        let info = step.info
        switch step.label.id {
        case TaskCloseCommands.toggleDone.id, TaskCloseCommands.toggleWontDo.id:
            if case .closed(let c) = info { return closed(c) }
            return NoticeTexts.reopened
        case TaskCloseCommands.delete.id, TaskCloseCommands.deleteRepeat.id:
            if case .deleted(let d) = info { return deleted(d.notice) }
            return nil
        case ListCommands.delete.id, ListCommands.trash.id:
            return NoticeTexts.listDeleted
        case TagCommands.delete.id, TagCommands.trash.id:
            return NoticeTexts.tagDeleted
        case TrashCommands.restore.id:
            if case .restored(let kind) = info { return restored(kind) }
            return nil
        case TaskCloseCommands.toggleBacklog.id:
            if case .backlogMoved(let into) = info { return into ? NoticeTexts.movedToBacklog : NoticeTexts.movedOutOfBacklog }
            return nil
        case TaskEditCommands.toNote.id:
            return NoticeTexts.convertedToNote
        case TaskEditCommands.toTask.id:
            return NoticeTexts.convertedToTask
        case TaskRepeatCommands.skipOccurrence.id:
            guard case .skipped(let s) = info else { return nil }
            return s.nextDay.map { NoticeTexts.skippedNext(day($0)) } ?? NoticeTexts.skipped
        case TaskPlaceCommands.move.id, ListCommands.move.id:
            return fromTabs ? NoticeTexts.moved : nil
        case TaskScheduleCommands.setSchedule.id, TaskScheduleCommands.headerMove.id:
            return fromTabs ? NoticeTexts.rescheduled : nil
        case TaskEditCommands.setPriority.id:
            return fromTabs ? NoticeTexts.priorityChanged : nil
        case TaskScheduleCommands.unscheduleTo.id:
            return NoticeTexts.dateRemoved
        case TaskScheduleCommands.schedulePreset.id:
            // Remove date (the editor's "Remove from calendar"), or a date preset: the Tasks screen's "Today" swipe (the
            // row leaves the list while scheduled tasks are hidden, so it says so with Undo). The date panel's quick
            // buttons are `task.setSchedule`, their own feedback.
            return info == .dateRemoved ? NoticeTexts.dateRemoved : NoticeTexts.scheduled
        default:
            return nil
        }
    }

    private func closed(_ c: Closed) -> String {
        let wontDo = c.status == .wontDo
        switch c.notice {
        case .next(let d)?: return wontDo ? NoticeTexts.wontDoNext(day(d)) : NoticeTexts.completedNext(day(d))
        case .seriesEnded?: return wontDo ? NoticeTexts.wontDoSeriesEnded : NoticeTexts.completedSeriesEnded
        case .copyClosed?, nil: return wontDo ? NoticeTexts.wontDo : NoticeTexts.completed
        }
    }

    private func deleted(_ n: DeleteNotice) -> String {
        switch n {
        case .taskDeleted: NoticeTexts.taskDeleted
        case .occurrenceDeleted: NoticeTexts.occurrenceDeleted
        case .repeatEnds(let before): NoticeTexts.repeatEndsBefore(day(before))
        }
    }

    private func restored(_ kind: TrashKind) -> String {
        switch kind {
        case .task: NoticeTexts.taskRestored
        case .list: NoticeTexts.listRestored
        case .tag: NoticeTexts.tagRestored
        }
    }

    /// "Mon 23 Nov": the day the command computed on the device's clock.
    private func day(_ epochDay: Int) -> String { formatDay(epochDay, .chip, locale()) }

    /// The notice of a rejected mutation (the web's `rejectNotice`), nil for none: a `task_tag` PURGE rejected
    /// `NOT_FOUND` means another device removed the link first, so the wanted state holds.
    nonisolated static func rejectNotice(_ r: Rejection) -> String? {
        if r.mutation.entity == .taskTag, r.mutation.op == .purge, r.code == .notFound { return nil }
        return NoticeTexts.reject(r.code)
    }
}

/// The shell's words (Android's `shell_strings.xml`, the web's `REJECT_MESSAGES`), from the app's string catalog;
/// English where it has none.
nonisolated enum NoticeTexts {
    static var undo: String { String(localized: "Undo") }
    static var failed: String { String(localized: "Couldn't do that") }
    static var completed: String { String(localized: "Completed") }
    static func completedNext(_ day: String) -> String { String(localized: "Completed · next \(day)") }
    static var completedSeriesEnded: String { String(localized: "Completed · the series ended") }
    static var wontDo: String { String(localized: "Won't do") }
    static func wontDoNext(_ day: String) -> String { String(localized: "Won't do · next \(day)") }
    static var wontDoSeriesEnded: String { String(localized: "Won't do · the series ended") }
    static var reopened: String { String(localized: "Reopened") }
    static var taskDeleted: String { String(localized: "Task deleted") }
    static var occurrenceDeleted: String { String(localized: "Occurrence deleted") }
    static func repeatEndsBefore(_ day: String) -> String { String(localized: "Repeat ends before \(day)") }
    static var listDeleted: String { String(localized: "List deleted") }
    static var tagDeleted: String { String(localized: "Tag deleted") }
    static var taskRestored: String { String(localized: "Task restored") }
    static var listRestored: String { String(localized: "List restored") }
    static var tagRestored: String { String(localized: "Tag restored") }
    static var movedToBacklog: String { String(localized: "Moved to backlog") }
    static var movedOutOfBacklog: String { String(localized: "Moved out of backlog") }
    static var convertedToNote: String { String(localized: "Converted to note") }
    static var convertedToTask: String { String(localized: "Converted to task") }
    static var skipped: String { String(localized: "Skipped") }
    static func skippedNext(_ day: String) -> String { String(localized: "Skipped · next \(day)") }
    static var moved: String { String(localized: "Moved") }
    static var rescheduled: String { String(localized: "Rescheduled") }
    static var scheduled: String { String(localized: "Scheduled") }
    static var priorityChanged: String { String(localized: "Priority changed") }
    static var dateRemoved: String { String(localized: "Date removed") }

    /// One sentence per reject code (web/src/lib/commands/messages.ts `REJECT_MESSAGES`).
    static func reject(_ code: PbRejectCode) -> String {
        switch code {
        case .deleted: String(localized: "That item was deleted on another device.")
        case .notFound: String(localized: "That item no longer exists.")
        case .invalid: String(localized: "That change is not valid.")
        case .depthExceeded: String(localized: "Items cannot be nested that deeply.")
        case .cycle: String(localized: "An item cannot be moved into itself.")
        case .inboxImmutable: String(localized: "The Inbox cannot be changed.")
        case .hasChildren: String(localized: "That item still has items inside it.")
        case .forbidden: String(localized: "You are not allowed to change that item.")
        case .quotaExceeded: String(localized: "Not enough space for this file.")
        case .paymentRequired: String(localized: "Your access has ended. Choose a plan to keep editing.")
        case .unspecified, .UNRECOGNIZED: String(localized: "The server rejected a change.")
        }
    }
}
