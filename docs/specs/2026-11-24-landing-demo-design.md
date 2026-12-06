# Live demo on the landing — design (2026-11-24)

Amends `2026-11-24-landing-design.md`: the hero's screenshot becomes the real app, and the themes are tried on it.

## Why

A visitor believes what they touch. The owner wants the hero to be the real calendar that a visitor drags,
stretches and ticks right on the landing, and the themes shown on that same calendar. The page still ends in
Free / Pro prices; billing is the next step and nothing is deployed before it.

## Goals

- The hero is the real app (`/app/demo`): drag to create, move, resize, stretch over days, the task editor,
  `⌘K`, checkboxes with their sound and moment, the backlog, undo. No account, no network.
- A demo week around today in the visitor's zone, fresh on every visit.
- Themes tried on the live calendar from a row under it, without losing what the visitor did.
- The landing page itself stays script-free and instant (M0 decision): its text shows before the app loads.
- The demo never touches the data of a real account in the same browser (same origin: IndexedDB `todopia`,
  `todopia-blobs`, `localStorage` `tp.*`).

## Non-goals

- Carrying the demo's tasks into a new account at sign-up (later, if wanted).
- Server features in the demo: sign-in, settings' account sections, import, reminders' Web Push, task covers
  (the Unsplash proxy), attachments.
- A demo on phones inside the page (see Phone).

## Anti-goals

- A fake calendar drawn for the landing: it drifts from the product.
- A demo that writes to the real account's IndexedDB or theme mirror.
- Making the app shell heavier for every user: the demo's code is a lazy chunk.

## Approaches (the owner picked A)

- **A. The real app in a demo mode, in an iframe on the landing.** The engine runs local-only on a seeded
  snapshot; the landing stays script-free. Most work (an engine option, a demo route, a CSP exception, an ADR).
- B. The calendar mounted in the landing page by its own script: JavaScript on the landing and the app's wiring
  repeated, for no gain over A.
- C. A light imitation: fastest to load, but not the product.

Within A, the server's own work (cascades, `completedAt`) was either left out of the demo or the demo would run
on a guest workspace of the real server (everything real, a later "keep your demo at sign-up", but guest
sessions that must not sign out a real user, abuse limits and a cleanup job). The owner picked local, without
the server's work.

## Design

### 1. A local-only engine (sync)

`createSyncEngine` gains `local?: { rows: LocalRow[] }`. With it the engine:

- uses the existing `MemoryPersistence`, loaded with `rows` as confirmed entities (rev 1) and cursor 1;
- creates no `Transport`: no WebSocket, no fetch, no bootstrap, no archive pull; `status` stays `"offline"`;
- otherwise keeps the client's behaviour: `mutate` goes to the outbox, visible = confirmed + pending overlays
  (rebase), undo through the runner. Mutations are never acked; `pending` grows. A visitor makes at most a few
  hundred; the overlay cost stays within budget (checked by a test).

What the server does is not done in the demo (owner, 2026-11-24: local, without them). The client sends only the
top row and the server cascades (`server/internal/sync/engine/apply.go`), writes `completedAt`
(`planner/task/task.go`), and batch RESTORE / PURGE reach only confirmed rows (`engine.ts`). So in the demo:

- off (`when: (ctx) => !ctx.demo`): deleting a list (one or a set), deleting a task that has subtasks, Restore,
  Delete forever and Empty trash. The trash panel still lists what was deleted;
- accepted: a done task has no `completedAt` (readers that need it — the archive window, completed ordering —
  fall back to the order they already use for a missing value; the builder checks each reader); moving a parent
  task to another list leaves its subtasks' list as it was (they still show under their parent).

The seed is a snapshot, like a bootstrap, not a user change: invariant 3 holds (every change the visitor makes
is a mutation through the engine). ADR 0042 records the option.

### 2. The demo route (app)

- The router knows the demo: on `/app/demo` its home path is `/app/demo` and it keeps the hash
  (`router.svelte.ts` `settle` and `Shell`'s `replaceState` today rewrite unknown paths to `/app/` and drop the
  hash, which would turn a swatch click into a reload). There is no settings route in the demo.
- `src/app/main.ts` branches on the path before anything else: `/app/demo` loads the lazy `demo` chunk
  (`src/app/demo/`), which mounts `DemoApp.svelte` instead of `App.svelte`. The shell entry grows by the branch
  only; the chunk holds the seed and the demo wiring.
- `DemoApp` builds a demo account (status `signedIn`, `attachments: false` — which already keeps the blob store
  and uploads off — no auth client calls, no storage listeners, no sign-out) and the local engine, and renders
  the normal `Shell` with `demo` set.
