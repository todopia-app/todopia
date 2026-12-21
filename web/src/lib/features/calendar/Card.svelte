<script lang="ts">
  import { selecting, type Commands } from "../../commands";
  import { formatTime, formatTimeRange } from "../../core/time";
  import { MIN_PACK_MIN, type GridItem } from "../../model/calendar";
  import { MIN_PX_PER_MIN } from "../../model/calendar-view";
  import { coverStyle } from "../../model/cover";
  import { SLOT_END, SLOT_START } from "../../model/ribbon";
  import { IDENTITY, isIdentity, place, type TimeAxis } from "../../model/time-axis";
  import type { SyncEngine } from "../../sync";
  import { subtaskProgress } from "../../model/tasks";
  import { celebrating, Checkbox, Icon, ProgressRing } from "../../ui";
  import { GoalRing } from "../../widgets";
  import { goalMarkOf, lookOf } from "./calendar-state.svelte";
  import CardTime from "./CardTime.svelte";

  // A timed card in its day column (spec M3a §6.3): placed by `--start-min` / `--dur-min` in % of
  // the day (the ribbon's positioning contract: nothing here reads the zoom, so a zoom re-renders
  // nothing) and by its packed column; Sorbet's look in Loam's tokens: the list's pastel surface
  // with a 3 px edge in the hue's ink, the title and under it the time range (`CardTime`: small,
  // muted, whole or none, as TickTick — UX polish 5), or the title alone when the card is too short
  // for both (container queries, so the zoom decides it without a re-render). The body is a button
  // carrying `data-task-id` (the editor host anchors the compact editor to it, on its right); click
  // opens the editor compact, a double-click full; the checkbox completes the task. The whole card (`data-task-item`) counts as a task row for the
  // editor's outside-press rule. Done cards are faded and struck through. M3b: the top and bottom
  // 6 px of the button are resize zones (`data-part`, for the calendar's gesture controller; a
  // container query drops the top one under 24 px; a card is never under 16 px); `source` dims the card
  // while a gesture drags it. `lifted` (touch, M3b §5.3): raised, the button and two round handles
  // (`data-part`, `data-handle`: a 44 px target centred on the top and bottom edge; the top one only
  // from 24 px) take `touch-action: none`, so a new touch on them drags instead of scrolling. The
  // lifted card shows past its box (the handles), so its text is clipped by its own box (`.text`).
  // M4c: the button is `data-task-open` and a Tab stop only when `tabbable` (the calendar is one Tab
  // stop, A13), the checkbox never (`x` completes); `selected` outlines it like the focus ring (A22).
  // M5b (spec §6.1, ADR 0017): a card is one item — a task, or an occurrence of a repeating series.
  // The root carries the item key (`data-key`), the button the series' id (`data-task-id`) and, for
  // a due-mode series, the occurrence's date (`data-occurrence`); the open and the checkbox act on
  // that occurrence. A virtual occurrence is faded (`.virtual`); a series' cards show the 12 px
  // repeat icon (`aria-hidden`) before the title and say so in their name. A covered task's card
  // (task cover spec §4, ADR 0020) is `.cover` with `coverStyle`'s custom properties on the card
  // itself: its photo is the card's own background (no extra element or pseudo-element), the title,
  // the time and the checkbox turn light; with `thumbnails` (the covers preference, list covers spec §4.6, 2026-12-11) it
  // is a plain card with the photo small in its top right corner (`.cover-thumb`), as a sidebar row's. A won't-do card (Won't do 2026-11-22, spec §5.4) stays on its day, `.wont-do`
  // and `data-wont-do`: the theme's grey (`--wont-do-tint`) for the surface, the list's colour edge kept (owner: which list it was), fainter than a done card
  // (`--wont-do-opacity`), the ✕ in its box, which reopens it; its gestures are a done card's.
  // Hide the night (spec 2026-11-30 §3.1): on a collapsed night's `axis` the card also carries its
  // start's and end's `place()` (`--y-vis` / `--y-strips`, `--y2-vis` / `--y2-strips`, the end
  // `MIN_PACK_MIN` after the start at least, as `--dur-min`), which the body's `.night` places it by:
  // one box from y(start) to y(end), a crossed strip's part in proportion. On the identity they are
  // not set and the card is placed exactly as before.
  let {
    engine,
    commands,
    item,
    column,
    columns,
    dayLabel,
    tabbable,
    selected = false,
    inSet = false,
    hour12,
    source = false,
    settled = false,
    lifted = false,
    rings = false,
    thumbnails = false,
    axis = IDENTITY,
  }: {
    engine: SyncEngine;
    commands: Commands;
    item: GridItem;
    column: number;
    columns: number;
    /** The day in the accessible name (`Mon 16 Nov`). */
    dayLabel: string;
    /** The calendar's one Tab stop (M4c A13): the roving item of the reading order. */
    tabbable: boolean;
    /** The selected item (M4c A22): outlined. */
    selected?: boolean;
    /** The card's task is in the multi-set (≥ 2 selected; ADR 0023): a 2 px outline in `--selection-ring`, in every input mode. */
    inSet?: boolean;
    hour12: boolean;
    /** The card is the source of the current gesture: dimmed in place. */
    source?: boolean;
    /** A drop just moved the card (UX polish 2026-11-19): it settles into place. */
    settled?: boolean;
    /** The card is lifted (touch): raised, with handles. */
    lifted?: boolean;
    /** Celebrations (UX polish 2): a task with subtasks shows their progress ring in the top right corner. */
    rings?: boolean;
    /** Covers as thumbnails (the `sidebar_covers` preference): a covered card is a plain card with its photo small. */
    thumbnails?: boolean;
    /** The time axis the ribbon shows (`model/time-axis`): a collapsed night places the card by `place()`. */
    axis?: TimeAxis;
  } = $props();

  const look = $derived(lookOf(engine, item.task));
  const goal = $derived(goalMarkOf(engine, item.task));
  const subtasks = $derived(rings ? subtaskProgress(engine, item.task) : undefined);
  const ends = $derived(item.endMin > item.startMin ? formatTimeRange(item.startMin, item.endMin, hour12) : undefined);
  const start = $derived(ends?.start ?? formatTime(item.startMin, hour12));
  const end = $derived(ends?.end);
  const range = $derived(end === undefined ? start : `${start}–${end}`);
  /** The commands' subject: the task, and the occurrence a due-mode series' card is (A13). */
  const subject = $derived(item.occ === undefined ? { id: item.task } : { id: item.task, occurrence: item.occ });
  const kind = $derived(item.virtual ? ", upcoming occurrence" : look.repeats ? ", repeats" : "");
  /** A card the 16 px minimum height (`.card`'s `min-height`, 1rem) can stretch past its slot at the farthest zoom, its
   *  insets included: it lies over the next card of its column, so its own title stays whole (owner 2026-12-16). */
  const raised = $derived(columns === 1 && Math.max(item.endMin - item.startMin, MIN_PACK_MIN) * MIN_PX_PER_MIN < 16 + SLOT_START + SLOT_END);
  const durMin = $derived(Math.max(item.endMin - item.startMin, MIN_PACK_MIN));
  const y = $derived(isIdentity(axis) ? undefined : place(axis, item.startMin));
  const y2 = $derived(isIdentity(axis) ? undefined : place(axis, item.startMin + durMin));
