# features/calendar/night/

**What it is:** The night strip's UI ("Hide the night", spec 2026-11-30 §2, §5 Handles, §6 Focus order, §9): the lazy
`night` chunk the calendar mounts while the night is hidden. Documented in full in `../AGENTS.md` ("The night strip").
**Layer:** features/ (part of `features/calendar`), rank 6.
**May import:** what `features/calendar` may: today `core/time` (`formatTime`), `model/time-axis`, `commands` (types).
**Must not import:** app, any other feature, the rest of `features/calendar` (it is loaded by `../night-chunk.ts` only).
**Invariants:**
- Reached only through `../night-chunk.ts` (`night.ts` is the chunk's facade); `scripts/check-entry.mjs` keeps every file
  here out of the entry chunk.
- Every part places on the axis it is given (the one the ribbon shows), by the body's `.night` contract (collapsed) or
  in % of the linear day (open); never in px, so a zoom changes `--px-per-min` alone.
- Visuals are `aria-hidden`; the gutter's label, Collapse and the handles are the controls. Commands only: the label and
  Collapse run `calendar.toggleNightOpen`, the handles `calendar.nightHours` (one per release or key press).
- The focus never falls to `<body>` when the night collapses: from Collapse or a handle (by Collapse, `⌘K`, a gesture's
  end, a sync) it goes to the label; a collapse with the focus elsewhere leaves it there.
- Colours through the `--night-*` tokens (`ui/tokens.css`).
- The owner's 2026-11-30 round (spec §2): handles clamped inside the body, the collapse icon on the wake handle (no
  separate Collapse button), the open controls shown on the gutter's hover / focus / drag (always on a coarse pointer,
  still focusable when hidden), the open's unfold mask and the collapse's settle in `NightStrip` (transforms only, none
  under reduced motion). The chunk's budget is 4.5 KB gz (ADR 0055, amended).
- The hold's fill (owner 2026-11-30, spec §5): `NightStrip`'s `hold` is the gesture controller's `nightHold`; it only
  draws (`data-holding` on the strip, `[data-night-hold-fill]` growing by one `transform: scaleX` animation over
  `NIGHT_HOLD_MS - NIGHT_HOLD_DELAY_MS`, the hold's time left once it shows (owner 2026-12-16), declared under `prefers-reduced-motion: no-preference` only; standing full and still otherwise). The
  open is the controller's timer, never this chunk's: a late chunk changes nothing but the visual.
- No class named like a Tailwind utility (`.collapse`, `.ring`, `.shadow`, …): the app's global Tailwind CSS styles it too
  (browser tests load no Tailwind, so only the built app shows it). The hatch is a fixed tile, never a gradient sized
  by the band (a repaint per zoom frame).
**Files:** `night.ts` · `NightStrip.svelte` · `NightChips.svelte` · `NightGutter.svelte` · `night-counts.ts`
(+ `night-counts.test.ts`) · `NightStrip.browser.test.ts`.
- **Quiet UI polish (2026-12-14):** Collapsed strips render a right-aligned `☾` button (`button[data-night-label]`, aligned with the hour numbers and the secondary strip's `.moon`) with no text overflowing into the first day column; the time range and hidden count move to `data-tip` and `aria-label`.
