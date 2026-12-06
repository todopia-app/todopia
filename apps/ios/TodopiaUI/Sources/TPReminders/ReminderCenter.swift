// No Kotlin counterpart: the seam over UNUserNotificationCenter (Android's `ReminderScheduler` over AlarmManager and
// `ReminderNotifier` over NotificationManager), so the scheduler, the permission and the delegate are tested against a
// fake center and the system's types stay in this file and `ReminderNotificationDelegate`.
public import Foundation
import TPCore
@preconcurrency import UserNotifications

/// Whether the system lets the app notify: the user's answer to the prompt, or their later switch in Settings.
public enum ReminderAuthorization: Hashable, Sendable {
    /// Never asked: the prompt can still be shown.
    case notDetermined
    /// Refused (or switched off in Settings): only Settings can turn it on.
    case denied
    /// Allowed (provisional and ephemeral grants included).
    case authorized
}

/// A pending request of the center: its identifier and, when it is one of ours and readable, what it holds.
public nonisolated struct PendingNotification: Hashable, Sendable {
    public let id: String
    /// Nil for a request that is not ours, or whose trigger has no next date (it is firing, or has fired).
    public let request: ReminderRequest?

    public init(id: String, request: ReminderRequest?) {
        self.id = id
        self.request = request
    }
}

/// The notification center as the reminders use it. The system's is `SystemReminderCenter`; tests use a fake.
public protocol ReminderNotificationCenter: AnyObject {
    func authorization() async -> ReminderAuthorization

    /// Shows the system prompt (once: later calls answer with the standing decision).
    func requestAuthorization() async throws -> Bool

    /// Every pending request of the app, ours and foreign.
    func pending() async -> [PendingNotification]

    /// Adds `request`; a pending request with the same identifier is replaced in one step, so a notification about to
    /// fire is never dropped.
    func add(_ request: ReminderRequest) async throws

    func remove(ids: [String])

    /// The identifiers of the delivered notifications of the app (they stay in the Notification Center until dismissed).
    func delivered() async -> [String]

    /// The delivered notifications of the app with what each holds when it is one of ours and readable (as `pending`).
    func deliveredRequests() async -> [PendingNotification]

    func removeDelivered(ids: [String])

    /// Registers the reminder category (the Complete and Snooze actions), keeping the app's other categories.
    func registerCategory()
}

extension ReminderNotificationCenter {
    /// A center that cannot read its delivered notifications back answers their identifiers alone: none can be judged,
    /// so a replan removes none of them.
    public func deliveredRequests() async -> [PendingNotification] {
        await delivered().map { PendingNotification(id: $0, request: nil) }
    }
}

/// The reminder category and its actions: what a notification offers and what the delegate reads back.
public nonisolated enum ReminderCategory {
    public static let identifier = "tp.reminder"
    public static let complete = "tp.reminder.complete"
    public static let snooze = "tp.reminder.snooze"

    /// "Snooze 10 min": how far a snooze moves a reminder.
    public static let snoozeInterval: TimeInterval = 10 * 60
}

// MARK: - The system's center

/// The app's `UNUserNotificationCenter`.
public final class SystemReminderCenter: ReminderNotificationCenter {
    private let center: UNUserNotificationCenter

    public init(center: UNUserNotificationCenter = .current()) { self.center = center }

    public func authorization() async -> ReminderAuthorization {
        switch await center.notificationSettings().authorizationStatus {
        case .notDetermined: .notDetermined
        case .denied: .denied
        case .authorized, .provisional, .ephemeral: .authorized
        @unknown default: .denied
        }
    }

    public func requestAuthorization() async throws -> Bool {
        try await center.requestAuthorization(options: [.alert, .sound])
    }

    public func pending() async -> [PendingNotification] {
        await center.pendingNotificationRequests().map {
            PendingNotification(id: $0.identifier, request: ReminderRequest(un: $0))
        }
    }

    public func add(_ request: ReminderRequest) async throws {
        try await center.add(request.unRequest())
    }

    public func remove(ids: [String]) {
        guard !ids.isEmpty else { return }
        center.removePendingNotificationRequests(withIdentifiers: ids)
    }

    public func delivered() async -> [String] {
        await center.deliveredNotifications().map(\.request.identifier)
    }

    public func deliveredRequests() async -> [PendingNotification] {
        await center.deliveredNotifications().map {
            PendingNotification(id: $0.request.identifier, request: ReminderRequest(un: $0.request))
        }
    }

    public func removeDelivered(ids: [String]) {
        guard !ids.isEmpty else { return }
        center.removeDeliveredNotifications(withIdentifiers: ids)
    }

    public func registerCategory() {
        let category = ReminderCategory.make()
        // setNotificationCategories replaces the whole set: keep whatever else the app registered.
        center.getNotificationCategories { [center] existing in
            var all = existing.filter { $0.identifier != ReminderCategory.identifier }
            all.insert(category)
            center.setNotificationCategories(all)
        }
    }
}

