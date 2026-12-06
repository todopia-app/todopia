# api/pushapi

- **What:** the HTTP surface of push subscriptions (M5c spec §5.8, A16): `GET /api/push/key`, `PUT /api/push/subscription`, `DELETE /api/push/subscription`. Handlers check the Origin and the limit, decode, call `notify/device`, encode.
- **Layer:** 6 (api).
- **May import:** `notify/device`, `identity/session`, `platform/ratelimit`. Tests also import `api/router`, `platform/db/*`.
- **Must not import:** nothing imports it except `api/router` and `cmd/server`.
- **Invariants:**
  - Every route is behind `session.Require` (401 / 503 as for the other APIs). `PUT` and `DELETE` need `Origin == Deps.PublicOrigin` exactly (a missing Origin is refused): `403 forbidden_origin`, checked before the limit and the body; a request with an `Authorization: Bearer` header (`session.HasBearer`, a native client, ADR 0044) skips the Origin check (a bearer is never sent ambiently; `Require` runs first and answers a bad one `401`) and its subscription is bound to the bearer's session hash like a cookie's.
  - `PUT` binds the subscription to the request's session (`session.Current` → `TokenHash`); the endpoint allow-list, the key checks and the 20-per-user cap are `notify/device`'s, nothing here decides them. `ErrBadSubscription` → `400 bad_subscription`; `ErrNoSession` (revoked mid-request) -> `401 unauthenticated`; any other error is logged and answers `503 unavailable`.
  - Bodies: JSON, at most 4 KB (`http.MaxBytesReader`), one object, unknown fields and trailing data refused: `400 invalid_request`. Error bodies are exactly `{"error":"<code>"}`; JSON responses carry `Cache-Control: no-store`.
- **Non-obvious:**
  - **Rate limit** `pushapi.user.subscribe`: 30 per hour, key = the user id, `PUT` only, spent before the body is read (a refused body costs a token). Over it: `429 rate_limited` with `Retry-After` in whole seconds, rounded up (at least 1). `Deps.Limits == nil` disables it.
  - **`GET /api/push/key`** answers `404 {"error":"push_disabled"}` when `Deps.PublicKey` is empty (no VAPID keys configured).
  - `DELETE` of an unknown endpoint, or of another user's, is `204` and deletes nothing (the delete is scoped to the user).
  - `decode`, `writeJSON`, `writeError`, `tooMany` are copied from `authapi` (≈ 35 lines, ruling R13): the two APIs share no package at the same layer and the copies are tiny.
