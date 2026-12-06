// Port of apps/android/auth/src/main/kotlin/com/todopia/auth/Models.kt
import Foundation

/// `Me` of the auth API (`meJSON`, server/internal/api/authapi/authapi.go; web `Me`): the signed-in account.
/// `storage_quota` is snake_case on the wire, `workspaceId` camelCase.
public struct Me: Equatable, Hashable, Sendable {
    public var userId: String
    public var email: String
    public var hasPassword: Bool
    public var providers: [String]
    public var workspaceId: String
    /// The server stores attachments (an object store is configured).
    public var attachments: Bool
    /// The user's storage quota in bytes.
    public var storageQuota: Int64

    public init(
        userId: String,
        email: String,
        hasPassword: Bool,
        providers: [String],
        workspaceId: String,
        attachments: Bool,
        storageQuota: Int64
    ) {
        self.userId = userId
        self.email = email
        self.hasPassword = hasPassword
        self.providers = providers
        self.workspaceId = workspaceId
        self.attachments = attachments
        self.storageQuota = storageQuota
    }
}

/// A signed-in session: the bearer `token` (a session, ADR 0044) and its account. The token never appears in a
/// description, a debug description or a mirror (logs, `dump`, the debugger).
public struct Session: Equatable, Hashable, Sendable, CustomStringConvertible, CustomReflectable {
    public var token: String
    public var me: Me

    public init(token: String, me: Me) {
        self.token = token
        self.me = me
    }

    /// The part of the session the app keeps between launches.
    public func toStoredAccount() -> StoredAccount {
        StoredAccount(token: token, userId: me.userId, workspaceId: me.workspaceId, email: me.email)
    }

    public var description: String { "Session(me: \(me), token: <redacted>)" }

    public var customMirror: Mirror { Mirror(self, children: ["me": me, "token": "<redacted>"]) }
}

/// What the app keeps of a signed-in account between launches (see `SessionStore`). The token never appears in a
/// description, a debug description or a mirror.
public struct StoredAccount: Equatable, Hashable, Sendable, CustomStringConvertible, CustomReflectable {
    public var token: String
    public var userId: String
    public var workspaceId: String
    public var email: String

    public init(token: String, userId: String, workspaceId: String, email: String) {
        self.token = token
        self.userId = userId
        self.workspaceId = workspaceId
        self.email = email
    }

    public var description: String {
        "StoredAccount(userId: \(userId), workspaceId: \(workspaceId), email: \(email), token: <redacted>)"
    }

    public var customMirror: Mirror {
        Mirror(self, children: ["userId": userId, "workspaceId": workspaceId, "email": email, "token": "<redacted>"])
    }
}

/// Where the bearer token and the account identity live (on iOS the Keychain, this device only, never synced or backed
/// up: `TPPlatform.KeychainSessionStore`; `InMemorySessionStore` for tests and previews). Calls are plain and may block
/// on the store: call them off the main actor, or keep a cache. `load` and `save` throw when the store fails (a
/// Keychain error), so a failure is never mistaken for "signed out".
public protocol SessionStore: Sendable {
    func load() throws -> StoredAccount?

    func save(_ account: StoredAccount) throws

    func clear() throws
}

/// A `SessionStore` in memory: tests, previews and the demo. Thread-safe (a lock guards the one value; `Mutex` needs
/// iOS 18).
public final class InMemorySessionStore: SessionStore, @unchecked Sendable {
    private let lock = NSLock()
    private var account: StoredAccount?

    public init(_ account: StoredAccount? = nil) {
        self.account = account
    }

    public func load() -> StoredAccount? { lock.withLock { account } }

    public func save(_ account: StoredAccount) { lock.withLock { self.account = account } }

    public func clear() { lock.withLock { account = nil } }
}
