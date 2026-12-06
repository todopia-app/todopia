# ADR 0055 — The app shell budget is 191 KB gz, the settings chunk's 14.5 KB (hide the night)

- **Status:** Proposed (awaiting the owner's check with the branch; the path of ADR 0040: a lever first, then, if still
  over, a raise by an ADR with the measured figure). Amends [ADR 0054](0054-shell-budget-186-kb.md) (186 KB, `main`'s
  top bar controls and tooltip), [ADR 0052](0052-shell-budget-mascot.md) (the settings chunk's 14 KB),
  [ADR 0024](0024-shell-budget-165-kb.md) (the band chunk's 2.5 KB) and §12.1 of the
  [foundation design](../specs/2026-11-11-foundation-design.md) (the "App shell JS" row). Written as 0054; renumbered
  0055 when `main` took 0054.
- **Context:** hide the night ([spec](../specs/2026-11-30-hide-night-design.md) §10), branch `feature/hide-night`, cut
  from `main` at `89eb4b52` (182.26 KB gz of 183), merged with `main` at `5825b18e` (the app mascot, ADR 0052, and
  drawing a task's polish, ADR 0053: 185 KB, about 184 KB used), then with `fix/night-crossing-drag` and with `main` at
  `aea3f37c` (the top bar's controls and the app's tooltip, ADR 0054: 186 KB, 185.00 KB used).

## Context

A user with the night hidden sees it on the calendar's first frame, so what places the grid on the night axis is the
shell's: `model/time-axis` (the axis, `place`, `yAt`, `minuteAt`, `hiddenWhole`, the range rule and its label, shared
with the native clients' corpus), the ribbon's piecewise body and re-anchoring, the cards', events', the now line's and
the draft's places, the hour labels, the one-layer `HourLines` (kept in the shell on purpose: lazy, the first frame
showed a grid without lines), the preference's reading and builders (`model/settings`), the three commands
(`calendar.toggleNight`, `calendar.nightHours`, `calendar.toggleNightOpen`: their titles and `when` answer `⌘K` at
once) and the generated descriptor of `UserSettings.night_*`.

The levers taken: everything that is not needed while the night is off, nor before the strip is drawn, is the lazy
`night` chunk (`features/calendar/night-chunk.ts`, `assets/night-[hash].js`): the strips and the open night's wash,
the per-day chips and their counts, the gutter's label, Collapse and the two handles with their drag and keys, with its
own stylesheet; the range's two time fields live in the settings chunk. Measured with `pnpm build && pnpm size` on the
branch, before merging `main` (each step's levers are recorded in the branch's history of this ADR):

| Step | App shell | Note |
|---|---|---|
| `main` at the branch point (`89eb4b52`) | 182.26 KB | of 183 |
| the axis, the grid, the preference and commands (Tasks 1–5) | 184.58 KB | |
| the night strip UI lazy (Task 6), the review's fixes | 185.26 KB | settings chunk 13.89 KB of 13.5 |
| gestures across the night (Task 7): `keepOutOfNight` 0.54 KB and the hold to open 0.31 KB run inside a gesture frame | 187.16 KB | band chunk 2.52 KB of 2.5 |
| keyboard, reveal and focus (Task 8), the review's fixes | **187.61 KB** | |

The branch then merged `main`, which had raised the shell to 185 KB for the app mascot (ADR 0052, the settings chunk to
14 KB) and drawing a task's polish (ADR 0053, the draft chunk to 2.5 KB). Main's gutter marks and Space move ride in the
draft chunk; making them follow the night (`GutterMarks` places a mark by `place()`, the ghost's 1 px short create on
the axis shown) added nothing measurable to the shell. The shell then measured **189.22 KB** (settings 14.12 KB).

`fix/night-crossing-drag` (a drag on a card across a collapsed night opens it at the gesture's start, so the ghost never
draws compressed: `crossesNight` and the open-at-start path in the gesture controller) runs inside the gesture frame,
so it is the shell's: **189.69 KB** (+0.47 KB). Then `main` merged again with the top bar's controls and the app's own
tooltip (ADR 0054: 184.01 → 185.00 KB on `main`, the tooltip itself a lazy chunk). Measured after both merges
(`pnpm build && pnpm size`, 2026-11-30):

| Chunk | Measured | Budget before | Budget |
|---|---|---|---|
| app shell | **190.63 KB** | 186 KB (ADR 0054) | **191 KB** |
| settings | **14.13 KB** | 14 KB (ADR 0052) | **14.5 KB** |
| calendar band | 2.52 KB | 2.5 KB (ADR 0024) | **3 KB** |
| calendar night strip (with its stylesheet) | 3.53 KB | — | **4 KB** |
| calendar draft | 2.22 KB | 2.5 KB (ADR 0053) | 2.5 KB (unchanged) |
| tooltip (with its stylesheet) | 1.32 KB | 1.5 KB (ADR 0054) | 1.5 KB (unchanged) |

The final review's fix wave (a cancel collapsing around the open's own anchor, no span computed while no night is shown
collapsed, an equal axis never shown again) measured **190.59 KB** (settings 14.12 KB, the other chunks unchanged): the
figures above stand.

The night's share of the shell is the difference to `main` at `aea3f37c`: 190.63 − 185.00 = **5.63 KB**. It cannot be
lazy: the axis math (`model/time-axis`: `place`, `yAt`, `minuteAt`, the pieces) places every card, event, bar, the now
line and the hour labels on the first frame of a user with the night hidden, and the gesture code (`keepOutOfNight`,
the hold to open, the open-at-start of a crossing drag, `pointAt` on the axis shown) runs on every pointer frame of a
drag, where awaiting a chunk would drop frames or let a ghost land in a hidden night. The strip UI (strips, chips,
the gutter's label, Collapse and the handles), the Settings fields and the handles' drag and keys stay lazy.

## Decision

1. **The app shell budget is 191 KB gz** (`web/.size-limit.json` "app shell"): 190.63 KB measured after both merges,
   rounded up to the next 0.5 KB.
2. **The settings chunk's budget is 14.5 KB gz** (`web/.size-limit.json` "settings"): both branches' rows (the
   mascot's three, the night's switch and From / To fields) measure 14.13 KB.
3. **The band chunk's budget is 3 KB gz** (`web/.size-limit.json` "calendar band"; `GroupGhost`'s per-member placement
   on the axis shown): 2.52 KB rounded up.
4. **The night chunk has its own budget, 4.5 KB gz** with its stylesheet (`web/.size-limit.json` "calendar night
   strip"), and `scripts/check-entry.mjs` keeps its sources out of the entry chunk (beside `main`'s tooltip). It was
   4 KB until the owner's 2026-11-30 UX round, which put its new UI in the chunk rather than the shell: the hold's fill
   (3.53 → 3.75 KB), then the wake handle's collapse icon, the controls shown on the gutter's hover, the clamped
   handles, the open's unfold mask and the collapse's settle (4.28 KB measured), rounded up to the next 0.5 KB.
5. **The draft chunk keeps main's 2.5 KB** (2.22 KB measured), **the tooltip chunk main's 1.5 KB** (1.32 KB).
6. **The lazy-chunk discipline stays** (ADRs 0019 to 0054, unchanged).

## Consequences

- About 0.37 KB of shell headroom, 0.37 KB in the settings chunk, 0.48 KB in the band chunk, 0.47 KB in the night chunk (0.22 KB after the 2026-11-30 UX round's 4.5 KB).
- Nothing changes at runtime: the limits are checks, not code.
