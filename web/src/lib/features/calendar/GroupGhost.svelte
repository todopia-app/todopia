<script lang="ts">
  import { yAt } from "../../model/time-axis";
  import type { Box } from "./band";
  import Ghost from "./Ghost.svelte";
  import type { GroupView } from "./gestures.svelte";
  import type { DayRange } from "./Ribbon.svelte";

  // The ghosts of a group drag (multi-selection spec §6.1), in the band chunk: every visible member drawn as a lone
  // drag draws its card (`Ghost`: the title, the list's colour, the photo, the time it would land on), at the rect its
  // card or bar had when the drag started (px of this overlay), all moved by one wrapper `transform` (invariant 12:
  // while the pointer moves only it changes, and at a step the members' times). The calendar renders it in each ribbon
  // overlay: with `range` the bars (the days only, `barDx`), else the cards (`dx`, `dy`), which glide from step to
  // step as a lone card does.
  // On a collapsed night (`view.night`, spec 2026-11-30 §3.2) each card is placed by its own minutes on the axis shown
  // (one uniform `dy` would be wrong once a member crosses a strip): the wrapper moves sideways only.
  let { view, zone, hour12, range }: { view: GroupView; zone: string; hour12: boolean; range?: DayRange } = $props();

  const boxes = $derived(range ? view.bars : view.cards);
  const night = $derived(range ? undefined : view.night);

  /** A card's box with its top and bottom on the night's axis, from its minutes moved by the offset (its measured insets kept). */
  function placed(b: Box, n: NonNullable<GroupView["night"]>): Box {
    const sp = n.spans.get(b.key);
    if (!sp) return { ...b, top: b.top + view.dy, bottom: b.bottom + view.dy };
    return { ...b, top: yAt(n.axis, sp.start + n.minutes, n.pxPerMin) + sp.top, bottom: yAt(n.axis, sp.end + n.minutes, n.pxPerMin) + sp.bottom };
  }
</script>

{#if boxes.length > 0}
  <!-- New elements when the geometry changed, as `Ghost`: they stand at their place there, no glide from the old one. -->
  {#key view.geo}
    <div
      class="group"
      class:glide={!range}
      class:blocked={!view.allowed}
      data-group-ghost
      aria-hidden="true"
      style:transform={range ? `translate(${view.barDx}px, 0px)` : `translate(${view.dx}px, ${night ? 0 : view.dy}px)`}
    >
      {#each boxes as b (b.key)}
        {@const ghost = view.ghosts.get(b.key)}
        {#if ghost}<Ghost {ghost} {zone} {hour12} {range} at={night ? placed(b, night) : b} />{/if}
      {/each}
    </div>
  {/key}
{/if}

<style>
  .group {
    position: absolute;
    top: 0;
    left: 0;
    pointer-events: none;
    will-change: transform;
  }
  /* `Ghost`'s own glide, the whole set as one. */
  @media (prefers-reduced-motion: no-preference) {
    .glide {
      transition: transform 110ms var(--ease-out);
    }
  }
</style>
