<script lang="ts" module>
  import { dateOfEpochDay, epochDayOf, epochDayOfIso, formatDay, formatTime, formatTimeRange } from "../../core/time";
  import { wallOf, type Schedule } from "../../model/schedule";

  /** Where a proposal is drawn: a grid card inside one local day, or a header bar over days (a timed one across midnight keeps its start time). */
  export type Shape = { kind: "grid"; day: number; start: number; end: number } | { kind: "header"; from: number; to: number; time?: number };

  export function shapeOf(s: Schedule, zone: string): Shape | undefined {
    if (s.kind === "none") return undefined;
    if (s.kind === "allDay") {
      const from = epochDayOfIso(s.start);
      const to = epochDayOfIso(s.end);
      return from === undefined || to === undefined ? undefined : { kind: "header", from, to };
    }
    const w = wallOf(s, zone);
    const from = epochDayOf(w.startDay);
    const to = epochDayOf(w.endDay);
    return from === to ? { kind: "grid", day: from, start: w.startMinute, end: w.endMinute } : { kind: "header", from, to, time: w.startMinute };
  }

  const chip = (day: number) => formatDay(dateOfEpochDay(day), "chip");

  /** A shape's days: `Mon 16 Nov`, or `Mon 16 Nov – Wed 18 Nov`. */
  export function daysText(s: Shape): string {
    if (s.kind === "grid") return chip(s.day);
    return s.to > s.from ? `${chip(s.from)} – ${chip(s.to)}` : chip(s.from);
  }

  /** A shape's time range or dates, as the ghost and the draft show them. */
  export function rangeText(s: Shape, hour12: boolean): string {
    if (s.kind === "grid") return `${formatTime(s.start, hour12)}–${formatTime(s.end, hour12)}`;
    return s.time === undefined ? daysText(s) : `${formatTime(s.time, hour12)} ${daysText(s)}`;
  }
</script>

