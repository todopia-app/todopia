# platform/push

- **What:** the Web Push transport (spec §5.7, A19, A29, A30, A38). `Sender.Send(ctx, Target, payload, Options)` with two
  implementations: `WebPush` (RFC 8291 `aes128gcm` encryption and a VAPID `Authorization: vapid t=…, k=…`, RFC 8292,
  through `github.com/SherClockHolmes/webpush-go`) and `Capture` (dev / e2e: one JSON line per send). `GenerateVAPIDKeys`
  makes a fresh pair (`worker vapid-keys`).
- **Layer:** 1 (platform).
- **May import:** the standard library and `webpush-go`.
- **Must not import:** any other `todopia/server/internal/...` block. Nothing outside this package imports `webpush-go`
  (a hand-written depguard rule in `server/.golangci.yml`).
- **Invariants:**
  - `Send` answers: 2xx → nil; 404 / 410 / 400 / 403 → `ErrGone` (the caller deletes the subscription: expired, or a VAPID
    key that no longer matches its `applicationServerKey`); any other status → `*StatusError{Code}`; otherwise the
    transport's error (`errors.Is(err, context.Canceled)` for a cancelled context). No retry here (A14).
  - An error never carries the endpoint (a `*url.Error` is unwrapped to its op and cause): the endpoint is a capability URL
    and errors reach the logs.
  - `Options.TTL` is sent in whole seconds (truncated); `Urgency` is sent only when it is a valid value; `Topic` only when
    not empty.
  - What a push service would refuse with 400 is refused locally, before any request, by both senders: a payload over
    `MaxPayload`, a negative `TTL`, a `Topic` that is not ≤ 32 base64url characters. A 400 reads as `ErrGone` (A19), so a
    request bug reaching the service would delete every subscription; `Capture` refuses the same so dev / e2e fail like
    production.
  - `NewWebPush(v, nil)` uses a client with a 10 s timeout that never follows a redirect (a 3xx is a `*StatusError`): the
    server POSTs only to the allow-listed endpoint a browser gave (A17). A given client is used as is.
  - `Capture` appends `{"endpoint", "payload" (the payload object, which must be JSON), "ttl" (seconds), "urgency",
    "topic"}` under a mutex (file mode 0600), so concurrent sends never interleave. Config refuses
    `TP_PUSH_CAPTURE_FILE` when `TP_ENV=prod`.
- **Non-obvious:**
  - `webpush-go` is pinned at the pseudo-version `v1.4.1-0.20260422052225-76cc00f5ac2d` (its 2026-04-22 commit, R10). The
    reason that matters is the 2025-11-08 race fix it contains: v1.4.0, the newest tag, appends its padding into the
    caller's payload slice (`bytes.NewBuffer(message)`), a data race when one payload goes to several browsers at once;
    the pinned version copies the message first (`TestSendSharedPayloadConcurrently`, run with `-race`). Do not
    downgrade to a tag without it.
  - `webpush-go` pads every message into one 4096-byte record, so a payload is at most `MaxPayload` = 3 993 bytes (not
    4 096); a larger one is refused (above).
  - `webpush-go` prefixes `mailto:` to any subscriber that does not start with `https:`, so `NewWebPush` strips the
    subject's own `mailto:`; the JWT's `sub` is the configured subject exactly. Its `aud` is the endpoint's origin and its
    `exp` 12 h ahead (the library's default; push services accept ≤ 24 h).
  - Subscription keys are handed to the library as standard base64 (its decoder tries that first).
  - `push_test.go` decrypts the body with its own RFC 8291 code (ECDH, HKDF, AES-128-GCM) and verifies the JWT's ES256
    signature by hand, independently of the library.
