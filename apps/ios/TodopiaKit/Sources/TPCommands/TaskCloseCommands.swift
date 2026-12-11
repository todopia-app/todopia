// Port of apps/android/commands/src/main/kotlin/com/todopia/commands/TaskCloseCommands.kt
// web/src/lib/commands/defs/task.ts: task.toggleDone, task.toggleWontDo (donePlan, wontDoPlan, closeStep, doneToToday,
// reopenStep),
// task.delete, task.deleteRepeat (deleteSeries, deleteRepeatStep), task.toggleBacklog (backlogMove, backlogPlan) — the
// single forms (`{items}` sets are not in v1).
import TPModel
import TPProto

public enum TaskCloseCommands {
    /// A task and, for a series, the occurrence it acts at (its current one when the subject names none).
    private struct Item {
        let t: PbTask
        let occurrence: String?
    }

    /// The subject as an occurrence-acting command reads it (R4); nil when its task is gone or its occurrence stale.
    private static func item(_ ctx: CommandContext, _ s: Subject) -> Item? {
        guard let t = ctx.liveSubject(s.id, s.occurrence) else { return nil }
        return Item(t: t, occurrence: s.occurrence ?? currentOccurrence(t))
    }

    /// A note is never done (ADR 0030): no item.
    private static func closable(_ ctx: CommandContext, _ s: Subject) -> Item? {
        guard let i = item(ctx, s), !i.t.isNote else { return nil }
        return i
    }

    /// The closing as `status` in one step: a task with its open subtree (`closeTree`), a series' occurrence by a closed
    /// copy and the series' advance or the occurrence's exdate (A16). A completed task, or a completed occurrence's
    /// copy, moves to today in the same step unless the user turned it off (`doneToToday`).
    private static func closeStep(_ ctx: CommandContext, _ i: Item, _ status: PbTaskStatus) throws -> CommandResult? {
        let celebrates = status == .done
        let p = Projection(ctx.reader)
        // Owner 2026-12-11: a completed task (a completed occurrence's copy) moves to today, unless the user turned it
        // off.
        let toTodayOn = celebrates && ctx.prefs.moveDoneToToday
        func toToday(_ id: String) {
            guard toTodayOn, let t = p.task(id), let m = doneToToday(t, ctx.scheduleCtx) else { return }
            p.add([m])
        }
        guard let occurrence = i.occurrence else {
            let celebrate = celebrates ? [i.t.id] : []
            p.add(closeTree(ctx.reader, i.t, status))
            toToday(i.t.id)
            return .data(
                mutations: p.mutations,
                info: .closed(Closed(status: status, celebrate: celebrate, notice: nil, select: nil))
            )
        }
        let copyId = ctx.idGen()
        guard let r = try closeOccurrenceMutations(
            ctx.reader,
            i.t,
            status,
            today: ctx.seriesDay(i.t),
            copyId: copyId,
            date: occurrence
        ), !r.mutations.isEmpty else { return nil }
        p.add(r.mutations)
        let copied = creates(r.mutations, copyId)
        if copied { toToday(copyId) }
        // No next and no copy: the last occurrence closed the task itself.
        let notice: OccurrenceNotice = if let next = r.next {
            .next(day: ctx.chipDay(i.t, next))
        } else if copied {
            .copyClosed
        } else {
            .seriesEnded
        }
        let celebrate: [String] = !celebrates ? [] : copied ? [i.t.id, copyId] : [i.t.id]
        return .data(
            mutations: p.mutations,
            info: .closed(Closed(status: status, celebrate: celebrate, notice: notice, select: copied ? copyId : nil))
        )
    }

    /// A completed task to the day it is completed (owner 2026-12-11, `settings.moveDoneToToday`): the week's done
    /// tasks show where they were done. A dated task keeps its time of day (`pickDay`), an undated one becomes all-day
    /// today; one whose days already hold today, and a series (its date is the rule's start: only an occurrence's copy
    /// moves), stay. Its reminders are not touched (a closed task fires none). Nil when nothing moves.
    private static func doneToToday(_ t: PbTask, _ c: ScheduleCtx) -> PbMutation? {
        if !t.rrule.isEmpty { return nil }
        let s = scheduleOf(t)
        let day = today(c)
        if let days = daysOf(s, c.zone), days.from <= day, day <= days.to { return nil }
        let next = pickDay(s, day, c)
        return validSchedule(next) ? setSchedule(t, next) : nil
    }

    /// The reopen of a closed task as `reopenChain` reopens it (A9, C6): under a backlog parent as backlog with its day
    /// lost, otherwise to-do with its day kept; in the backlog panel (C1) an undated task as backlog.
    private static func reopenStep(_ ctx: CommandContext, _ t: PbTask) -> CommandResult? {
        if !t.isClosed { return nil }
        let backlog = ctx.env.panel == .backlog && scheduleOf(t) == .none
        return stepOf(reopenChain(ctx.reader, t, backlog: backlog))
    }

