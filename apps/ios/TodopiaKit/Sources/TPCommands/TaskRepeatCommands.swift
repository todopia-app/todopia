// Port of apps/android/commands/src/main/kotlin/com/todopia/commands/TaskRepeatCommands.kt
// web/src/lib/commands/defs/task.ts: task.setRepeat (repeatChange), task.skipOccurrence (currentAfterSkip),
// task.detachOccurrence (M5b, ADR 0017).
import TPCore
import TPModel
import TPProto

public enum TaskRepeatCommands {
    /// A7 / A8 / A23: the repeat UPDATE for a live, open task (never a note; a subtask too, ADR 0068); no mode keeps
    /// the task's own. A rule dates an undated task today (A8), so a backlog subtask of a backlog parent takes none
    /// (C4).
    private static func repeatChange(_ ctx: CommandContext, _ a: TaskRepeat) -> (t: PbTask, m: PbMutation)? {
        guard let t = ctx.liveTask(a.id), !t.isClosed, !t.isNote else { return nil }
        let today = ctx.deviceToday()
        if !a.rrule.isEmpty && scheduleOf(t) == .none && ctx.dateRefused(t, .days(today, today)) { return nil }
        guard let m = setRepeatMutation(t, a.rrule, a.mode ?? repeatModeOf(t), today: today, defaults: ctx.defaults)
        else { return nil }
        return (t, m)
    }

    /// Set or clear the repeat. A backlog task is undated: the repeat dates it, so it leaves the backlog with its
    /// backlog subtree (A8, M5a A15). A date panel session's repeat changes coalesce among themselves (A27).
    public static let setRepeat = Command<TaskRepeat>("task.setRepeat", "Repeat") { ctx, a in
        guard let (t, m) = repeatChange(ctx, a) else { return nil }
        let out = t.status == .backlog ? fromBacklog(ctx.reader, t, includeSelf: false) : []
        let key = a.session.flatMap { $0.isEmpty ? nil : "repeat:\(a.id):\($0)" }
        return .data(mutations: [m] + out, coalesce: key)
    }

    /// The series' current occurrence after skipping `date` (`next` = the skip's next start).
    private static func currentAfterSkip(_ t: PbTask, _ date: String, _ next: EpochDay?) -> String? {
        date == currentOccurrence(t) ? next.map(isoOfEpochDay) : currentOccurrence(t)
    }

    /// A19: an exdate, or the series' advance at its current occurrence; unavailable at the last one. The skipped item
    /// is gone: a selection on it moves to the series' current one (`Skipped.select`, A21, C9).
    public static let skipOccurrence = Command<Subject>("task.skipOccurrence", "Skip this occurrence") { ctx, a in
        guard let t = ctx.liveSubject(a.id, a.occurrence),
              let r = skipOccurrenceMutations(ctx.reader, t, today: ctx.seriesDay(t), date: a.occurrence),
              !r.mutations.isEmpty else { return nil }
        let date = a.occurrence ?? currentOccurrence(t) ?? ""
        return .data(
            mutations: r.mutations,
            info: .skipped(Skipped(
                nextDay: r.next.map { ctx.chipDay(t, $0) },
                select: seriesItem(t, currentAfterSkip(t, date, r.next))
            ))
        )
    }

    /// A14 / A15: a to-do copy of the occurrence, which the UI opens and selects (`.detached`).
    public static let detachOccurrence = Command<Subject>(
        "task.detachOccurrence",
        "Edit this occurrence separately",
        available: { ctx, a in ctx.liveSubject(a.id, a.occurrence).flatMap { Series.of($0) } != nil }
    ) { ctx, a in
        guard let t = ctx.liveSubject(a.id, a.occurrence), let d = try ctx.detachStep(t, a.occurrence) else {
            return nil
        }
        return .data(mutations: d.mutations, info: .detached(holder: d.holder))
    }
}
