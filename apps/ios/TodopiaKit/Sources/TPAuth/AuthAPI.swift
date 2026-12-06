// Port of apps/android/auth/src/main/kotlin/com/todopia/auth/AuthApi.kt
import Foundation

/// The account API of the server (`/api/auth/...`, JSON; server/internal/api/authapi, ADR 0044) for a native client.
/// Mirrors web/src/lib/auth/client.ts: every call returns an `AuthResult` and never throws for an HTTP or a network
/// error; it throws only `CancellationError`, when the calling task is cancelled.
///
/// Every request carries `X-TP-Client: native` (the server then answers a token instead of a cookie and skips the
/// Origin check); authenticated calls carry `Authorization: Bearer <token>`. It never sends an `Origin` header and
/// never keeps a cookie (`URLSessionTransport` keeps none and follows no redirect).
public struct AuthAPI: Sendable {
    private let base: String
    private let transport: any HTTPTransport

    /// `baseURL` is the server's origin, optionally with a path prefix (`https://todopia.app`,
    /// `http://localhost:8180/`); it must be absolute http(s).
    public init(baseURL: URL, transport: any HTTPTransport) {
        precondition(
            ["http", "https"].contains(baseURL.scheme?.lowercased() ?? "") && !(baseURL.host() ?? "").isEmpty,
            "AuthAPI needs an absolute http(s) base URL"
        )
        base = Wire.base(baseURL)
        self.transport = transport
    }

    /// The sign-in providers the server has configured (`google`, `github`, `linkedin`), sorted.
    public func providers() async throws(CancellationError) -> AuthResult<[String]> {
        try await get("providers", token: nil) { try JSONDecoder().decode(ProvidersDTO.self, from: $0).providers }
    }

    public func signIn(email: String, password: String) async throws(CancellationError) -> AuthResult<Session> {
        try await post("signin", body: Wire.object(["email": email, "password": password]), parse: Self.session)
    }

    /// Sends a verification code to `email`; the account exists only after `verifySignUp`.
    public func signUp(email: String, password: String) async throws(CancellationError) -> AuthResult<Void> {
        try await post("signup", body: Wire.object(["email": email, "password": password]), parse: Self.ignore)
    }

    public func verifySignUp(email: String, code: String) async throws(CancellationError) -> AuthResult<Session> {
        try await post("signup/verify", body: Wire.object(["email": email, "code": code]), parse: Self.session)
    }

    /// Sends a reset code to `email` (always succeeds for a well-formed email).
    public func requestReset(email: String) async throws(CancellationError) -> AuthResult<Void> {
        try await post("reset", body: Wire.object(["email": email]), parse: Self.ignore)
    }

    /// Sets a new password and signs in; the server ends every other session of the user.
    public func confirmReset(
        email: String,
        code: String,
        password: String
    ) async throws(CancellationError) -> AuthResult<Session> {
        try await post(
            "reset/confirm",
            body: Wire.object(["email": email, "code": code, "password": password]),
            parse: Self.session
        )
    }

    /// The account of `token`; `.unauthenticated` when it is no longer a session.
    public func me(token: String) async throws(CancellationError) -> AuthResult<Me> {
        try await get("me", token: token) { try Self.me(JSONDecoder().decode(MeDTO.self, from: $0)) }
    }

    /// Ends the session of `token` on the server. `.unauthenticated` means it was already gone.
    public func signOut(token: String) async throws(CancellationError) -> AuthResult<Void> {
        try await post("signout", token: token, parse: Self.ignore)
    }

    /// Ends every session of the user, this one included.
    public func signOutEverywhere(token: String) async throws(CancellationError) -> AuthResult<Void> {
        try await post("signout-all", token: token, parse: Self.ignore)
    }

    /// A wrong `current` password is `.invalidCredentials`, not `.unauthenticated`.
    public func changePassword(
        token: String,
        current: String,
        new: String
    ) async throws(CancellationError) -> AuthResult<Void> {
        try await post("password", token: token, body: Wire.object(["current": current, "password": new]), parse: Self.ignore)
    }

    /// Mails a confirmation code to the account's email.
    public func requestAccountDeletion(token: String) async throws(CancellationError) -> AuthResult<Void> {
        try await post("delete", token: token, parse: Self.ignore)
    }

    /// Deletes the account for good.
    public func confirmAccountDeletion(token: String, code: String) async throws(CancellationError) -> AuthResult<Void> {
        try await post("delete/confirm", token: token, body: Wire.object(["code": code]), parse: Self.ignore)
    }

    /// The URL to open in an `ASWebAuthenticationSession` to sign in with `provider`; the server redirects to the
    /// provider and, at the end, to the app's redirect URI (see `OAuthRedirect`). `challenge` is `PKCEPair.challenge`.
    public func oauthStartURL(provider: String, challenge: String) -> URL {
        let url = "\(base)/api/auth/oauth/\(Wire.escape(provider))/start"
            + "?intent=signin&client=native&challenge=\(Wire.escape(challenge))"
        // Every part is either the validated base or percent-encoded.
        guard let parsed = URL(string: url) else { preconditionFailure("unreachable: \(url)") }
        return parsed
    }

    /// Trades the redirect's handoff `code` and the PKCE `verifier` for a session. The code works once.
    public func exchangeOAuth(code: String, verifier: String) async throws(CancellationError) -> AuthResult<Session> {
        try await post("oauth/exchange", body: Wire.object(["code": code, "verifier": verifier]), parse: Self.session)
    }

