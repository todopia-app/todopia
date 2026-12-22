# M1b — Identity Design

- **Status:** implemented (M1b done). As-built deviations: [plan](../plans/2026-11-12-m1b-identity.md#as-built-deviations).
- **Parent:** [foundation design](2026-11-11-foundation-design.md) §2.5 (accounts), §4.1 (block 2
  `identity`), §5.1 (server-only tables), §10.2 (auth). This document details and implements
  them. It also closes the M1b item of [ADR 0002](../adr/0002-open-sync-risks.md) (WebSocket
  session revocation).
- **Milestone split:** M1a sync engine (done) → **M1b identity** (this) → M1c commands,
  undo/redo, first UI.
- **Development is local-only.** No production deploy in M1b; Resend and real OAuth apps are
  wired but stay off until their keys are configured.

---

## 1. Goal and scope

**Goal:** a person can create an account and sign in with email + password, Google, GitHub or
LinkedIn; every account has a proven email address; the personal workspace with its Inbox is
created on the first sign-in; sessions can be revoked, and revocation also closes live sync
sockets.

**In scope:**

- Email + password sign-up confirmed by a **6-digit code** sent by email; sign-in; password
  reset by code.
- OAuth sign-in and account linking: Google (OIDC), GitHub (OAuth2), LinkedIn (OIDC).
- Account management endpoints: change password, sign out, sign out everywhere, link/unlink a
  provider, delete account (confirmed by code).
- `platform/mail` (log sender for dev, Resend for later) and `platform/ratelimit`.
- WebSocket revocation: revoked sessions' sockets close with code `4401`.
- Web: `lib/auth` API client, `lib/model` account controller, `features/auth` screens
  (sign in, sign up, code, reset), app start-up that renders from cache without awaiting the
  network.

**Out of scope (seams only):**

- In-app sign-out button and account settings UI → **M1c**, as commands (invariant 2).
- Changing the account email; 2FA; bearer tokens for native apps (the `session` table is the
  seam); deleting R2 attachments with the account (**M5**, when attachments exist).
- Real OAuth app registration and Resend account: done by the user when wanted; the code reads
  the keys from the environment.

---

## 2. Flows

All flows run in one database transaction each, except where an email is sent: the email is
sent after the transaction that issued the code commits. If sending fails, the issued token is
deleted, the per-email code budget (§3.4) is refunded, and the request answers
`503 mail_failed`, so an immediate retry works. Every response for an unknown email looks the
same as for a known one (no account enumeration); the "already exists" notice of §2.1 and the
"no account" notice of §2.3 go through the same send path, budget and burned-code cap, so
timing, failures and rate limits look identical too. Each notice also issues a token whose code
is never mailed, so a later wrong-code verify answers `invalid_code` either way (a missing
token would answer `code_expired` and reveal the account).

### 2.1 Sign-up (email + password)

1. `POST /api/auth/signup {email, password}`. Validate the email (syntax, ≤ 254 chars) and the
   password (§3.3). Hash the password.
2. Upsert `email_token` (`purpose = signup`, new code, `pending_password_hash` = the hash).
   If no `app_user` has this email, email the code. If the email is taken, email an "account
   already exists — sign in or reset your password" notice instead, without the code (a
   guessed code answers `account_exists`, step 3). Same response in both cases: `202 {}`.
3. `POST /api/auth/signup/verify {email, code}`. On a valid code: create `app_user` (with
   `password_hash`), call `planner/workspace.CreatePersonal`, delete the token, create a
   session, set the cookie, return `200 Me` (§5.2). If `app_user` already exists by then (a
   race with another sign-up or OAuth), return `409 account_exists`.

No account exists before the code is confirmed, so an unproven address never gets a session.

### 2.2 Sign-in

`POST /api/auth/signin {email, password}` → `200 Me` + cookie, or `401 invalid_credentials`.
An unknown email and an account without a password both run one argon2id verification
against a fixed dummy hash, so timing does not reveal which case it was.

### 2.3 Password reset

1. `POST /api/auth/reset {email}` → `202 {}`. Upsert `email_token` (`purpose = reset`). If an
   account exists, email the code; otherwise email a notice without it (subject `Reset your
   todopia password`: no todopia account uses this address; sign up with it, or reset
   the address that has an account). A code for an unknown email can only answer
   `code_expired` (step 2 finds no user).
