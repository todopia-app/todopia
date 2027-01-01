<script lang="ts" module>
  import type { Schedule } from "../../model/schedule";

  /** The gutter's start and end marks ride in this chunk (the calendar renders them once it has landed). */
  export { default as GutterMarks } from "./GutterMarks.svelte";
  /** Space held mid-create moves the drawn task (the gesture controller takes it from this chunk). */
  export { spaced, spaceKey } from "./space-keys";

  /** A task being named on the grid: calendar UI state until `Enter`, not data (M3b spec §5.4). */
  export interface DraftState {
    schedule: Schedule;
    title: string;
  }
</script>

<script lang="ts">
  import { t } from "../../core/i18n";
  import { formatTimeRange } from "../../core/time";
  import { MIN_PACK_MIN } from "../../model/calendar";
  import type { Hue } from "../../model/list";
  import { durationLabel } from "../../model/settings";
  import { freeLane, HEADER_PAD, LANE_PX, type CalendarHeader } from "./calendar-state.svelte";
  import { IDENTITY, isIdentity, place, type TimeAxis } from "../../model/time-axis";
  import CardTime from "./CardTime.svelte";
  import { daysText, rangeText, shapeOf } from "./Ghost.svelte";
  import type { DayRange } from "./Ribbon.svelte";

  // The draft (M3b spec §5.4): the ghost that stays after a create gesture, with a focused title
  // field. Rendered once in each ribbon overlay like the ghost: with `range` it is the header
  // overlay's (an all-day proposal, as a bar in the lowest lane free over its days); without, the body overlay's (a card). At
  // rest it is placed like a card (ruling R4: `--day-index` and % of the day, the bar's `--col` in
  // columns), not by `transform`, so a zoom or a re-anchoring moves it with its column, and the
  // body overlay is not windowed, so it keeps its place when its column leaves the window. The
  // overlay takes no presses; the draft opts in. `Enter` and `Esc` are the calendar's to act on
  // (`onsubmit`, `oncancel`); a press outside is its window-level rule. M4c A21: focus leaving the
  // field for an element outside the draft (a Tab out) is `onleave`; a `focusout` with no related
  // target (the window's blur, the calendar's own programmatic blur before it removes the draft)
  // is not. A new schedule (the calendar reopening a draft in place) focuses the field again.
  // Hide the night (spec 2026-11-30 §3.2): the card form on a collapsed night's `axis` is placed as
  // `Card` is (`--y-vis` … `--y2-strips` from `place()`, the body's `.night` rule).
  let {
    schedule,
    title = $bindable(),
    zone,
    hour12,
    range,
    header,
    moving = false,
    axis = IDENTITY,
    hue = "neutral",
    onsubmit,
    oncancel,
    onleave,
  }: {
    schedule: Schedule;
    title: string;
    zone: string;
    hour12: boolean;
    range?: DayRange;
    /** The header's layout (the header overlay's draft): its lane is the lowest free over its days. */
    header?: CalendarHeader;
    /** Being dragged (the calendar's gesture controller): dimmed in place while its ghost moves, as a moved card. */
    moving?: boolean;
    /** The time axis the ribbon shows (`model/time-axis`): a collapsed night places the card form by `place()`. */
    axis?: TimeAxis;
    /** The hue of the list the task lands in (the Inbox): drawn as the card it becomes. */
    hue?: Hue;
    onsubmit: () => void;
    oncancel: () => void;
    /** Focus left the field for `to`, an element outside the draft (a Tab out, M4c A21). */
    onleave: (to: Element) => void;
  } = $props();

  const shape = $derived(shapeOf(schedule, zone));
  const placed = $derived(shape && (range ? shape.kind === "header" : shape.kind === "grid") ? shape : undefined);
  const text = $derived(shape ? rangeText(shape, hour12) : "");
  const label = $derived.by(() => {
    if (!shape) return t("New task");
    return shape.kind === "grid" ? t("New task, {days}, {time}", { days: daysText(shape), time: text }) : shape.time === undefined ? t("New task, {days}, all day", { days: text }) : t("New task, {days}", { days: text });
  });
  const y = $derived(placed?.kind === "grid" && !isIdentity(axis) ? place(axis, placed.start) : undefined);
  const y2 = $derived(
    placed?.kind === "grid" && !isIdentity(axis) ? place(axis, placed.start + Math.max(placed.end - placed.start, MIN_PACK_MIN)) : undefined,
  );

  let input = $state<HTMLInputElement>();
  // Focused when it appears (the draft is created by a press the user just made), without
  // scrolling: a scroll to the field could leave a day edge (the ribbon would settle) or push it
  // under the sticky rows. WebKit reveals the focused field even with `preventScroll`, so the
  // scrollers around it are put back where they were.
  $effect(() => {
    void schedule;
    if (!input) return;
    const at: [Element, number, number][] = [];
    for (let el = input.parentElement; el; el = el.parentElement) at.push([el, el.scrollLeft, el.scrollTop]);
    input.focus({ preventScroll: true });
    for (const [el, left, top] of at) {
      if (el.scrollLeft !== left || el.scrollTop !== top) el.scrollTo({ left, top, behavior: "instant" });
    }
  });

  /**
   * A bar's lane: the lowest one free over its days, where its task's bar lands once named
   * (`layoutHeader` keeps the other bars' lanes and gives a new bar the lowest free one), so it opens
   * below the day's bars, not over the first, and naming it moves nothing.
   */
  const lane = $derived(placed?.kind === "header" && header ? freeLane(header, placed.from, placed.to) : 0);
  /** The all-day lanes' scroll when the bar was placed (the overlay does not scroll with them), px. */
  let lanesTop = $state(0);
  // A bar placed (opened or moved): the all-day lanes (when they scroll) scroll by the least that
  // shows its lane, as the calendar reveals a bar's, and the bar is offset by their scroll.
  $effect(() => {
    void schedule;
    const box = placed?.kind === "header" ? input?.closest("[data-overlay]")?.parentElement?.querySelector("[data-header-box]") : undefined;
    if (!box) return;
    const top = lane * LANE_PX;
    const bottom = top + LANE_PX + HEADER_PAD;
    if (top < box.scrollTop) box.scrollTop = top;
    else if (bottom > box.scrollTop + box.clientHeight) box.scrollTop = bottom - box.clientHeight;
    lanesTop = box.scrollTop;
  });

  function onfocusout(e: FocusEvent) {
    if (e.relatedTarget instanceof Element && !e.relatedTarget.closest("[data-draft]")) onleave(e.relatedTarget);
  }

  function onkeydown(e: KeyboardEvent) {
    if (e.key === "Enter" && !e.isComposing) {
      e.preventDefault();
      onsubmit();
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation(); // never to the editor host or the keymap (as a gesture's Esc)
      oncancel();
    }
  }
