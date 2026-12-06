// Port of apps/android/commands/src/main/kotlin/com/todopia/commands/Args.kt
// The argument types of the commands (web/src/lib/commands/types.ts `CommandArgs`, single forms only: multi-selection
// is not in v1). A preference command takes its value itself (an Int, a Bool, a choice); a command without arguments
// takes Void.
public import TPModel
public import TPProto

/// A task by id: a series-level command reads an occurrence as its series.
public struct TaskRef: Hashable, Sendable {
    public let id: String
    public init(_ id: String) { self.id = id }
}

/// `task.setCover`: the task's own cover as a whole (the picker's photo, focal point 50 / 50).
public struct TaskCoverSet: Hashable, Sendable {
    public let id: String
    public let cover: PbTaskCover
    public init(_ id: String, _ cover: PbTaskCover) {
        self.id = id
        self.cover = cover
    }
}

/// A task and, for a calendar item of a repeating task, the occurrence it names (`YYYY-MM-DD`, ADR 0017): without it a
/// series acts at its current occurrence; a stale one makes the command unavailable.
public struct Subject: Hashable, Sendable {
    public let id: String
    public let occurrence: String?
    public init(_ id: String, occurrence: String? = nil) {
        self.id = id
        self.occurrence = occurrence
    }
}

/// `task.create`. `id`: a client-made UUIDv7 (the capture queue's, invariant 5), refused when the store already has it.
/// Where it goes: under `parentId` (that live task's list; `listId` ignored), else in `listId`, else the Inbox.
/// `priority` and `tagId` (a live tag gets a link in the same step) are the web's priority and tag groups, generalised to
/// any list. `top` puts it before its siblings (the list row's "+"), else after every one. `backlog`: created in the
/// backlog (refused with a `schedule`); a task under a backlog parent is backlog anyway.
public struct TaskCreate: Hashable, Sendable {
    public var title: String
    public var id: String?
    public var listId: String?
    public var parentId: String?
    public var schedule: Schedule?
    public var description: String
    public var priority: Int
    public var tagId: String?
    public var top: Bool
    public var backlog: Bool

    public init(
        title: String,
        id: String? = nil,
        listId: String? = nil,
        parentId: String? = nil,
        schedule: Schedule? = nil,
        description: String = "",
        priority: Int = 0,
        tagId: String? = nil,
        top: Bool = false,
        backlog: Bool = false
    ) {
        self.title = title
        self.id = id
        self.listId = listId
        self.parentId = parentId
        self.schedule = schedule
        self.description = description
        self.priority = priority
        self.tagId = tagId
        self.top = top
        self.backlog = backlog
    }
}

public struct TaskRename: Hashable, Sendable {
    public let id: String
    public let title: String
    public init(_ id: String, _ title: String) {
        self.id = id
        self.title = title
    }
}

/// `session` is the editor session's id: its saves coalesce into one undo step (`desc:<id>:<session>`).
public struct TaskDescription: Hashable, Sendable {
    public let id: String
    public let md: String
    public let session: String
    public init(_ id: String, md: String, session: String) {
        self.id = id
        self.md = md
        self.session = session
    }
}

/// The delete question's answer for a repeating task (A18).
public struct TaskDeleteRepeat: Hashable, Sendable {
    public let id: String
    public let scope: DeleteScope
    public let occurrence: String?
    public init(_ id: String, scope: DeleteScope, occurrence: String? = nil) {
        self.id = id
        self.scope = scope
        self.occurrence = occurrence
    }
}

/// `task.move`: under `parentId` (nil = the list's top level) of `listId` at `index`, which counts the parent's (or the
/// list's) open tasks the Tasks screen shows without this one (M2c R1); `TaskMove.end` or anything past them is the end.
public struct TaskMove: Hashable, Sendable {
    public static let end = Int.max

    public let id: String
    public let listId: String
    public let parentId: String?
    public let index: Int
    public init(_ id: String, listId: String, parentId: String?, index: Int) {
        self.id = id
        self.listId = listId
        self.parentId = parentId
        self.index = index
    }
}

/// Make subtask; `inSidebar`: the task is selected on the Tasks screen, so it nests under the previous sibling shown
/// there.
public struct TaskIndent: Hashable, Sendable {
    public let id: String
    public let inSidebar: Bool
    public init(_ id: String, inSidebar: Bool = false) {
        self.id = id
        self.inSidebar = inSidebar
    }
}

/// 0 none, 1 low, 2 medium, 3 high.
public struct TaskPriority: Hashable, Sendable {
    public let id: String
    public let priority: Int
    public init(_ id: String, _ priority: Int) {
        self.id = id
        self.priority = priority
    }
}

/// The date panel's or a gesture's schedule. `session` is the panel session's id (`sched:<id>:<session>` coalesces its
/// changes); with `occurrence` (a calendar gesture) that occurrence detaches to `schedule`, its own step.
public struct TaskSchedule: Hashable, Sendable {
    public let id: String
    public let schedule: Schedule
    public let session: String
    public let occurrence: String?
    public init(_ id: String, _ schedule: Schedule, session: String, occurrence: String? = nil) {
        self.id = id
        self.schedule = schedule
        self.session = session
        self.occurrence = occurrence
    }
}

/// The quick buttons; with `occurrence` it detaches there ("clear" is unavailable).
public struct TaskPreset: Hashable, Sendable {
    public let id: String
    public let preset: SchedulePreset
    public let occurrence: String?
    public init(_ id: String, _ preset: SchedulePreset, occurrence: String? = nil) {
        self.id = id
        self.preset = preset
        self.occurrence = occurrence
    }
}

