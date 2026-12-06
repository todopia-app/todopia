# ADR 0034 — The app shell budget is 175 KB gz

- **Status:** Accepted (owner, 2026-11-21: "да делай", on the proposal to raise the limit to 175 KB together with the
  snow drawn over the page). Amends [ADR 0032](0032-shell-budget-174-kb.md) (174 KB) and §12.1 of the
  [foundation design](../specs/2026-11-11-foundation-design.md) (the "App shell JS" row).
- **Context:** themes ([spec](../specs/2026-11-21-themes-design.md)), Christmas's completion moment, branch
  `theme/christmas-moment`.

## Context

ADR 0032 set the shell at ≤ 174 KB gz, to cover the themes foundation and the twelve themes after it (about 60 B gz
each). Since then the owner's own rounds put mechanisms of their own into the shell, each small and each needed at the
moment it shows, so none can be a lazy chunk without a late or missing effect:

- the progress ring's cap and closed mark (`--ring-cap`, `--ring-check`, `--ring-done`: Christmas's baubles,
  Halloween's pumpkins and jack-o'-lanterns);
- a theme's completion voice (`ThemeInfo.voice`, `prepareVoice` from `Shell`; the sounds themselves stay in the lazy
  sound chunk);
- the cursor tokens (`--cursor-arrow` / `--cursor-hand`, read by every `cursor: default / pointer`);
- the completion moment's snow (`--spark-snow`, `--spark-flake`): the Checkbox draws it in a fixed layer over the page,
  so a card or row that clips its content (`overflow: hidden`, needed for covers, long titles and corners) does not cut
  the flakes. It must run in the same frame as the click, so it lives with the Checkbox.

Another session's calendar fix (a pressed card sinks 1 px a side, `press.ts`) added about 0.19 KB on `main`.

`main` measures **173.60 KB**; with Christmas's moment the shell measures **173.95 KB gz** (50 B of headroom). The
themes still to come by the spec's order (Forest, OLED, Terminal, then Bullet Journal and Synthwave) add about
0.3 KB of catalog entries and loaders, so about **174.3 KB**.

## Decision

1. **The app shell budget is 175 KB gz** (`web/.size-limit.json` "app shell"), enforced by `make check` as before.
2. **The lazy-chunk discipline stays** (ADRs 0019 to 0032, unchanged): a theme's sheet, font, cursors, ring images and
   sounds are always lazy (its sheet or the sound chunk); only the mechanism that reads them lives in the shell.

## Consequences

- About 0.7 KB of headroom after the remaining themes; a further mechanism in the shell needs its own ADR.
- Nothing changes at runtime: the limit is a check, not code.
