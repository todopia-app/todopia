// iOS only (docs/specs/2026-11-29-app-icons-design.md §5, "iOS"): when the shell asks the system to change the
// home-screen icon. Android switches its launcher alias when the app goes to the background; iOS changes the icon only
// while the app is active and shows its own "You have changed the icon" alert, so a request is made only when the icon
// the settings ask for differs from the one the system shows, one at a time, and a failure waits for the next
// activation instead of being retried in a loop. Pure: the shell feeds it the settings, the phase and the system's
// current alternate icon name, and runs what it answers.

/// The icon to set: an alternate icon set's name (`alternateIconName`), nil for the primary icon.
public struct AlternateIconRequest: Hashable, Sendable {
    public let alternateName: String?

    public init(alternateName: String?) { self.alternateName = alternateName }
}

public struct AppIconPlan: Hashable, Sendable {
    /// The icon the settings ask for (`appIconName`); nil until a settings row was read (signed out, before the first
    /// bootstrap): the icon then stays as it is.
    public private(set) var wanted: String?
    /// The app is active (the only phase in which iOS changes the icon).
    public private(set) var isActive = false
    /// A request is with the system; no other is made until it finishes.
    public private(set) var inFlight: AlternateIconRequest?
    /// The request that failed, not made again before the next activation.
    public private(set) var failed: AlternateIconRequest?

    public init() {}

    /// The settings row's icon (the row changed, or the store hydrated).
    public mutating func want(_ name: String) { wanted = name }

    /// The app became active (true) or left the active phase. An activation forgets the last failure: it is tried once
    /// more.
    public mutating func setActive(_ active: Bool) {
        if active && !isActive { failed = nil }
        isActive = active
    }

    /// What to ask the system now, given the alternate icon it shows (`UIApplication.alternateIconName`, nil the
    /// primary): nil when nothing is wanted yet, the app is not active, a request is in flight, the icon already shows,
    /// or this very request failed since the last activation. A request it answers is in flight until `finished`.
    public mutating func next(current: String?) -> AlternateIconRequest? {
        guard let wanted, isActive, inFlight == nil else { return nil }
        let request = AlternateIconRequest(alternateName: alternateIconName(wanted))
        guard request.alternateName != current, request != failed else { return nil }
        inFlight = request
        return request
    }

    /// The request in flight finished: `succeeded` false keeps it from being made again until the next activation.
    public mutating func finished(succeeded: Bool) {
        guard let request = inFlight else { return }
        inFlight = nil
        failed = succeeded ? nil : request
    }
}
