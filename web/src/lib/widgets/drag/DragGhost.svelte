<script lang="ts">
  import type { Snippet } from "svelte";
  import type { Drag } from "./drag.svelte";

  // The dragged item's copy (spec §5.4): rendered `position: fixed` at the viewport origin and
  // moved only by `transform` (no layout per frame); it never takes the pointer. `drag` is a `Drag`'s
  // ghost, or the calendar gesture's floating row copy (calendar-to-sidebar spec).
  // `count`: how many items the drag carries (a selected set, multi-selection spec §7), shown as a
  // badge on the copy's corner from 2 up. A ⌥ copy says so with the pointer alone (`--cursor-copy`; owner 2026-12-22).
  let { drag, count = 0, children }: { drag: { readonly ghost: Drag<unknown>["ghost"] }; count?: number; children: Snippet } = $props();

  // On `document.body`, not where the source is: a `position: fixed` copy inside a faded or
  // transformed ancestor (the task editor's popover, subtask-drag spec) would take its opacity or be
  // placed against it. Svelte does not find a moved node at the end, so the action removes it.
  const toBody = (node: HTMLElement) => {
    document.body.append(node);
    return { destroy: () => node.remove() };
  };
</script>

{#if drag.ghost}
  <div
    use:toBody
    class="ghost"
    data-drag-ghost
    aria-hidden="true"
    style:width="{drag.ghost.width}px"
    style:transform="translate3d({drag.ghost.x}px, {drag.ghost.y}px, 0)"
  >
    {@render children()}
    {#if count > 1}<span class="count" data-drag-count>{count}</span>{/if}
  </div>
{/if}

<style>
  .ghost {
    position: fixed;
    top: 0;
    left: 0;
    z-index: var(--z-menu);
    box-sizing: border-box;
    border-radius: var(--radius-control);
    background: var(--popover);
    color: var(--popover-foreground);
    box-shadow: var(--shadow-lg);
    pointer-events: none;
    will-change: transform;
  }
  .count {
    position: absolute;
    top: -8px;
    right: -8px;
    box-sizing: border-box;
    min-width: 20px;
    height: 20px;
    padding: 0 6px;
    border-radius: 10px;
    background: var(--primary);
    color: var(--primary-foreground);
    box-shadow: var(--shadow-sm);
    font-size: var(--text-13);
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    line-height: 20px;
    text-align: center;
  }
</style>
