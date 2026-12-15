// Port of apps/android/feature/reminders/src/main/kotlin/com/todopia/feature/reminders/Reminders.kt (the module's entry
// point for the app: install, reschedule, clear, the permission). The object graph of the module; the shell makes one.
public import Foundation
public import TPShared
public import TPSync
import TPCore
import TPModel
import TPProto
import UIKit

/// The device's zone and locale, read afresh at every replan (the user changes them while the app lives). The clock
/// style is not the device's: it is the user's synced `time_format` (`Preferences.hour12`, 24-hour unless 12-hour was
/// chosen, owner 2026-12-15), as the server's push reads it.
public struct ReminderEnvironment {
    public let zone: () -> TimeZone
    public let locale: () -> Locale
    public let words: () -> ReminderWords

    public init(
        zone: @escaping () -> TimeZone,
        locale: @escaping () -> Locale,
        words: @escaping () -> ReminderWords
    ) {
        self.zone = zone
        self.locale = locale
        self.words = words
    }

    /// The device's. The user's zone is the device zone (Android's rule; the app writes it to `user_settings.timezone`
    /// when it differs, ADR 0018): resolved by name through `Zones`, the grammar the server accepts.
    public static let system = ReminderEnvironment(
        zone: {
            let current = TimeZone.autoupdatingCurrent
            return Zones.zone(named: current.identifier) ?? current
        },
        locale: { Locale.autoupdatingCurrent },
        words: { ReminderWords.localized }
    )

    /// The format of a plan for the user whose settings row is `settings` (nil before the bootstrap: the defaults).
    func format(_ settings: PbUserSettings?) -> ReminderFormat {
        let locale = locale()
        let hour12 = preferences(settings, locale).hour12
        return ReminderFormat(zone: zone(), locale: locale, hour12: hour12, words: words())
    }
}

/// Local reminders: the plan of the earliest fires kept as pending notifications, the actions, the permission.
///
/// What the shell does:
/// - at launch, before it finishes: `UNUserNotificationCenter.current().delegate = reminders.delegate`;
/// - `host` = its `ReminderHost`; `start()` once the account's store exists;
/// - `await replan()` when the store has hydrated, when the scene becomes active (the module also listens for
///   `didBecomeActive`) and in its background refresh task;
/// - `await clear()` on sign-out, before the store is wiped;
/// - the signed-in main screen's first appearance calls `await askAtStart(defaults:)` (once per install);
/// - the editor's "first reminder set" calls `await requestPermission()`; Settings reads `permission.status`.
public final class Reminders {
    public let permission: ReminderPermission
    public let delegate: ReminderNotificationDelegate

    private let scheduler: ReminderScheduler
    private let responder: ReminderResponder
    private let center: any ReminderNotificationCenter

    /// The shell's side of a notification (a tap, Complete, whether the task's editor is open). Weak.
    public var host: (any ReminderHost)? {
        get { responder.host }
        set { responder.host = newValue }
    }

    /// - Parameters:
    ///   - store: the account's store; its changes to tasks, lists and settings replan.
    ///   - center: the system's (`SystemReminderCenter()`), or a fake.
    ///   - actionQueue: `AppGroup.container()?.actionQueue`: where a Complete that the app cannot run yet is queued.
    ///   - isReady: whether the store has hydrated (`engine.isHydrated`): nothing is planned before.
    public init(
        store: any StoreReader,
        center: any ReminderNotificationCenter,
        actionQueue: LineQueue<ActionEntry>?,
        isReady: @escaping () -> Bool,
        clock: any Clock = SystemClock(),
        timers: any SyncScheduler = MainScheduler.shared,
        environment: ReminderEnvironment = .system,
        notifications: NotificationCenter = .default
    ) {
        let permission = ReminderPermission(center: center)
        let responder = ReminderResponder(center: center, actionQueue: actionQueue, clock: clock, timers: timers)
        self.center = center
        self.permission = permission
        self.responder = responder
        delegate = ReminderNotificationDelegate(responder: responder)
        scheduler = ReminderScheduler(
            store: store,
            center: center,
            permission: permission,
            clock: clock,
            timers: timers,
            format: { [store] in environment.format(store.settings) },
            isReady: isReady,
            notifications: notifications
        )
    }

    /// Registers the notification category and starts listening (the store, the zone, the locale, the foreground).
    public func start() {
        center.registerCategory()
        scheduler.start()
    }

    public func stop() { scheduler.stop() }

    /// Makes the pending notifications equal the plan now (the store hydrated, the app active, a background refresh).
    public func replan() async { await scheduler.replan() }

    /// Sign-out: every reminder of this module, pending and delivered, goes.
    public func clear() async { await scheduler.clear() }

    /// Asks for the notification permission if the user was never asked, and plans when it is granted: call it when the
    /// first reminder is set. Returns the standing decision.
    @discardableResult
    public func requestPermission() async -> ReminderAuthorization {
        let before = permission.status
        let after = await permission.request()
        if after == .authorized, before != .authorized { await scheduler.replan() }
        return after
    }

    /// The ask at the start (`ReminderPermission.askAtStart`): the signed-in main screen showed. Plans when it is granted.
    public func askAtStart(defaults: UserDefaults) async {
        let before = permission.status
        guard await permission.askAtStart(defaults: defaults) else { return }
        if permission.status == .authorized, before != .authorized { await scheduler.replan() }
    }

    /// The system's notification settings for this app, where a denied permission is turned on again.
    public static var notificationSettingsURL: URL? { URL(string: UIApplication.openNotificationSettingsURLString) }
}
