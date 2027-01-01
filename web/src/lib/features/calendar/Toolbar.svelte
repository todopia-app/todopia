<script module lang="ts">
  import type { Snippet } from "svelte";
  import type { ConnectNotice } from "../../model/connect-result";

  /** What `app` gives the toolbar through the calendar, which passes it on. */
  export interface ToolbarSlots {
    /** The Calendars window is open (the app's overlay `calendars`, ADR 0045): the toolbar's button opens it, `calendars.open` too. */
    calendarsOpen?: boolean;
    /** Optional top-bar slot (`Shell.svelte`) to portal the Calendars toggle into on wide screens (anchoring `bottom-end`). */
    calendarsTarget?: HTMLElement;
    /** The connect result the window opens with (`#calendars=<result>`), if any. */
    calendarsNotice?: ConnectNotice;
    /** Closes the window (`Esc`, a press outside, the button again). */
    oncloseCalendars?: () => void;
    /**
     * Where the toolbar goes (UX polish 2026-11-19, one row of chrome): `app`'s top bar on a wide
     * screen; absent (narrow, tests) it stays at the calendar's top.
     */
    toolbarTarget?: HTMLElement;
    /**
     * A phone's bar (owner 2026-12-23, one row): the month in short, the view, and today's number while today is off screen.
     * A finger pages the days, so no arrows; the Calendars window opens from ⌘K and the settings.
     */
    compact?: boolean;
    /**
     * The middle of the toolbar in `app`'s top bar (Motto 2026-11-20: the motto line): centred on the
     * toolbar while there is room, shrinking before the month or the controls move; not rendered
     * without `toolbarTarget`.
     */
    center?: Snippet<[settle: () => void]>;
  }
</script>

