<script lang="ts">
  import { tick } from "svelte";
  import { t, tn } from "../../../core/i18n";
  import type { Commands } from "../../../commands";
  import { formatTime } from "../../../core/time";
  import { Icon } from "../../../ui";
  import { NIGHT_MAX, NIGHT_MIN, NIGHT_STEP, nightLabel, nightPieces, place, validNight, type TimeAxis } from "../../../model/time-axis";
  import { hiddenCounts, totalHidden, type Timed } from "./night-counts";

  // The night's controls in the hour gutter ("Hide the night", spec 2026-11-30 §2, §5 Handles, §6 Focus order), the
  // calendar's `gutter` snippet after the hour labels. Collapsed: on each strip the band goes on through the gutter;
  // the strip holding the night's start carries the label `☾ 1–7`, a button named "Show night hours, 01:00–07:00, N items
  // hidden" (the clock's times, the items hidden on the days on screen) that opens the night; the other strip of a
  // wrapped night shows `☾` alone. Open: the two handles at the range's edges (`☾ 1 AM`, `☀ 7 AM`) and a small collapse
  // icon (⌃, "Collapse night hours") attached right of the wake handle, in that Tab order (owner 2026-11-30: no separate
  // Collapse button over the hour labels). A handle hangs inside the body when centring it on its line would cross the
  // body's top or bottom edge (a night from 00:00, one ending at 00:00, whose wake handle is on the bottom line), still
  // touching its line. The controls show while the pointer is over the gutter, one has the focus or a handle drags, and
  // always on a coarse pointer; otherwise they are transparent but still focusable and named. A handle follows the pointer's minute anywhere on the day (the open
  // axis is linear, so a minute is the pointer's share of this layer's height), snapped to 15 minutes: its end of the
  // range goes there while the range keeps the rule (an hour to 18 hours, start ≠ end, wrapping allowed), and holds its
  // last valid place while it does not, jumping again once the pointer reaches a valid minute (from 23:00–07:00 the
  // start dragged up to 01:00 crosses the 18-hour limit and lands at 01:00–07:00). Previewed live through `onpreview`,
  // one `calendar.nightHours` on release, none on `Esc`, a cancel or the night collapsing; ↑ / ↓ on a focused handle
  // run one per press (15 minutes, the length clamped, nothing at a clamp). Opening from the label puts the focus on
  // the collapse icon; collapsing while it or a handle has it (by Collapse, `⌘K`, a gesture, a sync) puts it on the label.
  // Every control is anchored at the gutter's left edge, so a label wider than the gutter runs right, over the strip,
  // never off the scroller's edge.
  let {
    axis,
    start,
    end,
    hour12,
    commands,
    items,
    from,
    to,
    onpreview,
  }: {
    /** The axis the ribbon shows. */
    axis: TimeAxis;
    /** The range, a handle's live preview included. */
    start: number;
    end: number;
    hour12: boolean;
    commands: Commands;
    /** A day's grid items, for the label's count. */
    items: (day: number) => readonly Timed[];
    /** The days on screen (epoch days, inclusive): the label counts their hidden items. */
    from: number;
    to: number;
    /** A handle's live range while it drags; `undefined` when the drag ends (after its command) or is cancelled. */
    onpreview?: (range: { start: number; end: number } | undefined) => void;
  } = $props();

  const open = $derived(axis.pieces.length > 0 && !axis.collapsed);
  const cells = $derived(axis.collapsed ? axis.pieces.map((p, i) => ({ i, ...place(axis, p.from) })) : []);
  /** The piece holding the night's start is always the last: the only one, or 23–24 of a wrapped night. */
  const labelled = $derived(axis.pieces.length - 1);
  const hidden = $derived.by(() => {
    if (!axis.collapsed) return 0;
    const days: (readonly [number, readonly Timed[]])[] = [];
    for (let d = from; d <= to; d++) days.push([d, items(d)]);
    return totalHidden(hiddenCounts(days, axis));
  });
  const rangeText = $derived(nightLabel(start, end, hour12));
  const name = $derived(tn(hidden, "Show night hours, {range}, {n} item hidden", "Show night hours, {range}, {n} items hidden", { range: `${formatTime(start, hour12)}–${formatTime(end, hour12)}` }));
  const tip = $derived(hidden > 0 ? t("Show night hours · {range} ({n} hidden)", { range: rangeText, n: hidden }) : t("Show night hours · {range}", { range: rangeText }));
  /** The wake handle's line: a night ending at 00:00 wakes at the day's bottom line (24:00), not its top. */
  const wake = $derived(end === 0 && nightPieces(start, end).length === 1 ? 1440 : end);

  /** A handle's time: `1 AM`, `12:30 AM` on a 12-hour clock, `01:00` on a 24-hour one. */
  const short = (m: number) => (hour12 ? formatTime(m, true).replace(":00 ", " ") : formatTime(m, false));
  const lengthOf = (s: number, e: number) => (e - s + 1440) % 1440;
  /** The range with the moving end at `len` minutes from the fixed one, the length clamped to the rule (the keys). */
  function withLength(which: "start" | "end", s: number, e: number, len: number): { start: number; end: number } {
    const l = Math.min(NIGHT_MAX, Math.max(NIGHT_MIN, len));
    return which === "end" ? { start: s, end: (s + l) % 1440 } : { start: (e - l + 1440) % 1440, end: e };
  }

  let root = $state<HTMLElement>();
  /** The minute under a client y on the open (linear) axis. */
  function minuteAt(y: number): number {
    const r = root!.getBoundingClientRect();
    return r.height > 0 ? ((y - r.top) / r.height) * 1440 : 0;
  }

  /** The drag in progress: ends it without a command. */
  let cancelDrag: (() => void) | undefined;
  /** A handle drags: the controls stay shown though the pointer may leave the gutter. */
  let dragging = $state(false);
  $effect(() => () => cancelDrag?.());
  // The night collapsing (here, a key, another device's switch) ends a live drag without a command.
  $effect(() => {
    if (!open) cancelDrag?.();
  });

  function down(which: "start" | "end", e: PointerEvent) {
    if (e.button !== 0 || !e.isPrimary || cancelDrag || !root) return;
    e.preventDefault(); // no text selection, no native drag
    (e.currentTarget as HTMLElement).focus({ preventScroll: true });
    const s0 = start;
    const e0 = end;
    // Where on the handle it was grabbed: the handle's minute stays under that point, it does not jump to the pointer.
    const grab = minuteAt(e.clientY) - (which === "start" ? s0 : wake);
    const id = e.pointerId;
    let range: { start: number; end: number } | undefined;
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== id) return;
      const at = Math.round(Math.min(1440, Math.max(0, minuteAt(ev.clientY) - grab)) / NIGHT_STEP) * NIGHT_STEP;
      const m = at % 1440; // 24:00 is midnight
      const next = which === "start" ? { start: m, end: e0 } : { start: s0, end: m };
      // An invalid range holds the handle at its last valid place.
      if (!validNight(next.start, next.end)) return;
      const shown = range ?? { start: s0, end: e0 };
      if (shown.start === next.start && shown.end === next.end) return;
      range = next;
      onpreview?.(next);
    };
    const stop = () => {
      dragging = false;
      window.removeEventListener("pointermove", move, true);
      window.removeEventListener("pointerup", up, true);
      window.removeEventListener("pointercancel", cancel, true);
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("blur", cancel);
      cancelDrag = undefined;
    };
    const up = (ev: PointerEvent) => {
      if (ev.pointerId !== id) return;
      stop();
      if (range && (range.start !== s0 || range.end !== e0) && validNight(range.start, range.end)) commands.run("calendar.nightHours", range);
      onpreview?.(undefined);
    };
    const cancel = () => {
      stop();
      onpreview?.(undefined);
    };
    const key = (ev: KeyboardEvent) => {
      if (ev.key !== "Escape") return;
      ev.preventDefault();
      ev.stopPropagation();
      cancel();
    };
    window.addEventListener("pointermove", move, true);
    window.addEventListener("pointerup", up, true);
    window.addEventListener("pointercancel", cancel, true);
    window.addEventListener("keydown", key, true);
    window.addEventListener("blur", cancel);
    cancelDrag = cancel;
    dragging = true;
  }

  /** ↑ moves a handle 15 minutes earlier, ↓ later: one command per key press. */
  function step(which: "start" | "end", e: KeyboardEvent) {
    if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
    e.preventDefault();
    e.stopPropagation();
    if (cancelDrag) return;
    const later = e.key === "ArrowDown" ? 1 : -1;
    const next = withLength(which, start, end, lengthOf(start, end) + (which === "end" ? later : -later) * NIGHT_STEP);
    if ((next.start === start && next.end === end) || !validNight(next.start, next.end)) return;
    commands.run("calendar.nightHours", next);
  }

  // Opening from the focused label focuses Collapse, and back: the control that replaces a focused one takes its focus.
  let refocus = false;
  function toggle(e: MouseEvent) {
    refocus = document.activeElement === e.currentTarget;
    commands.run("calendar.toggleNightOpen");
    // After the flush that mounts the replacing control (whose attachment takes the focus), or at once if the command
    // was refused and nothing replaces it: a later mount must not steal the focus.
    void tick().then(() => (refocus = false));
  }
  // The night collapsing any other way (`⌘K`, a gesture's end, a sync) while one of its open controls has the focus: the
  // label takes it, as `toggle` hands it over. Before the DOM update, while the focused control is still here; only
  // then, so a collapse never takes the focus from elsewhere.
  $effect.pre(() => {
    if (open || !root?.contains(document.activeElement)) return;
    refocus = true;
    void tick().then(() => (refocus = false));
  });
  const takeFocus = (node: HTMLElement) => {
    if (!refocus) return;
    refocus = false;
    node.focus({ preventScroll: true });
  };
