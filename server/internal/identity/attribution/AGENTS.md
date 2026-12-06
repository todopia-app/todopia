# identity/attribution

- **What:** the touch a visit arrived with (`Touch`: the five UTM tags and `ref`, an external referrer's host) and the
  channel derived from it (`Channel()`), funnel analytics spec §5.1. `FromValues` reads query parameters, `Clean`
  trims and bounds every field (128 bytes, no control characters) and reduces `ref` to a bare host without `www.`
  (empty for a non-host or the site's own host), `Query` gives the UTM tags back as query parameters.
- **Layer:** 2 (identity).
- **May import:** the standard library only.
- **Must not import:** anything of ours.
- **Invariants:** the channel is the UTM source as a slug (`[a-z0-9._-]`, other characters become `-`, at most 64
  bytes), else `ref`, else `direct`. `Channel` expects a cleaned touch. The SQL of `deploy/funnel-report.sql` derives
  a visit's channel by the same rule; change both together.
- **Non-obvious:** the touch travels only in URLs (no cookie, no storage); `identity/account` stores it on `app_user`
  (`signup_channel`, `signup_utm`) when, and only when, a flow creates the account.
