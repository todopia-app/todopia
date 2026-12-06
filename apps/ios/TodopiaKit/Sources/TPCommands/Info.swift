// Port of apps/android/commands/src/main/kotlin/com/todopia/commands/Info.kt
// What the web's commands tell the UI through `ctx.ui` (notify, select, completed, ask, confirm, pickList), as values: a
// data step's `info` or an effect. Kotlin passes `Any?`; here both are closed enums, so the UI switches over every case.
// The UI localises the texts; the web's wording is in each comment.
public import TPModel
public import TPProto

/// What the UI shows about a data step (Kotlin's `CommandResult.Data.info`).
public enum StepInfo: Hashable, Sendable {
    /// `task.create`: the task it made (the editor or the draft focuses it).
    case taskCreated(id: String)
    /// `task.toggleDone` / `task.toggleWontDo` closing a task.
    case closed(Closed)
    /// A delete's notice (with Undo).
    case deleted(Deleted)
    /// `task.toggleBacklog`: "Moved to backlog" / "Moved out of backlog" (the rows leave the view).
    case backlogMoved(into: Bool)
    /// `task.schedulePreset` clear ("Remove date"): the task left the calendar ("Date removed", with Undo).
    case dateRemoved
    /// An occurrence detached (A14, A15): `holder` holds it now (the copy, or the series at its last occurrence).
    case detached(holder: String)
    /// `task.skipOccurrence`: "Skipped · next Mon 23 Nov".
    case skipped(Skipped)
    /// "List deleted" (with Undo).
    case listDeleted
    /// "Tag deleted" (with Undo).
    case tagDeleted
    /// "List / Task / Tag restored" (with Undo).
    case restored(TrashKind)
    /// `settings.completionSound`: play the chosen sound (even the current one).
    case previewSound(CompletionSoundChoice)
    /// `settings.defaultReminders` with reminders, not quiet: "Default reminder set" with a "Turn on notifications"
    /// action.
    case defaultReminderSet
    /// `settings.showMotto` hiding it outside Settings: "Motto hidden. Show it again in Settings." (with Undo).
    case mottoHidden
}

/// What the UI carries out for an effect (Kotlin's `CommandResult.Effect.value`); then it runs the internal data half.
public enum CommandEffect: Hashable, Sendable {
    /// `task.delete` on a repeating task: ask which occurrences (A18), then run `task.deleteRepeat`.
    case askDeleteScope(subject: Subject, title: String)
    /// `task.pickList`: pick a list, then run `task.move` to its top level at `TaskMove.end`.
    case pickList(id: String)
    /// `list.delete` on a list that holds something: confirm, then run `list.trash`.
    case confirmListDelete(id: String, lists: Int, tasks: Int)
    /// `tag.delete` on a tag tasks carry: confirm, then run `tag.trash`.
    case confirmTagDelete(id: String, tasks: Int)
    /// `trash.purge`: confirm (`nested`: "and what was deleted from it before"), then run `trash.purgeNow`.
    case confirmPurge(root: TrashRoot, nested: Bool)
    /// `trash.empty`: confirm, then run `trash.emptyNow`.
    case confirmEmpty(entries: Int)
    /// `settings.completionSound` on the current sound: play it (nothing to write).
    case previewSound(CompletionSoundChoice)
    /// `calendar.toggleNightOpen`: expand or collapse the hidden night on this device (the calendar's view state).
    case toggleNightOpen
}

/// `task.toggleDone` / `task.toggleWontDo` closing a task: `celebrate` the ids a completion moment celebrates (empty
/// for won't do, which never celebrates; the closed copy of an occurrence with its series); `notice` for an occurrence
/// (the web shows it with Undo); `select` the closed copy a selection on that occurrence moves to (A21).
public struct Closed: Hashable, Sendable {
    public let status: PbTaskStatus
    public let celebrate: [String]
    public let notice: OccurrenceNotice?
    public let select: String?

    public init(status: PbTaskStatus, celebrate: [String], notice: OccurrenceNotice?, select: String?) {
        self.status = status
        self.celebrate = celebrate
        self.notice = notice
        self.select = select
    }
}

/// What closing an occurrence says ("Completed · next Mon 23 Nov", "Completed", "Completed · the series ended").
public enum OccurrenceNotice: Hashable, Sendable {
    /// The series goes on: its next occurrence's day (epoch day on the device's clock).
    case next(day: Int)
    /// A virtual occurrence closed by a copy; no next is known.
    case copyClosed
    /// The last occurrence closed the task itself.
    case seriesEnded
}

/// A delete's notice and, when the series stays, the item a selection on the removed occurrence moves to (C9).
public struct Deleted: Hashable, Sendable {
    public let notice: DeleteNotice
    public let select: Subject?

    public init(_ notice: DeleteNotice, select: Subject? = nil) {
        self.notice = notice
        self.select = select
    }
}

public enum DeleteNotice: Hashable, Sendable {
    /// "Task deleted".
    case taskDeleted
    /// "Occurrence deleted".
    case occurrenceDeleted
    /// "Repeat ends before Mon 23 Nov": the day (epoch day on the device's clock) of the first occurrence gone.
    case repeatEnds(beforeDay: Int)
}

/// `task.skipOccurrence`: the next day (`nextDay`, on the device's clock) and where a selection goes.
public struct Skipped: Hashable, Sendable {
    public let nextDay: Int?
    public let select: Subject

    public init(nextDay: Int?, select: Subject) {
        self.nextDay = nextDay
        self.select = select
    }
}
