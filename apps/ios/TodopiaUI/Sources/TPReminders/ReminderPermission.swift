// Port of apps/android/feature/reminders/src/main/kotlin/com/todopia/feature/reminders/ReminderPermissions.kt
// (`needsNotificationPermission`, `notificationsEnabled`): what the platform asks before reminders can work. Android
// only looks and the app asks; here the same object also asks, once, because iOS shows its prompt once and never again.
import Foundation
public import Observation
import TPCore

/// The notification permission as Settings and the editor see it. Asked once when the signed-in main screen first shows
/// (`askAtStart`, owner 2026-11-28: reminders matter, the user should not have to find "Allow" in Settings), and again
/// when the first reminder is set while the user was still never asked (`request()`); Settings shows `status` and, when
/// it is `denied`, sends the user to the system's notification settings.
@Observable
public final class ReminderPermission {
    public private(set) var status: ReminderAuthorization = .notDetermined

    @ObservationIgnored private let center: any ReminderNotificationCenter

    public init(center: any ReminderNotificationCenter) { self.center = center }

    /// Whether notifications can show.
    public var isAuthorized: Bool { status == .authorized }

    /// Reads the system's standing decision (the user can change it in Settings at any time): at start and on every
    /// foreground.
    @discardableResult
    public func refresh() async -> ReminderAuthorization {
        status = await center.authorization()
        return status
    }

    /// Shows the system prompt when the user was never asked; otherwise answers the standing decision without a prompt.
    /// A prompt that fails is reported and reads as not granted (the next call may ask again).
    @discardableResult
    public func request() async -> ReminderAuthorization {
        let current = await refresh()
        guard current == .notDetermined else { return current }
        do {
            _ = try await center.requestAuthorization()
        } catch {
            Faults.report(area: "reminders.permission", error: error)
        }
        return await refresh()
    }

    /// The ask at the start: the system prompt once per install, only while the user was never asked. A user who answered
    /// (here, in Settings, in the system's settings) is never asked again, and neither is one this ask already prompted
    /// (a prompt that failed, an app killed while it showed): `defaults` remembers it, written before the prompt shows.
    /// Returns whether it prompted.
    @discardableResult
    public func askAtStart(defaults: UserDefaults) async -> Bool {
        let asked = defaults.bool(forKey: StartAsk.askedKey)
        guard !asked else { return false }
        let current = await refresh()
        guard StartAsk.shouldAsk(current, alreadyAsked: asked) else {
            // Answered already: nothing will ever be asked at the start again.
            if current != .notDetermined { defaults.set(true, forKey: StartAsk.askedKey) }
            return false
        }
        defaults.set(true, forKey: StartAsk.askedKey)
        await request()
        return true
    }
}

/// The rule of the ask at the start (`ReminderPermission.askAtStart`). Pure.
public enum StartAsk {
    /// The device's memory that the ask at the start has prompted or found an answer (per install).
    public static let askedKey = "tp.reminders.askedAtStart"

    /// Only a user never asked, and never asked by this ask before: a refusal is final (only the system's settings turn
    /// notifications on again) and an answer is not asked twice.
    public static func shouldAsk(_ status: ReminderAuthorization, alreadyAsked: Bool) -> Bool {
        status == .notDetermined && !alreadyAsked
    }
}
