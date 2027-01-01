# deploy/

Production deploy path for the single Hetzner CX23 (Ubuntu 24.04 LTS, x86_64; rclone's Cloudflare provider needs rclone >= 1.59, 24.04 ships 1.60). Native processes under
systemd, no Docker in production (spec §11).

## Host layout

```
/srv/todopia/                 root:root 0755 (also releases/ and each release dir)
/srv/todopia/releases/<sha>/{bin/server,bin/worker,web/}   root-owned, read-only to todopia
/srv/todopia/current  -> releases/<sha>      (atomic symlink, root-owned)
/etc/todopia/prod.env                         (root:todopia 0640; systemd reads it as root, migrate runs as todopia)
user: todopia (system)     db/role: todopia (peer auth over /var/run/postgresql)
/srv/umami/<tag>/  /srv/umami/current -> <tag>   umami's checkout and build (umami-owned), one per pinned tag
/etc/umami/umami.env                          (root:umami 0640; a generated APP_SECRET, written once)
user: umami (system)       db/role: umami (peer auth over /var/run/postgresql)
```

Caddy serves `todopia.app` from `current/web` and proxies `/api/*`, `/sync/*`, `/healthz` and
`/.well-known/assetlinks.json` (the Android App Link statement, built by the server from `TP_ANDROID_APP_LINKS`, ADR 0044)
and `/.well-known/apple-app-site-association` (its iOS twin, from `TP_IOS_APP_IDS`, ADR 0047; proxied, never redirected:
Apple's CDN does not follow redirects) and `/try`, `/try/*`, `/go`, `/go/*`, `/lifetime`, `/lifetime/*` (the social posts' short links, funnel
analytics spec §5.9: the server answers a no-store 302 to the demo, the landing or the pricing with the post's UTM tags) and `/mcp`, `/oauth/*`, `/.well-known/oauth-*` (the AI assistants' endpoint, authorization server and its discovery documents, AI assistants spec §3.1; `test-caddy.sh` asserts each is proxied and `/app/connect/<request>`, the consent page, is the SPA) to the server on `127.0.0.1:8080`. `www` redirects (301) to the apex. The proxied backend gets the client's address as the one `X-Forwarded-For` entry (`header_up X-Forwarded-For
{client_ip}`; the server's rate limits key on it, `authapi.ClientIP`): with Caddy's environment as on the CX23 no proxy
is trusted (`{$TP_TRUSTED_PROXIES}` empty), so that is the TCP peer and a client-sent header never passes; a host behind
a tunnel whose connector is the only way in sets `TP_TRUSTED_PROXIES=private_ranges` and
`TP_CLIENT_IP_HEADER=CF-Connecting-IP` there. `test-caddy.sh` asserts both with a stub upstream.
`umami.todopia.app` (`{$TP_UMAMI_SITE}`) proxies Umami's dashboard on `127.0.0.1:3000` (funnel analytics spec
`docs/specs/2026-12-04-funnel-analytics-design.md` §5.7).

## Files

- `Caddyfile` — **two sites (ADR 0111):** the snippet `(planner)` is what both have; the second site, the snippet `(chill)`, is imported only when Caddy's environment (`/etc/caddy/environment`) says `TP_SECOND_SITE=chill`, and without it the adapted configuration is what it was with one site. Its address is `TP_CHILL_SITE` (and `TP_CHILL_WWW_SITE`), the host in its CSP and redirect `TP_CHILL_HOST`, all `chillplanner.com` by default; the server needs `TP_CHILL_ORIGIN` and `TP_CHILL_MAIL_FROM` with it. `Host` must reach the server as the browser sent it. `test-caddy.sh` tests both states.
- `Caddyfile` — site address is `{$TP_SITE:todopia.app}`; `test-caddy.sh` uses an `http://` address. `/assets` go out as the build's own Brotli copies (`precompressed br`; `web/scripts/precompress.mjs`, part of `pnpm build`), about 17 % fewer bytes than `encode`, which still serves everything else and a client without Brotli. The CSP's `img-src 'self' https://images.unsplash.com blob: data: {$TP_BLOB_ORIGIN}` lets task covers hotlink Unsplash's renditions (spec task cover F5, F8; Unsplash requires the hotlinked URLs) and the R2 origin serve images; `media-src 'self' blob: {$TP_BLOB_ORIGIN}` and `connect-src 'self' wss://todopia.app {$TP_BLOB_ORIGIN}` let voice notes play and the uploads (XHR PUT to the presigned URL) go to R2 (M5d spec §13). `TP_BLOB_ORIGIN` is Caddy's own environment variable (scheme and host of `TP_BLOB_ENDPOINT`, no path; empty = no extra origin, still a valid CSP): the packaged `caddy.service` loads no environment file, so `bootstrap.sh` adds the drop-in `/etc/systemd/system/caddy.service.d/todopia.conf` (`EnvironmentFile=-/etc/caddy/environment`) and creates that file with an empty `TP_BLOB_ORIGIN=` (never overwritten); set it by hand and `sudo systemctl restart caddy` (`prod.env` is not Caddy's: it is `0640 root:todopia`). `test-caddy.sh` runs Caddy with a sample `TP_BLOB_ORIGIN` (`https://acct.eu.r2.cloudflarestorage.com`) and asserts the three directives. `script-src 'self' 'sha256-…'` (themes spec, Boot) allows the app's one inline script, the theme boot in `web/app/index.html`; the hash covers the script's text between the tags, and `web/src/app/theme-boot.test.ts` fails when the two drift apart (change the script → paste the hash the test prints; it appears twice, see below). **Paddle in the CSP (billing spec §5.5, ADR 0065):** Paddle.js from `https://cdn.paddle.com` (`script-src`; its stylesheets and images under `/paddle/v2/assets/`: `style-src`, `img-src`), the checkout's frame from `https://buy.paddle.com` (inline in our dialog since the billing UI polish) and its error page from `https://cdn.paddle.com` (`frame-src`), and Paddle.js's price and transaction previews from `https://api.paddle.com` (`connect-src`). Sources: Paddle's docs name the script and require the CDN ("Always load Paddle.js directly from `https://cdn.paddle.com/`", https://developer.paddle.com/paddle-js/about/include-paddlejs) but publish no CSP list (neither that page, the overlay checkout guide https://developer.paddle.com/build/checkout/build-overlay-checkout nor the go-live checklist https://developer.paddle.com/build/go-live-checklist/ names one); the other hosts are the production ones the Paddle.js v2 script itself names (`https://cdn.paddle.com/paddle/v2/paddle.js`, read 2026-12-05: `buy.paddle.com` checkout frame, `api.paddle.com` fetch, `cdn.paddle.com/paddle/v2/assets/{css,images}` and `error.html`). **ProfitWell is refused on purpose:** in production `Paddle.Initialize` appends `https://public.profitwell.com/js/profitwell.js` (Retain's tracking script) to `<head>`; the CSP blocks it and the console shows that refusal — do not allow the host: we use no Retain, and it would load third-party tracking into the app. **The checkout's frame is sized by our sheet, not Paddle's inline styles:** since the billing UI polish
(`docs/specs/2026-12-05-billing-ui-polish.md`) the checkout is Paddle.js's **inline** mode inside our own dialog (the
same `buy.paddle.com` frame, no new host); Paddle.js v2 gives the inline iframe (`iframe.paddle-frame-inline`) its
`frameStyle` with `setAttribute("style", …)` and hides its scrollbar with a `<style>` element — both refused by
`style-src 'self' …` (no `'unsafe-inline'`, by choice: no CSP weakening). `web/src/lib/features/billing/CheckoutView.svelte`'s
global rules give the same values (block, 100 % wide, at least 312 px, no border, transparent) from the `billing`
chunk's stylesheet, loaded with the paywall before any checkout opens (`Paywall.browser.test.ts` asserts them); the
frame's height is Paddle's `height` attribute, which the CSP does not touch. Inline mode makes no overlay frame and no
loader (`.paddle-loader`), so their rules are gone. The class name is Paddle.js's own (read from the live script
2026-12-05): a Paddle.js update that renames it leaves the frame at the browser's default width; the sandbox checkout
(and after any Paddle.js change) is the check. The sandbox's hosts (`https://sandbox-buy.paddle.com https://sandbox-cdn.paddle.com https://sandbox-api.paddle.com`) come only from Caddy's `{$TP_PADDLE_SANDBOX_ORIGINS}`, added to `script-src`, `style-src`, `img-src`, `connect-src` and `frame-src`: set it in a dev stand's `/etc/caddy/environment` (like `TP_BLOB_ORIGIN`); unset in production, where it adds nothing. `test-caddy.sh` runs without it and asserts each Paddle directive, that no sandbox host appears, and that `/app/demo`'s policy equals `/app/`'s but for `frame-ancestors`. If a real checkout is blocked, the browser console names the refused host: add it here with its source. **Two CSP headers by path (ADR 0042):** `header @demo` (`/app/demo`, `/app/demo/`) sends the same policy with `frame-ancestors 'self'`, so the landing's hero can frame the live demo; `header @notdemo` sends it with `frame-ancestors 'none'` everywhere else. Keep the two policies equal but for that directive; `test-caddy.sh` asserts one CSP header on `/app/demo` with `'self'` and the app's directives, and `'none'` on `/`, `/app/` and `/app/demox`. The default `handle` serves `try_files {path} {path}/index.html`, so the static legal pages `/privacy`, `/terms` and `/refund` answer 200 with and without the slash and no redirect (`web/privacy/` etc.); `test-caddy.sh` asserts them (200, `text/html`, the CSP). The compare pages `/alternatives` and `/vs/<slug>` and the guides `/guides/<slug>` (spec 2026-12-05-compare-pages-design.md) are served the same way and revalidated (`no-cache` in `@revalidate`: their competitors' prices change); an unknown `/vs/x` is a 404; `test-caddy.sh` asserts each one and the 404. The help pages `/help/<topic>` (the work-account help, `web/help/google-workspace/`) are served the same way, revalidated (`/help/*` in `@revalidate`) and asserted (200 with and without the slash, `text/html`, `no-cache`, the title). The assistants page `/ai` (spec 2026-12-13-ai-assistants-design.md §1.3) is served and asserted the same way, revalidated so a changed step in the catalogue shows at once. The short links `/try`, `/lifetime` and everything under them are proxied to the server, never the static pages (no page or file uses those prefixes); `test-caddy.sh` asserts the 502 of a proxy without upstream for the bare prefixes, a code and an unknown source.
- **Search engines** (`Caddyfile`, compare pages spec "Indexing"): `/robots.txt` and `/sitemap.xml` are the build's own files
  (`web/public/`, the sitemap written by `web/scripts/compare/generate.mjs`), served by the default `try_files` and
  revalidated on every visit (`@revalidate`) like the pages they list; Caddy's own types are right (`text/plain`,
  `text/xml`), so nothing sets them. The live demo (`/app/demo`) sends `X-Robots-Tag: noindex`: robots.txt lets crawlers
  fetch it so the landing renders, and the header keeps the frame itself out of the results. `test-caddy.sh` asserts both
  files, that every address the sitemap lists answers 200 here and sends no `X-Robots-Tag`, and the demo's header.
