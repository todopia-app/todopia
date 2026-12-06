// Port of apps/android/model/src/main/kotlin/com/todopia/model/task/TaskBuilders.kt
// The mutation builders of web/src/lib/model/task.ts (createTask, renameTask, setDone, closeTask, setDescription,
// moveTask, setTaskList, setPriority, setReminders, trashTask). Server-owned task fields (`completed_at`, `deleted_at`,
// `created_at`, ...) are never sent: the server derives them.
public import TPProto

/// What `createTask` writes. A subtask passes `parentTaskId` and its parent's `listId` (a subtask's list is its
/// parent's; the server normalises it anyway).
public struct NewTask: Sendable {
    /// A client-made id (the keyboard draft focuses the card it creates); nil = a fresh one from `idGen`.
    public var id: String?
    public var listId: String
    public var title: String
    public var sortKey: String
    public var priority: Int
    public var parentTaskId: String
    /// Written as `setSchedule` writes it; nil or `.none` leaves the task unscheduled. The caller checks
    /// `validSchedule`.
    public var schedule: Schedule?
    /// A backlog task (the backlog's add rows, a subtask of a backlog parent; the caller gives it no schedule), a closed
    /// one (a completed occurrence's copy, done or won't do) or a note (a note's duplicate; the caller gives it none of
    /// the fields the notes invariant clears); default to-do.
    public var status: PbTaskStatus
    /// Markdown (a repeat copy carries the series' description); written and masked only when not empty.
    public var descriptionMd: String
    /// The defaults of the schedule's kind or a detached copy's list; written in canonical order and masked only when
    /// not empty, with a schedule and valid for its kind (`canonical`, the schedule's kind): an invalid list would make
    /// the server refuse the whole CREATE, one of the other kind would be dropped by its `Normalize`, so either is left
    /// out.
    public var reminders: [Reminder]
    /// The header order key (a detached occurrence dropped at a place in the header); written and masked only when not
    /// empty.
    public var headerSortKey: String
    /// A cover (a repeat copy carries the series'); masked only when given.
    public var cover: PbTaskCover?

    public init(
        id: String? = nil,
        listId: String,
        title: String,
        sortKey: String,
        priority: Int = Priority.none,
        parentTaskId: String = "",
        schedule: Schedule? = nil,
        status: PbTaskStatus = .todo,
        descriptionMd: String = "",
        reminders: [Reminder] = [],
        headerSortKey: String = "",
        cover: PbTaskCover? = nil
    ) {
        self.id = id
        self.listId = listId
        self.title = title
        self.sortKey = sortKey
        self.priority = priority
        self.parentTaskId = parentTaskId
        self.schedule = schedule
        self.status = status
        self.descriptionMd = descriptionMd
        self.reminders = reminders
        self.headerSortKey = headerSortKey
        self.cover = cover
    }
}

/// The CREATE of a task. The mask is the web's, in its order: list, parent, title, description, status, priority,
/// schedule, reminders, sort key, header key, cover.
public func createTask(_ o: NewTask, idGen: () -> String) -> PbMutation {
    let id = o.id ?? idGen()
    let schedule = o.schedule.flatMap { $0 == .none ? nil : $0 }
    let described = !o.descriptionMd.isEmpty
    let reminders = schedule != nil ? canonical(o.reminders) : nil
    let reminded = reminders.map { r in !r.isEmpty && r[0].kind == schedule.flatMap(reminderKind(of:)) } ?? false
    let headed = !o.headerSortKey.isEmpty
    var row = PbTask()
    row.id = id
    row.listID = o.listId
    row.parentTaskID = o.parentTaskId
    row.title = o.title
    row.descriptionMd = described ? o.descriptionMd : ""
    row.status = o.status
    row.priority = UInt32(truncatingIfNeeded: o.priority)
    row.scheduleKind = .none
    row.sortKey = o.sortKey
    row.headerSortKey = headed ? o.headerSortKey : ""
    if let cover = o.cover { row.cover = cover }
    if let schedule { row.setSchedule(schedule) }
    if reminded, let reminders { row.reminders = toPb(reminders) }
    var paths = ["list_id"]
    if !o.parentTaskId.isEmpty { paths.append("parent_task_id") }
    paths.append("title")
    if described { paths.append("description_md") }
    paths.append("status")
    paths.append("priority")
    if schedule != nil { paths += schedulePaths } else { paths.append("schedule_kind") }
    if reminded { paths.append("reminders") }
    paths.append("sort_key")
    if headed { paths.append("header_sort_key") }
    if o.cover != nil { paths.append("cover") }
    var m = mutation(id: id, entity: .task, op: .create, paths: paths)
    m.task = row
    return m
}

