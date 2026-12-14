// What the settings screens ask of the app besides data changes (those go through the command runner, root invariant 3).
// Android's `SettingsActions` / `SettingsDevice` / `ErrorJournal`, as small protocols the shell implements, so this
// feature imports no other feature (TPReminders) and holds no singleton.
public import Foundation
public import TPPlatform

/// The notification permission as Settings shows it (TPReminders' `ReminderAuthorization`).
public nonisolated enum SettingsNotificationState: Hashable, Sendable {
    /// Never asked: the system prompt can still be shown.
    case notDetermined
    /// Refused, or switched off in the system's settings: only those can turn it on.
    case denied
    /// Allowed.
    case authorized
}

/// Settings' view of the notification permission. The shell adapts TPReminders' `Reminders` to it:
/// `state` maps `reminders.permission.status` (an `@Observable`, so a row follows it), `refresh()` is
/// `permission.refresh()`, `request()` is `permission.request()` (it shows the prompt once and never again) and
/// `systemSettingsURL` is `Reminders.notificationSettingsURL`.
@MainActor
public protocol SettingsNotifications: AnyObject {
    var state: SettingsNotificationState { get }

    /// The system's notification settings for the app (`UIApplication.openNotificationSettingsURLString`), where a
    /// denied permission can be turned on.
    var systemSettingsURL: URL? { get }

    /// Reads the system's standing decision (the user changes it in Settings at any time).
    func refresh() async

    /// Shows the system prompt when the user was never asked; otherwise does nothing.
    func request() async
}

/// The error journal as the About group reads it (Android's `ErrorJournal`). `TPPlatform.Journal` is one; both calls do
/// their disk work off the main actor.
public nonisolated protocol SettingsJournal: Sendable {
    /// Every entry, newest first.
    func entries() async -> [JournalEntry]

    /// Deletes every entry.
    func clear() async
}

nonisolated extension Journal: SettingsJournal {}

/// What About shows of the build and the pages it links. A link the shell has not configured is not shown (the
/// URLs are the product's, never invented here).
public struct SettingsAbout {
    public var build: BuildInfo
    public var privacyPolicy: URL?
    public var termsOfService: URL?
    /// The public "AI assistants" page (todopia.app/ai); the row is shown only when the shell configured it.
    public var aiAssistants: URL?

    public init(
        build: BuildInfo = .current, privacyPolicy: URL? = nil, termsOfService: URL? = nil, aiAssistants: URL? = nil
    ) {
        self.build = build
        self.aiAssistants = aiAssistants
        self.privacyPolicy = privacyPolicy
        self.termsOfService = termsOfService
    }

    /// `1.2.3 (45)`.
    var versionText: String { "\(build.version) (\(build.build))" }
}
