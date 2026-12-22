<script lang="ts">
  import { formatTime } from "../../core/time";
  import type { Schedule } from "../../model/schedule";
  import { IDENTITY, isIdentity, place, type TimeAxis } from "../../model/time-axis";
  import { shapeOf } from "./Ghost.svelte";

  // The start and end of a timed task being drawn, moved, resized or named (the gesture's ghost, else the open draft), marked in the
  // hour gutter over the hour labels, as Google Calendar does. In the draft's lazy chunk (`Draft.svelte` re-exports
  // it), so it costs the shell nothing; it shows once that chunk has landed (`app` preloads it at idle).
  // `schedule`: the gesture ghost's (a create, a move, a resize), else the open draft's; an all-day one has none.
  // `axis`: the time axis the ribbon shows; on a collapsed night a mark stands at its minute's `place()`, as an hour
  // label does (hide the night, spec 2026-11-30 §3.2).
  let {
    schedule,
    zone,
    hour12,
    axis = IDENTITY,
  }: { schedule: Schedule | undefined; zone: string; hour12: boolean; axis?: TimeAxis } = $props();

  const shape = $derived(schedule ? shapeOf(schedule, zone) : undefined);
  const minutes = $derived(shape?.kind === "grid" ? [shape.start, shape.end] : []);
</script>

{#each minutes as m, i (i)}
  {@const [figure, period] = formatTime(m, hour12).split(" ")}
  {@const y = isIdentity(axis) ? undefined : place(axis, m)}
  <span class="mark" style:--min={m} style:--y-vis={y?.vis} style:--y-strips={y?.strips} data-gutter-mark>{figure}{#if period}<span class="period">{period}</span>{/if}</span>
{/each}

<style>
  /* An hour label (`HourLabels.svelte` `.hour`) in the text colour on the page's ground, which hides the label beneath. */
  .mark {
    position: absolute;
    top: calc(var(--min) / 1440 * 100%);
    right: calc(var(--space-2) - 0.25rem);
    z-index: 1;
    padding: 0.125rem 0.25rem;
    border-radius: var(--radius-control);
    background: var(--background);
    color: var(--foreground);
    font-size: var(--text-11);
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    line-height: 1;
    white-space: nowrap;
    transform: translateY(-50%);
    pointer-events: none;
  }
  /* A collapsed night (the ribbon's `.body.night`, spec 2026-11-30 §3.2): `place(m)` as an hour label. */
  :global(.night) .mark {
    top: calc(var(--y-vis) / var(--vis-min) * (100% - var(--strips) * var(--night-strip)) + var(--y-strips) * var(--night-strip));
  }
  .period {
    margin-inline-start: 0.2em;
    font-size: 0.6875rem;
    letter-spacing: 0.02em;
    opacity: 0.6;
  }
</style>
