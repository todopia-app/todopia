// The unconfirmed sign-outs of apps/android/feature/account (`PendingSignOutStore` in `PrefsAccountStores`), in the
// Keychain: a pending sign-out is a bearer token that outlives the session, so it never goes to a plist.
import Foundation
import Security

/// `PendingSignOutStore` in the Keychain: one generic-password item (service `com.todopia.app.signouts`, account
/// `pending`) whose data is the whole list as JSON, readable after the first unlock and on this device only (as
/// `TPPlatform.KeychainSessionStore`: never in iCloud Keychain, a backup or a device transfer).
///
/// One item, so a change is one atomic write; a lock serialises the read-modify-write of two callers (the controller
/// adds a record while another sign-out's retry removes its own). An item that cannot be read throws `CorruptItem`
/// from `all()`; the controller reports it and goes on with no records (they are lost with the unreadable item).
public nonisolated final class KeychainPendingSignOutStore: PendingSignOutStore, @unchecked Sendable {
    /// A Keychain call failed; `status` is its `OSStatus`.
    public struct KeychainError: Error, Equatable, CustomStringConvertible {
        public let status: OSStatus

        public var description: String {
            let message = SecCopyErrorMessageString(status, nil) as String? ?? "unknown"
            return "Keychain error \(status): \(message)"
        }
    }

    /// The item exists but is not a list this app wrote.
    public struct CorruptItem: Error, Equatable {}

    public static let defaultService = "com.todopia.app.signouts"
    private static let account = "pending"

    private let service: String
    private let lock = NSLock()

    /// `service` names the item; tests pass their own so they never touch the app's.
    public init(service: String = defaultService) {
        self.service = service
    }

    public func all() throws -> [PendingSignOut] {
        try lock.withLock { try read() }
    }

    public func add(_ pending: PendingSignOut) throws {
        try lock.withLock {
            var list = try readRecovering()
            if !list.contains(pending) { list.append(pending) }
            try write(list)
        }
    }

    public func remove(_ pending: PendingSignOut) throws {
        try lock.withLock {
            let list = try readRecovering()
            let kept = list.filter { $0 != pending }
            if kept.count != list.count { try write(kept) }
        }
    }

    // MARK: - Keychain

    private var baseQuery: [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: Self.account,
            kSecAttrSynchronizable as String: false,
        ]
    }

    private func read() throws -> [PendingSignOut] {
        var query = baseQuery
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        if status == errSecItemNotFound { return [] }
        guard status == errSecSuccess else { throw KeychainError(status: status) }
        guard let data = result as? Data, let list = try? JSONDecoder().decode([PendingSignOut].self, from: data),
              list.allSatisfy({ !$0.token.isEmpty })
        else { throw CorruptItem() }
        return list
    }

    /// A write may replace a corrupt item: its records are unreadable and a new one must be recorded.
    private func readRecovering() throws -> [PendingSignOut] {
        do {
            return try read()
        } catch is CorruptItem {
            return []
        }
    }

    private func write(_ list: [PendingSignOut]) throws {
        if list.isEmpty {
            let status = SecItemDelete(baseQuery as CFDictionary)
            guard status == errSecSuccess || status == errSecItemNotFound else { throw KeychainError(status: status) }
            return
        }
        let data: Data
        do {
            data = try JSONEncoder().encode(list)
        } catch {
            preconditionFailure("unreachable: a list of strings always encodes (\(error))")
        }
        // Update in place, else add: never delete-then-add, which a crash between the two would turn into a lost record.
        let attributes: [String: Any] = [
            kSecValueData as String: data,
            kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
        ]
        var status = SecItemUpdate(baseQuery as CFDictionary, attributes as CFDictionary)
        if status == errSecItemNotFound {
            var add = baseQuery
            add.merge(attributes) { _, new in new }
            status = SecItemAdd(add as CFDictionary, nil)
        }
        guard status == errSecSuccess else { throw KeychainError(status: status) }
    }
}
