# ADR 0044 — Native sessions: bearer tokens and an OAuth handoff

- **Status:** Accepted by the agent, 2026-11-22 (the owner delegated the night's decisions); for the owner to
  confirm. Builds the seam of the [foundation design](../specs/2026-11-11-foundation-design.md) §10.2 ("native clients
  later get bearer tokens from the same session table"); leaves [ADR 0003](0003-identity-codes-and-local-sign-out.md)
  unchanged.
- **Context:** [Android spec](../specs/2026-11-22-android-design.md) §6.

## Context

Today the only credential is the `tp_session` cookie, and the browser-only defences around it (the exact `Origin`
check on `/api/auth/*` and three other routes, `SameSite=Lax`) assume a browser. A native client has no ambient
cookies to defend and cannot receive a cookie from an OAuth flow that runs in the system browser.

## Decision

1. **A bearer is a session.** `identity/session.Middleware` reads `Authorization: Bearer <token>` before the cookie.
   The token is the same 32-byte random session token, hashed into the same `session` table, with the same sliding
   90-day expiry, hub registration, revocation (close 4401) and push cascade. When the header is present it is
   authoritative: a bad bearer is unauthenticated, with no fallback to a cookie. No cookie is set for a bearer.
2. **Tokens are minted only by flows that present a credential** — sign-in, sign-up verify, reset confirm, and the
   OAuth exchange — and only when the request says `X-TP-Client: native`; then the response is `Me` plus `"token"`
   and no cookie. A cookie session can never mint a token (an XSS bug cannot steal a long-lived bearer).
3. **`X-TP-Client: native` stands in for the Origin check.** A cross-site page cannot send a custom header without a
   CORS preflight, and the server answers none; a bearer is never sent ambiently. So the four Origin-guarded surfaces
   accept a request that carries the header (for `/api/auth/*`) or is bearer-authenticated (push, covers,
   attachments). Browser requests are checked exactly as before.
4. **OAuth hands off with PKCE.** The provider still redirects to the existing HTTPS callback. A native start carries
   the app's S256 challenge in the (existing) flow cookie and asks the provider for its account chooser
   (`prompt=select_account` on Google and GitHub; LinkedIn does not document it), so a flow started by someone else
   with their own challenge never completes silently; the native callback stores a single-use handoff
   (`auth_handoff`: code hash, user, challenge, 60 s) and redirects to the configured `TP_NATIVE_REDIRECT_URI` with the
   code. `POST /api/auth/oauth/exchange {code, verifier}` consumes it, checks the verifier in constant time, and mints
   the token. The redirect target is configuration, never taken from the request; empty turns native OAuth off.
   **In production it is an https verified Android App Link on the public origin**
   (`https://todopia.app/api/auth/oauth/native`, enforced at start-up), never a custom scheme: any app can register
   `com.todopia.app:` and catch the code (RFC 8252 §8.1). The server serves `/.well-known/assetlinks.json` from
   `TP_ANDROID_APP_LINKS` (package and certificate fingerprints) and, at the target path, a static script-free page
   ("Return to the todopia app") for a browser the link did not leave; the code there is useless without the
   verifier. A custom scheme is allowed in development only. Linking a provider from a native client is not offered.

## Consequences

- No change to the web's requests or responses; no change to `proto/`.
- A stolen bearer is as powerful as a stolen cookie and is revoked the same way (sign out everywhere, password
  change, reset). The app stores it in its private storage, excluded from backups.
- One migration (`auth_handoff`), pruned by `worker prune` and deleted with the account
  (`TestConfirmDeleteLeavesNoRowsInAnyTable` covers it).
- Production native OAuth needs the release signing certificate's SHA-256 fingerprint in `TP_ANDROID_APP_LINKS` and
  the app's verified intent filter for `https://todopia.app/api/auth/oauth/native`; until the link verifies, the
  sign-in ends on the static page and the app must use email sign-in.
- The native header never exempts a cookie session from the Origin check: it counts only on a request without a
  `tp_session` cookie. A request with a `Bearer` header is non-ambient whatever its token, so a revoked bearer gets
  `401`, never `403`; any other `Authorization` scheme is ignored.
