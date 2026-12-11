// Port of apps/android/model/src/main/kotlin/com/todopia/model/repeat/Occurrences.kt
// web/src/lib/model/repeat.ts (advance, closeOccurrence, skipOccurrence, detachOccurrence, endBefore, setRepeat,
// repeatPresets), as pure value results. The web builds the mutations in the same functions; here the builders
// (`OccurrenceMutations.swift`) turn the values into masked task patches: see `SeriesUpdate` for how each field maps to
// a mask path.
//
// Every step (complete, skip, detach, end, set) is a copy of the occurrence and/or one update of the series, which the
// command runner makes one undo step. The fields of a copy that do not depend on the occurrence come from the series
// task by the builder: the series' list and parent, title, description, priority, cover, its live tags, no subtasks,
// no rule, a sort key at the end of its siblings (the store's index, not a pure value).
public import TPProto
public import TPCore

/// `rrule` and `repeat_mode` written together, so field-level LWW keeps a rule with its mode across devices.
public struct RuleWrite: Hashable, Sendable {
    public let rrule: String
    public let mode: RepeatMode

    public init(_ rrule: String, _ mode: RepeatMode) {
        self.rrule = rrule
        self.mode = mode
    }
}

/// A new task made from an occurrence, beside the series (its sibling: top-level, or under the series' parent).
/// `status` is DONE or WONT_DO for a closed copy (it carries no reminders: a closed task never fires) and TODO for a
/// detached copy, which keeps the series' reminders, converted when its `schedule` is of the other kind (an empty list:
/// write none). `headerSortKey` "" means do not write it.
public struct OccurrenceCopy: Hashable, Sendable {
    public let schedule: Schedule
    public let status: PbTaskStatus
    public let reminders: [Reminder]
    public let headerSortKey: String

    public init(schedule: Schedule, status: PbTaskStatus, reminders: [Reminder], headerSortKey: String) {
        self.schedule = schedule
        self.status = status
        self.reminders = reminders
        self.headerSortKey = headerSortKey
    }
}

/// One UPDATE of the series; a nil field is not written (not in the mask).
/// - `schedule`: the six schedule fields (`schedule_kind`, `start_date`, `end_date`, `start_at`, `end_at`, `tz`).
/// - `rule`: `rrule` and `repeat_mode`.
/// - `exdates`: the whole list.
/// - `clearRepeat`: `rrule` "", `repeat_mode` DUE, `exdates` [] (the three repeat fields cleared).
/// - `reminders`: the whole list ([] clears it).
/// - `headerSortKey`, `status`: as named.
public struct SeriesUpdate: Hashable, Sendable {
    public var schedule: Schedule?
    public var rule: RuleWrite?
    public var exdates: [String]?
    public var clearRepeat: Bool
    public var reminders: [Reminder]?
    public var headerSortKey: String?
    public var status: PbTaskStatus?

    public init(
        schedule: Schedule? = nil,
        rule: RuleWrite? = nil,
        exdates: [String]? = nil,
        clearRepeat: Bool = false,
        reminders: [Reminder]? = nil,
        headerSortKey: String? = nil,
        status: PbTaskStatus? = nil
    ) {
        self.schedule = schedule
        self.rule = rule
        self.exdates = exdates
        self.clearRepeat = clearRepeat
        self.reminders = reminders
        self.headerSortKey = headerSortKey
        self.status = status
    }
}

/// What closing, skipping or detaching an occurrence does: an optional `copy`, an optional `update` of the series,
/// `closeSeriesAs` (the last occurrence closes the task itself as done / won't do: the builder runs the close of the
/// task's subtree), `reopensClosedSubtasks` (the advance starts the occurrence's checklist again: the builder reopens
/// every closed live descendant, parents first, a trashed subtree skipped), and `next`, the series' next occurrence
/// (epoch day; nil when it ends).
public struct OccurrenceOutcome: Hashable, Sendable {
    public let copy: OccurrenceCopy?
    public let update: SeriesUpdate?
    public let closeSeriesAs: PbTaskStatus?
    public let reopensClosedSubtasks: Bool
    public let next: EpochDay?

