# Self-hosting todopia

todopia runs on your own machine or server with Docker Compose: the Go server, PostgreSQL, SeaweedFS (S3-compatible
storage for attachments) and Caddy in front. Every secret is generated on the first start. The self-hosted version is
the whole product, free: every theme, attachments, reminders, the TickTick import.

## Quick start (your computer)

```bash
git clone https://github.com/todopia-app/todopia.git
cd todopia/selfhost
docker compose pull
docker compose up -d
```

Open <http://localhost:8080>, create an account, and read the sign-in code from the log:

```bash
docker compose logs server | grep "todopia code"
```

That is all for a try on your own machine. Before anyone else signs up, set up mail (below).

Needs Docker with Compose v2 and 1 GB of disk; the running stack uses ~300 MB of RAM. The images
(`ghcr.io/todopia-app/todopia` and `todopia-web`, linux/amd64 and arm64) are prebuilt; to build them from your checkout
instead (a fork, local changes), run `docker compose up -d --build` (a few minutes, about 2 GB of RAM).

## On a server with a domain

1. Point a DNS `A` (and `AAAA`) record at the server.
2. In `selfhost/.env` (copy `.env.example`):

   ```bash
   TP_PUBLIC_ORIGIN=https://tasks.example.com
   TP_SITE=tasks.example.com
   TP_HTTP_PORT=80
   TP_HTTPS_PORT=443
   TP_ADMIN_EMAIL=you@example.com
   ```

3. `docker compose pull && docker compose up -d`. Caddy gets a Let's Encrypt certificate on the first request.

HTTPS is needed for push reminders, for installing todopia as an app (PWA) and for signing in from another device on
your network (browsers keep the session cookie only on `https` or `localhost`).

Behind your own reverse proxy (Traefik, nginx, another Caddy): keep `TP_SITE` unset (Caddy then serves plain HTTP on
`TP_HTTP_PORT`), proxy your domain to it with WebSocket support and the original `Host` header, and set
`TP_PUBLIC_ORIGIN` to the public `https://` address.

## Mail

Sign-in codes, password resets and account e-mails need SMTP. Without it the codes go to the server's log
(`TP_MAIL_LOG`), which is fine only for yourself. Any provider works:

```bash
TP_SMTP_HOST=smtp.example.com
TP_SMTP_PORT=587            # 465 with TP_SMTP_TLS=implicit
TP_SMTP_USERNAME=...
TP_SMTP_PASSWORD=...
TP_SMTP_TLS=starttls        # starttls (default), implicit or none (a relay on your own network only)
TP_MAIL_FROM=todopia <todopia@example.com>
```

With mail configured, every account also gets the weekly report (your week in numbers, Mondays); each person turns it off in
Settings or with the link in the mail. `TP_MAIL_WEEKLY_DAILY_CAP` (optional) caps the reports sent per day; `TP_MAIL_WEEKLY=off` turns the report off for the whole instance.

Then `docker compose up -d` to apply.

## Optional features

Each needs a key from the provider; leave them unset and the feature is simply off.

