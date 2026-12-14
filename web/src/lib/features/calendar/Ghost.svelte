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
  import { MIN_PACK_MIN } from "../../model/calendar";
  import type { Hue } from "../../model/list";
  import { durationLabel } from "../../model/settings";
  import { CANVAS_RADIUS } from "../../model/ribbon";
  import { isIdentity, yAt } from "../../model/time-axis";
  import { freeLane, LANE_PX, type CalendarHeader } from "./calendar-state.svelte";
  import type { GhostState } from "./gestures.svelte";
  import CardTime from "./CardTime.svelte";
  import type { DayRange } from "./Ribbon.svelte";

  // The moving ghost of a calendar gesture (M3b spec §5.4): Sorbet's dashed card in Loam's tokens
  // (a dashed 1.5 px border in the list's ink, its pastel surface at reduced opacity), naming the
  // task and the time range or the dates. Rendered twice by the calendar, once in each ribbon
  // overlay (ruling R4): with `range` it is the header overlay's and draws only a header-shaped
  // proposal (all-day, or timed across midnight) as a bar above the bars: in lane 0, or in the lane its
  // `place` frees (header order, ADR 0021: the group's other bars slide aside, `HeaderLanes`), gliding
  // between places; without, the
  // body overlay's, drawing only a proposal inside one local day as a card. Placed by
  // `transform: translate(px, px)` from the ribbon's geometry of this frame (the zoom is off during
  // a gesture), sized in px; on a collapsed night a card's y and height are its minutes' on the axis shown (`geo.axis`).
  // A `none` proposal keeps the last allowed place, drawn "not allowed". The corner
  // badge: a sidebar set's size, a ⌥-drag's "+" (duplicate tasks spec §6.1; with a set, "+3").
  // A create (a drawn slot or header cell, or the draft moved) is drawn as the draft it becomes, which is drawn as the
  // card it becomes (`Draft.svelte`): `createHue` is the hue of the list it lands in (the Inbox).
  let {
    ghost,
    zone,
    hour12,
    range,
    createHue,
    header,
  }: {
    ghost: GhostState;
    zone: string;
    hour12: boolean;
    range?: DayRange;
    createHue?: Hue;
    /** The header's layout (the header overlay's ghost): a created bar stands in the lowest lane free over its days, as its draft. */
    header?: CalendarHeader;
  } = $props();

  const shape = $derived(shapeOf(ghost.proposal.schedule, zone));
  const text = $derived(shape ? rangeText(shape, hour12) : "");
  /** A card's time range, shown as the card shows it (`CardTime`); a bar keeps its one line of time and days. */
  const times = $derived(
    shape?.kind === "grid" && range === undefined ? formatTimeRange(shape.start, shape.end, hour12) : undefined,
  );
  const badge = $derived(ghost.copy ? `+${ghost.count ?? ""}` : ghost.count);
  /** A create: drawn as the draft it becomes, so the release changes nothing but the caret. */
  const create = $derived(ghost.proposal.kind === "draft");
  const hue = $derived(create && createHue ? createHue : ghost.hue);

  /** The card's insets in its column (as `Card.svelte`): left, right, px. */
  const INSET_L = 2;
  const INSET_R = 4;
  /** A bar's inset in its lane (as `HeaderLanes.svelte`), px. */
  const INSET = 2;

  const box = $derived.by(() => {
    const s = shape;
    const g = ghost.geo;
    if (!s) return undefined;
    if (range) {
      if (s.kind !== "header") return undefined;
      const place = ghost.proposal.kind === "change" ? ghost.proposal.place : undefined;
      // A create: the lane its draft opens in, from the lanes' visible top (they may scroll).
      // (The header overlay's ghost is the calendar's one: its header box is the document's.)
      const free = create && header ? freeLane(header, s.from, s.to) * LANE_PX - (document.querySelector("[data-header-box]")?.scrollTop ?? 0) : 0;
      const y = (place === undefined ? free : place.y) + INSET;
      return { x: (s.from - range.from) * g.colW + INSET, y, w: (s.to - s.from + 1) * g.colW - 2 * INSET, h: LANE_PX - 2 * INSET };
    }
    if (s.kind !== "grid") return undefined;
    // The overlay's left edge is canvas column 0, the day `origin − R`.
    const x = (s.day - (g.origin - CANVAS_RADIUS)) * g.colW + INSET_L;
    const w = g.colW - INSET_L - INSET_R;
    // A create stands 1 px short of its slot, as the card it becomes.
    const short = create ? 1 : 0;
    if (isIdentity(g.axis)) return { x, y: s.start * g.pxPerMin, w, h: Math.max(s.end - s.start, MIN_PACK_MIN) * g.pxPerMin - short };
    // A collapsed night (spec 2026-11-30 §3.2): the minutes' y on the axis shown, the strip's part proportional.
    const y = yAt(g.axis, s.start, g.pxPerMin);
    return { x, y, w, h: Math.max(yAt(g.axis, s.end, g.pxPerMin) - y, MIN_PACK_MIN * g.pxPerMin) - short };
  });
