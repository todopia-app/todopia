// Swift-only: the Keychain store on the simulator (PrefsSessionStore.kt has no JVM test; its behaviour is SessionStore's).
import Foundation
import Security
import Testing
import TPAuth
@testable import TPPlatform

/// What adding an item answers in this test host: an unsigned SwiftPM test bundle on the simulator lacks the Keychain
/// entitlement (`errSecMissingEntitlement`); the app-hosted tests have it. Any other failure runs the tests, which fail.
nonisolated private let probeStatus: OSStatus = {
    let probe: [String: Any] = [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: "com.todopia.app.tests.probe",
        kSecAttrAccount as String: "probe",
    ]
    SecItemDelete(probe as CFDictionary)
    var add = probe
    add[kSecValueData as String] = Data("x".utf8)
    let status = SecItemAdd(add as CFDictionary, nil)
    SecItemDelete(probe as CFDictionary)
    return status
}()

@Suite(
    .serialized,
    .enabled(
        if: probeStatus != errSecMissingEntitlement,
        "this test host has no Keychain entitlement (errSecMissingEntitlement); the app-hosted tests run it"
    )
)
struct KeychainSessionStoreTests {
    /// A service of this test only, removed after it.
    private let service = "com.todopia.app.tests.session.\(UUID().uuidString)"
    private let account = StoredAccount(
        token: String(repeating: "t", count: 43), userId: "u-1", workspaceId: "w-1", email: "a@b.co"
    )

    private func withStore(_ body: (KeychainSessionStore) throws -> Void) throws {
        let store = KeychainSessionStore(service: service)
        defer { try? store.clear() } // removes the test's own item; the tests assert clear() themselves
        try body(store)
    }

    private func addRaw(_ data: Data) -> OSStatus {
        let add: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: "account",
            kSecValueData as String: data,
        ]
        return SecItemAdd(add as CFDictionary, nil)
    }

    @Test func anEmptyStoreLoadsNothing() throws {
        try withStore { store in
            let loaded = try store.load()
            #expect(loaded == nil)
        }
    }

    @Test func saveThenLoadReturnsTheAccount() throws {
        try withStore { store in
            try store.save(account)
            #expect(try store.load() == account)
            // Another instance on the same service reads the same item (a relaunch).
            #expect(try KeychainSessionStore(service: service).load() == account)
        }
    }

    @Test func aSecondSaveReplacesTheFirst() throws {
        try withStore { store in
            try store.save(account)
            let other = StoredAccount(token: "other_token-1", userId: "u-2", workspaceId: "w-2", email: "")
            try store.save(other)
            #expect(try store.load() == other)
            #expect(try items().count == 1)
        }
    }

    @Test func clearRemovesTheAccountAndIsIdempotent() throws {
        try withStore { store in
            try store.save(account)
            try store.clear()
            #expect(try store.load() == nil)
            try store.clear()
        }
    }

    @Test func theItemIsThisDeviceOnlyAfterFirstUnlockAndNotSynchronizable() throws {
        try withStore { store in
            try store.save(account)
            let attributes = try #require(try items().first)
            #expect(
                attributes[kSecAttrAccessible as String] as? String
                    == kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly as String
            )
            #expect((attributes[kSecAttrSynchronizable as String] as? Bool ?? false) == false)
        }
    }

    @Test func servicesAreIndependent() throws {
        try withStore { store in
            try store.save(account)
            #expect(try KeychainSessionStore(service: service + ".other").load() == nil)
        }
    }

    @Test func anUnreadableItemIsCorruptNotSignedOut() throws {
        try withStore { store in
            #expect(addRaw(Data("not json".utf8)) == errSecSuccess)
            #expect(throws: KeychainSessionStore.CorruptItem.self) { try store.load() }
            try store.clear()
            #expect(try store.load() == nil)
        }
    }

    @Test func anAccountWithoutItsEmailLoadsWithAnEmptyOne() throws {
        try withStore { store in
            #expect(addRaw(Data(#"{"token":"abc","user_id":"u-1","workspace_id":"w-1"}"#.utf8)) == errSecSuccess)
            let loaded = try store.load()
            #expect(loaded == StoredAccount(token: "abc", userId: "u-1", workspaceId: "w-1", email: ""))
        }
    }

    /// The attributes of every item of this test's service.
    private func items() throws -> [[String: Any]] {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecReturnAttributes as String: true,
            kSecMatchLimit as String: kSecMatchLimitAll,
        ]
        var result: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        if status == errSecItemNotFound { return [] }
        guard status == errSecSuccess else { throw KeychainSessionStore.KeychainError(status: status) }
        return result as? [[String: Any]] ?? []
    }
}

struct KeychainErrorTests {
    @Test func theKeychainErrorNamesItsStatus() {
        let error = KeychainSessionStore.KeychainError(status: errSecMissingEntitlement)
        #expect(String(describing: error).contains("-34018"))
    }
}
