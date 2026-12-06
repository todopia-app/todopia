// What the composition root is built from: the real adapters in the app (`live()`), fakes and temporary directories
// in tests. No DI framework (ADR 0047 §11): one struct of values and factories.
public import Foundation
public import TPAccount
public import TPAuth
import TPCore
public import TPPlatform
public import TPReminders
public import TPShared
public import TPSync
import UIKit
import WidgetKit

/// Where each signed-in user's database lives: `<root>/<user id>/todopia.sqlite`. One account's data at a time (a wipe
/// deletes the whole root), but per-user directories mean a file left by an interrupted wipe is never read as another
/// user's.
public nonisolated struct DatabaseLocations: Sendable {
    /// The directory holding every user's database, created (with its protection and backup exclusion) on use.
    public let root: @Sendable () throws -> URL

    public init(root: @escaping @Sendable () throws -> URL) { self.root = root }

    /// `Application Support/todopia/db` (`Storage`: excluded from backups, readable after the first unlock).
    public static let live = DatabaseLocations { try Storage.directory("db") }

    public static let fileName = "todopia.sqlite"

    /// The directory of `userID`'s database, created on use with `Storage`'s attributes.
    public func directory(userID: String) throws -> URL {
        var url = try root().appendingPathComponent(Self.component(userID), isDirectory: true)
        try Storage.prepare(&url)
        return url
    }

    /// The database file of `userID`.
    public func file(userID: String) throws -> URL {
        try directory(userID: userID).appendingPathComponent(Self.fileName, isDirectory: false)
    }

    /// Deletes every user's database (sign-out, deletion, another user signing in). The engines must be closed.
    public func removeAll() throws {
        let url = try root()
        do {
            try FileManager.default.removeItem(at: url)
        } catch let error as CocoaError where error.code == .fileNoSuchFile {
            return
        }
    }

    /// Deletes one user's database (an unreadable one, before the session bootstraps again).
    public func remove(userID: String) throws {
        let url = try root().appendingPathComponent(Self.component(userID), isDirectory: true)
        do {
            try FileManager.default.removeItem(at: url)
        } catch let error as CocoaError where error.code == .fileNoSuchFile {
            return
        }
    }

    /// A path component for a user id from the server (a UUID; anything else is percent-encoded, never a path).
    static func component(_ userID: String) -> String {
        if Ids.isUuid(userID) { return userID.lowercased() }
        let encoded = userID.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? ""
        return encoded.isEmpty ? "_" : "_" + encoded
    }
}

/// The shell's adapters.
@MainActor
public struct ShellEnvironment {
    public var config: AppConfig
    /// The device's own preferences: the install marker, the theme mirror, the calendar's view state.
    public var defaults: UserDefaults
    public var journal: Journal?
    public var sessions: any SessionStore
    public var accountStores: AccountStores
    public var authTransport: any HTTPTransport
    public var webSession: any WebAuthSession
    /// The App Group container (nil without the entitlement: a unit-test host).
    public var group: AppGroup?
    public var databases: DatabaseLocations
    /// The database of a session (`SqlitePersistence` on the file).
    public var persistence: @Sendable (URL) -> any Persistence
    /// A session's network (one `URLSession` per signed-in session, released when it ends).
    public var network: @MainActor () -> SessionNetwork
    public var scheduler: any SyncScheduler
    public var connectivity: @MainActor () -> (any Connectivity)?
    public var assertions: any BackgroundAssertions
    public var refresh: any RefreshScheduling
    /// Whether files protected until the first unlock are readable (false in a background launch before it).
    public var protectedDataAvailable: @MainActor () -> Bool
    /// The app is not on screen at the time of the call (a background launch: refresh, a notification action).
    public var inBackground: @MainActor () -> Bool
    /// Tells WidgetKit to rebuild every timeline (after a wipe; the snapshot builder's own reloads are a later round).
    public var reloadWidgets: @MainActor () -> Void
    /// The system's light / dark appearance before a scene reports it.
    public var systemDark: Bool
    /// A phone (the calendar's first view is one day) or a wider device (a week).
    public var narrowDevice: Bool
    /// The notification center a session's reminders plan into (`SystemReminderCenter()`).
    public var reminderCenter: @MainActor () -> any ReminderNotificationCenter
    /// The device's zone name now (the all-day reminders' zone this device writes to the settings).
    public var deviceZone: @MainActor () -> String
    /// The UI tests' and demos' fixture (`ShellEnvironment.fixture`): the shell shows the theme it applies as an
    /// accessibility value for the tests to read.
    public var fixture = false
    /// The system's alternate app icons (`SystemAlternateIcons()` in the app); nil leaves the icon alone (tests, and the
    /// fixture: the system's "You have changed the icon" alert would cover the screen the UI tests read).
    public var alternateIcons: (any AlternateIcons)?

