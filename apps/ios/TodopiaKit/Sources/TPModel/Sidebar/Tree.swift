// Port of apps/android/model/src/main/kotlin/com/todopia/model/sidebar/Tree.kt
// The list and tag reads of web/src/lib/model/{list,tag,tasks}.ts the sidebar needs (inboxId, liveTags, completedMs,
// compareCompletion, doneSince). Kotlin's `listDepth` and `liveLists` here duplicate `list/List.kt`'s; the sidebar uses
// TPModel's (List/List.swift), the same reads.
public import Foundation
public import TPProto

/// A list's "Completed" keeps the tasks completed within this many days (A28).
public let doneWindowDays = 90

private let msPerDay: Int64 = 86_400_000

/// Tasks completed before this instant (epoch ms) are out of List mode's "Completed".
public func doneSince(_ nowMs: Int64) -> Int64 { nowMs - Int64(doneWindowDays) * msPerDay }

/// The id of the live Inbox list, once the first bootstrap has delivered it.
public func inboxId(_ r: any PlannerReader) -> String? {
    r.listsIn("").first { $0.kind == .inbox && !$0.hasDeletedAt }?.id
}

/// Live tags, alphabetical (the collation of `locale`; the web's `localeCompare`), then by id.
public func liveTags(_ r: any PlannerReader, locale: Locale) -> [PbTag] {
    r.tags.values.filter { !$0.hasDeletedAt }.sorted { a, b in
        switch a.name.compare(b.name, options: [], range: nil, locale: locale) {
        case .orderedAscending: true
        case .orderedDescending: false
        case .orderedSame: codeUnitLess(a.id, b.id)
        }
    }
}

/// When a task was completed, in epoch ms; a task without `completed_at` (completed here, delta not yet arrived) is the
/// newest of all.
func completedMs(_ t: PbTask) -> Int64 { t.hasCompletedAt ? Instants.millis(t.completedAt) : Int64.max }

/// A closed top-level task of "Completed".
struct Completion {
    let id: String
    let at: Int64
    let wontDo: Bool
}

/// Newest completion first, ties by id.
func newestFirst(_ a: Completion, _ b: Completion) -> Bool {
    if a.at != b.at { return a.at > b.at }
    return codeUnitLess(a.id, b.id)
}
