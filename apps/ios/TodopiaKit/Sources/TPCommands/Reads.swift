// Port of apps/android/commands/src/main/kotlin/com/todopia/commands/Reads.kt
// The reads the command definitions share. Port of the helpers at the top of web/src/lib/commands/defs/task.ts
// (liveTask, liveSubject, seriesDay, deviceToday, shown, placeable, creates, seriesItem, chip's day) and of `row`
// (defs/settings.ts).
import TPCore
import TPModel
import TPProto

extension CommandContext {
    /// The live (not trashed) task, if any.
    func liveTask(_ id: String) -> PbTask? {
        guard let t = reader.tasks[id], !t.hasDeletedAt else { return nil }
        return t
    }

    /// The live task when `occurrence`, if given, is one of its occurrences now (a stale one is unavailable, A12).
    func liveSubject(_ id: String, _ occurrence: String?) -> PbTask? {
        guard let t = liveTask(id) else { return nil }
        if let occurrence, !isOccurrence(t, occurrence) { return nil }
        return t
    }

    /// A series' "today" for its steps (A9): the device's date for an all-day series, the date in `tz` for a timed one.
    func seriesDay(_ t: PbTask) -> EpochDay { seriesToday(t, now, zone) }

    /// The device's date, `YYYY-MM-DD` (A8: a repeat on an undated task dates it today).
    func deviceToday() -> String { isoOfEpochDay(today) }

    /// The day the occurrence of series `t` on `day` shows on the device's clock (a timed one's start there): a
    /// notice's chip.
    func chipDay(_ t: PbTask, _ day: EpochDay) -> EpochDay { Series.of(t)?.occurrenceDayIn(day, zone) ?? day }

    /// `model/sidebar` `shownOpen` under the view's "hide scheduled" and the synced "hide notes".
    func shown(except: String? = nil) -> (PbTask) -> Bool {
        shownOpen(reader, env.hideScheduled, except: except, hideNotes: prefs.hideNotes)
    }

    /// The siblings a position counts under `parentId` (nil = a list's top level): the `shown` open ones and, under a
    /// parent, the closed subtasks the Tasks screen shows (the synced "hide completed subtasks" off, owner 2026-11-24),
    /// so an index is a place among the rows the user sees (the drop model counts the same rows). A closed subtask has
    /// a row whenever its parent has one ("hide scheduled" never hides a closed task), so only "hide notes" leaves one
    /// out.
    func placeable(_ parentId: String?, except: String? = nil) -> (PbTask) -> Bool {
        let open = shown(except: except)
        if parentId == nil || prefs.hideCompletedSubtasks { return open }
        let hideNotes = prefs.hideNotes
        let r = reader
        return { t in open(t) || (t.isClosed && !(hideNotes && underNote(r, t))) }
    }

    /// The signed-in user's settings row, if it has arrived.
    var row: PbUserSettings? { reader.settings }
}

/// An occurrence date already checked by `isOccurrence` (Kotlin's `checkNotNull`, which the runner's seam isolates:
/// so it throws rather than traps).
func epochDayOf(_ iso: String) throws -> EpochDay { try requireEpochDayOfIso(iso) }

/// Whether the step creates the task `id` (a copy: the last occurrence has none, A14 / A16).
func creates(_ mutations: [PbMutation], _ id: String) -> Bool {
    mutations.contains { $0.op == .create && $0.id == id }
}

/// C9: where a selection on a removed occurrence goes — the series' current card after the step, with its occurrence
/// in due mode; completion-mode cards carry none, and a series with no current occurrence left is the task.
func seriesItem(_ t: PbTask, _ current: String?) -> Subject {
    if let current, t.repeatMode != .completion { return Subject(t.id, occurrence: current) }
    return Subject(t.id)
}

/// A data step of `m` alone, or nil when the builder had nothing to do.
func stepOf(_ m: PbMutation?, undo: Bool = true, info: StepInfo? = nil) -> CommandResult? {
    m.map { .data(mutations: [$0], undo: undo, info: info) }
}

/// A data step of `ms`, or nil when there is none.
func stepOf(_ ms: [PbMutation]?, info: StepInfo? = nil, coalesce: String? = nil) -> CommandResult? {
    guard let ms, !ms.isEmpty else { return nil }
    return .data(mutations: ms, coalesce: coalesce, info: info)
}
