// Port of apps/android/auth/src/test/kotlin/com/todopia/auth/AuthApiTest.kt: every endpoint's method, path, headers
// (native present, bearer on authenticated calls, no Origin, no Cookie), bodies, decoding and error mapping, over a
// real local HTTP server and the real `URLSessionTransport`.
import Foundation
import Testing
@testable import TPAuth

struct AuthAPITests {
    let server: LocalHTTPServer
    let api: AuthAPI
    let token = String(repeating: "t", count: 43)

    init() async throws {
        server = try await LocalHTTPServer()
        api = AuthAPI(baseURL: server.url, transport: URLSessionTransport())
    }

    private func next(sourceLocation: SourceLocation = #_sourceLocation) throws -> LocalHTTPServer.Recorded {
        try #require(server.takeRequest(), "no request", sourceLocation: sourceLocation)
    }

    /// Every request: the native header, never an Origin, never a Cookie.
    private func expectNative(
        _ r: LocalHTTPServer.Recorded,
        bearer: String?,
        sourceLocation: SourceLocation = #_sourceLocation
    ) {
        #expect(r.header("X-TP-Client") == "native", sourceLocation: sourceLocation)
        #expect(r.header("Origin") == nil, "Origin", sourceLocation: sourceLocation)
        #expect(r.header("Cookie") == nil, "Cookie", sourceLocation: sourceLocation)
        #expect(r.header("Authorization") == bearer.map { "Bearer \($0)" }, sourceLocation: sourceLocation)
    }

    private func meJSON(_ extra: String = "") -> String {
        #"{"user":{"id":"u-1","email":"a@b.co","hasPassword":true,"providers":["google"]},"#
            + #""workspaceId":"w-1","attachments":true,"storage_quota":1073741824\#(extra)}"#
    }

