<script lang="ts">
  import { t } from "../../core/i18n";
  import { dateOfEpochDay, formatDay, formatWeekday } from "../../core/time";
  import type { CalendarDay } from "./calendar-state.svelte";
  import DayProgress from "./DayProgress.svelte";
  import type { Forecast } from "./forecast.svelte";

  // One day of the ribbon's date row: the weekday and the number (today's in a badge), which select the day, then the
  // day's weather and progress ring.
  let {
    day,
    today,
    highlightWeekends,
    forecast,
    temperatureUnit,
    progress,
    progressShown,
    onpick,
  }: {
    /** Epoch day. */
    day: number;
    today: boolean;
    highlightWeekends: boolean;
    /** The weather, while it is on and loaded. */
    forecast?: Forecast;
    temperatureUnit: "auto" | "c" | "f";
    /** The day's tasks for the progress ring; absent: the setting is off. */
    progress?: CalendarDay;
    /** The ring is drawn on this day (the setting may keep it to today). */
    progressShown: boolean;
    /** The label is clicked: the day is picked. */
    onpick: (ev: MouseEvent) => void;
  } = $props();

  const date = $derived(dateOfEpochDay(day));
</script>

<div class="date-cell" class:has-ring={progress !== undefined} class:today class:weekend={highlightWeekends && date.dayOfWeek >= 6} data-date={date.toString()}>
  <button type="button" class="date-label" tabindex="-1" data-selection-own aria-label={t("Select tasks on {day}", { day: formatDay(date, 'chip') })} onclick={onpick}>
    <span class="weekday">{formatWeekday(date.dayOfWeek)}</span> <span class="day-num"><span class="digits">{date.day}</span></span>
  </button>
  {#if forecast || progress}
    <span class="date-meta">
      {#if forecast}<forecast.Cell store={forecast.store} date={date.toString()} unit={temperatureUnit} />{/if}
      {#if progress}<DayProgress day={progress} today={progressShown} />{/if}
    </span>
  {/if}
</div>

<style>
  /* Compact single-line date header (Notion/Cron rail): quiet title-case weekday + day number on the left aligned
     with the day's cards, today's number in a rounded highlight badge, weather and day progress ring on the right. */
  .date-cell {
    position: relative;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.375rem;
    box-sizing: border-box;
    height: 100%;
    padding: 0 var(--space-2) 0 0.5625rem;
    /* No lines between dates (quiet UI 2026-12-13): the dates float over their columns, whose own faint lines start
       under the header. Transparent, so the cell keeps its box. */
    border-left: 1px solid transparent;
    color: var(--muted-foreground);
    white-space: nowrap;
    /* The cell is the container WeatherChip's query measures to drop its temperature before it would touch the date. */
    container-type: inline-size;
  }
  .date-meta {
    display: inline-flex;
    flex: none;
    align-items: center;
    gap: 0.375rem;
  }
  .date-meta:empty {
    display: none;
  }
  .date-meta :global(.day-progress.quiet) {
    display: none;
  }
  .date-cell:not(.today) .date-meta :global(.day-progress) {
    opacity: 0.52;
  }
  @media (hover: hover) and (pointer: fine) {
    .date-cell:not(.today):hover .date-meta :global(.day-progress) {
      opacity: 0.85;
    }
  }
  /* The label selects its day (spec §6.3): a button out of the Tab stop, a quiet tint on hover. */
  .date-label {
    display: flex;
    flex: 1 1 auto;
    align-items: center;
    gap: 0.3125rem;
    min-width: 0;
    height: 100%;
    overflow: hidden;
    margin: 0;
    padding: 0;
    border: 0;
    background: transparent;
    color: inherit;
    font: inherit;
    cursor: var(--cursor-hand);
    touch-action: manipulation;
  }
  .weekday {
    color: color-mix(in oklch, var(--muted-foreground) 78%, transparent);
    font-size: var(--text-13);
    font-weight: 400;
    letter-spacing: -0.006em;
    line-height: 1.125rem;
  }
  .day-num {
    display: inline-grid;
    place-items: center;
    min-width: 1.375rem;
    height: 1.25rem;
    box-sizing: border-box;
    padding: 0 0.25rem;
    border-radius: min(0.375rem, var(--radius-control));
    color: color-mix(in oklch, var(--foreground) 88%, transparent);
    font-size: var(--text-13);
    font-weight: 500;
    font-variant-numeric: tabular-nums lining-nums;
    letter-spacing: -0.01em;
    line-height: 1;
  }
  /* Very narrow multi-day columns (e.g. 14-day view): keep the day number legible. */
  @container (width < 4.5rem) {
    .weekday {
      display: none;
    }
  }
  /* The digits' box trimmed to their cap height, so they sit in the middle of today's mark in any font (a serif's
     tall ascent pushed them down; Paper round 2). Without text-box support, the line box is centred as before. */
  .digits {
    text-box: trim-both cap alphabetic;
    /* The theme's figure tracking; the end margin gives back the last glyph's, so the number stays centred. */
    letter-spacing: var(--tracking-figures);
    margin-inline-end: calc(-1 * var(--tracking-figures));
  }
  @media (hover: hover) and (pointer: fine) {
    .date-label:hover .day-num {
      background: var(--muted);
    }
  }
  /* Saturday and Sunday: the same faint wash as their columns. */
  .date-cell.weekend:not(.today) .weekday,
  .date-cell.weekend:not(.today) .day-num {
    opacity: 0.65;
  }
  /* Today: weekday stays quiet so the rounded highlight badge leads cleanly. */
  .date-cell.today .day-num,
  .date-cell.today .date-label:hover .day-num {
    background: var(--brand);
    color: var(--brand-foreground);
    font-weight: 600;
  }
</style>
