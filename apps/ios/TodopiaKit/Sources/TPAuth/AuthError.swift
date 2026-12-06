// Port of apps/android/auth/src/main/kotlin/com/todopia/auth/AuthError.kt
/// Why an auth call failed: the server's error codes (`{"error":"<code>"}`, server/internal/api/authapi) as a closed
/// set, plus `network` (the request did not complete) and `server` (an answer that is not the API's JSON, e.g. a
/// proxy's error page). Mirrors `AuthErrorCode` of web/src/lib/auth/client.ts.
public enum AuthError: Error, Equatable, Hashable, Sendable {
    case invalidRequest
    case invalidEmail
    case weakPassword
    case invalidCode
    case codeExpired
    case invalidCredentials
    /// The token is not (or no longer) a session: the account is signed out on the server.
    case unauthenticated
    case forbiddenOrigin
    case notFound
    case accountExists
    case noPassword
    case lastMethod
    /// `retryAfterSeconds` is the whole-seconds `Retry-After` header, when the server sent one.
    case rateLimited(retryAfterSeconds: Int?)
    case mailFailed
    case unavailable
    /// A code this client does not know (the server may be newer).
    case unknown(code: String)
    /// The request did not complete (no route, timeout, a dropped connection).
    case network
    /// An answer that is not the API's JSON error (a proxy's page, a redirect); `status` is its HTTP status.
    case server(status: Int)

    /// True when trying the same request again later can succeed (a transient failure, not a refusal of the input).
    public var isRetryable: Bool {
        switch self {
        case .network, .unavailable, .mailFailed, .rateLimited: true
        case .server(let status): status >= 500
        default: false
        }
    }
}