2. `POST /api/auth/reset/confirm {email, code, password}`: set `password_hash`, delete **all**
   the user's sessions (and close their sockets, §4.4), create a new session, return `200 Me`.

Reset also lets an OAuth-only account add a password: proving the email is enough.

### 2.4 OAuth

1. `GET /api/auth/oauth/{provider}/start?intent=signin|link` → `302` to the provider. Sets the
   cookie `tp_oauth` (HttpOnly, SameSite=Lax, Path=`/api/auth/oauth`, Max-Age 600, `Secure` in
   prod) holding `state`, PKCE `code_verifier`, OIDC `nonce`, `intent`, and for `link` the
   current `user_id`. `intent=link` requires a session (`401` otherwise).
2. `GET /api/auth/oauth/{provider}/callback?code&state`: the cookie must exist, be for this
   provider and match `state` (constant-time); it is cleared on every outcome. Exchange the
   code (PKCE). Get the provider subject and a **verified** email:
   - Google, LinkedIn: verify the ID token with `go-oidc` (issuer, audience, expiry, `nonce`);
     require `email_verified = true`.
   - GitHub: `GET /user` (subject = numeric `id`) and `GET /user/emails`; use the primary email
     with `verified = true`.
   - No verified email → fail with `oauth_email_unverified`.
3. Resolve, in one transaction:
   - **signin:** identity `(provider, subject)` exists → its user. Else an `app_user` with the
     verified email exists → link the identity to it. Else create `app_user` (no password) +
     personal workspace + identity.
   - **link:** the session user must equal the cookie's `user_id`. Identity belongs to that
     user → no-op; to another user → `oauth_identity_taken`; free → insert.
4. Success → session cookie (signin) and `302 /app`. Failure → `302 /app/signin?error=<code>`
   (`oauth_failed`, `oauth_email_unverified`, `oauth_identity_taken`, `oauth_cancelled` when the
   provider returns `error=access_denied`). For `link`, success and failure redirect to `/app`
   with `?linked=<provider>` or `?error=<code>`.

Scopes: Google `openid email`; LinkedIn `openid email profile`; GitHub `read:user user:email`.
A provider is enabled only when both its `TP_<PROVIDER>_CLIENT_ID` and
`TP_<PROVIDER>_CLIENT_SECRET` are set; disabled providers answer `404`.

### 2.5 Account management (all require a session)

| Endpoint | Effect |
|---|---|
| `POST /api/auth/signout` | Delete the current session, clear the cookie, close its sockets. `204`. |
| `POST /api/auth/signout-all` | Delete every session of the user, clear the cookie, close all sockets. `204`. |
| `POST /api/auth/password {current, password}` | Requires an existing password (`409 no_password` otherwise: use reset) and a correct `current` (`401 invalid_credentials`). Sets the hash, deletes every **other** session and closes their sockets. `204`. |
| `DELETE /api/auth/identities/{provider}` | Unlink. Refused with `409 last_method` if it would leave the account with no password and no identity. `204`. |
| `POST /api/auth/delete` | Email a code (`purpose = delete`). `202`. |
| `POST /api/auth/delete/confirm {code}` | Delete the account (§2.6), clear the cookie. `204`. |

Linking is the OAuth flow with `intent=link` (§2.4).

### 2.6 Account deletion

In one transaction: lock every workspace the user owns (`SELECT … FOR UPDATE`, the same lock
sync apply takes, so no push interleaves), then delete in dependency order: `changes`,
`applied_mutation`, `task`, `list`, `member`, `workspace` for those workspaces; then
`oauth_identity`, `email_token` (by email), `session`, `app_user`. After commit, close all the
user's sockets. Until sharing exists every workspace has exactly one member, its owner; when
sharing arrives, deletion must transfer or leave shared workspaces (noted in
`identity/AGENTS.md`).

---

## 3. Server data model and rules

### 3.1 Migration `00007_identity_auth.sql`

