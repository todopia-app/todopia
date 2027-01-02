# AGENTS.md

Guidance for AI agents working in this repository. `CLAUDE.md` is a symlink to this file.

## Working principles

- **Foundation first.** "You cannot build a skyscraper without a solid foundation." The
  architecture in [docs/specs/2026-11-11-foundation-design.md](docs/specs/2026-11-11-foundation-design.md)
  is load-bearing: features plug into its seams (commands, mutations, layers). If a feature
  does not fit, stop and raise it — do not bolt on a special case.
- **No overengineering, no shortcuts.** Don't build infrastructure before a concrete need
  (note the seam instead), and don't ship "for now" hacks. Build each feature correctly.
- **Product quality bar (owner, every client: web, server, Android, iOS).** Hundreds of thousands of people
  will use todopia, so:
  - **Maximum performance — performance is a feature:** the UI never waits on the network; instant UI
    (60–120 Hz, no dropped frames), fast cold start, small memory. Every change respects the budgets —
    measured, never guessed: foundation spec §12.1 (web, server), `docs/specs/2026-11-22-android-design.md`
    §12.1, `docs/specs/2026-11-27-ios-design.md` §11.1.
  - **Maximum stability:** never lose a user's data (unsent edits, captures), no crash from bad input or synced
    data, failures caught only at seams and reported — never swallowed (`try?`, an empty `catch`, `runCatching`).
  - **Everything covered by tests:** every change ships with tests that would fail without it (pure logic →
    unit, sync / storage → integration, flows → e2e / UI tests); a bug fix starts with a failing test.
    Ports between clients stay test-for-test and bound by the shared corpora in `proto/testdata/`.
- **Surgical changes.** Clean up what your change orphaned; leave unrelated code alone.
- **English only** in code, comments, identifiers, docs and commits.

## What this is

