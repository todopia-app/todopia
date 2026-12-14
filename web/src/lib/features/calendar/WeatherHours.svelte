<script lang="ts" module>
  /** The least height of one mark's slot (px): a 14 px icon with a hair of air. Hours shorter than this thin the marks out. */
  export const MARK_MIN_PX = 18;
  const STEPS = [1, 2, 3, 6];

  /** The smallest step (in hours) at which consecutive marks are at least `MARK_MIN_PX` apart; the coarsest when none is. A pure function of the zoom. */
  export function markStep(pxPerMin: number): number {
    return STEPS.find((s) => s * 60 * pxPerMin >= MARK_MIN_PX) ?? 6;
  }
</script>

<script lang="ts">
  import { wallClock } from "../../core/time";
  import { IDENTITY, isIdentity, place, type TimeAxis } from "../../model/time-axis";
  import { Icon } from "../../ui";
  import { formatTemp, resolveUnit, skyIcon, type HourWeather } from "../../weather";

  // The hourly marks of one day column (weather spec §5.2): the sky's icon and the temperature at each hour line, right-aligned,
  // under the cards and out of the pointer's way. Placed in % of the day like the now line, so a zoom moves them with no render;
  // `pxPerMin` is read only to thin them (a mark only 2 / 3 / 6 h after the last one) when an hour is too short for one.
  // On a collapsed night's `axis` (hide the night) a mark is placed by `place(minute)` like the now line, and a mark inside a strip is dropped.
  let { hours, zone, unit, pxPerMin, axis = IDENTITY }: { hours: HourWeather[]; zone: string; unit: "auto" | "c" | "f"; pxPerMin: number; axis?: TimeAxis } = $props();

  const u = $derived(resolveUnit(unit, navigator.language));
  const step = $derived(markStep(pxPerMin));
  // Thinned by spacing, not by the clock: 6-hourly steps may fall at 01 / 07 / 13 / 19, which no `hour % step` keeps.
  const marks = $derived.by(() => {
    const shown: { h: HourWeather; minute: number; hh: number; y?: { vis: number; strips: number } }[] = [];
    const collapsed = !isIdentity(axis);
    let last = -Infinity;
    for (const h of hours) {
      const { minute } = wallClock(h.t * 1000, zone);
      if (collapsed && axis.pieces.some((p) => p.from <= minute && minute < p.to)) continue;
      if (minute - last < step * 60) continue;
      last = minute;
      shown.push({ h, minute, hh: Math.floor(minute / 60), y: collapsed ? place(axis, minute) : undefined });
    }
    return shown;
  });
</script>

{#each marks as { h, minute, hh, y } (h.t)}
  <span class="weather-hour" style:--mark-min={minute} style:--y-vis={y?.vis} style:--y-strips={y?.strips} data-weather-hour={String(hh).padStart(2, "0")} aria-hidden="true">
    <Icon paths={skyIcon(h.sky, h.day)} size={12} />
    <span class="temp">{formatTemp(h.temp, u)}</span>
  </span>
{/each}

<style>
  /* Below the day's cards (they come later in the DOM at the same layer) and the now line, above the day's grid lines. */
  .weather-hour {
    position: absolute;
    z-index: 0;
    top: calc(var(--mark-min) / 1440 * 100% + 2px);
    right: var(--space-2);
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
    color: color-mix(in oklch, var(--muted-foreground) 68%, transparent);
    font-size: var(--text-11);
    font-variant-numeric: tabular-nums lining-nums;
    letter-spacing: var(--tracking-figures);
    line-height: 12px;
    pointer-events: none;
    white-space: nowrap;
  }
  /* A collapsed night (the ribbon's `.body.night`): the now line's rule. */
  :global(.night) .weather-hour {
    top: calc(var(--y-vis) / var(--vis-min) * (100% - var(--strips) * var(--night-strip)) + var(--y-strips) * var(--night-strip) + 2px);
  }
</style>
