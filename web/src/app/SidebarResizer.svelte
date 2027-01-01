<script lang="ts">
  import { onDestroy } from "svelte";
  import { t } from "../lib/core/i18n";
  import type { Commands } from "../lib/commands";
  import {
    CALENDAR_MIN_WIDTH,
    SIDEBAR_DEFAULT_WIDTH,
    SIDEBAR_MAX_WIDTH,
    SIDEBAR_MIN_WIDTH,
  } from "../lib/model/sidebar-view";

  // The drag handle on the right panel's left border (the sidebar, the backlog and the trash share
  // the slot). A vertical separator: drag it, or focus it and use ←/→ (← widens: the panel is on the
  // right; 16 px a press), Home / End (the smallest / the widest), double-click (the default width; not when either press dragged).
  // While dragging only `onlive` moves (the app sets a CSS variable, once a frame; the calendar's
  // ribbon re-measures on its own); the width is committed once, on release, through
  // `sidebar.setWidth` (a view-state command, no undo step), also when the capture is lost with the button up (no
  // `pointerup` came). `Esc` drops the drag. A drag takes no
  // focus (owner, 2026-11-22: the handle kept it after a drag, lit, and took ←/→ from the calendar):
  // focus stays where it was and `Esc` is heard on the window while the drag runs. The panel may
  // take at most the window width less the side menu and `CALENDAR_MIN_WIDTH`, so the calendar keeps its room.
  let {
    commands,
    width,
    beside = 0,
    onlive,
  }: {
    commands: Commands;
    /** The width in px the panel has now (the live one during a drag). */
    width: number;
    /** What the side menu takes of the window, in px (ADR 0097). */
    beside?: number;
    /** The width a drag is showing, or `undefined` when none is (it ended). */
    onlive: (px: number | undefined) => void;
  } = $props();

  const KEY_STEP = 16;
  let windowWidth = $state(innerWidth);
  const max = $derived(Math.max(SIDEBAR_MIN_WIDTH, Math.min(SIDEBAR_MAX_WIDTH, windowWidth - beside - CALENDAR_MIN_WIDTH)));
  const clamp = (px: number) => Math.min(max, Math.max(SIDEBAR_MIN_WIDTH, Math.round(px)));
  /** The stored width may exceed what the window leaves now: the CSS shows the smaller. */
  const now = $derived(clamp(width));

  let handle = $state<HTMLElement>();
  let dragging = $state(false);
  let drag: { id: number; x: number; from: number; to: number; frame: number } | undefined;
  /**
   * Whether the last two presses moved the width: a `dblclick` resets only when neither did. After a drag the handle
   * sits under the pointer, so grabbing it again at once is the platform's second click, and the browser ends that
   * drag with a `dblclick` (the width snapped back to the default on release).
   */
  let movedBefore = false;
  let moved = false;

  function commit(px: number) {
    commands.run("sidebar.setWidth", { px });
  }

  function onpointerdown(e: PointerEvent) {
    if (e.button !== 0 || !e.isPrimary) return;
    // No text selection, no native drag and no focus move while it runs.
    e.preventDefault();
    handle?.setPointerCapture(e.pointerId);
    drag = { id: e.pointerId, x: e.clientX, from: now, to: now, frame: 0 };
    movedBefore = moved;
    moved = false;
  }

  function onpointermove(e: PointerEvent) {
    if (!drag || e.pointerId !== drag.id) return;
    // The panel is on the right: dragging left widens it.
    const to = clamp(drag.from + (drag.x - e.clientX));
    if (to === drag.to) return;
    drag.to = to;
    dragging = true;
    moved = true;
    // One update a frame, whatever the pointer's rate.
    if (drag.frame === 0) {
      const d = drag;
      d.frame = requestAnimationFrame(() => {
        d.frame = 0;
        if (drag === d) onlive(d.to);
      });
    }
  }

  // A quick flick can be let go further on than the last move the page saw: the width is where the pointer was released.
  function onpointerup(e: PointerEvent) {
    if (!drag || e.pointerId !== drag.id) return;
    onpointermove(e);
    end(true);
  }

  // A lost capture with no button held is a release whose `pointerup` never came: on a fast flick Chrome learns of the
  // release from a move with no button down, drops the capture itself and sends no `pointerup` (owner's log,
  // 2026-12-16: the width snapped back on every such release). Lost while a button is held (taken by another element),
  // it drops the drag.
  function onlostpointercapture(e: PointerEvent) {
    if (drag && e.pointerId === drag.id && e.buttons === 0) onpointerup(e);
    else end(false);
  }

  function end(commitIt: boolean) {
    const d = drag;
    if (!d) return;
    drag = undefined;
    cancelAnimationFrame(d.frame);
    if (handle?.hasPointerCapture(d.id)) handle.releasePointerCapture(d.id);
    if (commitIt && d.to !== d.from) commit(d.to);
    // The commit above already changed the stored width in this same turn: one render.
    onlive(undefined);
    dragging = false;
  }

  // Unmounted mid-drag (`]` hides the panel, the layout turns narrow, the engine changes): the
  // pointer capture's `lostpointercapture` no longer reaches the handle, so drop the drag here, or the
  // app's live width and `resizing` state would stay until the next drag.
  onDestroy(() => end(false));

  // `Esc` during a drag, wherever focus is: it drops the drag and nothing else (capture, so an open
  // editor or menu does not close on the same key).
  function onwindowkeydown(e: KeyboardEvent) {
    if (e.key !== "Escape" || !drag) return;
    e.preventDefault();
    e.stopPropagation();
    end(false);
  }

  function onkeydown(e: KeyboardEvent) {
    if (e.isComposing || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
    let px: number | undefined;
    if (e.key === "ArrowLeft") px = now + KEY_STEP;
    else if (e.key === "ArrowRight") px = now - KEY_STEP;
    else if (e.key === "Home") px = SIDEBAR_MIN_WIDTH;
    else if (e.key === "End") px = max;
    if (px === undefined) return;
    // The handle owns these keys (the calendar's ←/→ would move the period).
    e.preventDefault();
    commit(clamp(px));
  }
</script>

<svelte:window bind:innerWidth={windowWidth} onkeydowncapture={onwindowkeydown} />

<!-- A separator that takes focus is a widget (ARIA window splitter); Svelte's a11y check does not know that. -->
<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
<div
  bind:this={handle}
  class="handle"
  class:dragging
  role="separator"
  aria-orientation="vertical"
  aria-label={t("Resize sidebar")}
  aria-valuenow={now}
  aria-valuemin={SIDEBAR_MIN_WIDTH}
  aria-valuemax={max}
  tabindex="0"
  title={t("Drag to resize, double-click to reset ({n} px)", { n: SIDEBAR_DEFAULT_WIDTH })}
  {onpointerdown}
  {onpointermove}
  {onpointerup}
  onpointercancel={() => end(false)}
  {onlostpointercapture}
  ondblclick={() => {
    if (!movedBefore && !moved) commit(SIDEBAR_DEFAULT_WIDTH);
  }}
  {onkeydown}
></div>

<style>
  /* An 8 px hit area that takes no room: the negative margins make it straddle the panel's border
     (3 px on the calendar's side, 5 on the panel's; the side was kept small for the calendar's scrollbar, which it no longer shows). */
  .handle {
    --left: 3px;
    position: relative;
    z-index: 3;
    flex: none;
    width: 8px;
    margin: 0 calc(-8px + var(--left)) 0 calc(-1 * var(--left));
    outline: none;
    cursor: col-resize;
    touch-action: none;
  }
  /* Antigravity-style resize highlight: traces `.main`'s right border all the way into both rounded corners
     and reveals smoothly from the centre via `clip-path` (so the straight line never carries the corners along). */
  .handle::after {
    --r: min(var(--radius-card), 0.875rem);
    --line: color-mix(in oklch, var(--ring) 55%, transparent);
    content: "";
    position: absolute;
    top: 0;
    bottom: var(--space-2);
    left: calc(var(--left) - var(--r));
    width: var(--r);
    box-sizing: border-box;
    border-right: 1.5px solid var(--line);
    border-top-right-radius: var(--r);
    border-bottom-right-radius: var(--r);
    opacity: 0;
    clip-path: inset(50% 0);
    pointer-events: none;
    transition:
      clip-path 240ms cubic-bezier(0.22, 1, 0.36, 1),
      opacity 160ms var(--ease-out);
  }
  @media (pointer: coarse) {
    .handle {
      --left: 8px;
      width: 20px;
      margin-right: calc(-20px + var(--left));
    }
  }
  @media (hover: hover) and (pointer: fine) {
    .handle:hover::after {
      opacity: 1;
      clip-path: inset(0 0);
      transition-delay: 150ms;
    }
  }
  /* Keyboard focus lights it only while the keyboard drives (`data-input`, `ui/input-modality.ts`): `Esc` puts it out. */
  :global(:where(html:not([data-input="pointer"]))) .handle:focus-visible::after,
  .handle.dragging::after {
    --line: color-mix(in oklch, var(--ring) 78%, transparent);
    opacity: 1;
    clip-path: inset(0 0);
    transition-delay: 0ms;
  }
  @media (prefers-reduced-motion: reduce) {
    .handle::after {
      transition: none;
    }
  }
</style>

