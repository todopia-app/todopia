<script lang="ts">
  import { formatHour } from "../../core/time";
  import { isIdentity, place, yAt, type TimeAxis } from "../../model/time-axis";

  // The hours down the ribbon's gutter, midnight left out.
  let {
    axis,
    hour12,
    pxPerMin,
    nowMin,
    night,
  }: {
    axis: TimeAxis;
    hour12: boolean;
    pxPerMin: number;
    /** The minute of the current time while its own label shows: an hour that would collide with it gives way. */
    nowMin?: number;
    /** The night's pieces, in minutes: its hours are fainter while it is open. */
    night: TimeAxis["pieces"];
  } = $props();

  const NEAR_NOW_PX = 20;
  const HOURS = Array.from({ length: 23 }, (_, i) => i + 1);

  const nowY = $derived(nowMin === undefined ? undefined : yAt(axis, nowMin, pxPerMin));
  const nearNow = (h: number) => nowY !== undefined && Math.abs(yAt(axis, h * 60, pxPerMin) - nowY) < NEAR_NOW_PX;
  /** On a collapsed night's strip: inside a piece or on either of its edges (the strip's label replaces it). */
  const onStrip = (h: number) => !isIdentity(axis) && axis.pieces.some((p) => p.from <= h * 60 && h * 60 <= p.to);
  /** Inside the open night (owner 2026-11-30): fainter, by `--night-hour-opacity`. */
  const inOpenNight = (h: number) => axis.pieces.length > 0 && !axis.collapsed && night.some((p) => h * 60 >= p.from && h * 60 < p.to);
</script>

{#each HOURS as h (h)}
  {#if !onStrip(h)}
    {@const [figure, period] = formatHour(h, hour12).split(" ")}
    {@const y = isIdentity(axis) ? undefined : place(axis, h * 60)}
    <span class="hour" class:near-now={nearNow(h)} data-night={inOpenNight(h) ? "" : undefined} style:--hour={h} style:--y-vis={y?.vis} style:--y-strips={y?.strips}>{figure}{#if period && h % 12 === 0}<span class="period">{period}</span>{/if}</span>
  {/if}
{/each}

<style>
  .hour {
    position: absolute;
    top: calc(var(--hour) / 24 * 100%);
    right: var(--space-2);
    color: color-mix(in oklch, var(--muted-foreground) 42%, transparent);
    font-size: var(--text-11);
    font-variant-numeric: tabular-nums;
    line-height: 1;
    white-space: nowrap;
    transform: translateY(-50%);
  }
  /* An hour inside the open night (owner 2026-11-30): fainter than the day's. */
  .hour[data-night] {
    opacity: var(--night-hour-opacity);
  }
  /* An hour label that would collide with the current time gives way to it: what leaves goes first and what comes follows
     (`NowLine`'s `.label` with the same timing), so the two never lie over each other (owner 2026-12-22: it jumped). */
  .hour.near-now {
    opacity: 0;
  }
  @media (prefers-reduced-motion: no-preference) {
    .hour {
      transition: opacity 320ms var(--ease-out) 120ms;
    }
    .hour.near-now {
      transition: opacity 180ms ease-in;
    }
  }
  /* A collapsed night (the ribbon's `.body.night`, spec 2026-11-30 §3.2): `place(h·60)` as a card's top. */
  :global(.night) .hour {
    top: calc(var(--y-vis) / var(--vis-min) * (100% - var(--strips) * var(--night-strip)) + var(--y-strips) * var(--night-strip));
  }
  /* AM / PM (owner 2026-11-30): smaller and fainter than the hour, so the gutter reads as numbers, not a column of
     capitals. */
  .period {
    margin-inline-start: 0.2em;
    font-size: 0.6875rem;
    letter-spacing: 0.02em;
    opacity: 0.6;
  }
</style>
