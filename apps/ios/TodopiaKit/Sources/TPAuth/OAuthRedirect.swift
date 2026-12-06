// Port of apps/android/auth/src/main/kotlin/com/todopia/auth/OAuthRedirect.kt
import Foundation

/// What the OAuth redirect to the app carried.
public enum OAuthCallback: Equatable, Hashable, Sendable, CustomStringConvertible, CustomReflectable {
    /// A handoff code to trade, with the PKCE verifier, at `AuthAPI.exchangeOAuth`. Never printed.
    case code(String)
    /// The flow failed; `code` is the server's `error=` value (`oauth_cancelled`, ...), `kind` its known form.
    case error(kind: OAuthErrorKind, code: String)
    /// A URI that is not the app's OAuth redirect: ignore it.
    case notOurs

    public var description: String {
        switch self {
        case .code: "code(<redacted>)"
        case .error(let kind, let code): "error(kind: \(kind), code: \(code))"
        case .notOurs: "notOurs"
        }
    }

    public var customMirror: Mirror { Mirror(self, children: ["value": description]) }
}

/// The `?error=` codes of the native OAuth redirect (server/internal/api/authapi/oauth.go; web `OAuthErrorCode`).
public enum OAuthErrorKind: Equatable, Hashable, Sendable, CaseIterable {
    case cancelled, failed, emailUnverified, identityTaken, other
}

/// Parses the redirect the server sends at the end of a native OAuth sign-in: `<TP_NATIVE_REDIRECT_URI>?code=<code>` or
/// `?error=<code>` (ADR 0044). The default is `com.todopia.app:/oauth`, the server's development `TP_NATIVE_REDIRECT_URI`.
/// It reads the custom-scheme form only (a URI with an authority is not ours); the https form of production is the
/// account feature's to recognise and rewrite, as Android's `NativeRedirect` does.
public enum OAuthRedirect {
    public static let defaultScheme = "com.todopia.app"
    public static let defaultPath = "/oauth"

    public static func parse(
        _ uri: String,
        scheme: String = defaultScheme,
        path: String = defaultPath
    ) -> OAuthCallback {
        // Not repaired: a URI with a space or a malformed escape is not ours (as Java's `URI` refuses it).
        guard let parsed = URLComponents(string: uri, encodingInvalidCharacters: false), let parsedScheme = parsed.scheme
        else { return .notOurs }
        // `scheme:/oauth` has no authority; `scheme://oauth` (an authority, an empty path) is not the redirect.
        let hasAuthority = !(parsed.percentEncodedHost ?? "").isEmpty || parsed.percentEncodedUser != nil
            || parsed.percentEncodedPassword != nil || parsed.port != nil
        guard parsedScheme.caseInsensitiveCompare(scheme) == .orderedSame, !hasAuthority, parsed.path == path else {
            return .notOurs
        }
        let params = query(parsed.percentEncodedQuery)
        if let error = params["error"] { return .error(kind: kind(of: error), code: error) }
        guard let code = params["code"], !code.isEmpty else { return .error(kind: .other, code: "missing_code") }
        return .code(code)
    }

    private static func kind(of code: String) -> OAuthErrorKind {
        switch code {
        case "oauth_cancelled": .cancelled
        case "oauth_failed": .failed
        case "oauth_email_unverified": .emailUnverified
        case "oauth_identity_taken": .identityTaken
        default: .other
        }
    }

    /// The first value of each key of a raw query (form decoding: `+` is a space, as Java's `URLDecoder`).
    private static func query(_ raw: String?) -> [String: String] {
        var out: [String: String] = [:]
        for pair in (raw ?? "").split(separator: "&", omittingEmptySubsequences: true) {
            let key: Substring
            let value: Substring
            if let eq = pair.firstIndex(of: "=") {
                key = pair[..<eq]
                value = pair[pair.index(after: eq)...]
            } else {
                key = pair
                value = ""
            }
            guard let k = decode(key), let v = decode(value) else { continue }
            if out[k] == nil { out[k] = v }
        }
        return out
    }

    private static func decode(_ s: Substring) -> String? {
        s.replacingOccurrences(of: "+", with: " ").removingPercentEncoding
    }
}
