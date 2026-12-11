<script lang="ts">
  import type { Snippet } from "svelte";
  import type { Commands } from "../../commands";
  import { hiddenWhole, IDENTITY, isIdentity, type TimeAxis } from "../../model/time-axis";
  import type { SyncEngine } from "../../sync";
  import type { CalendarDay } from "./calendar-state.svelte";
  import Card from "./Card.svelte";
  import EventCard from "./EventCard.svelte";
  import NowLine from "./NowLine.svelte";

  // One day of the grid (spec M3a §6.3): its timed cards, packed side by side by `layoutDay`, the
  // hour lines (a background in % of the day, so a zoom re-renders nothing), and on today
  // the now line. `day` is the day's memoized derived (`calendar-state.svelte.ts`): a task change
  // re-derives the days that hold it, and only their cards re-render. Cards are items (M5b): a task
  // or one occurrence of a series, keyed by `item.id` (`itemKey`), which every compared key is.
  // Hide the night (spec 2026-11-30 §3.2): `axis` is the axis the ribbon shows; on a collapsed night
  // an item wholly inside a piece (`hiddenWhole`) is not drawn (the strip counts it), the rest are
  // placed by it, and the gradient gives way to the ribbon's one `HourLines` layer (the body's
  // `.night`). On the identity the cards are the day's own array: nothing is filtered or added.
  let {
    engine,
    commands,
    day,
    date,
    dayLabel,
    roving,
    selectedKey,
    setKeys,
    today,
    weekend,
    nowMin,
    hour12,
    sourceId,
    settledId,
    sources,
    liftedId,
    rings = false,
    thumbnails = false,
    marks,
    axis = IDENTITY,
  }: {
    engine: SyncEngine;
    commands: Commands;
    day: CalendarDay;
    /** The ISO date (`data-date`). */
    date: string;
    /** The day as cards name it (`Mon 16 Nov`). */
    dayLabel: string;
    /** The calendar's one Tab stop (M4c A13), an item key: only its card takes Tab focus (a buffer day's never is it). */
    roving: string | undefined;
    /** The selected item's key (M4c A22): its card is outlined. */
    selectedKey: string | undefined;
    /** The item keys of the multi-set (empty without one): each card derives whether it is in it. */
    setKeys: ReadonlySet<string>;
    today: boolean;
    /** Saturday or Sunday while the weekends are highlighted: a wash a step darker than the ground. */
    weekend: boolean;
    /** The current minute (read only on today). */
    nowMin: number;
    hour12: boolean;
    /** The item key of the card that is the current gesture's source (dimmed). */
    sourceId: string | undefined;
    /** The item key of the card a drop just moved (UX polish 2026-11-19): it settles into place. */
    settledId: string | undefined;
    /** The item keys of a group drag's members (multi-selection §6.1): each such card is dimmed as a source too. */
    sources: ReadonlySet<string>;
    /** Celebrations (UX polish 2): a card whose task has subtasks shows their progress ring. */
    rings?: boolean;
    /** Covers as thumbnails (the `sidebar_covers` preference): a covered card shows its photo small in its corner. */
    thumbnails?: boolean;
    /** The lifted item's key (touch, raised with handles). */
    liftedId: string | undefined;
    /** Weather's hourly marks (spec §5.2): drawn first, so every card is above them. */
    marks?: Snippet;
    /** The time axis the ribbon shows (`model/time-axis`; the column snippet's second argument). */
    axis?: TimeAxis;
  } = $props();

  const cards = $derived(isIdentity(axis) ? day.cards : day.cards.filter((it) => hiddenWhole(axis, it.startMin, it.endMin) === null));

</script>

<div class="day" class:weekend class:night-hours={axis.pieces.length > 0} data-date={date}>
  <!-- The empty day's own surface, under every card: `Calendar`'s band crosshair (Shift or ⌥ held) is set here, never on
       an ancestor of the cards, so a modifier's press or release restyles one element per day, not every card. -->
  <div class="band-target"></div>
  {@render marks?.()}
  {#each cards as item (item.id)}
    {@const at = day.layout.get(item.id)}
    {#if item.event}
      <EventCard {engine} {commands} {item} column={at?.column ?? 0} columns={at?.columns ?? 1} {dayLabel} {hour12} {axis} />
    {:else}
      <Card {engine} {commands} {item} column={at?.column ?? 0} columns={at?.columns ?? 1} {dayLabel} tabbable={item.id === roving} selected={item.id === selectedKey} inSet={setKeys.has(item.id)} {hour12} source={item.id === sourceId || sources.has(item.id)} settled={item.id === settledId} lifted={item.id === liftedId} {rings} {thumbnails} {axis} />
    {/if}
  {/each}
  {#if today}<NowLine minute={nowMin} kind="line" {axis} />{/if}
</div>

<style>
  .day {
    position: relative;
    /* Its cards' layers (a cascade's columns, the selected and the lifted card) stay inside the day: the
       grid's overlay (the ghost, the draft) is above every day. */
    isolation: isolate;
    height: 100%;
    /* The hour lines: one per 24th of the day, in the ribbon's `--grid-line` (UX polish 3). */
    background-image: linear-gradient(to bottom, var(--grid-line, var(--border)) 1px, transparent 1px);
    background-size: 100% calc(100% / 24);
  }
  /* A night shown (collapsed: the gradient's fixed 24ths cannot follow the axis; open: the night's hours are dimmed):
     the ribbon's `HourLines` layer draws the lines. */
  .night-hours {
    background-image: none;
  }
  .weekend {
    background-color: var(--weekend-wash);
  }
  .band-target {
    position: absolute;
    inset: 0;
  }
</style>
