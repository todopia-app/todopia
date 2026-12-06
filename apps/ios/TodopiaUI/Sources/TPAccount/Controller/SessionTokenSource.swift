// Port of `TokenProvider` of apps/android/sync (Network.kt): the bearer token of the signed-in session, readable
// from any thread.
import Foundation

/// The bearer token of the signed-in session (ADR 0044), nil when none: the sync engine reads it before every request
/// and every socket attempt, `TPAuth.PhotosAPI` per call. The controller keeps it current; any thread may read it.
public nonisolated final class SessionTokenSource: Sendable {
    private let box = TokenBox()

    public init() {}

    /// The current token, or nil while signed out, loading or after the session was lost.
    public var token: String? { box.value }

    /// The same, as the async closure `PhotosAPI` takes.
    public var asyncProvider: @Sendable () async -> String? {
        { [box] in box.value }
    }

    func set(_ token: String?) { box.value = token }

    private final class TokenBox: @unchecked Sendable {
        private let lock = NSLock()
        private var stored: String?

        var value: String? {
            get { lock.withLock { stored } }
            set { lock.withLock { stored = newValue } }
        }
    }
}
