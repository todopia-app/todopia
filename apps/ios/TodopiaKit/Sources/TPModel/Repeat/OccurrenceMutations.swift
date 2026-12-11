// Port of apps/android/model/src/main/kotlin/com/todopia/model/repeat/OccurrenceMutations.kt
// The mutation-building half of web/src/lib/model/repeat.ts (copyOf, exdate, reopenClosed, and the closeOccurrence,
// skipOccurrence, detachOccurrence, endBefore, setRepeat builders) and deleteSeries (web/src/lib/commands/defs/task.ts).
// The value results of `Occurrences.swift` (what an operation does) become masked patches here: the order of a step's
// mutations is the web's, so the optimistic view and the undo of one step match.
public import TPProto
public import TPCore

/// A step's mutations and `next`, the series' next occurrence (epoch day; nil when it ends, or when none follows a
/// virtual one).
public struct OccurrenceStep: Sendable {
    public let mutations: [PbMutation]
    public let next: EpochDay?
}

/// The one UPDATE of the series that `u` describes. Mask paths in the order the web writes them: the six schedule
/// fields, `status`, the cleared repeat (`rrule`, `repeat_mode`, `exdates`), `reminders`, `rrule` and `repeat_mode`
/// together (so field-level LWW keeps a rule with its mode across devices), `exdates`, `header_sort_key`.
public func seriesUpdateMutation(_ t: PbTask, _ u: SeriesUpdate) -> PbMutation {
    updateTask(t) { p in
        if let s = u.schedule { p.schedule(s) }
        if let s = u.status { p.set("status") { $0.status = s } }
        if u.clearRepeat { p.noRepeat() }
        if let list = u.reminders { p.set("reminders") { $0.reminders = toPb(list) } }
        if let w = u.rule {
            p.set("rrule", "repeat_mode") {
                $0.rrule = w.rrule
                $0.repeatMode = w.mode.pb
            }
        }
        if let x = u.exdates { p.set("exdates") { $0.exdates = x } }
        if let k = u.headerSortKey { p.set("header_sort_key") { $0.headerSortKey = k } }
    }
}

/// A copy of the occurrence: a new task beside the series — at the end of its list, or for a repeating subtask at the
/// end of its parent's subtasks (ADR 0068) — with its fields (cover included) and live tags, no subtasks, no rule. A
/// closed copy has no reminders (a closed task never fires); a detached copy keeps the series' reminders, converted
/// when its schedule is of the other kind.
private func copyMutations(_ r: any PlannerReader, _ t: PbTask, _ id: String, _ c: OccurrenceCopy) throws -> [PbMutation] {
    let parent = t.parentTaskID
    let siblings = parent.isEmpty ? r.tasksIn(t.listID) : r.childrenOf(parent)
    let create = createTask(
        NewTask(
            id: id,
            listId: t.listID,
            title: t.title,
            sortKey: try endSortKey(siblings.map(\.sortKey)),
            priority: Int(t.priority),
            parentTaskId: parent,
            schedule: c.schedule,
            status: c.status,
            descriptionMd: t.descriptionMd,
            reminders: c.reminders,
            headerSortKey: c.headerSortKey,
            cover: t.coverOrNil
        ),
        idGen: { id }
    )
    return [create] + (try liveTagsOf(r, t.id).map { try addTag(id, $0.id) })
}

/// One reopen per closed (done or won't do) live descendant, parents first; a trashed subtree is skipped (the
/// occurrence's checklist starts again).
private func reopenClosed(_ r: any PlannerReader, _ t: PbTask) -> [PbMutation] {
    var out: [PbMutation] = []
    eachDescendant(r, t) { c in if c.isClosed { out.append(setDone(c, false)) } }
    return out
}

private func outcomeMutations(_ r: any PlannerReader, _ t: PbTask, _ o: OccurrenceOutcome, copy: [PbMutation]) -> [PbMutation] {
    var out = copy
    if let u = o.update { out.append(seriesUpdateMutation(t, u)) }
    if let s = o.closeSeriesAs { out += closeTree(r, t, s) }
    if o.reopensClosedSubtasks { out += reopenClosed(r, t) }
    return out
}

private func outcomeMutations(
    _ r: any PlannerReader,
    _ t: PbTask,
    _ o: OccurrenceOutcome,
    copyId: String
) throws -> [PbMutation] {
    let copy = try o.copy.map { try copyMutations(r, t, copyId, $0) } ?? []
    return outcomeMutations(r, t, o, copy: copy)
}

