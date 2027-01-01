<script lang="ts">
  import { t } from "../core/i18n";
  import { dateOfEpochDay, epochDayOf, formatDay, formatMonth, formatWeekday, isoDate, parseIsoDate, type PlainDate, weekdayHeads } from "../core/time";
  import Icon from "./Icon.svelte";
  import IconButton from "./IconButton.svelte";

  // A month of days as an ARIA grid (roving tabindex: one tab stop, arrows move it). Data-agnostic:
  // days cross the boundary as ISO strings and the owner holds every piece of state: `month` is the
  // displayed month (the grid asks for another with `onmonth`), `selected` the marked range.
  // `onpick(iso, extend)`: a click, `Enter` or `Space` picks a day (`extend` false); a Shift-click,
  // `Shift+Enter` or a drag extends the selection to that day (`extend` true). A drag first picks the
  // day it started on (a Shift-drag does not: it extends), then extends to every day it enters; the
  // owner keeps the anchor of the last plain pick (without one it extends from `selected.from`). Arrows move by a day or a week, `Home` / `End` to the start / end of the week,
  // `PageUp` / `PageDown` by a month (the day clamped); a move out of the month calls `onmonth`, and
  // focus follows once the owner shows that month.
  let {
    month,
    weekStart,
    selected,
    today,
    onpick,
    onmonth,
  }: {
    month: { year: number; month: number };
    /** ISO weekday the week starts on: 1 Monday … 7 Sunday. */
    weekStart: number;
    selected: { from: string; to: string } | null;
    today: string;
    onpick: (iso: string, extend: boolean) => void;
    onmonth: (m: { year: number; month: number }) => void;
  } = $props();

  const uid = $props.id();
  const titleId = `${uid}-title`;

  type Cell = { iso: string; day: number; label: string; outside: boolean };

  const pad = (n: number, width = 2) => String(n).padStart(width, "0");
  const monthPrefix = $derived(`${pad(month.year, 4)}-${pad(month.month)}-`);
  const inMonth = (iso: string) => iso.startsWith(monthPrefix);

  // Whole weeks covering the month; the days of the neighbouring months fill the first and last row.
  const weeks = $derived.by(() => {
    const first = parseIsoDate(`${monthPrefix}01`);
    const lead = (first.dayOfWeek - weekStart + 7) % 7;
    const start = epochDayOf(first) - lead;
    const rows: Cell[][] = [];
    for (let r = 0; r < Math.ceil((lead + first.daysInMonth) / 7); r++) {
      const row: Cell[] = [];
      for (let c = 0; c < 7; c++) {
        const d = dateOfEpochDay(start + r * 7 + c);
        const iso = isoDate(d);
        row.push({ iso, day: d.day, label: `${formatDay(d, "chip")} ${d.year}`, outside: !inMonth(iso) });
      }
      rows.push(row);
    }
    return rows;
  });
  const heads = weekdayHeads();
  const columns = $derived(Array.from({ length: 7 }, (_, i) => ((weekStart - 1 + i) % 7) + 1));

  let root = $state<HTMLElement>();
  // The day last moved to (keyboard or click). It is the tab stop while it is in the displayed month;
  // otherwise the selection, today or the first of the month is.
  let focusIso = $state<string | null>(null);
  let wantFocus = false;

  const tabIso = $derived.by(() => {
    if (focusIso !== null && inMonth(focusIso)) return focusIso;
    if (selected && inMonth(selected.from)) return selected.from;
    if (inMonth(today)) return today;
    return `${monthPrefix}01`;
  });

  function focusDay(iso: string): boolean {
    const el = root?.querySelector<HTMLElement>(`[data-date="${iso}"]`);
    el?.focus();
    return !!el;
  }

  // A move out of the month waits for the owner to show it: focus follows once its day is on screen.
  $effect(() => {
    void weeks;
    if (wantFocus && focusIso !== null && inMonth(focusIso) && focusDay(focusIso)) wantFocus = false;
  });

  function moveTo(d: PlainDate) {
    focusIso = isoDate(d);
    wantFocus = true;
    if (d.year !== month.year || d.month !== month.month) onmonth({ year: d.year, month: d.month });
    else if (focusDay(focusIso)) wantFocus = false;
  }

  function onkeydown(e: KeyboardEvent) {
    if (e.defaultPrevented || e.isComposing || e.altKey || e.ctrlKey || e.metaKey) return;
    const iso = (e.currentTarget as HTMLElement).dataset.date!;
    const d = parseIsoDate(iso);
    const byDays = (n: number) => dateOfEpochDay(epochDayOf(d) + n);
    switch (e.key) {
      case "ArrowLeft":
        moveTo(byDays(-1));
        break;
      case "ArrowRight":
        moveTo(byDays(1));
        break;
      case "ArrowUp":
        moveTo(byDays(-7));
        break;
      case "ArrowDown":
        moveTo(byDays(7));
        break;
      case "Home":
        moveTo(byDays(-((d.dayOfWeek - weekStart + 7) % 7)));
        break;
      case "End":
        moveTo(byDays(6 - ((d.dayOfWeek - weekStart + 7) % 7)));
        break;
      case "PageUp":
        moveTo(d.add({ months: -1 }));
        break;
      case "PageDown":
        moveTo(d.add({ months: 1 }));
        break;
      case "Enter":
      case " ":
        focusIso = iso;
        onpick(iso, e.shiftKey);
        break;
      default:
        return;
    }
    e.preventDefault();
  }

  function step(delta: number) {
    focusIso = null;
    const index = month.year * 12 + (month.month - 1) + delta;
    onmonth({ year: Math.floor(index / 12), month: (index % 12) + 1 });
  }

  // Pointer. A click picks (Shift extends); a mouse drag picks its first day and extends to the days
  // it enters. A touch picks by its click only: it scrolls, it does not drag a range.
  let dragFrom: string | null = null;
  let dragged = false;

  function onpointerdown(e: PointerEvent, cell: Cell) {
    // The pressed day is the tab stop (the press focuses it), also after a drag.
    if (!cell.outside) focusIso = cell.iso;
    if (e.button === 0 && e.pointerType !== "touch") {
      dragFrom = cell.iso;
      // A Shift-drag extends the existing selection: no plain pick of its first day.
      dragged = e.shiftKey;
    }
  }

  function onpointerenter(e: PointerEvent, cell: Cell) {
    if (dragFrom === null || e.buttons !== 1) return;
    if (!dragged) {
      if (cell.iso === dragFrom) return;
      dragged = true;
      onpick(dragFrom, false);
    }
    onpick(cell.iso, true);
  }

  function onclick(e: MouseEvent, cell: Cell) {
    wantFocus = false;
    if (!cell.outside) focusIso = cell.iso;
    onpick(cell.iso, e.shiftKey);
  }
