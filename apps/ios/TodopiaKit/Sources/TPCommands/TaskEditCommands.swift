// Port of apps/android/commands/src/main/kotlin/com/todopia/commands/TaskEditCommands.kt
// web/src/lib/commands/defs/task.ts: task.create (createTarget, createPlan), task.rename, task.setDescription,
// task.setPriority, task.setCover, task.removeCover, task.useListCover (list covers spec §4.4); and
// web/src/lib/commands/convert-step.ts (task.toNote, task.toTask, one task).
import TPModel
import TPProto

public enum TaskEditCommands {
    private struct Target {
        let listId: String
        let parent: PbTask?
        let tagId: String?
    }

    /// Where `task.create` puts a task: under `parentId` (that live task's list, below the depth limit), else `listId`
    /// while that list is live, else the Inbox; a live `tagId` adds its link.
    private static func target(_ ctx: CommandContext, _ a: TaskCreate) -> Target? {
        let tag = a.tagId.flatMap { liveTag(ctx.reader, $0) != nil ? $0 : nil }
        if let parentId = a.parentId {
            guard let parent = ctx.liveTask(parentId) else { return nil }
            return taskDepth(ctx.reader, parent.id) < maxDepth ? Target(listId: parent.listID, parent: parent, tagId: tag)
                : nil
        }
        if let listId = a.listId {
            guard let l = ctx.reader.lists[listId], !l.hasDeletedAt else { return nil }
            return Target(listId: listId, parent: nil, tagId: tag)
        }
        return ctx.inboxId.map { Target(listId: $0, parent: nil, tagId: tag) }
    }

    private struct Plan {
        let target: Target
        let title: String
        let reopen: [PbMutation]
        let backlog: Bool
    }

    /// What `task.create` writes besides the task: the target, the parent chain's reopen (a new open subtask under a
    /// done parent reopens it, in the same step) and the status: backlog when asked (A16) or under a parent that is, or
    /// reopens as, backlog (A9, C2). Nil when nothing can be created: no target, an empty title, a taken id, an unknown
    /// priority, a description over the limit, or a schedule that is invalid or on a backlog task.
    private static func plan(_ ctx: CommandContext, _ a: TaskCreate) -> Plan? {
        guard let target = target(ctx, a) else { return nil }
        let title = cleanTitle(a.title)
        // A client-made id must be new: the store holds every task it knows, trashed or done.
        if title.isEmpty { return nil }
        if let id = a.id, ctx.reader.tasks[id] != nil { return nil }
        if !Priority.isValid(a.priority) || !fitsDescription(a.description) { return nil }
        let up = target.parent.map { reopenUnder(ctx.reader, $0.id) }
        let backlog = a.backlog || up?.status == .backlog
        if let s = a.schedule, backlog || !validSchedule(s) { return nil }
        return Plan(target: target, title: title, reopen: up?.mutations ?? [], backlog: backlog)
    }

    public static let create = Command<TaskCreate>(
        "task.create",
        "Create task",
        available: { ctx, a in plan(ctx, a) != nil }
    ) { ctx, a in
        guard let p = plan(ctx, a) else { return nil }
        let parent = p.target.parent
        // The whole index of the siblings (done and trashed rows included), so no key is repeated.
        let siblings = parent.map { ctx.reader.childrenOf($0.id) } ?? ctx.reader.tasksIn(p.target.listId)
        let keys = siblings.map(\.sortKey)
        let kind: ReminderKind? = switch a.schedule {
        case .timed?: .timed
        case .allDay?: .allDay
        default: nil
        }
        let created = createTask(
            NewTask(
                id: a.id,
                listId: p.target.listId,
                title: p.title,
                sortKey: a.top ? try startSortKey(keys) : try endSortKey(keys),
                priority: a.priority,
                parentTaskId: parent?.id ?? "",
                schedule: a.schedule,
                status: p.backlog ? .backlog : .todo,
                descriptionMd: a.description,
                // O3: the default of the schedule's kind (`createTask` writes it only with a schedule).
                reminders: kind.map { ctx.defaults.of($0) } ?? []
            ),
            idGen: ctx.idGen
        )
        let link = try p.target.tagId.map { [try addTag(created.id, $0)] } ?? []
        return .data(mutations: [created] + link + p.reopen, info: .taskCreated(id: created.id))
    }

