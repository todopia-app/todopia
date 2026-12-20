<script lang="ts">
  import { IDENTITY, isIdentity, place, type TimeAxis } from "../../model/time-axis";

  // The current time (spec M3a §6.3): `line`, across today's column with a haloed dot at its start,
  // `week`, the same line very faint across every day while today is on screen (owner 2026-12-20, as Apple Calendar:
  // one element in the ribbon's underlay, so every card lies over it; `away`, today off screen, fades it out),
  // `edge`, the line's dot again in the hour gutter while today is the first day on screen (the gutter lies over the
  // columns and would cut the dot's left half),
  // `label`, a compact current-time pill in the hour gutter while today is on screen, or `dot`, at
  // the gutter's edge when today is off screen. Placed in % of the day (the ribbon's positioning
  // contract), so a zoom moves it without a re-render; `minute` changes once a minute.
  let { minute, kind, label, away = false, axis = IDENTITY }: { minute: number; kind: "line" | "week" | "edge" | "dot" | "label"; label?: string; away?: boolean; axis?: TimeAxis } = $props();

  const y = $derived(isIdentity(axis) ? undefined : place(axis, minute));
</script>

<div class="now {kind}" class:away style:--now-min={minute} style:--y-vis={y?.vis} style:--y-strips={y?.strips} aria-hidden="true">{#if kind === "label" && label}{label}{/if}</div>

<style>
  .now {
    position: absolute;
    top: calc(var(--now-min) / 1440 * 100%);
    /* Above every card of its day, a cascade's top column, the selected and the lifted one included. */
    z-index: 11;
    pointer-events: none;
  }
  /* A collapsed night (the ribbon's `.body.night`): `place(minute)` in % of the body less its strips, plus the strips
     before it (`--y-vis` / `--y-strips` are registered by `Card`). */
  :global(.night) .now {
    top: calc(var(--y-vis) / var(--vis-min) * (100% - var(--strips) * var(--night-strip)) + var(--y-strips) * var(--night-strip));
  }
  .line,
  .week {
    right: 0;
    left: 0;
    height: 2px;
    margin-top: -1px;
  }
  .week {
    z-index: auto;
    background: color-mix(in oklch, var(--brand-line) 10%, transparent);
    /* Gentle both ways (owner 2026-12-20); a line there from the first frame does not fade in. */
    transition: opacity 400ms ease-in-out;
  }
  .away {
    opacity: 0;
  }
  @media (prefers-reduced-motion: reduce) {
    .week {
      transition: none;
    }
  }
  .line {
    background: color-mix(in oklch, var(--brand-line) 62%, transparent);
  }
  .line::before,
  .edge {
    width: 8px;
    height: 8px;
    border-radius: var(--radius-full);
    background: var(--brand-line);
    box-shadow: 0 0 0 1px var(--background);
  }
  .line::before {
    position: absolute;
    /* Centred on the line and on the day's own line (the px before its box). */
    top: -3px;
    left: -4.5px;
    content: "";
  }
  /* The same place, from the gutter's right edge (the first day's box starts there). */
  .edge {
    right: -4.5px;
    margin-top: -4px;
  }
  .label {
    right: var(--space-2);
    padding: 0.0625rem 0.25rem;
    border-radius: 0.25rem;
    background: var(--background);
    color: color-mix(in oklch, var(--foreground) 80%, transparent);
    font-size: var(--text-11);
    font-weight: 500;
    font-variant-numeric: tabular-nums;
    line-height: 1.15;
    white-space: nowrap;
    transform: translateY(-50%);
  }
  .dot {
    right: -2.5px;
    width: 5px;
    height: 5px;
    margin-top: -2.5px;
    border-radius: var(--radius-full);
    background: var(--brand-line);
  }
</style>