public func renameTask(_ task: PbTask, _ title: String) -> PbMutation {
    updateTask(task) { p in p.set("title") { $0.title = title } }
}

/// Status only: the server sets and clears `completed_at` itself.
public func setDone(_ task: PbTask, _ done: Bool) -> PbMutation { closeOrReopen(task, done ? .done : .todo) }

/// Closes the task as done or won't do; status only (the server keeps `completed_at` from one closed status to the
/// other).
public func closeTask(_ task: PbTask, _ status: PbTaskStatus) -> PbMutation {
    precondition(isClosedStatus(status), "not a closed status: \(status)")
    return closeOrReopen(task, status)
}

private func closeOrReopen(_ task: PbTask, _ status: PbTaskStatus) -> PbMutation {
    updateTask(task) { p in p.set("status") { $0.status = status } }
}

/// The markdown description as the editor serialised it (the caller never rewrites it unless the user edited it).
public func setDescription(_ task: PbTask, _ descriptionMd: String) -> PbMutation {
    updateTask(task) { p in p.set("description_md") { $0.descriptionMd = descriptionMd } }
}

/// Move to a list, under a parent (nil = top level) and to a position. The caller states the whole target and the
/// parent is used exactly as passed: a list change without a new parent (`task.pickList`, a drop on a list header)
/// passes nil. Only what changes is masked, but `list_id` goes with every list OR parent change, so the destination
/// list is pinned even when the task's own local list lags behind its parent's (the server cascades a parent's list
/// move to its subtasks; the optimistic view does not). `sort_key` is masked when it changes, or alone when nothing
/// else does (never an empty mask).
public func moveTask(_ task: PbTask, listId: String, parentTaskId: String?, sortKey: String) -> PbMutation {
    let parent = parentTaskId ?? ""
    let parentChanged = parent != task.parentTaskID
    return updateTask(task) { p in
        // The row carries the whole target; only what changes is masked.
        p.write {
            $0.listID = listId
            $0.parentTaskID = parent
            $0.sortKey = sortKey
        }
        if listId != task.listID || parentChanged { p.mask("list_id") }
        if parentChanged { p.mask("parent_task_id") }
        if sortKey != task.sortKey || (listId == task.listID && !parentChanged) { p.mask("sort_key") }
    }
}

/// `list_id` alone: a subtask following its parent into another list (`subtreeListMoves`).
public func setTaskList(_ task: PbTask, _ listId: String) -> PbMutation {
    updateTask(task) { p in p.set("list_id") { $0.listID = listId } }
}

public func setPriority(_ task: PbTask, _ priority: Int) -> PbMutation {
    updateTask(task) { p in p.set("priority") { $0.priority = UInt32(truncatingIfNeeded: priority) } }
}

/// One UPDATE masking `reminders` with `list` in canonical order. Nil when unchanged, when the server would refuse it
/// (not canonical), or when not empty while the task has no schedule or a schedule of the other kind, which the server's
/// `Normalize` would drop (the optimistic view would disagree). The command's own guards are its business (a live,
/// scheduled task; a done one may still have its reminders set).
public func setReminders(_ task: PbTask, _ list: [Reminder]) -> PbMutation? {
    guard let next = canonical(list) else { return nil }
    let kind: ReminderKind? = switch task.scheduleKind {
    case .timed: .timed
    case .allDay: .allDay
    default: nil
    }
    if let first = next.first, first.kind != kind { return nil }
    if sameReminders(next, remindersOf(task.reminders)) { return nil }
    return updateTask(task) { p in p.set("reminders") { $0.reminders = toPb(next) } }
}

/// Soft delete (trash); the runner gives every DELETE a fresh batch id (the server rejects one without).
public func trashTask(_ task: PbTask) -> PbMutation { deleteOf(.task, task.id) }