| Feature | Settings | Where to get them |
|---|---|---|
| Sign in with Google | `TP_GOOGLE_CLIENT_ID`, `TP_GOOGLE_CLIENT_SECRET` | Google Cloud console → APIs & Services → Credentials → OAuth client (Web). Redirect URI: `<origin>/api/auth/oauth/google/callback` |
| Sign in with GitHub | `TP_GITHUB_CLIENT_ID`, `TP_GITHUB_CLIENT_SECRET` | GitHub → Settings → Developer settings → OAuth Apps. Callback: `<origin>/api/auth/oauth/github/callback` |
| Sign in with LinkedIn | `TP_LINKEDIN_CLIENT_ID`, `TP_LINKEDIN_CLIENT_SECRET` | LinkedIn developer portal, "Sign In with LinkedIn using OpenID Connect". Redirect: `<origin>/api/auth/oauth/linkedin/callback` |
| Outlook, iCloud and other calendars by their link | nothing: on by default | The server fetches the links itself, public `https` addresses only |
| Google Calendar beside your tasks | the Google client above, plus `TP_CALENDAR_POLL=5m` unless the origin is public `https` | In the same Google Cloud project enable the Google Calendar API, add the `calendar.readonly` scope to the consent screen and the redirect URI `<origin>/api/calendars/google/callback`. While the consent screen is in "Testing", add your Google accounts as test users |
| Import from Microsoft To Do | `TP_MICROSOFT_CLIENT_ID`, `TP_MICROSOFT_CLIENT_SECRET` | <https://entra.microsoft.com> → App registrations → New registration, account type "Any Entra ID Tenant + Personal Microsoft accounts". Redirect URI (Web): `<origin>/api/import/microsoft-todo/callback`. API permission: Microsoft Graph, delegated, `Tasks.Read`. The secret expires after 24 months at most |
| Cover photos (Unsplash) | `TP_UNSPLASH_ACCESS_KEY` | <https://unsplash.com/developers> → New application → Access Key (the demo tier's 50 requests an hour is plenty for a family) |
| More storage per user | `TP_STORAGE_QUOTA_BYTES` (default 1 GiB), or per user: `docker compose exec server worker storage-quota you@example.com 10GB` | — |

Push reminders work without any key: the instance's Web Push keys are generated on the first start.
Weather uses MET Norway's free forecast (no key) and needs outbound HTTPS from the server.

## The mobile apps

The Android and iOS apps in the stores talk to the todopia cloud. On a self-hosted instance use the web app: it works
on phones and installs from the browser ("Add to Home screen") once the instance is on HTTPS. You can also build the
Android app from `apps/android` against your own server (`-Ptp.serverUrl=` — see `apps/android/AGENTS.md`).

## Updating

```bash
git pull
docker compose pull
docker compose up -d
```

`latest` is the newest published build; `TP_VERSION=<tag>` in `.env` pins one (each image is also tagged with its
commit, e.g. `7652bca1af13`). Database migrations run when the server starts. Read the release notes before a jump of several versions.

## Backups

Three volumes hold everything: `pgdata` (your tasks), `s3data` (attachments) and `secrets` (the generated keys,
including the database password). Back up all three together: without `secrets` the stack generates a new database
password that the existing `pgdata` does not accept, and the server cannot start until you restore the volume.

```bash
docker compose exec -T postgres pg_dump -U todopia -Fc todopia > todopia-$(date +%F).dump
docker run --rm -v todopia_s3data:/data -v "$PWD":/out alpine tar czf /out/s3data-$(date +%F).tgz -C /data .
docker run --rm -v todopia_secrets:/data -v "$PWD":/out alpine tar czf /out/secrets-$(date +%F).tgz -C /data .
```

Restore into a fresh stack: start it once (`docker compose up -d`), stop the server, `pg_restore --clean --if-exists`
the dump, untar the two archives into their volumes, start again. After restoring an older dump, bump the sync
counters before starting the server so every device re-syncs (see `deploy/AGENTS.md`, "Restoring a database backup").

## Maintenance commands

```bash
docker compose ps                                   # health of every service
docker compose logs -f server                       # the server's log (JSON)
docker compose exec server worker storage-quota you@example.com 10GB
docker compose down                                 # stop (data stays in the volumes)
```

The `scheduler` service runs the daily jobs: pruning old sync history, emptying trash older than 30 days and removing
unreferenced attachments.

## Troubleshooting

- **The page loads but nothing saves / "offline":** `TP_PUBLIC_ORIGIN` must be exactly the address in the browser's
  bar (scheme, host and port); the sync socket checks it.
- **Signed out after every reload on a LAN address:** use HTTPS (the session cookie needs it outside `localhost`).
- **Attachments fail to upload behind your own proxy:** the proxy must pass the `Host` header unchanged (the upload
  URL is signed for it) and allow request bodies of your largest file.
- **Behind an HTTP proxy that Docker injects into containers:** the compose file already sets `NO_PROXY` for the
  internal services.
