<script lang="ts">
  import { IDENTITY, isIdentity, place, type TimeAxis } from "../../model/time-axis";

  // The current time (spec M3a §6.3): `line`, across today's column with a haloed dot at its start,
  // `label`, a compact current-time pill in the hour gutter while today is on screen, or `dot`, at
  // the gutter's edge when today is off screen. Placed in % of the day (the ribbon's positioning
  // contract), so a zoom moves it without a re-render; `minute` changes once a minute.
  let { minute, kind, label, axis = IDENTITY }: { minute: number; kind: "line" | "dot" | "label"; label?: string; axis?: TimeAxis } = $props();

  const y = $derived(isIdentity(axis) ? undefined : place(axis, minute));
</script>

<div class="now {kind}" style:--now-min={minute} style:--y-vis={y?.vis} style:--y-strips={y?.strips} aria-hidden="true">{#if kind === "label" && label}{label}{/if}</div>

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
  .line {
    right: 0;
    left: 0;
    height: 1.5px;
    margin-top: -0.75px;
    background: color-mix(in oklch, var(--brand-line) 62%, transparent);
  }
  .line::before {
    position: absolute;
    top: -2.75px;
    left: -3.5px;
    width: 7px;
    height: 7px;
    border-radius: var(--radius-full);
    background: var(--brand-line);
    box-shadow: 0 0 0 2px var(--background);
    content: "";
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
