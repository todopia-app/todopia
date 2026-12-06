// Port of apps/android/feature/search/src/main/kotlin/com/todopia/feature/search/SearchRows.kt
// web/src/lib/features/sidebar/results.ts: the rows of an answer and the second line of a result (pure).
import Foundation
import TPCore
import TPModel
import TPProto

/// A row of the results; `key` is unique in one answer and stable across answers (the list's id).
enum ResultRow: Hashable, Sendable, Identifiable {
    /// A hit whose task the store holds, not trashed. Key `o:<id>` (the open section) or `c:<id>` (Completed).
    case hit(key: String, id: String, hit: SearchHit)
    /// "Completed (N)": `count` is the answer's `doneTotal`.
    case toggle(count: Int, open: Bool)
    /// "N more — refine the search": hits past the caps that are not shown.
    case more(count: Int)

    var id: String {
        switch self {
        case let .hit(key, _, _): key
        case .toggle: "toggle"
        case .more: "more"
        }
    }
}

/// The rows of an answer: the open hits, then "Completed (N)" when any closed task matches, then the closed hits when it
/// is open, then a footer when a shown section is capped. A hit whose task is not `live` (gone or trashed) is skipped.
func resultRows(_ r: SearchResult, doneOpen: Bool, live: (String) -> Bool) -> [ResultRow] {
    var rows: [ResultRow] = []
    for hit in r.open where live(hit.id) { rows.append(.hit(key: "o:\(hit.id)", id: hit.id, hit: hit)) }
    var more = r.openTotal - r.open.count
    if r.doneTotal > 0 {
        rows.append(.toggle(count: r.doneTotal, open: doneOpen))
        if doneOpen {
            for hit in r.done where live(hit.id) { rows.append(.hit(key: "c:\(hit.id)", id: hit.id, hit: hit)) }
            if !r.done.isEmpty { more += r.doneTotal - r.done.count }
        }
    }
    if more > 0 { rows.append(.more(count: more)) }
    return rows
}

/// A closed task's closing day, for the meta of a result without a schedule ("Done 3 Mar 2025").
struct ClosedOn: Hashable, Sendable {
    let wontDo: Bool
    let day: EpochDay
}

/// A result's second line as data (the text is the screen's): the list's hue first. A description-only hit shows its
/// `snippet`; any other shows the list's name, the schedule or the closing day, and "in <parent>" for a subtask whose
/// parent the store holds (`parentTitle` may be blank: the screen says "Untitled task"). A backlog task's line starts
/// with the "Backlog" mark either way.
struct ResultMeta: Hashable, Sendable {
    var hue: Hue
    var backlog: Bool
    var snippet: Snippet?
    var listName: String?
    var schedule: ScheduleLabel?
    var closedOn: ClosedOn?
    var parentTitle: String?
}

func resultMeta(_ t: PbTask, _ hit: SearchHit, _ reader: any PlannerReader, _ zone: TimeZone, _ today: EpochDay) -> ResultMeta {
    let list = reader.lists[t.listID].flatMap { $0.hasDeletedAt ? nil : $0 }
    let hue = hueOf(list?.color ?? "")
    let backlog = t.status == .backlog
    if !hit.inTitle, let snippet = hit.snippet { return ResultMeta(hue: hue, backlog: backlog, snippet: snippet) }
    let schedule = scheduleLabel(scheduleOf(t), zone, today: today)
    let closedOn: ClosedOn? = schedule == nil && t.isClosed && t.hasCompletedAt
        ? ClosedOn(wontDo: t.isWontDo, day: localDay(Instants.date(t.completedAt), zone))
        : nil
    let parent = t.parentTaskID.isEmpty ? nil : reader.tasks[t.parentTaskID].flatMap { $0.hasDeletedAt ? nil : $0 }
    return ResultMeta(
        hue: hue, backlog: backlog, listName: list?.name, schedule: schedule, closedOn: closedOn,
        parentTitle: parent?.title
    )
}
