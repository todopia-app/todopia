# platform/mailtoken

- **What:** the signed unsubscribe token shared by the lifecycle mail and the weekly report (`Token` / `Parse`,
  base64url(user id ‖ HMAC-SHA256(key, domain ‖ user id)[:16]), never expires; `ErrBadToken`), and `Key`: the
  configured `TP_MAIL_UNSUBSCRIBE_KEY` when set, else 32 random bytes stored once in `server_secret` under a name
  (insert `ON CONFLICT DO NOTHING`, then read, so two servers agree).
- **Layer:** platform (1). **May import:** `platform/config`, `platform/db/q`, third-party modules.
- **Invariants:** the domain string is part of the MAC: changing one invalidates every link already mailed
  (lifecycle passes its original `"todopia lifecycle unsubscribe v1\x00"`); a token of one domain never parses under
  another. Keys are `config.SecretKey` (never printed).
