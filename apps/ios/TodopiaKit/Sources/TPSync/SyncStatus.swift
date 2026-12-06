// Port of apps/android/sync/src/main/kotlin/com/todopia/sync/SyncStatus.kt

/// What the sync link is doing (the web's `SyncStatus`, refined with the halts the web reports by callbacks). The three
/// halts stay until `Engine.start()` is called again.
public enum SyncStatus: Sendable, Equatable {
    /// Not connected: stopped, no network, paused in the background, or between attempts.
    case offline
    /// Opening a link (and fetching a bootstrap when one is needed).
    case connecting
    /// Connected; catching up, or delivering local changes the server has not confirmed yet (the web's `syncing`).
    case catchingUp
    /// Connected, caught up, and nothing pending (outbox, acked-awaiting-delta and the push in flight all empty).
    case synced
    /// HTTP 401 or close 4401: the session is gone; sign in again.
    case sessionLost
    /// The server needs a newer client (UpgradeRequired, or HTTP 426).
    case upgradeRequired(minProtocolVersion: Int)
    /// HTTP 403 / 404 or close 1008 "forbidden": not a member of the workspace, or it does not exist.
    case forbidden(httpStatus: Int)

    /// A halt: the link stays down until `Engine.start()` is called again.
    public var isHalt: Bool {
        switch self {
        case .sessionLost, .upgradeRequired, .forbidden: true
        case .offline, .connecting, .catchingUp, .synced: false
        }
    }
}