    public init(
        config: AppConfig,
        defaults: UserDefaults,
        journal: Journal?,
        sessions: any SessionStore,
        accountStores: AccountStores,
        authTransport: any HTTPTransport,
        webSession: any WebAuthSession,
        group: AppGroup?,
        databases: DatabaseLocations,
        persistence: @escaping @Sendable (URL) -> any Persistence,
        network: @escaping @MainActor () -> SessionNetwork,
        scheduler: any SyncScheduler,
        connectivity: @escaping @MainActor () -> (any Connectivity)?,
        assertions: any BackgroundAssertions,
        refresh: any RefreshScheduling,
        protectedDataAvailable: @escaping @MainActor () -> Bool,
        inBackground: @escaping @MainActor () -> Bool,
        reloadWidgets: @escaping @MainActor () -> Void,
        systemDark: Bool,
        narrowDevice: Bool,
        reminderCenter: @escaping @MainActor () -> any ReminderNotificationCenter,
        deviceZone: @escaping @MainActor () -> String
    ) {
        self.config = config
        self.defaults = defaults
        self.journal = journal
        self.sessions = sessions
        self.accountStores = accountStores
        self.authTransport = authTransport
        self.webSession = webSession
        self.group = group
        self.databases = databases
        self.persistence = persistence
        self.network = network
        self.scheduler = scheduler
        self.connectivity = connectivity
        self.assertions = assertions
        self.refresh = refresh
        self.protectedDataAvailable = protectedDataAvailable
        self.inBackground = inBackground
        self.reloadWidgets = reloadWidgets
        self.systemDark = systemDark
        self.narrowDevice = narrowDevice
        self.reminderCenter = reminderCenter
        self.deviceZone = deviceZone
    }

    /// The app's adapters: the Keychain, URLSession, SQLite in Application Support, `NWPathMonitor`, UIKit's background
    /// tasks and `BGTaskScheduler`.
    public static func live(config: AppConfig = .current(), defaults: UserDefaults = .standard) -> ShellEnvironment {
        // The journal is where failures go: when its directory cannot be made there is nowhere to report that.
        let journal = (try? Storage.directory("journal")).map { Journal(directory: $0) }
        var env = ShellEnvironment(
            config: config,
            defaults: defaults,
            journal: journal,
            sessions: KeychainSessionStore(),
            accountStores: .standard(defaults: defaults),
            authTransport: URLSessionTransport(),
            webSession: SystemWebAuthSession(),
            group: AppGroup.container(),
            databases: .live,
            persistence: { url in
                SqlitePersistence(fileURL: url) { error in Faults.report(area: "sync.persistence", error: error) }
            },
            network: {
                let network = URLSessionNetwork()
                return SessionNetwork(network: network.network, release: { network.invalidate() })
            },
            scheduler: MainScheduler.shared,
            connectivity: { PathMonitorConnectivity() },
            assertions: UIKitBackgroundAssertions(),
            refresh: BGRefreshScheduler(),
            protectedDataAvailable: { UIApplication.shared.isProtectedDataAvailable },
            inBackground: { UIApplication.shared.applicationState == .background },
            reloadWidgets: { WidgetCenter.shared.reloadAllTimelines() },
            systemDark: UITraitCollection.current.userInterfaceStyle == .dark,
            narrowDevice: UIDevice.current.userInterfaceIdiom == .phone,
            reminderCenter: { SystemReminderCenter() },
            deviceZone: { TimeZone.autoupdatingCurrent.identifier }
        )
        env.alternateIcons = SystemAlternateIcons()
        return env
    }
}

/// The network of one session and how to release it when the session ends.
@MainActor
public struct SessionNetwork {
    public let network: SyncNetwork
    public let release: @MainActor () -> Void

    public init(network: SyncNetwork, release: @escaping @MainActor () -> Void = {}) {
        self.network = network
        self.release = release
    }
}
