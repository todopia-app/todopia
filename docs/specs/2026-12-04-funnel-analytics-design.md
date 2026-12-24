# Funnel analytics: Umami, goals and channels

Status: approach A approved by the owner (2026-12-04, in Russian). Required before any launch wave by the growth strategy
([2026-12-04-growth-strategy-design.md](2026-12-04-growth-strategy-design.md) §5.3, and §2's anti-goal "traffic we cannot
read"). Builds on the launch plan's analytics decision ([2026-12-01-launch-plan-design.md](2026-12-01-launch-plan-design.md)
§4.5: Umami, self-hosted on the CX23, its own database, behind Caddy on our domain).

## 1. Intent

Every step from visit to payment is counted **per channel** from the first visitor, so after wave 1 we know where the
bucket leaks: visit → sign-up → activated → checkout opened → paid. The owner's last product had 50–200 visitors a day and
no sales, and nobody could tell which step failed. Here one weekly table tells which step leaks.

## 2. Goals, non-goals, anti-goals

**Goals**

- Umami runs on the production host: a systemd service with its own PostgreSQL database `umami`, a nightly dump next to
  the existing one, and the dashboard at `umami.todopia.app`.
- The five goals fire as Umami events, and each carries the visitor's **channel**:
  `signup`, `activated`, `checkout`, `paid` (plus `refund`), next to the pageviews that count visits.
- Channels come from UTM links (`docs/growth/links.md`), with the referrer's host and then `direct` as fallbacks.
- A weekly table per channel (`docs/growth/funnel.md`) that an agent fills from one SQL report over Umami's database,
  cross-checked with Paddle.

**Non-goals**

- Billing, the Paddle checkout and webhooks, the "How did you hear about us?" field, the 30-minute e-mail. The billing
  session owns them; this spec gives billing one interface (§5.5).
- Analytics inside the Android and iOS apps (no SDK, no events from the apps). A native sign-up still counts on the
  server, under the channel `direct`.
- Session replays, heatmaps, A/B tests (the launch plan postpones the headline test).

**Anti-goals**

- Breaking the privacy promise: no cookies, no localStorage for attribution, no third-party script or request, no IP
  stored, nothing sold. The landing and `/privacy` must say exactly what is true (§7).
- A growing shell: the app's tracker is a lazy chunk, and the shell budget (ADR 0061: 194.5 KB gz) still passes.
- An analytics failure that breaks the product: every send is fire-and-forget, so sign-up, sync and webhooks never wait
  on Umami or fail because of it.
- Fake events: Umami's own collect endpoint is not reachable from the internet; only our server writes to it.

## 3. Constraints

