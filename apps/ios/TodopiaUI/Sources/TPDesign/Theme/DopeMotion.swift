// Port of apps/android/ui/src/main/kotlin/com/todopia/ui/theme/DopeMotion.kt
import QuartzCore
import SwiftUI
import UIKit

/// The emphasis easing: the web's `cubic-bezier(.165, .84, .44, 1)` (`--ease-out`).
public nonisolated enum DopeEasing {
    public static let x1 = 0.165
    public static let y1 = 0.84
    public static let x2 = 0.44
    public static let y2 = 1.0

    /// The curve for SwiftUI's `UnitCurve`-based APIs.
    public static var unitCurve: UnitCurve {
        .bezier(startControlPoint: UnitPoint(x: x1, y: y1), endControlPoint: UnitPoint(x: x2, y: y2))
    }

    /// The curve for Core Animation (the calendar's UIKit animations).
    public static var timingFunction: CAMediaTimingFunction {
        CAMediaTimingFunction(controlPoints: Float(x1), Float(y1), Float(x2), Float(y2))
    }
}

/// Motion tokens (150 / 200 / 280 ms on ``DopeEasing``). `enabled` is false under Reduce Motion: every animation is
/// then `nil` (a snap) and a component draws its end state, as Android does under "remove animations".
public nonisolated struct DopeMotion: Sendable, Hashable {
    public static let fastSeconds = 0.150
    public static let baseSeconds = 0.200
    public static let slowSeconds = 0.280

    public let enabled: Bool

    public init(enabled: Bool = true) {
        self.enabled = enabled
    }

    /// The motion for the Reduce Motion setting (SwiftUI's `accessibilityReduceMotion` or `UIAccessibility`).
    public init(reduceMotion: Bool) {
        self.enabled = !reduceMotion
    }

    /// The device's current setting, for UIKit code. Reads UIKit: call it on the main actor.
    @MainActor
    public static var current: DopeMotion {
        DopeMotion(reduceMotion: UIAccessibility.isReduceMotionEnabled)
    }

    public var fast: Animation? { spec(seconds: Self.fastSeconds) }
    public var base: Animation? { spec(seconds: Self.baseSeconds) }
    public var slow: Animation? { spec(seconds: Self.slowSeconds) }

    /// A timing curve of `seconds` on the emphasis easing, or `nil` (no animation) under Reduce Motion.
    public func spec(seconds: Double) -> Animation? {
        enabled ? .timingCurve(DopeEasing.x1, DopeEasing.y1, DopeEasing.x2, DopeEasing.y2, duration: seconds) : nil
    }

    /// `seconds` for a Core Animation or `UIView.animate` duration: 0 under Reduce Motion.
    public func duration(seconds: Double) -> TimeInterval {
        enabled ? seconds : 0
    }
}