<script lang="ts">
  import { t } from "../../core/i18n";
  import { MIN_PACK_MIN } from "../../model/calendar";
  import { coverStyle } from "../../model/cover";
  import type { Hue } from "../../model/list";
  import { durationLabel } from "../../model/settings";
  import { CANVAS_RADIUS, SLOT_END, SLOT_START } from "../../model/ribbon";
  import { isIdentity, yAt } from "../../model/time-axis";
  import { Checkbox, Icon } from "../../ui";
  import { freeLane, LANE_PX, type CalendarHeader } from "./calendar-state.svelte";
  import type { GhostState } from "./gesture-types";
  import CardTime from "./CardTime.svelte";
  import type { DayRange } from "./Ribbon.svelte";

  // The moving ghost of a calendar gesture (M3b spec §5.4): the task's card (or bar) as it will stand
  // once dropped, lying in the grid at its exact size, no lift and no shadow, so where it lands is plain;
  // a card glides from step to step, its source left behind as a faint trace (owner 2026-12-22, chosen from
  // six looks on localhost). A covered task keeps its photo (`Card.svelte`, `HeaderLanes.svelte` `.cover`). Rendered twice by the calendar, once in each ribbon
  // overlay (ruling R4): with `range` it is the header overlay's and draws only a header-shaped
  // proposal (all-day, or timed across midnight) as a bar above the bars: in lane 0, or in the lane its
  // `place` frees (header order, ADR 0021: the group's other bars slide aside, `HeaderLanes`), gliding
  // between places; without, the
  // body overlay's, drawing only a proposal inside one local day as a card. Placed by
  // `transform: translate(px, px)` from the ribbon's geometry of this frame (the zoom is off during
  // a gesture), sized in px; on a collapsed night a card's y and height are its minutes' on the axis shown (`geo.axis`).
  // A `none` proposal keeps the last allowed place, drawn "not allowed". The corner
  // badge: a sidebar set's size. A ⌥-drag's copy has no sign on it: the pointer says so (owner 2026-12-22).
  // A create (a drawn slot or header cell, or the draft moved) is drawn as the draft it becomes, which is drawn as the
  // card it becomes (`Draft.svelte`): `createHue` is the hue of the list it lands in (the Inbox).
  let {
    ghost,
    zone,
    hour12,
    range,
    createHue,
    header,
    at,
  }: {
    ghost: GhostState;
    zone: string;
    hour12: boolean;
    range?: DayRange;
    createHue?: Hue;
    /** The header's layout (the header overlay's ghost): a created bar stands in the lowest lane free over its days, as its draft. */
    header?: CalendarHeader;
    /** A member of a group drag (`GroupGhost`): its card's own box (px of the group), in the set's outline, not the proposal's place. */
    at?: { left: number; top: number; right: number; bottom: number };
  } = $props();

  const shape = $derived(shapeOf(ghost.proposal.schedule, zone));
  /** A card's time range, shown as the card shows it (`CardTime`); a bar keeps its own line without a date suffix. */
  const times = $derived(
    shape?.kind === "grid" && range === undefined ? formatTimeRange(shape.start, shape.end, hour12) : undefined,
  );
  /** A create: drawn as the draft it becomes, so the release changes nothing but the caret. */
  const create = $derived(ghost.proposal.kind === "draft");
  const hue = $derived(create && createHue ? createHue : ghost.hue);
  const cover = $derived(ghost.cover);

  /** A card or a bar is this much smaller than its slot (as `Card.svelte` and `HeaderLanes.svelte`), px. */
  const SLOT = SLOT_START + SLOT_END;
  /** A bar's inset from its lane's top and bottom (as `HeaderLanes.svelte`), px. */
  const INSET = 3;

  const box = $derived.by(() => {
    const s = shape;
    const g = ghost.geo;
    if (!s) return undefined;
    if (at) return { x: at.left, y: at.top, w: at.right - at.left, h: at.bottom - at.top };
    if (range) {
      if (s.kind !== "header") return undefined;
      const place = ghost.proposal.kind === "change" ? ghost.proposal.place : undefined;
      const id = ghost.proposal.kind === "change" ? ghost.proposal.id : "";
      const lane =
        place !== undefined || !header
          ? 0
          : create
            ? freeLane(header, s.from, s.to)
            : (header.lanes.find((l) => l.id === id || header.items.get(l.id)?.task === id)?.lane ?? 0);
      const y = (place ? place.y : header ? lane * LANE_PX - (document.querySelector("[data-header-box]")?.scrollTop ?? 0) : 0) + INSET;
      return { x: (s.from - range.from) * g.colW + SLOT_START, y, w: (s.to - s.from + 1) * g.colW - SLOT, h: LANE_PX - 2 * INSET };
    }
    if (s.kind !== "grid") return undefined;
    // The overlay's left edge is canvas column 0, the day `origin − R`.
    const x = (s.day - (g.origin - CANVAS_RADIUS)) * g.colW + SLOT_START;
    const w = g.colW - SLOT;
    if (isIdentity(g.axis)) return { x, y: s.start * g.pxPerMin + SLOT_START, w, h: Math.max(s.end - s.start, MIN_PACK_MIN) * g.pxPerMin - SLOT };
    // A collapsed night (spec 2026-11-30 §3.2): the minutes' y on the axis shown, the strip's part proportional.
    const y = yAt(g.axis, s.start, g.pxPerMin);
    return { x, y: y + SLOT_START, w, h: Math.max(yAt(g.axis, s.end, g.pxPerMin) - y, MIN_PACK_MIN * g.pxPerMin) - SLOT };
  });
</script>