    /// `x`: complete an open task (an occurrence by a done copy), else reopen it (a won't-do task reopens, never done).
    public static let toggleDone = Command<Subject>(
        "task.toggleDone",
        "Complete",
        available: { ctx, a in closable(ctx, a) != nil }
    ) { ctx, a in
        guard let i = closable(ctx, a) else { return nil }
        return i.t.isClosed ? reopenStep(ctx, i.t) : try closeStep(ctx, i, .done)
    }

    /// `shift+x` (ADR 0035): mark won't do what is not won't do, else reopen it. Never celebrates.
    public static let toggleWontDo = Command<Subject>(
        "task.toggleWontDo",
        "Won't do",
        available: { ctx, a in closable(ctx, a) != nil }
    ) { ctx, a in
        guard let i = closable(ctx, a) else { return nil }
        return i.t.isWontDo ? reopenStep(ctx, i.t) : try closeStep(ctx, i, .wontDo)
    }

    /// To the trash with its subtree, one undoable step; a repeating task asks which occurrences first
    /// (`.askDeleteScope`, then `task.deleteRepeat`).
    public static let delete = Command<Subject>(
        "task.delete",
        "Delete task",
        available: { ctx, a in item(ctx, a) != nil }
    ) { ctx, a in
        guard let i = item(ctx, a) else { return nil }
        if i.occurrence == nil {
            return .data(mutations: [trashTask(i.t)], info: .deleted(Deleted(.taskDeleted)))
        }
        return .effect(.askDeleteScope(subject: Subject(a.id, occurrence: a.occurrence), title: i.t.title))
    }

    /// A18: the delete question's answer at the occurrence. Only this: the occurrence skipped (an exdate, or the
    /// advance of the current one), the trash at the last one; All future: the rule ends the day before it, or the
    /// trash when it is the current one; All unfinished: the trash. Unavailable for a task that does not repeat.
    public static let deleteRepeat = Command<TaskDeleteRepeat>(
        "task.deleteRepeat",
        "Delete task",
        isInternal: true,
        available: { ctx, a in try deleteRepeatStep(ctx, a) != nil }
    ) { ctx, a in try deleteRepeatStep(ctx, a) }

    private static func deleteRepeatStep(_ ctx: CommandContext, _ a: TaskDeleteRepeat) throws -> CommandResult? {
        guard let i = item(ctx, Subject(a.id, occurrence: a.occurrence)), let date = i.occurrence,
              let step = deleteOccurrenceMutations(ctx.reader, i.t, a.scope, date: date, today: ctx.seriesDay(i.t)),
              !step.mutations.isEmpty else { return nil }
        if !step.seriesStays { return .data(mutations: step.mutations, info: .deleted(Deleted(.taskDeleted))) }
        let projection = Projection(ctx.reader)
        projection.add(step.mutations)
        // The series stays: the step only UPDATEs it.
        let after = projection.task(i.t.id) ?? i.t
        let notice: DeleteNotice = a.scope == .future
            ? .repeatEnds(beforeDay: ctx.chipDay(i.t, try epochDayOf(date)))
            : .occurrenceDeleted
        return .data(
            mutations: step.mutations,
            info: .deleted(Deleted(notice, select: seriesItem(after, currentOccurrence(after))))
        )
    }

    /// What `b` does to a task (A14): into the backlog (true), out of it (false), or nothing (nil).
    private static func backlogMove(_ r: any PlannerReader, _ t: PbTask) -> Bool? {
        // A note is never a backlog root (ADR 0030): it travels with its subtree only.
        if t.isClosed || t.isNote { return nil }
        if t.status != .backlog { return true }
        // A backlog subtask of a backlog parent cannot come out alone: its parent moves out first.
        let parent = t.parentTaskID.isEmpty ? nil : r.tasks[t.parentTaskID]
        return parent?.status == .backlog ? nil : false
    }

    /// `b` (M5a A14): the task and its subtree into the backlog (the schedules cleared on the way in), or out of it.
    public static let toggleBacklog = Command<TaskRef>(
        "task.toggleBacklog",
        "Move to backlog",
        available: { ctx, a in ctx.liveTask(a.id).flatMap { backlogMove(ctx.reader, $0) } != nil }
    ) { ctx, a in
        guard let t = ctx.liveTask(a.id), let into = backlogMove(ctx.reader, t) else { return nil }
        return stepOf(into ? toBacklog(ctx.reader, t) : fromBacklog(ctx.reader, t), info: .backlogMoved(into: into))
    }
}