/// The header order (ADR 0021): the task stands directly below the bar of task `after` (nil: the top) in the start
/// group of epoch day `day`; with `schedule` (a drag to another day) the schedule changes in the same step, with
/// `occurrence` it detaches there and the copy takes the place.
public struct TaskHeaderMove: Hashable, Sendable {
    public let id: String
    public let day: Int
    public let after: String?
    public let session: String
    public let schedule: Schedule?
    public let occurrence: String?
    public init(
        _ id: String,
        day: Int,
        after: String?,
        session: String,
        schedule: Schedule? = nil,
        occurrence: String? = nil
    ) {
        self.id = id
        self.day = day
        self.after = after
        self.session = session
        self.schedule = schedule
        self.occurrence = occurrence
    }
}

/// `rrule` "" clears; `mode` nil keeps the task's own; `session` coalesces as `repeat:<id>:<session>`.
public struct TaskRepeat: Hashable, Sendable {
    public let id: String
    public let rrule: String
    public let mode: RepeatMode?
    public let session: String?
    public init(_ id: String, rrule: String, mode: RepeatMode? = nil, session: String? = nil) {
        self.id = id
        self.rrule = rrule
        self.mode = mode
        self.session = session
    }
}

/// The whole list (canonical order is applied); `session` coalesces as `remind:<id>:<session>`.
public struct TaskReminders: Hashable, Sendable {
    public let id: String
    public let reminders: [Reminder]
    public let session: String?
    public init(_ id: String, _ reminders: [Reminder], session: String? = nil) {
        self.id = id
        self.reminders = reminders
        self.session = session
    }
}

/// `task.addTag`: a known tag, or a name (a live tag of that name in any case is reused, else it is created).
public enum TaskAddTag: Hashable, Sendable {
    case byId(id: String, tagId: String)
    case byName(id: String, name: String)

    public var id: String {
        switch self {
        case let .byId(id, _), let .byName(id, _): id
        }
    }
}

public struct TaskTagRef: Hashable, Sendable {
    public let id: String
    public let tagId: String
    public init(_ id: String, tagId: String) {
        self.id = id
        self.tagId = tagId
    }
}

/// Where `task.unscheduleTo` puts a task dragged off the calendar: a Tasks-screen drop's target (the web's
/// `model/drop`).
public enum TaskDropTo: Hashable, Sendable {
    /// `task-move`: under `parentId` (nil = the top level) of `listId` at `index`, as `TaskMove`'s.
    case move(listId: String, parentId: String?, index: Int)
    /// `task-priority`: 0 none, 1 low, 2 medium, 3 high.
    case priority(Int)
    /// `task-retag`, as `TaskRetag`'s.
    case retag(from: String?, to: String?)
}

/// `task.unscheduleTo` (calendar-to-sidebar spec): the date removed and the task put at `to`, one step.
public struct TaskUnscheduleTo: Hashable, Sendable {
    public let id: String
    public let to: TaskDropTo
    public init(_ id: String, to: TaskDropTo) {
        self.id = id
        self.to = to
    }
}

/// A Tag-mode drop: remove `from` (nil = none), add `to`; `to` nil removes every tag the task shows.
public struct TaskRetag: Hashable, Sendable {
    public let id: String
    public let from: String?
    public let to: String?
    public init(_ id: String, from: String?, to: String?) {
        self.id = id
        self.from = from
        self.to = to
    }
}

public struct ListCreate: Hashable, Sendable {
    public let name: String
    public let parentId: String?
    public init(_ name: String, parentId: String? = nil) {
        self.name = name
        self.parentId = parentId
    }
}

public struct ListRename: Hashable, Sendable {
    public let id: String
    public let name: String
    public init(_ id: String, _ name: String) {
        self.id = id
        self.name = name
    }
}

public struct ListColor: Hashable, Sendable {
    public let id: String
    public let color: Hue
    public init(_ id: String, _ color: Hue) {
        self.id = id
        self.color = color
    }
}

/// `index` counts the new parent's live lists without the Inbox and the moved list (R3).
public struct ListMove: Hashable, Sendable {
    public let id: String
    public let parentId: String?
    public let index: Int
    public init(_ id: String, parentId: String?, index: Int) {
        self.id = id
        self.parentId = parentId
        self.index = index
    }
}

public struct ListRef: Hashable, Sendable {
    public let id: String
    public init(_ id: String) { self.id = id }
}

/// `list.setCover`: the list's cover as a whole; a `NONE` cover is refused (a list has a cover or none).
public struct ListCoverSet: Hashable, Sendable {
    public let id: String
    public let cover: PbTaskCover
    public init(_ id: String, _ cover: PbTaskCover) {
        self.id = id
        self.cover = cover
    }
}

public struct TagRename: Hashable, Sendable {
    public let id: String
    public let name: String
    public init(_ id: String, _ name: String) {
        self.id = id
        self.name = name
    }
}

public struct TagColor: Hashable, Sendable {
    public let id: String
    public let color: Hue
    public init(_ id: String, _ color: Hue) {
        self.id = id
        self.color = color
    }
}

public struct TagRef: Hashable, Sendable {
    public let id: String
    public init(_ id: String) { self.id = id }
}

/// One kind's default reminders (M5c A4); `quiet`: the settings screen prompts for notifications itself.
public struct DefaultReminders: Hashable, Sendable {
    public let kind: ReminderKind
    public let reminders: [Reminder]
    public let quiet: Bool
    public init(_ kind: ReminderKind, _ reminders: [Reminder], quiet: Bool = false) {
        self.kind = kind
        self.reminders = reminders
        self.quiet = quiet
    }
}

/// The night's range (`calendar.nightHours`, spec 2026-11-30 §7): minutes of the day, `start > end` wraps midnight.
public struct NightHours: Hashable, Sendable {
    public let start: Int
    public let end: Int
    public init(start: Int, end: Int) {
        self.start = start
        self.end = end
    }
}
