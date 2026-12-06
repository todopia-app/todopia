// Port of apps/android/model/src/test/kotlin/com/todopia/model/view/ViewFixtures.kt
// Fixtures of the view tests (calendar, sidebar, search): small rows for the fields a test varies.
import Foundation
import TPProto
@testable import TPModel

/// The Timestamp of epoch milliseconds (Kotlin's `ts(ms)`).
func tsMs(_ ms: Int64) -> Google_Protobuf_Timestamp { ts(instant(ms: ms)) }

func mkTask(_ id: String, _ listId: String = "", _ sortKey: String = "", status: PbTaskStatus = .todo) -> PbTask {
    var t = PbTask()
    t.id = id
    t.listID = listId
    t.sortKey = sortKey
    t.status = status
    return t
}

func mkList(
    _ id: String,
    _ sortKey: String = "",
    parentId: String = "",
    color: String = "",
    kind: PbListKind = .custom
) -> PbList {
    var l = PbList()
    l.id = id
    l.sortKey = sortKey
    l.parentID = parentId
    l.color = color
    l.kind = kind
    return l
}

func mkTag(_ id: String, _ name: String) -> PbTag {
    var t = PbTag()
    t.id = id
    t.name = name
    return t
}

func mkLink(_ taskId: String, _ tagId: String) -> PbTaskTag { link("\(taskId)+\(tagId)", taskId, tagId) }

/// A reader over the rows (Kotlin's view-test `reader`).
func views(
    lists: [PbList] = [],
    tasks: [PbTask] = [],
    tags: [PbTag] = [],
    links: [PbTaskTag] = []
) -> MapPlannerReader {
    MapPlannerReader(
        lists: byId(lists, \.id),
        tasks: byId(tasks, \.id),
        tags: byId(tags, \.id),
        taskTags: byId(links, \.id)
    )
}

/// A timed task from `start` to `end` (RFC 3339) in `tz`.
func timedTask(
    _ id: String,
    _ start: String,
    _ end: String,
    _ tz: String = "Europe/Berlin",
    status: PbTaskStatus = .todo
) -> PbTask {
    var t = mkTask(id, status: status)
    t.scheduleKind = .timed
    t.startAt = ts(instant(start))
    t.endAt = ts(instant(end))
    t.tz = tz
    return t
}

/// An all-day task on `from`...`to` (ISO dates).
func allDayTask(_ id: String, _ from: String, _ to: String? = nil, status: PbTaskStatus = .todo) -> PbTask {
    var t = mkTask(id, status: status)
    t.scheduleKind = .allDay
    t.startDate = from
    t.endDate = to ?? from
    return t
}

/// A repeating all-day task.
func repeatingAllDay(_ id: String, _ rule: String, _ from: String, _ to: String? = nil) -> PbTask {
    var t = allDayTask(id, from, to)
    t.rrule = rule
    t.repeatMode = .due
    return t
}

/// A repeating timed task.
func repeatingTimed(_ id: String, _ rule: String, _ start: String, _ end: String, _ tz: String) -> PbTask {
    var t = timedTask(id, start, end, tz)
    t.rrule = rule
    t.repeatMode = .due
    return t
}

/// A stored JSON object as the owner of the persisted view state reads it; nil for anything else.
func jsonObject(_ raw: String?) -> [String: StoredValue]? { raw.flatMap { StoredValue.object(json: $0) } }

/// Whether two arrays share their storage (Kotlin's `assertSame` of a list).
func sameStorage<T>(_ a: [T], _ b: [T]) -> Bool {
    a.withUnsafeBufferPointer { pa in b.withUnsafeBufferPointer { pb in pa.baseAddress == pb.baseAddress } }
}
