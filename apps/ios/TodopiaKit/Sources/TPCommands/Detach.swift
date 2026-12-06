// Port of apps/android/commands/src/main/kotlin/com/todopia/commands/Detach.kt
// web/src/lib/commands/defs/task.ts `detachStep`, `occurrenceChange`, `dateRefused`, `scheduleChange`,
// `leavingBacklog`: the pieces the schedule and repeat commands share.
import TPModel
import TPProto

/// A detach's mutations and the task that holds the occurrence afterwards (the copy, or the series at its last one).
struct DetachStep {
    let mutations: [PbMutation]
    let holder: String
}

/// A series and the schedule its occurrence takes.
struct OccurrenceChange {
    let t: PbTask
    let next: Schedule
}

extension CommandContext {
    /// A14: the occurrence `date` of `t` detached into a to-do copy at `schedule` (default its own) with a fresh id.
    func detachStep(
        _ t: PbTask,
        _ date: String?,
        schedule: Schedule? = nil,
        headerSortKey: String = ""
    ) throws -> DetachStep? {
        let copyId = idGen()
        guard let ms = try detachOccurrenceMutations(
            reader,
            t,
            today: seriesDay(t),
            copyId: copyId,
            date: date,
            schedule: schedule,
            defaults: defaults,
            headerSortKey: headerSortKey
        ) else { return nil }
        return DetachStep(mutations: ms, holder: creates(ms, copyId) ? copyId : t.id)
    }

    /// The occurrence's schedule after `change` (A14: a gesture, a preset), when it is a valid, different date.
    func occurrenceChange(
        _ id: String,
        _ occurrence: String,
        _ change: (Schedule) -> Schedule?
    ) throws -> OccurrenceChange? {
        guard let t = liveSubject(id, occurrence), let s = Series.of(t) else { return nil }
        let current = s.occurrenceSchedule(try epochDayOf(occurrence))
        guard let next = change(current) else { return nil }
        if next != .none && validSchedule(next) && !sameSchedule(current, next) { return OccurrenceChange(t: t, next: next) }
        return nil
    }

    /// The detach by a schedule change (each its own step, A14); the selection follows to the holder (A21).
    func detachTo(_ c: OccurrenceChange, _ date: String) throws -> CommandResult? {
        try detachStep(c.t, date, schedule: c.next).map {
            .data(mutations: $0.mutations, info: .detached(holder: $0.holder))
        }
    }

    /// C4 (with A14): a backlog subtask of a backlog parent cannot leave alone, so it takes no date: its parent moves
    /// out first.
    func dateRefused(_ t: PbTask, _ next: Schedule) -> Bool {
        if t.status != .backlog || next == .none || t.parentTaskID.isEmpty { return false }
        return reader.tasks[t.parentTaskID]?.status == .backlog
    }

    /// The task when `schedule` is a valid, different date it may take (a session given; never a note).
    func scheduleChange(_ id: String, _ schedule: Schedule, session: String) -> PbTask? {
        guard let t = liveTask(id), !t.isNote, !session.isEmpty, validSchedule(schedule),
              !sameSchedule(scheduleOf(t), schedule), !dateRefused(t, schedule) else { return nil }
        return t
    }
}

/// A15: a backlog task given a date takes its backlog descendants out too (its own status is in `setSchedule`'s
/// UPDATE).
func leavingBacklog(_ r: any PlannerReader, _ t: PbTask, _ next: Schedule) -> [PbMutation] {
    t.status == .backlog && next != .none ? fromBacklog(r, t, includeSelf: false) : []
}
