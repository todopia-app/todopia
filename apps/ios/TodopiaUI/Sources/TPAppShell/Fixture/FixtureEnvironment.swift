// The shell over a fixture (the UI smoke suite, demos, screenshots): `-tp-ui-test` launches signed in to a seeded
// store, `-tp-ui-test-signed-out` to the sign-in screen. Only the transport and the account are fixtures: the engine,
// the runner, the model and every feature are the real ones. No network (the link never connects, so mutations stay in
// the outbox), no Keychain, no system notification prompt, nothing of the real App Group: everything lives in a
// temporary directory and a defaults suite that start empty at every launch.
import Foundation
import TPAccount
public import TPAuth
import TPCore
public import TPPlatform
import TPReminders
import TPShared
public import TPSync
import UIKit

/// Which fixture a launch asked for.
public enum FixtureMode: Equatable, Sendable {
    case signedIn
    case signedOut

    public static let flag = "-tp-ui-test"
    public static let signedOutFlag = "-tp-ui-test-signed-out"

    /// The mode the launch arguments ask for, or nil for a normal launch.
    public init?(arguments: [String]) {
        if arguments.contains(Self.signedOutFlag) {
            self = .signedOut
        } else if arguments.contains(Self.flag) {
            self = .signedIn
        } else {
            return nil
        }
    }
}

extension ShellEnvironment {
    /// The fixture's adapters, fresh at every call (the previous launch's files and defaults are removed).
    public static func fixture(
        _ mode: FixtureMode,
        now: Date = Date(),
        zone: TimeZone = .current,
        root: URL = FileManager.default.temporaryDirectory.appendingPathComponent("tp-fixture", isDirectory: true),
        defaultsSuite: String = "com.todopia.app.fixture"
    ) -> ShellEnvironment {
        try? FileManager.default.removeItem(at: root) // a previous launch's; absent the first time
        let defaults = UserDefaults(suiteName: defaultsSuite) ?? .standard
        defaults.removePersistentDomain(forName: defaultsSuite)
        defaults.set(true, forKey: "tp.installed") // no reinstall rule: the fixture's session store is in memory
        let live = AppConfig.current()
        let config = AppConfig(
            serverURL: live.serverURL, oauthRedirect: live.oauthRedirect, appGroup: live.appGroup, uiTest: true
        )
        let journalDirectory = root.appendingPathComponent("journal", isDirectory: true)
        let dbRoot = root.appendingPathComponent("db", isDirectory: true)
        let seed = FixtureData.loaded(now: now, zone: zone)
        var env = ShellEnvironment(
            config: config,
            defaults: defaults,
            journal: (try? FileManager.default.createDirectory(at: journalDirectory, withIntermediateDirectories: true))
                .map { Journal(directory: journalDirectory) },
            sessions: InMemorySessionStore(mode == .signedIn ? FixtureData.account : nil),
            accountStores: .inMemory(),
            authTransport: OfflineTransport(),
            webSession: NoWebAuth(),
            group: AppGroup(directory: root.appendingPathComponent("group", isDirectory: true)),
            databases: DatabaseLocations {
                try FileManager.default.createDirectory(at: dbRoot, withIntermediateDirectories: true)
                return dbRoot
            },
            persistence: { _ in FixturePersistence(seed) },
            network: { SessionNetwork(network: SyncNetwork(webSockets: OfflineSockets(), http: OfflineHttp())) },
            scheduler: MainScheduler.shared,
            connectivity: { Offline() },
            assertions: UIKitBackgroundAssertions(),
            refresh: NoRefresh(),
            protectedDataAvailable: { true },
            inBackground: { false },
            reloadWidgets: {},
            systemDark: UITraitCollection.current.userInterfaceStyle == .dark,
            narrowDevice: UIDevice.current.userInterfaceIdiom == .phone,
            reminderCenter: { FixtureReminderCenter.shared },
            deviceZone: { zone.identifier }
        )
        env.fixture = true
        return env
    }
}

/// The fixture's database: the seed on load, every write dropped (a relaunch starts from the seed again).
nonisolated final class FixturePersistence: Persistence {
    private let seed: Loaded

    init(_ seed: Loaded) { self.seed = seed }

    func load(workspaceID: String) async throws -> Loaded {
        workspaceID == FixtureData.workspaceID ? seed : Loaded(meta: [:], rows: [], outbox: [])
    }

    func queue(_ op: PersistOp) {}
    func flush() async {}
    func wipe() async throws {}
    func close() async {}
}

/// The auth API with no network: `me()` fails as offline (the account keeps working), every other call too.
nonisolated struct OfflineTransport: HTTPTransport {
    func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
        throw URLError(.notConnectedToInternet)
    }
}

/// A provider sign-in sheet that never opens.
nonisolated struct NoWebAuth: WebAuthSession {
    func authenticate(url: URL, callback: WebAuthCallback) async -> WebAuthOutcome { .cancelled }
}

/// The sync socket that never opens.
final class OfflineSockets: WebSocketFactory {
    func connect(url: String, headers: [String: String], listener: any SocketListener) throws -> any SyncSocket {
        throw URLError(.notConnectedToInternet)
    }
}

/// The sync HTTP fallback that never reaches a server.
final class OfflineHttp: SyncHttp {
    func execute(
        _ request: SyncRequest,
        completion: @escaping @Sendable (Result<SyncResponse, any Error>) -> Void
    ) -> any HttpCall {
        completion(.failure(URLError(.notConnectedToInternet)))
        return NoCall()
    }
}

final class NoCall: HttpCall {
    func cancel() {}
}

/// A device without a network: the transport waits for one instead of retrying.
nonisolated final class Offline: Connectivity {
    func start(_ onEvent: @escaping @Sendable (ConnectivityEvent) -> Void) { onEvent(.available(false)) }
    func stop() {}
}

/// No background refresh in a fixture run.
nonisolated final class NoRefresh: RefreshScheduling {
    @MainActor
    func register(_ handler: @escaping @MainActor (any RefreshRun) -> Void) -> Bool { true }

    func schedule(earliest: Date) throws {}
}

/// The fixture's notification center: allowed, in memory (no system prompt in a UI test; nothing is delivered).
final class FixtureReminderCenter: ReminderNotificationCenter {
    static let shared = FixtureReminderCenter()

    private var requests: [String: ReminderRequest] = [:]

    func authorization() async -> ReminderAuthorization { .authorized }

    func requestAuthorization() async throws -> Bool { true }

    func pending() async -> [PendingNotification] {
        requests.values.sorted { $0.id < $1.id }.map { PendingNotification(id: $0.id, request: $0) }
    }

    func add(_ request: ReminderRequest) async throws { requests[request.id] = request }

    func remove(ids: [String]) {
        for id in ids { requests[id] = nil }
    }

    func delivered() async -> [String] { [] }

    func removeDelivered(ids: [String]) {}

    func registerCategory() {}
}