</script>

<div
  class="card"
  class:done={item.done}
  class:wont-do={item.wontDo}
  class:short={durMin <= 45}
  class:source
  class:lifted
  class:settled
  class:selected
  class:stacked={columns > 1}
  class:raised
  class:in-set={inSet}
  class:virtual={item.virtual}
  class:cover={look.cover !== undefined && !thumbnails}
  class:thumbed={look.cover !== undefined && thumbnails}
  class:ringed={subtasks !== undefined}
  data-task-item
  data-key={item.id}
  data-wont-do={item.wontDo ? "" : undefined}
  style:--start-min={item.startMin}
  style:--dur-min={durMin}
  style:--column={column}
  style:--columns={columns}
  style:--y-vis={y?.vis}
  style:--y-strips={y?.strips}
  style:--y2-vis={y2?.vis}
  style:--y2-strips={y2?.strips}
  style:--surface={item.wontDo ? "var(--wont-do-tint)" : `var(--pop-${look.hue}-card)`}
  style:--edge={`var(--pop-${look.hue}-ink)`}
  style={coverStyle(look.cover)}
>
  <button
    type="button"
    class="open"
    data-task-id={item.task}
    data-occurrence={item.occ}
    data-task-open
    data-popover-placement="right-start"
    tabindex={tabbable ? 0 : -1}
    aria-label="{look.title}, {dayLabel}, {range}{kind}"
    onclick={(e) => !selecting(e) && commands.run("task.open", subject)}
    ondblclick={(e) => !selecting(e) && commands.run("task.open", { ...subject, mode: "full" })}
  >
    <span class="text">
      <span class="title" data-task-title>{#if look.repeats}<span class="repeat"><Icon name="repeat" size={16} /></span>{/if}{look.title}</span>
      <CardTime {start} {end} />
    </span>
    <span class="zone top" data-part="top"></span>
    <span class="zone bottom" data-part="bottom"></span>
    {#if lifted}
      <span class="handle top" data-part="top" data-handle></span>
      <span class="handle bottom" data-part="bottom" data-handle></span>
    {/if}
  </button>
  {#if thumbnails && look.cover}<span class="cover-thumb" aria-hidden="true"></span>{/if}
  {#if subtasks}<span class="subtasks" class:idle={subtasks.done === 0}><ProgressRing done={subtasks.done} total={subtasks.total} label="{subtasks.done} of {subtasks.total} subtasks done" title="{subtasks.done} of {subtasks.total} subtasks done" /></span>{/if}
  {#if goal}
    <!-- The goal mark (goals spec §6.7): a control of its own, so no press on it starts a gesture (`data-no-gesture`). -->
    <button
      type="button"
      class="goal-mark"
      data-no-gesture
      data-goal-id={goal.id}
      data-progress={Math.round(goal.progress * 100)}
      aria-label="Goal: {goal.title}"
      title={goal.title}
      tabindex={-1}
      onclick={() => commands.run("goal.open", { id: goal.id })}
    >
      <GoalRing progress={goal.progress} color={goal.hue} size={12} />{goal.target}
    </button>
  {/if}
  <span class="check">
    <Checkbox
      checked={item.done || item.wontDo}
      tone={look.cover ? undefined : look.tone}
      mark={item.wontDo ? "cross" : "check"}
      flash={item.done && celebrating(item.task)}
      tabindex={-1}
      label={item.wontDo ? `Reopen ${look.title}` : item.done ? `Mark ${look.title} as not done` : `Complete ${look.title}`}
      onchange={() => commands.run("task.toggleDone", subject)}
    />
  </span>
</div>

<style>
  /* The card's place, registered as NON-inherited numbers (as the ribbon's `--px-per-min`): each is
     set inline on `.card` and read only there (and by the draft, on itself), so a change restyles
     that one element, not the card's 11. A drop that repacks a day changes `--column` / `--columns`
     of up to every card of it (Task 10b: ~800 elements restyled when they inherited). */
  @property --start-min {
    syntax: "<number>";
    inherits: false;
    initial-value: 0;
  }
  @property --dur-min {
    syntax: "<number>";
    inherits: false;
    initial-value: 0;
  }
  /* A collapsed night's place (`place()` of the start and of the end), set only on that axis. */
  @property --y-vis {
    syntax: "<number>";
    inherits: false;
    initial-value: 0;
  }
  @property --y-strips {
    syntax: "<number>";
    inherits: false;
    initial-value: 0;
  }
  @property --y2-vis {
    syntax: "<number>";
    inherits: false;
    initial-value: 0;
  }
  @property --y2-strips {
    syntax: "<number>";
    inherits: false;
    initial-value: 0;
  }
  @property --column {
    syntax: "<number>";
    inherits: false;
    initial-value: 0;
  }
  @property --columns {
    syntax: "<number>";
    inherits: false;
    initial-value: 1;
  }
  /* The same hair of space to the lines on all four sides (owner 2026-12-20, as Apple Calendar): the ribbon's
     `--slot-start` / `--slot-end`, the day's box starting after its own line.
     Overlapping cards cascade (UX polish 2026-11-19, as Google Calendar): a card starts at its column
     and runs to the day's right inset, and the next column's card lies on top of it. Each nested step
     indents gently (~28 px, aligned with the parent's title column, capped by the cluster width) instead
     of jumping to 50 %, so a task nested inside a longer task keeps most of the day's width. */
  .card {
    --avail: calc(100% - 2 * var(--slot-end));
    --step: min(1.75rem, calc(var(--avail) * 0.65 / var(--columns)));
    --offset: calc(var(--column) * var(--step));
    position: absolute;
    top: calc(var(--start-min) / 1440 * 100% + var(--slot-start));
    left: calc(var(--slot-end) + var(--offset));
    width: calc(var(--avail) - var(--offset));
    /* Back-to-back tasks are parted by the line between them, or by its width off the hour. Never shorter than
       the title's line at its smallest (owner 2026-12-16: a 15-minute card zoomed out was a bare strip): drawn only, so
       the packing, the times and the zoom's restyle-only contract stay; a later card in the column lies over it. */
    height: calc(var(--dur-min) / 1440 * 100% - var(--slot-start) - var(--slot-end));
    min-height: 1rem;
    box-sizing: border-box;
    overflow: hidden;
    /* The theme's edge width (0 in quiet UI / Blossom: flat Google Calendar style, surface alone carries the colour). */
    --card-r: min(0.375rem, var(--radius-card));
    --edge-r: calc(var(--card-edge) + (1 - sign(var(--card-edge))) * var(--card-r));
    border-left: var(--card-edge) solid var(--edge);
    border-radius: var(--edge-r) var(--card-r) var(--card-r) var(--edge-r);
    box-shadow: var(--card-shadow);
    background: var(--surface);
    color: var(--card-text);
    /* A checked box in the card's own colours (Neon's lit cards take a dark box). */
    --primary: var(--card-check);
    --primary-foreground: var(--card-check-foreground);
    /* The one-line form below is chosen by the card's own height (the zoom changes it); named for the rules of an
       element inside `.text` (itself a container) that ask the card. */
    container: card / size;
  }
  /* Short cards (<= 45 min): crisp 4 px corners so 16–22 px tiles stay sharp rectangles instead of pills at any zoom. */
  .card.short {
    --card-r: min(0.25rem, var(--radius-card));
  }
  /* A collapsed night (the ribbon's `.body.night`, spec 2026-11-30 §3.1): the start's and the end's `place()` in % of
     the body less its strips, plus the strips before them; the same insets. */
  :global(.night) .card {
    top: calc(var(--y-vis) / var(--vis-min) * (100% - var(--strips) * var(--night-strip)) + var(--y-strips) * var(--night-strip) + var(--slot-start));
    height: calc(
      (var(--y2-vis) - var(--y-vis)) / var(--vis-min) * (100% - var(--strips) * var(--night-strip)) +
        (var(--y2-strips) - var(--y-strips)) * var(--night-strip) - var(--slot-start) - var(--slot-end)
    );
  }
  .open {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    gap: 0;
    box-sizing: border-box;
    width: 100%;
    /* The vertical padding is the text box's: its clip then reaches the card's edges. */
    padding: 0 0.25rem 0 1.6875rem;
    border: 0;
    background: transparent;
    color: inherit;
    font: inherit;
    font-size: var(--text-13);
    /* The title's line, or the card's whole height on a card shorter than it (a 15-minute card zoomed out). */
    line-height: min(1.125rem, 100cqh);
    letter-spacing: -0.006em;
    text-align: left;
    cursor: var(--cursor-hand);
    touch-action: manipulation;
  }
  /* The title and the time, clipped to the card's box (a lifted card's own overflow is visible); the time's container
     (`CardTime`): its content box is the title's line and the time's. */
  .text {
    display: flex;
    flex: 1 1 auto;
    flex-direction: column;
    gap: 0.0625rem;
    min-width: 0;
    min-height: 0;
    /* 5 px above and below the title, shrinking evenly on a card too short for them (28 px), so the title's line stays
       whole and centred at every zoom instead of jumping between fixed layouts (owner 2026-12-16). */
    padding-block: clamp(0px, (100cqh - 1.125rem) / 2, 0.3125rem);
    overflow: hidden;
    container-type: size;
  }
  @container card (height >= 2.75rem) {
    .text {
      gap: 0.125rem;
    }
  }
  /* The ring is the card's own, so it follows its rounded corners and covers the colour edge: one even
     line all round (owner, 2026-11-18; on the inner button the card's clip cut its corners). Only while
     the keyboard drives (`data-input`, `ui/input-modality.ts`): a click, a drag or an `Esc` after a click leaves none. */
  :global(html[data-input="keyboard"]) .card:has(> .open:focus-visible),
  :global(html[data-input="keyboard"]) .card.selected {
    /* The draft's line (owner, 2026-11-18): 1.5 px of `--ring`, which is the draft's neutral ink. */
    outline: 1.5px solid var(--ring);
    outline-offset: -1.5px;
  }
  /* A task in a multi-set (spec §4.4, ADR 0023): the keyboard ring of its primary moves outside the card,
     so the set's outline below is the one inside. */
  :global(html[data-input="keyboard"]) .card.in-set:has(> .open:focus-visible),
  :global(html[data-input="keyboard"]) .card.in-set.selected {
    outline-offset: 1px;
  }
  /* The set's outline: quiet 1.25 px inset with a subtle wash, above the content and cover. */
  .in-set::after {
    position: absolute;
    inset: 0;
    box-sizing: border-box;
    border: 1.25px solid color-mix(in oklch, var(--selection-ring) 58%, transparent);
    border-radius: inherit;
    background: color-mix(in oklch, var(--selection-ring) 5%, transparent);
    content: "";
    pointer-events: none;
  }
  /* The keyboard's ring and a set's outline in the card's own colours (Neon's lit cards take dark ones); a cover keeps
     the theme's, over its photo. */
  .card:not(.cover) {
    --ring: var(--card-ring);
    --selection-ring: var(--card-selection);
    --input: transparent;
    --tone: color-mix(in oklch, var(--card-text) 22%, transparent);
    --tone-hover: color-mix(in oklch, var(--card-text) 55%, transparent);
    /* The completion's rays in the list's colour (the grey box would make them faint); a priority's box gives its own. */
    --ray: var(--card-accent, var(--edge));
    --time-color: color-mix(in oklch, var(--card-text) 68%, transparent);
  }
  @media (hover: hover) and (pointer: fine) {
    .card:not(.cover):hover {
      --tone: color-mix(in oklch, var(--card-text) 32%, transparent);
      background: color-mix(in oklch, var(--card-text) 5%, var(--surface));
      box-shadow: var(--shadow-sm);
    }
  }
  .open:focus-visible {
    outline: none;
  }
  .title {
    min-width: 0;
    overflow: hidden;
    font-weight: var(--weight-title);
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  /* The resize zones (M3b §2): the top and bottom 6 px of the card. */
  .zone {
    position: absolute;
    right: 0;
    left: 0;
    height: 6px;
    cursor: ns-resize;
  }
  .zone.top {
    top: 0;
  }
  .zone.bottom {
    bottom: 0;
  }
  /* Too short for two zones: the bottom one only. */
  @container (height < 24px) {
    .zone.top {
      display: none;
    }
  }
  /* The checkbox, centred on the title's line wherever that line sits (`.text`'s inset, `.open`'s line height); on a
     card shorter than it with 1 px around (a touch box on a 16 px card), a little smaller, so it stays in place. */
  .check {
    --box: min(0.875rem, 100cqh - 2px);
    position: absolute;
    top: calc(clamp(0px, (100cqh - 1.125rem) / 2, 0.3125rem) + (min(1.125rem, 100cqh) - var(--box)) / 2);
    left: 0.4375rem;
    display: flex;
  }
  .check :global(.check) {
    width: var(--box);
    height: var(--box);
    border-radius: calc(var(--radius-check) * 0.75);
  }
  @media (pointer: coarse) {
    .check {
      --box: min(1.125rem, 100cqh - 2px);
      left: 0.25rem;
    }
  }
  /* The subtask ring (UX polish 2), in the top right corner, centred on the title's line as the checkbox; the title
     keeps clear of it. Tinted to the card's own hue so it harmonizes with the quiet card checkboxes. */
  .subtasks {
    position: absolute;
    top: calc(clamp(0px, (100cqh - 1.125rem) / 2, 0.3125rem) + (min(1.125rem, 100cqh) - 1rem) / 2);
    right: 0.25rem;
    display: flex;
    pointer-events: none;
  }
  .card:not(.cover) .subtasks :global(.progress-ring) {
    --border: color-mix(in oklch, var(--card-accent, var(--edge)) 26%, transparent);
    --brand: light-dark(
      color-mix(in oklch, var(--card-accent, var(--edge)) 36%, transparent),
      color-mix(in oklch, var(--card-accent, var(--edge)) 48%, transparent)
    );
    --brand-foreground: var(--surface);
  }
  /* UX polish 4: an empty ring (none done) keeps its place but shows only while the card is hovered or focused. */
  .subtasks.idle {
    visibility: hidden;
  }
  .card:hover .subtasks.idle,
  :global(:where(html:not([data-input="pointer"]))) .card:focus-within .subtasks.idle {
    visibility: visible;
  }
  /* The goal mark (goals spec §6.7), in the bottom right corner (the subtask ring has the top one): a ring and the target's
     compact value. Shown from 4.5 rem tall (the title's line, the time's two lines it may wrap onto, then this one) and
     10 rem wide (the time's range runs from the checkbox toward it); a smaller card omits it, the goal's page and the
     editor say it. */
  .goal-mark {
    position: absolute;
    right: 0.25rem;
    bottom: 0.25rem;
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
    height: 1rem;
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--time-color, var(--card-text-muted));
    font: inherit;
    font-size: var(--text-12);
    font-variant-numeric: tabular-nums;
    line-height: 1;
    cursor: var(--cursor-hand);
  }
  @container card (height < 4.5rem) or (width < 10rem) {
    .goal-mark {
      display: none;
    }
  }
  /* On a photo: the light ink on a dark tile, as the subtask ring's disc. */
  .cover .goal-mark {
    padding: 0 0.25rem;
    border-radius: var(--radius-control);
    background: rgb(0 0 0 / 0.55);
    color: #fff;
  }
  /* Only the title keeps clear of the ring: the time line runs under it. */
  .ringed .title {
    margin-right: 1rem;
  }
  /* The subtask ring on a photo (UX polish 2): a dark disc behind it (the ring's own shape, `ProgressRing`), a light
     track and a white fill with a dark check, so it reads on any picture in any theme (Paper round 2, owner: the
     theme's highlight, ink blue or graphite, was dark on the dark disc). */
  .cover :global(.progress-ring) {
    --border: rgb(255 255 255 / 0.5);
    --brand: rgb(255 255 255);
    --brand-foreground: rgb(0 0 0 / 0.85);
    background: rgb(0 0 0 / 0.55);
    box-shadow: 0 0 0 2px rgb(0 0 0 / 0.55);
  }
  /* Covers as thumbnails (list covers spec §4.6, 2026-12-11): the sidebar's capsule, scaled to the title's line (16 px of
     its 20), in the top right corner; the title keeps clear of it, the subtask ring moves to its left. Not on a card too
     short for the time or too narrow to leave the title room (a cascaded column): there the card is a plain one. */
  .cover-thumb {
    position: absolute;
    top: 0.3125rem;
    right: 0.25rem;
    width: 1.75rem;
    height: 1rem;
    border-radius: var(--radius-control);
    background:
      linear-gradient(rgb(0 0 0 / var(--cover-dim)), rgb(0 0 0 / var(--cover-dim))),
      var(--cover-img) var(--cover-x) var(--cover-y) / cover no-repeat,
      var(--cover-color);
    box-shadow: inset 0 0 0 1px var(--border);
    pointer-events: none;
  }
  .thumbed .title {
    margin-right: 2rem;
  }
  .thumbed .subtasks {
    right: 2.25rem;
  }
  .thumbed.ringed .title {
    margin-right: 3rem;
  }
  @container card (height < 1.5rem) or (width < 7rem) {
    .cover-thumb {
      display: none;
    }
    .thumbed .title {
      margin-right: 0;
    }
    .thumbed .subtasks {
      right: 0.25rem;
    }
    .thumbed.ringed .title {
      margin-right: 1rem;
    }
  }
  /* A covered card (spec §4, A1, A5, A6, A8): from the bottom, the stored colour, the photo at its
     focal point, the px-stop scrim (heavy under the title, which sits at the top, light below) and
     the theme's dim; the list's edge stays. `prefers-contrast: more` raises the scrim. */
  .cover {
    --cover-scrim: linear-gradient(color-mix(in srgb, transparent calc(var(--cover-lit) * 100%), rgb(0 0 0 / 0.6)) 0, color-mix(in srgb, transparent calc(var(--cover-lit) * 100%), rgb(0 0 0 / 0.56)) 20px, color-mix(in srgb, transparent calc(var(--cover-lit) * 100%), rgb(0 0 0 / 0.36)) 38px, color-mix(in srgb, transparent calc(var(--cover-lit) * 100%), rgb(0 0 0 / 0.1)) 96px, transparent 100%);
    /* The checkbox's own variables (inherited): light on any photo. */
    /* A clear cover (Neon): `--cover-lit: 1` drops the dark scrim, and the optional `--cover-*` inks (text, its shadow,
       box, ring) and `--cover-vignette` (a soft shade behind the text) put white text on a clear photo; unset, the dark scrim and the photo's light ink. */
    --input: var(--cover-input, rgb(0 0 0 / 0.14));
    --tone: var(--cover-tone, rgb(255 255 255 / 0.56));
    --tone-hover: var(--cover-tone, rgb(255 255 255 / 0.88));
    /* A won't-do box's ✕ and border: the photo's light ink, not the theme's muted grey on the scrim (Won't do 2026-11-22). */
    --cross-ink: var(--tone);
    --primary: var(--cover-primary, #fff);
    --primary-foreground: var(--cover-primary-foreground, oklch(0.235 0.004 75));
    background:
      linear-gradient(rgb(0 0 0 / var(--cover-dim)), rgb(0 0 0 / var(--cover-dim))) 0 0 / auto no-repeat,
      var(--cover-vignette, none) 0 0 / auto no-repeat,
      var(--cover-scrim) 0 0 / auto no-repeat,
      var(--cover-img) var(--cover-x) var(--cover-y) / cover no-repeat,
      var(--cover-color);
    color: var(--cover-text, #fff);
    text-shadow: var(--cover-text-shadow, 0 1px 2px rgb(0 0 0 / 0.35));
  }
  .cover {
    --time-color: var(--cover-time, rgb(255 255 255 / 0.86));
  }
  @media (hover: hover) and (pointer: fine) {
    .card.cover:hover {
      --tone: var(--cover-tone, rgb(255 255 255 / 0.82));
    }
  }
  /* The selection's ring vanishes on foliage: a white one inside it, while the ring shows (keyboard); a set's
     primary has its ring outside and the set's outline inside instead. */
  :global(html[data-input="keyboard"]) .cover.selected:not(.in-set) > .open {
    box-shadow: inset 0 0 0 3.5px var(--cover-ring, rgb(255 255 255 / 0.95));
  }
  @media (prefers-contrast: more) {
    .cover {
      --cover-scrim: linear-gradient(color-mix(in srgb, transparent calc(var(--cover-lit) * 100%), rgb(0 0 0 / 0.7)) 0, color-mix(in srgb, transparent calc(var(--cover-lit) * 100%), rgb(0 0 0 / 0.7)) 20px, color-mix(in srgb, transparent calc(var(--cover-lit) * 100%), rgb(0 0 0 / 0.55)) 38px, color-mix(in srgb, transparent calc(var(--cover-lit) * 100%), rgb(0 0 0 / 0.2)) 96px, transparent 100%);
    }
  }
  .done {
    opacity: 0.55;
  }
  .wont-do {
    opacity: var(--wont-do-opacity);
  }
  /* A virtual occurrence (A11): faded, its checkbox active; the name says it too. */
  .virtual {
    opacity: 0.7;
  }
  .repeat {
    display: inline-flex;
    margin-right: 0.1875rem;
    vertical-align: -0.0625rem;
  }
  /* A gesture's source stays in place, dimmed, while its ghost moves. */
  /* In a cascade a hairline of the page's colour parts a card from the one it lies on; the selected
     card comes to the top, so its whole title and ring show — unless it is one of a multi-set: raised,
     the primary would cover the set's cards cascaded on it, so every card keeps its cascade place and
     shows its own set outline. */
  .stacked {
    box-shadow:
      0 0 0 1px var(--background),
      var(--card-shadow);
    /* A later column lies on top whatever the DOM order (cards of one start and length are columned by
       id, not by their order in the day): capped, inside the day's own stacking context. */
    z-index: calc(min(var(--column), 8));
  }
  .stacked.selected:not(.in-set) {
    z-index: 9;
  }
  @media (hover: hover) and (pointer: fine) {
    .stacked:not(.cover):hover {
      box-shadow:
        0 0 0 1px var(--background),
        var(--shadow-sm);
    }
  }
  /* Press (UX polish 2026-11-19; a micro-sink since 2026-11-21, owner: the 0.97 was too strong, and zoomed in it
     jumped far and lost the checkbox's click): a pressed card sinks in at most 1 px a side (`press.ts` measures it on
     the press into `--sink-x` / `--sink-y`; none on its checkbox) and eases back on release, no overshoot. Once a drag
     starts it eases back (`.source`) as its ghost lifts: an open editor anchored to it must not follow a pressed-in
     box. `scale` composes outside any `translate`, so the place never moves. Reduced motion: none. */
  @media (prefers-reduced-motion: no-preference) {
    .card {
      transition: scale 140ms var(--ease-out);
    }
    .card:active:not(.lifted):not(.source) {
      scale: var(--sink-x, 1) var(--sink-y, 1);
      transition: scale 70ms var(--ease-out);
    }
  }
  /* A drop's settle (UX polish 2026-11-19): the moved one lands with a shadow and a soft ring of its
     list's ink that fade at once. No scale: its box (and its resize / stretch zones) must stay where
     they are, so a quick second drag grabs what it points at. */
  @media (prefers-reduced-motion: no-preference) {
    .settled {
      animation: settle 170ms var(--ease-out);
    }
  }
  @keyframes settle {
    from {
      box-shadow: var(--shadow-md);
    }
  }
  .source {
    opacity: 0.4;
  }
  /* A short card (`raised`) over the next one of its column, which its minimum height may reach when zoomed out; a
     band of the grid's colour under it keeps a gap between them where it does (owner 2026-12-16: they merged), no taller
     than its own gap to the next line, which it must not cover. */
  .raised {
    z-index: 1;
    box-shadow:
      0 var(--slot-end) 0 0 var(--background),
      var(--card-shadow);
  }
  @media (hover: hover) and (pointer: fine) {
    .raised:not(.cover):hover {
      box-shadow:
        0 var(--slot-end) 0 0 var(--background),
        var(--shadow-sm);
    }
  }
  /* Lifted (touch, M3b §5.3): raised above its neighbours, its handles may reach past its edges, and
     a touch on it never scrolls (the browser reads touch-action at touchstart). */
  .lifted {
    z-index: 10;
    overflow: visible;
    box-shadow: var(--shadow-lg);
  }
  .lifted .open {
    touch-action: none;
  }
  .handle {
    position: absolute;
    left: calc(50% - 22px);
    z-index: 1;
    width: 44px;
    height: 44px;
    cursor: ns-resize;
    touch-action: none;
  }
  .handle.top {
    top: -22px;
  }
  .handle.bottom {
    bottom: -22px;
  }
  .handle::after {
    position: absolute;
    top: 17px;
    left: 17px;
    box-sizing: border-box;
    width: 10px;
    height: 10px;
    border: 2px solid var(--edge);
    border-radius: 50%;
    background: var(--background);
    content: "";
  }
  @container (height < 24px) {
    .handle.top {
      display: none;
    }
  }
</style>
