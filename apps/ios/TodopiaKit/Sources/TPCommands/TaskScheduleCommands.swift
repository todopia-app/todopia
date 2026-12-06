// Port of apps/android/commands/src/main/kotlin/com/todopia/commands/TaskScheduleCommands.kt
// web/src/lib/commands/defs/task.ts: task.setSchedule (gestureChange, scheduleChange), task.schedulePreset
// (presetChange), task.headerMove (headerMoveStep, headerKeyUpdates), task.unscheduleTo (unscheduleStep: a calendar
// card dropped on the Tasks screen), task.setReminders (remindersChange) — the single forms. `task.shift` (keyboard
// quarter hours) is a desktop gesture, not ported.
import TPModel
import TPProto

public enum TaskScheduleCommands {
    /// The date panel's schedule: one UPDATE of the schedule fields (and the status of a backlog task), so the changes
    /// of a panel session coalesce into one undo step (ADR 0008); a backlog task leaving by its first date takes its
    /// backlog subtree out in that step (A15). A step that also writes reminders (a first date, a kind change) masks
    /// them, so it is a step of its own when the session's first step did not. With an occurrence (a calendar gesture,
    /// A14) the occurrence detaches to the schedule, its own step (`.detached`).
    public static let setSchedule = Command<TaskSchedule>(
        "task.setSchedule",
        "Set schedule",
        available: { ctx, a in
            if let occurrence = a.occurrence {
                return try !a.session.isEmpty && ctx.occurrenceChange(a.id, occurrence) { _ in a.schedule } != nil
            }
            return ctx.scheduleChange(a.id, a.schedule, session: a.session) != nil
        }
    ) { ctx, a in
        if let occurrence = a.occurrence {
            if a.session.isEmpty { return nil }
            guard let c = try ctx.occurrenceChange(a.id, occurrence, { _ in a.schedule }) else { return nil }
            return try ctx.detachTo(c, occurrence)
        }
        guard let t = ctx.scheduleChange(a.id, a.schedule, session: a.session),
              let m = TPModel.setSchedule(t, a.schedule, ctx.defaults) else { return nil }
        return .data(
            mutations: [m] + leavingBacklog(ctx.reader, t, a.schedule),
            coalesce: "sched:\(a.id):\(a.session)"
        )
    }

    /// The task and the schedule a preset gives it, when that differs and is valid. With an occurrence the preset
    /// starts from that occurrence's schedule (A14; "clear" is refused there).
    private static func presetChange(_ ctx: CommandContext, _ a: TaskPreset) throws -> OccurrenceChange? {
        let c = ctx.scheduleCtx
        if let occurrence = a.occurrence {
            return try ctx.occurrenceChange(a.id, occurrence) { preset(a.preset, $0, c) }
        }
        guard let t = ctx.liveTask(a.id), !t.isNote else { return nil }
        let current = scheduleOf(t)
        let next = preset(a.preset, current, c)
        let changes = !sameSchedule(current, next) && validSchedule(next) && !ctx.dateRefused(t, next)
        return changes ? OccurrenceChange(t: t, next: next) : nil
    }

    /// Today, Tomorrow, Next week, Remove date: one normal undo step per choice (no coalescing). Remove date says
    /// `.dateRemoved` (the phone's "Date removed" notice; the editor's "Remove from calendar" runs it).
    public static let schedulePreset = Command<TaskPreset>(
        "task.schedulePreset",
        "Set date",
        available: { ctx, a in try presetChange(ctx, a) != nil }
    ) { ctx, a in
        guard let c = try presetChange(ctx, a) else { return nil }
        if let occurrence = a.occurrence { return try ctx.detachTo(c, occurrence) }
        guard let m = TPModel.setSchedule(c.t, c.next, ctx.defaults) else { return nil }
        return .data(
            mutations: [m] + leavingBacklog(ctx.reader, c.t, c.next),
            info: c.next == .none ? .dateRemoved : nil
        )
    }

    /// The UPDATEs of a drop's header keys (task id and key, in order; every id names a live task: a group's bars).
    private static func headerKeyUpdates(_ ctx: CommandContext, _ writes: [Keyed]) -> [PbMutation] {
        let tasks = ctx.reader.tasks
        return writes.compactMap { w in tasks[w.id].map { setHeaderKey($0, w.sortKey) } }
    }

    /// A sentinel id for a copy that does not exist yet (task ids are UUIDs, never empty).
    private static let newCopy = ""

    /// The key `id` takes in `writes`, removed from them.
    private static func take(_ id: String, from writes: inout [Keyed]) -> String? {
        guard let i = writes.firstIndex(where: { $0.id == id }) else { return nil }
        return writes.remove(at: i).sortKey
    }

