// Port of apps/android/model/src/test/kotlin/com/todopia/model/Fixtures.kt, Rows.kt and Rebase.kt: series and row
// builders, a reader over them, a mutation summary, the test applier of a task UPDATE and id sources.
import Foundation
import Testing
import TPCore
import TPProto
@testable import TPModel

// MARK: - Instants

/// An RFC 3339 instant (`Instant.parse`): `YYYY-MM-DDTHH:MM:SS[.fraction](Z|±HH:MM)`; a malformed literal is a broken
/// test.
func instant(_ s: String) -> Date {
    let u = Array(s.utf8)
    func num(_ from: Int, _ count: Int) -> Int {
        var v = 0
        for i in from..<(from + count) {
            guard i < u.count, u[i] >= UInt8(ascii: "0"), u[i] <= UInt8(ascii: "9") else {
                preconditionFailure("not an RFC 3339 instant: \(s)")
            }
            v = v * 10 + Int(u[i] - UInt8(ascii: "0"))
        }
        return v
    }
    let dayN = epochDayOfCivil(num(0, 4), num(5, 2), num(8, 2))
    var seconds = Int64(dayN) * 86_400 + Int64(num(11, 2) * 3600 + num(14, 2) * 60 + num(17, 2))
    var i = 19
    var micros: Int64 = 0
    if i < u.count, u[i] == UInt8(ascii: ".") {
        i += 1
        var scale: Int64 = 100_000
        while i < u.count, u[i] >= UInt8(ascii: "0"), u[i] <= UInt8(ascii: "9") {
            micros += Int64(u[i] - UInt8(ascii: "0")) * scale
            scale /= 10
            i += 1
        }
    }
    if i < u.count, u[i] == UInt8(ascii: "+") || u[i] == UInt8(ascii: "-") {
        let offset = Int64(num(i + 1, 2) * 3600 + num(i + 4, 2) * 60)
        seconds -= u[i] == UInt8(ascii: "+") ? offset : -offset
    } else {
        precondition(i < u.count && u[i] == UInt8(ascii: "Z"), "not an RFC 3339 instant: \(s)")
    }
    return Instants.date(micros: seconds * 1_000_000 + micros)
}

/// Epoch milliseconds as an instant (`Instant.ofEpochMilli`).
func instant(ms: Int64) -> Date { Instants.date(micros: ms * 1000) }

/// The Timestamp of an instant.
func ts(_ d: Date) -> Google_Protobuf_Timestamp { Instants.timestamp(of: d) }

/// The epoch day of an ISO date literal.
func day(_ s: String) -> EpochDay {
    guard let d = epochDayOfIso(s) else { preconditionFailure("bad date \(s)") }
    return d
}

/// The ISO date of an epoch day.
func iso(_ n: EpochDay?) -> String? { n.map(isoOfEpochDay) }

/// A zone by IANA name; an unknown literal is a broken test.
func zone(_ name: String) -> TimeZone {
    guard let z = Zones.zone(named: name) else { preconditionFailure("unknown zone \(name)") }
    return z
}

// MARK: - Series (Fixtures.kt)

/// A live to-do series (a plain task when `rule` is empty) on `start`...`end`, all-day.
func allDay(
    _ rule: String,
    _ start: String,
    _ end: String? = nil,
    exdates: [String] = [],
    mode: PbRepeatMode = .due,
    id: String = "t"
) -> PbTask {
    var t = PbTask()
    t.id = id
    t.status = .todo
    t.scheduleKind = .allDay
    t.startDate = start
    t.endDate = end ?? start
    t.rrule = rule
    t.repeatMode = mode
    t.exdates = exdates
    return t
}

/// A live to-do series from `start` to `end` (RFC 3339) in `tz`.
func timed(
    _ rule: String,
    _ start: String,
    _ end: String,
    _ tz: String,
    exdates: [String] = [],
    mode: PbRepeatMode = .due,
    id: String = "t"
) -> PbTask {
    var t = PbTask()
    t.id = id
    t.status = .todo
    t.scheduleKind = .timed
    t.startAt = ts(instant(start))
    t.endAt = ts(instant(end))
    t.tz = tz
    t.rrule = rule
    t.repeatMode = mode
    t.exdates = exdates
    return t
}

/// A reminder by its code: `b15`, `d1m540`.
func reminder(_ code: String) -> Reminder {
    if code.hasPrefix("b"), let b = Int(code.dropFirst()) { return .timed(beforeMin: b) }
    let parts = code.dropFirst().split(separator: "m")
    guard code.hasPrefix("d"), parts.count == 2, let d = Int(parts[0]), let m = Int(parts[1]) else {
        preconditionFailure("not a reminder code: \(code)")
    }
    return .allDay(daysBefore: d, minute: m)
}

