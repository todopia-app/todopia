// Port of the redirect constants of apps/android/feature/account (`NativeRedirect`) and the server's
// `TP_NATIVE_REDIRECT_URI` rule of ADR 0044.
import Foundation
import TPAuth

/// Where the server's OAuth redirect lands (its `TP_NATIVE_REDIRECT_URI`).
public nonisolated enum OAuthRedirectTarget: Equatable, Sendable {
    /// `https://<host>/api/auth/oauth/native`: production (ADR 0044 requires https there). On iOS it needs
    /// `ASWebAuthenticationSession.Callback.https` (iOS 17.4); on an older system the provider buttons are hidden
    /// (ADR 0047 section 1).
    case appLink(host: String)
    /// `com.todopia.app:/oauth`: development only (any app can claim a custom scheme, RFC 8252 section 8.1).
    case customScheme
}

/// What `ASWebAuthenticationSession` waits for: its own enum, so the choice is testable without the framework.
public nonisolated enum WebAuthCallback: Equatable, Sendable {
    case https(host: String, path: String)
    case customScheme(String)
}

/// The account feature's configuration, injected by the shell (which reads the server URL from Info.plist's
/// `TPServerURL`).
public nonisolated struct AccountConfiguration: Equatable, Sendable {
    public let serverURL: URL
    public let redirect: OAuthRedirectTarget

    /// The redirect follows the server URL as the server's start-up rule does: an `https` origin without a port
    /// (production) is the https redirect on its host; anything else (the development server on `http://127.0.0.1:8180`)
    /// the custom scheme. Pass `redirect` for a deployment that differs.
    public init(serverURL: URL, redirect: OAuthRedirectTarget? = nil) {
        self.serverURL = serverURL
        if let redirect {
            self.redirect = redirect
        } else if serverURL.scheme?.lowercased() == "https", serverURL.port == nil, let host = serverURL.host(),
                  !host.isEmpty
        {
            self.redirect = .appLink(host: host)
        } else {
            self.redirect = .customScheme
        }
    }

    /// The host `NativeRedirect.parse` accepts for the https form.
    public var appLinkHost: String {
        if case .appLink(let host) = redirect { host } else { NativeRedirect.defaultAppLinkHost }
    }

    /// The callback to wait for, nil when this system cannot receive the redirect (https needs iOS 17.4): the provider
    /// buttons are then hidden.
    public func webCallback(supportsHTTPSCallback: Bool) -> WebAuthCallback? {
        switch redirect {
        case .appLink(let host):
            supportsHTTPSCallback ? .https(host: host, path: NativeRedirect.appLinkPath) : nil
        case .customScheme:
            .customScheme(OAuthRedirect.defaultScheme)
        }
    }

    /// Whether this system can receive the https callback (`ASWebAuthenticationSession.Callback`, iOS 17.4).
    public static var systemSupportsHTTPSCallback: Bool {
        if #available(iOS 17.4, *) { true } else { false }
    }
}

/// The OAuth flow in flight: the PKCE verifier and when it started. The app accepts a redirect only while it holds one,
/// and only once. The verifier never appears in a description or a mirror.
nonisolated struct PendingOAuth: Equatable, Sendable, CustomStringConvertible, CustomReflectable {
    let verifier: String
    let startedAt: Date

    var description: String { "PendingOAuth(startedAt: \(startedAt), verifier: <redacted>)" }

    var customMirror: Mirror { Mirror(self, children: ["startedAt": startedAt, "verifier": "<redacted>"]) }
}
