# features/onboarding/

**What it is:** The welcome tour (spec `docs/specs/2026-11-30-onboarding-design.md`, §0 for what it is since 2026-12-23): a modal
in which the live demo plays what todopia can do, as on the landing. A new account sees it once after its first sign-in and anyone
can reopen it from `⌘K` ("Welcome tour"). A lazy chunk (`assets/onboarding-[hash].js`; `app/onboarding-chunk.ts` loads `index.ts`)
the shell never imports statically (`scripts/check-entry.mjs` guards it).
**Layer:** features/ — rank 6 in `scripts/layers.mjs` (`LAYERS`).
**May import:** core, ui, commands (types). Today: `Commands` / `CommandId` (`commands`, types), `Button` / `Dialog` / `Icon` / `IconButton` (`ui`).
**Must not import:** app, any other feature, sync, model, `src/landing`. Every action is `commands.run`; a scene's button runs another
feature's command (`import.open`, `calendars.connect`, `nav.settingsSection`), never its code, and is not there while the command is unavailable (a self-host
without Google).
**Invariants:**
- `<WelcomeTour {commands} {theme} {onclose} {money?} {tour?} />`: the `ui` `Dialog` (its `width` from the window's height, so the app keeps its
  1200 × 750 shape; a sheet on phones) with the tabs (`[data-tour-tab]`), the stage (`.screen`), the scene's steps and Start planning.
- **A scene is `/app/demo#scene=<id>` in a frame** (`[data-tour-frame]`, `src/app/demo/scenes/`), in the theme on screen. The frame on the
  stage is `.on`; the next one loads behind it from the scene's `closing` and comes when the scene is `done` and the light that fills
  the tab has reached its end (`animationend`). It talks as with the landing: `ready`, `step`, `look`, `zoom`, `closing`, `done`, `key` come in,
  `play` and `stop` go out, same origin only.
- **The demo is only to be watched** (owner 2026-12-23): the frames take no pointer and no Tab stop. A person who could press in it would add
  tasks to a demo and lose them. A scene that types takes the focus, so a key pressed then arrives as `key`: Esc closes, the arrows walk.
- **Every way of closing runs `onboarding.done` first** (Start planning, ×, `Esc`, the scrim, a scene's button), then `onclose`, then the
  button's command: one that leaves the page (Google's OAuth) cannot bring the tour back. Reopening never clears the flag.
- The focus starts on the open tab, never on Start planning: the Enter that ended the sign-up would close the tour unseen.
- **Chill Planner has a tour of its own** (ADR 0111; `CHILL_SCENES`): Today and the themes play on `/chill/day/` (`src/app/demo/day`, which
  talks as a scene does), Plan is the demo's, and Money is a **piece**: no frame but the Money page itself with a sample month, which
  `app` hands in (`money`, `app/tour-money.ts`), inert. Where a scene does not say where it is, the tour leads it (`lead`): its steps by
  `beats`, its themes by `dresses` (the scene then stands still), the next one loading before its end. Nothing in it is of the full version
  only, and `scenes.test.ts` says so. A piece that does not load leaves an empty stage and the tour goes on.
- `scenes.ts` copies the landing's tabs, captions, icons and times (`index.html`, `landing/features.ts`), and `camera.ts` its framing:
  a feature cannot import the landing. `scenes.test.ts` compares them with the page, so **a change to the landing's window is a change here**.
- Below 768 px (followed while it is open): no scene about the keyboard (`wide`), a part of the app that follows the scene, one step at a time.
- Reduced motion: nothing plays; the picked scene's app stands still and all its steps show.
- Nothing of it loads before the tour opens. Until the first frame is ready the landing's picture stands in, in the two default themes only
  (`/landing/demo-{light,dark}{,-phone}.webp`).
- The frame needs a policy that lets this origin frame `/app/demo`: `deploy/Caddyfile` and `selfhost/Caddyfile`.
**Files:** `scenes.ts` (`TOUR_SCENES`, `CHILL_SCENES`, `Piece`) + `scenes.test.ts` · `camera.ts` (`viewOf`) + `camera.test.ts` · `WelcomeTour.svelte` +
`WelcomeTour.browser.test.ts` · `index.ts`. e2e: `e2e-auth/onboarding.spec.ts`.