- **The web app manifests** (`Caddyfile`, ADR 0079): `/app/manifest.webmanifest` and one per app icon,
  `/app/manifest-<icon>.webmanifest`, the build's files (`web/public/app/`), served by their own `handle @manifest`
  (before `handle /app/*`: a missing name is a 404, never the SPA's HTML) with `Content-Type: application/manifest+json`,
  since the host's MIME table may not know `.webmanifest`, and revalidated with every `/app` path. The CSP's
  `default-src 'self'` covers `manifest-src`: never narrow it. `test-caddy.sh` asserts the types, the revalidation, the
  404, the app's link, the CSP and the icons (a per-icon manifest's versioned `?v=` icon too).
- `fill-legal.sh <web-dist-dir>` — writes the seller's name, IDNO and address (`TP_LEGAL_NAME`, `TP_LEGAL_IDNO`, `TP_LEGAL_ADDRESS`; `scripts/deploy.sh` passes `.env`'s `LEGAL_*`) into the built `/privacy`, `/terms` and `/refund`, HTML-escaped, and fails if a `{{LEGAL_*}}` placeholder is left; `release.sh` checks the three values before the build and runs it on the release's `web/`. The repository never holds the values (open-source release spec §2.3); `web/src/landing/legal.test.ts` tests the script.
- `todopia-server.service` — systemd unit (hardened, `MemoryMax=1G`).
- `umami.service`, `umami.env.example` — Umami, the self-hosted visit statistics (hardened, `MemoryMax=512M`, `node
  scripts/start-env.js` on `HOSTNAME:PORT` = `127.0.0.1:3000`). `bootstrap.sh` installs Node 22 (NodeSource apt repo)
  and pnpm (`UMAMI_PNPM`, Umami's `engines`), creates the `umami` user, role and database, builds `UMAMI_VERSION`
  once into `/srv/umami/<tag>` (`pnpm build` applies Umami's migrations and fetches its GeoIP database; the heap is
  capped at 1.5 GB), points `current` at it and restarts the unit when the tag changed; it writes
  `/etc/umami/umami.env` from the example once (a generated `APP_SECRET`; `DISABLE_TELEMETRY`, `DISABLE_UPDATES`,
  `CLIENT_IP_HEADER=X-TP-Client-IP`). The Caddyfile's stats site answers 404 for every collection path (`/api/send`,
  `/api/batch`, `/api/record`, `/script.js`, `/recorder.js`, `/p/*`, `/q/*`): events reach Umami only from the
  todopia server over loopback (`TP_UMAMI_URL=http://127.0.0.1:3000` and `TP_UMAMI_WEBSITE_ID` in `prod.env`).
