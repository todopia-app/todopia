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
  (`blue` / `orange` / `green` / `pink`: a week a visitor sees their own life in, owner 2026-12-20: the raise, the kids, the side project; a card's title has about 21 letters); one `user_settings` row with `hide_completed` on, closed subtasks shown and the motto "Small steps, every day." (owner 2026-11-24);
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
  (vite.config's `chunkFileNames`; size entry "demo", 7 KB gz, ADR 0083).
- `scenes/` — the scenes of the landing's Features (owner 2026-12-19; its own lazy chunk, `/app/demo#scene=<id>`): the live
  app plays one feature by itself. `index.ts` `openScene(id)`: the scene's seed, the day it opens on, its answers for the
  server (`window.fetch` under `/api/` never leaves the page), and the talk with the landing (`postMessage`, same origin).
  `stage.ts`: the pointer and the keys, sent as the events a visitor's would be; what a browser does only for a real press
  (pointer capture, focus, click) is done there, and a focus or a reveal never scrolls the landing. `scenes.ts`: what each
  scene does, finding what it presses by its accessible name. `photos.json`: two real answers of Unsplash's search. A
  visitor's own press stops the scene and leaves the app to them. `assistant.ts` (a chunk of its own, the hero never loads it) is the landing's AI block (`hands` in place of
  `play`): it changes the calendar through the engine as an assistant's tools do, the cards glide (view transitions), and it takes
  its changes back. `days` in a scene: the calendar alone, that many days, the lists put away, or at their narrowest beside it with `lists` (`demoCalendarAlone`; the AI block's, on its empty week).
- `scenes/conduct.ts`: what every scene shares between its stage and the page that frames it: `play`, `stop`, `ready`, `zoom`, `done`, and a
  visitor's own press, which stops it.
- `day/` (owner 2027-01-01: the first screen of chillplanner.com shows the app as it is today, never a film): Today alone in a frame of its own,
  `/chill/day/#lang=ru&theme=ann` (`web/chill/day/index.html`, built by `vite.chill.config.ts`), on the same stage. Not the whole shell: on a phone
  that weighs about 790 KB gzipped, this about 240. `planner.svelte.ts` Aria's day in memory, `plan.svelte.ts` her tasks (a visitor who takes it can
  tick and add), `Day.svelte` the page's own pieces in the page's order, `scenes.ts` what happens; `main.ts` lets it begin anew after its end.
  `still.ts` (`&still&hour=21`): no scene, her day as it stands at an hour; the places of that page are this frame over a picture without words.
  On a phone the stage has a thumb in place of the pointer (`touch`), and what drifts for ever stands still.
**Tests:** `e2e/demo.spec.ts` plays every scene to its end; `seed.test.ts`, `storage.test.ts`, `account.test.ts`, `view.test.ts`; `e2e/demo.spec.ts` (no account, no request to `/api` or `/sync`, drawing a task, `#theme=`
without a reload, a reload stays, a real account's `tp.*` keys and IndexedDB untouched).
- **The Google calendars** (external calendars, ADR 0045): `demoSnapshot` also connects two accounts, `work@example.com`
  (Meetings, Team OOO) and `home@example.com` (Family, Birthdays, Football; owner 2026-12-19), every calendar hidden by default
  and loaded, with ten events around today (a weekly sync
  with a Meet link, a tentative design review, a 1:1, an all-day team offsite, a day out): read-only cards and bars a
  visitor opens, shows, hides and recolours (the window, the switches and the popover work in the demo; connect,
  refresh and disconnect are `server` commands, off).
