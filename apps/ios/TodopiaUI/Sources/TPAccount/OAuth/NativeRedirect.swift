// Port of `NativeRedirect` in apps/android/feature/account/src/main/kotlin/com/todopia/feature/account/OAuthRedirects.kt
import Foundation
import TPAuth

/// The two forms of the redirect the server sends at the end of a native OAuth sign-in (ADR 0044,
/// `TP_NATIVE_REDIRECT_URI`): the https URL `https://todopia.app/api/auth/oauth/native` in production (on iOS 17.4+ an
/// `ASWebAuthenticationSession` `.https` callback, the app's associated domain), and the custom scheme
/// `com.todopia.app:/oauth` in development.
public nonisolated enum NativeRedirect {
    public static let defaultAppLinkHost = "todopia.app"
    public static let appLinkPath = "/api/auth/oauth/native"

    /// What `uri` carries. `TPAuth.OAuthRedirect.parse` reads the custom-scheme form only (it rejects a URI with an
    /// authority), so an https URL on `host` with the exact `appLinkPath`, no port and no user info is rewritten to the
    /// scheme form with its query and parsed by it; any other https URL is not ours.
    public static func parse(_ uri: String, host: String = defaultAppLinkHost) -> OAuthCallback {
        // Not repaired: a URI with a space or a malformed escape is not ours (as Java's `URI` refuses it).
        guard let parsed = URLComponents(string: uri, encodingInvalidCharacters: false) else { return .notOurs }
        guard parsed.scheme?.caseInsensitiveCompare("https") == .orderedSame else {
            return OAuthRedirect.parse(uri)
        }
        let ours = parsed.host?.caseInsensitiveCompare(host) == .orderedSame
            && parsed.port == nil
            && parsed.percentEncodedUser == nil
            && parsed.percentEncodedPassword == nil
            && parsed.path == appLinkPath
        guard ours else { return .notOurs }
        let query = parsed.percentEncodedQuery.map { "?\($0)" } ?? ""
        return OAuthRedirect.parse("\(OAuthRedirect.defaultScheme):\(OAuthRedirect.defaultPath)\(query)")
    }
}