    private var withToken: String { meJSON(#","token":"\#(token)""#) }

    private let expectedMe = Me(
        userId: "u-1", email: "a@b.co", hasPassword: true, providers: ["google"], workspaceId: "w-1",
        attachments: true, storageQuota: 1_073_741_824
    )

    private func ok<T>(_ result: AuthResult<T>, sourceLocation: SourceLocation = #_sourceLocation) throws -> T {
        try #require(result.value, "expected success, got \(result)", sourceLocation: sourceLocation)
    }

    private func failure<T>(
        _ result: AuthResult<T>,
        sourceLocation: SourceLocation = #_sourceLocation
    ) throws -> AuthError {
        try #require(result.error, "expected failure, got \(result)", sourceLocation: sourceLocation)
    }

    // MARK: - Endpoints

    @Test func providers() async throws {
        server.enqueue(200, #"{"providers":["github","google"]}"#)
        #expect(try ok(await api.providers()) == ["github", "google"])
        let r = try next()
        #expect(r.method == "GET")
        #expect(r.path == "/api/auth/providers")
        #expect(r.header("Accept") == "application/json")
        expectNative(r, bearer: nil)
    }

    @Test func signInReturnsTheSession() async throws {
        server.enqueue(200, withToken)
        let session = try ok(await api.signIn(email: "a@b.co", password: "secret-password"))
        #expect(session == Session(token: token, me: expectedMe))
        let r = try next()
        #expect(r.method == "POST")
        #expect(r.path == "/api/auth/signin")
        #expect(r.bodyText == #"{"email":"a@b.co","password":"secret-password"}"#)
        #expect(r.header("Content-Type")?.hasPrefix("application/json") == true)
        expectNative(r, bearer: nil)
    }

    @Test func signUpAndVerify() async throws {
        server.enqueue(202, "{}")
        _ = try ok(await api.signUp(email: "a@b.co", password: "secret-password"))
        var r = try next()
        #expect(r.path == "/api/auth/signup")
        #expect(r.bodyText == #"{"email":"a@b.co","password":"secret-password"}"#)
        expectNative(r, bearer: nil)

        server.enqueue(200, withToken)
        #expect(try ok(await api.verifySignUp(email: "a@b.co", code: "123456")) == Session(token: token, me: expectedMe))
        r = try next()
        #expect(r.method == "POST")
        #expect(r.path == "/api/auth/signup/verify")
        #expect(r.bodyText == #"{"email":"a@b.co","code":"123456"}"#)
        expectNative(r, bearer: nil)
    }

    @Test func resetRequestAndConfirm() async throws {
        server.enqueue(202, "{}")
        _ = try ok(await api.requestReset(email: "a@b.co"))
        var r = try next()
        #expect(r.path == "/api/auth/reset")
        #expect(r.bodyText == #"{"email":"a@b.co"}"#)
        expectNative(r, bearer: nil)

        server.enqueue(200, withToken)
        let session = try ok(await api.confirmReset(email: "a@b.co", code: "123456", password: "new-password-1"))
        #expect(session == Session(token: token, me: expectedMe))
        r = try next()
        #expect(r.path == "/api/auth/reset/confirm")
        #expect(r.bodyText == #"{"email":"a@b.co","code":"123456","password":"new-password-1"}"#)
        expectNative(r, bearer: nil)
    }

    @Test func meIgnoresUnknownFieldsAndSendsTheBearer() async throws {
        server.enqueue(200, meJSON(#","future":{"x":1}"#))
        #expect(try ok(await api.me(token: token)) == expectedMe)
        let r = try next()
        #expect(r.method == "GET")
        #expect(r.path == "/api/auth/me")
        expectNative(r, bearer: token)
    }

    @Test func meWithoutTheOptionalFieldsDefaultsThem() async throws {
        server.enqueue(200, #"{"user":{"id":"u-1","email":"a@b.co","hasPassword":false,"providers":[]},"workspaceId":"w-1"}"#)
        let me = try ok(await api.me(token: token))
        #expect(me == Me(
            userId: "u-1", email: "a@b.co", hasPassword: false, providers: [], workspaceId: "w-1",
            attachments: false, storageQuota: 0
        ))
    }

    @Test func meWithOnlyTheUserIdDefaultsTheUsersFields() async throws {
        server.enqueue(200, #"{"user":{"id":"u-1"},"workspaceId":"w-1"}"#)
        let me = try ok(await api.me(token: token))
        #expect(me.email == "" && !me.hasPassword && me.providers.isEmpty)
    }

    @Test func signOutAndSignOutEverywhere() async throws {
        server.enqueue(204)
        _ = try ok(await api.signOut(token: token))
        var r = try next()
        #expect(r.method == "POST")
        #expect(r.path == "/api/auth/signout")
        #expect(r.bodyText == "")
        #expect(r.header("Content-Type") == nil)
        expectNative(r, bearer: token)

        server.enqueue(204)
        _ = try ok(await api.signOutEverywhere(token: token))
        r = try next()
        #expect(r.method == "POST")
        #expect(r.path == "/api/auth/signout-all")
        expectNative(r, bearer: token)
    }

    @Test func changePassword() async throws {
        server.enqueue(204)
        _ = try ok(await api.changePassword(token: token, current: "old-password-1", new: "new-password-1"))
        let r = try next()
        #expect(r.path == "/api/auth/password")
        #expect(r.bodyText == #"{"current":"old-password-1","password":"new-password-1"}"#)
        expectNative(r, bearer: token)
    }

    @Test func aWrongCurrentPasswordIsNotALostSession() async throws {
        server.enqueue(401, #"{"error":"invalid_credentials"}"#)
        #expect(try failure(await api.changePassword(token: token, current: "x", new: "new-password-1")) == .invalidCredentials)
    }

    @Test func accountDeletion() async throws {
        server.enqueue(202, "{}")
        _ = try ok(await api.requestAccountDeletion(token: token))
        var r = try next()
        #expect(r.method == "POST")
        #expect(r.path == "/api/auth/delete")
        expectNative(r, bearer: token)

        server.enqueue(204)
        _ = try ok(await api.confirmAccountDeletion(token: token, code: "123456"))
        r = try next()
        #expect(r.path == "/api/auth/delete/confirm")
        #expect(r.bodyText == #"{"code":"123456"}"#)
        expectNative(r, bearer: token)
    }

    @Test func oauthStartURL() throws {
        let challenge = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"
        let api = AuthAPI(baseURL: try #require(URL(string: "https://todopia.app/")), transport: FakeTransport(.fail))
        #expect(
            api.oauthStartURL(provider: "google", challenge: challenge).absoluteString
                == "https://todopia.app/api/auth/oauth/google/start?intent=signin&client=native&challenge=\(challenge)"
        )
    }

    @Test func oauthStartURLEscapesItsParts() throws {
        let api = AuthAPI(baseURL: try #require(URL(string: "https://todopia.app")), transport: FakeTransport(.fail))
        let url = api.oauthStartURL(provider: "a/b c", challenge: "x+y&z")
        #expect(url.absoluteString == "https://todopia.app/api/auth/oauth/a%2Fb%20c/start?intent=signin&client=native&challenge=x%2By%26z")
    }

    @Test func exchangeOAuth() async throws {
        server.enqueue(200, withToken)
        let verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"
        #expect(try ok(await api.exchangeOAuth(code: "the-code", verifier: verifier)) == Session(token: token, me: expectedMe))
        let r = try next()
        #expect(r.method == "POST")
        #expect(r.path == "/api/auth/oauth/exchange")
        #expect(r.bodyText == #"{"code":"the-code","verifier":"\#(verifier)"}"#)
        expectNative(r, bearer: nil)
    }

    @Test func exchangeErrors() async throws {
        server.enqueue(400, #"{"error":"invalid_code"}"#)
        #expect(try failure(await api.exchangeOAuth(code: "c", verifier: "v")) == .invalidCode)
        server.enqueue(400, #"{"error":"code_expired"}"#)
        #expect(try failure(await api.exchangeOAuth(code: "c", verifier: "v")) == .codeExpired)
    }

    @Test func aBaseURLWithAPathPrefixAndATrailingSlash() async throws {
        server.enqueue(200, meJSON())
        let prefixed = AuthAPI(baseURL: server.url("/dp/"), transport: URLSessionTransport())
        _ = try ok(await prefixed.me(token: token))
        #expect(try next().path == "/dp/api/auth/me")
    }

    @Test func aStringBodyIsEscaped() async throws {
        server.enqueue(401, #"{"error":"invalid_credentials"}"#)
        _ = try await api.signIn(email: "a\"b@c.co", password: "pass/word\\\n😀")
        #expect(try next().bodyText == #"{"email":"a\"b@c.co","password":"pass/word\\\n😀"}"#)
    }

    // MARK: - Errors

    @Test func everyServerCodeMapsToItsError() async throws {
        let table: [(Int, String, AuthError)] = [
            (400, "invalid_request", .invalidRequest),
            (400, "invalid_email", .invalidEmail),
            (400, "weak_password", .weakPassword),
            (400, "invalid_code", .invalidCode),
            (400, "code_expired", .codeExpired),
            (401, "invalid_credentials", .invalidCredentials),
            (401, "unauthenticated", .unauthenticated),
            (403, "forbidden_origin", .forbiddenOrigin),
            (404, "not_found", .notFound),
            (409, "account_exists", .accountExists),
            (409, "no_password", .noPassword),
            (409, "last_method", .lastMethod),
            (503, "mail_failed", .mailFailed),
            (503, "unavailable", .unavailable),
        ]
        for (status, code, expected) in table {
            server.enqueue(status, #"{"error":"\#(code)"}"#)
            #expect(try failure(await api.signIn(email: "a@b.co", password: "secret-password")) == expected, "\(code)")
        }
    }

    @Test func anUnknownCodeIsKept() async throws {
        server.enqueue(405, #"{"error":"method_not_allowed"}"#)
        #expect(try failure(await api.providers()) == .unknown(code: "method_not_allowed"))
    }

    @Test func rateLimitedKeepsRetryAfter() async throws {
        server.enqueue(429, #"{"error":"rate_limited"}"#, headers: [("Retry-After", "42")])
        #expect(try failure(await api.signIn(email: "a@b.co", password: "secret-password")) == .rateLimited(retryAfterSeconds: 42))
        server.enqueue(429, #"{"error":"rate_limited"}"#)
        #expect(try failure(await api.signIn(email: "a@b.co", password: "secret-password")) == .rateLimited(retryAfterSeconds: nil))
        server.enqueue(429, #"{"error":"rate_limited"}"#, headers: [("Retry-After", "Wed, 21 Oct 2026 07:28:00 GMT")])
        #expect(try failure(await api.signIn(email: "a@b.co", password: "secret-password")) == .rateLimited(retryAfterSeconds: nil))
        server.enqueue(429, "slow down", headers: [("Retry-After", "7")])
        #expect(try failure(await api.signIn(email: "a@b.co", password: "secret-password")) == .rateLimited(retryAfterSeconds: 7))
    }

    @Test func a401OfAnAuthenticatedCallIsUnauthenticated() async throws {
        server.enqueue(401, #"{"error":"unauthenticated"}"#)
        #expect(try failure(await api.me(token: token)) == .unauthenticated)
        server.enqueue(401, "<html>nope</html>")
        #expect(try failure(await api.signOut(token: token)) == .unauthenticated)
        server.enqueue(401, #"{"error":"something_new"}"#)
        #expect(try failure(await api.signOutEverywhere(token: token)) == .unauthenticated)
    }

    @Test func aMalformedTokenIsUnauthenticatedWithoutARequest() async throws {
        #expect(try failure(await api.me(token: "bad token\nX-Evil: 1")) == .unauthenticated)
        #expect(try failure(await api.signOut(token: "")) == .unauthenticated)
        #expect(server.requestCount == 0)
    }

    @Test func aServerErrorPageIsRetryable() async throws {
        server.enqueue(502, "<html>Bad Gateway</html>")
        let error = try failure(await api.signIn(email: "a@b.co", password: "secret-password"))
        #expect(error == .server(status: 502))
        #expect(error.isRetryable)
    }

    @Test func retryability() {
        #expect(AuthError.network.isRetryable)
        #expect(AuthError.unavailable.isRetryable)
        #expect(AuthError.mailFailed.isRetryable)
        #expect(AuthError.rateLimited(retryAfterSeconds: 1).isRetryable)
        #expect(AuthError.server(status: 503).isRetryable)
        #expect(!AuthError.server(status: 302).isRetryable)
        #expect(!AuthError.invalidCredentials.isRetryable)
        #expect(!AuthError.unauthenticated.isRetryable)
    }

    @Test func aSuccessTheClientCannotReadIsUnavailable() async throws {
        server.enqueue(200, "not json")
        #expect(try failure(await api.me(token: token)) == .unavailable)
        server.enqueue(200, meJSON()) // a sign-in answer without a token
        #expect(try failure(await api.signIn(email: "a@b.co", password: "secret-password")) == .unavailable)
        server.enqueue(200, #"{"user":{"id":"","email":"a@b.co"},"workspaceId":"w-1","token":"\#(token)"}"#)
        #expect(try failure(await api.signIn(email: "a@b.co", password: "secret-password")) == .unavailable)
        server.enqueue(200, #"{"providers":null}"#)
        #expect(try failure(await api.providers()) == .unavailable)
        server.enqueue(200, #"{"user":{"id":"u-1","email":null},"workspaceId":"w-1"}"#) // null is not absent
        #expect(try failure(await api.me(token: token)) == .unavailable)
    }

    @Test func aDroppedConnectionIsNetwork() async throws {
        let dead = AuthAPI(baseURL: server.url, transport: URLSessionTransport())
        server.close()
        #expect(try failure(await dead.providers()) == .network)
        #expect(try failure(await dead.me(token: token)) == .network)
    }

    @Test func aCancelledCallThrowsCancellation() async throws {
        let transport = FakeTransport(.hang)
        let api = AuthAPI(baseURL: server.url, transport: transport)
        let call = Task { try await api.me(token: token) }
        while transport.callCount == 0 { await Task.yield() }
        call.cancel()
        await #expect(throws: CancellationError.self) { try await call.value }
    }

    // MARK: - Transport rules

    @Test func noCookieIsKeptOrSent() async throws {
        server.enqueue(200, #"{"providers":[]}"#, headers: [("Set-Cookie", "tp_session=abc; Path=/")])
        _ = try ok(await api.providers())
        server.enqueue(200, #"{"providers":[]}"#)
        _ = try ok(await api.providers())
        _ = try next()
        expectNative(try next(), bearer: nil)
        #expect(HTTPCookieStorage.shared.cookies(for: server.url)?.isEmpty ?? true)
    }

    @Test func redirectsAreNotFollowed() async throws {
        server.enqueue(302, "", headers: [("Location", "/elsewhere")])
        server.enqueue(200, meJSON())
        #expect(try failure(await api.me(token: token)) == .server(status: 302))
        #expect(server.requestCount == 1)
    }
}
