// No Kotlin counterpart: Android's `ReminderContent` / `StoredFire` / `ReminderIntents` (what a notification shows and
// carries, its stable tag and the deep link its tap opens) as one value that the plan makes, the scheduler diffs against
// the pending requests and the delegate reads back from a delivered notification.
public import Foundation
import TPCore
import TPModel
public import TPProto

/// The task (and, for an occurrence of a due-mode repeating task, the occurrence's date) a notification is about, and
/// the deep link its tap opens: `todopia://task/<id>?occ=<YYYY-MM-DD>` (`occ` only for a due-mode occurrence).
public nonisolated struct ReminderTarget: Hashable, Sendable {
    public let taskId: String
    /// `YYYY-MM-DD`; nil for the task itself.
    public let occurrence: String?
    /// The day (`YYYY-MM-DD`) of the occurrence the reminder fires for, for every fire of a repeating task (due mode and
    /// completion mode): the series' anchor that occurrence is (its floating start date, or its local start date in the
    /// task's zone; the date the planned identifier carries). A series that repeats after completion stays open when
    /// completed, so this is how a late Complete, a snooze or a delivered notification knows its occurrence has passed.
    /// Nil for a task that does not repeat, and for a notification planned before this field. Not part of the deep link.
    public let anchor: String?

    public init(taskId: String, occurrence: String?, anchor: String? = nil) {
        self.taskId = taskId
        self.occurrence = occurrence
        self.anchor = anchor
    }

    public static let scheme = "todopia"
    public static let host = "task"

    public var url: URL {
        var c = URLComponents()
        c.scheme = Self.scheme
        c.host = Self.host
        c.path = "/" + taskId
        if let occurrence { c.queryItems = [URLQueryItem(name: "occ", value: occurrence)] }
        // A task id is a UUID and an occurrence an ISO date: both are URL-safe, so the components always make a URL.
        guard let url = c.url else { preconditionFailure("not a URL: \(taskId) \(occurrence ?? "")") }
        return url
    }

    /// The target a reminder deep link names; nil for any other URL. An empty or malformed `occ` reads as none.
    public init?(url: URL) {
        guard url.scheme == Self.scheme, url.host == Self.host else { return nil }
        let id = url.path.hasPrefix("/") ? String(url.path.dropFirst()) : url.path
        guard !id.isEmpty, !id.contains("/") else { return nil }
        let occ = URLComponents(url: url, resolvingAgainstBaseURL: false)?
            .queryItems?.first { $0.name == "occ" }?.value
        taskId = id
        occurrence = occ.flatMap { epochDayOfIso($0) == nil ? nil : $0 }
        anchor = nil
    }

    /// Whether the occurrence this targets is still one to remind of in `tasks`: the task is live and to do and, when
    /// the target names a day (`occurrence`, else `anchor`), that day is still an open occurrence of its series — not
    /// completed, skipped or detached since. A target without a day asks only that the task is still to do.
    public func isOpen(in tasks: [String: PbTask]) -> Bool {
        guard let task = tasks[taskId], !task.hasDeletedAt, task.status == .todo else { return false }
        guard let day = occurrence ?? anchor else { return true }
        return isOccurrence(task, day)
    }
}

/// One local notification, as the app wants it: a planned fire or a snooze.
public nonisolated struct ReminderRequest: Hashable, Sendable {
    public enum Kind: String, Sendable {
        /// A fire of the plan (`ReminderPlanner`): the scheduler adds and removes these.
        case planned
        /// A "Snooze 10 min": device-local, kept across replans until it fires.
        case snooze
    }

    public let id: String
    public let kind: Kind
    /// When it shows, to the second.
    public let fireAt: Date
    /// `"<task> · <when>"`.
    public let title: String
    /// The list's name; nil for none.
    public let subtitle: String?
    public let target: ReminderTarget

    public init(id: String, kind: Kind, fireAt: Date, title: String, subtitle: String?, target: ReminderTarget) {
        self.id = id
        self.kind = kind
        self.fireAt = fireAt
        self.title = title
        self.subtitle = subtitle
        self.target = target
    }

    /// The notifications of one task group in the lock screen and the Notification Center.
    public var threadIdentifier: String { "tp.task." + target.taskId }

    /// The same notification again at `at`, as the one snooze of its task occurrence.
    public func snoozed(until at: Date) -> ReminderRequest {
        ReminderRequest(
            id: ReminderIds.snooze(target),
            kind: .snooze,
            fireAt: ReminderIds.wholeSeconds(at),
            title: title,
            subtitle: subtitle,
            target: target
        )
    }
}

/// The identifiers of the requests this module owns. Everything else in the center (another feature's notifications) is
/// never touched.
public nonisolated enum ReminderIds {
    public static let plannedPrefix = "tp.reminder."
    public static let snoozePrefix = "tp.snooze."

    /// Task id + occurrence date + fire instant (epoch seconds): the same fire is the same request across replans.
    public static func planned(taskId: String, occurrence: EpochDay, fireAt: Date) -> String {
        "\(plannedPrefix)\(taskId).\(isoOfEpochDay(occurrence)).\(Int64(wholeSeconds(fireAt).timeIntervalSince1970))"
    }

    /// One snooze per task occurrence: snoozing again replaces it.
    public static func snooze(_ target: ReminderTarget) -> String {
        "\(snoozePrefix)\(target.taskId).\(target.occurrence ?? "-")"
    }

    public static func isOurs(_ id: String) -> Bool { id.hasPrefix(plannedPrefix) || id.hasPrefix(snoozePrefix) }

    /// The whole second a calendar trigger can name: the nearest within a millisecond (an instant made of whole seconds
    /// carries no noise worth a second), else the next, so a reminder is never early.
    public static func wholeSeconds(_ date: Date) -> Date {
        let t = date.timeIntervalSince1970
        let nearest = t.rounded()
        return Date(timeIntervalSince1970: abs(t - nearest) < 0.001 ? nearest : t.rounded(.up))
    }
}
