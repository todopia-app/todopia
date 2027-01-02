# api/lifeapi

- **What:** the HTTP surface of the life pages: their pictures (ADR 0096 §6, life spec §4): `PUT /api/life/photos/{id}`, `GET /api/life/photos/{id}`,
  `POST /api/life/photos/fetch`; and the day's exchange rates (ADR 0099): `GET /api/life/rates[?date=YYYY-MM-DD]`. `Register(mux, Deps{Rates, Store, Photos, DB, Now, Fetch, Limits, PublicOrigin, Log})`; `router.New` mounts it when
  `Deps.Life` is set (`cmd/server` always does). The records themselves travel through the sync engine (`entity.LifeRecordCodec`).
- **Layer:** 6 (api).
- **May import:** `api/billingapi` (the write gate), `identity/session`, `sync/lifephotos`, `planner/attachment` (`PreviewMimeAllowed`),
  `platform/{blob,db/q,ratelimit,rates}`. Tests also `api/router`, `identity/*`, `sync/{attachments,engine,entity}`, the db and blob test helpers.
- **Must not import:** nothing imports it except `api/router` and `cmd/server`. No SQL here.
- **Invariants:**
  - Chain per route, as `attachmentapi`: `Cache-Control: no-store` first, `session.Require` (`401 unauthenticated`), no store → `503 attachments_off`,
    for PUT and POST the exact `Origin` (or a Bearer header) → `403 forbidden_origin`, the per-user limit (`429 rate_limited`, `Retry-After`).
  - **PUT** (raw body): a malformed id `404 not_found`; without access `402 payment_required`; a `Content-Type` other than the five picture types
    `400 invalid`; an id already stored in the user's workspace `200 {}` at once, its body unread and nothing changed (a photo is immutable);
    more than 5 MB `413 too_large`; a body cut short `400 invalid_request`; bytes that are none of the five types `400 invalid`; an id of another
    workspace `404 not_found`; over the quota shared with the attachments `409 quota_exceeded`; the store or the database down
    `503 unavailable`; else `200 {}`. The stored type is the one the bytes have (`lifephotos.Sniff`), whatever the header says.
  - **GET:** the bytes with the row's type and the preview's headers (`private, max-age=31536000, immutable`, `nosniff`, `default-src 'none';
    sandbox`, `inline`); a missing or foreign id, and an upload not finished, `404 not_found`. Open without access (reads stay open).
  - **POST fetch** `{"url"}` (at most 8 KB; unknown fields refused: `400 invalid_request`): an address that is not http(s), has no host, carries a
    user name or is longer than 4 096 characters `400 invalid`. The picture's bytes with the sniffed type, `no-store`, `nosniff` and the sandbox
    policy; over 10 MB `413 too_large`; not one of the five types `422 not_image`; everything else, an address inside our network included,
    `422 unreachable` (one answer, so the route tells nothing about the network). Nothing is stored: the device shrinks the picture and PUTs it.
  - The fetch is `sync/lifephotos.Fetch` through `platform/safehttp`: every address is checked at dial time (after DNS, on every redirect), at most 4 redirects, each to
    https; 10 s for the whole exchange. `Deps.Fetch` replaces the client in tests only. The address is never logged.
  - **GET rates:** `{"base":"USD","date","rates"}`, one table for everybody from `platform/rates`; needs no store. `?date=` is a past day's (`400 invalid` for no day, one ahead or more than ten years ago). `503 rates_off` without a source
    (`TP_RATES_URL=off`), `503 unavailable` while there is no copy and the source does not answer (an old copy is answered with its own date).
  - **The file of a book** (`files.go`, ADR 0114): `POST /api/life/files/{id}` `{"mime","size"}` reserves its room and answers `{"url","headers"}`, a
    presigned PUT for exactly this type and size, good for an hour; asked again, a new one. Not one of `lifephotos.IsBook`'s types, or no size
    `400 invalid`, over 200 MB `413 too_large`, the rest as PUT. `GET` answers `{"url"}`, a presigned GET as a download of no type;
    `404 not_found` also while the upload has not ended. The server never reads a book. Pictures and books never answer for each other.
- **Limits** per user: a book's upload 300 and its address 1 000 an hour, rates 60 an hour, PUT 1 000 an hour and 200 a minute, GET 20 000 an hour, fetch 120 an hour and 20 a minute.
- **Non-obvious:** the JSON helpers are copies of `attachmentapi`'s (ruling R13). 422, not 502, for a failed fetch: a proxy in front may replace a
  502's body. The record that mentions a photo may arrive before or after it; `sync/lifephotos.GC` takes a photo 30 days after the last mention.
