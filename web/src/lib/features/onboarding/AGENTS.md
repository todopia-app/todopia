# features/onboarding/

**What it is:** The welcome tour (spec `docs/specs/2026-11-30-onboarding-design.md`): a modal of short looping clips, one
main feature per card, that a new account sees once after its first sign-in and anyone can reopen from `⌘K` ("Welcome
tour"). A lazy chunk (`assets/onboarding-[hash].js`; `app/onboarding-chunk.ts` loads `index.ts`) the shell never
imports statically (`scripts/check-entry.mjs` guards it).
**Layer:** features/ — rank 6 in `scripts/layers.mjs` (`LAYERS`).
**May import:** core, ui, commands (types). Today: `Commands` / `CommandId` (`commands`, types), `Dialog` / `Icon` (`ui`).
**Must not import:** app, any other feature, sync, model. Every action is `commands.run`; a card's button runs another
feature's command (`import.open`, `calendars.connect`), never its code.
**Invariants:**
- `<WelcomeTour {commands} {dark} {onclose} />`: the `ui` `Dialog` (`xl`, a fixed height, `padding="none"`, a sheet on
  phones) labelled by "Welcome to todopia". Left: every card's line (`[data-tour-step]`, `aria-current="step"` on the
  open one, `data-seen` on the ones already opened in this showing, a PRO badge `[data-pro]`); right: the open card
  (`[data-tour-card]`): its clip, title (`h3`), text, buttons, "N of M", Skip tour beside Next ("Start planning" on the
  last card). ← / → (and ↑ / ↓) move; Next takes the focus a frame after mount (the dialog focuses its first control).
- **Every way of closing runs `onboarding.done` first** (Skip tour, `Esc`, the scrim, the last card's button, a card's
  button), then `onclose`, then the button's command or `window.open(href)`: a button that leaves the page (Google's
  OAuth) cannot bring the tour back. Reopening from `⌘K` never clears the flag (`onboarding.done` is a no-op once done).
- Cards are data (`cards.ts` `TOUR_CARDS`, the owner's order); a new feature is one more entry and its clip. `{key}` in a
  text shows the card's `key` command's shortcut (`commands.keyFor`) as a `kbd`. A link button with `href: null` shows
  "Coming soon" and no link. `SHOW_TRIAL_LINE` is off until billing exists. PRO is a label (no gating).
- Media (`mediaSrc`): `/landing/<name>-{light,dark}.mp4` with its `.webp` poster, or a still `.webp`, in the scheme on
  screen (`dark`, the shell's resolved scheme); recorded by `web/scripts/landing-media.mjs` (served from `public/landing/`).
  Only the open card's clip loads, and the next one is prefetched (`<link rel="prefetch">`); under
  `prefers-reduced-motion: reduce` the poster `img` replaces the video and nothing is prefetched.
- Look: the theme's tokens only (`--muted`, `--secondary`, `--primary`, `--radius-control`, …), so every theme dresses it.
  Under 768 px one column: the list gives way to dots.
**Files:** `cards.ts` (`TourCard`, `TourMedia`, `TourCta`, `TOUR_CARDS`, `SHOW_TRIAL_LINE`, `mediaSrc`) + `cards.test.ts`
(order, badges, commands registered, files on disk) · `WelcomeTour.svelte` + `WelcomeTour.browser.test.ts` · `index.ts`.