```sql
ALTER TABLE app_user ADD COLUMN password_hash text; -- NULL: no password (OAuth-only)

CREATE TABLE oauth_identity (
    provider   text        NOT NULL CHECK (provider IN ('google', 'github', 'linkedin')),
    subject    text        NOT NULL,
    user_id    uuid        NOT NULL REFERENCES app_user (id),
    email      citext      NOT NULL, -- verified email at link time; informational
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (provider, subject)
);
CREATE INDEX oauth_identity_user_idx ON oauth_identity (user_id);

CREATE TABLE email_token (
    email                 citext      NOT NULL,
    purpose               text        NOT NULL CHECK (purpose IN ('signup', 'reset', 'delete')),
    code_hash             bytea       NOT NULL, -- sha256(salt || code)
    salt                  bytea       NOT NULL, -- 16 random bytes
    attempts              int         NOT NULL DEFAULT 0,
    sent_at               timestamptz NOT NULL,
    expires_at            timestamptz NOT NULL,
    pending_password_hash text,                 -- signup only
    PRIMARY KEY (email, purpose)
);
CREATE INDEX email_token_expires_idx ON email_token (expires_at);
```

All three are server-only (never synced). `worker prune` also deletes expired `email_token`
rows and expired sessions.

### 3.2 Codes

- 6 decimal digits from `crypto/rand`, uniform (`000000`–`999999`), shown as `123 456` in
  emails, accepted with or without the space.
- Lifetime **15 minutes**; **5** wrong attempts burn the token (deleted); a new request
  replaces the previous code (upsert on `(email, purpose)`).
- Comparison: recompute `sha256(salt || code)` and compare with `subtle.ConstantTimeCompare`.
- Errors: `400 invalid_code` (wrong code, attempts left) and `400 code_expired` (missing,
  expired or burned — the client offers "send a new code").
- Burned codes per email and purpose are limited to **3 per day on average** (§3.4: a token
  bucket of 3 that gets one burn back every 8 h, so up to 6 can burn within one 24 h window,
  then one every 8 h); while it is empty, new codes for that purpose are refused. A slow brute
  force is bounded to about 15 guesses a day in the long run.

### 3.3 Passwords

- argon2id, `m = 19 MiB, t = 2, p = 1`, 16-byte salt, 32-byte key, stored in PHC string
  format (`$argon2id$v=19$m=19456,t=2,p=1$…`), so parameters can be raised later; a
  successful sign-in with outdated parameters rehashes.
- Length 10–128 characters (counted in runes); no composition rules. `400 weak_password`
  otherwise.
- At most **4** hash/verify operations run concurrently (a semaphore); more wait, so a burst
  cannot exhaust the 4 GB host.

### 3.4 Rate limits (`platform/ratelimit`, in-memory token buckets)

| Key | Limit |
|---|---|
| sign-in, per IP | 10 / min |
| sign-in failures, per email | 5 / 15 min |
| sign-up, reset, delete requests, per IP | 5 / min |
| code emails, per email | 1 / min and 5 / hour |
| code verification, per IP | 20 / min |
| burned codes, per email and purpose | 3 / 24 h (checked before a code or notice is issued; one burn ages out every 8 h) |

Exceeded → `429 rate_limited` with `Retry-After`. The client IP is the TCP peer, or the last
`X-Forwarded-For` entry only when the peer is `127.0.0.1`/`::1` (Caddy). IPv6 clients share one bucket
per /64 (one host usually owns the whole prefix). In-memory buckets
are correct for the single instance; a second instance is already an ADR 0002 risk.
Buckets idle for an hour and full again are dropped.

### 3.5 Request hygiene

- Every non-GET `/api/auth/*` request must carry an `Origin` equal to the configured public
  origin (same check as the WS upgrade); `403 forbidden_origin` otherwise.
- Bodies are JSON, ≤ 4 KB.
- Error body is always `{"error": "<code>"}`; codes are listed in §5.2.
- Passwords, codes, tokens and full emails never reach logs (emails are logged as a hash
  prefix).

---

## 4. Server components

### 4.1 Packages (each registered in `layering.Blocks`; each has an `AGENTS.md`)