    public init(
        copy: OccurrenceCopy?,
        update: SeriesUpdate?,
        closeSeriesAs: PbTaskStatus?,
        reopensClosedSubtasks: Bool,
        next: EpochDay?
    ) {
        self.copy = copy
        self.update = update
        self.closeSeriesAs = closeSeriesAs
        self.reopensClosedSubtasks = reopensClosedSubtasks
        self.next = next
    }
}

/// The advance of the current occurrence: the series moves to `next` (its schedule); COUNT decremented in the rule;
/// exdates pruned.
struct Advance {
    let next: EpochDay
    let update: SeriesUpdate
}

private func ruleWrite(_ s: Series, _ rule: Rule) -> RuleWrite { RuleWrite(formatRule(rule), s.mode) }

/// The advance of the current occurrence: the schedule of the next occurrence, the rule (and its mode) when COUNT is
/// decremented by the rule dates passed, the exdates when some on or before the next one are dropped. Nil when the
/// series ends.
private func advance(_ s: Series, _ today: EpochDay) -> Advance? {
    let next: EpochDay?
    var passed = 1
    if s.mode == .due {
        let n = s.nextOccurrence(s.anchor)
        next = n?.day
        passed = n?.passed ?? 0
    } else {
        next = s.nextStart(today)
    }
    guard let next else { return nil }
    let rule = s.rule.count.map { count -> RuleWrite in
        var r = s.rule
        r.count = count - passed
        return ruleWrite(s, r)
    }
    let kept = s.task.exdates.filter { (epochDayOfIso($0) ?? Int.min) > next }
    let exdates = kept.count != s.task.exdates.count ? kept : nil
    return Advance(next: next, update: SeriesUpdate(schedule: scheduleAt(s.shape, next), rule: rule, exdates: exdates))
}

/// The occurrence's date inserted into `exdates` (sorted ISO dates sort by day).
private func exdate(_ t: PbTask, _ day: EpochDay) -> SeriesUpdate {
    SeriesUpdate(exdates: (t.exdates + [isoOfEpochDay(day)]).sorted(by: codeUnitLess))
}

/// The base day of a skip or detach of the current occurrence (completion mode; due mode ignores it): today, or the
/// current occurrence when it lies ahead (a series just completed), so the series never stays put nor moves backward.
/// Completing keeps today.
private func notBefore(_ s: Series, _ today: EpochDay) -> EpochDay { max(today, s.anchor) }

/// The series and the occurrence's day: `date`, or the current occurrence when nil; nil when either is not one.
private func resolve(_ t: PbTask, _ date: String?) -> (Series, EpochDay)? {
    guard let s = Series.of(t) else { return nil }
    guard let date else { return (s, s.anchor) }
    guard let d = epochDayOfIso(date), s.isOccurrence(d) else { return nil }
    return (s, d)
}

private func closedCopy(_ schedule: Schedule, _ status: PbTaskStatus) -> OccurrenceCopy {
    OccurrenceCopy(schedule: schedule, status: status, reminders: [], headerSortKey: "")
}

