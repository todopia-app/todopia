// The shell's side of local reminders (TPReminders' "What the shell does"; Android's AppGraph `reminderHook` and
// PlannerSession `syncReminderZone`): the notification center's delegate, which must exist before launch ends while a
// session's `Reminders` exists only once the account is known; the `ReminderHost` that opens and completes tasks; and
// the zone all-day reminders fire on.
import Foundation
import TPCommands
import TPComponents
import TPCore
import TPModel
import TPReminders
import TPSync
@preconcurrency import UserNotifications

/// `UNUserNotificationCenter`'s delegate for the whole process, set before launch ends (the system delivers the tap
/// that launched the app only to a delegate set by then). It forwards to the signed-in session's
/// `ReminderNotificationDelegate`; a response that arrives before a session's reminders exist (a cold launch from a tap
/// or a Complete, the account still loading) is held until they do, and answered empty once the account is signed
/// out (or after `holdLimit`, within the time the system gives a background action).
// @unchecked Sendable: `mode` and `held` are guarded by `lock`; the system calls the delegate on its own queue.
public final nonisolated class NotificationRelay: NSObject, UNUserNotificationCenterDelegate, @unchecked Sendable {
    private enum Mode {
        /// The account is not known yet, or a session is being replaced: responses wait.
        case waiting
        case attached(ReminderNotificationDelegate)
        /// Signed out: nothing of ours is pending; a response is answered at once.
        case none
    }

    private struct Held {
        let id: UUID
        let center: UNUserNotificationCenter
        let response: UNNotificationResponse
        let done: @Sendable () -> Void
    }

    /// How long a response may wait for a session (the system gives a background action about 30 s).
    static let holdLimit: TimeInterval = 20

    private let lock = NSLock()
    private var mode: Mode = .waiting
    private var held: [Held] = []

    override public init() { super.init() }

    /// The session's reminders took over: what waited is handed to them.
    func attach(_ delegate: ReminderNotificationDelegate) {
        let waiting = lock.withLock {
            mode = .attached(delegate)
            defer { held = [] }
            return held
        }
        for h in waiting {
            delegate.userNotificationCenter(h.center, didReceive: h.response, withCompletionHandler: h.done)
        }
    }

    /// The session ended: `signedOut` answers what waits (and what comes) at once; otherwise a next session takes it.
    func detach(signedOut: Bool) {
        let dropped = lock.withLock {
            mode = signedOut ? .none : .waiting
            guard signedOut else { return [Held]() }
            defer { held = [] }
            return held
        }
        for h in dropped { h.done() }
    }

    public func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        willPresent notification: UNNotification,
        withCompletionHandler completionHandler: @escaping @Sendable (UNNotificationPresentationOptions) -> Void
    ) {
        if let target = attached {
            target.userNotificationCenter(center, willPresent: notification, withCompletionHandler: completionHandler)
        } else {
            completionHandler([.banner, .list, .sound]) // the system's default for a notification while open
        }
    }

    public func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        didReceive response: UNNotificationResponse,
        withCompletionHandler completionHandler: @escaping @Sendable () -> Void
    ) {
        enum Route {
            case forward(ReminderNotificationDelegate)
            case answer
            case hold(UUID)
        }
        let route: Route = lock.withLock {
            switch mode {
            case .attached(let d):
                return .forward(d)
            case .none:
                return .answer
            case .waiting:
                let id = UUID()
                held.append(Held(id: id, center: center, response: response, done: completionHandler))
                return .hold(id)
            }
        }
        switch route {
        case .forward(let d):
            d.userNotificationCenter(center, didReceive: response, withCompletionHandler: completionHandler)
        case .answer:
            completionHandler()
        case .hold(let id):
            DispatchQueue.main.asyncAfter(deadline: .now() + Self.holdLimit) { [weak self] in self?.expire(id) }
        }
    }

    private var attached: ReminderNotificationDelegate? {
        lock.withLock { if case .attached(let d) = mode { d } else { nil } }
    }

    private func expire(_ id: UUID) {
        let expired = lock.withLock { () -> Held? in
            guard let i = held.firstIndex(where: { $0.id == id }) else { return nil }
            return held.remove(at: i)
        }
        expired?.done()
    }
}

/// What a notification asks of the app: open the task, complete it, whether its editor is open. One per session.
@MainActor
final class ShellReminderHost: ReminderHost {
    private weak var shell: AppShell?
    private weak var session: PlannerSession?

    init(shell: AppShell, session: PlannerSession) {
        self.shell = shell
        self.session = session
    }

    func openTask(_ target: ReminderTarget) {
        shell?.router.route(.task(id: target.taskId, occurrence: target.occurrence))
    }

    /// Waits for the store, then completes as a widget's checkbox does. False (the responder queues the completion)
    /// when the session cannot run it: not hydrated, ended, or the responder's budget ran out meanwhile (it cancels
    /// this and has queued the entry, so the command must not run as well).
    func completeTask(_ target: ReminderTarget) async -> Bool {
        guard let session, !session.isClosed else { return false }
        await session.awaitHydrated()
        guard !Task.isCancelled, session.isHydrated, !session.isClosed else { return false }
        // Nil: nothing ran (the task not in the store yet, a stale occurrence or anchor): the responder queues the
        // completion and the action drain decides once the store holds the account's data.
        guard session.setDone(
            taskId: target.taskId, occurrence: target.occurrence, done: true, anchor: target.anchor
        ) != nil else {
            return false
        }
        // On disk before the notification is answered: a background launch may be suspended right after, before the
        // write window's timer fires. Bounded, so the responder's budget is never spent here.
        await Self.flush(session.engine, within: .seconds(2))
        return true
    }

    /// `engine.flush()`, given up after `limit` (the write still lands; only the wait ends).
    static func flush(_ engine: Engine, within limit: Duration) async {
        await withTaskGroup(of: Void.self) { group in
            group.addTask { await engine.flush() }
            group.addTask { try? await Task.sleep(for: limit) }
            await group.next()
            group.cancelAll()
        }
    }

    func isEditing(taskId: String) -> Bool { shell?.isEditing?(taskId) ?? false }
}

/// All-day reminders fire on the user's zone (ADR 0018): this device writes its zone to `user_settings.timezone` when it
/// has reminders and the stored zone differs (Android's `syncReminderZone`, as a notifying browser does), but only when
/// its own zone changed since it last wrote it — two devices in two zones must not keep overwriting each other, and a
/// zone chosen on the web stays until this device moves.
enum ReminderZone {
    /// The zone this device last wrote (device-local).
    static let writtenKey = "tp.reminders.zoneWritten"

    /// Runs `settings.timeZone` when it should; true when it ran.
    @MainActor
    @discardableResult
    static func sync(_ planner: PlannerContext, deviceZone zone: String, defaults: UserDefaults) -> Bool {
        guard let settings = planner.reader.settings else { return false }
        if settings.timezone == zone || defaults.string(forKey: writtenKey) == zone { return false }
        guard planner.reader.tasks.values.contains(where: { !$0.reminders.isEmpty && !$0.hasDeletedAt }) else {
            return false
        }
        guard case .ran = planner.run(SettingsCommands.timeZone, zone) else { return false }
        // Recorded only once written: a refused or failed run (reported by the runner) tries again next time.
        defaults.set(zone, forKey: writtenKey)
        return true
    }
}