<script lang="ts">
  import type { Attachment } from "svelte/attachments";
  import { t, tc, tn } from "../../core/i18n";
  import type { CalendarView, Commands } from "../../commands";
  import { CalendarAccountState } from "../../core/pb/todopia/sync/v1/entities_pb";
  import { civilOfEpochDay, formatMonthSpan, formatMonthSpanShort } from "../../core/time";
  import { MAX_DAYS, MIN_DAYS, type CalendarViewKind } from "../../model/calendar-view";
  import type { SyncEngine } from "../../sync";
  import { Button, Icon, IconButton } from "../../ui";
  import { CommandMenu } from "../../widgets";
  import { loadCalendarsWindow } from "./calendars-window-chunk";
  import { loadMonthMenu, loadedMonthMenu } from "./month-menu-chunk";

  // The calendar's toolbar: the period with its month menu, ‹ Today ›, the view switch and the Calendars button with its
  // window; in `app`'s top bar, around the centre `app` gives it (the motto). Every action is a command.
  let {
    engine,
    commands,
    view,
    today,
    left,
    weekStart,
    todayAway,
    calendarsOpen = false,
    calendarsTarget,
    calendarsNotice,
    oncloseCalendars,
    toolbarTarget,
    compact = false,
    center,
  }: {
    engine: SyncEngine;
    commands: Commands;
    view: CalendarView;
    /** Today and the first day on screen (epoch days). */
    today: number;
    left: number;
    weekStart: number;
    /** Today is off screen: "Today" takes the highlight, the way back. */
    todayAway: boolean;
  } & ToolbarSlots = $props();

  const days = $derived(view.visibleDays);

  const month = $derived(compact ? formatMonthSpanShort(left, left + days - 1, today) : formatMonthSpan(left, left + days - 1));
  // The month label's dropdown (UX polish 4): a lazy chunk, loaded at the first click; open while `monthOpen`.
  let monthButton = $state<HTMLElement>();
  let monthOpen = $state(false);
  let MonthMenuView = $state(loadedMonthMenu()?.default);
  function toggleMonthMenu() {
    monthOpen = !monthOpen;
    if (monthOpen && !MonthMenuView) void loadMonthMenu().then((m) => (MonthMenuView = m.default), () => (monthOpen = false));
  }
  /** The view switch's keys for its tooltip (`d w m`, shown `D W M`): one per view binding of `calendar.view`. */
  const viewKeys = $derived(
    commands
      .bindings("calendar.view")
      .map((b) => b.shortcut)
      .join(" "),
  );
  // The Calendars window (ADR 0045): a lazy chunk, loaded when it opens.
  let calendarsButton = $state<HTMLElement>();
  // The centre (the motto, in the top bar) in the middle of the window, not of the toolbar (top bar controls 2026-11-30):
  // what lies outside the toolbar is wider on one side (the bar's right group, the logo), so an empty spacer beside the
  // words moves them there, never into the start or tail cell. Measured on any size change; one layout read per change.
  // The start cell's room is its content's end, not its box: the box takes the free space the spacer leaves, so measured
  // by it the words crept to their place, a step a frame, on every load (owner 2026-12-22).
  let startCell = $state<HTMLElement>();
  let viewGroup = $state<HTMLElement>();
  let centerCell = $state<HTMLElement>();
  let tailCell = $state<HTMLElement>();
  let shiftBefore = $state(0);
  let shiftAfter = $state(0);
  /**
   * The centre's own width, cut or not: from its first child to its last, and what a clipped line hides (it scrolls its
   * whole text). By the layout alone: the goals slide there, and a box around a sliding one scrolls further.
   */
  const naturalWidth = (cell: HTMLElement): number => {
    const [first, last] = [cell.firstElementChild, cell.lastElementChild] as [HTMLElement, HTMLElement];
    const cut = [...cell.querySelectorAll(":not(:has(*))")].map((e) => e.scrollWidth - e.clientWidth);
    return last ? last.offsetLeft + last.offsetWidth - first.offsetLeft + Math.max(0, ...cut) : 0;
  };
  /** Measures the centre now, not with the next frame's sizes: what slides there asks where it will stand. */
  let settle: () => void;
  $effect(() => {
    const [start, group, middle, tail] = [startCell, viewGroup, centerCell, tailCell];
    if (!start || !group || !middle || !tail) return;
    settle = () => {
      const bar = middle.parentElement!.getBoundingClientRect();
      const gap = parseFloat(getComputedStyle(middle.parentElement!).columnGap) || 0;
      const width = naturalWidth(middle);
      const half = document.documentElement.clientWidth / 2;
      // Where the words would start, in the toolbar, to sit in the window's middle; the room the cells beside leave.
      const at = half - width / 2 - bar.left;
      const skew = document.documentElement.clientWidth - bar.right - bar.left;
      shiftBefore = Math.round(Math.max(0, Math.min(at - (group.getBoundingClientRect().right - bar.left) - gap, skew)));
      shiftAfter = Math.round(Math.max(0, Math.min(bar.width - at - width - tail.offsetWidth - gap, -skew)));
    };
    const ro = new ResizeObserver(settle);
    for (const el of [middle.parentElement!, start, middle, tail]) ro.observe(el);
    return () => ro.disconnect();
  });
  let CalendarsWindowView = $state<typeof import("./CalendarsWindow.svelte").default>();
  $effect(() => {
    if (calendarsOpen && !CalendarsWindowView) void loadCalendarsWindow().then((m) => (CalendarsWindowView ??= m.default), () => oncloseCalendars?.());
  });
  /** An account needs the person (reconnect, unreachable): the toolbar's button carries a dot. */
  const calendarsAttention = $derived(engine.calendarAccounts().some((a) => a.state === CalendarAccountState.RECONNECT || a.state === CalendarAccountState.UNREACHABLE));

  // The view switch (UX polish 4, header polish): one quiet button naming the view ("Week ⌄"), its menu the
  // views and every count of days; `d` / `w` / `m` still switch without it.
  const viewLabel = $derived(view.view === "day" ? tc("view", "Day") : view.view === "week" ? tc("view", "Week") : tn(view.days, "{n} day", "{n} days"));
  let viewButton = $state<HTMLButtonElement>();
  /** The view menu's anchor while it is open. */
  let menuAnchor = $state<HTMLElement>();
  const menuEntries = $derived([
    { id: "calendar.view" as const, args: { view: "day" as CalendarViewKind }, checked: view.view === "day" },
    { id: "calendar.view" as const, args: { view: "week" as CalendarViewKind }, checked: view.view === "week" },
    { header: t("Multi-day") },
    ...Array.from({ length: MAX_DAYS - MIN_DAYS + 1 }, (_, i) => ({
      id: "calendar.setDays" as const,
      args: { n: MIN_DAYS + i },
      checked: view.view === "days" && view.days === MIN_DAYS + i,
    })),
  ]);

  /** Moves the toolbar into `target` while there is one, and back to its place when it goes. */
  function portal(target: HTMLElement | undefined): Attachment<HTMLElement> {
    return (node) => {
      if (!target) return;
      const home = node.parentNode!;
      const next = node.nextSibling;
      target.append(node);
      return () => {
        home.insertBefore(node, next);
      };
    };
  }