/// Close the occurrence `date` (the current one when nil) as `status` (DONE, or WONT_DO); `today` is the closing day
/// (epoch day). The current one: the closed copy, the series' advance and its closed subtasks reopened, or at the last
/// occurrence the task's own closing; a virtual one: the closed copy and its exdate. Nil when `date` is not an
/// occurrence or `t` is no series.
public func closeOccurrence(
    _ t: PbTask,
    _ status: PbTaskStatus,
    today: EpochDay,
    date: String? = nil
) -> OccurrenceOutcome? {
    precondition(status == .done || status == .wontDo, "not a closed status: \(status)")
    guard let (s, day) = resolve(t, date) else { return nil }
    if day != s.anchor {
        return OccurrenceOutcome(
            copy: closedCopy(scheduleAt(s.shape, day), status),
            update: exdate(t, day),
            closeSeriesAs: nil,
            reopensClosedSubtasks: false,
            next: s.nextOccurrence(day)?.day
        )
    }
    guard let a = advance(s, today) else {
        return OccurrenceOutcome(copy: nil, update: nil, closeSeriesAs: status, reopensClosedSubtasks: false, next: nil)
    }
    return OccurrenceOutcome(
        copy: closedCopy(scheduleOf(t), status),
        update: a.update,
        closeSeriesAs: nil,
        reopensClosedSubtasks: true,
        next: a.next
    )
}

/// Skip the occurrence (an exdate, or the advance of the current one). Nil at the last occurrence (the current one with
/// no next) or when `date` is not one.
public func skipOccurrence(_ t: PbTask, today: EpochDay, date: String? = nil) -> OccurrenceOutcome? {
    guard let (s, day) = resolve(t, date) else { return nil }
    if day != s.anchor {
        return OccurrenceOutcome(
            copy: nil,
            update: exdate(t, day),
            closeSeriesAs: nil,
            reopensClosedSubtasks: false,
            next: s.nextOccurrence(day)?.day
        )
    }
    guard let a = advance(s, notBefore(s, today)) else { return nil }
    return OccurrenceOutcome(copy: nil, update: a.update, closeSeriesAs: nil, reopensClosedSubtasks: true, next: a.next)
}

/// Detach the occurrence `date` into a todo copy with `schedule` (default: the occurrence's own), plus its exdate
/// (virtual) or the series' advance (current); the last occurrence takes the change itself and drops its repeat (one
/// update, no copy). The copy keeps the series' reminders, converted with the user's `defaults` when `schedule` changes
/// their kind (the last occurrence's own update likewise). Nil when `date` is not an occurrence or the schedule is none
/// (the caller checks the schedule is valid). `headerSortKey` (ADR 0021): the holder's header key, written on the copy or
/// on the last occurrence's update.
public func detachOccurrence(
    _ t: PbTask,
    today: EpochDay,
    date: String? = nil,
    schedule: Schedule? = nil,
    defaults: ReminderDefaults = .none,
    headerSortKey: String = ""
) -> OccurrenceOutcome? {
    guard let (s, day) = resolve(t, date) else { return nil }
    let target = schedule ?? s.occurrenceSchedule(day)
    if target == .none { return nil }
    let copy = OccurrenceCopy(
        schedule: target,
        status: .todo,
        reminders: convertReminders(remindersOf(t.reminders), kindOf(target), defaults),
        headerSortKey: headerSortKey
    )
    if day != s.anchor {
        return OccurrenceOutcome(
            copy: copy,
            update: exdate(t, day),
            closeSeriesAs: nil,
            reopensClosedSubtasks: false,
            next: s.nextOccurrence(day)?.day
        )
    }
    guard let a = advance(s, notBefore(s, today)) else {
        let own = SeriesUpdate(
            schedule: target,
            clearRepeat: true,
            reminders: remindersFor(t, target, defaults),
            headerSortKey: headerSortKey.isEmpty ? nil : headerSortKey
        )
        return OccurrenceOutcome(copy: nil, update: own, closeSeriesAs: nil, reopensClosedSubtasks: false, next: nil)
    }
    return OccurrenceOutcome(copy: copy, update: a.update, closeSeriesAs: nil, reopensClosedSubtasks: true, next: a.next)
}

private func kindOf(_ s: Schedule) -> ReminderKind {
    if case .timed = s { return .timed }
    return .allDay
}