</script>

<svelte:window onpointerup={() => (dragFrom = null)} onpointercancel={() => (dragFrom = null)} />

<div class="month" bind:this={root}>
  <div class="header">
    <IconButton label={t("Previous month")} onclick={() => step(-1)}><Icon name="chevron-left" /></IconButton>
    <div class="title" id={titleId} aria-live="polite">{formatMonth(month.year, month.month)}</div>
    <IconButton label={t("Next month")} onclick={() => step(1)}><Icon name="chevron-right" /></IconButton>
  </div>
  <div class="grid" role="grid" aria-multiselectable="true" aria-labelledby={titleId}>
    <div class="row" role="row">
      {#each columns as day (day)}
        <div class="head" role="columnheader" aria-label={formatWeekday(day)}>{heads[day - 1]}</div>
      {/each}
    </div>
    {#each weeks as row (row[0]!.iso)}
      <div class="row" role="row">
        {#each row as cell (cell.iso)}
          {@const on = selected !== null && cell.iso >= selected.from && cell.iso <= selected.to}
          <div
            class="cell"
            class:band={on}
            class:start={on && cell.iso === selected!.from}
            class:end={on && cell.iso === selected!.to}
            class:today={cell.iso === today}
            role="gridcell"
            aria-selected={on}
            aria-current={cell.iso === today ? "date" : undefined}
            aria-label={cell.label}
            data-date={cell.iso}
            data-outside={cell.outside ? "true" : undefined}
            tabindex={cell.iso === tabIso ? 0 : -1}
            onpointerdown={(e) => onpointerdown(e, cell)}
            onpointerenter={(e) => onpointerenter(e, cell)}
            onclick={(e) => onclick(e, cell)}
            {onkeydown}
          >
            <span class="num" aria-hidden="true"><span class="digits">{cell.day}</span></span>
          </div>
        {/each}
      </div>
    {/each}
  </div>
</div>

<style>
  .month {
    display: flex;
    flex-direction: column;
    gap: 0.375rem;
    width: 100%;
    min-width: 14.5rem;
    user-select: none;
    -webkit-user-select: none;
  }
  .header {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  .header :global(.icon-btn) {
    width: 1.625rem;
    height: 1.625rem;
    color: color-mix(in oklch, var(--muted-foreground) 72%, transparent);
  }
  .title {
    font-size: var(--text-13);
    font-weight: 600;
    letter-spacing: -0.01em;
    color: var(--foreground);
  }
  .title::first-letter {
    text-transform: uppercase;
  }
  .grid {
    display: flex;
    flex-direction: column;
    gap: 1px;
  }
  .row {
    display: grid;
    grid-template-columns: repeat(7, 1fr);
  }
  .head {
    padding: 0.125rem 0 0.25rem;
    text-align: center;
    font-size: var(--text-11);
    font-weight: 500;
    color: color-mix(in oklch, var(--muted-foreground) 62%, transparent);
  }
  .cell {
    display: flex;
    align-items: center;
    justify-content: center;
    height: 1.875rem;
    color: var(--foreground);
    font-size: var(--text-12);
    cursor: var(--cursor-hand);
    touch-action: manipulation;
    outline: none;
  }
  .cell[data-outside="true"] {
    color: color-mix(in oklch, var(--muted-foreground) 42%, transparent);
  }
  /* The range is a band of --accent; the ends are --primary discs, rounded on the band's outer sides. */
  .cell.band {
    background: var(--accent);
  }
  .cell.band[data-outside="true"] {
    color: var(--secondary-foreground);
  }
  .cell.start {
    border-start-start-radius: var(--radius-full);
    border-end-start-radius: var(--radius-full);
  }
  .cell.end {
    border-start-end-radius: var(--radius-full);
    border-end-end-radius: var(--radius-full);
  }
  .num {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 1.75rem;
    height: 1.75rem;
    border-radius: var(--radius-full);
    font-variant-numeric: tabular-nums lining-nums;
  }
  /* The digits' box trimmed to their cap height, so they sit in the middle of the mark in any font (a serif's tall
     ascent pushed them down; Paper round 2). Without text-box support, the line box is centred as before. */
  .digits {
    text-box: trim-both cap alphabetic;
    /* The theme's figure tracking; the end margin gives back the last glyph's, so the number stays centred. */
    letter-spacing: var(--tracking-figures);
    margin-inline-end: calc(-1 * var(--tracking-figures));
  }
  .cell.start .num,
  .cell.end .num {
    background: var(--primary);
    color: var(--primary-foreground);
    font-weight: 600;
  }
  .cell.today .num {
    box-shadow: inset 0 0 0 1px color-mix(in oklch, var(--foreground) 38%, transparent);
    font-weight: 600;
  }
  /* The ring only while the keyboard drives (`data-input`, `ui/input-modality.ts`). */
  :global(:where(html:not([data-input="pointer"]))) .cell:focus-visible .num {
    outline: 2px solid var(--ring);
    outline-offset: 2px;
  }
  @media (hover: hover) and (pointer: fine) {
    .cell:not(.band):hover .num {
      background: var(--accent);
    }
    .cell[data-outside="true"]:not(.band):hover {
      color: var(--secondary-foreground);
    }
  }
  @media (pointer: coarse) {
    .cell {
      height: 2.75rem;
    }
    /* 44 px, but never wider than its column: a narrow panel (a phone's popover, 40 px columns) keeps
       the discs apart, so they stay round and clear of their neighbours. */
    .num {
      width: min(2.75rem, 100%);
      height: auto;
      aspect-ratio: 1;
    }
  }
</style>