| Package | Layer | Responsibility |
|---|---|---|
| `platform/mail` | 1 | `Sender` interface `Send(ctx, Message) error`; `Message{To, Subject, Text, HTML}`. Implementations: `logsender` (writes the message to slog; if `TP_MAIL_CAPTURE_FILE` is set, also appends it as one JSON line — used by e2e) and `resend` (Resend HTTP API, 10 s timeout). |
| `platform/ratelimit` | 1 | Keyed token buckets on an injected clock (§3.4). |
| `identity/password` | 2 | Hash, verify, needs-rehash, length policy, concurrency semaphore. |
| `identity/emailcode` | 2 | Issue (upsert, returns the plaintext code once), verify (attempts, expiry, constant time), consume. |
| `identity/oauth` | 2 | `Provider` interface: `AuthURL(state, verifier, nonce) string`, `Exchange(ctx, code, verifier, nonce) (Claims, error)` with `Claims{Subject, Email string}` (verified only). Implementations `google`, `github`, `linkedin`; endpoints injectable for the fake provider in tests. |
| `identity/account` | 2 | The flows of §2 as methods on `Service`. Owns transactions. After each committed revocation it calls an injected `Sockets` interface (`CloseSessions`, `CloseSession`), wired to the hub by `cmd/server`. Takes a `CreateWorkspace func(ctx, pgx.Tx, userID) (uuid.UUID, error)` dependency, wired to the sync engine's `CreatePersonalWorkspaceTx` (the workspace, member, Inbox and its first change are written in the account's transaction), because identity must not import planner or sync. |
| `identity/session` | 2 | Existing. Adds `RevokeAll(ctx, tx, userID, keep []byte)`; the middleware also puts the session's token hash in the context (`session.FromContext → {UserID, TokenHash}`). |
| `api/authapi` | 6 | HTTP handlers of §2, rate limits, origin check, cookie handling. |

`account` uses `session`, `password`, `emailcode`, `oauth`, `platform/mail`. Email copy lives in
`account` as plain Go templates (text + minimal HTML), English only.

### 4.2 Configuration (env, parsed in `platform/config`)

`TP_PUBLIC_ORIGIN` (existing; dev `http://localhost:5173`; used for OAuth redirect URIs and
the origin check), `TP_MAIL_FROM`, `TP_RESEND_API_KEY` (empty → log sender), `TP_MAIL_CAPTURE_FILE`,
`TP_{GOOGLE,GITHUB,LINKEDIN}_CLIENT_{ID,SECRET}`. With `TP_ENV=prod`, a missing
`TP_RESEND_API_KEY` or `TP_MAIL_FROM` fails start-up. Redirect URI:
`{TP_PUBLIC_ORIGIN}/api/auth/oauth/{provider}/callback`.

### 4.3 Wiring

`cmd/server` builds `account.Service` and passes it, the rate limiter and the hub to
`authapi.Register`. `/api/auth/*` is mounted behind the existing session middleware.

### 4.4 Socket revocation

- The hub gains a connection registry: `Register(userID, tokenHash) (revoked <-chan struct{}, unregister func())`,
  called by `syncapi` right after the WebSocket upgrade, before `Hello`. After registering,
  `syncapi` re-checks that the session row still exists; if not, it closes at once. A
  revocation commits first and closes sockets second, so a socket registered in between is
  caught by the re-check.
- `CloseSessions(userID, keep []byte) int` closes every registered connection of the user
  except those whose `TokenHash` equals `keep` (nil keeps none); `CloseSession(tokenHash) int`
  closes one session's connections. `syncapi` closes such a socket with status `4401` reason
  `"unauthenticated"`. Both return the count (tests).
- Client: the transport treats close code `4401` exactly like HTTP 401 — `onAuthError`, no
  reconnect.
- Single instance only (in-process). The ADR 0002 entry for revocation is marked done; the
  second-instance entry gains "revocation needs cross-instance fan-out".

---

## 5. HTTP API

### 5.1 Endpoints

