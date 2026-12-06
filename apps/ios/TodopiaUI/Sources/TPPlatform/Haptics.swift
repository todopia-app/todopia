// Haptic feedback, the iOS twin of apps/android/ui/src/main/kotlin/com/todopia/ui/Haptics.kt.
import UIKit

/// The few haptics the app plays. Generators are kept and prepared, so the first tap of a gesture is not late.
@MainActor
public final class Haptics {
    public static let shared = Haptics()

    private let lift = UIImpactFeedbackGenerator(style: .medium)
    private let tick = UISelectionFeedbackGenerator()
    private let notify = UINotificationFeedbackGenerator()

    private init() {}

    /// A card lifts under the finger (long-press start).
    public func lifted() {
        lift.impactOccurred()
        tick.prepare()
    }

    /// A drag crossed a snap step (15 minutes, a day).
    public func stepped() {
        tick.selectionChanged()
        tick.prepare()
    }

    /// A task was completed.
    public func completed() { notify.notificationOccurred(.success) }

    /// Something was refused (a drop that is not allowed).
    public func refused() { notify.notificationOccurred(.warning) }

    /// Warm up before a gesture that will play `lifted` soon.
    public func prepareLift() { lift.prepare() }
}
