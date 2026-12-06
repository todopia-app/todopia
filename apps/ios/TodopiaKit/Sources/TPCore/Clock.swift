// Port of apps/android/core/src/main/kotlin/com/todopia/core/Clock.kt
public import Foundation

/// The wall clock, injected everywhere a pure module needs "now" (apps/ios/AGENTS.md invariant 3).
public protocol Clock: Sendable {
    func now() -> Date
}

/// The system clock; only the app's wiring and tests that need real time use it.
public struct SystemClock: Clock {
    public init() {}
    public func now() -> Date { Date() }
}

/// A clock that answers a fixed instant until it is moved (tests, previews).
public final class FixedClock: Clock, @unchecked Sendable {
    private let lock = NSLock()
    private var instant: Date

    public init(_ instant: Date) { self.instant = instant }

    public func now() -> Date { lock.withLock { instant } }

    public func set(_ instant: Date) { lock.withLock { self.instant = instant } }

    public func advance(by seconds: TimeInterval) { lock.withLock { instant = instant.addingTimeInterval(seconds) } }
}

extension Date {
    /// Unix milliseconds, floored (the web's `Date.now()`, Kotlin's `toEpochMilli()`).
    public var epochMillis: Int64 { Int64((timeIntervalSince1970 * 1000).rounded(.down)) }

    /// The instant of Unix milliseconds.
    public init(epochMillis: Int64) { self.init(timeIntervalSince1970: TimeInterval(epochMillis) / 1000) }
}
