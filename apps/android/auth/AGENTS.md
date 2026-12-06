# :auth

**What:** The account HTTP API for a native client (JSON over OkHttp), PKCE, the OAuth redirect parser, the session
token model and the client-side input rules; the client of the server's Unsplash cover proxy (`PhotosApi`), the
module's one other JSON API with the session's bearer. The bearer token is a session of the server's `session` table (ADR 0044).

**Layer:** 2 (apps/android/layering.gradle.kts).
**May import:** :core, OkHttp, kotlinx.serialization, coroutines.
**Must not import:** :sync, :ui and above, any android.* class.
**Ports:** web/src/lib/auth/client.ts, server/internal/api/authapi; web/src/lib/sync/photos.ts,
server/internal/api/coverapi.

| File | Mirrors |
|---|---|
| `AuthApi.kt` | `createAuthClient` of web/src/lib/auth/client.ts; routes of server/internal/api/authapi/authapi.go |
| `AuthError.kt`, `AuthResult.kt` | `AuthErrorCode`, `Result<T>` of the web client; the code table `errorCodes` of authapi.go |
| `Models.kt` | `Me` (`meJSON` of authapi.go; `storage_quota` snake_case, `workspaceId` camelCase); `SessionStore` is implemented in `:app` |
| `OAuthRedirect.kt` | the redirect of `oauthCallback` / `nativeTarget` in authapi/oauth.go (`?code=` or `?error=`) |
| `Pkce.kt` | `DecodeChallenge`, `verifierOK` of server/internal/identity/session/handoff.go (RFC 7636 S256) |
| `AuthInput.kt` | the web's field rules (`type=email`, `minlength=10`, `normalizeCode` of web/src/lib/widgets/code.ts), `password.Check` |
| `PhotosApi.kt` | `createPhotosClient` of web/src/lib/sync/photos.ts (`Photos`, `Photo`, `PhotoError`, `PhotoResult`); `GET /api/covers/unsplash/search`, `POST /api/covers/unsplash/use` of coverapi.go |
| `AuthMessages.kt` | `messageFor` of web/src/lib/commands/messages.ts and notice-messages.ts |

## Invariants

- See apps/android/AGENTS.md (main-thread store, commands only, the UI never waits on the network).
- **Never cookies:** `AuthApi` copies the given client with `CookieJar.NO_COOKIES`; a `Set-Cookie` is dropped.
- **Never an `Origin` header** (the native header stands in for the server's Origin check).
- **Always `X-TP-Client: native`** (exactly that value: it makes the server answer `Me` + `token` and skip the Origin
  check); authenticated calls add `Authorization: Bearer <token>`.
- **Never throws** for an HTTP or a network error: `AuthResult.Failure`. Only a cancelled coroutine throws.
- Tokens, PKCE verifiers and OAuth codes never appear in `toString()` (logs).
- No redirects are followed (the API never redirects; a bearer must not travel to another URL).

## Non-obvious facts

- `PhotosApi` takes the token as a function (the session's current one, read per call); without one it sends nothing
  (`UNAUTHENTICATED`). Its failures are the web's `PhotoError` table (400 / 403 bad request, 503 `not_configured` or
  unavailable, a 2xx it cannot read is `UPSTREAM`). It shares `Call.await` with `AuthApi`.

- The server refuses unknown JSON fields in request bodies (`decode` with `DisallowUnknownFields`): send exactly the
  documented fields. Responses may carry new fields: they are ignored.
- A 401 of an authenticated call is `Unauthenticated` (a lost session: the app signs out locally, ADR 0003), except
  `changePassword`'s wrong current password, which is `401 invalid_credentials` and stays `InvalidCredentials`.
  `signOut` answering `Unauthenticated` means the session was already gone.
- `signUp` and `requestReset` answer `202 {}`; the session comes from `verifySignUp` / `confirmReset`
  (`confirmReset` ends every other session of the user). The sign-up / reset / deletion codes: 6 digits, 15 minutes,
  5 wrong attempts burn the code (ADR 0003).
- Native OAuth: `Pkce.generate()` -> open `oauthStartUrl(provider, challenge)` in a Custom Tab -> the redirect
  `com.todopia.app:/oauth?code=` (or `?error=`) -> `OAuthRedirect.parse` -> `exchangeOAuth(code, verifier)`
  within 60 s. The code works once (a wrong verifier burns it). The server turns native OAuth off when
  `TP_NATIVE_REDIRECT_URI` is empty (`oauthStartUrl` then answers `400 invalid_request` in the tab). If the flow
  cookie is lost the tab lands on the web's `/app/signin?error=oauth_failed` instead of the app. The app should
  accept a redirect only while it has a pending verifier. Linking a provider is not offered natively.
- `RateLimited.retryAfterSeconds` is null when the header is missing or an HTTP date.
- `AuthError.isRetryable`: `Network`, `Unavailable`, `MailFailed`, `RateLimited`, 5xx `Server`.
- `method_not_allowed` (a router answer) is `Unknown("method_not_allowed")`.
- A 2xx the client cannot read (bad JSON, a sign-in without a token) is `Unavailable`, as on the web.
- `SessionStore` methods are plain and may block on disk; call them off the main thread or keep a cache.
- KDoc must not contain `/*` (a nested comment in Kotlin): write `/api/auth/...`.

## Tests

JVM only: `./gradlew :auth:test`. MockWebServer (`mockwebserver3`) covers every endpoint's method, path, headers
(native present, bearer on authenticated calls, no Origin, no Cookie), bodies, decoding and error mapping.
The PKCE vector is RFC 7636 Appendix B.
