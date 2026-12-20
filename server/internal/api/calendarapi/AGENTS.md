# api/calendarapi

- **What:** the HTTP surface of external calendars (spec `docs/specs/2026-11-27-external-calendars-design.md` §6.6,
  ADR 0045): `GET /api/calendars/google/connect?ws=` (302 to Google's consent), `GET /api/calendars/google/callback`
  (302 to `/app/#calendars=<result>`), `POST /api/calendars/google/notify` (Google's push, always 200),
  `POST /api/calendars/icloud?ws=` (body `{"email","password"}`; `calendarapi.user.icloud`, 10 an hour),
  `POST /api/calendars/link?ws=` and `PUT /api/calendars/accounts/{id}/link?ws=` (body `{"url"}`: 204, else 422 with the
  connect's `Result` as the code; a link, ADR 0084), `POST /api/calendars/accounts/{id}/refresh?ws=` (204) and `DELETE /api/calendars/accounts/{id}?ws=` (204).
  `Register(mux, Deps{Connect, Jobs, Engine, DB, Now, Limits, PublicOrigin, Log})` (`DB` and `Now`, `time.Now` when
  nil: the connect's write gate); `router.New` mounts it when
  `Deps.Calendars` is set (`cmd/server` always does). The switches of a calendar (`hidden`, `color`) are not routes:
  they are mutations through the sync engine (invariant 3). `connect-ticket` (Android) waits for the Android plan.
- **Layer:** 6 (api).
- **May import:** `calendars/connect` (its `Result` values and `ErrNotFound`), `calendars/syncer` (`ErrGone`),
  `api/billingapi` (the write gate), `platform/db/q` (its queries), `identity/session`, `platform/ratelimit`. `Connector` (`*connect.Service`), `Jobs` (`*syncer.Loop`) and `Members`
  (`*engine.Engine`) are interfaces. Tests also import `api/router`, `calendars/google` and its `googletest`, the
  engine and `platform/db/*`: every route runs against the real connect flow and loop over a fake Google.
- **Must not import:** nothing imports it except `api/router` and `cmd/server`. No SQL and no business rules.
- **Invariants:**
  - **Calendars off** (`Connect` or `Jobs` nil: no `TP_CALENDAR_TOKEN_KEY`; Google's connect also without its OAuth client; `cmd/server`
    never passes a typed nil): every route but the push answers `503 calendars_off`.
  - Chain of connect, refresh and disconnect: `Cache-Control: no-store` first, `session.Require` (401), off → 503,
    for POST / DELETE `Origin == Deps.PublicOrigin` exactly (a missing Origin too) → `403 forbidden_origin` unless
    the request carries `Authorization: Bearer` (`session.HasBearer`, ADR 0044), then the limit and `?ws=`
    (`400 bad_workspace`, `403 forbidden` by `Members.IsMember`), then `{id}` (no UUID → `404 not_found`). The connect
    then passes the write gate (`billingapi.Writable`: a workspace without access → `402 payment_required` before
    anything is stored, a failing read → `500 connect_failed`; billing spec §5.3, `TestConnectNoAccess402`); refresh,
    disconnect and the callback stay open (the loop pauses the jobs instead).
  - **Callback:** no `session.Require` and no Origin (Google's redirect); a browser without a session is sent to
    `#calendars=expired` before any lookup; else `Connector.Finish(sessionUser, state, code, error)` (`error_subtype=admin_policy_enforced`
    counts as `admin_policy_enforced`: Google may name an admin's block only there) and its `Result` in the fragment (`connected`, `denied`, `admin_blocked`, `scope_missing`, `limit`, `expired`); an
    infrastructure error is logged with the user id and sent to `#calendars=failed` (`Failed`), never a 500 page.
  - **Push:** no session, no Origin; always `200` with no body, even when off. `X-Goog-Channel-ID` must be a UUID;
    `Jobs.Webhook(channel, X-Goog-Channel-Token, X-Goog-Resource-State)` compares the token in constant time and
    ignores `sync` and unknown channels.
  - **Refresh:** `Jobs.Refresh(ws, user, account)` (every job of the account due now); `syncer.ErrGone` (not the
    user's account in ws) → `404 not_found`; other errors `500 refresh_failed`. **Disconnect:**
    `Connector.Disconnect`; `connect.ErrNotFound` → `404 not_found`; other errors `500 disconnect_failed`.
  - **A pasted link** makes the server fetch an address, so `calendarapi.user.link` (30 an hour, the user) is spent first
    and the write gate checked before the fetch.
  - **Rate limits** (`Deps.Limits == nil` disables them; over: `429 rate_limited` with `Retry-After` in whole
    seconds, at least 1): `calendarapi.user.connect` 20 an hour and `calendarapi.user.disconnect` 20 an hour (key
    the user, spent before `ws`), `calendarapi.user.callback` 20 an hour (the session user),
    `calendarapi.account.refresh` 1 a minute (key `user:account`, spent after `ws` and `{id}`: the spec's "once a
    minute per account" without letting another person spend it), `calendarapi.notify` 600 a minute across every
    channel (`NotifyPerMinute`, key `all`), spent before any lookup, so a flood of made-up channel ids costs no
    database work and no bucket per id (over: still 200, ignored; the job's `again` flag and the safety poll cover a
    real change).
- **Non-obvious:**
  - The connect URL is a navigation (`calendars.connect` sets `location`), so it is a GET with no Origin check;
    it only stores a single-use state bound to the session's user, which the callback checks.
  - `writeJSON`, `writeError`, `tooMany`, `noStore` follow `importapi`.