func pbReminders(_ codes: String...) -> [PbReminder] { toPb(codes.map(reminder)) }

// MARK: - Rows (Rows.kt)

/// A trashed row's `deleted_at`.
let trashedAt = instant(ms: 1_000)

/// A task row for the model tests: list `l1`, top level, sort key `key` by default.
func tk(
    _ id: String,
    status: PbTaskStatus = .todo,
    list: String = "l1",
    parent: String = "",
    key: String = "a",
    deleted: Bool = false,
    schedule: Schedule = .none,
    rrule: String = "",
    batch: String = ""
) -> PbTask {
    var t = PbTask()
    t.id = id
    t.status = status
    t.listID = list
    t.parentTaskID = parent
    t.sortKey = key
    if deleted { t.deletedAt = ts(trashedAt) }
    t.rrule = rrule
    t.trashBatchID = batch
    if status == .done || status == .wontDo { t.completedAt = ts(trashedAt) }
    t.setSchedule(schedule)
    return t
}

func todo(_ id: String, parent: String = "", key: String = "a", list: String = "l1", schedule: Schedule = .none) -> PbTask {
    tk(id, status: .todo, list: list, parent: parent, key: key, schedule: schedule)
}

func done(_ id: String, parent: String = "", key: String = "a", list: String = "l1", schedule: Schedule = .none) -> PbTask {
    tk(id, status: .done, list: list, parent: parent, key: key, schedule: schedule)
}

func wontDo(_ id: String, parent: String = "", key: String = "a", list: String = "l1") -> PbTask {
    tk(id, status: .wontDo, list: list, parent: parent, key: key)
}

func backlog(_ id: String, parent: String = "", key: String = "a", list: String = "l1") -> PbTask {
    tk(id, status: .backlog, list: list, parent: parent, key: key)
}

func note(_ id: String, parent: String = "", key: String = "a", list: String = "l1") -> PbTask {
    tk(id, status: .note, list: list, parent: parent, key: key)
}

func lst(
    _ id: String,
    parent: String = "",
    key: String = "a",
    kind: PbListKind = .custom,
    color: String = "",
    deleted: Bool = false,
    batch: String = "",
    created: Date? = nil
) -> PbList {
    var l = PbList()
    l.id = id
    l.parentID = parent
    l.sortKey = key
    l.kind = kind
    l.color = color
    l.name = id
    if deleted { l.deletedAt = ts(trashedAt) }
    l.trashBatchID = batch
    if let created { l.createdAt = ts(created) }
    return l
}

func tg(
    _ id: String,
    name: String? = nil,
    key: String = "a",
    color: String = "",
    deleted: Bool = false,
    batch: String = "",
    created: Date? = nil
) -> PbTag {
    var t = PbTag()
    t.id = id
    t.name = name ?? id
    t.sortKey = key
    t.color = color
    if deleted { t.deletedAt = ts(trashedAt) }
    t.trashBatchID = batch
    if let created { t.createdAt = ts(created) }
    return t
}

func link(_ id: String, _ task: String, _ tag: String) -> PbTaskTag {
    var k = PbTaskTag()
    k.id = id
    k.taskID = task
    k.tagID = tag
    return k
}

func byId<T>(_ rows: [T], _ id: (T) -> String) -> [String: T] {
    Dictionary(rows.map { (id($0), $0) }, uniquingKeysWith: { _, b in b })
}

/// A reader over `tasks`, lists `l1` and `l2` by default.
func reader(
    _ tasks: PbTask...,
    lists: [PbList] = [lst("l1", key: "a"), lst("l2", key: "b")],
    tags: [PbTag] = [],
    links: [PbTaskTag] = []
) -> MapPlannerReader {
    readerOf(tasks, lists: lists, tags: tags, links: links)
}

func readerOf(
    _ tasks: [PbTask],
    lists: [PbList] = [lst("l1", key: "a"), lst("l2", key: "b")],
    tags: [PbTag] = [],
    links: [PbTaskTag] = [],
    settings: PbUserSettings? = nil
) -> MapPlannerReader {
    MapPlannerReader(
        lists: byId(lists, \.id),
        tasks: byId(tasks, \.id),
        tags: byId(tags, \.id),
        taskTags: byId(links, \.id),
        settings: settings
    )
}

/// One task UPDATE as a test reads it: (id, status, mask paths).
struct Summary: Hashable, CustomStringConvertible {
    let id: String
    let status: PbTaskStatus
    let paths: [String]

