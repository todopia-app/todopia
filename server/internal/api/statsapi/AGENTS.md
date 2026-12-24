# api/statsapi

- **What:** `POST /api/e`, the browser's one analytics endpoint (funnel analytics spec §5.2). Body
  `{url, referrer, screen, language, name?}`; it always answers `204` with no body.
  - `url` must be a path of this site, at most 512 bytes; its query keeps only `utm_*` and `ref`.
  - `referrer` is cut to its origin.
  - `screen` and `language` must match their shapes or are dropped.
  - `name` must be empty (a pageview) or in `funnel.ClientEvents`.
  - The rate limit is 60 a minute per IP.
  - A request without a User-Agent is dropped: Umami's bot check (`isbot`) passes an empty one, and the umami sender
    would replace it with the server's own. Known bots are Umami's to drop, by the forwarded User-Agent.
  - A visit from a screen in `botScreens` (800x600, 2000x2000) is dropped: data centres' browsers with a person's
    User-Agent (link checkers, crawlers; half of the bot visits in December 2026, owner 2026-12-24). Counting only:
    nobody is blocked. No rule by country, network or length of stay: it would lose real people.

  The checked event, with the visitor's IP and User-Agent (router's visitor middleware) and the signed-in user if any,
  goes to `Tracker.Track` (`*funnel.Recorder`), which adds the account's channel and queues it for Umami.
- **Also:** `GET /try`, `/try/{code...}` (the demo), `GET /go`, `/go/{code...}` (the landing) and `GET /lifetime`, `/lifetime/{code...}` (the pricing), the social
  posts' short links (spec §5.9): a `302` to `funnel.ShortLink(kind, code, Deps.Now())` with `Cache-Control: no-store`;
  no code or a malformed one opens the bare target, never a 404. `Deps.Now` (nil = `time.Now`) is the clock of the
  campaign's month. Production's Caddy proxies both prefixes; the self-host's does not.
- **Layer:** 6 (api).
- **May import:** `growth/funnel`, `identity/session`, platform (`ratelimit`, `umami`).
- **Must not import:** another api package except through router.
- **Invariants:**
  - Nothing a browser sends reaches Umami unchecked: no server goal name, no absolute or protocol-relative URL, no query
    other than the UTM tags and `ref`, no referrer path.
  - The answer never depends on the body, so a client learns nothing and never retries.
- **Non-obvious:**
  - cmd/server always mounts it. With Umami off, the recorder has no sender and the endpoint just answers 204.
  - There is no Origin check: an event carries no user data, and a forged one adds at most a visit, within the rate
    limit.