</script>

{#if box}
  <div
    class="ghost"
    class:bar={range !== undefined}
    class:blocked={!ghost.allowed}
    class:create
    aria-hidden="true"
    style:transform="translate({box.x}px, {box.y}px) scale(var(--lift))"
    style:width="{box.w}px"
    style:height="{box.h}px"
    style:--hue-surface="var(--pop-{hue}-card)"
    style:--hue-edge="var(--pop-{hue}-ink)"
  >
    {#if create}<span class="check" aria-hidden="true"><span class="box"></span></span>{/if}
    {#if times}
      <span class="text">
        {#if ghost.title}<span class="title" data-task-title>{ghost.title}</span>
        {:else if create}<span class="title placeholder">New task</span>{/if}
        <CardTime start={times.start} end={times.end} alone={!ghost.title && !create} />
      </span>
      {#if shape?.kind === "grid"}<span class="duration">{durationLabel(shape.end - shape.start)}</span>{/if}
    {:else}
      {#if ghost.title}<span class="title" data-task-title>{ghost.title}</span>
      {:else if create}<span class="title placeholder">New task</span>{/if}
      <span class="time">{text}</span>
    {/if}
    {#if badge !== undefined}<span class="count" class:plus={badge === "+"} data-ghost-count>{badge}</span>{/if}
  </div>
{/if}

<style>
  .ghost {
    --surface: var(--hue-surface);
    --edge: var(--hue-edge);
    position: absolute;
    top: 0;
    left: 0;
    display: flex;
    flex-direction: column;
    box-sizing: border-box;
    overflow: hidden;
    padding: 0.125rem 0.25rem;
    border: 1.5px dashed var(--edge);
    border-radius: min(0.5rem, var(--radius-card));
    background: color-mix(in oklab, var(--surface) 80%, transparent);
    color: var(--card-text);
    font-size: var(--text-13);
    line-height: 1.125rem;
    letter-spacing: -0.006em;
    pointer-events: none;
    will-change: transform;
    /* Lifted off the grid (UX polish 2026-11-19): raised by a shadow while it moves. */
    box-shadow: var(--shadow-md);
    transform-origin: center;
  }
  /* The lift: as the drag starts the ghost rises, a touch larger and raised, and stays so until the
     drop (where the card settles back). The scale is `--lift` inside the placing `transform`, after
     the translate, so it grows about its own centre and never leaves its place (the standalone
     `scale` property would apply before the translate and move it). Reduced motion: no rise, the
     shadow alone. */
  @property --lift {
    syntax: "<number>";
    inherits: false;
    initial-value: 1;
  }
  @media (prefers-reduced-motion: no-preference) {
    .ghost {
      --lift: 1.03;
      animation: lift 100ms var(--ease-out);
    }
    .ghost.bar {
      --lift: 1.015;
    }
  }
  @keyframes lift {
    from {
      --lift: 1;
      box-shadow: var(--shadow-xs);
    }
  }
  .bar {
    flex-direction: row;
    align-items: center;
    gap: 0.25rem;
  }
  /* A header bar jumps between columns and places at once, as a card does (owner 2026-11-30: it glided, ADR 0021). */
  /* A create is drawn as the draft it becomes, and the draft as the card it becomes (`Card.svelte`, `HeaderLanes.svelte`):
     the list's colour edge and surface, the card's shadow and an empty checkbox, outlined in the card's focus ring
     (the field is focused at once); lying in the grid (no lift); "New task" as its placeholder and the duration in
     the corner. The release only puts the caret in. */
  .ghost.create {
    --lift: 1;
    --card-r: min(0.5rem, var(--radius-card));
    --edge-r: calc(var(--card-edge) + (1 - sign(var(--card-edge))) * var(--card-r));
    padding: 0 0.25rem 0 1.625rem;
    border: 0;
    border-left: var(--card-edge) solid var(--edge);
    border-radius:
      var(--edge-r) var(--card-r) var(--card-r) var(--edge-r) /
      min(var(--card-r), 15%);
    outline: 1.5px dashed var(--card-ring);
    outline-offset: -1.5px;
    background: var(--surface);
    box-shadow: var(--card-shadow);
    animation: none;
    container-type: size;
  }
  .ghost.create.bar {
    padding: 0 0.25rem 0 0.375rem;
    border-radius: min(0.375rem, var(--radius-card));
  }
  .create .text {
    padding-block: 0.25rem;
  }
  .create:not(.bar) .check {
    position: absolute;
    top: 0.3125rem;
    left: 0.25rem;
    display: flex;
    transform: scale(0.889);
    transform-origin: top left;
  }
  .create.bar .check {
    display: flex;
    flex: none;
    transform: scale(0.889);
  }
  .placeholder {
    color: var(--card-text-muted);
    font-weight: 400;
  }
  /* The duration of a card being drawn, moved or resized, always: on the title's line at the right while the card is
     short (the title keeps clear of it; left of a badge), in the bottom right corner once a line under the title and
     time is free. The card ghost is its container. */
  .ghost:not(.bar) {
    container-type: size;
  }
  .duration {
    position: absolute;
    top: 0.375rem;
    right: 0.375rem;
    color: var(--card-text-muted);
    font-size: var(--text-11);
    line-height: 0.875rem;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  @container (height < 3.5rem) {
    .ghost:not(.bar) .title {
      margin-right: 4rem;
    }
    .ghost:has(.count) .duration {
      right: 2.25rem;
    }
    .ghost:not(.bar):has(.count) .title {
      margin-right: 6rem;
    }
  }
  @container (height >= 3.5rem) {
    .duration {
      top: auto;
      bottom: 0.1875rem;
    }
  }
  /* Not allowed (the proposal is `none`): the last allowed place, greyed. */
  .blocked {
    --edge: var(--muted-foreground);
    --surface: var(--muted);
    color: var(--foreground);
    opacity: 0.7;
  }
  /* A sidebar set's size (multi-selection §7), a copy's "+": a small pill in the ghost's corner, a circle while it holds one character. */
  .count {
    position: absolute;
    top: 0.125rem;
    right: 0.25rem;
    box-sizing: border-box;
    min-width: 1.25rem;
    height: 1.25rem;
    padding: 0 0.3125rem;
    border-radius: var(--radius-control);
    background: var(--edge);
    color: var(--background);
    font-size: var(--text-13);
    line-height: 1.25rem;
    text-align: center;
  }
  /* A lone "+" a size up, so it reads at a glance; the font's "+" sits on the maths axis, under the line's
     middle: lifted to the circle's centre. */
  .plus {
    padding-bottom: 0.125rem;
    font-size: var(--text-18);
    line-height: 1.125rem;
  }
  /* A card's title and time (`CardTime`'s container: its content box is their area). */
  .text {
    display: flex;
    flex: 1 1 auto;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
    overflow: hidden;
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
  .time {
    flex: none;
    color: var(--card-accent, var(--edge));
    font-size: var(--text-13);
    font-variant-numeric: tabular-nums;
  }
  /* The empty checkbox drawn (no input: the draft's one field stays its only input), in the box's own tokens
     (`ui/Checkbox.svelte`'s `.check`, unchecked). */
  .box {
    display: block;
    box-sizing: border-box;
    width: 1.125rem;
    height: 1.125rem;
    border: 1.5px solid var(--muted-foreground);
    border-radius: var(--radius-check);
    background: var(--input);
  }
  @media (pointer: coarse) {
    .box {
      width: 1.375rem;
      height: 1.375rem;
    }
  }
</style>
