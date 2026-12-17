# app/demo/

**What it is:** The live demo at `/app/demo` (ADR 0042, `docs/specs/2026-11-24-landing-demo-design.md`): the normal
shell on a local-only engine, framed by the landing's hero. A lazy chunk; nothing here loads for the real app.
**Layer:** app (rank 7), like the rest of `src/app/`.
**May import:** every layer below; `src/app/` modules.
**Must not import:** `src/landing`, `src/sw`.
**Invariants:** no network (no `/api`, no `/sync`); no device storage (no `localStorage`, no IndexedDB); a fresh
demo week on every visit.
**Files:**
- `seed.ts` — `demoSnapshot({ today, zone, now, weekStart, userId, workspaceId })` (owner 2026-11-24): days anchored on
  `today`, not on the week start — yesterday (done), today and the days after (the demo opens on today and two more);
  timed tasks as wall times in `zone` (a DST change keeps them), those ending before `now` done (with `completedAt`);
  two all-day bars; the week from Monday filled (owner 2026-11-26): its days outside the story (yesterday … four days
  ahead) get a plain day of their own (`WEEKDAY_FILL` / `WEEKEND_FILL`), and the settings row's week starts on Monday; a short markdown note on every task; subtasks (some done) under five tasks; Unsplash covers
  (photos found through the cover proxy, hotlinked with author and id) on five tasks, three of them midday in the
  opening three days; tasks without a date in the Inbox and every list; lists Work / Home / Health / Family & friends
  (`blue` / `orange` / `green` / `pink`: a working person's week anyone recognises, owner 2026-11-24, not an IT team's); one `user_settings` row with `hide_completed` on, closed subtasks shown and the motto "Small steps, every day." (owner 2026-11-24);
  one `UNLIMITED` entitlement row (ADR 0064: editing is never paused in the demo, no billing UI).
  `DEMO_WORKSPACE_ID`, `DEMO_USER_ID`: fixed ids.
- `storage.ts` — `createDemoStorage(width)`: the shell's per-device `Storage`, in memory (nothing reaches `localStorage`),
  seeded with `tp.calendar` = `demoView(width)`; fresh on every visit.
- `view.ts` — how the demo opens (owner 2026-11-26): `demoView(width)`, a week (Week) or N days where each day column
  beside the lists and the hour gutter is at least `DEMO_DAY_MIN_PX` (180) wide, three days on a phone (the shell's
  narrow layout); `demoOpenOn(today, days, width)`, the week's Monday while today is among the first `days` days, else
  today at the right edge, today on a phone (`Shell`'s `calendarOpenOn` → `Calendar`'s `openOn`).
- `account.ts` — `createDemoAccount(engine)`: an `Account` signed in from the first frame (`attachments: false`, which
  keeps the blob store and uploads off), every account action a no-op or a `network` result (`upgradeRequired` false, `reload` a no-op: a local engine never connects; their commands are
  `server: true`). `createDemoAuth()`: the real auth client over a fetch that refuses every request, so no call can
  reach `/api` with a signed-in visitor's cookie even if a command forgot its flag.
- `DemoApp.svelte` — the normal `Shell` with the demo account and auth, the demo storage for the window's width (the
  landing's frame), `calendarOpenOn` and `demo`.
- `index.ts` — `mountDemo(target)`: the seed for the device's today and zone, a local engine
  started on it (`createSyncEngine({ local: { snapshot } })`), then `DemoApp`. Built as `assets/demo-[hash].js`
  (vite.config's `chunkFileNames`; size entry "demo", 6 KB gz).
**Tests:** `seed.test.ts`, `storage.test.ts`, `account.test.ts`, `view.test.ts`; `e2e/demo.spec.ts` (no account, no request to `/api` or `/sync`, drawing a task, `#theme=`
without a reload, a reload stays, a real account's `tp.*` keys and IndexedDB untouched).
- **The Work calendar** (external calendars, ADR 0045): `demoSnapshot` also connects a Google account `work@example.com`
  with two hidden-by-default, loaded calendars, Meetings (blue) and Team OOO (amber), and five events around today (a weekly sync
  with a Meet link, a tentative design review, a 1:1, an all-day team offsite, a day out): read-only cards and bars a
  visitor opens, shows, hides and recolours (the window, the switches and the popover work in the demo; connect,
  refresh and disconnect are `server` commands, off).
