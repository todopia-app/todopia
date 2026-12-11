# api/mailapi

- **What:** the HTTP surface of the mails' one-click opt-outs (retention-email spec, Part 2). `Register(mux, Deps{Engine,
  DB, Key, Limits, Log})`; `router.New` mounts it when `Deps.Mail` is set (`cmd/server` always does: the links of mail
  already sent keep working whatever the sender). Today one route, `GET|POST /api/mail/weekly/unsubscribe?t=<token>`
  (`weekly.UnsubscribePath`); the lifecycle mail's own opt-out stays in `api/billingapi`.
  - **`GET` (and `HEAD`) changes nothing** — corporate link scanners fetch mail links: a good token gets a confirm page
    whose `<form method="post" action="?t=…">` posts back, a bad one the "not valid" page (`400`).
  - **`POST`** (the button, or a mail client's one-click, RFC 8058: body `List-Unsubscribe=One-Click`, the token in the
    URL's query) sets `user_settings.weekly_report_off` through `Engine.ApplySystem` (an update of the account's own
    settings row, with `entity.WithActor(user)` for the codec's check), so every connected client gets the change. Already
    off → `200` and no mutation (no new change row). A token not signed for `weekly.UnsubscribeDomain` (a lifecycle
    mail's token included) → `400`, nothing changed; a failure → `500`, logged without the address.
  - The key is `mailtoken.Key(ctx, qs, Deps.Key, weekly.UnsubscribeKeyName)`, read on the first request and kept (the
    stored key may be created by the loop first). The pages are plain semantic HTML, no inline style (Caddy's CSP).
    `Cache-Control: no-store`, `Referrer-Policy: no-referrer`; no session, no Origin check;
    limits after the token is read: a valid token's `POST` spends `mailapi.token.unsubscribe` (10 a minute per token
    and client address — Gmail's one-click POSTs share a few addresses, so many users unsubscribing through one are never
    refused); a `GET` and a bad token spend `mailapi.ip.unsubscribe` (30 a minute per client address).
- **Layer:** 6 (api).
- **May import:** `notify/weekly` (the path, domain and key name), `platform/mailtoken`, `platform/config`,
  `platform/db/q` (the user's workspace and settings row), `platform/pb`, `platform/ratelimit`, `api/authapi`
  (`ClientIP`), `sync/entity` (`WithActor`). `Engine` is an interface (`*engine.Engine` satisfies it). Tests also
  import `api/router`, `sync/engine`, `billing/lifecycle` and `platform/db/dbtest`.
- **Must not import:** nothing imports it except `api/router` and `cmd/server`. No business rules: the settings entity's
  codec owns the write.
