// Port of apps/android/feature/editor/src/main/kotlin/com/todopia/feature/editor/EditorTarget.kt
// What the editor opens on, and what it asks of the screen that hosts it.
public import TPCommands
public import TPCore
public import TPModel

/// What the editor opens on. Keep the same target while the editor is on screen: a new one re-targets it (the old
/// target's typing is saved first).
public enum EditorTarget: Hashable, Sendable {
    /// An existing task. `occurrence` (`YYYY-MM-DD`) is the upcoming occurrence of a repeating series the editor was
    /// opened from: its line shows, the checkbox completes it, and the menu skips or detaches it. The fields edited are
    /// the series'. A date that is not an upcoming occurrence now (or the current one) is the series itself.
    case task(id: String, occurrence: String? = nil)

    /// A task that does not exist yet. Nothing is created until the first non-empty title commit: exactly one
    /// `task.create` with the draft's schedule, in its list (the Inbox when nil) or under its parent (a subtask: its
    /// parent's list). Closing without a title creates nothing.
    case draft(EditorDraft)
}

/// A new task's context: when (a day, a time, a drawn schedule), where (a list, a parent).
public struct EditorDraft: Hashable, Sendable {
    /// When the new task is.
    public enum When: Hashable, Sendable {
        /// No date.
        case none
        /// All-day from `from` to `to` (epoch days on the device's wall clock): a tap on an all-day cell.
        case allDay(from: EpochDay, to: EpochDay)
        /// `minute` of `day` on the device's clock for the default duration of the user's settings: the ＋ on a day.
        case at(day: EpochDay, minute: Int)
        /// Exactly this schedule (a drawn slot on the calendar).
        case schedule(Schedule)
    }

    public var when: When
    public var listId: String?
    public var parentId: String?

    public init(when: When = .none, listId: String? = nil, parentId: String? = nil) {
        self.when = when
        self.listId = listId
        self.parentId = parentId
    }
}

/// What the editor asks of its host. Every member but `close` has a default that does nothing (or hides its control).
public struct EditorActions {
    /// The editor is done (a delete, Close, ⌘↩, the task gone elsewhere): dismiss the sheet. A drag-down dismissal is
    /// the sheet's own; the editor saves what was typed in both cases.
    public var close: @MainActor () -> Void
    /// Re-target the editor to another task (a subtask, a parent in the breadcrumbs, a detached copy).
    public var openTask: @MainActor (_ taskId: String, _ occurrence: String?) -> Void
    /// A command the editor ran returned this (closed, deleted, skipped, detached, backlog moved, date removed): show
    /// its notice with Undo.
    public var reported: @MainActor (StepInfo) -> Void
    /// A task was completed: the ids whose completion moment plays (the sound, a celebration).
    public var celebrate: @MainActor ([String]) -> Void
    /// The first reminder was set on a task: ask for the notifications permission if it is not granted yet.
    public var requestReminderPermission: @MainActor () -> Void
    /// The footer's calendar button (a saved task with a date): show the task's day, or the occurrence's. Nil hides it.
    public var showInCalendar: (@MainActor (_ taskId: String, _ occurrence: String?) -> Void)?
    /// "Set cover…" / "Change cover…": the cover picker the host shows over the editor. Nil (v1: covers are shown, not
    /// picked) hides the entries.
    public var pickCover: (@MainActor (_ taskId: String) -> Void)?
    /// A text field of the editor (the title, the description, a subtask or tag field) has the keyboard (true) or no
    /// longer has it (false): the host hands `⌘Z` / `⇧⌘Z` to the field's own typing undo meanwhile.
    public var editingChanged: @MainActor (_ editing: Bool) -> Void

    public init(
        close: @escaping @MainActor () -> Void,
        openTask: @escaping @MainActor (_ taskId: String, _ occurrence: String?) -> Void = { _, _ in },
        reported: @escaping @MainActor (StepInfo) -> Void = { _ in },
        celebrate: @escaping @MainActor ([String]) -> Void = { _ in },
        requestReminderPermission: @escaping @MainActor () -> Void = {},
        showInCalendar: (@MainActor (_ taskId: String, _ occurrence: String?) -> Void)? = nil,
        pickCover: (@MainActor (_ taskId: String) -> Void)? = nil,
        editingChanged: @escaping @MainActor (_ editing: Bool) -> Void = { _ in }
    ) {
        self.close = close
        self.openTask = openTask
        self.reported = reported
        self.celebrate = celebrate
        self.requestReminderPermission = requestReminderPermission
        self.showInCalendar = showInCalendar
        self.pickCover = pickCover
        self.editingChanged = editingChanged
    }
}
