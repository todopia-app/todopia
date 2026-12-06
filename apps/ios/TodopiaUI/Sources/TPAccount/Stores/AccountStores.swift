// Port of apps/android/feature/account/src/main/kotlin/com/todopia/feature/account/AccountStores.kt
import Foundation

/// Which sessions a sign-out ends: this device's, or every device's (`signout` / `signout-all`).
public nonisolated enum SignOutKind: String, Codable, Sendable {
    case this
    case all
}

/// A sign-out whose server call has not been confirmed (ADR 0003): the local part is already done, so the `token` is
/// kept in a `PendingSignOutStore`, and only there, until the server answers. The next start repeats the call. The token
/// never appears in a description, a debug description or a mirror.
public nonisolated struct PendingSignOut: Equatable, Hashable, Codable, Sendable, CustomStringConvertible,
    CustomReflectable
{
    public let kind: SignOutKind
    public let token: String

    public init(kind: SignOutKind, token: String) {
        self.kind = kind
        self.token = token
    }

    public var description: String { "PendingSignOut(kind: \(kind.rawValue), token: <redacted>)" }

    public var customMirror: Mirror { Mirror(self, children: ["kind": kind.rawValue, "token": "<redacted>"]) }
}

/// The unconfirmed sign-outs (several may wait if the device was offline through more than one). The calls are
/// synchronous and may block (the Keychain): the controller calls them off the main actor.
public nonisolated protocol PendingSignOutStore: Sendable {
    func all() throws -> [PendingSignOut]

    func add(_ pending: PendingSignOut) throws

    func remove(_ pending: PendingSignOut) throws
}

/// Whose data the device's local database holds (the web's `tp.dataOwner`). It survives a lost session, so a different
/// user signing in afterwards still triggers the wipe; it is removed only once the data is gone.
public nonisolated protocol DataOwnerStore: Sendable {
    func get() -> String?

    func set(_ userId: String)

    func clear()
}

/// `DataOwnerStore` value after a failed wipe: the database may hold rows of several users, so every sign-in wipes.
public nonisolated let unknownOwner = "unknown"

/// The two small stores of `AccountController`. (Android's third, the OAuth flow in flight, is kept in memory on iOS:
/// `ASWebAuthenticationSession` returns to the process that started it, so nothing needs to outlive the process.)
public nonisolated struct AccountStores: Sendable {
    public let signOuts: any PendingSignOutStore
    public let owner: any DataOwnerStore

    public init(signOuts: any PendingSignOutStore, owner: any DataOwnerStore) {
        self.signOuts = signOuts
        self.owner = owner
    }

    /// The app's stores: the unconfirmed sign-outs in the Keychain (they hold bearer tokens, so never in a plist that a
    /// backup copies) and the data owner in the standard defaults (a user id is no secret; a restored backup that brings
    /// it without the database, which is excluded from backups, is harmless: nothing is there to wipe or to keep).
    public static func standard(
        defaults: UserDefaults = .standard,
        keychainService: String = KeychainPendingSignOutStore.defaultService
    ) -> AccountStores {
        AccountStores(
            signOuts: KeychainPendingSignOutStore(service: keychainService),
            owner: UserDefaultsDataOwnerStore(defaults: defaults)
        )
    }

    /// Stores in memory (tests, previews, the demo).
    public static func inMemory() -> AccountStores {
        AccountStores(signOuts: InMemoryPendingSignOutStore(), owner: InMemoryDataOwnerStore())
    }
}

/// `PendingSignOutStore` in memory. Thread-safe.
public nonisolated final class InMemoryPendingSignOutStore: PendingSignOutStore, @unchecked Sendable {
    private let lock = NSLock()
    private var pending: [PendingSignOut]

    public init(_ pending: [PendingSignOut] = []) {
        self.pending = pending
    }

    public func all() -> [PendingSignOut] { lock.withLock { pending } }

    public func add(_ item: PendingSignOut) {
        lock.withLock { if !pending.contains(item) { pending.append(item) } }
    }

    public func remove(_ item: PendingSignOut) {
        lock.withLock { pending.removeAll { $0 == item } }
    }
}

/// `DataOwnerStore` in memory. Thread-safe.
public nonisolated final class InMemoryDataOwnerStore: DataOwnerStore, @unchecked Sendable {
    private let lock = NSLock()
    private var owner: String?

    public init(_ owner: String? = nil) {
        self.owner = owner
    }

    public func get() -> String? { lock.withLock { owner } }

    public func set(_ userId: String) { lock.withLock { owner = userId } }

    public func clear() { lock.withLock { owner = nil } }
}

/// `DataOwnerStore` in a `UserDefaults` (Android's `account_flow` preferences, `data_owner`).
public nonisolated final class UserDefaultsDataOwnerStore: DataOwnerStore, @unchecked Sendable {
    static let key = "app.todopia.account.dataOwner"

    private let defaults: UserDefaults

    /// `defaults` is thread-safe; tests pass a suite of their own.
    public init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
    }

    public func get() -> String? { defaults.string(forKey: Self.key) }

    public func set(_ userId: String) { defaults.set(userId, forKey: Self.key) }

    public func clear() { defaults.removeObject(forKey: Self.key) }
}