    // MARK: - Transport

    private func get<T>(
        _ path: String,
        token: String?,
        parse: (Data) throws -> T
    ) async throws(CancellationError) -> AuthResult<T> {
        if let token, !Wire.isHeaderSafe(token) { return .failure(.unauthenticated) }
        return try await send(Wire.request(url(path), method: "GET", bearer: token), authenticated: token != nil, parse)
    }

    private func post<T>(
        _ path: String,
        token: String? = nil,
        body: Data? = nil,
        parse: (Data) throws -> T
    ) async throws(CancellationError) -> AuthResult<T> {
        if let token, !Wire.isHeaderSafe(token) { return .failure(.unauthenticated) }
        let request = Wire.request(url(path), method: "POST", bearer: token, body: body)
        return try await send(request, authenticated: token != nil, parse)
    }

    private func url(_ path: String) -> URL {
        // `path` is one of this file's constants.
        guard let url = URL(string: "\(base)/api/auth/\(path)") else { preconditionFailure("unreachable: \(path)") }
        return url
    }

    private func send<T>(
        _ request: URLRequest,
        authenticated: Bool,
        _ parse: (Data) throws -> T
    ) async throws(CancellationError) -> AuthResult<T> {
        let data: Data
        let response: HTTPURLResponse
        do {
            (data, response) = try await transport.send(request)
        } catch {
            if Task.isCancelled { throw CancellationError() }
            return .failure(.network)
        }
        if Task.isCancelled { throw CancellationError() }
        guard (200...299).contains(response.statusCode) else {
            return .failure(Self.error(response, body: data, authenticated: authenticated))
        }
        do {
            return .success(try parse(data))
        } catch {
            return .failure(.unavailable) // a 2xx the client cannot read is not a success
        }
    }

    // MARK: - Decoding

    private static func session(_ body: Data) throws -> Session {
        let dto = try JSONDecoder().decode(MeDTO.self, from: body)
        guard let token = dto.token, !token.isEmpty else { throw DecodingFailure.noToken }
        return Session(token: token, me: try me(dto))
    }

    private static func me(_ dto: MeDTO) throws -> Me {
        guard !dto.user.id.isEmpty, !dto.workspaceId.isEmpty else { throw DecodingFailure.badMe }
        return Me(
            userId: dto.user.id,
            email: dto.user.email,
            hasPassword: dto.user.hasPassword,
            providers: dto.user.providers,
            workspaceId: dto.workspaceId,
            attachments: dto.attachments,
            storageQuota: dto.storageQuota
        )
    }

    private static func ignore(_: Data) {}

    private static func error(_ response: HTTPURLResponse, body: Data, authenticated: Bool) -> AuthError {
        let status = response.statusCode
        let code = Wire.errorCode(body)
        let retryAfter = Wire.retryAfter(response)
        // A 401 of an authenticated call is a lost session, except the wrong current password of `password`
        // (401 invalid_credentials).
        if authenticated, status == 401, code != "invalid_credentials" { return .unauthenticated }
        switch code {
        case nil: return status == 429 ? .rateLimited(retryAfterSeconds: retryAfter) : .server(status: status)
        case "invalid_request": return .invalidRequest
        case "invalid_email": return .invalidEmail
        case "weak_password": return .weakPassword
        case "invalid_code": return .invalidCode
        case "code_expired": return .codeExpired
        case "invalid_credentials": return .invalidCredentials
        case "unauthenticated": return .unauthenticated
        case "forbidden_origin": return .forbiddenOrigin
        case "not_found": return .notFound
        case "account_exists": return .accountExists
        case "no_password": return .noPassword
        case "last_method": return .lastMethod
        case "rate_limited": return .rateLimited(retryAfterSeconds: retryAfter)
        case "mail_failed": return .mailFailed
        case "unavailable": return .unavailable
        case let code?: return .unknown(code: code)
        }
    }

    private enum DecodingFailure: Error { case noToken, badMe }

    private struct UserDTO: Decodable {
        let id: String
        let email: String
        let hasPassword: Bool
        let providers: [String]

        enum CodingKeys: String, CodingKey { case id, email, hasPassword, providers }

        init(from decoder: any Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            id = try c.decode(String.self, forKey: .id)
            email = try c.decode(String.self, forKey: .email, default: "")
            hasPassword = try c.decode(Bool.self, forKey: .hasPassword, default: false)
            providers = try c.decode([String].self, forKey: .providers, default: [])
        }
    }

    private struct MeDTO: Decodable {
        let user: UserDTO
        let workspaceId: String
        let attachments: Bool
        let storageQuota: Int64
        let token: String?

        enum CodingKeys: String, CodingKey {
            case user, workspaceId, attachments, token
            case storageQuota = "storage_quota"
        }

        init(from decoder: any Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            user = try c.decode(UserDTO.self, forKey: .user)
            workspaceId = try c.decode(String.self, forKey: .workspaceId)
            attachments = try c.decode(Bool.self, forKey: .attachments, default: false)
            storageQuota = try c.decode(Int64.self, forKey: .storageQuota, default: 0)
            token = try c.decodeIfPresent(String.self, forKey: .token)
        }
    }

    private struct ProvidersDTO: Decodable {
        let providers: [String]

        enum CodingKeys: String, CodingKey { case providers }
    }
}