{#if box}
  <!-- A new element when the geometry changed (a re-anchoring, another axis): it stands at its place there, no glide from the old one. -->
  {#key ghost.geo}
    <div
      class="ghost"
      class:bar={range !== undefined}
      class:short={shape?.kind === "grid" && Math.max(shape.end - shape.start, MIN_PACK_MIN) <= 45}
      class:blocked={!ghost.allowed && !at}
      class:create
      class:member={at !== undefined}
      class:done={ghost.mark === "check"}
      class:wont-do={ghost.mark === "cross"}
      class:cover={cover !== undefined}
      aria-hidden="true"
      style:transform="translate({box.x}px, {box.y}px)"
      style:width="{box.w}px"
      style:height="{box.h}px"
      style:--hue-surface={ghost.mark === "cross" ? "var(--wont-do-tint)" : `var(--pop-${hue}-card)`}
      style:--hue-edge="var(--pop-{hue}-ink)"
      style={coverStyle(cover)}
    >
      <span class="check" aria-hidden="true">{#if ghost.mark}<Checkbox checked mark={ghost.mark} tabindex={-1} label={ghost.title} onchange={() => {}} />{:else}<span class="box" style:--box-tone={ghost.tone && !cover ? `color-mix(in oklch, var(--pop-${ghost.tone}-ink) 65%, transparent)` : undefined}></span>{/if}</span>
      {#if times}
        <span class="text">
          {#if ghost.title}<span class="title" data-task-title>{#if ghost.repeats}<span class="repeat"><Icon name="repeat" size={16} /></span>{/if}{ghost.title}</span>
          {:else if create}<span class="title placeholder">{t("New task")}</span>{/if}
          <CardTime start={times.start} end={times.end} alone={!ghost.title && !create} />
        </span>
        {#if shape?.kind === "grid" && !at}<span class="duration">{durationLabel(shape.end - shape.start)}</span>{/if}
      {:else}
        {#if ghost.repeats}<span class="repeat"><Icon name="repeat" size={16} /></span>{/if}
        {#if shape?.kind === "header" && shape.time !== undefined}
          <span class="time">{formatTime(shape.time, hour12)}</span>
        {/if}
        {#if ghost.title}<span class="title" data-task-title>{ghost.title}</span>
        {:else if create}<span class="title placeholder">{t("New task")}</span>{/if}
      {/if}
      {#if ghost.count !== undefined}<span class="count" data-ghost-count>{ghost.count}</span>{/if}
    </div>
  {/key}
{/if}

<style>
  .ghost {
    --surface: var(--hue-surface);
    --edge: var(--hue-edge);
    --card-r: min(0.375rem, var(--radius-card));
    --edge-r: calc(var(--card-edge) + (1 - sign(var(--card-edge))) * var(--card-r));
    position: absolute;
    top: 0;
    left: 0;
    display: flex;
    flex-direction: column;
    box-sizing: border-box;
    overflow: hidden;
    padding: 0 0.25rem 0 1.6875rem;
    border: 0;
    border-left: var(--card-edge) solid var(--edge);
    border-radius: var(--edge-r) var(--card-r) var(--card-r) var(--edge-r);
    background: var(--surface);
    color: var(--card-text);
    font-size: var(--text-13);
    line-height: 1.125rem;
    letter-spacing: -0.006em;
    pointer-events: none;
    will-change: transform;
    box-shadow: var(--card-shadow);
  }
  .ghost.short:not(.bar) {
    --card-r: min(0.25rem, var(--radius-card));
  }
  /* The glide: a card moved or resized slides to its next step instead of jumping there. Not a bar (owner 2026-11-30: it
     glided, ADR 0021, and jumps since) and not a create, which is drawn under the pointer. */
  @media (prefers-reduced-motion: no-preference) {
    .ghost:not(.bar):not(.create) {
      transition:
        transform 110ms var(--ease-out),
        height 110ms var(--ease-out);
    }
  }
  /* Header bar matches `HeaderLanes.svelte` pixel for pixel (same gap, padding, tracking). */
  .bar {
    flex-direction: row;
    align-items: center;
    gap: 0.375rem;
    padding: 0 0.4375rem;
    border-radius: min(0.3125rem, var(--radius-card));
    font-size: var(--text-13);
    line-height: 1rem;
    letter-spacing: -0.006em;
  }
  .ghost:not(.bar) {
    min-height: 1rem;
    container: ghost / size;
  }
  .ghost:not(.bar) .check {
    --box: min(0.875rem, 100% - 2px);
    position: absolute;
    top: calc(var(--card-inset) + (1.125rem - var(--box)) / 2);
    left: 0.4375rem;
    display: flex;
    height: var(--box);
    aspect-ratio: 1;
  }
  .ghost:not(.bar) .check > :global(.box) {
    flex: 1;
  }
  .ghost:not(.bar) .box,
  .ghost:not(.bar) .check :global(.check) {
    width: 100%;
    height: 100%;
  }
  .ghost.bar .check {
    --box: 0.8125rem;
    display: flex;
    flex: none;
  }
  /* A closed task's own box and fade, as its card's. */
  .ghost {
    --primary: var(--card-check);
    --primary-foreground: var(--card-check-foreground);
  }
  .check :global(.check) {
    width: var(--box, 0.875rem);
    height: var(--box, 0.875rem);
    border-radius: calc(var(--radius-check) * 0.75);
  }
  /* As large as on the card and the bar it stands for, a finger's too. */
  @media (pointer: coarse) {
    .ghost:not(.bar) .check {
      --box: min(1.125rem, 100% - 2px);
      left: 0.25rem;
    }
    .ghost.bar .check {
      --box: 1.125rem;
    }
  }
  .done {
    opacity: 0.55;
  }
  .wont-do {
    opacity: var(--wont-do-opacity);
  }
  /* A group drag's member: the group's wrapper is the one layer that moves; the set's outline is `Card`'s `.in-set`. */
  .member {
    will-change: auto;
  }
  .member:not(.cover) {
    --selection-ring: var(--card-selection);
  }
  .member::after {
    position: absolute;
    inset: 0;
    box-sizing: border-box;
    border: 1.25px solid color-mix(in oklch, var(--selection-ring) 58%, transparent);
    border-radius: inherit;
    background: color-mix(in oklch, var(--selection-ring) 5%, transparent);
    content: "";
  }
  /* The duration of a card being drawn, moved or resized: in the bottom right corner whenever a second line fits
     (>= 2.5rem, so the title always keeps its full width); on very short cards (< 2.5rem), centred on the title's line
     only for `.create` drafts ("New task") and hidden on existing cards so their title never re-truncates mid-drag. */
  .duration {
    position: absolute;
    top: calc(var(--card-inset) + (1.125rem - 0.875rem) / 2);
    right: 0.4375rem;
    color: var(--time-color, color-mix(in oklch, var(--card-text-muted) 75%, transparent));
    font-size: var(--text-11);
    line-height: 0.875rem;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  @container ghost (height < 2.5rem) {
    .ghost:not(.create):not(.bar) .duration {
      visibility: hidden;
    }
    .ghost.create:not(.bar) .title {
      margin-right: 2.75rem;
    }
    .ghost:has(.count) .duration {
      right: 2.25rem;
    }
    .ghost.create:not(.bar):has(.count) .title {
      margin-right: 4.75rem;
    }
  }
  @container ghost (height >= 2.5rem) {
    .duration {
      top: auto;
      bottom: 0.3125rem;
    }
  }
  /* Unchanged / no-op drop keeps the card's own hue (class `.blocked` stays on the DOM for state/tests). */
  /* A sidebar set's size (multi-selection §7): a small pill in the ghost's corner, a circle while it holds one character. */
  .count {
    position: absolute;
    top: 0.125rem;
    right: 0.25rem;
    box-sizing: border-box;
    min-width: 1.25rem;
    height: 1.25rem;
    padding: 0 0.3125rem;
    border-radius: 0.625rem;
    background: var(--edge);
    color: var(--background);
    font-size: var(--text-13);
    line-height: 1.25rem;
    text-align: center;
  }
  /* A card's title and time (`CardTime`'s container), as `Card.svelte`'s. */
  .text {
    position: absolute;
    top: var(--card-inset);
    right: 0.25rem;
    bottom: var(--card-inset);
    left: 1.6875rem;
    display: flex;
    flex-direction: column;
    container-type: size;
  }
  .title,
  .time {
    min-width: 0;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  .title {
    font-weight: var(--weight-title);
  }
  /* A series' icon, as `Card.svelte` and `HeaderLanes.svelte` draw it. */
  .repeat {
    display: inline-flex;
    margin-right: 0.1875rem;
    vertical-align: -0.0625rem;
  }
  .bar .repeat {
    flex: none;
    margin-right: 0;
  }
  .title.placeholder {
    color: var(--card-text-muted);
    font-weight: 400;
  }
  .time {
    flex: none;
    color: var(--card-accent, var(--edge));
    font-size: var(--text-12);
    font-variant-numeric: tabular-nums;
  }
  /* The empty checkbox drawn (no input: the draft's one field stays its only input), matching `Draft.svelte` and
     `Card.svelte` pixel for pixel so mouseup never jumps. */
  .box {
    display: block;
    box-sizing: border-box;
    width: var(--box, 0.875rem);
    height: var(--box, 0.875rem);
    border: 1.25px solid var(--box-tone, color-mix(in oklch, var(--card-text) 22%, transparent));
    border-radius: calc(var(--radius-check) * 0.75);
    background: transparent;
  }
  .cover .box {
    border-color: var(--tone);
    background: var(--input);
  }
  @media (pointer: coarse) {
    .box {
      width: 1.375rem;
      height: 1.375rem;
    }
  }
</style>
