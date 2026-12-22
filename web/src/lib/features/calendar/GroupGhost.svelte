<script lang="ts">
  import { yAt } from "../../model/time-axis";
  import type { Box } from "./band";
  import type { GroupView } from "./gestures.svelte";

  // The ghosts of a group drag (multi-selection spec §6.1), in the band chunk: one dashed box per visible
  // member at the rect its card or bar had when the drag started (px of this overlay), all moved by one
  // wrapper `transform` (invariant 12: nothing else changes while the pointer moves). The calendar renders
  // it in each ribbon overlay: with `header` the bars (the days only, `barDx`), else the cards (`dx`, `dy`).
  // Not `allowed` (no offset yet, or back at the start): drawn "not allowed", as `Ghost`. A ⌥-drag's copy
  // (duplicate tasks spec §6.2) shows one "+N" badge on the grabbed member's box, N the members that land.
  // On a collapsed night (`view.night`, spec 2026-11-30 §3.2) each card is placed by its own minutes on the axis shown
  // (one uniform `dy` would be wrong once a member crosses a strip): the wrapper moves sideways only.
  let { view, header = false }: { view: GroupView; header?: boolean } = $props();

  const boxes = $derived(header ? view.bars : view.cards);
  const night = $derived(header ? undefined : view.night);

  /** A card's top and bottom on the night's axis, from its minutes moved by the offset (its measured insets kept). */
  function placed(b: Box, n: NonNullable<GroupView["night"]>): { top: number; bottom: number } {
    const sp = n.spans.get(b.key);
    if (!sp) return { top: b.top + view.dy, bottom: b.bottom + view.dy };
    return { top: yAt(n.axis, sp.start + n.minutes, n.pxPerMin) + sp.top, bottom: yAt(n.axis, sp.end + n.minutes, n.pxPerMin) + sp.bottom };
  }
</script>

{#if boxes.length > 0}
  <div
    class="group"
    class:blocked={!view.allowed}
    data-group-ghost
    aria-hidden="true"
    style:transform={header ? `translate(${view.barDx}px, 0px)` : `translate(${view.dx}px, ${night ? 0 : view.dy}px)`}
  >
    {#each boxes as b (b.key)}
      {@const y = night ? placed(b, night) : b}
      <div class="box" style:transform="translate({b.left}px, {y.top}px)" style:width="{b.right - b.left}px" style:height="{y.bottom - y.top}px">
        {#if view.copy && b.key === view.grabbed.key}<span class="count" data-ghost-count>+{view.members.length}</span>{/if}
      </div>
    {/each}
  </div>
{/if}

<style>
  .group {
    position: absolute;
    top: 0;
    left: 0;
    pointer-events: none;
    will-change: transform;
  }
  .box {
    position: absolute;
    top: 0;
    left: 0;
    box-sizing: border-box;
    /* The quiet selection look of the calendar's set (`Card` `.in-set`): a 1.25 px line at 58% and a 5% wash (owner 2026-12-21). */
    border: 1.25px solid color-mix(in oklch, var(--selection-ring) 58%, transparent);
    border-radius: min(0.5rem, var(--radius-card));
    background: color-mix(in oklch, var(--selection-ring) 5%, transparent);
  }
  /* The copy badge: `Ghost`'s pill, in the selection's colour. */
  .count {
    position: absolute;
    top: 0.125rem;
    right: 0.25rem;
    box-sizing: border-box;
    min-width: 1.25rem;
    height: 1.25rem;
    padding: 0 0.3125rem;
    border-radius: var(--radius-control);
    background: var(--selection-ring);
    color: var(--background);
    font-size: var(--text-13);
    line-height: 1.25rem;
    text-align: center;
  }
  /* Unchanged / no-op drop keeps the selection tint (class `.blocked` stays on the DOM for state/tests). */
</style>