| Method + path | Session | Body → response |
|---|---|---|
| `GET /api/auth/me` | required | → `200 Me` |
| `GET /api/auth/providers` | — | → `200 {"providers": ["google", …], "trial": bool}` (enabled only; `trial`: billing is on, a new account starts with the cloud's trial, 2026-12-22) |
| `POST /api/auth/signup` | — | `{email, password}` → `202 {}` |
| `POST /api/auth/signup/verify` | — | `{email, code}` → `200 Me` + cookie |
| `POST /api/auth/signin` | — | `{email, password}` → `200 Me` + cookie |
| `POST /api/auth/reset` | — | `{email}` → `202 {}` |
| `POST /api/auth/reset/confirm` | — | `{email, code, password}` → `200 Me` + cookie |
| `GET /api/auth/oauth/{provider}/start` | link only | → `302` |
| `GET /api/auth/oauth/{provider}/callback` | link only | → `302` |
| `POST /api/auth/signout` | required | → `204` |
| `POST /api/auth/signout-all` | required | → `204` |
| `POST /api/auth/password` | required | `{current, password}` → `204` |
| `DELETE /api/auth/identities/{provider}` | required | → `204` |
| `POST /api/auth/delete` | required | → `202 {}` |
| `POST /api/auth/delete/confirm` | required | `{code}` → `204` |

### 5.2 Shapes and error codes

`Me = {"user": {"id", "email", "hasPassword": bool, "providers": ["github", …]}, "workspaceId"}`
(the personal workspace).

Error codes: `invalid_request` (400), `invalid_email` (400), `weak_password` (400),
`invalid_code` (400), `code_expired` (400), `invalid_credentials` (401), `unauthenticated`
(401), `forbidden_origin` (403), `not_found` (404: unknown or disabled provider, unknown path under `/api/auth/`), `method_not_allowed` (405, with `Allow`), `account_exists` (409), `no_password` (409), `last_method`
(409), `rate_limited` (429), `mail_failed` (503, the email could not be sent; see §2), `unavailable` (503). OAuth redirect errors: §2.4.

---

## 6. Web client

### 6.1 Layers (added to `scripts/layers.mjs` and each layer's `AGENTS.md`)

- **`lib/auth`** (layer 2, imports `core` only): typed `fetch` client for §5 —
  `me()`, `providers()`, `signUp`, `verifySignUp`, `signIn`, `requestReset`, `confirmReset`,
  `signOut`, `signOutAll`, `changePassword`, `unlink`, `requestDelete`, `confirmDelete`, and
  `oauthStartUrl(provider, intent)`. Returns `Result<T, AuthError>`; never throws on HTTP
  errors.
- **`lib/model/account.svelte.ts`** (layer 3): the account controller. State
  `{status: "loading" | "signedOut" | "signedIn", account?: {userId, workspaceId, email}}`.
  - `start()`: read `tp.account` from `localStorage`. If present → `signedIn` immediately
    (the app renders from IndexedDB with no round trip) and refresh `me()` in the background.
    If absent → `me()`: `200` → cache and `signedIn`; `401` → `signedOut`; network failure (or
    no answer within 10 s: the request is aborted) → `signedOut` with an "offline" note (there
    is nothing local to show). If `tp.signOutPending` is set, first finish the local part if
    `tp.account` is still there (the tab closed mid-sign-out: wipe, clear `tp.account`), then
    repeat that sign-out (5 s cap) and go `signedOut` without `me()` or the cache; on failure
    the marker stays.
  - `signedIn(me)`: if the cached `userId` differs from `me.user.id`, wipe local data first;
    then cache `tp.account`.
  - `signOut()` / `signOutAll()`: start the API call (not awaited), then at once stop the sync
    engine, delete the IndexedDB database (`sync` export `deleteLocalData()`), clear
    `tp.account`, `signedOut`; then wait for the API at most 5 s (the request is aborted at
    the cap). A stalled network never keeps local data on screen after a sign-out. Any new
    sign-in first awaits `beforeSignIn()`: `settled()` (the pending sign-outs), so a late
    sign-out response cannot delete the new session's cookie. `tp.signOutPending`
    (`localStorage`) is written before the sign-out call and removed when the server answers,
    so a sign-out that never reached the server is retried: by `beforeSignIn()` (with the old
    cookie, 5 s cap, before the new sign-in) and otherwise by the next `start()`. A successful
    sign-in replaces the cookie, so the marker must not outlive it: `signedIn` drops it, and
    before the OAuth redirect (which leaves the page before `signedIn` could run) it is dropped
    after the retry attempt either way. Limit: if the server is unreachable then, the old
    session may survive server-side until it expires.
  - Other tabs: a `storage` event that removes `tp.account` or sets it to another user stops
    the engine and shows the sign-in in every other signed-in tab (no wipe: the tab that
    signed out or in owns it).
  - `tp.dataOwner` (`localStorage`) names the user whose data is in IndexedDB (or `unknown`
    after a failed wipe). It survives `authLost()`; any sign-in or cached start whose user
    differs from it wipes first.
  - `authLost()`: called by the engine's `onAuthError` (HTTP 401 or socket 4401): stop the
    engine, clear `tp.account`, `signedOut`. Local data stays until a different user signs
    in or the user signs out.
  - `pendingChanges()`: the outbox length, for the M1c sign-out confirmation.
- **`features/auth`** (layer 6): screens Sign in, Sign up, Code, Reset (request; code + new
  password), provider buttons from `providers()`, error messages for every code of §5.2 and
  the OAuth `?error=`. Keyboard-first: autofocus, Enter submits, the code field accepts a
  paste of `123456` or `123 456`, "Send a new code" after 60 s. Minimal styling on `ui`
  tokens; visual design is M1c.
- **`app`**: renders `features/auth` when `signedOut`, the app shell when `signedIn`, and
  creates the sync engine with the cached `workspaceId`.

### 6.2 Routes

`/app/signin`, `/app/signup`, `/app/reset` (screen state for the code step is in memory; codes
need no deep links). `/app` while `signedOut` shows sign-in; the auth routes while `signedIn`
redirect to `/app`.

---

## 7. Testing and budgets

### 7.1 Tests

- **Go unit:** password (round trip, PHC parsing, rehash detection, rune length limits);
  emailcode (format, uniformity smoke, expiry, attempts, constant-time path); ratelimit
  (buckets on a fake clock, idle eviction); GitHub verified-primary-email selection; OIDC
  claim checks (`email_verified` false, wrong `nonce`, wrong audience); client-IP extraction.
- **Go integration (real Postgres, `-tags=integration`):** every flow of §2 —
  - sign-up creates nothing before verify; taken email gives the identical `202` and sends the
    notice; a verify race returns `account_exists`; a wrong-code verify answers identically for
    a free and a taken email (sign-up) and a known and an unknown one (reset); an unknown
    email's reset sends the notice, and a mail failure is `mail_failed` for both;
  - the fourth burned code per email and purpose in 24 h is refused with `rate_limited`;
  - sign-in timing path for unknown email runs a verification (counted via a test hook);
  - reset deletes all sessions; password change deletes others and keeps the current one;
  - OAuth resolution by identity, by email (link), and new account; `link` into a foreign
    identity → `oauth_identity_taken`; `last_method` on unlink;
  - deletion removes every row of §2.6 and leaves other users untouched; every table with a
    `workspace_id`, `user_id` or `owner_id` column (found in `information_schema`) is empty of
    the deleted account;
  - rate limits return `429` with `Retry-After`; origin check returns `403`;
  - `hub.CloseSessions` closes exactly the revoked sockets with `4401`.
  OAuth runs against a **fake provider** on `httptest`: JWKS (providers use static endpoints, no discovery), signed ID
  tokens, a GitHub-shaped `/user` + `/user/emails`; cases: unverified email, bad state,
  missing cookie, wrong nonce, replayed code, `error=access_denied`.
- **Vitest:** `lib/auth` result mapping; account controller (cache start without network,
  401 → signedOut, user switch wipes, `authLost`); transport maps close `4401` to
  `onAuthError`.
- **Playwright e2e against the real Go server** (new global setup starting Postgres-backed
  server with `TP_MAIL_CAPTURE_FILE`): sign up → read the code from the capture file → app →
  reload renders without `GET /api/auth/me` blocking → sign out (IndexedDB gone) → sign in →
  reset by code → sign in with the new password.

### 7.2 Budgets

Foundation §12.1 still holds. Warm start ≤ 500 ms is preserved because a cached account
starts without a network request. The auth screens count toward the 150 KB shell budget.

---

## 8. Local development

- `make dev` unchanged; codes appear in the server log as `mail sent` with the code in the
  text body (log sender only — Resend never logs bodies).
- OAuth buttons appear only for providers configured in `server/.env.local`. To try a real
  provider, register an app with redirect URI
  `http://localhost:5173/api/auth/oauth/{provider}/callback`; steps go into
  `identity/AGENTS.md`.
- `worker dev-session` stays for scripts and the sync e2e test.

---

## 9. Definition of done

- Every flow of §2 implemented and covered as in §7.1; `make check` green.
- New packages in `layering.Blocks` / `scripts/layers.mjs`; `AGENTS.md` for `identity` (and
  sub-packages), `platform/mail`, `platform/ratelimit`, `api/authapi`, `lib/auth`,
  `features/auth`, `model`, `app` updated.
- ADR 0002: revocation item marked done; second-instance item mentions revocation fan-out.
- Root `AGENTS.md` status updated.
