# Open-source release — a clean public repository, licenses, self-host in one command

Status: approved by the owner (2026-12-04): a new GitHub organisation, specs and ADRs scrubbed in the public
repository, the legal pages' operator details as placeholders filled at release, the move of §3 (not a mirror). Implements the growth strategy's
[§5.1, §5.2 item 1, §5.4 item 3 and §5.6](2026-12-04-growth-strategy-design.md) for the launch week of
2026-12-15 → 12-17. This spec holds no personal data: it names the *kinds* of data the scrub removes, never the values.

## 1. Goal and scope

todopia's whole product (server, web, Android, iOS) becomes public under AGPL-3.0 in a **new GitHub repository made
from one clean snapshot** (no history), with the brand kept by a trademark policy, a self-host that starts with one
`docker compose up`, and a README that sells like a landing page. The public repository then becomes the source of
truth; private material moves to a small private repository beside it.

**In scope:** the snapshot's contents and the scrub (§2), the private repository and the agents' workflow after the
move (§3), the licenses and the asset check (§4), the self-host (§5), the README and the community kit (§6).

**Not in scope:** billing and the trial (their own session; the self-host only requires them **off when the Paddle keys
are unset**, §5.6), analytics, a CLA bot (strategy §5.4: when the first outside pull request arrives), prebuilt images
in CI (no hosted CI; the owner pushes images by hand, §5.7), a "custom server" sign-in in the store apps (strategy
§5.6: the first post-launch item if r/selfhosted asks).

**Done when:** the snapshot builds and its tests pass (`make check` in a fresh clone of it), `docker compose up` gives
a working instance on a clean machine (sign up, add a task, attach a picture, see it after a reload), the scrub report
is clean or every hit is resolved with the owner, and the README, issues and posts are drafted for the owner's review.
Nothing is pushed or posted without the owner's yes per action.

## 2. The snapshot

### 2.1 Approach: make `main` publishable, then copy it minus a short exclude list

The scrub happens **in `main`** (edits of specs, ADRs, AGENTS.md files and the legal pages, §2.3), so that the
snapshot is a pure copy: `git archive main` minus the paths of §2.2. One script, `scripts/oss/snapshot.sh <out-dir>`,
builds it and runs the checks of §2.4; it is rehearsed until the move day and run once more on that day, so whatever
lands in `main` until then is included without a second scrub. The public repository's first commit is that tree,
authored by the owner with their GitHub `noreply` address (a personal address in a public commit is personal data).

### 2.2 What stays out (moves to the private repository, §3)

| Path | Why |
|---|---|
| `docs/plans/` | implementation plans and launch / account notes: account ids, the server's address, the owner's paths and machines |
| `docs/HANDOFF.md` | the owner's standing instructions, account steps, branch states; split in §3.2 |
| `docs/specs/2026-12-01-launch-plan-design.md`, `docs/specs/2026-12-04-growth-strategy-design.md` | business plan, revenue goal, runway, channel tactics: not code documentation, and a growth plan published in the repo the posts link to would read as astroturfing |
| `docs/android/release-checklist.md`, `play-listing.md`, `data-safety.md` | store-account procedure (key paths, console steps); the public privacy text lives at `/privacy` |
| `.claude/` | per-machine launch configuration with absolute paths |
| `scripts/check-daily.sh`, `check-daily-known.txt`, `daily-fix.sh` | the owner's launchd and agent tooling for this machine (§3.3 keeps them working from the private repository) |
| `scripts/rename-to-todopia.sh`, `scripts/rename-folders-to-todopia.sh` | one-time migration tools for pre-rename branches; useless outside this machine |
| `.env*` except `.env.example` | secrets (already gitignored; the script refuses to copy any) |

Everything else goes in: `server/`, `web/`, `apps/`, `proto/`, `deploy/`, `scripts/` (but the above),
`docs/specs/` (but the two above), `docs/adr/`, `docs/design/`, `docs/android/README.md` and `privacy-policy.md`,
the root files.

### 2.3 What is scrubbed in place (in `main`, before the snapshot)

