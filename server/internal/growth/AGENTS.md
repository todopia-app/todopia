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
  - `Checkout`, `Paid`, `Refunded` (billing's `FunnelRecorder`);
  - `Track` (browser events from `api/statsapi`, given the signed-in account's channel);
  - `Hook` (the `engine.OnApply` activation hook).

  Each goal is an Umami event:
  - its name is `signup | activated | checkout | paid | refund`;
  - `data.channel` is `app_user.signup_channel`; `paid` and `refund` also carry `revenue` (in major units, negative for
    a refund), `currency` and `product`;
  - its URL is `/app` with the account's stored UTM tags, so Umami's UTM reports see it;
  - it carries the request's `Visitor` (IP, User-Agent) when the context has one, so the event joins that browser's
    Umami session.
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
  - `cmd/worker trash-purge` needs no hook: a purge never activates.