extension ReminderCategory {
    /// The category every reminder carries. Complete runs in the background without unlocking: closing a task is
    /// undoable, never destructive, and a to-do reminder that needs Face ID to be ticked off is one nobody ticks off from
    /// the lock screen (Android's Complete is the same). Neither action opens the app. With "Show Previews" off the lock
    /// screen shows the placeholder, not the task: the category does not ask for the title or subtitle to stay visible.
    static func make() -> UNNotificationCategory {
        let complete = UNNotificationAction(
            identifier: Self.complete,
            title: String(localized: "Complete"),
            options: [],
            icon: UNNotificationActionIcon(systemImageName: "checkmark.circle")
        )
        let snooze = UNNotificationAction(
            identifier: Self.snooze,
            title: String(localized: "Snooze 10 min"),
            options: [],
            icon: UNNotificationActionIcon(systemImageName: "clock")
        )
        return UNNotificationCategory(
            identifier: Self.identifier,
            actions: [complete, snooze],
            intentIdentifiers: [],
            hiddenPreviewsBodyPlaceholder: String(localized: "Reminder"),
            options: []
        )
    }
}

// MARK: - A request as the system's

nonisolated extension ReminderRequest {
    private static let taskKey = "task"
    private static let occurrenceKey = "occ"
    /// The target's anchor day (`ReminderTarget.anchor`), `YYYY-MM-DD`; absent for a task that does not repeat.
    static let anchorKey = "anchor"
    private static let urlKey = "url"

    /// A calendar trigger names the instant in UTC, so it fires at that instant wherever the device is when it rings.
    private static let utc = TimeZone.gmt

    private static var utcCalendar: Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = utc
        return calendar
    }

    /// The request for the system: the content, a one-off calendar trigger on `fireAt` and the category with its actions.
    public func unRequest() -> UNNotificationRequest {
        let content = UNMutableNotificationContent()
        content.title = title
        if let subtitle { content.subtitle = subtitle }
        content.sound = .default
        content.threadIdentifier = threadIdentifier
        content.categoryIdentifier = ReminderCategory.identifier
        content.targetContentIdentifier = target.url.absoluteString
        // `.timeSensitive` would break through a Focus and needs an entitlement: left to a later decision (the report).
        content.interruptionLevel = .active
        var info: [String: String] = [Self.taskKey: target.taskId, Self.urlKey: target.url.absoluteString]
        if let occurrence = target.occurrence { info[Self.occurrenceKey] = occurrence }
        if let anchor = target.anchor { info[Self.anchorKey] = anchor }
        content.userInfo = info

        let calendar = Self.utcCalendar
        var components = calendar.dateComponents([.year, .month, .day, .hour, .minute, .second], from: fireAt)
        components.calendar = calendar
        components.timeZone = Self.utc
        let trigger = UNCalendarNotificationTrigger(dateMatching: components, repeats: false)
        return UNNotificationRequest(identifier: id, content: content, trigger: trigger)
    }

    /// What a request of ours holds; nil for a foreign request, one without a task or one whose trigger is not the
    /// calendar trigger `unRequest` makes. The instant is read from the trigger's components, not from `nextTriggerDate()`:
    /// that answers nil (or a later date that matches the day alone) once the instant has passed, and a delivered
    /// notification's request is read back the same way.
    public init?(un request: UNNotificationRequest) {
        let kind: Kind
        if request.identifier.hasPrefix(ReminderIds.plannedPrefix) {
            kind = .planned
        } else if request.identifier.hasPrefix(ReminderIds.snoozePrefix) {
            kind = .snooze
        } else {
            return nil
        }
        let content = request.content
        guard let taskId = content.userInfo[Self.taskKey] as? String, !taskId.isEmpty,
              let trigger = request.trigger as? UNCalendarNotificationTrigger,
              let at = Self.instant(of: trigger.dateComponents)
        else { return nil }
        self.init(
            id: request.identifier,
            kind: kind,
            fireAt: at,
            title: content.title,
            subtitle: content.subtitle.isEmpty ? nil : content.subtitle,
            target: ReminderTarget(
                taskId: taskId,
                occurrence: content.userInfo[Self.occurrenceKey] as? String,
                anchor: (content.userInfo[Self.anchorKey] as? String).flatMap { epochDayOfIso($0) == nil ? nil : $0 }
            )
        )
    }

    private static func instant(of c: DateComponents) -> Date? {
        guard c.timeZone == utc, c.year != nil, c.month != nil, c.day != nil,
              c.hour != nil, c.minute != nil, c.second != nil
        else { return nil }
        var named = DateComponents()
        named.year = c.year
        named.month = c.month
        named.day = c.day
        named.hour = c.hour
        named.minute = c.minute
        named.second = c.second
        return utcCalendar.date(from: named)
    }
}
