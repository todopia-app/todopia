# platform/secretbox

- **What:** sealing small secrets for storage (ADR 0045: the calendar accounts' refresh tokens): AES-256-GCM under
  named keys (`New(keys, current)`, ids `[a-z0-9_-]{1,32}`, keys 32 bytes), `Seal(plain, aad)` → nonce ‖ ciphertext
  and the current key's id, `Open(sealed, keyID, aad)` (`ErrUnknownKey`, `ErrOpen`). Rotation: add the new key as
  current, keep the old ones until every value is resealed. The associated data binds a value to its row (the
  account id), so a sealed value copied into another row does not open.
- **Layer:** platform (1). **May import:** the standard library only.
- **Never** log a key, a sealed value or a plain one.