/// "All future" at a virtual occurrence: the rule ends the day before `date` (UNTIL, COUNT dropped; with its mode). Nil
/// at the current occurrence or a date that is not one.
public func endBefore(_ t: PbTask, _ date: String) -> SeriesUpdate? {
    guard let (s, day) = resolve(t, date), day != s.anchor else { return nil }
    var r = s.rule
    r.count = nil
    r.until = day - 1
    return SeriesUpdate(rule: ruleWrite(s, r))
}

/// Set (or with `rrule` "" clear) the repeat. An undated task is dated `today` (an ISO date; all-day; a backlog one
/// becomes to-do) and gets the user's `defaults` like any first date; the start snaps to the first rule date on or
/// after it, keeping its time of day and duration; `exdates` are cleared. Nil when unchanged or invalid: not in the
/// subset, completion mode with a non-simple rule, or no rule date from the start on (UNTIL before it). A subtask
/// repeats as any task (ADR 0068).
public func setRepeat(
    _ t: PbTask,
    _ rrule: String,
    _ mode: RepeatMode,
    today: String,
    defaults: ReminderDefaults = .none
) -> SeriesUpdate? {
    if rrule.isEmpty { return t.rrule.isEmpty ? nil : SeriesUpdate(clearRepeat: true) }
    guard let rule = parseRule(rrule) else { return nil }
    if mode == .completion && !rule.isSimple { return nil }
    if t.rrule == rrule && repeatModeOf(t) == mode { return nil }
    let current = scheduleOf(t)
    let undated = current == .none
    guard let shape = shapeOf(undated ? .days(today, today) : current) else { return nil }
    let first = matches(rule, anchor: shape.anchor, day: shape.anchor)
        ? shape.anchor
        : nextDate(rule, anchor: shape.anchor, after: shape.anchor)
    guard let first, rule.until.map({ first <= $0 }) ?? true else { return nil }
    var schedule: Schedule?
    var status: PbTaskStatus?
    var reminders: [Reminder]?
    if undated || first != shape.anchor {
        let next = scheduleAt(shape, first)
        schedule = next
        if t.status == .backlog { status = .todo }
        reminders = remindersFor(t, next, defaults)
    }
    return SeriesUpdate(
        schedule: schedule,
        rule: RuleWrite(rrule, mode),
        exdates: [],
        reminders: reminders,
        status: status
    )
}

public enum RepeatPreset: Sendable, Hashable, CaseIterable {
    case daily
    case weekly
    case weekdays
    case monthly
    case yearly
    case none
}

public struct RepeatPresetRule: Hashable, Sendable {
    public let preset: RepeatPreset
    public let rrule: String

    public init(_ preset: RepeatPreset, _ rrule: String) {
        self.preset = preset
        self.rrule = rrule
    }
}

private let workdays: [Weekday] = [.monday, .tuesday, .wednesday, .thursday, .friday]

/// The palette presets for a task: each rule built from its start on its wall clock (`today`, an ISO date, when
/// undated), every BY part written; "none" only when it repeats. Empty when the schedule cannot be read.
public func repeatPresets(_ t: PbTask, today: String) -> [RepeatPresetRule] {
    let current = scheduleOf(t)
    let anchor = current == .none ? epochDayOfIso(today) : shapeOf(current)?.anchor
    guard let anchor else { return [] }
    let c = civilOfEpochDay(anchor)
    var out = [
        RepeatPresetRule(.daily, formatRule(Rule(.daily))),
        RepeatPresetRule(.weekly, formatRule(Rule(.weekly, byDay: [Weekday(epochDay: anchor)]))),
        RepeatPresetRule(.weekdays, formatRule(Rule(.weekly, byDay: workdays))),
        RepeatPresetRule(.monthly, formatRule(Rule(.monthly, monthDay: c.day))),
        RepeatPresetRule(.yearly, formatRule(Rule(.yearly, monthDay: c.day, month: c.month))),
    ]
    if !t.rrule.isEmpty { out.append(RepeatPresetRule(.none, "")) }
    return out
}
