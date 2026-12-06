// Where the widgets and their App Intents find the App Group container (ADR 0047 §8), with the one seam tests use.
public import Foundation
import TPCore
public import TPShared
import os

/// The App Group as the widgets and the intents see it: the real container, or a directory a test put in its place.
public nonisolated enum WidgetsAppGroup {
    private static let testDirectory = OSAllocatedUnfairLock<URL?>(initialState: nil)

    /// The container (nil in a process without the entitlement), or the test's directory while one is set.
    public static func current() -> AppGroup? {
        if let directory = testDirectory.withLock({ $0 }) { return AppGroup(directory: directory) }
        return AppGroup.container()
    }

    /// Tests only: every later `current()` answers `directory` until it is set back to nil.
    public static func overrideForTesting(_ directory: URL?) {
        testDirectory.withLock { $0 = directory }
    }
}

/// What a widget found in the App Group when its timeline was made.
public nonisolated enum WidgetData: Sendable, Equatable {
    /// The app has not written a snapshot yet (a fresh install, another version, no container).
    case missing
    /// The user signed out: the widgets show no data.
    case signedOut(WidgetSnapshot)
    case ready(WidgetSnapshot)

    /// Reads the snapshot once (a timeline decodes it once and shares it with every entry).
    public static func load(from group: AppGroup? = WidgetsAppGroup.current()) -> WidgetData {
        guard let snapshot = group?.snapshotStore.read() else { return .missing }
        return snapshot.signedIn ? .ready(snapshot) : .signedOut(snapshot)
    }

    /// The snapshot, signed in or not (its themes dress the sign-in state too).
    public var snapshot: WidgetSnapshot? {
        switch self {
        case .missing: nil
        case let .signedOut(snapshot), let .ready(snapshot): snapshot
        }
    }

    public var isReady: Bool {
        if case .ready = self { true } else { false }
    }

    /// The gallery's data: the real snapshot when there is one to show, else the sample day.
    public func orPreview(_ isPreview: Bool, now: Date) -> WidgetData {
        isPreview && !isReady ? .ready(.preview(now: now)) : self
    }

    /// The zone the snapshot's days are laid out in; the device's when there is none or it names no zone.
    public var zone: TimeZone {
        snapshot.flatMap { Zones.zone(named: $0.timeZone) } ?? TimeZone.current
    }
}