| Kind | Where today | Treatment |
|---|---|---|
| The operator's name, registration number and postal address | `web/privacy`, `web/terms`, `web/refund`, `web/src/landing/legal.test.ts` | the pages carry placeholders (`{{LEGAL_NAME}}`, `{{LEGAL_IDNO}}`, `{{LEGAL_ADDRESS}}`); `deploy/release.sh` fills them from the private `.env` (`LEGAL_*`, already there) and refuses to release with one unfilled; the test asserts the placeholders and the fill. The live site is unchanged. |
| The owner's e-mail addresses | ADR 0041, one spec | replaced by a role (`the owner's address`) |
| Absolute paths of the owner's machine (`/Users/<name>/…`) | ADRs, specs | repo-relative paths |
| The server's IP address, cloud account / project / zone ids, store ids | plans only today | the checks of §2.4 fail on any |
| The owner's other product, devices, subscriptions, folders | specs, AGENTS.md files | neutral wording where it is personal (`the owner's phone` stays: it says nothing about who) |
| Root `AGENTS.md` "Status" paragraph | names private branches "awaiting the owner's check" | shortened to the shipped features and a pointer to `docs/specs/`; branch states move to the private HANDOFF (§3.2) |

The public `hello@todopia.app` and the domain stay: they are the product's public contact.

### 2.4 Checks the script runs on the snapshot (all must be clean)

