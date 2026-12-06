<script lang="ts">
  import { place, type TimeAxis } from "../../../model/time-axis";
  import { dayHidden, type Timed } from "./night-counts";

  // One day's count chips ("Hide the night", spec 2026-11-30 §2): on each collapsed strip, the number of the day's items
  // wholly inside that piece (`night-counts`), none at 0. Rendered by the calendar's column snippet before the day's
  // `DayColumn`, so the day's cards (one crossing into the strip) lie above it. Not focusable and hidden from assistive
  // tech: the gutter label's name carries the counts (§6).
  let { axis, items }: { axis: TimeAxis; items: readonly Timed[] } = $props();

  const chips = $derived.by(() => {
    const counts = dayHidden(items, axis);
    if (!counts) return [];
    const out: { i: number; n: number; vis: number; strips: number }[] = [];
    for (let i = 0; i < counts.length; i++) if (counts[i]! > 0) out.push({ i, n: counts[i]!, ...place(axis, axis.pieces[i]!.from) });
    return out;
  });
</script>

{#if chips.length > 0}
  <div class="night-chips" aria-hidden="true">
    {#each chips as c (c.i)}
      <span class="row" style:--y-vis={c.vis} style:--y-strips={c.strips}><span class="chip" data-night-chip data-piece={c.i}>{c.n}</span></span>
    {/each}
  </div>
{/if}

<style>
  .night-chips {
    position: absolute;
    inset: 0;
    pointer-events: none;
  }
  /* The strip's row in this day (the body's `.night` contract, as the strip's top), the chip centred in it. */
  .row {
    position: absolute;
    top: calc(var(--y-vis) / var(--vis-min) * (100% - var(--strips) * var(--night-strip)) + var(--y-strips) * var(--night-strip));
    right: 0;
    left: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    height: var(--night-strip);
  }
  .chip {
    min-width: 1.125rem;
    box-sizing: border-box;
    padding: 0 0.3125rem;
    border-radius: var(--radius-control);
    background: var(--night-chip-bg);
    color: var(--night-chip-fg);
    font-size: 0.75rem;
    font-variant-numeric: tabular-nums;
    line-height: 1.125rem;
    text-align: center;
  }
</style>
