// Port of apps/android/model/src/main/kotlin/com/todopia/model/note/Note.kt
// web/src/lib/model/note.ts (the notes invariant's builder) and web/src/lib/commands/convert-step.ts (the per-task
// mutations of Convert to note / Convert to task). ADR 0030.
public import TPProto

/// The notes invariant as one UPDATE's writes: `status` NOTE, and every field a note cannot have cleared - the schedule
/// as `setSchedule` clears it, the repeat, the reminders, the priority and the header key - each only when it differs
/// from `t`, so undo restores exactly what the conversion took. `completed_at` is server-written: never masked (the
/// server clears it for a note).
public func noteFields(_ t: PbTask) -> (inout TaskPatch) -> Void {
    { p in
        p.set("status") { $0.status = .note }
        if t.scheduleKind == .allDay || t.scheduleKind == .timed { p.schedule(.none) }
        if !t.rrule.isEmpty || !t.exdates.isEmpty { p.noRepeat() }
        if !t.reminders.isEmpty { p.set("reminders") { $0.reminders = [] } }
        if t.priority != 0 { p.set("priority") { $0.priority = 0 } }
        if !t.headerSortKey.isEmpty { p.set("header_sort_key") { $0.headerSortKey = "" } }
    }
}

/// Convert to note, one task (a series acts as its series): its `noteFields`, and a backlog task's backlog subtree
/// leaves the backlog with it, so no backlog task is left under a note. A set step applies these one task at a time on
/// a projection.
public func convertToNote(_ r: any PlannerReader, _ t: PbTask) -> [PbMutation] {
    [updateTask(t, noteFields(t))] + (t.status == .backlog ? fromBacklog(r, t, includeSelf: false) : [])
}

/// Convert to task, one note: to-do, or backlog under a backlog parent (`reopenUnder`: a done parent chain above it
/// reopens, like every path that makes an open task there).
public func convertToTask(_ r: any PlannerReader, _ t: PbTask) -> [PbMutation] {
    let up = reopenUnder(r, t.parentTaskID.isEmpty ? nil : t.parentTaskID)
    return [updateTask(t) { p in p.set("status") { $0.status = up.status } }] + up.mutations
}
