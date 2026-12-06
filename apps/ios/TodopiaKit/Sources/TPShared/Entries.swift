// What the App Group queues carry (ADR 0047 §8–9).
import Foundation

/// A task typed into a capture surface (the Quick add widget's screen, the control, Siri / Shortcuts, the icon's quick
/// action). The id is made at capture time, so draining twice creates the task once.
public struct CaptureEntry: Codable, Hashable, Sendable {
    public let v: Int
    /// The new task's id (UUIDv7).
    public let id: String
    /// When it was captured, Unix milliseconds.
    public let at: Int64
    public let title: String

    public init(id: String, at: Int64, title: String) {
        v = 1
        self.id = id
        self.at = at
        self.title = title
    }
}

/// Something a widget or a notification did to a task while the app was not running. The app drains these into
/// commands; `id` makes a drained action idempotent.
public struct ActionEntry: Codable, Hashable, Sendable {
    public enum Kind: String, Codable, Sendable {
        /// Close a task as done (or one occurrence of a repeating task, with `occ`).
        case complete
        /// Reopen a closed task (or occurrence).
        case reopen
    }

    public let v: Int
    public let id: String
    public let kind: Kind
    public let task: String
    /// The occurrence date (`YYYY-MM-DD`) of a due-mode repeating task; nil for the task itself.
    public let occ: String?
    public let at: Int64
    /// The day (`YYYY-MM-DD`) the task was on when the action was taken (its schedule's start day), for a task that
    /// stays open when completed — a series that repeats after completion. The app applies the action only while the
    /// task is still on that day, so a replayed entry or a stale notification cannot complete the next occurrence too.
    /// Nil when unknown (entries written before this field) or for a task without a schedule.
    public let anchor: String?

    public init(id: String, kind: Kind, task: String, occ: String?, at: Int64, anchor: String? = nil) {
        v = 1
        self.id = id
        self.kind = kind
        self.task = task
        self.occ = occ
        self.at = at
        self.anchor = anchor
    }
}

/// The title rule of every capture surface (the capture screen, Siri / Shortcuts; Android's `cleanTitle`,
/// apps/android/feature/capture/src/main/kotlin/com/todopia/feature/capture/CaptureTitle.kt): NUL dropped, trimmed, at
/// most the server's 500 code points (`maxTitleRunes`, server/internal/planner/task/task.go), so a pasted wall of text
/// cannot become one title.
public enum CaptureTitle {
    public static let maxCodePoints = 500

    public static func clean(_ raw: String) -> String {
        let trimmed = raw.replacingOccurrences(of: "\u{0}", with: "").trimmingCharacters(in: .whitespacesAndNewlines)
        let scalars = trimmed.unicodeScalars
        guard scalars.count > maxCodePoints else { return trimmed }
        let end = scalars.index(scalars.startIndex, offsetBy: maxCodePoints)
        return String(String.UnicodeScalarView(scalars[..<end])).trimmingCharacters(in: .whitespacesAndNewlines)
    }
}