/// Close the occurrence `date` (the current one when nil) as `status` (DONE or WONT_DO); `copyId` is the client-made id
/// of the closed copy and `today` the closing day (epoch day). The current one: the closed copy with its tag links, the
/// series' advance and its closed subtasks reopened; at the last occurrence the task's own closing (`closeTree`); a
/// virtual one: the closed copy and its exdate. Nil when `date` is not an occurrence or `t` is no series. Throws on a
/// stored sort key or id the copy cannot be keyed or linked with.
public func closeOccurrenceMutations(
    _ r: any PlannerReader,
    _ t: PbTask,
    _ status: PbTaskStatus,
    today: EpochDay,
    copyId: String,
    date: String? = nil
) throws -> OccurrenceStep? {
    guard let o = closeOccurrence(t, status, today: today, date: date) else { return nil }
    return OccurrenceStep(mutations: try outcomeMutations(r, t, o, copyId: copyId), next: o.next)
}

/// Skip the occurrence (an exdate, or the advance of the current one and its subtasks' reopen). Nil at the last
/// occurrence or for a stale date.
public func skipOccurrenceMutations(
    _ r: any PlannerReader,
    _ t: PbTask,
    today: EpochDay,
    date: String? = nil
) -> OccurrenceStep? {
    guard let o = skipOccurrence(t, today: today, date: date) else { return nil }
    // A skip makes no copy.
    return OccurrenceStep(mutations: outcomeMutations(r, t, o, copy: []), next: o.next)
}

/// Detach the occurrence `date` into a to-do copy `copyId` with `schedule` (default: the occurrence's own), plus its
/// exdate (virtual) or the series' advance (current); the last occurrence takes the change itself and drops its repeat
/// (one UPDATE). The copy keeps the series' reminders, converted with the user's `defaults` when `schedule` changes their
/// kind (the last occurrence's own UPDATE likewise). Nil when `date` is not an occurrence or the schedule is none (the
/// caller checks `validSchedule`). `headerSortKey`: the holder's header key (a drop at a place in the header), written on
/// the copy or on the last occurrence's UPDATE. The holder of the occurrence afterwards is the copy when one of the
/// mutations creates `copyId`, else `t` itself.
public func detachOccurrenceMutations(
    _ r: any PlannerReader,
    _ t: PbTask,
    today: EpochDay,
    copyId: String,
    date: String? = nil,
    schedule: Schedule? = nil,
    defaults: ReminderDefaults = .none,
    headerSortKey: String = ""
) throws -> [PbMutation]? {
    guard let o = detachOccurrence(
        t,
        today: today,
        date: date,
        schedule: schedule,
        defaults: defaults,
        headerSortKey: headerSortKey
    ) else { return nil }
    return try outcomeMutations(r, t, o, copyId: copyId)
}

/// "All future" at a virtual occurrence: the rule ends the day before `date`. Nil at the current occurrence or a date
/// that is not one.
public func endBeforeMutation(_ t: PbTask, _ date: String) -> PbMutation? {
    endBefore(t, date).map { seriesUpdateMutation(t, $0) }
}

/// Set (or with `rrule` "" clear) the repeat; see `setRepeat` for what it writes and when it refuses. Nil when unchanged
/// or invalid.
public func setRepeatMutation(
    _ t: PbTask,
    _ rrule: String,
    _ mode: RepeatMode,
    today: String,
    defaults: ReminderDefaults = .none
) -> PbMutation? {
    setRepeat(t, rrule, mode, today: today, defaults: defaults).map { seriesUpdateMutation(t, $0) }
}

/// Which occurrences a delete of a repeating task takes (the delete question's answers).
public enum DeleteScope: Sendable, CaseIterable {
    case this
    case future
    case unfinished
}

/// A delete's mutations; `seriesStays` when the series survives (a selection on a removed occurrence then moves to its
/// current card).
public struct DeleteStep: Sendable {
    public let mutations: [PbMutation]
    public let seriesStays: Bool
}

/// `task.deleteRepeat` for one occurrence `date` of the series `t` (one series' step; a set of occurrences of one series
/// composes these on a projection, latest first). `.this`: the occurrence skipped (an exdate, or the advance of the
/// current one), the trash at the last one; `.future`: the rule ends the day before `date`, or the trash when that is the
/// current occurrence (with several occurrences pass the earliest); `.unfinished`: the trash (the subtree goes with it).
/// Nil when nothing would change.
public func deleteOccurrenceMutations(
    _ r: any PlannerReader,
    _ t: PbTask,
    _ scope: DeleteScope,
    date: String,
    today: EpochDay
) -> DeleteStep? {
    let trash = DeleteStep(mutations: [trashTask(t)], seriesStays: false)
    switch scope {
    case .unfinished:
        return trash
    case .future:
        if date == currentOccurrence(t) { return trash }
        return endBeforeMutation(t, date).map { DeleteStep(mutations: [$0], seriesStays: true) }
    case .this:
        return skipOccurrenceMutations(r, t, today: today, date: date).map {
            DeleteStep(mutations: $0.mutations, seriesStays: true)
        } ?? trash
    }
}
