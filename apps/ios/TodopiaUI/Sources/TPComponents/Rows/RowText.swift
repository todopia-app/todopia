// What a row shows of a task, as pure functions: the Title case display (apps/android/feature/tasks/.../RowItems.kt
// `displayTitle`), the subtask ring's counts (`subtaskProgress`, the web's), the attachment mark, the checkbox's tone
// (components/TaskRow.kt `priorityTone`) and the matched words of a search result (feature/search/SearchRowViews.kt
// `marked`, the web's `<mark>`).
public import Foundation
public import TPDesign
public import TPModel
public import TPProto

/// A task's subtasks: `done` of `total` (notes and won't-do subtasks are no work and not counted).
public nonisolated struct SubtaskProgress: Hashable, Sendable {
    public let done: Int
    public let total: Int

    public init(done: Int, total: Int) {
        self.done = done
        self.total = total
    }
}

/// A task's title as a row shows it: the Title case preference changes the display only, never the stored title. Each
/// letter that starts a word (after white space, or first) is title-cased.
public nonisolated func displayTitle(_ title: String, titleCase: Bool) -> String {
    if !titleCase || title.isEmpty { return title }
    var out = ""
    out.reserveCapacity(title.utf8.count)
    var startOfWord = true
    for c in title {
        if startOfWord && c.isLetter {
            // A Character's title case: its first scalar's titlecase mapping, the rest lower as written.
            out += String(c).capitalized(with: Locale(identifier: ""))
        } else {
            out.append(c)
        }
        startOfWord = c.isWhitespace
    }
    return out
}

/// Done of the shown subtasks of `id` (notes and won't-do subtasks are no work); nil without any.
public func subtaskProgress(_ reader: any PlannerReader, _ id: String) -> SubtaskProgress? {
    var done = 0
    var total = 0
    for c in reader.childrenOf(id) where !c.hasDeletedAt {
        if c.status == .note || c.status == .wontDo { continue }
        total += 1
        if c.status == .done { done += 1 }
    }
    return total == 0 ? nil : SubtaskProgress(done: done, total: total)
}

/// Whether a description carries an attachment reference (`](att:`, the web's mark).
public nonisolated func hasAttachments(_ descriptionMd: String) -> Bool { descriptionMd.contains("](att:") }

/// A task's priority as the checkbox shows it: 3 High, 2 Medium, 1 Low, anything else none.
public nonisolated func priorityTone(_ priority: Int) -> TPDesign.Priority {
    switch priority {
    case 1: .low
    case 2: .medium
    case 3: .high
    default: .none
    }
}

/// Whether a task repeats: an `rrule` the model can read (a broken rule shows no mark).
public nonisolated func repeats(_ task: PbTask) -> Bool { !task.rrule.isEmpty && Series.of(task) != nil }

/// `text` with its `ranges` (UTF-16 code units, as the search index reports them) strongly emphasised: the matched
/// words. A range out of order or past the end is skipped; the characters are unchanged.
public nonisolated func marked(_ text: String, _ ranges: [MatchRange]) -> AttributedString {
    var out = AttributedString(text)
    if ranges.isEmpty { return out }
    let units = text.utf16.count
    var at = 0
    for r in ranges {
        guard r.start >= at, r.start < r.end, r.end <= units else { continue }
        let from = String.Index(utf16Offset: r.start, in: text)
        let to = String.Index(utf16Offset: r.end, in: text)
        guard let lower = AttributedString.Index(from, within: out),
              let upper = AttributedString.Index(to, within: out), lower < upper else { continue }
        out[lower..<upper].inlinePresentationIntent = .stronglyEmphasized
        at = r.end
    }
    return out
}
