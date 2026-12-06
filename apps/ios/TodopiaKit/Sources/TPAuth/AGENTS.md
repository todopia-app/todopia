# TPAuth

**What:** The account HTTP API for the native iOS client (JSON over an injectable `HTTPTransport`), PKCE, the OAuth
redirect parser, the session token model with the `SessionStore` seam and the client-side input rules; the client of
the server's Unsplash cover proxy (`PhotosAPI`), the module's one other JSON API with the session's bearer. The bearer
token is a session of the server's `session` table (ADR 0044). A port, file by file and test by test, of
`apps/android/auth` (its AGENTS.md has the same facts from the Kotlin side).

**Layer:** 2 of TodopiaKit (apps/ios/AGENTS.md).
**May import:** TPCore, Foundation, CryptoKit (PKCE's SHA-256).
**Must not import:** TPSync, TPProto, TPModel and above, UIKit, SwiftUI, AuthenticationServices, Security (the Keychain
store is `TPPlatform.KeychainSessionStore`), any third-party package.
**Ports:** apps/android/auth/src/main/kotlin/com/todopia/auth (web/src/lib/auth/client.ts, server/internal/api/authapi;
web/src/lib/sync/photos.ts, server/internal/api/coverapi).

| File | Ports |
|---|---|
| `AuthAPI.swift` | `AuthApi.kt` (`createAuthClient`; the routes of authapi.go) |
| `AuthError.swift`, `AuthResult.swift` | `AuthError.kt`, `AuthResult.kt` (`AuthResult<T>` is `Result<T, AuthError>`) |
| `AuthMessages.swift` | `AuthMessages.kt` (the web's sentences, English) |
| `AuthInput.swift` | `AuthInput.kt` (WHATWG email, 10–128 code points, six ASCII digits) |
| `Models.swift` | `Models.kt` (`Me`, `Session`, `StoredAccount`, `SessionStore`) plus `InMemorySessionStore` |
| `OAuthRedirect.swift` | `OAuthRedirect.kt` (`OAuthCallback`, `OAuthErrorKind`) |
| `PKCE.swift` | `Pkce.kt` (`PKCE`, `PKCEPair`; RFC 7636 S256) |
| `PhotosAPI.swift` | `PhotosApi.kt` (`Photos`, `PhotosAPI`, `Photo`, `PhotoPage`, `PhotoError`, `PhotoFailure`) |
| `HTTPTransport.swift` | the OkHttp rules of `AuthApi.kt` / `PhotosApi.kt` and `Call.await`: `HTTPTransport`, `URLSessionTransport` |
| `Wire.swift` | Swift-only: the helpers both Kotlin APIs repeat (header-safe token, `Retry-After`, `{"error"}`, JSON bodies) |

## Invariants

- See apps/ios/AGENTS.md (pure module: no wall clock, no UI; ports name their Kotlin file in the first line).
- **Never cookies:** `URLSessionTransport` sets the configuration's cookie storage to nil, accepts none, sets none, and
  every request has `httpShouldHandleCookies = false`; a `Set-Cookie` is dropped.
- **Never an `Origin` header** (the native header stands in for the server's Origin check).
- **Always `X-TP-Client: native`** (exactly that value) and `Accept: application/json`; authenticated calls add
  `Authorization: Bearer <token>`; a body is `application/json; charset=utf-8`; a POST without one is empty.
- **No redirect is followed** (the API never redirects; a bearer must not travel to another URL): a 3xx is answered as
  it is (`.server(status:)`).
- **Never throws** for an HTTP or a network error: `.failure`. Every call is `async throws(CancellationError)`: only a
  cancelled task throws, as a cancelled coroutine does on Android.
- Tokens, PKCE verifiers and OAuth codes never appear in `description`, `debugDescription` or a `Mirror` (`dump`, the
  debugger).
- Every type is `Sendable`; the APIs are value types over an `any HTTPTransport`.

## Non-obvious facts

- The server refuses unknown JSON fields in request bodies: send exactly the documented fields (`Wire.object`, keys in
  the given order, slashes unescaped). Responses may carry new fields: they are ignored. An absent optional field takes
  its default; a present `null` is a decoding failure (kotlinx's default), so `.unavailable`.
- A 401 of an authenticated call is `.unauthenticated` (a lost session: the app signs out locally, ADR 0003), except
  `changePassword`'s wrong current password, which is `401 invalid_credentials` and stays `.invalidCredentials`.
  `signOut` answering `.unauthenticated` means the session was already gone.
- A 2xx the client cannot read (bad JSON, a sign-in without a token, an empty user or workspace id) is `.unavailable`.
- A malformed token (not base64url, or empty) is `.unauthenticated` without a request: it must not reach a header.
- `signUp` and `requestReset` answer `202 {}`; the session comes from `verifySignUp` / `confirmReset`. Codes: 6 digits,
  15 minutes, 5 wrong attempts burn the code (ADR 0003).
- Native OAuth: `PKCE.generate()` → open `oauthStartURL(provider:challenge:)` in an `ASWebAuthenticationSession` (the
  account feature's) → the redirect → `OAuthRedirect.parse` → `exchangeOAuth(code:verifier:)` within 60 s; the code works
  once (a wrong verifier burns it). `OAuthRedirect.parse` reads the custom-scheme form (`com.todopia.app:/oauth`, dev)
  only and refuses a URI with an authority, a space or a malformed escape (as Java's `URI`); the production https form
  (`https://todopia.app/api/auth/oauth/native`) is recognised and rewritten by the account feature, as Android's
  `NativeRedirect` does. Query values are form-decoded (`+` is a space) and the first value of a key wins.
- Query and path parts are percent-encoded to RFC 3986's unreserved set (`Wire.escape`), so a `+` or `&` in a search
  survives (Go decodes a bare `+` as a space).
- `RateLimited.retryAfterSeconds` is nil when the header is missing, an HTTP date or out of `Int` range.
- `PhotosAPI` reads the token per call through an `async` closure (it may hop to the main actor); without a usable one it
  sends nothing (`.unauthenticated`). Its failures are the web's `PhotoError` table (400 / 403 bad request, 401, 429 with
  `Retry-After`, 502 upstream, 503 `not_configured` or unavailable with `Retry-After`, anything else unavailable; a 2xx it
  cannot read is `.upstream`).
- `SessionStore` methods are synchronous and may block (the Keychain): call them off the main actor or keep a cache.
  `load` / `save` / `clear` throw on a store failure, so a Keychain error is never mistaken for "signed out".
- `URLSessionTransport` owns its `URLSession` (a delegate that refuses redirects) and invalidates it on deinit: keep one
  per process. Timeouts: 30 s idle, 60 s per request; `waitsForConnectivity` off, so offline fails at once (`.network`).

## Tests

`cd apps/ios/TodopiaKit && swift test --filter TPAuthTests` (host, seconds). `LocalHTTPServer` (Network.framework on
127.0.0.1, one connection per reply) stands in for MockWebServer: the API tests run the real `URLSessionTransport`
and assert what reaches the wire. `FakeTransport` hangs (cancellation) or fails. The PKCE vector is RFC 7636 Appendix B.