</script>

<div class="night-gutter" class:dragging bind:this={root}>
  {#each cells as c (c.i)}
    <div class="cell" data-piece={c.i} style:--y-vis={c.vis} style:--y-strips={c.strips}>
      {#if c.i === labelled}
        <button type="button" class="label" data-night-label data-no-gesture aria-label={name} data-tip={tip} onclick={toggle} {@attach takeFocus}>
          <span aria-hidden="true">☾</span>
        </button>
      {:else}
        <span class="moon" aria-hidden="true">☾</span>
      {/if}
    </div>
  {/each}
  {#if open}
    <div class="at" style:--at={start}>
      <div
        class="handle"
        role="slider"
        tabindex="0"
        aria-label={t("Night starts")}
        aria-orientation="vertical"
        aria-valuemin={0}
        aria-valuemax={1425}
        aria-valuenow={start}
        aria-valuetext={formatTime(start, hour12)}
        onpointerdown={(e) => down("start", e)}
        onkeydown={(e) => step("start", e)}
      >
        <span aria-hidden="true">☾</span> {short(start)}
      </div>
    </div>
    <div class="at" data-night-wake style:--at={wake}>
      <div
        class="handle"
        role="slider"
        tabindex="0"
        aria-label={t("Night ends")}
        aria-orientation="vertical"
        aria-valuemin={0}
        aria-valuemax={1425}
        aria-valuenow={end}
        aria-valuetext={formatTime(end, hour12)}
        onpointerdown={(e) => down("end", e)}
        onkeydown={(e) => step("end", e)}
      >
        <span aria-hidden="true">☀</span> {short(end)}
      </div>
      <button type="button" class="fold" data-no-gesture aria-label={t("Collapse night hours")} onclick={toggle} {@attach takeFocus}>
        <Icon name="chevron-up" size={16} />
      </button>
    </div>
  {/if}
</div>

<style>
  .night-gutter {
    position: absolute;
    inset: 0;
    pointer-events: none;
  }
  /* The strip's band through the gutter (the body's `.night` contract, as the strip's top), its label at the gutter's
     left edge: a label wider than the gutter (`☾ 23:00–07:00`) runs right, over the strip of the first day. */
  .cell {
    position: absolute;
    top: calc(var(--y-vis) / var(--vis-min) * (100% - var(--strips) * var(--night-strip)) + var(--y-strips) * var(--night-strip));
    right: 0;
    left: 0;
    display: flex;
    align-items: center;
    height: var(--night-strip);
    box-sizing: border-box;
    padding-left: var(--space-1);
    border-top: 1px solid var(--grid-line, var(--border));
    /* Plain, as the grid's strip (quiet UI 2026-12-13: no hatch). */
    background: var(--night-strip-bg);
    color: var(--muted-foreground);
    font-size: var(--text-11);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .label,
  .fold,
  .handle {
    pointer-events: auto;
    height: 1.25rem;
    padding: 0 0.25rem;
    border: 0;
    border-radius: var(--radius-control);
    color: color-mix(in oklch, var(--muted-foreground) 52%, transparent);
    font: inherit;
    font-size: var(--text-11);
    font-variant-numeric: tabular-nums;
    line-height: 1.25rem;
    white-space: nowrap;
  }
  .label {
    flex: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    margin-left: auto;
    margin-right: var(--space-1);
    padding: 0 var(--space-1);
    background: transparent;
    line-height: 1;
    cursor: var(--cursor-hand);
  }
  .moon {
    margin-left: auto;
    padding-right: var(--space-2);
    color: color-mix(in oklch, var(--muted-foreground) 52%, transparent);
    line-height: 1;
  }
  /* Open: the controls at their minutes on the linear day, at the gutter's left edge (a wide one runs right, over the
     wash). Centred on its line (a control is 1.25rem tall), a handle hangs inside the body instead where that would
     cross the body's top or bottom edge (`clamp`), its edge still on the line. The wake handle carries the collapse
     icon, a square control of its height, right after it. */
  .at {
    position: absolute;
    top: clamp(0.625rem, var(--at) / 1440 * 100%, 100% - 0.625rem);
    left: var(--space-1);
    display: flex;
    gap: 2px;
    transform: translateY(-50%);
  }
  .handle,
  .fold {
    background: var(--background);
    box-shadow: inset 0 0 0 1px var(--border);
  }
  .handle {
    cursor: ns-resize;
    touch-action: none;
    user-select: none;
  }
  .fold {
    display: grid;
    place-items: center;
    width: 1.25rem;
    padding: 0;
    cursor: var(--cursor-hand);
  }
  /* Shown while the pointer is over the gutter (the layer's parent: the layer itself takes no pointer), a control has
     the focus or a handle drags; transparent otherwise, still focusable and named. Always on a coarse pointer. */
  .handle,
  .fold {
    opacity: var(--night-shown, 0);
  }
  :global(:hover) > .night-gutter,
  .night-gutter:focus-within,
  .dragging {
    --night-shown: 1;
  }
  @media (pointer: coarse) {
    .night-gutter {
      --night-shown: 1;
    }
  }
  @media (hover: hover) and (pointer: fine) {
    .label:hover,
    .fold:hover,
    .handle:hover {
      background: var(--muted);
      color: var(--foreground);
    }
  }
  .label:focus-visible,
  .fold:focus-visible,
  .handle:focus-visible {
    outline: 2px solid var(--ring);
    outline-offset: 1px;
  }
  /* Spec §2: the controls fade in and out (120 ms); nothing moves under reduced motion. */
  @media (prefers-reduced-motion: no-preference) {
    .handle,
    .fold {
      transition: opacity 120ms var(--ease-out);
    }
  }
</style>
