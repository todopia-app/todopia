# growth

- **What:** the product's own growth measurement (spec `docs/specs/2026-12-04-funnel-analytics-design.md`).
  One package, `growth/funnel`.
- **Layer:** 5 (beside notify, imports, calendars).
- **May import:** identity (`identity/attribution`), planner (`planner/task`), sync (`sync/engine`, `sync/entity`), platform
  (`db/q`, `pb`, `umami`).
- **Must not import:** api, or another layer-5 block (billing, notify, imports, calendars). Billing reaches the
  recorder through its own `FunnelRecorder` interface, which cmd/server satisfies with `*funnel.Recorder`.

## growth/funnel

- **What:** `Recorder` records the funnel's goals per channel:
  - `SignedUp` (wired to identity/account's `Deps.Created`);
  - `Activated` (a TickTick import that created rows: `api/importapi`);
  - `AssistantConnected` (the goal `assistant`: an account's first connected AI assistant, once, kept in
    `app_user.assistant_connected_at`; `api/mcpapi` calls it after an `authorization_code` exchange through its own
    `Activation` interface, which cmd/server satisfies with `*funnel.Recorder`);
  - `Checkout`, `Paid`, `Refunded` (billing's `FunnelRecorder`);
  - `Track` (browser events from `api/statsapi`, given the signed-in account's channel);
  - `Hook` (the `engine.OnApply` activation hook).

  `ShortLink(kind, code, now)` (`shortlink.go`, spec §5.9) parses a short link's code into the path it redirects to:
  `/try/<src>-<slug>` → `/app/demo?<touch>`, `/go/<src>-<slug>` → `/?<touch>` (the landing, for a profile's link),
  `/lifetime/<src>-<slug>` → `/?<touch>#pricing` (`utm_term` `try`, `go` or `lifetime` tells a post's links apart); no code or a malformed one → the bare target.

  Each goal is an Umami event:
  - its name is `signup | activated | assistant | checkout | paid | refund`;
  - `data.channel` is `app_user.signup_channel`; `paid` and `refund` also carry `revenue` (in major units, negative for
    a refund), `currency` and `product`;
  - its URL is `/app` with the account's stored UTM tags, so Umami's UTM reports see it;
  - it carries the request's `Visitor` (IP, User-Agent) when the context has one, so the event joins that browser's
    Umami session; `paid` and `refund` never do: their request is Paddle's webhook, whose User-Agent (`Paddle`) Umami's
    bot check drops with a 200.
- **Invariants:**
  - Every method returns nil and logs its failures (the webhook, sign-up and push never fail on analytics), except
    `Hook`, which returns only database errors (a failed update must roll the push back).
  - `activated_at` is set once, never cleared. The hook's in-memory set caches a workspace only after the database said
    it was already activated, never after the update that sets it, which may still roll back.
- **Non-obvious:**
  - The goal is queued before the apply commits: a push rolled back after the hook may count one activation twice
    (accepted, spec §5.4).
  - A Recorder with a nil sender (Umami off: self-hosting) still keeps `activated_at`, which billing's activation e-mails
    read.
  - `ClientEvents` is the collector's allow-list of browser event names.
  - Short links are parsed, never looked up, so a post needs no deploy. The sources follow growth/links.md (`hn` stays
    `hn`, not `hackernews`: one channel for short and long links; `yt` is youtube/video, `ig` instagram/video, `tt` tiktok/video, `gh` github/readme: the repository's About link), an unknown source gets no `utm_source`; the slug
    `launch` is `wave1-2026-12` (`shortLaunchCampaign`), a dated `MMDD` slug is `bip-<its month>` in the year nearest to the click, any other slug
    `bip-<the click's month>`. Codes are lowercased first (case-insensitive), so a slug is a short
    word or date, never a mixed-case id (a YouTube video's). The result is always a path of this site with only UTM tags (`TestShortLinkStaysOnSite`).
  - `cmd/worker trash-purge` needs no hook: a purge never activates.