`todopia` ([todopia.app](https://todopia.app)) is an open-source, calendar-first planner (AGPL-3.0):
a TickTick alternative with Linear's qualities — keyboard-first, instant, simple design.
Web (Svelte 5 SPA), native Android and iOS clients; macOS later.

**Status:** v1 is built and live at [todopia.app](https://todopia.app): the web app, the Go server, Android (closed
testing on Google Play) and iOS (App Store later), a one-command self-host (`selfhost/`). Every feature has a spec in
`docs/specs/` (one per milestone or feature, milestones in the foundation spec §13) and every decision after the
foundation spec an ADR in `docs/adr/`; read the spec of the area you touch and the `AGENTS.md` of its directory.

### Product (v1)

- **Calendar** — Day (`d`), Week (`w`), Multi-day (`m`, N days). Pinch-zoom of the time axis.
  Drag on an empty slot to create a task of any duration; drag to move; drag top/bottom to
  resize in time; drag left/right to stretch over days (header bars; drag-to-create opens a
  draft — ADR 0012); ⌥-drag copies (⌘ / Ctrl held mid-drag for one-minute steps — ADR 0025). Click → mini popover editor;
  double-click → full-screen modal (× or `Esc` closes). Checkbox completes. Header (all-day
  lane) holds tasks without a time; clicking an empty header cell creates one; the header is
  resizable.
- **Lists** (right sidebar) — Inbox + custom lists, nested up to 10 levels, each with a color.
  Grouping by List / Tag / Priority. Tasks drag between lists and reorder; several lists are selected with ⌘ / Shift
  and dragged or deleted at once (ADR 0039).
- **Tasks** — title, markdown description, attachments (screenshots, voice, files), reminders,
  repeat (by due date / by completion), priority (High/Medium/Low/None), tags, subtasks
  (≤ 10 levels), status `backlog | todo | done | wont_do | note` (won't do: closed without being done — ADR 0035; a note: no checkbox, no date, made by Convert to note — ADR 0030 — or on the Notes page, which shows every note as a card, pinned ones first — ADR 0102).
- **Goals** — one kind (ADR 0100): measured by its steps, which are tasks, or by a number moving from a start to a target
  (50,000 subscribers, $10k a month), logged by hand, drawn as a road with milestones; pace, plan and forecast; a reason
  and a life area (ADR 0069; web first, the phones later).
- **AI assistants** — Claude, ChatGPT, Gemini and the coding agents connect from Settings → AI assistants (`/ai` shows
  the steps); the assistant reads and changes the plan and the life pages through the sync engine as the person, and every
  change it makes can be undone from Settings for 30 days; what it deletes from Trash on the person's yes is gone; it does what the person can but for
  what would widen its own access, and whether it sees Money and Journal the person says when connecting or in Settings (ADR 0101, ADR 0103) ([spec](docs/specs/2026-12-13-ai-assistants-design.md), ADR 0071,
  ADR 0072).
- **Raycast quick add** — a Raycast extension (`integrations/raycast/`): a hotkey adds a task to the Inbox from any app on
  the Mac, kept in Raycast until todopia has it; it signs in and writes as an AI assistant does
  ([spec](docs/specs/2026-12-16-raycast-extension-design.md), ADR 0080).
- **Life pages** — beside the calendar, behind a side menu that Settings hides: Today (a scene per theme where habits
  grow, water, sleep, mood, breathing), Goals, Journal, Books (covers, drag and drop between shelves; the person's own EPUB, FB2, PDF and TXT read in place, ADR 0114), Money (spending and budgets; accounts in several currencies, ADR 0099), Pinboard,
  Notes, Weekly check-in, Keepsakes; one planner with the calendar: their tasks are todopia's
  ([spec](docs/specs/2026-12-31-life-design.md), ADR 0096, ADR 0097; web only).
- **29 languages** in the web app (ADR 0098).
- **Backlog** (as in Linear), **Trash** (30 days), **Search** (`⌘F`), **Command palette**
  (`⌘K` — every feature and setting), **Undo/Redo** (`⌘Z` / `⇧⌘Z`), new task (`c`).
- **Accounts** — email + password, Google, GitHub, LinkedIn. A 14-day trial without a card, then Pro (monthly or yearly)
  or the Founding Lifetime, through Paddle; or Chill, bought once: everything but calendars from other apps, AI assistants
  and imports (ADR 0110); an account without access stays readable and exportable, its edits pause
  (ADR 0064). Self-host is free: with no Paddle keys (`TP_BILLING=off`) every account is unlimited.

## Prerequisites

- go 1.27, node 24, pnpm 11.7
- Docker (integration tests, `make test-deploy` Caddy test, dockerized shellcheck fallback)
- lefthook (`lefthook install` once per clone), gitleaks, golangci-lint v2
- iOS (apps/ios only): Xcode 27.2 (`DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer` — the scripts set it) —
  apps/ios/AGENTS.md
- Android (apps/android only): JDK 21 (`brew install openjdk@21`) and the Android command-line tools
  (`brew install --cask android-commandlinetools`, platform 37.2, an arm64 system image) — apps/android/AGENTS.md
- Playwright chromium and webkit: `cd web && pnpm exec playwright install chromium webkit` (WebKit runs
  the calendar's browser tests and the schedule panel's, project `browser-webkit`, and their e2e
  specs, project `auth-webkit`)

## Architecture in one screen

Local-first. All of a user's data lives on the client (in-memory store + IndexedDB); the UI
reads and writes it synchronously. A Linear-style sync engine sends **mutations** to the Go
server over WebSocket (Protobuf) and receives **deltas** back. The server orders, validates
and persists changes in PostgreSQL; it is the authority.

```
proto/     Protobuf schema — the wire format for every client (TS, Go, Kotlin via Wire, Swift via swift-protobuf)
server/    Go: cmd/server, cmd/worker, internal/<block>/<pkg>, migrations/
web/       Svelte 5 SPA: src/lib/<layer>/..., src/app/, src/landing/ (todopia.app), src/landing-chill/ (chillplanner.com)
apps/android/  the Android client (Gradle; its own layering table, apps/android/AGENTS.md)
apps/ios/      the iOS client (two Swift packages + an Xcode project; its own layering table, apps/ios/AGENTS.md)
deploy/    Caddy, systemd units, release scripts (Hetzner CX23, no Docker in prod)
selfhost/  Docker Compose self-host in one command (Dockerfile at the root; selfhost/AGENTS.md)
integrations/raycast/  the Raycast extension: Quick Add from any app (standalone npm package, MIT; its own AGENTS.md)
docs/      specs/ (one per milestone/feature), adr/ (decisions after the foundation spec)
```

### Server layers (a block imports only blocks strictly below it)

```
6 api       HTTP/WS handlers, middleware
5 notify    reminders, Web Push
5 imports   readers of other tools' data (the TickTick backup, Todoist's files, a Microsoft To Do account, …) → a source-neutral snapshot; a planner and a runner write it (ADR 0037)
5 billing   access (the synced entitlement), the trial, Paddle, the Founding Lifetime ladder (ADR 0064)
5 growth    funnel analytics: the goals per channel sent to the self-hosted Umami (spec 2026-12-04-funnel-analytics-design.md)
5 assistants the AI assistants' work on the plan: their tools (served at /mcp) and the action log their changes are undone from (ADR 0072)
4 sync      mutation apply, change log, hub, bootstrap
3 planner   pure domain: workspace, list, task, tag, attachment, schedule, recurrence, series, reminder, trash
2 identity  accounts, passwords, OAuth, sessions
1 platform  config, db (pgx + sqlc), pb (generated), blob (R2), mail, push, ratelimit, log
```

### Web layers (a layer imports only layers below it; features never import each other)

```
7 app · 6 features/* · 5 widgets · 4 commands · 3 model, search, life · 2 sync, auth, ui, push, blob, imports, assistants, calendars, mascot, weather, billing, stats · 1 core
```

`src/sw/` (the service worker, built to `/app/sw.js`) is a standalone root: it imports nothing from `src/lib`,
`src/app` or `src/landing`, and nothing imports it (rule `sw-is-standalone`).

Both are enforced mechanically (depguard + `internal/platform/arch/layering` on the server,
dependency-cruiser on the web). **Adding a package or directory means adding it to the
layering table.** Every block, layer and feature directory has its own `AGENTS.md`:
what it is · layer · may import · must not import · invariants · non-obvious facts.

## Invariants (always true)

1. **The UI never awaits the network** for reading or writing user data.
2. **Every user action is a Command** in the registry (`web/src/lib/commands`). Shortcuts,
   `⌘K`, context menus and undo are derived from it. A setting that is not a command does not exist.
3. **Every data change is a Mutation through the sync engine.** No feature writes the store
   directly or calls an endpoint to change an entity. Without access (billing) the server refuses every mutation but
   `user_settings` with `REJECT_CODE_PAYMENT_REQUIRED`, the one reject that does not roll back: the client holds the
   mutation in its outbox and overlay and resends it once its entitlement allows editing; the runner refuses such
   commands up front by the client's clock (ADR 0064).
4. **Commands return mutations** (the runner computes the inverse; ADR 0004); one command = one undo step,
   except consecutive runs with the same coalesce key, which share one (ADR 0008); a preference
   change (a data result with `undo: false`) is no undo step (ADR 0011), nor are Delete forever and Empty
   trash (`undo: false` after a confirm, ADR 0016), nor is `attachment.create` (ADR 0022).
5. **Ids are client-generated** UUIDv7 (`task_tag` uses UUIDv5 of the pair), except the entities an import creates on the server (ADR 0037), the external calendar rows the server mints (ADR 0045) and what an AI assistant's tools create, minted by the tools as a client mints them (ADR 0072).
6. **Order is a fractional `sort_key`**; a reorder is a one-field update, never a renumbering — except a rebalance (ADR 0006) and the first reorder of a never-ordered calendar start group, which keys that group (ADR 0021).
7. **Conflicts:** field-level last-writer-wins by server arrival; delete beats update;
   structural rules (depth ≤ 10, no cycles, Inbox immutable) are validated after merge.
8. **Server apply is serialized per workspace** (`FOR UPDATE` on the workspace row), so
   `sync_id` is gapless and commit-ordered per workspace.
9. **`proto/` changes are additive only** — never reuse, renumber or retype a field.
10. **Time:** `timed` tasks store instants + IANA zone; `all_day` tasks store floating local
    dates. Never mix the two. An all-day reminder fires on the user's zone (`user_settings.timezone`),
    derived on the server; a task never stores an instant for it (ADR 0018).
11. **Deletes are soft** (trash, 30 days, restored per batch); only a batch PURGE (Delete forever, Empty
    trash, the daily `trash-purge`: the batch and the older batches nested in it, ADR 0016) and undo of a
    create hard-delete (an AI assistant's undo moves what it created to Trash instead, ADR 0072); link rows such
    as `task_tag` are hard-deleted when unlinked (ADR 0007); attachments are not trashable and are hard-deleted by
    their owner task's purge, after 30 days unreferenced, or with the account (ADR 0022); "Undo import"
    hard-deletes what the import created, after a confirm (ADR 0037); a goal's single check-in is hard-deleted as a
    link row, and a goal's purge hard-deletes its check-ins and clears its tasks' `goal_id` (ADR 0069).
12. **Calendar gestures change the store once**, on commit — the ghost moves via `transform`;
    zoom changes only the `--px-per-min` CSS variable.

## Definition of Done

A change is done when:

- [ ] Tests cover it (pure logic → unit; sync/DB → integration; gestures/flows → e2e).
- [ ] New user actions are registered commands with titles (and shortcuts where specified).
- [ ] The work it does is counted where it could grow (`*.work.test.ts`, `web/e2e-auth/work.spec.ts`; ADR 0091), and the
  size limits still pass.
- [ ] Layering guards pass; new packages/directories are in the layering table.
- [ ] The `AGENTS.md` of every touched block/feature is updated in the same commit.
- [ ] `proto/` changes pass `buf breaking`.
- [ ] CI is green on the pull request (or the push to `main`); a red `main` is fixed before anything else is merged
  ([ADR 0091](docs/adr/0091-fast-tests.md)).

## Workflow

- Each milestone/feature: spec in `docs/specs/` → implementation plan → implementation.
- A decision that changes the foundation spec gets an ADR in `docs/adr/NNNN-title.md`.
- Implementation plans are the maintainer's working notes, kept outside the public repository (a private
  `docs/plans/`); a contributor puts the plan in the pull request's description.
- **Hosted CI runs every check** ([ADR 0066](docs/adr/0066-hosted-ci-functional-checks.md)):
  `.github/workflows/ci.yml` runs on every pull request and push to `main` in parallel GitHub Actions jobs, each the
  named jobs of `scripts/check.sh` (`TP_CHECK_ONLY=go-lint,go-test scripts/check.sh` reproduces one locally). WebKit
  runs on GitHub's Mac every night and by hand (`.github/workflows/webkit.yml`), or here with `make check-webkit`;
  **before a release it is green on the commit that ships** (deploy/AGENTS.md). The specs that need a
  GPU (they skip on a software WebGL) or a synthetic touch swipe (they skip on Linux), `make check-android` and
  `make check-ios` stay on the maintainer's Mac. A new check is a job in `scripts/check.sh` named by a workflow job, never a copy of its
  commands in the workflow. lefthook runs the fast checks on commit.
- **`make check` checks the change** ([ADR 0091](docs/adr/0091-fast-tests.md)): the static checks and the tests that the
  difference from `origin/main` reaches, at most 15 component files and 25 e2e scenarios (the `@smoke` set and those of
  `web/scripts/affected/e2e-map.mjs`: a new feature directory or spec goes in there), about 90 s. It prints what it
  leaves to GitHub, where every test runs; green CI is the gate before a merge. `make check-full` runs every functional
  test here, minutes of every core. On battery both print their plan and exit 3 (`TP_ON_BATTERY=1` overrides). After a
  failed run rerun the failed test alone. One run at a time on the machine: a second waits for the first.
- **A change to a hot path** (the calendar, the store, the sync engine, the sidebar's tree) runs `make perf` before the merge
  and puts its table into the commit or the pull request: it times the base and the change in turns (`web/perf/AGENTS.md`).
- **As few test runs as possible.** A design tweak (a colour, a size, a label, a theme round) runs no suite. Changes
  with logic (server, sync, commands, gestures) run `make check` before the merge.

## Tests that survive design changes

A test asserts behaviour and structure, never a design value that the owner may tune tomorrow:

- Structure from the model's attributes (`data-depth` of the sidebar's row slots, roles, `aria-*`,
  `data-*` keys), never from pixel geometry (an indent divided by a step, a row's x).
- A size or a place only when it is the subject: computed from its source (the CSS variable, the TS
  constant such as `TREE_STEP`) or asserted as a relation (inside, after, overlapping, ends at its end
  time) with a tolerance for design gaps; a colour through its token (`e2e/theme.ts` `expectThemes`),
  never a literal.
- The pointer goes to an explicit element, never to the page's centre (`userEvent.unhover`); elements
  by role and name, never by position in a grid that may grow.
- A change of a value or behaviour a test asserts (a default, a constant, a layout rule, where a control
  sits) updates that test in the same commit: grep `web/e2e-auth`, `web/e2e` and the `*.test.ts` files
  for the value or the behaviour. That needs no test run.

## Commands

```bash
make dev          # Postgres (docker compose) + migrate + Go server (air live reload) + Vite
make gen          # buf generate (Go + TS) and sqlc generate
make check        # what the change touches (scripts/check.sh): static checks and the tests it reaches; then the slowest tests
make check-full   # every job, WebKit too (minutes)
make perf         # is the change slower than its base? both builds in turns on this machine, on power: [BASE=main] [ONLY=zoom] (web/perf/AGENTS.md)
TP_CHECK_ONLY=web-build,e2e scripts/check.sh  # only the named jobs of make check, as each CI job runs them (.github/workflows/ci.yml)
make check-go     # gofmt, go vet -tags=integration, golangci-lint, unit + integration tests (one run)
make check-web    # svelte-check, lint, layers, vitest, build, size budget, Playwright e2e
make check-repo   # check-gen, buf lint, buf breaking, gitleaks, test-deploy
make check-android      # the Android gate (not part of make check): ktlint, Lint, JVM + Robolectric tests, R8 release
make test-android-sync  # the Android sync engine against the real server + Postgres
make check-raycast      # the Raycast extension's gate (not part of make check): unit tests, ray build, ray lint
make check-ios          # the iOS gate (not part of make check): layering, host + simulator tests, the app build, UI smoke
make gen-ios            # Swift wire types from proto/ (protoc-gen-swift pinned in apps/ios/Tools)
make test-ios-sync      # the iOS sync engine against the real server + Postgres
make migrate      # apply migrations to the dev database (after make db-up)
make deploy HOST=<ssh-host>  # build, rsync to the CX23, migrate, switch symlink, restart (deploy/release.sh)
make deploy         # the same with no HOST: ssh key and host from the gitignored .env (scripts/deploy.sh, .env.example); `make bootstrap` likewise
make test-deploy  # Caddyfile routing test in Docker (caddy:2) + bash -n + shellcheck (installed, else the pinned image; SHELLCHECK_DOCKER=1 forces the image)
make test-selfhost # the self-host end to end: builds both images, docker compose up from empty volumes (minutes; before a public push)
make stats-up     # Umami on the dev stand (docker compose profile stats, :3300); node scripts/umami-dev-setup.mjs prints TP_UMAMI_WEBSITE_ID
cd web && node scripts/funnel-walk.mjs …              # the scripted funnel walk against a dev stand with Umami (its header lists the flags)
scripts/funnel-report.sh <from> <to> [--local]           # the weekly funnel per channel from Umami, then Discord's numbers (scripts/discord.mjs)
make deploy NOTE="…"                                      # a release, then the note posted to Discord's #announcements (no NOTE: nothing posted)
```

Dev ports: Postgres `127.0.0.1:5433` (`TP_PG_PORT`), Go server `127.0.0.1:8180`
(`TP_HTTP_ADDR`), Vite `5173` (proxies `/api`, `/sync`, `/mcp`, `/oauth` and `/.well-known/oauth-*` to the Go server).
**Two sites** ([ADR 0111](docs/adr/0111-two-sites.md)): one server and one web build are todopia and, with `TP_CHILL_ORIGIN`
set, Chill Planner; on a stand that is `TP_CHILL_ORIGIN=http://chill.localhost:5173`, opened at that address.
**One dev account for every stand** ([ADR 0087](docs/adr/0087-dev-account.md)): with `TP_DEV_ACCOUNT_EMAIL`, `_PASSWORD`
and `_TOKEN` in `server/.env.local`, a dev server starts with that account, an example plan and one session shared by all
localhost ports (sign in once). Refused in prod and on a non-loopback origin; a stand on a LAN name sets the three empty.
Before committing Go: `gofmt` + `go vet -tags=integration ./...`. Run `lefthook install` once
per clone to enable the fast pre-commit checks.