- `todopia-prune.service` / `.timer` — daily 03:30 (+15m random, `Persistent=true`) `worker prune` (oneshot, `User=todopia`; keeps `changes` 30 days, `applied_mutation` 365 days, drops expired sessions and expired email tokens); installed and enabled by `bootstrap.sh`.
- `todopia-trash-purge.service` / `.timer` — daily 04:00 (+15m random, `Persistent=true`) `worker trash-purge` (oneshot, same hardening as prune; purges trash batches deleted more than 30 days ago through the sync engine, one transaction per workspace, ADR 0016); installed and enabled by `bootstrap.sh`. `prune` stays its own job. A host bootstrapped before this unit existed gets the timer only by re-running `bootstrap.sh`, which is idempotent and safe to repeat.
- `todopia-attachment-gc.service` / `.timer` — daily 04:30 (+15m random, `Persistent=true`) `worker attachment-gc` (oneshot, same hardening; purges the attachments unreferenced, or never uploaded, for more than 30 days through the sync engine, and the life pages' photos no record has mentioned for as long, ADR 0096, which enqueues their objects for the server's deletion loop, M5d ADR 0022); installed and enabled by `bootstrap.sh`, re-run it on a host that predates the unit. The objects themselves are deleted by the server's loop (`sync/attachments`), or by `worker blob-sweep` while the server is down.
- `todopia-backup.service` / `.timer` — daily 03:00 (+15m random, `Persistent=true`), before prune at 03:30; oneshot as root (it runs `sudo -u postgres pg_dump` and reads the 0600 env file) running `/usr/local/lib/todopia/backup.sh`: `pg_dump -Fc todopia` to a temp file, `rclone copyto` to `r2:$BACKUP_BUCKET/db/todopia-YYYYMMDDTHHMMSSZ.dump`, `rclone delete --min-age 30d`, then a Better Stack heartbeat (`BETTERSTACK_HEARTBEAT_URL`, empty = skipped) only after all three succeeded. Installed and enabled by `bootstrap.sh`.
- `backup.sh`, `restore-drill.sh` — installed by `bootstrap.sh` to `/usr/local/lib/todopia/` (root, 0755). `backup.sh` also dumps Umami's database, when it exists, to `r2:$BACKUP_BUCKET/umami/` (30 days); the heartbeat follows both dumps. `restore-drill.sh` fetches the newest dump, restores it into `todopia_restore_check`, prints `count(*)` of `app_user` and the newest `workspace.last_sync_id`, and drops the database (also on failure). Run it by hand: `sudo /usr/local/lib/todopia/restore-drill.sh`.
- `backup.env.example` — placeholders only; `bootstrap.sh` creates `/etc/todopia/backup.env` (0600 root) from it once and never overwrites it. rclone has no config file: the `r2` remote comes from the `RCLONE_CONFIG_R2_*` variables (Cloudflare R2 S3 endpoint and a key scoped to the backup bucket), `BACKUP_BUCKET` names the bucket. `RCLONE_CONFIG_R2_NO_HEAD=true` is required with rclone 1.60: after an upload it HEADs the object with `?versionId=`, which R2 answers 501, so every copy failed once and passed only on a retry (R2 already verifies the upload's `Content-MD5`).
- `bootstrap.sh <ssh-host>` — one-time, idempotent host setup (Caddy, PostgreSQL 17 + tuning, rclone, user, dirs, prune, trash-purge, attachment-gc and backup timers, ufw).
- `release.sh <ssh-host>` — releases the commit of local `main` (or `TP_RELEASE_REF`, which must be on `main`: a rollback by sha), built from a clean copy of it (`git archive` into a temp dir, then `pnpm install --frozen-lockfile` and the builds), so uncommitted files, other branches and other sessions' edits in the main checkout never ship and never block a release; build, rsync, migrate, atomic switch, health check, auto-rollback, keep last 5. The health check runs on the host (`curl --resolve <site>:443:127.0.0.1`), through Caddy and TLS, so a stale DNS cache on the deploying machine cannot fail a good release; it is two steps: `/healthz` must answer `"status":"ok"` (20 tries), then `GET /api/billing/offer` must answer JSON containing `"lifetime"` (5 tries; billing spec §5.10: production must not silently run free — with billing off the endpoint is 404), else the release rolls back to the previous one like a failed `/healthz`; last, `/app/`'s `Content-Security-Policy` header must name `https://cdn.paddle.com` (3 tries; a Caddyfile left behind once served production an old CSP without Paddle's hosts), else the same rollback. `test-caddy.sh` asserts `/api/billing/offer` is proxied to the server. The web build's hidden sourcemaps (`*.map`, read only by `web/scripts/check-entry.mjs`) are deleted from the release before the upload. **The release ships its commit's `deploy/Caddyfile`** (until 2026-12-05 only `bootstrap.sh` installed it, so Caddy and CSP changes silently stayed off production): the release directory carries `Caddyfile` and `install-caddyfile.sh` (the installer, which runs as root, is `main`'s committed copy (`git show main:deploy/install-caddyfile.sh`), never the working tree, for any `TP_RELEASE_REF` too; the release fails if `main` has none; the Caddyfile comes from the archived commit, so a `TP_RELEASE_REF` rollback ships that commit's). Before the migrations, `install-caddyfile.sh --check` validates it (`caddy validate --adapter caddyfile` with `/etc/caddy/environment` loaded as the service's drop-in loads it); a refusal stops the release with nothing migrated or switched and the running Caddyfile untouched. After the migrations, right before the switch, the installer validates again, copies the running `/etc/caddy/Caddyfile` to `/etc/caddy/Caddyfile.prev` (every release, so it is always the previous release's), installs the new one and `systemctl reload caddy` (never restart) only when it differs; if Caddy refuses the reload the previous file goes back on disk and the release stops before the switch. When the health check fails and the release rolls back to the previous release, `install-caddyfile.sh --rollback` also restores `Caddyfile.prev` (reloading only when it differs), so the app and Caddy roll back together; a first release with nothing to roll back to keeps the new Caddyfile. A change to `/etc/caddy/environment` reaches Caddy only through `bootstrap.sh`'s `reload-or-restart` or a manual `sudo systemctl reload caddy`: a release with an unchanged Caddyfile reloads nothing.
- `install-caddyfile.sh --check <file> | <file> | --rollback` — the Caddyfile step above, POSIX sh run as root on the host from the release directory (`bootstrap.sh` runs its `--check` too before installing the checkout's Caddyfile). The environment file is read as systemd reads it (`KEY=value` lines, leading whitespace skipped, optional quotes, never executed; keys `_ic_*`, the script's own variables, ignored); its values are not printed, except where Caddy's own error quotes a substituted token; Caddy is `/usr/bin/caddy` (`command -v caddy` only when that is missing; `TP_CADDY_BIN` in the test); Caddy's output is shown only when it refuses a file; validation's storage goes to a scratch dir. `TP_CADDY_DIR` stands in for `/etc/caddy` in `test-install-caddyfile.sh`, which runs the script in the `caddy:2` image with a stub `systemctl` (the environment's quotes stripped, checked through `caddy adapt`; a changed file installs, backs up and reloads; an identical one skips the reload; with no Caddyfile yet it installs with no backup; a broken one exits non-zero and leaves the running file; a refused reload puts the old file back; rollback restores the backup; the repository's Caddyfile validates with production's environment shape); `make test-deploy` and `scripts/check.sh` (job `test-caddy`) run it.
- `funnel-report.sql` — the weekly funnel per channel from Umami's database (visits by first pageview's `utm_source` /
  referrer / direct, the goals by their `channel` event data, net revenue per currency); read-only, run by
  `scripts/funnel-report.sh <from> <to> [--local]` (production over ssh with the `.env`'s `PROD_SSH_*`, or the dev stand).
  With `DISCORD_BOT_TOKEN` in `.env` it then prints the week's Discord numbers (`scripts/discord.mjs report`: members,
  the onboarding's roles, open forum posts; the bot needs Server Members Intent).
- `prod.env.example` — placeholders only; real values live only on the host. Mail: Amazon SES replaces Resend in production — the three `TP_SES_*` (region, access key id, secret) are all-or-none, and the server needs a mail sender in prod (SES, `TP_RESEND_API_KEY` or `TP_SMTP_*`, picked in that order; `TP_MAIL_LOG=true` allows the log sender, which the self-host uses until SMTP is set); SES is picked first, and the Resend sender stays until SES delivers there (launch spec §4.4); `TP_MAIL_FROM` stays a plain address (no spaces in this file). The five `TP_BLOB_*` (R2) are empty placeholders to fill by hand; `TP_STORAGE_QUOTA_BYTES` is optional (empty = 1 GiB per user during the trial), `TP_STORAGE_QUOTA_PAID_BYTES` too (empty = 10 GiB with Pro, Lifetime or Unlimited, billing spec §5.3); one user's override, e.g. the owner's 10 GB, is `worker storage-quota <email> 10GB` on the host, above both, never written into the repository. `TP_UNSPLASH_ACCESS_KEY` is optional (empty = the cover photo search answers `not_configured`); `TP_UNSPLASH_API_BASE` stays unset in production (default `https://api.unsplash.com`). `TP_METNO_BASE_URL` (weather, MET Norway's Locationforecast; weather spec) stays unset in production (default `https://api.met.no/weatherapi`; any other value must be https in prod): there is no key, but the server needs outbound HTTPS to `api.met.no` and sends the User-Agent `todopia/<version> https://todopia.app` that MET's terms require; the places come from a GeoNames index embedded in the binary, so nothing else is called. The owner accepts MET's Terms of Service before launch. `TP_NATIVE_REDIRECT_URI` (native OAuth sign-in, ADR 0044) must be `https://todopia.app/api/auth/oauth/native` or empty (off); in prod the server refuses anything not https on `TP_PUBLIC_ORIGIN`'s host. `TP_ANDROID_APP_LINKS` (`app.todopia=<SHA-256 fingerprint of the release signing certificate>`, more `,<fingerprint>` or `,<package>=<fingerprint>` entries allowed) feeds `/.well-known/assetlinks.json`; without it the App Link is not verified and the redirect lands on the server's static "Return to the todopia app" page. `TP_IOS_APP_IDS` (`<Team ID>.com.todopia.app`, comma-separated for more apps) feeds `/.well-known/apple-app-site-association` (applinks for `/api/auth/oauth/native` and webcredentials); without it the iOS app's `ASWebAuthenticationSession` cannot complete on the https callback, so OAuth sign-in from iOS is off (email sign-in works). `TP_CALENDAR_TOKEN_KEY` (`k1:` + 32 random bytes base64, `openssl rand -base64 32`; a rotation prepends a new id: `k2:…,k1:…`) seals the Google refresh tokens of external calendars (ADR 0045); back it up with the other secrets (losing it means every person reconnects); calendars are on with it and `TP_GOOGLE_CLIENT_ID` / `_SECRET`, else `/api/calendars/*` answer `503 calendars_off`. `TP_CALENDAR_POLL` stays unset in production (push channels to `https://todopia.app/api/calendars/google/notify`, a 2-hour safety poll); `TP_CALENDAR_GOOGLE_API_BASE` / `_AUTH_BASE` are refused in prod. Billing (ADR 0064): the three Paddle secrets (`TP_PADDLE_API_KEY`, `TP_PADDLE_WEBHOOK_SECRET`, `TP_PADDLE_CLIENT_TOKEN`, all or none), `TP_PADDLE_ENV=production` (sandbox is refused in prod), the price ids `TP_PADDLE_PRICE_MONTHLY` / `_YEARLY` and `TP_PADDLE_LIFETIME_PRODUCT` are filled by hand; with them empty a `TP_ENV=prod` server refuses to start unless `TP_BILLING=off` (self-host only); `TP_PADDLE_API_BASE` is refused in prod; `TP_TRIAL_DAYS` is optional (14). `TP_MAIL_PERSONAL_FROM` (in double quotes: it has spaces) and `TP_MAIL_REPLY_TO` address the personal and lifecycle mail, `TP_MAIL_LIFECYCLE_DAILY_CAP` caps it (empty = 60) and `TP_MAIL_WEEKLY_DAILY_CAP` the weekly report (empty = 30; `TP_MAIL_WEEKLY=off` stops it, as `prod.env.example` ships until the owner has seen his own report — an existing host's `prod.env` gets the line by hand; the report also signs its opt-out links with `TP_MAIL_UNSUBSCRIBE_KEY`, and the owner's own report goes first with `worker weekly-report --user <id> --now` on the host); `TP_MAIL_UNSUBSCRIBE_KEY` (32 random bytes base64, `openssl rand -base64 32`, filled by hand, backed up with the other secrets) signs the opt-out links and is required with `TP_MAIL_PERSONAL_FROM` (the server refuses to start without it). Paddle's notification destination is `https://todopia.app/api/billing/paddle/webhook` (its secret is `TP_PADDLE_WEBHOOK_SECRET`); the server key's Paddle permissions (Transactions read+write, Customers read+write, Customer portal sessions write, Subscriptions read+write, Events read, Prices read, Products read) are listed in `prod.env.example`; missed events are replayed by `worker billing-events [--since <event id>]` on the host. The comp is `worker billing-grant --email <addr> --lifetime` on the host. Caddy already proxies `/api/*`. The owner's steps before production (spec §9): enable the Google Calendar API in the sign-in's Google Cloud project, add the `calendar.readonly` scope to the consent screen and the redirect URI `https://todopia.app/api/calendars/google/callback`, Google's verification of the sensitive scope, the key above, and the help page for a Workspace admin's block.
- `seaweedfs/s3.json` — the identity of the dev S3 stand-in (docker compose `s3` and `blobtest`; access key `tpdev`, secret `tpdev-secret`, fixed non-secret dev values, spec A31). Not used in production (R2).
- `test-caddy.sh` — Docker `caddy:2` routing/cache-header test (port 8088; override with `TP_CADDY_TEST_PORT`). With `TP_CADDY_PREBUILT=1` (used by `scripts/check.sh` in phase 2 after phase 1's build) it verifies `web/dist/app/index.html` instead of running `pnpm build` again. Shell syntax and `shellcheck` checks live in `make test-scripts` (`make test-deploy` depends on it).

## Before a release

WebKit does not run with every push (ADR 0091), so a release ships only a commit it was green on. Look at the last run
(`gh run list --workflow webkit.yml --limit 3 --json headSha,conclusion`); when it was on an older commit, start one
(`gh workflow run webkit.yml --ref main`, about 15 minutes) or run `make check-webkit` here on power.

## Access

Production access comes from the gitignored `.env` (names in `.env.example`; from a git worktree the main checkout's
`.env` is used): `PROD_SSH_HOST`, `PROD_SSH_USER`, `PROD_SSH_KEY` (a path, `~` allowed). `scripts/deploy.sh` reads
them, exports `TP_SSH_KEY` and runs `release.sh` (or `bootstrap.sh` with the `bootstrap` argument) on
`$PROD_SSH_USER@$PROD_SSH_HOST`; `make deploy` and `make bootstrap` with no `HOST` call it. With `PROD_DEPLOY` in the `.env` (production is not the systemd host of this directory) `make deploy` runs that command instead, and `PROD_PSQL` is the funnel report's psql. `make deploy NOTE="…"` posts the
note to Discord's #announcements after a successful release (`DISCORD_RELEASES_WEBHOOK`; the note is checked before the
release; a failed post never fails the release); without `NOTE` nothing is posted. When `TP_SSH_KEY` is set,
every `ssh`, `scp` and `rsync -e` in the two scripts uses `-i "$TP_SSH_KEY" -o BatchMode=yes` (no password prompts);
unset, they behave as before, so `make deploy HOST=<ssh-host>` still works. Secrets stay in `.env` and `prod.env`,
never in the repository. `BatchMode=yes` fails on a host missing from `known_hosts`: ssh to it once by hand first (and
accept the key) before the first `make deploy` or `make bootstrap`.
Backups use their own R2 token, scoped to the backup bucket and kept only in `/etc/todopia/backup.env` (`.env`:
`BACKUP_R2_*`), never the attachments token in `TP_BLOB_*`, so a compromised service user cannot delete the dumps; an
optional 30-day bucket-lock rule on the backup bucket adds a second guard.

## Privilege model

The ssh user is a non-root admin account with passwordless sudo. Release files are owned by
root and read-only to the service user: `todopia` can execute binaries and read `web/`
but cannot modify them; Caddy can read `web/`.

## Invariants

- **Umami's first run (by hand, once):** add the DNS A record of `umami.todopia.app`, run `bootstrap.sh`, sign in at
  `https://umami.todopia.app` with Umami's default `admin` / `umami` and change the password at once, add the website
  `todopia.app`, put its id in `prod.env` as `TP_UMAMI_WEBSITE_ID` and restart `todopia-server`. Upgrading is a new
  `UMAMI_VERSION` and a re-run of `bootstrap.sh`.

- **Nothing here deploys itself.** A change to a unit is applied by re-running `bootstrap.sh`; a code or Caddyfile
  change by `make deploy` (host from `.env`) or `make deploy HOST=<ssh-host>` (`bootstrap.sh` installs the Caddyfile
  too, from its own checkout: run it from `main`, or the next release puts `main`'s back).
- After re-running `bootstrap.sh` with a changed unit, run `sudo systemctl restart todopia-server`
  (or ship the next release); bootstrap does not restart the app.
- `prod.env` values must be plain `KEY=value`: no quotes, spaces, `$` or `&` (it is parsed by both
  systemd and a shell during migrate, and they disagree on those). The one exception is a value with spaces but no
  `$`, `` ` `` or `\` inside double quotes (`TP_MAIL_PERSONAL_FROM="Name <addr>"`), which both read alike.
- Secrets never enter the repo; `prod.env` is filled by hand on the host.
- Web Push (M5c, spec A29): in prod the server and every worker command that reads config (`worker migrate` in
  `release.sh`, the `prune` and `trash-purge` timers) refuse to start without `TP_VAPID_PUBLIC_KEY`,
  `TP_VAPID_PRIVATE_KEY` (a fresh pair from `worker vapid-keys`, run once on any machine, kept only in `prod.env`) and
  `TP_VAPID_SUBJECT` (`mailto:<a monitored address>` or an `https:` URL; never `localhost`), and refuse
  `TP_PUSH_CAPTURE_FILE`. `prod.env.example` carries the three as empty placeholders. Nothing is provisioned yet.
  Rotating the pair is safe (browsers re-subscribe at their next start, spec A19) but every browser misses reminders
  until then.
- Attachments (M5d): in prod the server and every worker command that reads config (`worker migrate` in `release.sh`, the
  `prune`, `trash-purge` and `attachment-gc` timers) refuse to start without the five `TP_BLOB_*` values, so fill them
  before the first release that carries M5d, and set `TP_BLOB_ORIGIN` in `/etc/caddy/environment` (see the Caddyfile entry; without it the browser's CSP blocks the uploads). `worker blob-setup` then applies the bucket's CORS rule and On R2 an object-scoped token (Object Read & Write, the one `TP_BLOB_*` should hold) may not set CORS (`PutBucketCors` → 403): set the same rule (origin `TP_PUBLIC_ORIGIN`, methods PUT / GET / HEAD, header `Content-Type`, max age 3600) through the Cloudflare API with an account token that has Workers R2 Storage Edit (`PUT /accounts/{id}/r2/buckets/{bucket}/cors`), as on 2026-12-01, then run `blob-check`.
  `worker blob-check --origin https://todopia.app` checks the path end to end. Nothing is provisioned yet.
- Migrations run before the symlink switch, so they must be backward compatible with the previous release.

## Rollback

```bash
ssh <host> 'ls -1t /srv/todopia/releases'            # find the previous <sha>
ssh <host> 'sudo ln -sfn /srv/todopia/releases/<sha> /srv/todopia/current.new \
  && sudo mv -T /srv/todopia/current.new /srv/todopia/current \
  && sudo systemctl restart todopia-server'
# and the Caddyfile, if that release changed it (Caddyfile.prev is the one before the last release's install):
ssh <host> 'sudo sh /srv/todopia/releases/<failed sha>/install-caddyfile.sh --rollback'
```

Or `TP_RELEASE_REF=<sha> make deploy`, which rebuilds that commit and ships its Caddyfile.

## Restoring a database backup

Nightly dumps are in `r2:$BACKUP_BUCKET/db/` (30 days). `/usr/local/lib/todopia/restore-drill.sh` proves the newest one restores
(into a scratch database, never production). For a real restore, stop the server, fetch a dump with
`rclone copyto`, `pg_restore --clean --if-exists -d todopia` it as the `postgres` user, then:

After restoring a backup and BEFORE starting the server, bump every workspace's sync counter:

```sql
UPDATE workspace SET last_sync_id = last_sync_id + 1000000;
```

Why: the restored database is behind what clients have seen. Let `H` be a workspace's restored
head and `L` the head it had reached before the data loss. A client whose cursor `c` is at or
below `H` saw only changes that still exist, so it is safe. A client with `H < c <= L` holds
lost changes; right after the restore it gets ResetRequired (`since > last_sync_id`), but as
soon as new writes push the head past `c` it is no longer detected and silently skips the new
changes that reuse ids `H+1..c`, staying diverged forever.

The bump `B` turns that window into a guaranteed reset: after it, every client with `c <= L`
has a gap of at least `B - (L - H)`, so `B` must exceed the lost tail plus `MaxPullGap`
(10 000): `B > (L - H) + 10000`. The lost tail is rarely known exactly, so the runbook uses
1 000 000, which covers any realistic tail (`sync_id` is `bigint`). Every client then gets
ResetRequired and re-bootstraps from the restored data. If you know the tail can be larger,
raise `B` accordingly. (A workspace epoch would make this automatic; see
`docs/adr/0002-open-sync-risks.md`.)

## Prerequisite

DNS: A records for `todopia.app` and `www.todopia.app` must point at the server before
Caddy can obtain certificates.

## Dodo Payments

The till of the second site (ADR 0113). Nothing of it is done by a script: the steps are the owner's, in Dodo's dashboard.

1. **Products**, in live mode, under Chill Planner's brand, each a one-time payment in USD with "tax inclusive" on, no
   discount and no purchasing power parity:

   | Product | Price | Setting |
   |---|---|---|
   | Chill | $9.99 | `TP_DODO_PRODUCT_CHILL` |
   | The full version, 1 year | $29 | `TP_DODO_PRODUCT_YEAR` |
   | The full version, for good | "Pay what you want", minimum $10 | `TP_DODO_PRODUCT_FULL` |

   The server sets the third one's price for each checkout. It compares all three with its own prices when it starts; a
   difference is logged at Error ("Dodo's till stays shut") and Chill Planner sells nothing until it is right and the
   server was restarted.
2. **The website** chillplanner.com has to be approved for live payments (Dodo → the brand's website).
3. **An API key** of live mode with the right to write: `TP_DODO_API_KEY`.
4. **A webhook**, a new one beside any other: `https://todopia.app/api/billing/dodo/webhook` with the events
   `payment.succeeded`, `refund.succeeded`, `dispute.lost`, `dispute.accepted`. The address is todopia's on purpose: both
   sites are one server, and it works before chillplanner.com's DNS leads here. Its secret: `TP_DODO_WEBHOOK_SECRET`.
   **Apple Pay** in the form on our page needs the address verified: Dodo → Settings → Payment Methods → Apple Pay → Manage domains
   → chillplanner.com → Verify. The file Apple asks for is `web/public/chill/.well-known/` (Dodo's own, the same for every site).
5. `TP_DODO_MODE=live`, then a restart. `curl -s https://chillplanner.com/api/billing/offer` answers with `"chill"` when the
   till is open, `404` when it is not.

**Missed events:** Dodo retries a webhook that failed. For one that never came: `worker dodo-payments --id pay_…`, or
`--days 3` for every payment of the brand; what is known already changes nothing. A missed refund shows in its payment.

**The old Chill Planner server** keeps its own products, key and webhook until the switch. Dodo sends every event of the
business to every webhook: this server acknowledges the old products' events and keeps nothing of their payments; the old one
does the same with these. At the switch (DNS of chillplanner.com) only new sales move. Keep the old server, or at least its
database, until its buyers have accounts here: a refund or a dispute of an old payment is known to it alone.

**The CSP** of Chill Planner's host allows Dodo and not Paddle, todopia's the reverse (the last arguments of `import planner` in
the Caddyfile; `test-caddy.sh`): the form's frame and the wallet script come from `*.dodopayments.com`, the wallet buttons
need `pay.google.com` and `applepay.cdn-apple.com`. Dodo publishes no list; these are the hosts its library names
(`dodopayments-checkout` 2.3.0) and the ones the earlier site used.

**On a stand:** `TP_DODO_MODE=test` with a test key and test products. No webhook reaches a laptop: `worker dodo-payments --id`
reads the payment instead.