    /// `task.headerMove`'s step: a detach to a copy at the place (an occurrence dragged to another day), a schedule
    /// change with the moved task's key (a task dragged to another day), or the keys of a reorder in place (an
    /// occurrence's reorder writes the series). Nil when nothing would change.
    private static func headerMoveStep(_ ctx: CommandContext, _ a: TaskHeaderMove) throws -> CommandResult? {
        guard let t = ctx.liveTask(a.id), !t.isNote, !a.session.isEmpty else { return nil }
        let group = ctx.headerGroup(a.day)
        if let schedule = a.schedule, let occurrence = a.occurrence {
            if let c = try ctx.occurrenceChange(a.id, occurrence, { _ in schedule }) {
                // The copy is not in the group yet, so the drop always writes its key.
                guard var writes = try headerDropKeys(group, moved: newCopy, after: a.after) else { return nil }
                let key = take(newCopy, from: &writes) ?? ""
                guard let d = try ctx.detachStep(c.t, occurrence, schedule: c.next, headerSortKey: key) else {
                    return nil
                }
                return .data(mutations: d.mutations + headerKeyUpdates(ctx, writes), info: .detached(holder: d.holder))
            }
        } else if let schedule = a.schedule {
            // As the web: no default reminders on this path (`setSchedule` without the user's defaults).
            if let moved = ctx.scheduleChange(a.id, schedule, session: a.session),
               let m = TPModel.setSchedule(moved, schedule) {
                var writes = try headerDropKeys(group, moved: moved.id, after: a.after) ?? []
                let key = take(moved.id, from: &writes)
                let first = key.map { m.withHeaderKey($0) } ?? m
                return .data(
                    mutations: [first] + leavingBacklog(ctx.reader, moved, schedule) + headerKeyUpdates(ctx, writes)
                )
            }
        }
        guard let writes = try headerDropKeys(group, moved: t.id, after: a.after),
              group.contains(where: { $0.task == t.id }) else { return nil }
        return stepOf(headerKeyUpdates(ctx, writes))
    }

    /// The header order (ADR 0021): one undo step, no coalescing; a detached occurrence's copy takes the place.
    public static let headerMove = Command<TaskHeaderMove>(
        "task.headerMove",
        "Move in all-day row",
        available: { ctx, a in try headerMoveStep(ctx, a) != nil }
    ) { ctx, a in try headerMoveStep(ctx, a) }

    /// `task.unscheduleTo`'s step (calendar-to-sidebar spec): the schedule cleared (its reminders with it, M5c) and the
    /// panel's target applied to the task as it was; a target that changes nothing leaves the clearing alone. Nil for a
    /// trashed, missing, unscheduled or repeating task (owner: unscheduling a series would delete its rule) and for a
    /// refused target.
    private static func unscheduleStep(_ ctx: CommandContext, _ a: TaskUnscheduleTo) throws -> [PbMutation]? {
        guard let t = ctx.liveTask(a.id), t.rrule.isEmpty, let clear = TPModel.setSchedule(t, .none) else { return nil }
        let place: [PbMutation]
        switch a.to {
        case let .move(listId, parentId, index):
            if index < 0 || !canNest(ctx.reader, a.id, newParentId: parentId, listId: listId) { return nil }
            place = try TaskPlaceCommands.moveStep(ctx, t, listId: listId, parentId: parentId, index: index)
        case let .priority(p):
            if !Priority.isValid(p) { return nil }
            place = Int(t.priority) == p ? [] : [TPModel.setPriority(t, p)]
        case let .retag(from, to):
            guard let ms = try retagMutations(ctx.reader, a.id, from: from, to: to) else { return nil }
            place = ms
        }
        return [clear] + place
    }

    /// "Remove date and move": one undo step that restores the date, its reminders and the place.
    public static let unscheduleTo = Command<TaskUnscheduleTo>(
        "task.unscheduleTo",
        "Remove date and move",
        available: { ctx, a in try unscheduleStep(ctx, a) != nil }
    ) { ctx, a in stepOf(try unscheduleStep(ctx, a)) }

    /// M5c A27: the live, scheduled task's reminders (canonical, of the schedule's kind, changed); never a note.
    private static func remindersChange(_ ctx: CommandContext, _ a: TaskReminders) -> PbMutation? {
        guard let t = ctx.liveTask(a.id), !t.isNote, t.isScheduled else { return nil }
        return TPModel.setReminders(t, a.reminders)
    }

    /// The changes of one date-panel session coalesce into one undo step; reminders are the series' field (A26).
    public static let setReminders = Command<TaskReminders>("task.setReminders", "Set reminders") { ctx, a in
        guard let m = remindersChange(ctx, a) else { return nil }
        let key = a.session.flatMap { $0.isEmpty ? nil : "remind:\(a.id):\($0)" }
        return .data(mutations: [m], coalesce: key)
    }
}
