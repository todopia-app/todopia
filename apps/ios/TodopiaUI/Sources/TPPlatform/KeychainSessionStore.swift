// Port of apps/android/app/src/main/kotlin/com/todopia/app/wiring/PrefsSessionStore.kt: the signed-in account on the
// device (ADR 0044: the bearer never leaves it), here in the Keychain.
import Foundation
import Security
import TPAuth

/// The real `SessionStore`: one generic-password item (`kSecClassGenericPassword`, service `com.todopia.app.session`,
/// account `account`) whose data is the whole `StoredAccount` as JSON, readable after the first unlock and on this
/// device only (`kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly`): never synced to iCloud Keychain, never in a backup
/// or a device transfer, and readable by a background launch (a push, a widget's refresh of the app) once the device
/// has been unlocked since boot.
///
/// One item, not one per field: the Keychain has no transaction across items, and the token and its identity must never
/// disagree (Android commits its four preferences in one edit). Synchronous and possibly slow (securityd): call it off
/// the main actor, or keep a cache.
public nonisolated final class KeychainSessionStore: SessionStore {
    /// A Keychain call failed; `status` is its `OSStatus` (`errSecMissingEntitlement` -34018 in an unsigned test host).
    public struct KeychainError: Error, Equatable, CustomStringConvertible {
        public let status: OSStatus

        public var description: String {
            let message = SecCopyErrorMessageString(status, nil) as String? ?? "unknown"
            return "Keychain error \(status): \(message)"
        }
    }

    /// The item exists but is not an account this app wrote (or a newer app's format it cannot read). The caller
    /// reports it and clears it: the user signs in again.
    public struct CorruptItem: Error, Equatable {}

    public static let defaultService = "com.todopia.app.session"
    private static let account = "account"

    private let service: String

    /// `service` names the item; tests pass their own so they never touch the app's.
    public init(service: String = defaultService) {
        self.service = service
    }

    public func load() throws -> StoredAccount? {
        var query = baseQuery
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess else { throw KeychainError(status: status) }
        guard let data = result as? Data, let dto = try? JSONDecoder().decode(StoredDTO.self, from: data),
              !dto.token.isEmpty, !dto.userId.isEmpty, !dto.workspaceId.isEmpty
        else { throw CorruptItem() }
        return StoredAccount(token: dto.token, userId: dto.userId, workspaceId: dto.workspaceId, email: dto.email ?? "")
    }

    public func save(_ account: StoredAccount) throws {
        let dto = StoredDTO(
            token: account.token, userId: account.userId, workspaceId: account.workspaceId, email: account.email
        )
        let data: Data
        do {
            data = try JSONEncoder().encode(dto)
        } catch {
            preconditionFailure("unreachable: a struct of strings always encodes (\(error))")
        }
        // Update in place, else add: never delete-then-add, which a crash between the two would turn into a sign-out.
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

    public func clear() throws {
        let status = SecItemDelete(baseQuery as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else { throw KeychainError(status: status) }
    }

    /// The one item: this service and account, never a synchronizable copy.
    private var baseQuery: [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: Self.account,
            kSecAttrSynchronizable as String: false,
        ]
    }

    /// The stored format, with Android's preference keys; `email` may be absent (as `PrefsSessionStore` defaults it).
    private struct StoredDTO: Codable {
        let token: String
        let userId: String
        let workspaceId: String
        let email: String?

        enum CodingKeys: String, CodingKey {
            case token
            case userId = "user_id"
            case workspaceId = "workspace_id"
            case email
        }
    }
}