</script>

<div
  class="toolbar"
  class:in-bar={toolbarTarget !== undefined}
  class:compact
  class:away={todayAway}
  class:has-center={toolbarTarget !== undefined && center !== undefined}
  role="group"
  aria-label={t("Calendar controls")}
  {@attach portal(toolbarTarget)}
>
  <!-- The start and tail cells are layout only (`display: contents`) unless the toolbar has a centre. -->
  <div class="start" bind:this={startCell}>
  <!-- UX polish 4: the period first (where you are), then one grouped control ‹ Today › (Apple Calendar). -->
  <button bind:this={monthButton} type="button" class="month" data-tip={t("Go to date")} data-tip-key={commands.keyFor("calendar.goToDate")} aria-haspopup="dialog" aria-expanded={monthOpen} onclick={toggleMonthMenu}>
    <span class="month-text">{month}</span><Icon name="chevron-down" size={16} />
  </button>
  {#if monthOpen && MonthMenuView}
    <MonthMenuView
      anchor={monthButton ?? null}
      from={left}
      to={left + days - 1}
      {today}
      {weekStart}
      onpick={(day) => {
        monthOpen = false;
        commands.run("calendar.goToDate", { day });
      }}
      onclose={() => (monthOpen = false)}
    />
  {/if}
  {#if !compact}
  <div class="nav">
    <IconButton label={t("Previous period")} shortcut={commands.keyFor("calendar.prev")} onclick={() => commands.run("calendar.prev")}><Icon name="chevron-left" /></IconButton>
    <span class="today-slot" class:away={todayAway} data-tip={commands.title("calendar.today")} data-tip-key={commands.keyFor("calendar.today")}><Button variant="ghost" onclick={() => commands.run("calendar.today")}>{t("Today")}</Button></span>
    <IconButton label={t("Next period")} shortcut={commands.keyFor("calendar.next")} onclick={() => commands.run("calendar.next")}><Icon name="chevron-right" /></IconButton>
  </div>
  {/if}
  <!-- The view after ‹ Today › (owner, top bar polish 2026-11-20): it sets the period the arrows page by, so the
       calendar's navigation is one group on the left; the right end holds the app's own controls. The Calendars
       toggle sits beside it as a quiet icon button (no pill track). -->
  <div class="view-group" bind:this={viewGroup}>
    <button
      bind:this={viewButton}
      type="button"
      class="view-switch"
      data-tip={t("Calendar view")}
      data-tip-key={viewKeys}
      aria-label={t("Calendar view: {view}", { view: viewLabel })}
      aria-haspopup="menu"
      aria-expanded={menuAnchor !== undefined}
      onclick={() => (menuAnchor = menuAnchor ? undefined : viewButton)}
    >
      <span>{viewLabel}</span><Icon name="chevron-down" size={16} />
    </button>
    <!-- External calendars (spec 2026-11-27 §5.2): portalled into the top bar's right tools on wide screens, kept
         beside the view switch on narrow screens and isolated mounts. -->
    {#if !compact}<span class="calendars-anchor" bind:this={calendarsButton} {@attach portal(calendarsTarget)}>
      <IconButton label={t("Calendars")} shortcut={commands.keyFor("calendars.open")} active={calendarsOpen} onclick={() => (calendarsOpen ? oncloseCalendars?.() : commands.run("calendars.open"))}>
        <Icon name="calendar" size={15} />
      </IconButton>
      {#if calendarsAttention}<span class="dot" data-calendars-attention aria-hidden="true"></span>{/if}
    </span>{/if}
    {#if compact && todayAway}
      <button type="button" class="today-number" aria-label={commands.title("calendar.today")} onclick={() => commands.run("calendar.today")}>{civilOfEpochDay(today).day}</button>
    {/if}
  </div>
  {#if calendarsOpen && CalendarsWindowView}
    <CalendarsWindowView
      {engine}
      {commands}
      anchor={calendarsButton ?? monthButton ?? null}
      placement={calendarsTarget ? "bottom-end" : "bottom-start"}
      notice={calendarsNotice}
      onclose={() => oncloseCalendars?.()}
    />
  {/if}
  </div>
  {#if toolbarTarget !== undefined && center}<div class="center" bind:this={centerCell} style:--shift-before="{shiftBefore}px" style:--shift-after="{shiftAfter}px">
      {@render center(() => settle())}
    </div>{/if}
  <div class="tail" bind:this={tailCell}>
  <!-- Empty since the sidebar's toggle moved to the bar's right edge (top bar controls 2026-11-30): the third cell keeps
       the centre (the motto) in the middle. -->
  </div>
</div>

{#if menuAnchor}
  <CommandMenu {commands} entries={menuEntries} anchor={menuAnchor} onclose={() => (menuAnchor = undefined)} />
{/if}

<style>
  /* On a narrow screen the view switch wraps to a second row rather than overflow (the month
     label's text shrinks first, ellipsised, down to its minimum width). */
  .toolbar {
    display: flex;
    flex: none;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2) var(--space-3);
    min-width: 0;
    padding: var(--space-2) var(--space-3);
    border-bottom: 1px solid var(--border);
  }
  /* In the app's top bar: one row, the bar's own height and border. */
  .toolbar.in-bar {
    flex: 1;
    flex-wrap: nowrap;
    padding: 0;
    border-bottom: 0;
  }
  .start,
  .tail {
    display: contents;
  }
  /* The Calendars button's anchor and its attention dot (an account needs reconnecting or is unreachable). */
  .calendars-anchor {
    position: relative;
    display: inline-flex;
  }
  .calendars-anchor .dot {
    position: absolute;
    top: 0.25rem;
    right: 0.25rem;
    width: 0.4375rem;
    height: 0.4375rem;
    border-radius: var(--radius-full);
    background: var(--destructive);
    pointer-events: none;
  }
  /* With a centre (the motto, in the top bar): three cells; the outer two share the free space equally
     (never below their content), so the centre sits in the middle and is the one to shrink. */
  .toolbar.has-center {
    display: grid;
    grid-template-columns: minmax(max-content, 1fr) minmax(0, auto) minmax(max-content, 1fr);
  }
  .has-center .start,
  .has-center .tail {
    display: flex;
    align-items: center;
    gap: var(--space-2) var(--space-3);
    min-width: 0;
  }
  .has-center .tail {
    justify-self: end;
  }
  /* The month's room in full: `min(9rem, 100%)` is a cyclic percentage in the start cell's max-content, so the cell came
     out narrower than its content and the view pill ran into the centre. The cell never shrinks below its content here,
     so the cap has nothing to do. */
  .has-center .month {
    min-width: 9rem;
  }
  /* The centre in the middle of the window (top bar controls 2026-11-30): the spacers' widths (`--shift-before` /
     `-after`) are measured; short of room they give way first (a huge shrink weight), then the words. A width, not a
     basis: the grid sizes the centre's column by it. */
  .center {
    display: flex;
    min-width: 0;
    overflow: hidden;
  }
  .center::before,
  .center::after {
    content: "";
    flex: 0 1000 auto;
    width: var(--shift-before, 0px);
  }
  .center::after {
    width: var(--shift-after, 0px);
  }
  .center > :global(*) {
    flex: 0 1 auto;
    min-width: 0;
  }
  /* The view switch and quiet Calendars icon button, plain on the bar (no pill track). It takes the free space
     after it, so the row's end stays at the end. */
  .view-group {
    display: flex;
    flex: none;
    align-items: center;
    gap: var(--space-1);
    margin-inline-end: auto;
  }
  .calendars-anchor :global(.icon-btn:not(:hover):not(.active)) {
    color: color-mix(in oklch, var(--muted-foreground) 72%, transparent);
  }
  /* The view switch (header polish): the view's name and a chevron, quiet at rest to balance the top bar. */
  .view-switch {
    display: inline-flex;
    flex: none;
    align-items: center;
    gap: var(--space-1);
    height: 1.75rem;
    padding: 0 var(--space-1) 0 var(--space-2);
    border: 0;
    border-radius: var(--radius-control);
    background: transparent;
    color: var(--muted-foreground);
    font: inherit;
    font-size: var(--text-13);
    cursor: var(--cursor-hand);
  }
  .view-switch :global(svg) {
    color: color-mix(in oklch, var(--muted-foreground) 72%, transparent);
  }
  @media (hover: hover) and (pointer: fine) {
    .view-switch:hover {
      background: var(--accent);
      color: var(--accent-foreground);
    }
  }
  .view-switch:focus-visible {
    outline: 2px solid var(--ring);
    outline-offset: 1px;
  }
  @media (pointer: coarse) {
    .view-switch {
      height: 2.5rem;
    }
  }
  /* ‹ Today ›, plain on the bar (quiet UI 2026-12-13: no track; a fill only under the pointer). */
  .nav {
    display: flex;
    flex: none;
    align-items: center;
  }
  .nav :global(.icon-btn),
  .nav :global(.btn) {
    height: 1.75rem;
    border-radius: var(--radius-control);
  }
  .nav :global(.icon-btn) {
    width: 1.75rem;
  }
  .nav :global(.icon-btn:not(:hover)) {
    color: color-mix(in oklch, var(--muted-foreground) 75%, transparent);
  }
  /* Today as quiet as the arrows (weight 400, muted ink), so the top bar balances and the period leads. */
  .nav :global(.btn.ghost) {
    padding: 0 var(--space-2);
    color: var(--muted-foreground);
    font-size: var(--text-13);
    font-weight: 400;
  }
  @media (pointer: coarse) {
    .nav :global(.icon-btn),
    .nav :global(.btn) {
      height: 2.5rem;
    }
    .nav :global(.icon-btn) {
      width: 2.5rem;
    }
  }
  /* "Today" while today is off screen (UX polish 2): the highlight of today's date pill, so the way back
     shows; quiet (ghost) while today is in view. */
  .today-slot {
    display: contents;
  }
  .today-slot.away :global(.btn) {
    background: var(--card);
    color: var(--foreground);
    font-weight: 500;
    box-shadow:
      inset 0 0 0 1px color-mix(in oklch, var(--border) 72%, transparent),
      var(--shadow-xs);
  }
  @media (hover: hover) and (pointer: fine) {
    .today-slot.away :global(.btn:hover) {
      background: var(--accent);
      color: var(--accent-foreground);
      box-shadow:
        inset 0 0 0 1px color-mix(in oklch, var(--border) 95%, transparent),
        var(--shadow-sm);
    }
  }
  /* A phone's one row: 44 px to press, the words close together. */
  .toolbar.compact {
    gap: 0;
  }
  .compact .month {
    flex: none;
    min-width: 0;
    height: 2.75rem;
    margin-left: 0;
    padding: 0 var(--space-1);
  }
  .compact .view-switch {
    height: 2.75rem;
    padding: 0 var(--space-1);
  }
  /* On a small phone the way back to today takes the chevrons' room. */
  @media (max-width: 389px) {
    .compact.away .month :global(svg),
    .compact.away .view-switch :global(svg) {
      display: none;
    }
  }
  /* The way back to today: its number, as the date row's highlight, while it is off screen. */
  .today-number {
    position: relative;
    min-width: 1.75rem;
    height: 1.75rem;
    margin-inline-start: var(--space-1);
    padding: 0 0.25rem;
    border: 0;
    border-radius: 0.5rem;
    background: var(--foreground);
    color: var(--background);
    font: inherit;
    font-size: var(--text-13);
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }
  .today-number::before {
    content: "";
    position: absolute;
    inset: -0.5rem;
  }
  /* The period is also the way to jump (UX polish 4): a quiet button that opens "Go to date" (`g d`). */
  .month {
    display: inline-flex;
    flex: 0 1 auto;
    align-items: center;
    gap: var(--space-1);
    /* Room for "September 2026 ⌄", so the ‹ Today › pill after it stays put while paging. */
    min-width: min(9rem, 100%);
    height: 1.75rem;
    margin-left: calc(-1 * var(--space-2));
    padding: 0 var(--space-2);
    border: 0;
    border-radius: var(--radius-control);
    background: transparent;
    color: color-mix(in oklch, var(--foreground) 86%, transparent);
    font: inherit;
    font-size: var(--text-14);
    font-weight: 500;
    letter-spacing: -0.01em;
    white-space: nowrap;
    cursor: var(--cursor-hand);
  }
  .month-text {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  /* A heading: "Декабрь 2026", where the language writes months small ("декабрь"). */
  .month-text::first-letter {
    text-transform: uppercase;
  }
  .month :global(svg) {
    flex: none;
    color: color-mix(in oklch, var(--muted-foreground) 72%, transparent);
  }
  @media (hover: hover) and (pointer: fine) {
    .month:hover {
      background: var(--accent);
      color: var(--foreground);
    }
  }
</style>
