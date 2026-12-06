// Port of apps/android/model/src/main/kotlin/com/todopia/model/schedule/SetSchedule.kt (web/src/lib/model/schedule.ts
// `setSchedule`)
public import TPProto

/// One UPDATE masking `schedule_kind` and the five schedule fields (the other kind's cleared); a backlog task given a
/// date also becomes to-do (mirrors `planner.Normalize`), and a repeating task losing its date loses its repeat in the
/// same UPDATE (written explicitly, so undo restores it). A new date of a series moves its start and keeps the rule. The
/// reminders follow `remindersFor` with the user's defaults `d` (masked only when it writes them). Nil when unchanged.
/// The caller checks `validSchedule`.
public func setSchedule(_ t: PbTask, _ s: Schedule, _ d: ReminderDefaults = .none) -> PbMutation? {
    if sameSchedule(scheduleOf(t), s) { return nil }
    return updateTask(t) { p in
        p.schedule(s)
        if t.status == .backlog, s != .none { p.set("status") { $0.status = .todo } }
        if s == .none, !t.rrule.isEmpty { p.noRepeat() }
        if let r = remindersFor(t, s, d) { p.set("reminders") { $0.reminders = toPb(r) } }
    }
}