    public static let rename = Command<TaskRename>("task.rename", "Rename task") { ctx, a in
        let title = cleanTitle(a.title)
        guard let t = ctx.liveTask(a.id), !title.isEmpty, title != t.title else { return nil }
        return stepOf(renameTask(t, title))
    }

    private static func descriptionChange(_ ctx: CommandContext, _ a: TaskDescription) -> PbTask? {
        guard let t = ctx.liveTask(a.id), !a.session.isEmpty, a.md != t.descriptionMd, fitsDescription(a.md) else {
            return nil
        }
        return t
    }

    /// One UPDATE of one field, so the saves of an editor session coalesce into one undo step (ADR 0008).
    public static let setDescription = Command<TaskDescription>("task.setDescription", "Edit description") { ctx, a in
        descriptionChange(ctx, a).map {
            .data(mutations: [TPModel.setDescription($0, a.md)], coalesce: "desc:\(a.id):\(a.session)")
        }
    }

    /// Available for every live task but a note (R2): the current priority is a no-op, not an unavailable row.
    public static let setPriority = Command<TaskPriority>(
        "task.setPriority",
        "Set priority",
        available: { ctx, a in Priority.isValid(a.priority) && ctx.liveTask(a.id)?.isNote == false }
    ) { ctx, a in
        guard let t = ctx.liveTask(a.id), !t.isNote, Priority.isValid(a.priority), Int(t.priority) != a.priority else {
            return nil
        }
        return stepOf(TPModel.setPriority(t, a.priority))
    }

    /// The picker's photo as the task's own cover (internal: the picker runs it); an equal cover is no step.
    public static let setCover = Command<TaskCoverSet>(
        "task.setCover",
        "Set cover",
        isInternal: true,
        available: { ctx, a in ctx.liveTask(a.id) != nil }
    ) { ctx, a in
        guard let t = ctx.liveTask(a.id), !coversEqual(t.coverOrNil, a.cover) else { return nil }
        return stepOf(TPModel.setCover(t, a.cover))
    }

    /// Available whenever a cover is shown (own or the list's). Under a list cover it writes `NONE` (the task then
    /// shows none), else it clears the field.
    public static let removeCover = Command<TaskRef>(
        "task.removeCover",
        "Remove cover",
        available: { ctx, a in ctx.liveTask(a.id).flatMap { shownCover($0, ctx.reader) } != nil }
    ) { ctx, a in
        stepOf(ctx.liveTask(a.id).flatMap { TPModel.removeCover($0, ctx.reader) })
    }

    /// Back to the list's cover: the task's field (own or `NONE`) is cleared; only while its list has a cover.
    public static let useListCover = Command<TaskRef>(
        "task.useListCover",
        "Use list cover",
        available: { ctx, a in
            ctx.liveTask(a.id).map { $0.hasCover && listCoverOf($0, ctx.reader) != nil } == true
        }
    ) { ctx, a in
        stepOf(ctx.liveTask(a.id).flatMap { TPModel.useListCover($0, ctx.reader) })
    }

    /// Convert to note (ADR 0030): the task's `noteFields`, a backlog task's backlog subtree leaving the backlog with
    /// it. The web's notice keys on the surface the user is on (a card or a backlog row disappears): the UI's.
    public static let toNote = Command<TaskRef>("task.toNote", "Convert to note") { ctx, a in
        guard let t = ctx.liveTask(a.id), !t.isNote else { return nil }
        return stepOf(convertToNote(ctx.reader, t))
    }

    /// Convert to task: the note becomes to-do, or backlog under a backlog parent (a done parent chain reopens).
    public static let toTask = Command<TaskRef>("task.toTask", "Convert to task") { ctx, a in
        guard let t = ctx.liveTask(a.id), t.isNote else { return nil }
        return stepOf(convertToTask(ctx.reader, t))
    }
}