    init(_ id: String, _ status: PbTaskStatus, _ paths: [String]) {
        self.id = id
        self.status = status
        self.paths = paths
    }

    var description: String { "(\(id), \(status), \(paths))" }
}

/// (id, status, mask paths) of each task UPDATE; the mutation's entity, op and empty client id are asserted on the way.
func summary(_ ms: [PbMutation], sourceLocation: SourceLocation = #_sourceLocation) -> [Summary] {
    ms.map {
        #expect($0.op == .update, sourceLocation: sourceLocation)
        #expect($0.entity == .task, sourceLocation: sourceLocation)
        #expect($0.clientMutID == "", sourceLocation: sourceLocation)
        return Summary($0.id, $0.task.status, $0.paths)
    }
}

let scheduleMask = ["schedule_kind", "start_date", "end_date", "start_at", "end_at", "tz"]
let repeatMask = ["rrule", "repeat_mode", "exdates"]

// MARK: - Rebase.kt

extension PbTask {
    /// The task after UPDATE `m` under its mask (the test twin of the web's `rebase` for one task UPDATE).
    func applying(_ m: PbMutation) -> PbTask {
        guard case let .task(patch)? = m.patch else { preconditionFailure("not a task mutation") }
        var t = self
        for p in m.paths {
            switch p {
            case "list_id": t.listID = patch.listID
            case "parent_task_id": t.parentTaskID = patch.parentTaskID
            case "title": t.title = patch.title
            case "description_md": t.descriptionMd = patch.descriptionMd
            case "status": t.status = patch.status
            case "priority": t.priority = patch.priority
            case "sort_key": t.sortKey = patch.sortKey
            case "schedule_kind": t.scheduleKind = patch.scheduleKind
            case "start_date": t.startDate = patch.startDate
            case "end_date": t.endDate = patch.endDate
            case "start_at": if patch.hasStartAt { t.startAt = patch.startAt } else { t.clearStartAt() }
            case "end_at": if patch.hasEndAt { t.endAt = patch.endAt } else { t.clearEndAt() }
            case "tz": t.tz = patch.tz
            case "rrule": t.rrule = patch.rrule
            case "repeat_mode": t.repeatMode = patch.repeatMode
            case "exdates": t.exdates = patch.exdates
            case "reminders": t.reminders = patch.reminders
            case "cover": if patch.hasCover { t.cover = patch.cover } else { t.clearCover() }
            case "header_sort_key": t.headerSortKey = patch.headerSortKey
            default: preconditionFailure("unmasked path in the test applier: \(p)")
            }
        }
        return t
    }
}

/// A counter id source for the builders' `idGen` parameter.
final class TestIds {
    private let prefix: String
    private var n = 0

    init(_ prefix: String = "id") { self.prefix = prefix }

    func gen() -> String {
        n += 1
        return "\(prefix)\(n)"
    }
}

/// An id source of UUID-shaped ids (a link id is a UUIDv5 over the raw bytes of both ids).
final class UuidIds {
    private var n = 0

    func gen() -> String {
        n += 1
        let digits = String(n)
        return "00000000-0000-7000-8000-" + String(repeating: "0", count: 12 - digits.count) + digits
    }
}

/// `value` edited (Kotlin's `copy(...)` of a row).
func with<T>(_ value: T, _ edit: (inout T) -> Void) -> T {
    var v = value
    edit(&v)
    return v
}

/// The day and the minute of the wall clock of `zone` at `i`, as (ISO date, minute).
struct WallAt: Hashable, CustomStringConvertible {
    let day: String
    let minute: Int

    init(_ day: String, _ minute: Int) {
        self.day = day
        self.minute = minute
    }

    var description: String { "(\(day), \(minute))" }
}

func wallAt(_ i: Date, _ zone: TimeZone) -> WallAt {
    let w = wallClock(i, zone)
    return WallAt(isoOfEpochDay(w.day), w.minute)
}

/// An RFC 3339 UTC literal of an instant (for the fixtures that take strings).
func rfc3339(_ d: Date) -> String {
    let us = Instants.micros(d)
    let seconds = Int(us >= 0 ? us / 1_000_000 : (us - 999_999) / 1_000_000)
    let dayN = seconds >= 0 ? seconds / 86_400 : (seconds - 86_399) / 86_400
    let s = seconds - dayN * 86_400
    func two(_ n: Int) -> String { n < 10 ? "0\(n)" : String(n) }
    return "\(isoOfEpochDay(dayN))T\(two(s / 3600)):\(two(s / 60 % 60)):\(two(s % 60))Z"
}
