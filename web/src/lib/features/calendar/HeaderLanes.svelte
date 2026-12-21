<script lang="ts">
  import { selecting, type Commands } from "../../commands";
  import { dateOfEpochDay, formatDay, formatTime } from "../../core/time";
  import { coverStyle } from "../../model/cover";
  import { eventLook } from "../../model/external-calendars";
  import type { SyncEngine } from "../../sync";
  import { celebrating, Checkbox, Icon } from "../../ui";
  import { HEADER_PAD, LANE_PX, lookOf, type CalendarHeader } from "./calendar-state.svelte";
  import type { DayRange } from "./Ribbon.svelte";

  // The header's bars (spec M3a §6.3, §6.4): all-day tasks and timed tasks crossing midnight, in
  // the lanes `layoutHeader` gave them (`header`: a bar's lane is the same wherever the window is), positioned in the ribbon's
  // header box, which starts at `range.from`. A bar shows a checkbox and its title, a timed bar its
  // start time first, at the bar's own start: it scrolls with the bar and never sticks to the grid's
  // edge (owner 2026-12-16: titles sliding along the edge while scrolling read as jitter; a bar begun
  // off screen shows its colour, its title with its start). Where the window clips a bar (it continues beyond the rendered days) its edge is cut:
  // square, without the coloured edge. The body is a button with `data-task-id` (the editor opens
  // compact under it, `data-task-open`); the whole bar counts as a task item for the editor's
  // outside-press rule. M4c: only the `roving` bar's button is a Tab stop (the calendar is one, A13),
  // its checkbox never; `selectedKey`'s bar is outlined. M5b (spec §6.1, ADR 0017): bars are items
  // keyed as `Card`'s (`data-key`; `roving`, `selectedKey`, `sourceId`, `liftedId` are item keys),
  // the button carries the series' id and a due-mode series' occurrence (`data-occurrence`), which
  // the open and the checkbox pass on; a virtual occurrence is faded, a series' bar has the repeat
  // icon and says so in its name. M3b:
  // the box is `data-header-box` (the gesture controller's header), a bar's left and right 6 px are
  // resize zones (`data-part="start|end"`), and `sourceId`'s bar is dimmed while a gesture drags it.
  // `liftedId`'s bar (touch, §5.3) is raised with two round handles (`data-part`, `data-handle`: a
  // 44 px target centred on its left and right edge), and its button and handles take
  // `touch-action: none`. A covered task's bar (task cover spec §4) is `.cover`, as `Card`'s: its photo
  // is the bar's own background under a uniform scrim. With `thumbnails` (the covers preference, list covers spec §4.6,
  // 2026-12-11) it is a plain bar with the photo small after its title (`.cover-thumb`), as a sidebar row's.
  // Owner 2026-11-17: every bar is rendered; when they need more lanes than the header shows
  // (`shownLanes`), the lanes box scrolls vertically (`overflow-y: auto`, `.scrolls`) and a fade at
  // its bottom says more lanes are below. Only then is it a scroll container.
  let {
    engine,
    commands,
    header,
    range,
    roving,
    selectedKey,
    setKeys,
    hour12,
    sourceId,
    settledId,
    sources,
    liftedId,
    thumbnails = false,
    shownLanes,
    usedLanes,
    shifts,
    gliding,
  }: {
    engine: SyncEngine;
    commands: Commands;
    header: CalendarHeader;
    range: DayRange;
    /** The calendar's one Tab stop (M4c A13), an item key: only its bar takes Tab focus. */
    roving: string | undefined;
    /** The selected item's key (M4c A22): its bar is outlined. */
    selectedKey: string | undefined;
    /** The item keys of the multi-set (empty without one): each bar derives whether it is in it. */
    setKeys: ReadonlySet<string>;
    hour12: boolean;
    /** The item key of the bar that is the current gesture's source, dimmed in place. */
    sourceId: string | undefined;
    /** The item key of the bar a drop just moved (UX polish 2026-11-19): it settles into place. */
    settledId: string | undefined;
    /** The item keys of a group drag's members (multi-selection §6.1): each such bar is dimmed as a source too. */
    sources: ReadonlySet<string>;
    /** The lifted item's key (touch): its bar is raised, with handles. */
    liftedId: string | undefined;
    /** Covers as thumbnails (the `sidebar_covers` preference): a covered bar is a plain bar with its photo small. */
    thumbnails?: boolean;
    /** The lanes the header's height shows; more scroll. */
    shownLanes: number;
    /**
     * The lanes in use on the days on screen at the last rest: the box scrolls only when they need more
     * than it shows (a deeper lane on a buffer day off screen is clipped, not scrolled to).
     */
    usedLanes: number;
    /**
     * While a drop on the header shows its place (ADR 0021): the bars that slide aside to make room
     * (item key → px down); the gesture's source is hidden (the ghost stands for it). Undefined otherwise.
     */
    shifts: ReadonlyMap<string, number> | undefined;
    /** A gesture is on: bars glide to and from their shifts; off, a drop's new layout shows at once (no jump back). */
    gliding: boolean;
  } = $props();

  const chip = (day: number) => formatDay(dateOfEpochDay(day), "chip");

  /** A bar's slide while a drop on the header makes room (ADR 0021), as an inline `translate`; none for a bar that stays. */
  const shiftOf = (key: string): string | undefined => {
    const dy = shifts?.get(key);
    return dy === undefined ? undefined : `0 ${dy}px`;
  };

  /** The laid-out window may differ from the box's (only for the frame in which both change). */
  const offset = $derived(header.range.from - range.from);

  /** More lanes than shown: the box scrolls. */
  const scrolls = $derived(usedLanes > shownLanes);
  /** The box's `scrollTop` from its own scroll events; 0 again whenever it starts or stops scrolling. */
  let scrolled = $derived.by(() => {
    void scrolls;
    return 0;
  });
  /** Lanes below the visible ones (the fade); clamped, as the browser clamps a box whose lanes shrank. */
  const below = $derived.by(() => {
    const max = (usedLanes - shownLanes) * LANE_PX;
    return scrolls && Math.min(scrolled, max) < max - 0.5;
  });

  /**
   * Every bar with its item. Each bar reads its item from the `#each` entry, which keeps
   * it until the block updates: a checkbox's own `onchange` reads `checked` right after its command
   * ran, when an occurrence it completed may already be gone from `header.items` (M5b).
   */
  const bars = $derived(
    header.lanes.flatMap((lane) => {
      const item = header.items.get(lane.id);
      return item ? [{ lane, item }] : [];
    }),
  );
