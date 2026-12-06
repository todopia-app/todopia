// No Kotlin counterpart (Android's `ReminderReceiver` receives the notification's buttons as broadcasts): the app's
// `UNUserNotificationCenterDelegate`. The system calls it off the main actor with non-Sendable objects; each method
// reads what it needs into plain values at once and hops to the main actor deliberately.
public import Foundation
@preconcurrency public import UserNotifications

/// Install it as `UNUserNotificationCenter.current().delegate` before the app finishes launching (the system delivers a
/// tap that launched the app only to a delegate set by then), and keep a strong reference: the center's is weak.
public final nonisolated class ReminderNotificationDelegate: NSObject, UNUserNotificationCenterDelegate, Sendable {
    private let responder: ReminderResponder

    public init(responder: ReminderResponder) {
        self.responder = responder
        super.init()
    }

    /// A notification arrives while the app is in the foreground: a banner with the sound, unless the task's editor is
    /// open on it.
    public func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        willPresent notification: UNNotification,
        withCompletionHandler completionHandler: @escaping @Sendable (UNNotificationPresentationOptions) -> Void
    ) {
        let request = ReminderRequest(un: notification.request)
        Task { @MainActor [responder] in
            // A request that is not ours (another feature's) is presented as the system's default would.
            let show = request.map { responder.presentation(of: $0) == .banner } ?? true
            completionHandler(show ? [.banner, .list, .sound] : [])
        }
    }

    /// The user tapped the notification or chose one of its actions.
    public func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        didReceive response: UNNotificationResponse,
        withCompletionHandler completionHandler: @escaping @Sendable () -> Void
    ) {
        let action = ReminderAction(identifier: response.actionIdentifier)
        let request = ReminderRequest(un: response.notification.request)
        guard let action, let request else {
            completionHandler()
            return
        }
        Task { @MainActor [responder] in
            await responder.handle(action, on: request)
            completionHandler()
        }
    }
}
