// The build's configuration as the Info.plist carries it (Config/*.xcconfig → App-Info.plist).
public import Foundation

/// What a build is configured with: the server and the App Group. Read once at launch.
public nonisolated struct AppConfig: Sendable, Equatable {
    /// The server origin, `https://todopia.app` in release, the host's dev server in debug.
    public let serverURL: URL
    /// The native OAuth redirect the server is configured with (`TP_NATIVE_REDIRECT_URI`): https in production, the
    /// `com.todopia.app:/oauth` scheme in development.
    public let oauthRedirect: URL
    public let appGroup: String
    /// The app runs under the UI smoke suite (`-tp-ui-test`): a fixture store, no network.
    public let uiTest: Bool

    public init(serverURL: URL, oauthRedirect: URL, appGroup: String, uiTest: Bool) {
        self.serverURL = serverURL
        self.oauthRedirect = oauthRedirect
        self.appGroup = appGroup
        self.uiTest = uiTest
    }

    /// The configuration of this process, from its Info.plist and launch arguments. A build without `TPServerURL`
    /// (a test host) gets the development defaults.
    public static func current(
        info: [String: Any] = Bundle.main.infoDictionary ?? [:],
        arguments: [String] = ProcessInfo.processInfo.arguments
    ) -> AppConfig {
        let server = (info["TPServerURL"] as? String).flatMap(URL.init(string:))
            .flatMap { $0.scheme == "http" || $0.scheme == "https" ? $0 : nil }
            ?? URL(string: "http://127.0.0.1:8180")!
        let redirect: URL = server.scheme == "https"
            ? server.appendingPathComponent("api/auth/oauth/native")
            : URL(string: "com.todopia.app:/oauth")!
        return AppConfig(
            serverURL: server,
            oauthRedirect: redirect,
            appGroup: info["TPAppGroup"] as? String ?? "group.com.todopia.app",
            uiTest: arguments.contains("-tp-ui-test")
        )
    }
}
