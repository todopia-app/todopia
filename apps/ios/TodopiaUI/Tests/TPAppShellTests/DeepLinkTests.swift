import Foundation
import Testing
import TPAuth
import TPAccount
import TPCore
import TPWidgetsUI
@testable import TPAppShell

struct DeepLinkTests {
    let task = "0190a1b2-c3d4-7e5f-8a6b-7c8d9e0f1a2b"

    @Test func parsesEveryLink() {
        #expect(DeepLink(url: URL(string: "todopia://capture")!) == .capture)
        #expect(DeepLink(url: URL(string: "todopia://task/\(task)")!) == .task(id: task, occurrence: nil))
        #expect(DeepLink(url: URL(string: "todopia://task/\(task)?occ=2026-11-27")!)
            == .task(id: task, occurrence: "2026-11-27"))
        #expect(DeepLink(url: URL(string: "todopia://day/2026-11-27")!) == .day(epochDayOfCivil(2026, 11, 27)))
        #expect(DeepLink(url: URL(string: "TODOPIA://capture")!) == .capture)
        #expect(DeepLink(url: URL(string: "todopia://open")!) == .open)
    }

    @Test func refusesWhatIsNotOurs() {
        for s in ["https://todopia.app/capture", "todopia://", "todopia://task/not-a-uuid", "todopia://task",
                  "todopia://task/\(task)?occ=2026-02-31", "todopia://day/tomorrow", "todopia://capture/extra",
                  "todopia://settings"] {
            #expect(DeepLink(url: URL(string: s)!) == nil, "\(s)")
        }
    }

    @Test func urlsRoundTrip() {
        let links: [DeepLink] = [.capture, .open, .task(id: task, occurrence: nil), .task(id: task, occurrence: "2026-01-02"),
                                 .day(epochDayOfCivil(2026, 3, 29))]
        for link in links { #expect(DeepLink(url: link.url) == link, "\(link)") }
    }

    /// The widgets build their own URLs (TPWidgetsUI `WidgetLinks`): every one of them is ours.
    @Test func everyWidgetLinkRoutes() {
        #expect(DeepLink(url: WidgetLinks.capture) == .capture)
        #expect(DeepLink(url: WidgetLinks.app) == .open)
        #expect(DeepLink(url: WidgetLinks.task(task, occurrence: "2026-11-27")) == .task(id: task, occurrence: "2026-11-27"))
        #expect(DeepLink(url: WidgetLinks.day(epochDayOfCivil(2026, 11, 27))) == .day(epochDayOfCivil(2026, 11, 27)))
    }
}

struct ReinstallTests {
    private func defaults() throws -> UserDefaults {
        try #require(UserDefaults(suiteName: "tp-test-\(UUID().uuidString)"))
    }

    @Test func theFirstLaunchAfterAnInstallForgetsAKeychainSessionAndEndsItOnTheServer() throws {
        let defaults = try defaults()
        let sessions = SessionStoreSpy(stored: StoredAccount(token: "t1", userId: "u", workspaceId: "w", email: ""))
        let signOuts = InMemoryPendingSignOutStore()
        try AppShell.forgetSessionAfterReinstall(
            sessions: sessions, signOuts: signOuts, defaults: defaults, protectedDataAvailable: true
        )
        #expect(sessions.cleared == 1)
        #expect(signOuts.all() == [PendingSignOut(kind: .this, token: "t1")])
        try AppShell.forgetSessionAfterReinstall(
            sessions: sessions, signOuts: signOuts, defaults: defaults, protectedDataAvailable: true
        )
        #expect(sessions.cleared == 1) // only the first launch
    }

    @Test func aLockedDeviceSkipsTheRule() throws {
        let defaults = try defaults() // reads empty before the first unlock: it must not look like a fresh install
        let sessions = SessionStoreSpy(stored: StoredAccount(token: "t1", userId: "u", workspaceId: "w", email: ""))
        try AppShell.forgetSessionAfterReinstall(
            sessions: sessions, signOuts: InMemoryPendingSignOutStore(), defaults: defaults, protectedDataAvailable: false
        )
        #expect(sessions.cleared == 0)
        #expect(!defaults.bool(forKey: "tp.installed"))
    }

    @Test func theMarkerWaitsForASuccessfulClear() throws {
        let defaults = try defaults()
        let sessions = SessionStoreSpy(stored: StoredAccount(token: "t1", userId: "u", workspaceId: "w", email: ""))
        sessions.failClear = true
        #expect(throws: SpyFailure.self) {
            try AppShell.forgetSessionAfterReinstall(
                sessions: sessions, signOuts: InMemoryPendingSignOutStore(), defaults: defaults,
                protectedDataAvailable: true
            )
        }
        #expect(!defaults.bool(forKey: "tp.installed")) // the next launch tries again
    }
}

private struct SpyFailure: Error {}

private final class SessionStoreSpy: SessionStore, @unchecked Sendable {
    private let lock = NSLock()
    private var stored: StoredAccount?
    private var count = 0
    var failClear = false

    init(stored: StoredAccount?) { self.stored = stored }

    var cleared: Int { lock.withLock { count } }

    func load() throws -> StoredAccount? { lock.withLock { stored } }

    func save(_ account: StoredAccount) throws { lock.withLock { stored = account } }

    func clear() throws {
        if failClear { throw SpyFailure() }
        lock.withLock {
            count += 1
            stored = nil
        }
    }
}
