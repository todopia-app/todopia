<script lang="ts">
  import { onBack } from "./back";
  import type { Placement } from "@floating-ui/dom";
  import type { Snippet } from "svelte";
  import { loadTabOrder, loadedTabOrder } from "./tab-order-chunk";
  import { anchorFloating } from "./position";

  // How far a touch may move between press and lift and still count as a tap.
  const TAP_SLOP = 10;

  // A non-modal floating panel next to `anchor` (the compact task editor beside its row): no focus
  // trap, no scrim, no `aria-modal`; the page behind stays usable. Placed by `anchorFloating`
  // (Floating UI `flip` / `shift` / `autoUpdate`, the same path as `Menu`). The owner moves focus
  // in and back out. If the anchor leaves the DOM (windowed scrolling, a collapse) or the owner
  // drops it (a `bind:this` goes null), the popover stays at the anchor's last rect until closed.
  // `onclose("outside")` follows a press outside the popover and its anchor, except a press on an
  // element `isInside` claims (the owner exempts task rows, which re-target instead) or inside a
  // modal layer (`aria-modal`: a dialog opened over the popover, such as the list picker, owns that
  // interaction; the popover sits below `--z-dialog`, a menu above; a modal layer that holds the popover
  // itself is no such dialog, a press there is outside). A mouse or pen press counts at
  // `pointerdown`; a touch counts when it lifts within a few pixels, so a touch that becomes a
  // scroll (`pointercancel`, or moved) does not close it. `onclose("escape")` follows `Esc` that no
  // inner layer (a menu, an input handling it) took. On close or unmount focus returns as `Menu` and
  // `Dialog` do, only when focus is still inside the popover or was lost: to what `returnFocus`
  // answers (the owner's choice at that moment, e.g. the current task's title button), else the
  // element focused when it opened, else the anchor; the owner decides where focus goes on open.
  // In the Tab order the popover stands right after its anchor, wherever it is in the DOM (`tab-order.ts`).
  let {
    anchor,
    open,
    label,
    placement = "bottom-start",
    onclose,
    isInside,
    returnFocus,
    faded = false,
    children,
  }: {
    anchor: HTMLElement | null;
    open: boolean;
    label: string;
    placement?: Placement;
    onclose: (reason: "outside" | "escape") => void;
    isInside?: (target: Element) => boolean;
    returnFocus?: () => HTMLElement | null | undefined;
    /**
     * See-through while the owner drags something out of it (the task editor's subtasks over the
     * calendar): only the look changes; it still takes the pointer (drop zones hit-test rects).
     */
    faded?: boolean;
    children?: Snippet;
  } = $props();

  let root = $state<HTMLDivElement>();
  // The last rect the anchor reported; plain on purpose (it changes with every scroll tick).
  let lastRect: DOMRect | undefined;
  // True once an anchor has been seen while open, so a popover whose anchor is already gone still
  // has a rect to stay at; never shown before that (it would sit at 0,0).
  let anchored = $state(false);

  $effect(() => {
    if (!open) {
      lastRect = undefined;
      anchored = false;
    } else if (anchor) {
      anchored = true;
    }
  });

  $effect(() => {
    if (!open || !root) return;
    const el = anchor;
    if (el) lastRect = el.getBoundingClientRect();
    if (!lastRect) return;
    return anchorFloating(
      {
        contextElement: el?.isConnected ? el : undefined,
        getBoundingClientRect: () => {
          if (el?.isConnected) lastRect = el.getBoundingClientRect();
          return lastRect!;
        },
      },
      root,
      placement,
    );
  });

  // Focus return: the element focused when the popover opened, captured before its children mount
  // (so before the owner moves focus in); applied when this effect is torn down, which is before
  // the popover's DOM goes, so "focus is inside" can still be told from "focus went elsewhere".
  // Plain: the element focused when the popover opened (also the Tab order's last home, `tab-order.ts`).
  let opener: HTMLElement | null = null;
  $effect.pre(() => {
    if (!open) return;
    const active = document.activeElement;
    opener = active instanceof HTMLElement && active !== document.body ? active : null;
    return () => {
      const a = document.activeElement;
      if (a && a !== document.body && !root?.contains(a)) return;
      const chosen = returnFocus?.();
      const target = chosen?.isConnected ? chosen : opener?.isConnected ? opener : anchor?.isConnected ? anchor : null;
      target?.focus();
    };
  });

  // Its place in the Tab order, right after its anchor (`tab-order.ts`, a lazy chunk asked for on open).
  $effect(() => {
    if (open) loadTabOrder().catch(() => {});
  });
  function onTab(e: KeyboardEvent) {
    if (open && root) loadedTabOrder()?.onTab(e, root, returnFocus, anchor, opener);
  }

  $effect(() => {
    if (open) return onBack(() => onclose("escape"));
  });

  let tap: { x: number; y: number } | null = null;

  // A modal layer that does not contain the popover was opened over it; one that does (the schedule
  // panel inside the full editor's dialog) is only where the popover sits. A `Dialog`'s scrim
  // (`data-modal-layer`) is part of its layer: a press on the backdrop is not outside.
  function isOutside(t: Element): boolean {
    const modal = t.closest('[aria-modal="true"], [data-modal-layer]');
    const over = modal !== null && !modal.contains(root ?? null);
    return !(root?.contains(t) || anchor?.contains(t) || over || isInside?.(t));
  }

  function onPointerDown(e: PointerEvent) {
    if (!open || !(e.target instanceof Element) || !isOutside(e.target)) return;
    if (e.pointerType === "touch") tap = { x: e.clientX, y: e.clientY };
    else onclose("outside");
  }

  function onPointerUp(e: PointerEvent) {
    const start = tap;
    tap = null;
    if (!open || !start || e.pointerType !== "touch") return;
    if (Math.hypot(e.clientX - start.x, e.clientY - start.y) <= TAP_SLOP) onclose("outside");
  }

  function onKeydown(e: KeyboardEvent) {
    if (!open || e.defaultPrevented || e.isComposing || e.key !== "Escape") return;
    e.preventDefault();
    onclose("escape");
  }
</script>

<svelte:window
  onpointerdowncapture={onPointerDown}
  onpointerupcapture={onPointerUp}
  onpointercancelcapture={() => (tap = null)}
  onkeydown={(e) => {
    onKeydown(e);
    onTab(e);
  }}
/>

{#if open && (anchor || anchored)}
  <div bind:this={root} class="popover" class:faded role="dialog" aria-label={label} tabindex="-1" data-popover>
    {@render children?.()}
  </div>
{/if}

<style>
  .popover {
    position: fixed;
    top: 0;
    left: 0;
    z-index: var(--z-popover);
    box-sizing: border-box;
    max-width: calc(100vw - 2 * 0.5rem);
    max-height: calc(100vh - 2 * 0.5rem);
    overflow-y: auto;
    /* No drawn edge (owner 2026-12-22): the surface and its shadow set it off; forced colours draw one (below). */
    border: 0;
    border-radius: var(--radius-lg);
    background: var(--popover);
    color: var(--popover-foreground);
    box-shadow: var(--shadow-lg);
    outline: none;
    transition: opacity var(--transition-duration-fast) ease-out;
  }
  @media (forced-colors: active) {
    .popover {
      border: 1px solid;
    }
  }
  .popover.faded {
    opacity: 0.2;
  }
  @media (prefers-reduced-motion: reduce) {
    .popover {
      transition: none;
    }
  }
</style>