1. `gitleaks dir` with the repository's `.gitleaks.toml` (no history to scan: the snapshot has none).
2. **Personal-data patterns** from a pattern file that lives only in the private repository
   (`oss/pii-patterns.txt`: the owner's name and surname, addresses, registration number, the server's IPv4/IPv6,
   personal e-mail domains, account / project / zone ids, the Apple Team ID, signing fingerprints, `/Users/` paths,
   the other product's name). It is private because the patterns are the data. Any hit fails the script with the
   file and line.
3. **Generic patterns** kept in the public script: any IPv4 outside the documentation ranges
   (192.0.2.0/24, 198.51.100.0/24, 203.0.113.0/24), loopback and private ranges and the few public resolvers tests
   use; any e-mail outside `example.com`/`example.org`/`*.test`/`hello@todopia.app`; `BEGIN … PRIVATE KEY`.
4. No file larger than 10 MB, no `.env` (but `.env.example`), no `keystore.properties`, `*.jks`, `*.p8`, `*.mobileprovision`.

The report (`oss-report.md` beside the snapshot, never committed) lists every hit with its resolution; the owner
reviews it before the first push.

## 3. After the move: two repositories

### 3.1 The repositories

- **Public** `github.com/<org>/todopia` (an organisation, so the project can move and grow without the owner's
  personal account in its URL; the name is the owner's call). Default branch `main`. The source of truth for code,
  specs and ADRs.
- **Private** `github.com/<owner>/todopia-private`, a small repository: `HANDOFF.md` (the private half), `plans/`,
  `growth/` (the strategy, the funnel tables, the drafts of posts), `launch/` (account notes), `oss/pii-patterns.txt`,
  `machine/` (the daily check and fixer scripts and their known-failures list).
- **The old repository** is archived on GitHub (read-only, private), kept for its history. Branches still open on the
  move day (e.g. `polish/multi-select`, `ios/foundation` follow-ups) are carried over as patches
  (`git diff main...<branch> | git apply` in the new clone), one branch at a time, after the owner says which.

### 3.2 HANDOFF split

- Public: `CONTRIBUTING.md` (setup, the process, tests, layering, how to propose a change) and root `AGENTS.md`
  (principles, architecture, invariants, commands): everything an outside contributor or their agent needs.
- Private: `todopia-private/HANDOFF.md` — the owner's standing instructions (Russian in chat, battery rule, model
  policy, never push without a yes), production and account state, branch states, open follow-ups that name accounts.
  Agents find it through `CLAUDE.local.md` in the public checkout (gitignored; Claude Code reads it automatically):
  one line pointing at `../todopia-private/HANDOFF.md` and the memory directory. Other agent CLIs get the same pointer
  in their local equivalent.

### 3.3 Daily check and fixer

They run from the private repository against the public checkout: `todopia-private/machine/check-daily.sh` takes the
public clone's path (default `~/todopia`), keeps its own worktree `../todopia-daily` as today, and writes reports and
fix branches as today. Fix branches are local and never pushed, as now. The launchd agent is re-installed once on the
move day.

### 3.4 Move-day order (each push is a separate yes from the owner)

1. Merge the open-source branch into `main` of the old repository (owner's yes).
2. Run `scripts/oss/snapshot.sh`; the owner reads the report.
3. Create the private repository from the private paths (owner's yes for the push).
4. Create the public repository and push the snapshot (owner's yes).
5. Re-clone `~/todopia` from the public repository, add `CLAUDE.local.md`, re-install the daily check.
6. Archive the old repository (owner's yes).

## 4. Licenses

- `LICENSE`: the GNU AGPL-3.0 text, unmodified. A short header comment is **not** added to every source file (the
  root LICENSE and `package.json` / `go.mod`-adjacent notices are enough; a per-file header is churn).
- `TRADEMARK.md`: *todopia*, the logo, the mascot's character, the app icons and the recorded voices identify the
  official project. Allowed without asking: running unmodified official builds or images (self-hosted instances look
  like todopia), saying a product is "based on todopia", linking. A fork that **redistributes a modified product or
  runs it as a service for others** replaces the name, logo, icons, mascot and voices and does not imply endorsement.
  Code identifiers (`todopia.sync.v1`, `com.todopia.app`, `TP_*` env names) may stay: they are not trademark use.
- `LICENSE-ASSETS`: the files the brand consists of (listed by path in the file: `web/public/logo.webp`, favicons,
  `web/public/app-icons/`, `docs/design/brand/`, the Android launcher mipmaps and iOS app-icon sets, the sleigh-bell
  recordings in their three copies, the landing's media) are © the owner, all rights reserved except: they may be
  copied and run **unmodified, as part of todopia** (source or official builds); everything else needs written
  permission. AGPL §7 allows declining trademark rights; the asset files are separate works aggregated with the code.
- **The asset check** (§4.1) is a table in `docs/licenses.md` (public), one row per bundled third-party asset family.

### 4.1 Third-party assets to check

| Family | Where | Expected | To verify |
|---|---|---|---|
| Web fonts (14 families via `@fontsource`) | `web/package.json` | SIL OFL 1.1 each | each package's `LICENSE` |
| iOS bundled fonts (same families, woff2 + license txt) | `apps/ios/TodopiaUI/Sources/TPDesign/Fonts` | OFL 1.1 | the `.txt` beside each |
| Android fonts | downloadable Google Fonts (`font_certs.xml`), none bundled | OFL | nothing bundled |
| Icons | Feather (MIT), two Lucide (ISC), copied into `ui/icons.ts` and feature constants; Android `DopeIcons` | MIT / ISC | notices kept in `docs/licenses.md` |
| Sounds | sleigh bells = the owner's recording (themes spec); every other voice synthesized in code | owner's | confirm with the owner; none downloaded |
| Cover photos | Unsplash, hotlinked by URL with attribution (Unsplash License; the API's terms) | Unsplash License | the demo's photos are hotlinked, not bundled; the landing media show them inside product screenshots |
| E2E cover fixtures | `web/e2e/fixtures/covers` | generated by `web/scripts/make-cover-fixtures.mjs` | confirm deterministic generation |
| Design study images | `docs/design/task-cover/*.jpg` | screenshots with Unsplash photos | Unsplash License |
| GeoNames index | embedded in the server (`platform/places`) | CC BY 4.0, attribution required | attribution in `docs/licenses.md` and the weather settings |
| MET Norway forecasts | fetched at runtime | CC BY 4.0 / NLOD, attribution | attribution present in the UI |
| Mascot | drawn in code (`web/src/lib/mascot`, three.js MIT) | the code AGPL, the character a trademark | — |
| Code dependencies | npm, Go modules, Gradle, SwiftPM | all AGPL-3.0-compatible (MIT, BSD, ISC, Apache-2.0, MPL-2.0, OFL) | `pnpm licenses list`, `go-licenses report`, Gradle and SwiftPM manifests; any GPL-incompatible or non-commercial license is a blocker |

## 5. Self-host in one command

### 5.1 Shape

`selfhost/` holds the self-host: `compose.yaml`, `.env.example`, `Caddyfile`, `README.md` (the deploy docs).
A root `Dockerfile` builds two targets from one source tree:

- `todopia` — `server` and `worker` (static Go binaries, `CGO_ENABLED=0`) on a small base with a shell (the
  entrypoints are shell scripts).
- `todopia-web` — `caddy:2-alpine` with the built `web/dist` and the self-host Caddyfile.

Services in `compose.yaml`:

| Service | Image | Role |
|---|---|---|
| `init` | `todopia` | one-shot: generates the instance's secrets into the `secrets` volume on first start (Postgres password, the S3 key pair and SeaweedFS identity, the VAPID pair, the calendar token key), waits for Postgres, `worker migrate`, `worker blob-setup`; idempotent on every start |
| `postgres` | `postgres:17` | `POSTGRES_PASSWORD_FILE` from the secrets volume; internal network only |
| `s3` | `chrislusf/seaweedfs` (the dev pin) | identity file from the secrets volume; internal network only |
| `server` | `todopia` | `TP_ENV=prod`, reads the generated secrets and `.env`; starts after `init` completed |
| `scheduler` | `todopia` | runs `worker prune`, `trash-purge`, `attachment-gc` daily (production's systemd timers) |
| `web` | `todopia-web` | the only published port; serves the app, proxies `/api`, `/sync`, `/healthz` to `server` and the attachment bucket's path to `s3` |

The only values a self-hoster sets: `TP_PUBLIC_ORIGIN` (default `http://localhost:8080`), optionally `TP_SITE`
(a domain → Caddy gets a certificate), the SMTP settings and `TP_ADMIN_EMAIL`. Everything optional is documented in
`selfhost/README.md` with how to get the key: Google / GitHub / LinkedIn sign-in, Google Calendar
(`TP_CALENDAR_*`), Unsplash covers, the storage quota.

### 5.2 Mail through SMTP (`platform/mail`)

A new `NewSMTP(host, port, username, password, tls, from)` sender beside Resend and SES: `net/smtp` with
`tls=starttls` (default, port 587), `tls=implicit` (465) or `tls=none` (a local relay only); 10 s timeout as the
others; never logs bodies. Config: `TP_SMTP_HOST`, `TP_SMTP_PORT`, `TP_SMTP_USERNAME`, `TP_SMTP_PASSWORD`,
`TP_SMTP_TLS`. `newMailSender` picks SES, then Resend, then SMTP; in prod one of them is required, **or** the explicit
`TP_MAIL_LOG=true`, which keeps the log sender in prod and prints a warning at start: the sign-in codes then appear in
`docker compose logs server`. The self-host `.env.example` ships with `TP_MAIL_LOG=true` commented in and the SMTP
lines commented out, so a first `docker compose up` on a laptop works without a mail account; the README says to
switch to SMTP before anyone else signs up.

### 5.3 Attachments behind the same origin

The browser uploads to and downloads from presigned URLs. In the self-host the bucket is served **through `web`, on
the app's own origin** (path-style `https://<site>/<bucket>/<key>?X-Amz-…`): no second port, no CORS, no CSP change.
That needs one addition to `platform/blob`: an optional **public endpoint** (`TP_BLOB_PUBLIC_ENDPOINT`) used only to
presign, while the server's own calls (HEAD, GET, delete, bucket setup) keep using `TP_BLOB_ENDPOINT`
(`http://s3:8333` inside the network). Caddy forwards with the original `Host` header, so SeaweedFS verifies the
signature it was made for. Production is unchanged (the variable is unset; presigning uses the one endpoint as now).

### 5.4 Prod mode on plain HTTP

`TP_ENV=prod` marks cookies `Secure`. Browsers accept `Secure` cookies on `http://localhost`, so a laptop try works;
a LAN address over plain HTTP would not. The rule becomes **Secure when `TP_PUBLIC_ORIGIN` is https** (production is
https, so nothing changes there); the README recommends a domain with HTTPS (Caddy does it automatically with
`TP_SITE`), required anyway for push notifications and the installable PWA.

### 5.5 Other self-host details

- `/` redirects to `/app/` in the self-host Caddyfile (the landing sells the cloud); `/privacy`, `/terms`, `/refund`
  are not served there (they describe the todopia cloud).
- The CSP's `connect-src` names `wss://todopia.app` today; the Caddyfile takes the origin from an environment value
  (`TP_WS_ORIGIN`, defaulting to production's) so the self-host and production share one policy text.
- The account e-mail's "sign up at todopia.app" and the weather User-Agent's contact URL use `TP_PUBLIC_ORIGIN`.
- `TP_VAPID_SUBJECT` = `mailto:$TP_ADMIN_EMAIL`, else the public origin when it is https, else
  `mailto:admin@example.com` (push services only check the form; the README says to set the address).

### 5.6 Billing off

Self-host sets no Paddle keys; the billing session's gate must treat that as "every account unrestricted" (told to
that session on 2026-12-04). The compose test of §5.8 asserts a new account can create, edit and sync after the
trial's length would have passed (the server clock is not moved; the assertion is that no gate exists without keys).

### 5.7 Images

`compose.yaml` names `ghcr.io/<org>/todopia` and `…/todopia-web` with a `build:` section, so `docker compose up --build`
works from a clone and `docker compose pull && docker compose up -d` works once the owner pushes images (a
`scripts/oss/push-images.sh` for linux/amd64 and arm64; each push is the owner's yes). The launch posts quote the
`--build` path until images exist.

### 5.8 Tests

- `platform/mail`: the SMTP sender against an in-process fake SMTP server (STARTTLS, implicit TLS, AUTH PLAIN, a
  refused recipient becomes an error without the body).
- `platform/config`: the new variables (SMTP all-or-nothing, the TLS enum, `TP_MAIL_LOG` in prod, the public blob
  endpoint's form), the Secure rule.
- `platform/blob`: presigning with a public endpoint yields its host; an upload through a Host-preserving proxy to
  the SeaweedFS stand-in succeeds (integration).
- `scripts/oss/test-selfhost.sh`: `docker compose up --build` in a temp copy, waits for `/healthz`, signs up through
  the API with the code read from the logs, creates a task over the sync socket (the web's sync test harness), uploads
  an attachment through the presigned URL, restarts the stack and reads both back; runs in `make check-repo`? **No**:
  it builds two images (minutes, battery); it is a separate `make test-selfhost`, run before the move and before each
  image push.

## 6. README and community kit

- **README** as a landing page (Nevo's shape, adapted): centred logo and the line *"todopia — the open-source TickTick
  alternative: tasks on your calendar, instant, with native apps"*; badges (AGPL-3.0, stars); links to the cloud and
  the live demo with UTM (`?utm_source=github&utm_medium=readme&utm_campaign=wave1-2026-12`); three GIFs (drawing a task
  on the calendar, themes and their completion moments, the TickTick import); features in short lines; *Cloud vs
  self-host* table (the cloud sells convenience: sync, the store apps signed in, push, Google Calendar and covers
  without keys, backups); Quick start (four commands); honest notes (the store apps use the todopia cloud at launch;
  self-hosters use the web app as a PWA or build Android from source; iOS is in the repo, App Store later; built by
  one person with AI agents, with a link to how); tech stack; contributing; license and trademark.
- **GIFs** recorded with `web/scripts/landing-media.mjs` in the foreground (agent memory: it stalls in the background),
  converted to GIF/WebP under 5 MB each, stored in `docs/readme/` (they are brand assets: `LICENSE-ASSETS`).
- **`CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`** (Contributor Covenant 2.1), **`SECURITY.md`** (report to
  `hello@todopia.app`, no public issues for vulnerabilities), **issue templates** (bug, feature, `config.yml` pointing
  questions to Discord). Unlike Postiz, AI-assisted pull requests are welcome if the author has read and tested them
  (the project itself is built that way).
- **10–20 "good first issue" drafts** in `todopia-private/growth/oss/issues.md` (the owner files them after the push).
- **Discord channel list**, **Show HN**, **r/selfhosted**, **Lemmy** and **one dev.to article** drafts in
  `todopia-private/growth/oss/` (until the private repository exists: in the shared notes folder and this branch's
  `docs/plans/`, which stays private). The owner posts; agents never post.

## 7. Risks

| Risk | Mitigation |
|---|---|
| A personal value survives the scrub | private pattern file + generic patterns + gitleaks; the owner reads the report; the first push is the owner's |
| A hit in a binary file (EXIF in a JPEG, metadata in a PNG) | the script strips metadata from every image (`exiftool -all=` where present) and greps the remaining strings |
| Branches merged into the old `main` after the snapshot | the move day is one sitting; anything after it lands in the public repository |
| Self-hosters expect prebuilt images | the README's `--build` path works; images pushed on the owner's yes before the r/selfhosted post |
| Store apps cannot point at a self-host | said plainly in the README and the posts; custom-server sign-in is the first follow-up if asked |
| Agents in the public repo leak private context into commits | `CLAUDE.local.md` says private notes never enter the public repo; the snapshot script's pattern check doubles as a pre-push check (`scripts/oss/check-public.sh`, run by lefthook on `pre-push`) |
