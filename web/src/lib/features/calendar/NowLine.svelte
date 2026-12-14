<script lang="ts">
  import { IDENTITY, isIdentity, place, type TimeAxis } from "../../model/time-axis";

  // The current time (spec M3a §6.3): `line`, across today's column with a dot at its start, or
  // `dot`, at the gutter's edge on whatever day is shown. Placed in % of the day (the ribbon's
  // positioning contract), so a zoom moves it without a re-render; `minute` changes once a minute.
  // On a collapsed night's `axis` (spec 2026-11-30 §3.2) it is placed by `place(minute)` (the body's
  // `.night` rule): inside a collapsed piece it runs across the strip at its proportion.
  let { minute, kind, axis = IDENTITY }: { minute: number; kind: "line" | "dot"; axis?: TimeAxis } = $props();

  const y = $derived(isIdentity(axis) ? undefined : place(axis, minute));
</script>

<div class="now {kind}" style:--now-min={minute} style:--y-vis={y?.vis} style:--y-strips={y?.strips} aria-hidden="true"></div>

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
  /* UX polish 4 (owner, 2026-11-20): today's colour (`--brand-line`; the logo mint until owner 2026-11-21, now the muted white): a pleasure to look at, not an
     alarm (a list's pastel `--pop-red-ink` read as pink). The line at half of it, so a title it crosses stays
     readable; the dots in full mark the time. */
  .line {
    right: 0;
    left: 0;
    height: 1.5px;
    margin-top: -0.75px;
    background: color-mix(in oklch, var(--brand-line) 50%, transparent);
  }
  .line::before {
    position: absolute;
    top: -2.25px;
    left: -3px;
    width: 6px;
    height: 6px;
    border-radius: var(--radius-full);
    background: var(--brand-line);
    content: "";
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