</script>

{#if placed}
  <!-- A press on the draft around its field keeps the focus in the field (the mouse's default would
       move it to the ribbon, a focus leaving the draft: `onleave` would discard an empty draft, so a
       double-click on a slot lost the draft its first click opened under the pointer). -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    onmousedown={(e) => {
      if (e.target !== input) e.preventDefault();
    }}
    class="draft"
    class:bar={placed.kind === "header"}
    class:short={placed.kind === "grid" && Math.max(placed.end - placed.start, MIN_PACK_MIN) <= 45}
    class:moving
    data-draft
    style:--day-index={placed.kind === "grid" ? `calc(${placed.day} - var(--first-day))` : undefined}
    style:--start-min={placed.kind === "grid" ? placed.start : undefined}
    style:--dur-min={placed.kind === "grid" ? Math.max(placed.end - placed.start, MIN_PACK_MIN) : undefined}
    style:--y-vis={y?.vis}
    style:--y-strips={y?.strips}
    style:--y2-vis={y2?.vis}
    style:--y2-strips={y2?.strips}
    style:--col={placed.kind === "header" && range ? placed.from - range.from : undefined}
    style:--span={placed.kind === "header" ? placed.to - placed.from + 1 : undefined}
    style:--lane={placed.kind === "header" ? lane : undefined}
    style:--lanes-top={placed.kind === "header" ? `${lanesTop}px` : undefined}
    style:--lane-px="{LANE_PX}px"
    style:--hue-surface="var(--pop-{hue}-card)"
    style:--hue-edge="var(--pop-{hue}-ink)"
  >
    <span class="check" aria-hidden="true"><span class="box"></span></span>
    {#if placed.kind === "grid"}
      <span class="text">
        <input
          bind:this={input}
          bind:value={title}
          type="text"
          class="field"
          data-task-title
          aria-label={label}
          placeholder={t("New task")}
          autocomplete="off"
          spellcheck="false"
          {onkeydown}
          {onfocusout}
        />
        <CardTime {...formatTimeRange(placed.start, placed.end, hour12)} />
      </span>
      <span class="duration">{durationLabel(placed.end - placed.start)}</span>
    {:else}
      <input
        bind:this={input}
        bind:value={title}
        type="text"
        class="field"
        data-task-title
        aria-label={label}
        placeholder={t("New task")}
        autocomplete="off"
        spellcheck="false"
        {onkeydown}
        {onfocusout}
      />
    {/if}
  </div>
{/if}

<style>
  .draft {
    position: absolute;
    display: flex;
    flex-direction: column;
    box-sizing: border-box;
    overflow: hidden;
    /* The card it becomes (`Card.svelte`): exact same geometry and flat surface with a quiet 1 px focus hairline so Enter never jumps. */
    --card-r: min(0.375rem, var(--radius-card));
    --edge-r: calc(var(--card-edge) + (1 - sign(var(--card-edge))) * var(--card-r));
    padding: 0 0.25rem 0 1.6875rem;
    border-left: var(--card-edge) solid var(--hue-edge);
    border-radius: var(--edge-r) var(--card-r) var(--card-r) var(--edge-r);
    box-shadow: var(--card-shadow);
    background: var(--hue-surface);
    color: var(--card-text);
    font-size: var(--text-13);
    line-height: 1.125rem;
    letter-spacing: -0.006em;
    pointer-events: auto;
    /* A drag of its body, the field's included, moves it (the calendar's gestures); a click still puts the caret. */
    cursor: grab;
    /* Named so descendants query the draft's own height while `.text` is its own container for `CardTime`. */
    container: draft / size;
  }
  .draft.short:not(.bar) {
    --card-r: min(0.25rem, var(--radius-card));
  }
  .moving {
    opacity: 0.28;
  }
  /* A card: the column's place, inset and min-height as `Card.svelte` (1 rem) so Enter never jumps
     (from the column's own edge here, so past its line too). */
  .draft:not(.bar) {
    top: calc(var(--start-min) / 1440 * 100% + var(--slot-start));
    left: calc(var(--day-index) * 100% / var(--canvas-days) + var(--slot-start));
    width: calc(100% / var(--canvas-days) - var(--slot-start) - var(--slot-end));
    height: calc(var(--dur-min) / 1440 * 100% - var(--slot-start) - var(--slot-end));
    min-height: 1rem;
  }
  /* A collapsed night (the ribbon's `.body.night`): placed as `Card` is (spec 2026-11-30 §3.1). */
  :global(.night) .draft:not(.bar) {
    top: calc(var(--y-vis) / var(--vis-min) * (100% - var(--strips) * var(--night-strip)) + var(--y-strips) * var(--night-strip) + var(--slot-start));
    height: calc(
      (var(--y2-vis) - var(--y-vis)) / var(--vis-min) * (100% - var(--strips) * var(--night-strip)) +
        (var(--y2-strips) - var(--y-strips)) * var(--night-strip) - var(--slot-start) - var(--slot-end)
    );
  }
  /* A bar: its lane of the header, from the box's left edge (`range.from`), as `HeaderLanes.svelte`. */
  .draft.bar {
    --inset: 3px;
    top: calc(var(--lane) * var(--lane-px) + var(--inset) - var(--lanes-top));
    left: calc(var(--col) * 100% / var(--header-days) + var(--slot-start));
    width: calc(var(--span) * 100% / var(--header-days) - var(--slot-start) - var(--slot-end));
    height: calc(var(--lane-px) - 6px);
    flex-direction: row;
    align-items: center;
    gap: 0.375rem;
    padding: 0 0.4375rem;
    border-radius: min(0.3125rem, var(--radius-card));
    font-size: var(--text-13);
    line-height: 1rem;
    letter-spacing: -0.006em;
  }
  .draft:not(.bar) .text {
    position: absolute;
    top: var(--card-inset);
    right: 0.25rem;
    bottom: var(--card-inset);
    left: 1.6875rem;
    display: flex;
    flex-direction: column;
    container-type: size;
  }
  .draft:not(.bar) .check {
    --box: min(0.875rem, 100% - 2px);
    position: absolute;
    top: calc(var(--card-inset) + (1.125rem - var(--box)) / 2);
    left: 0.4375rem;
    height: var(--box);
    aspect-ratio: 1;
  }
  .draft:not(.bar) .box {
    width: 100%;
    height: 100%;
  }
  .draft.bar .check {
    display: flex;
    flex: none;
  }
  /* As large as on the card it becomes. */
  @media (pointer: coarse) {
    .draft:not(.bar) .check {
      --box: min(1.125rem, 100% - 2px);
      left: 0.25rem;
    }
    .draft.bar .check {
      --box: 1.125rem;
    }
  }
  /* The duration, always: centred on the title's line at the right while the card is short (the title keeps clear of it),
     in the bottom right corner once a line under the title and time is free. */
  .duration {
    position: absolute;
    top: calc(var(--card-inset) + (1.125rem - 0.875rem) / 2);
    right: 0.4375rem;
    color: color-mix(in oklch, var(--card-text-muted) 75%, transparent);
    font-size: var(--text-11);
    line-height: 0.875rem;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    pointer-events: none;
  }
  @container draft (height < 2.5rem) {
    .draft:not(.bar) .field {
      margin-right: 2.75rem;
    }
  }
  @container draft (height >= 2.5rem) {
    .duration {
      top: auto;
      bottom: 0.3125rem;
    }
  }
  .field {
    flex: 1 1 auto;
    min-width: 0;
    padding: 0;
    border: 0;
    outline: 0;
    background: transparent;
    color: inherit;
    font: inherit;
    font-weight: var(--weight-title);
    letter-spacing: inherit;
    cursor: inherit;
  }
  /* On a card the field is the title's one line at the top, the time right under it (as `Card.svelte`). */
  .draft:not(.bar) .field {
    flex: none;
    height: 1.125rem;
    line-height: inherit;
  }
  .field::placeholder {
    color: var(--card-text-muted);
    font-weight: 400;
    letter-spacing: inherit;
    opacity: 1;
  }
  /* The empty checkbox drawn (no input: the draft's one field stays its only input), in the box's own tokens
     (`ui/Checkbox.svelte`'s `.check`, unchecked). */
  .box {
    display: block;
    box-sizing: border-box;
    width: 0.875rem;
    height: 0.875rem;
    border: 1.25px solid color-mix(in oklch, var(--card-text) 22%, transparent);
    border-radius: calc(var(--radius-check) * 0.75);
    background: transparent;
  }
  @media (pointer: coarse) {
    .box {
      width: 1.375rem;
      height: 1.375rem;
    }
  }
</style>
