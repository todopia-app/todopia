// The stores of apps/android/feature/account (`PrefsAccountStoresTest.kt`): in memory, in a UserDefaults suite and in the
// Keychain (which an unsigned test host does not have: those tests run in the app-hosted tests).
import Foundation
import Security
import Testing

@testable import TPAccount

struct StoresTests {
    private let one = PendingSignOut(kind: .this, token: tokenA)
    private let two = PendingSignOut(kind: .all, token: tokenB)

    @Test func theInMemoryPendingSignOutsKeepOrderAndNeverDuplicate() {
        let store = InMemoryPendingSignOutStore()
        store.add(one)
        store.add(two)
        store.add(one)
        #expect(store.all() == [one, two])
        store.remove(one)
        #expect(store.all() == [two])
        store.remove(one)
        #expect(store.all() == [two])
    }

    @Test func thePendingSignOutsAreEncodedAndDecodedWhole() throws {
        let data = try JSONEncoder().encode([one, two])
        #expect(try JSONDecoder().decode([PendingSignOut].self, from: data) == [one, two])
        let text = try #require(String(data: data, encoding: .utf8))
        #expect(text.contains(#""kind":"this""#))
        #expect(text.contains(#""kind":"all""#))
    }

    @Test func theDataOwnerInMemory() {
        let store = InMemoryDataOwnerStore()
        #expect(store.get() == nil)
        store.set("u1")
        #expect(store.get() == "u1")
        store.clear()
        #expect(store.get() == nil)
    }

    @Test func theDataOwnerInUserDefaults() throws {
        let suite = "app.todopia.tests.account.\(UUID().uuidString)"
        let defaults = try #require(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }
        let store = UserDefaultsDataOwnerStore(defaults: defaults)
        #expect(store.get() == nil)
        store.set("u1")
        // A second store over the same defaults (the next launch) reads it.
        #expect(UserDefaultsDataOwnerStore(defaults: defaults).get() == "u1")
        store.set(unknownOwner)
        #expect(store.get() == unknownOwner)
        store.clear()
        #expect(store.get() == nil)
    }

    @Test func theStandardStoresAreTheKeychainAndTheDefaults() {
        let stores = AccountStores.standard(defaults: UserDefaults(suiteName: "app.todopia.tests.\(UUID().uuidString)")!)
        #expect(stores.signOuts is KeychainPendingSignOutStore)
        #expect(stores.owner is UserDefaultsDataOwnerStore)
    }
}

/// What adding an item answers in this test host: an unsigned SwiftPM test bundle on the simulator lacks the Keychain
/// entitlement (`errSecMissingEntitlement`); the app-hosted tests have it. Any other failure runs the tests, which fail.
nonisolated private let keychainProbe: OSStatus = {
    let probe: [String: Any] = [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: "com.todopia.app.tests.account.probe",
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
        if: keychainProbe != errSecMissingEntitlement,
        "this test host has no Keychain entitlement (errSecMissingEntitlement); the app-hosted tests run it"
    )
)
struct KeychainPendingSignOutStoreTests {
    private let service = "com.todopia.app.tests.signouts.\(UUID().uuidString)"
    private let one = PendingSignOut(kind: .this, token: tokenA)
    private let two = PendingSignOut(kind: .all, token: tokenB)

    private func withStore(_ body: (KeychainPendingSignOutStore) throws -> Void) throws {
        let store = KeychainPendingSignOutStore(service: service)
        defer { for item in (try? store.all()) ?? [] { try? store.remove(item) } }
        try body(store)
    }

    @Test func anEmptyStoreHasNoRecords() throws {
        try withStore { store in
            let records = try store.all()
            #expect(records.isEmpty)
        }
    }

    @Test func recordsSurviveANewStoreAndRemovalLeavesTheOthers() throws {
        try withStore { store in
            try store.add(one)
            try store.add(two)
            try store.add(one)
            let reread = try KeychainPendingSignOutStore(service: service).all()
            #expect(reread == [one, two])
            try store.remove(one)
            let afterOne = try store.all()
            #expect(afterOne == [two])
            try store.remove(two)
            let afterTwo = try store.all()
            #expect(afterTwo.isEmpty)
        }
    }

    @Test func anItemItCannotReadIsCorruptAndAWriteReplacesIt() throws {
        try withStore { store in
            let add: [String: Any] = [
                kSecClass as String: kSecClassGenericPassword,
                kSecAttrService as String: service,
                kSecAttrAccount as String: "pending",
                kSecValueData as String: Data("not json".utf8),
            ]
            #expect(SecItemAdd(add as CFDictionary, nil) == errSecSuccess)
            #expect(throws: KeychainPendingSignOutStore.CorruptItem.self) { try store.all() }
            try store.add(one)
            let replaced = try store.all()
            #expect(replaced == [one])
        }
    }
}