- No Docker in production (deploy/AGENTS.md). Umami is built from source (Node 22, pnpm) on the CX23: 2 vCPU, 4 GB.
- Umami v3 links events into a session by IP + User-Agent + website + a salt that rotates monthly
  ([docs](https://docs.umami.is/docs/distinct-ids)). Its funnel report therefore sees only steps taken in one
  browser. Sign-up, activation and payment span days and devices, and payment arrives by webhook.
- CSP keeps `script-src 'self'` and `connect-src 'self' …`: nothing new is loaded from another origin.
- Self-hosters (strategy §5.1) get analytics **off** by default: no Umami configuration, so no events.

## 4. Approaches

| | What | Trade-off |
|---|---|---|
| **A. Our server as the collector (picked)** | Browsers post events to our `/api/e`. The server adds the website id and the channel, forwards the visitor's IP and User-Agent, and sends them to Umami. Sign-up, activation, checkout and payment are sent by the server, with the channel stored on the account at sign-up. | Every goal carries a channel, including on another device or from the webhook. Fewer events are blocked, because there's no Umami path or script. Costs a little server code. |
| B. Umami's script, client events only | Umami's `script.js` on the landing and the app; goals fired in the browser | Least code, but activation and payment on another device or from the webhook lose the channel, and blockers drop more |
| C. Our own tables, no Umami | Count everything in our database | Visits, referrers and dashboards to rebuild; contradicts the launch plan's choice |

## 5. Design

### 5.1 The channel and the touch

A **touch** is the attribution a visit arrived with: `utm_source`, `utm_medium`, `utm_campaign`, `utm_content`,
`utm_term` and `ref` (an external referrer's host). The **channel** is one short slug derived from it, in one Go function
(`identity/attribution`):

1. `utm_source`, lowercased, with characters outside `[a-z0-9._-]` turned into `-`, trimmed to 64 characters;
2. else `ref`, lowercased, without a leading `www.`; our own host doesn't count;
3. else `direct`.

The touch travels **in URLs only**:

- The landing (`src/landing/stats.ts`) appends the page's `utm_*`, or `ref=<referrer host>` when there is no UTM and the
  referrer is external, to every link into `/app/` and `/api/auth/oauth/…/start`.
- The app reads the touch once at boot from `location.search` and `document.referrer`, and keeps it in memory.
- The sign-up screens send it along: email sign-up in the body of `POST /api/auth/signup/verify` (`attribution`), and OAuth
  as query parameters of the start URL, which the server keeps in the existing `tp_oauth` flow cookie (it already lives
  only for the login attempt).

When the account is **created**, the touch is stored on `app_user` in the same transaction:

- `signup_channel text NOT NULL DEFAULT 'direct'`;
- `signup_utm jsonb` (the cleaned touch, nullable);
- `activated_at timestamptz` (§5.4).

Migration 00040 (billing starts at 00041). An account that already exists keeps `direct`. Its `activated_at` is
backfilled from its data: a non-note task with a schedule, or an import run.

### 5.2 Events and the collector

- **`POST /api/e`**: the browser's only endpoint. Body `{url, referrer, screen, language, name?}`; nothing else is read (no client `data`: the server adds the only
  data, the channel).
  - **Validation:**
    - `url` is a path starting with `/app` or `/`, at most 512 bytes; its query keeps only `utm_*` and `ref`.
    - `name` is empty (a pageview) or in a short allow-list. The only one today is `demo` (the live demo touched); the list
      grows in code.
    - A request over the per-IP rate limit (60 a minute), of a bad shape or without a User-Agent is dropped. Every
      request is answered with `204` and no body.
  - **Real people only** (owner, 2026-12-04), in three layers:
    - Umami's bot check (`isbot`, hundreds of patterns) drops crawlers, link previews, AI fetchers, HTTP libraries and
      `HeadlessChrome` by the visitor's User-Agent, which the server forwards. It is wider than any marker list we would keep
      by hand, so the server keeps no list of its own.
    - `isbot` passes an empty User-Agent, so the collector drops a request without one.
    - A browser under automation (Playwright, Selenium, Puppeteer, even with a normal User-Agent) sets
      `navigator.webdriver`; `lib/stats` sends nothing then. The e2e spec and the funnel walk, which stand for a person,
      hide the flag.
    - Pageviews are sent by script only, so a fetcher that runs no JavaScript is never counted.
    - The collector drops a visit with a screen no person has (800x600, 2000x2000: `botScreens`, owner 2026-12-24): link
      checkers and crawlers in data centres with a person's User-Agent. It only does not count them, nobody is blocked.
    - A bot that runs a real browser and hides both signs is still counted: visits are a floor of people, not an exact
      count. Sign-ups and money are exact (the server counts them, behind e-mail codes and payments).
  - **Session:** a signed-in session adds that account's `channel` to `data`.
  - **Forwarding:** the server adds `website` and `hostname`, then forwards the visitor's User-Agent and IP (Umami reads
    the IP from `CLIENT_IP_HEADER=X-TP-Client-IP`).
  - **Off when unconfigured:** with no Umami configured, the endpoint still answers `204` and sends nothing.
- **Server events** go through the same sender:
  - names: `signup`, `activated`, `checkout`, `paid`, `refund`;
  - `data`: `{channel, …}`;
  - `url`: `/app?utm_source=…&utm_medium=…&utm_campaign=…`, rebuilt from the stored touch, so Umami's UTM and attribution
    reports also see the server's goals.
  - If the goal happens inside a browser request (email or OAuth sign-up, a checkout the browser asked for), the event
    carries that browser's IP and User-Agent, taken from the request context. Umami then puts it in the visitor's own
    session, and its funnel report works for steps taken in one browser.
  - Otherwise (the webhook, a worker) the server's own User-Agent is used: `Mozilla/5.0 (X11; Linux x86_64) todopia/1`.
    Umami's bot check drops a User-Agent with the word `server` in it, and headless browsers; the funnel walk (§5.8)
    catches a goal that stops arriving.
- **Sending** is asynchronous:
  - a bounded queue (1 024 events) and one worker POST it to Umami's `/api/send` with a 5 s timeout;
  - a full queue drops the event and logs it (rate-limited);
  - on shutdown the queue drains for at most 2 s.
  - No event is ever retried into a duplicate.
- Account ids, e-mails and task content never go to Umami.

### 5.3 Visits

- **Landing:** `src/landing/stats.ts` sends one pageview per load.
- **App:** a lazy `stats` chunk, loaded at idle by `main.ts`, sends one pageview per load. The path is normalized to
  `/app/`, `/app/signup`, `/app/signin` or `/app/demo`, so no ids leak. Nothing is sent from inside the landing's demo
  frame, except `demo` once per page when the visitor first touches it.
- Neither has cookies or storage. A visitor who comes back days later without a UTM link counts as `direct`. That's the
  price of the privacy promise, and links.md says so.

### 5.4 Activated

- **When:** `activated_at` is set **once, never cleared**, at the earlier of:
  1. the first apply that leaves a non-note, non-deleted task of the account's workspace with a schedule (timed or
     all-day), whether created that way or given a date later;
  2. a TickTick import run that completes and creates at least one row.