</script>

<div
  class="lanes"
  class:scrolls
  class:gliding
  class:placing={shifts !== undefined}
  data-header-box
  style:--lane-px="{LANE_PX}px"
  style:--extent="{header.laneCount * LANE_PX + HEADER_PAD}px"
  onscroll={(e) => (scrolled = e.currentTarget.scrollTop)}
>
  {#each bars as { lane, item } (lane.id)}
    {#if item.event}
      {@const ev = engine.externalEvent(item.task)}
      {@const cal = ev ? engine.externalCalendar(ev.calendarId) : undefined}
      {@const look = ev && cal ? eventLook(ev, cal) : { hue: "neutral", hollow: false, title: "" }}
      {@const time = item.startMin === undefined ? undefined : formatTime(item.startMin, hour12)}
      {@const days = item.to > item.from ? `${chip(item.from)} – ${chip(item.to)}` : chip(item.from)}
      <!-- An external calendar's event (ADR 0045): read-only, no checkbox, never dragged or selected (no
           data-task-item); a click opens its popover. -->
      <div
        class="bar event"
        class:hollow={look.hollow}
        class:cut-start={item.from < header.range.from}
        class:cut-end={item.to > header.range.to}
        data-event-id={item.id}
        style:--col={offset + lane.startCol}
        style:--span={lane.span}
        style:--lane={lane.lane}
        style:--surface={`var(--pop-${look.hue}-card)`}
        style:--edge={`var(--pop-${look.hue}-ink)`}
      >
        <button
          type="button"
          class="open"
          tabindex={-1}
          data-popover-placement="bottom-start"
          aria-label={`${look.title}, ${days}${time === undefined ? "" : `, from ${time}`}${cal ? `, ${cal.name}` : ""}`}
          onclick={() => commands.run("event.open", { id: item.id })}
        ></button>
        <div class="content">
          {#if time !== undefined}<span class="time">{time}</span>{/if}
          <span class="title">{look.title}</span>
        </div>
      </div>
    {:else}
    {@const look = lookOf(engine, item.task)}
    {@const time = item.startMin === undefined ? undefined : formatTime(item.startMin, hour12)}
    {@const days = item.to > item.from ? `${chip(item.from)} – ${chip(item.to)}` : chip(item.from)}
    {@const subject = item.occ === undefined ? { id: item.task } : { id: item.task, occurrence: item.occ }}
    {@const kind = item.virtual ? ", upcoming occurrence" : look.repeats ? ", repeats" : ""}
    <div
      class="bar"
      class:done={item.done}
      class:wont-do={item.wontDo}
      class:cut-start={item.from < header.range.from}
      class:cut-end={item.to > header.range.to}
      class:source={item.id === sourceId || sources.has(item.id)}
      class:settled={item.id === settledId}
      class:lifted={item.id === liftedId}
      class:selected={item.id === selectedKey}
      class:in-set={setKeys.has(item.id)}
      class:virtual={item.virtual}
      class:cover={look.cover !== undefined && !thumbnails}
      data-task-item
      data-key={item.id}
      data-wont-do={item.wontDo ? "" : undefined}
      style:--col={offset + lane.startCol}
      style:--span={lane.span}
      style:--lane={lane.lane}
      style:translate={shiftOf(item.id)}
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
        data-popover-placement="bottom-start"
        tabindex={item.id === roving ? 0 : -1}
        aria-label={time === undefined ? `${look.title}, ${days}${kind}` : `${look.title}, ${days}, from ${time}${kind}`}
        onclick={(e) => !selecting(e) && commands.run("task.open", subject)}
        ondblclick={(e) => !selecting(e) && commands.run("task.open", { ...subject, mode: "full" })}
      >
        <span class="zone start" data-part="start"></span>
        <span class="zone end" data-part="end"></span>
        {#if item.id === liftedId}
          <span class="handle start" data-part="start" data-handle></span>
          <span class="handle end" data-part="end" data-handle></span>
        {/if}
      </button>
      <div class="content">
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
        {#if look.repeats}<span class="repeat"><Icon name="repeat" size={16} /></span>{/if}
        {#if time !== undefined}<span class="time">{time}</span>{/if}
        <span class="title" data-task-title>{look.title}</span>
        {#if thumbnails && look.cover}<span class="cover-thumb" aria-hidden="true"></span>{/if}
      </div>
    </div>
    {/if}
  {/each}
</div>
{#if below}<div class="fade" aria-hidden="true"></div>{/if}

<style>
  .lanes {
    position: relative;
    height: 100%;
  }
  /* More lanes than shown (owner 2026-11-17): the box scrolls vertically, its scrollbar hidden (the
     box spans the rendered window, so its scrollbar would sit off screen anyway; the fade is the
     cue). Horizontal swipes are not its own (hidden: not user-scrollable) and go to the ribbon. */
  .lanes.scrolls {
    overflow-x: hidden;
    overflow-y: auto;
    scrollbar-width: none;
  }
  .lanes.scrolls::-webkit-scrollbar {
    display: none;
  }
  /* The lanes' extent (the bars are absolute), so the scroll ends on the last lane's padding. */
  .lanes::before {
    display: block;
    height: var(--extent);
    content: "";
  }
  /* More lanes below the visible ones: a soft fade over the header's bottom edge. */
  .fade {
    position: absolute;
    right: 0;
    bottom: 0;
    left: 0;
    z-index: 1;
    height: 0.625rem;
    background: linear-gradient(to bottom, transparent, var(--background));
    pointer-events: none;
  }
  /* The keyboard's ring and a set's outline in the card's own colours (Neon's lit cards take dark ones); a cover keeps the theme's, over its photo. */
  .bar:not(.cover):not(.hollow) {
    --ring: var(--card-ring);
    --selection-ring: var(--card-selection);
  }
  .bar {
    --inset: 3px;
    position: absolute;
    top: calc(var(--lane) * var(--lane-px) + var(--inset));
    /* Its ends over the cards' edges below it. */
    left: calc(var(--col) * 100% / var(--header-days) + var(--slot-start));
    display: flex;
    align-items: center;
    box-sizing: border-box;
    width: calc(var(--span) * 100% / var(--header-days) - var(--slot-start) - var(--slot-end));
    height: calc(var(--lane-px) - 6px);
    border-left: var(--card-edge) solid var(--edge);
    border-radius: min(0.3125rem, var(--radius-card));
    box-shadow: var(--card-shadow);
    background: var(--surface);
    color: var(--card-text);
    /* A checked box in the card's own colours (Neon's lit cards take a dark box). */
    --primary: var(--card-check);
    --primary-foreground: var(--card-check-foreground);
    font-size: var(--text-13);
    line-height: 1rem;
    letter-spacing: -0.006em;
  }
  .bar:not(.cover):not(.hollow):not(.wont-do) {
    background: color-mix(in oklab, var(--surface) 68%, var(--background));
    --input: transparent;
    --tone: color-mix(in oklch, var(--card-text) 22%, transparent);
    --tone-hover: color-mix(in oklch, var(--card-text) 55%, transparent);
    /* The completion's rays in the list's colour (the grey box would make them faint); a priority's box gives its own. */
    --ray: var(--card-accent, var(--edge));
  }
  @media (hover: hover) and (pointer: fine) {
    .bar:not(.cover):not(.hollow):not(.wont-do):hover {
      --tone: color-mix(in oklch, var(--card-text) 32%, transparent);
      background: var(--surface);
      box-shadow: var(--shadow-sm);
    }
  }
  /* A plain bar is its list's tint alone, no colour edge (quiet UI 2026-12-13: a lane of stacked edges read as a second
     grid). A cover, a won't-do (its grey surface: the edge is its list's colour) and an unanswered event keep it. */
  .bar:not(.cover):not(.wont-do):not(.hollow) {
    border-left-width: 0;
  }
  /* An external event (ADR 0045), not answered yet: subtle diagonal hatch over the ground with a quiet 1 px hairline. */
  .event.hollow {
    background:
      repeating-linear-gradient(
        -45deg,
        color-mix(in oklch, var(--surface) 42%, transparent) 0 4px,
        transparent 4px 8px
      ),
      var(--background);
    /* The page's text and time on the page, not a lit card's (Neon). */
    color: color-mix(in oklch, var(--foreground) 86%, transparent);
    --card-text-muted: var(--muted-foreground);
    --card-accent: initial;
    outline: none;
    box-shadow: inset 0 0 0 1px color-mix(in oklch, var(--edge) 32%, transparent);
  }
  .cut-start {
    border-left: 0;
    border-top-left-radius: 0;
    border-bottom-left-radius: 0;
  }
  .cut-end {
    border-top-right-radius: 0;
    border-bottom-right-radius: 0;
  }
  .open {
    position: absolute;
    inset: 0;
    padding: 0;
    border: 0;
    border-radius: inherit;
    background: transparent;
    cursor: var(--cursor-hand);
    touch-action: manipulation;
  }
  /* The ring is the bar's own, so it follows its rounded corners and covers the colour edge: one even
     line all round (owner, 2026-11-18; on the inner button the bar's clip cut its corners). Only while
     the keyboard drives (`data-input`, `ui/input-modality.ts`): a click, a drag or an `Esc` after a click leaves none. */
  :global(html[data-input="keyboard"]) .bar:has(> .open:focus-visible),
  :global(html[data-input="keyboard"]) .bar.selected {
    /* The draft's line (owner, 2026-11-18): 1.5 px of `--ring`, which is the draft's neutral ink. */
    outline: 1.5px solid var(--ring);
    outline-offset: -1.5px;
  }
  /* A task in a multi-set (spec §4.4, ADR 0023): the keyboard ring of its primary moves outside the bar. */
  :global(html[data-input="keyboard"]) .bar.in-set:has(> .open:focus-visible),
  :global(html[data-input="keyboard"]) .bar.in-set.selected {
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
  .open:focus-visible {
    outline: none;
  }
  /* The resize zones (M3b §2): the bar's left and right 6 px. */
  .zone {
    position: absolute;
    top: 0;
    bottom: 0;
    width: 6px;
    cursor: ew-resize;
  }
  .zone.start {
    left: 0;
  }
  .zone.end {
    right: 0;
  }
  /* The checkbox and the title sit at the bar's start and scroll with it (owner 2026-12-16: nothing sticks). */
  .content {
    display: flex;
    align-items: center;
    gap: 0.375rem;
    min-width: 0;
    max-width: 100%;
    /* The left padding keeps the checkbox clear of the start zone. */
    padding: 0 0.4375rem;
    box-sizing: border-box;
    pointer-events: none;
  }
  .check {
    display: flex;
    flex: none;
    pointer-events: auto;
  }
  .check :global(.check) {
    width: 0.8125rem;
    height: 0.8125rem;
    border-radius: calc(var(--radius-check) * 0.75);
  }
  @media (pointer: coarse) {
    .check :global(.check) {
      width: 1.125rem;
      height: 1.125rem;
    }
  }
  .time {
    flex: none;
    color: var(--card-accent, var(--edge));
    font-size: var(--text-12);
    font-variant-numeric: tabular-nums;
  }
  .title {
    min-width: 0;
    overflow: hidden;
    font-weight: var(--weight-title);
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  /* A covered bar (spec §4, A2, A5, A6, A8): the stored colour, the photo at its focal point, a uniform
     scrim (one text line, so no gradient) and the theme's dim; the edge stays (a cut bar's square cut too). */
  .cover {
    --cover-scrim: linear-gradient(color-mix(in srgb, transparent calc(var(--cover-lit) * 100%), rgb(0 0 0 / 0.56)), color-mix(in srgb, transparent calc(var(--cover-lit) * 100%), rgb(0 0 0 / 0.56)));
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
  .cover .time {
    color: var(--cover-time, rgb(255 255 255 / 0.86));
  }
  @media (hover: hover) and (pointer: fine) {
    .bar.cover:hover {
      --tone: var(--cover-tone, rgb(255 255 255 / 0.82));
    }
  }
  :global(html[data-input="keyboard"]) .cover.selected:not(.in-set) > .open {
    box-shadow: inset 0 0 0 3.5px var(--cover-ring, rgb(255 255 255 / 0.95));
  }
  @media (prefers-contrast: more) {
    .cover {
      --cover-scrim: linear-gradient(color-mix(in srgb, transparent calc(var(--cover-lit) * 100%), rgb(0 0 0 / 0.7)), color-mix(in srgb, transparent calc(var(--cover-lit) * 100%), rgb(0 0 0 / 0.7)));
    }
  }
  /* Covers as thumbnails (list covers spec §4.6, 2026-12-11): the sidebar's capsule, scaled to the bar (16 px of its
     24), after the title in the content, so it stays beside the title; the bar is otherwise a plain one. */
  .cover-thumb {
    flex: none;
    width: 1.75rem;
    height: 1rem;
    margin-left: 0.125rem;
    border-radius: var(--radius-control);
    background:
      linear-gradient(rgb(0 0 0 / var(--cover-dim)), rgb(0 0 0 / var(--cover-dim))),
      var(--cover-img) var(--cover-x) var(--cover-y) / cover no-repeat,
      var(--cover-color);
    box-shadow: inset 0 0 0 1px var(--border);
  }
  .done {
    opacity: 0.55;
  }
  /* Won't do (Won't do 2026-11-22, spec §5.4): the theme's grey for the surface, the list's colour edge kept (inline, above), and fainter than done. */
  .wont-do {
    opacity: var(--wont-do-opacity);
  }
  /* A virtual occurrence (A11): faded, its checkbox active. */
  .virtual {
    opacity: 0.7;
  }
  .repeat {
    display: flex;
    flex: none;
  }
  /* Press (UX polish 2026-11-19; a micro-sink since 2026-11-21, owner): a pressed bar sinks in at most 1 px a side
     (`press.ts` measures it on the press into `--sink-x` / `--sink-y`; none on its checkbox) and eases back on
     release, no overshoot. Once a drag starts it eases back (`.source`) as its ghost lifts: an open editor anchored
     to it must not follow a pressed-in box. `scale` composes outside any `translate`, so the place never moves.
     Reduced motion: none. */
  @media (prefers-reduced-motion: no-preference) {
    .bar {
      transition: scale 140ms var(--ease-out);
    }
    .bar:active:not(.lifted):not(.source) {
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
  /* Making room for a drop (ADR 0021): the group's bars below the place slide down (or up into the
     moved bar's old lane) by an inline `translate` (only on the bars that move, so an idle header
     carries none), which composes with any `transform`; the source is hidden while the ghost shows
     where it goes. */
  .placing .source {
    opacity: 0;
  }
  @media (prefers-reduced-motion: no-preference) {
    .gliding .bar {
      transition:
        translate var(--transition-duration-base) var(--ease-out),
        opacity var(--transition-duration-fast) var(--ease-out);
    }
  }
  /* Lifted (touch, M3b §5.3): raised, and a touch on its button or handles never scrolls. */
  .lifted {
    z-index: 1;
    box-shadow: var(--shadow-lg);
  }
  .lifted .open {
    touch-action: none;
  }
  .handle {
    position: absolute;
    top: calc(50% - 22px);
    z-index: 1;
    width: 44px;
    height: 44px;
    cursor: ew-resize;
    touch-action: none;
  }
  .handle.start {
    left: -22px;
  }
  .handle.end {
    right: -22px;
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
</style>