- `CommandContext.demo: boolean`. Commands that need a server or the account (settings, sign out, import,
  push permission, covers, attachment upload) and the server-dependent ones above say `when: (ctx) => !ctx.demo`,
  so they leave `⌘K`, menus and keys together. `theme.pick` opens the Theme window in the demo, never Settings.
- The top bar's avatar (`AccountMenu`) gives way to a **"Sign up free"** link (`target="_top"`, `/app/signup`);
  the gear stays (it is the palette's mouse entry, "Settings and commands (⌘K)"). The editor's paperclip, paste
  and recorder are off; the sync label and the "Not saved on this device" warning are hidden (memory
  persistence is `durable = false` by design here).
- Isolation: memory persistence (no IndexedDB), no blob store, no service worker registration, and no
  `localStorage` at all: `Shell` takes a `storage` prop (the device storage in the app, none in the demo) that
  every local key goes through — `tp.theme` (the mirror's read and write), `tp.calendar`, `tp.sidebar`,
  `tp.palette.recent` — instead of calling `safeLocalStorage()` itself; "none" is one value for every helper
  (today `calendar-view` / `sidebar-view` read `undefined` as localStorage and `null` as none). The boot script
  ignores the device mirror on `/app/demo` (the demo starts in Default Light or Dark by the system).
- The service worker's `pickClient` (`sw/click.ts`) skips `/app/demo` windows, so a real account's reminder
  click never lands in a demo frame.

### 3. The seed (model)

`demoSnapshot(today: Temporal.PlainDate, zone: string, now: Temporal.Instant): LocalRow[]`, pure, in the demo
chunk: the workspace's Inbox, lists Work / Personal / Health in distinct colours, about 25 tasks over the week
that holds `today` (timed in `zone`, a few all-day bars, one over three days), the ones before `now` done, four
unscheduled tasks in the Inbox, and the `user_settings` row (defaults; week start by locale). The same story as
the screenshots: plan the week, a launch, a run, a dinner.

### 4. Themes from the landing

- The iframe is `name="demo"`, `src="/app/demo"`. Under it, a row of all 15 themes (a swatch and its name).
  Each swatch is a link `href="/app/demo#theme=<id>" target="demo"`: a fragment navigation, so the frame does
  not reload and the visitor's tasks stay.
- The demo listens to `hashchange` (and reads the hash at start) and runs the theme command for that id (a
  preference: no undo step); an unknown id is ignored. Pointer, sound and moment come with the theme.
- The "Make it yours" screenshot grid goes; the swatches stand alone under the frame, no caption (owner
  2026-11-25: the line over them read as filler).

### 5. The landing

- Hero: h1, then one hand-written note on the frame's top right edge, "Try it: drag a task onto your week", its
  arrow into the sidebar (owner 2026-11-25: the lead line under the h1 and a separate "Try it" were too much), then the frame (the app's own size: 1120 × 680 inside the page column,
  rounded, a hairline), then the theme row.
- Phone (≤ 900 px): the frame is not shown (and, `loading="lazy"` and `display: none`, not loaded); the phone
  screenshot shows with a **"Try the demo"** button that opens `/app/demo` as a page. A calendar in a frame
  would trap the page's scroll and fight the touch gestures.
- The rest of the page as approved: five minutes, TickTick import, prices, the end.

### 6. Size

The demo's seed and wiring are the lazy `demo` chunk; the path branch, the engine's `local` option, the router,
the `demo` flags and the `when` checks are in the shell. The owner approved raising the shell budget from 178 to 180 KB gz
(2026-11-24); with the demo built the shell measures 176.16 KB gz, so the budget stays 178 KB and no ADR is needed.

### 7. Server and headers

- Caddy: `/app/demo` is served with `frame-ancestors 'self'`; every other path keeps `'none'`. The boot
  script's CSP hash is updated with its change (and the test that checks it).
- The demo makes no API calls; a test fails on any request to `/api` or `/sync`.

### 8. Tests

- `demoSnapshot`: dates relative to `today` in `zone` (a DST week included), done only before `now`.
- Engine `local`: `start` resolves with the rows visible, `mutate` changes the visible state, no `connect` or
  `fetch` call, the overlay budget at 300 mutations.
- Commands: each server-dependent command is absent from `⌘K` with `ctx.demo`.
- e2e: the landing has the frame and no script; `/app/demo` shows the shell without an account, a drag on an
  empty slot creates a task, `#theme=paper` changes the frame's `data-theme` without a reload, no request to
  `/api` or `/sync`, and a seeded `tp.theme`, `tp.calendar`, `tp.sidebar`, `tp.palette.recent` and IndexedDB `todopia` are unchanged
  after a demo session; a reload of the frame stays on `/app/demo`.

## Left to the builder

The seed's exact titles and times, the swatch look, the frame's height on mid-size screens, where the demo's
"Sign up free" sits in the top bar.