- **Where:** (1) is an `engine.OnApply` hook (wired by `cmd/server`, like notify's), inside the apply transaction. The
  `UPDATE … WHERE activated_at IS NULL RETURNING` runs only for a workspace not yet known to be activated (an in-memory
  set), so an activated account costs nothing per push. (2) is a call from `api/importapi` after a successful run.
- **Event:** `activated` is enqueued when the update returned a row. A push rolled back after the hook could, rarely,
  count an activation twice. That's accepted and documented.
- **Shared with billing:** the billing session's activation e-mails (day 1 / day 3) read the same column, and agreed to
  these moments.

### 5.5 The seam with billing (agreed with the billing session, 2026-12-04)

Billing (`server/internal/billing`, layer 5) declares the interface. `cmd/server` wires our implementation into it, and a
no-op until this lands:

```go
type FunnelRecorder interface {
	Checkout(ctx context.Context, userID uuid.UUID, product string) error
	Paid(ctx context.Context, userID uuid.UUID, amountMinor int64, currency, product string) error
	Refunded(ctx context.Context, userID uuid.UUID, amountMinor int64, currency, product string) error
}
```

- `product` is `lifetime | pro-yearly | pro-monthly`, with `-renewal` appended for a renewal.
- `amountMinor` is Paddle's gross `details.totals.total`.
- **Checkout:** called once per transaction the server creates for the checkout.
- **Paid / Refunded:** called after the webhook's transaction commits.
- **Events:** `paid` and `refund` carry `revenue` (in major units, negative for a refund) and `currency`, which Umami's
  revenue report reads.
- **Errors:** they are logged and the methods return nil, so the webhook never fails.
- **Sign-up source:** billing's `app_user.signup_source` (the "How did you hear about us?" answer) joins the weekly report
  once billing merges.

### 5.6 Where the code lives

- **`platform/umami`** (layer 1): the sender (the queue, the HTTP POST, the event shape). It knows nothing about
  accounts.
- **`identity/attribution`** (layer 2): `Touch`, parsing from URL values, cleaning, `Channel()`. `identity/account` stores
  the touch in `createUser`, and `Result.Created` says whether this sign-in created the account.
- **`growth/funnel`** (a new **layer 5** block, `growth`):
  - the recorder (`SignedUp`, `Activated`, `Checkout`, `Paid`, `Refunded`, `Track` for the collector) reads the account's
    channel and touch and sends through `platform/umami`;
  - the `OnApply` activation hook;
  - the request-context visitor (IP and User-Agent) that the API's middleware sets.
- **`api/statsapi`** (layer 6): `POST /api/e`. `identity/account` calls `Deps.Created` (wired to `SignedUp`) after the commit that created an account, and `api/importapi`
  calls `Activated` after a run.
- **Web:**
  - `src/lib/stats` (layer 2): the tracker (`sendPageview`, `track`, touch capture and link decoration), tens of lines,
    `fetch` with `keepalive`;
  - `src/landing/stats.ts` uses it on the landing;
  - `src/app/stats-chunk.ts` loads it lazily for the app;
  - the auth feature reads the captured touch for sign-up.
- **Config:**
  - `TP_UMAMI_URL` (e.g. `http://127.0.0.1:3000`) and `TP_UMAMI_WEBSITE_ID`: both set or both empty (off);
  - the hostname comes from `TP_PUBLIC_ORIGIN`;
  - in prod, a non-loopback `http` URL is refused.

### 5.7 Production

- **`bootstrap.sh`** (idempotent):
  - installs Node 22 (NodeSource) and pnpm;
  - creates a system user `umami` and a peer-auth role and database `umami`;
  - checks out Umami at a pinned tag into `/srv/umami/<tag>` and builds it there once per tag (`NODE_OPTIONS` caps the
    build's heap so it fits beside PostgreSQL and the server);
  - points `/srv/umami/current` at it;
  - writes `/etc/umami/umami.env` once: `DATABASE_URL` over the unix socket, a generated `APP_SECRET`,
    `DISABLE_TELEMETRY=1`, `DISABLE_UPDATES=1`, `CLIENT_IP_HEADER=X-TP-Client-IP`, `HOSTNAME=127.0.0.1`, `PORT=3000`.
- **`umami.service`:** hardened, `MemoryMax=512M`, loopback only.
- **Caddy:** `{$TP_UMAMI_SITE:umami.todopia.app}` proxies to it and answers `404` for `/api/send`, `/api/batch` and
  `/script.js`, so the dashboard is public but collection isn't. The owner adds the DNS A record and changes the default
  `admin` password at first login.
- **`backup.sh`:** also dumps `umami` to `r2:$BACKUP_BUCKET/umami/` (30 days). The heartbeat is sent only after both dumps.
- **`prod.env`:** gains `TP_UMAMI_URL=http://127.0.0.1:3000` and `TP_UMAMI_WEBSITE_ID` (from Umami's "Add website", once).

### 5.8 Dev stand

- `docker compose --profile stats up` runs Umami's official image of the same tag against a database `umami` in the dev
  Postgres.
- `scripts/funnel-walk.mjs` (Playwright) walks the funnel against a dev stand:
  1. a landing visit with `utm_source=funnel-walk`;
  2. the sign-up link;
  3. email sign-up with the code from the server log;
  4. a task placed on the calendar;
  5. checkout and paid through the recorder: billing's dev path once it is merged, `worker dev-funnel-event` until then.
- It then reads Umami's database and asserts that every goal arrived with `channel=funnel-walk`.

### 5.9 Short links (added 2026-12-10, for the launch's social posts)

A post's first comment shows `https://todopia.app/try/li-1215` and `https://todopia.app/lifetime/li-1215` (the shape the
owner approved on 2026-12-10) instead of 120-character tagged links (a scheduler once broke a long one by escaping its
underscores). The server answers a `302` to the tagged target with `Cache-Control: no-store`, so a target can change and
nothing caches it.

- **Shape:** `/try/<src>-<slug>` opens the live demo, `/app/demo?<touch>`; `/lifetime/<src>-<slug>` opens the landing's
  pricing (the Lifetime offer), `/?<touch>#pricing`; `/go/<src>-<slug>` opens the landing, `/?<touch>` (added
  2026-12-12 for a profile's link, such as Instagram's `/go/ig-bio`: a cold visitor on a phone meets the product on the
  landing first). The touch: `utm_source` and `utm_medium` by `<src>`,
  `utm_campaign` by `<slug>`, `utm_content` the code, and `utm_term` `try`, `go` or `lifetime`, which tells a post's links
  apart.
- **Sources** (growth/links.md's scheme, so a short link and a long one count as one channel): `li` linkedin/social,
  `x` x/social, `hn` hn/community (Show HN's own source), `rd` reddit/community, `dc` discord/community, `nl`
  newsletter/newsletter, `yt` youtube/video (a video's comments or description), `ig` instagram/video and `tt` tiktok/video (the profile's link, replies to the videos; added 2026-12-12), `gh` github/readme (the repository's About link, `/try/gh-launch`, added 2026-12-11; GitHub sends no referrer from it). An unknown source still redirects, tagged without `utm_source` and `utm_medium`, so the channel
  falls back to the referrer (§5.1).
- **Campaign:** the slug `launch` is the launch week, `wave1-2026-12`; any other slug is the month's build-in-public
  posts, `bip-YYYY-MM`: the month of a dated slug (`MMDD`, e.g. `1215`, in the year nearest to the click), else the
  click's month. A new post never needs a deploy; a new named campaign (wave 2) is a line of code.
- **Codes:** lowercase `a-z 0-9` words joined by single `-`, at most 64 characters. Codes are case-insensitive: they
  are lowercased before parsing (as is `utm_content`), and one trailing slash is forgiven. A slug names one post or video
  by a short word or date (`/try/yt-1210` for the video posted on 12-10), never by a mixed-case id such as a YouTube
  video's, which lowercasing would garble. The bare `/try` and `/lifetime`, or a malformed code, open the bare target (`/app/demo`, `/#pricing`)
  untagged: no `utm_source=direct`, which would hide the referrer the channel falls back to. Never a 404, and every
  target is a path of this site (no open redirect).
- **Where:** the parsing is `growth/funnel.ShortLink` (a funnel rule beside the touch), the handler is `api/statsapi`,
  and production's Caddy proxies `/try`, `/lifetime` and everything under them to the server (no page, SPA route or
  compare page uses those prefixes: the SPA lives under `/app/`). The self-host's Caddy does not: there they are a 404,
  as the landing these links advertise is the cloud's.
- **Counting:** the redirect itself counts nothing. The target's pageview carries the touch (§5.3), so bots that follow
  the link (LinkedIn's preview fetcher) stay uncounted. LinkedIn builds the preview from the target's OpenGraph tags:
  the demo's `og-demo.jpg` card for `/try`, the landing's `og.jpg` for `/lifetime`.

## 6. The weekly table

- **`docs/growth/funnel.md`:** the template — one row per channel and week: visits, sign-ups, activated, checkouts,
  paid, net revenue, and the conversion of each step — plus how to fill it.
- **`deploy/funnel-report.sql`:** one query over Umami's database, run by `scripts/funnel-report.sh <from> <to>` over ssh.
  - Visits per channel come from sessions' first pageview, using the same rule as §5.1, written in SQL.
  - Goals come from events grouped by the `channel` event data.
- Paddle's dashboard cross-checks paid and revenue.

## 7. Privacy

- **Landing:** "No ads, no trackers" becomes "No ads, no third-party trackers" in all three places (the trust fact, the
  FAQ and its JSON-LD), as the launch plan decided. The trust fact's "nothing here tracks you" becomes "we count visits
  ourselves, without cookies".
- **`/privacy`** gains:
  - Umami, run by us on our server: page views and the goals above, without cookies, IP addresses not stored (a hash
    salted monthly tells visits apart); the browser, OS, device, screen, language, and the country, region and city
    Umami derives from the address;
  - the sign-up channel and campaign tags kept with the account.

  "No analytics cookies" stays true.
- **`docs/android/privacy-policy.md` and `data-safety.md`:** the app still collects nothing for analytics; the server's
  stored sign-up channel is account data. The texts are checked and changed only if they claim otherwise.

## 8. Left to the builder

- The exact SQL of the report and of the activation backfill, Umami's pinned tag (the newest release that is at least
  two weeks old at build time), the queue's numbers within the limits above, and test layout per AGENTS.md (unit for
  the touch and the channel, integration for the recorder, the hook and the collector, e2e for the touch through
  sign-up, the scripted walk for the whole funnel).
